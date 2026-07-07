{-# LANGUAGE OverloadedStrings #-}
module Text.Pandoc.FXD.Convert
  ( fxdNodesToBlocks
  , fxdMetaToMeta
  , pandocToFxdBuild
  , metaToFxdMeta
  , FxdBuild(..)
  ) where

import qualified Data.Aeson as A
import qualified Data.Aeson.Key as K
import qualified Data.Aeson.KeyMap as KM
import qualified Data.ByteString as BS
import qualified Data.Map.Strict as M
import qualified Data.Text as T
import qualified Data.Vector as V
import Data.Foldable (toList)
import Data.Maybe (fromMaybe, listToMaybe, mapMaybe)
import Text.Pandoc.Definition
import Text.Pandoc.FXD.Assets (resolveImageSrc)
import Text.Pandoc.FXD.Types

-- FXD → Pandoc ----------------------------------------------------------------

fxdMetaToMeta :: FxdMeta -> Meta
fxdMetaToMeta m = Meta $ M.fromList $ concat
  [ maybe [] (\t -> [("title", MetaString t)]) (metaTitle m)
  , case metaAuthors m of
      [] -> []
      as -> [("author", MetaList (map MetaString as))]
  , maybe [] (\l -> [("lang", MetaString l)]) (metaLanguage m)
  ]

fxdNodesToBlocks :: [FxdNode] -> KM.KeyMap A.Value -> [Block]
fxdNodesToBlocks nodes datasets =
  let footnotes = M.fromList
        [ (nodeId n, fromMaybe [] (nodeContent n))
        | n <- nodes, nodeType n == "footnote"
        ]
      bodyNodes = filter ((/= "footnote") . nodeType) nodes
  in concatMap (nodeToBlocks datasets footnotes) bodyNodes

nodeToBlocks :: KM.KeyMap A.Value -> M.Map T.Text [FxdRun] -> FxdNode -> [Block]
nodeToBlocks datasets footnotes n = case nodeType n of
  "heading" ->
    let attr = (nodeId n, [], [])
        lvl = fromMaybe 1 (nodeLevel n)
        inlines = runsToInlines footnotes (fromMaybe [] (nodeContent n))
        childBlocks = concatMap (nodeToBlocks datasets footnotes) (fromMaybe [] (nodeChildren n))
    in Header lvl attr inlines : childBlocks
  "paragraph" -> [Para (runsToInlines footnotes (fromMaybe [] (nodeContent n)))]
  "codeblock" ->
    let classes = maybe [] (\l -> [l]) (nodeLang n)
    in [CodeBlock (nodeId n, classes, []) (fromMaybe "" (nodeText n))]
  "list" ->
    let items = map (\runs -> [Plain (runsToInlines footnotes runs)]) (fromMaybe [] (nodeItems n))
    in if fromMaybe False (nodeOrdered n)
         then [OrderedList (1, Decimal, Period) items]
         else [BulletList items]
  "image" ->
    let src = fromMaybe "" (nodeSrc n)
        alt = fromMaybe "" (nodeAlt n)
    in [Para [Image ("", [], []) [Str alt] (src, "")]]
  "table" ->
    maybe [] pure (datasetToTable (nodeId n) (fromMaybe "" (nodeDataset n)) datasets)
  "figure" ->
    let inner = maybe [] (nodeToBlocks datasets footnotes) (nodeContentNode n)
        cap = maybe [] (\rs -> [Para (runsToInlines footnotes rs)]) (nodeCaption n)
    in inner ++ cap
  "footnote" -> [Para (runsToInlines footnotes (fromMaybe [] (nodeContent n)))]
  _ -> []

runsToInlines :: M.Map T.Text [FxdRun] -> [FxdRun] -> [Inline]
runsToInlines footnotes = concatMap (runToInlines footnotes)

runToInlines :: M.Map T.Text [FxdRun] -> FxdRun -> [Inline]
runToInlines footnotes r = case runType r of
  "text" ->
    let base = Str (fromMaybe "" (runText r))
        coded = if fromMaybe False (runCode r) then Code ("", [], []) (fromMaybe "" (runText r)) else base
        emphd = if fromMaybe False (runItalic r) then Emph [coded] else coded
        final = if runWeight r == Just 700 then Strong [emphd] else emphd
    in [final]
  "link" ->
    [Link ("", [], []) [Str (fromMaybe "" (runText r))] (fromMaybe "" (runHref r), "")]
  "ref" ->
    let tgt = fromMaybe "" (runTarget r)
    in [Link (tgt, [], []) [Str (fromMaybe tgt (runText r))] ("#" <> tgt, "")]
  "footnoteMarker" ->
    let tgt = fromMaybe "" (runTarget r)
        body = case M.lookup tgt footnotes of
          Just runs -> [Para (runsToInlines M.empty runs)]
          Nothing -> [Para [Str "*"]]
    in [Note body]
  "math" -> [Math InlineMath (fromMaybe "" (runTex r))]
  "break" -> [LineBreak]
  _ -> []

datasetToTable :: T.Text -> T.Text -> KM.KeyMap A.Value -> Maybe Block
datasetToTable nodeId dsKey datasets = do
  ds <- KM.lookup (K.fromText dsKey) datasets
  A.Object obj <- pure ds
  colsVal <- KM.lookup "columns" obj
  rowsVal <- KM.lookup "rows" obj
  colIds <- parseColumnIds colsVal
  let colspecs = replicate (length colIds) (AlignDefault, ColWidthDefault)
      header = TableHead ("", [], []) [Row ("", [], []) (map headerCell colIds)]
      bodyRows = map (rowFromJson colIds) (parseRows rowsVal)
      body = TableBody ("", [], []) 0 [] bodyRows
  pure $ Table (nodeId, [], []) (Caption Nothing []) colspecs header [body] (TableFoot ("", [], []) [])

parseColumnIds :: A.Value -> Maybe [T.Text]
parseColumnIds (A.Array arr) =
  let ids = mapMaybe colIdVal (toList arr)
  in if null ids then Nothing else Just ids
  where
    colIdVal (A.Object o) = KM.lookup "id" o >>= stringVal
    colIdVal _ = Nothing
    stringVal (A.String t) = Just t
    stringVal _ = Nothing
parseColumnIds _ = Nothing

parseRows :: A.Value -> [A.Value]
parseRows (A.Array arr) = toList arr
parseRows _ = []

headerCell :: T.Text -> Cell
headerCell cid = Cell ("", [], []) AlignDefault 1 1 [Plain [Str cid]]

rowFromJson :: [T.Text] -> A.Value -> Row
rowFromJson colIds (A.Object rowObj) =
  Row ("", [], []) [dataCell (KM.lookup (K.fromText cid) rowObj) | cid <- colIds]
rowFromJson colIds _ =
  Row ("", [], []) [emptyCell | _ <- colIds]

dataCell :: Maybe A.Value -> Cell
dataCell mv = Cell ("", [], []) AlignDefault 1 1 [Plain [Str (cellText mv)]]

emptyCell :: Cell
emptyCell = Cell ("", [], []) AlignDefault 1 1 [Plain [Str ""]]

cellText :: Maybe A.Value -> T.Text
cellText Nothing = ""
cellText (Just (A.Object o)) =
  case KM.lookup "value" o of
    Just (A.String t) -> t
    Just (A.Number n) -> T.pack (show n)
    Just (A.Bool b)   -> if b then "true" else "false"
    _ -> case KM.lookup "formula" o of
      Just (A.String f) -> f
      _ -> ""
cellText (Just (A.String t)) = t
cellText _ = ""

-- Pandoc → FXD ----------------------------------------------------------------

data FxdBuild = FxdBuild
  { buildNodes    :: [FxdNode]
  , buildDatasets :: KM.KeyMap A.Value
  , buildAssets   :: !(M.Map FilePath BS.ByteString)
  } deriving (Show)

data Acc = Acc
  { accCounter  :: !Int
  , accDatasets :: !(KM.KeyMap A.Value)
  , accExtra    :: ![FxdNode]
  , accAssets   :: !(M.Map FilePath BS.ByteString)
  }

pandocToFxdBuild :: Pandoc -> FxdBuild
pandocToFxdBuild doc@(Pandoc _ blks) =
  let (nodes, Acc _ ds extra as) = foldl blockStep ([], initialAcc) blks
  in FxdBuild
      { buildNodes = nodes ++ extra
      , buildDatasets = ds
      , buildAssets = as
      }
  where
    blockStep (ns, acc) b =
      let (newNodes, acc') = blockToNodes b acc
      in (ns ++ newNodes, acc')

initialAcc :: Acc
initialAcc = Acc 0 KM.empty [] M.empty

blockToNodes :: Block -> Acc -> ([FxdNode], Acc)
blockToNodes b acc = case b of
  Header lvl (ident, _, _) inlines ->
    let (runs, acc1) = inlinesToRunsAcc inlines acc
        (nid, acc2) = pickId ident "h" acc1
    in ([emptyNode { nodeId = nid, nodeType = "heading", nodeLevel = Just lvl, nodeContent = Just runs }], acc2)
  Para inlines ->
    case inlines of
      [Image (ident, _, _) alt (src, _)] ->
        let (nid, acc1) = pickId ident "img" acc
            altText = inlinePlainText alt
            (src', assets') = resolveImageSrc (accAssets acc1) src
            acc2 = acc1 { accAssets = assets' }
        in ([emptyNode { nodeId = nid, nodeType = "image", nodeSrc = Just src', nodeAlt = Just altText }], acc2)
      _ ->
        let (runs, acc1) = inlinesToRunsAcc inlines acc
            (nid, acc2) = freshId "p" acc1
        in ([emptyNode { nodeId = nid, nodeType = "paragraph", nodeContent = Just runs }], acc2)
  CodeBlock (ident, classes, _) txt ->
    let (nid, acc1) = pickId ident "cb" acc
    in ([emptyNode { nodeId = nid, nodeType = "codeblock", nodeText = Just txt, nodeLang = listToMaybe classes }], acc1)
  BulletList items ->
    let (itemRuns, acc1) = mapAccumItems items acc
        (nid, acc2) = freshId "ul" acc1
    in ([emptyNode { nodeId = nid, nodeType = "list", nodeOrdered = Just False, nodeItems = Just itemRuns }], acc2)
  OrderedList _ items ->
    let (itemRuns, acc1) = mapAccumItems items acc
        (nid, acc2) = freshId "ul" acc1
    in ([emptyNode { nodeId = nid, nodeType = "list", nodeOrdered = Just True, nodeItems = Just itemRuns }], acc2)
  Table (ident, _, _) _ colspecs thead tbodies _ ->
    tableToNodes ident colspecs thead tbodies acc
  Figure (ident, _, _) caption content ->
    let (inner, acc1) = foldl blockStep ([], acc) content
        (capRuns, acc2) = captionToRuns caption acc1
        (nid, acc3) = pickId ident "fig" acc2
    in ([emptyNode { nodeId = nid, nodeType = "figure", nodeContentNode = listToMaybe inner, nodeCaption = capRuns }], acc3)
  HorizontalRule ->
    let (nid, acc1) = freshId "hr" acc
    in ([emptyNode { nodeId = nid, nodeType = "paragraph"
                  , nodeContent = Just [FxdRun "text" (Just "---") Nothing Nothing Nothing Nothing Nothing Nothing] }], acc1)
  Div (_, _, _) content ->
    foldl blockStep ([], acc) content
  BlockQuote content ->
    foldl blockStep ([], acc) content
  _ -> ([], acc)
  where
    blockStep (ns, a) b' =
      let (newNodes, a') = blockToNodes b' a
      in (ns ++ newNodes, a')

tableToNodes :: T.Text -> [ColSpec] -> TableHead -> [TableBody] -> Acc -> ([FxdNode], Acc)
tableToNodes ident _ thead tbodies acc =
  let (dsKey, acc1) = freshId "ds" acc
      colCount = max 1 (colspecsFromHead thead)
      colVals = V.fromList
        [ A.object
            [ "id" A..= ("c" <> T.pack (show i) :: T.Text)
            , "name" A..= ("Col " <> T.pack (show i) :: T.Text)
            , "type" A..= ("text" :: T.Text)
            ]
        | i <- [1 .. colCount]
        ]
      headerRows = map rowToJson (tableHeadRows thead)
      bodyRows = concatMap (map rowToJson . tableBodyRows) tbodies
      rowVals = V.fromList (headerRows ++ bodyRows)
      dataset = A.object ["columns" A..= A.Array colVals, "rows" A..= A.Array rowVals]
      acc2 = acc1 { accDatasets = KM.insert (K.fromText dsKey) dataset (accDatasets acc1) }
      (tblId, acc3) = pickId ident "tbl" acc2
  in ([emptyNode { nodeId = tblId, nodeType = "table", nodeDataset = Just dsKey }], acc3)
  where
    colspecsFromHead (TableHead _ rs) = maybe 0 (length . rowCells) (listToMaybe rs)
    tableHeadRows (TableHead _ rs) = rs
    tableBodyRows (TableBody _ _ _ rs) = rs
    rowCells (Row _ cs) = cs
    rowToJson (Row _ cells) =
      A.object [K.fromText ("c" <> T.pack (show i)) A..= cellJson c | (i, c) <- zip [1 :: Int ..] cells]
    cellJson (Cell _ _ _ _ blks) =
      A.object ["value" A..= blocksPlainText blks]

mapAccumItems :: [[Block]] -> Acc -> ([[FxdRun]], Acc)
mapAccumItems items acc = foldl go ([], acc) items
  where
    go (rs, a) item =
      let (runs, a') = blockItemsToRunsAcc item a
      in (rs ++ [runs], a')

blockItemsToRunsAcc :: [Block] -> Acc -> ([FxdRun], Acc)
blockItemsToRunsAcc blks acc =
  inlinesToRunsAcc (concatMap blockInlines blks) acc

inlinesToRunsAcc :: [Inline] -> Acc -> ([FxdRun], Acc)
inlinesToRunsAcc is acc = foldl inlineStep ([], acc) is
  where
    inlineStep (rs, a) i =
      let (r, a') = inlineToRunAcc i a
      in (rs ++ r, a')

inlineToRunAcc :: Inline -> Acc -> ([FxdRun], Acc)
inlineToRunAcc i acc = case i of
  Str t -> ([FxdRun "text" (Just t) Nothing Nothing Nothing Nothing Nothing Nothing], acc)
  Code _ t -> ([FxdRun "text" (Just t) Nothing Nothing Nothing Nothing Nothing (Just True)], acc)
  Strong [x] ->
    let (rs, a) = inlineToRunAcc x acc
    in (map addBold rs, a)
  Emph [x] ->
    let (rs, a) = inlineToRunAcc x acc
    in (map addItalic rs, a)
  Link _ alt (url, _) ->
    ([FxdRun "link" (Just (inlinePlainText alt)) (Just url) Nothing Nothing Nothing Nothing Nothing], acc)
  Math InlineMath tex ->
    ([FxdRun "math" Nothing Nothing Nothing (Just tex) Nothing Nothing Nothing], acc)
  LineBreak -> ([FxdRun "break" Nothing Nothing Nothing Nothing Nothing Nothing Nothing], acc)
  Note blks ->
    let (fnId, acc1) = freshId "fn" acc
        fnRuns = blockItemsToRuns (concatMap blocksToPlainBlocks blks)
        fnNode = emptyNode { nodeId = fnId, nodeType = "footnote", nodeContent = Just fnRuns }
        acc2 = acc1 { accExtra = fnNode : accExtra acc1 }
        marker = FxdRun "footnoteMarker" Nothing Nothing (Just fnId) Nothing Nothing Nothing Nothing
    in ([marker], acc2)
  _ -> ([FxdRun "text" (Just (inlinePlainText [i])) Nothing Nothing Nothing Nothing Nothing Nothing], acc)

addBold :: FxdRun -> FxdRun
addBold r = r { runWeight = Just 700 }

addItalic :: FxdRun -> FxdRun
addItalic r = r { runItalic = Just True }

captionToRuns :: Caption -> Acc -> (Maybe [FxdRun], Acc)
captionToRuns (Caption _ blks) acc =
  let (nodes, acc1) = foldl (\(ns, a) b ->
        let (n, a') = blockToNodes b a in (ns ++ n, a')) ([], acc) blks
      runs = concatMap (fromMaybe [] . nodeContent) nodes
  in (if null runs then Nothing else Just runs, acc1)

freshId :: T.Text -> Acc -> (T.Text, Acc)
freshId pref a =
  let n = accCounter a
  in (pref <> "_" <> T.pack (show n), a { accCounter = n + 1 })

pickId :: T.Text -> T.Text -> Acc -> (T.Text, Acc)
pickId ident pref a =
  if T.null ident then freshId pref a else (ident, a)

blockInlines :: Block -> [Inline]
blockInlines (Para is) = is
blockInlines (Plain is) = is
blockInlines _ = []

blockItemsToRuns :: [Block] -> [FxdRun]
blockItemsToRuns blks =
  let go (Str t) = FxdRun "text" (Just t) Nothing Nothing Nothing Nothing Nothing Nothing
      go (Code _ t) = FxdRun "text" (Just t) Nothing Nothing Nothing Nothing Nothing (Just True)
      go x = FxdRun "text" (Just (inlinePlainText [x])) Nothing Nothing Nothing Nothing Nothing Nothing
  in map go (concatMap blockInlines blks)

blocksToPlainBlocks :: Block -> [Block]
blocksToPlainBlocks b = case b of
  Para _ -> [b]
  Plain _ -> [b]
  _ -> [Plain (blockInlines b)]

inlinePlainText :: [Inline] -> T.Text
inlinePlainText = T.intercalate "" . map inlineText
  where
    inlineText (Str t) = t
    inlineText (Code _ t) = t
    inlineText (Math _ t) = t
    inlineText (Link _ alt _) = inlinePlainText alt
    inlineText (Image _ alt _) = inlinePlainText alt
    inlineText (Strong xs) = inlinePlainText xs
    inlineText (Emph xs) = inlinePlainText xs
    inlineText (Note _) = "*"
    inlineText LineBreak = "\n"
    inlineText SoftBreak = " "
    inlineText Space = " "
    inlineText _ = ""

blocksPlainText :: [Block] -> T.Text
blocksPlainText = T.intercalate " " . map blockText
  where
    blockText (Para is) = inlinePlainText is
    blockText (Plain is) = inlinePlainText is
    blockText _ = ""

metaToFxdMeta :: Meta -> FxdMeta
metaToFxdMeta (Meta m) = FxdMeta
  { metaTitle = metaLookupString "title" m
  , metaAuthors = metaLookupAuthors m
  , metaLanguage = metaLookupString "lang" m
  }

metaLookupString :: T.Text -> M.Map T.Text MetaValue -> Maybe T.Text
metaLookupString k m = case M.lookup k m of
  Just (MetaString t) -> Just t
  _ -> Nothing

metaLookupAuthors :: M.Map T.Text MetaValue -> [T.Text]
metaLookupAuthors m = case M.lookup "author" m of
  Just (MetaList xs) -> [t | MetaString t <- xs]
  Just (MetaString t) -> [t]
  _ -> []

emptyNode :: FxdNode
emptyNode =
  FxdNode "" "" Nothing Nothing Nothing Nothing Nothing Nothing Nothing Nothing Nothing Nothing Nothing Nothing Nothing
