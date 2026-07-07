{-# LANGUAGE OverloadedStrings #-}
module Main where

import qualified Data.ByteString as BS
import qualified Data.Text as T
import qualified Codec.Archive.Zip as Zip
import qualified Data.ByteString.Lazy as BL
import Data.List (isPrefixOf)
import System.Directory (doesFileExist)
import System.FilePath ((</>))
import Test.Tasty (TestTree, defaultMain, testGroup)
import Test.Tasty.HUnit (assertFailure, testCase, (@?=))
import Text.Pandoc.Definition (Pandoc(..), Block(..), Inline(..), Meta(..))
import Text.Pandoc.Readers.FXD (readFXDBytes)
import Text.Pandoc.Writers.FXD (writeFXDBytes, writeFXDBytesIO)

corpusDir :: FilePath
corpusDir = ".." </> "corpus" </> "files"

corpusFiles :: [FilePath]
corpusFiles =
  [ "01-minimal-paragraph.fxd"
  , "02-headings.fxd"
  , "03-list.fxd"
  , "04-codeblock.fxd"
  , "05-image.fxd"
  , "08-footnotes.fxd"
  ]

main :: IO ()
main = defaultMain $ testGroup "pandoc-fxd"
  $ map roundTripCorpus corpusFiles
  ++ [ testCase "writer produces non-empty zip" writerNonEmpty
     , testCase "typed table corpus reads a Table block" tableCorpus
     , testCase "pack derives outline from headings" indexOutline
     , testCase "data-uri images become content-addressed assets" dataUriAsset
     , testCase "FXD-Tables formulas resolve when requested" formulaResolve
     , testCase "resolved cache stripped on read round-trip" resolvedStripped
     ]

roundTripCorpus :: FilePath -> Test.Tasty.TestTree
roundTripCorpus name =
  testCase ("round-trip " ++ name) $ do
    let path = corpusDir </> name
    exists <- doesFileExist path
    if not exists
      then assertFailure $ "missing corpus file: " ++ path ++ " (run npm run corpus:build)"
      else do
        bs <- BS.readFile path
        case readFXDBytes bs of
          Left e -> assertFailure e
          Right doc -> do
            let out = writeFXDBytes doc
            case readFXDBytes out of
              Left e2 -> assertFailure e2
              Right doc2 ->
                let Pandoc _ bs1 = doc
                    Pandoc _ bs2 = doc2
                in length bs1 @?= length bs2

writerNonEmpty :: IO ()
writerNonEmpty = do
  let doc = Pandoc (Meta mempty)
        [ Header 1 ("h1", [], []) [Str "Hello"]
        , Para [Str "World."]
        ]
  let bs = writeFXDBytes doc
  if BS.null bs then assertFailure "empty fxd output" else pure ()

tableCorpus :: IO ()
tableCorpus = do
  let path = corpusDir </> "06-typed-table.fxd"
  exists <- doesFileExist path
  if not exists
    then assertFailure "missing 06-typed-table.fxd"
    else do
      bs <- BS.readFile path
      case readFXDBytes bs of
        Left e -> assertFailure e
        Right (Pandoc _ blks) ->
          if any isTable blks then pure () else assertFailure "expected Table block"

isTable :: Block -> Bool
isTable (Table _ _ _ _ _ _) = True
isTable _ = False

indexOutline :: IO ()
indexOutline = do
  let doc = Pandoc (Meta mempty)
        [ Header 1 ("h1", [], []) [Str "Executive Summary"]
        , Para [Str "Body."]
        ]
      bs = writeFXDBytes doc
      arch = Zip.toArchive (BL.fromStrict bs)
      files = [(Zip.eRelativePath e, BL.toStrict (Zip.fromEntry e)) | e <- Zip.zEntries arch]
  case lookup "index/outline.json" files of
    Nothing -> assertFailure "missing index/outline.json"
    Just outlineBs ->
      if "Executive Summary" `BS.isInfixOf` outlineBs
        then pure ()
        else assertFailure "outline missing heading title"

dataUriAsset :: IO ()
dataUriAsset = do
  let pngB64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
      src = "data:image/png;base64," ++ pngB64
      doc = Pandoc (Meta mempty)
        [ Para [Image ("", [], []) [Str "dot"] (T.pack src, "")] ]
      bs = writeFXDBytes doc
      arch = Zip.toArchive (BL.fromStrict bs)
      assets = [Zip.eRelativePath e | e <- Zip.zEntries arch, "assets/" `isPrefixOf` Zip.eRelativePath e]
  if null assets then assertFailure "expected assets/ part" else pure ()

formulaResolve :: IO ()
formulaResolve = do
  let path = corpusDir </> "06-typed-table.fxd"
  exists <- doesFileExist path
  scriptExists <- doesFileExist "../writer/resolve-datasets.mjs"
  if not exists
    then assertFailure "missing 06-typed-table.fxd"
    else if not scriptExists
      then assertFailure "missing writer/resolve-datasets.mjs"
      else do
        bs <- BS.readFile path
        case readFXDBytes bs of
          Left e -> assertFailure e
          Right doc -> do
            out <- writeFXDBytesIO True doc
            let arch = Zip.toArchive (BL.fromStrict out)
                files = [(Zip.eRelativePath e, BL.toStrict (Zip.fromEntry e)) | e <- Zip.zEntries arch]
            case [b | (p, b) <- files, "model/data/" `isPrefixOf` p] of
              [] -> assertFailure "expected dataset part"
              (dsBs:_) ->
                if "\"resolved\"" `BS.isInfixOf` dsBs then pure () else assertFailure "missing resolved map"

resolvedStripped :: IO ()
resolvedStripped = do
  let path = corpusDir </> "06-typed-table.fxd"
  exists <- doesFileExist path
  if not exists
    then assertFailure "missing 06-typed-table.fxd"
    else do
      bs <- BS.readFile path
      case readFXDBytes bs of
        Left e -> assertFailure e
        Right doc -> do
          let out = writeFXDBytes doc
          if "\"resolved\"" `BS.isInfixOf` out
            then assertFailure "resolved cache should be stripped on round-trip"
            else pure ()
