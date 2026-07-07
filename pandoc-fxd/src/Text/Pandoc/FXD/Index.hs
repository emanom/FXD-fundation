{-# LANGUAGE OverloadedStrings #-}
module Text.Pandoc.FXD.Index
  ( buildIndexParts
  , applyIndexTags
  ) where

import qualified Data.Aeson as A
import qualified Data.Map.Strict as M
import qualified Data.Text as T
import Data.Char (isDigit, isSpace)
import Data.List (sortBy)
import Data.Maybe (fromMaybe)
import Data.Ord (comparing)
import Text.Pandoc.FXD.Types (FxdNode(..), FxdRun(..))

buildIndexParts :: [FxdNode] -> (A.Value, A.Value)
buildIndexParts nodes =
  let tagged = applyIndexTags nodes
      outline = A.toJSON [ outlineEntry n | n <- tagged, nodeType n == "heading" ]
      entries = A.toJSON (buildEntries tagged)
  in (outline, entries)

outlineEntry :: FxdNode -> A.Value
outlineEntry n = A.object
  [ "nodeId" A..= nodeId n
  , "level"  A..= fromMaybe 1 (nodeLevel n)
  , "title"  A..= plainTextRuns (fromMaybe [] (nodeContent n))
  ]

buildEntries :: [FxdNode] -> [A.Value]
buildEntries nodes =
  let pairs = concatMap entryPairs (walkNodes nodes)
      grouped = M.fromListWith (++) [(term, [nid]) | (term, nid) <- pairs]
  in [ A.object ["term" A..= term, "nodes" A..= A.toJSON nids]
     | (term, nids) <- sortBy (comparing fst) (M.toList grouped)
     ]
  where
    entryPairs n =
      [ (term, nodeId n) | term <- fromMaybe [] (nodeIndex n) ]

applyIndexTags :: [FxdNode] -> [FxdNode]
applyIndexTags = map applyNodeIndex . walkNodes

applyNodeIndex :: FxdNode -> FxdNode
applyNodeIndex n =
  let n' = case nodeChildren n of
        Just cs -> n { nodeChildren = Just (applyIndexTags cs) }
        Nothing -> n
  in case nodeType n' of
       "heading" ->
         let title = plainTextRuns (fromMaybe [] (nodeContent n'))
             terms = indexTermsForNode n' title
         in n' { nodeIndex = Just terms }
       _ -> n'

indexTermsForNode :: FxdNode -> T.Text -> [T.Text]
indexTermsForNode n title =
  case nodeIndex n of
    Just ts | not (null ts) -> ts
    _ | nodeType n == "heading" -> deriveHeadingIndexTerms title
    _ -> []

deriveHeadingIndexTerms :: T.Text -> [T.Text]
deriveHeadingIndexTerms title =
  let cleaned = stripSectionNumber title
  in if T.null cleaned then [] else dedupeTerms (baseTerms cleaned)

baseTerms :: T.Text -> [T.Text]
baseTerms cleaned =
  case T.break isSubtitleSep cleaned of
    (before, rest)
      | T.null rest -> [cleaned]
      | otherwise   ->
          let subtitle = T.strip (T.drop 1 rest)
          in if T.null subtitle then [cleaned] else [T.strip before, subtitle]
  where
    isSubtitleSep c = c `elem` ['\8212', '\8211', ':']  -- em dash, en dash, colon

dedupeTerms :: [T.Text] -> [T.Text]
dedupeTerms = foldr add [] 
  where
    add t acc
      | T.null (T.strip t) = acc
      | any ((== T.toLower t) . T.toLower) acc = acc
      | otherwise = t : acc

stripSectionNumber :: T.Text -> T.Text
stripSectionNumber = T.strip . dropNumericPrefix . T.strip
  where
    dropNumericPrefix t
      | T.null t = t
      | not (isDigit (T.head t)) = t
      | otherwise = T.pack (dropWhile isSpace (skipNumber (T.unpack t)))
    skipNumber [] = []
    skipNumber cs@(c:rest)
      | isDigit c = skipNumber (dropDigits rest)
      | c == '.'    = skipNumber (dropWhile (== '.') rest)
      | otherwise   = cs
    dropDigits = dropWhile isDigit

plainTextRuns :: [FxdRun] -> T.Text
plainTextRuns rs = T.concat [fromMaybe "" (runText r) | r <- rs, runType r == "text"]

walkNodes :: [FxdNode] -> [FxdNode]
walkNodes = concatMap walkNode

walkNode :: FxdNode -> [FxdNode]
walkNode n = n : concatMap walkNode (fromMaybe [] (nodeChildren n))
