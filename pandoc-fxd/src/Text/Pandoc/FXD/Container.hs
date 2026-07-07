{-# LANGUAGE OverloadedStrings #-}
module Text.Pandoc.FXD.Container
  ( openFxd
  , packFxd
  , FxdParts(..)
  , sha256Hex
  ) where

import qualified Data.Aeson as A
import qualified Data.Aeson.Key as K
import qualified Data.Aeson.KeyMap as KM
import qualified Data.ByteString as BS
import qualified Data.ByteString.Lazy as BL
import qualified Data.ByteString.Base16 as B16
import qualified Data.Text as T
import qualified Data.Text.Encoding as TE
import Codec.Archive.Zip
import Crypto.Hash (hashWith, SHA256(..))
import Data.ByteArray (convert)
import Data.Maybe (fromMaybe)
import Text.Pandoc.FXD.Index (buildIndexParts, applyIndexTags)
import Text.Pandoc.FXD.Types (FxdDocument(..))
import qualified Data.Map.Strict as M

data FxdParts = FxdParts
  { partsDocument :: FxdDocument
  , partsDatasets :: KM.KeyMap A.Value
  } deriving (Show)

sha256Hex :: BS.ByteString -> T.Text
sha256Hex bs = TE.decodeUtf8 . B16.encode . convert $ hashWith SHA256 bs

openFxd :: BS.ByteString -> Either String FxdParts
openFxd bytes =
  let arch = toArchive (BL.fromStrict bytes)
      files = archiveFiles arch
  in case lookup "model/document.json" files of
       Nothing -> Left "missing model/document.json"
       Just bs' -> case A.eitherDecodeStrict bs' of
         Left e  -> Left e
         Right d -> Right FxdParts
           { partsDocument = d { fxdDatasets = Nothing }
           , partsDatasets = collectDatasets files
           }

archiveFiles :: Archive -> [(FilePath, BS.ByteString)]
archiveFiles arch =
  [(eRelativePath e, BL.toStrict (fromEntry e)) | e <- zEntries arch]

collectDatasets :: [(FilePath, BS.ByteString)] -> KM.KeyMap A.Value
collectDatasets files =
  KM.fromList
    [ (K.fromText key, stripDatasetCache val)
    | (path, bs') <- files
    , "model/data/" `isPrefixOf` path
    , ".json" `isSuffixOf` path
    , let rest = drop (length ("model/data/" :: FilePath)) path
          key  = T.pack (takeWhile (/= '.') rest)
          val  = case A.eitherDecodeStrict bs' of Right v -> v; _ -> A.Null
    ]

-- | Drop pack-time caches so read → write round-trips stay lean (mirrors unpack-json.mjs).
stripDatasetCache :: A.Value -> A.Value
stripDatasetCache (A.Object o) = A.Object (KM.delete "resolved" o)
stripDatasetCache v = v

packFxd :: FxdDocument -> KM.KeyMap A.Value -> M.Map FilePath BS.ByteString -> BS.ByteString
packFxd doc datasets assets =
  let taggedNodes = applyIndexTags (fxdNodes doc)
      (outlineJson, entriesJson) = buildIndexParts taggedNodes
      bodyDoc = (doc { fxdNodes = taggedNodes, fxdDatasets = Nothing })
      docJson = BL.toStrict (A.encode bodyDoc)
      dataParts =
        [ ("model/data/" ++ T.unpack (K.toText k) ++ ".json", BL.toStrict (A.encode v))
        | (k, v) <- KM.toList datasets
        ]
      assetParts = M.toList assets
      indexParts =
        [ ("index/outline.json", BL.toStrict (A.encode outlineJson))
        , ("index/entries.json", BL.toStrict (A.encode entriesJson))
        ]
      allParts = ("model/document.json", docJson) : dataParts ++ indexParts ++ assetParts
      hashes = [(p, sha256Hex b) | (p, b) <- allParts]
      manifest = A.object
        [ "format"  A..= ("FXD" :: T.Text)
        , "version" A..= fxdVersion doc
        , "profile" A..= fxdProfile doc
        , "engine"  A..= fromMaybe ("0.1.0" :: T.Text) (fxdEngine doc)
        , "parts"   A..= A.object [K.fromText (T.pack p) A..= h | (p, h) <- hashes]
        ]
      manifestBs = BL.toStrict (A.encode manifest)
      files = allParts ++ [("manifest.json", manifestBs)]
      arch = foldr (addEntryToArchive . fileToEntry) emptyArchive files
  in BL.toStrict (fromArchive arch)

fileToEntry :: (FilePath, BS.ByteString) -> Entry
fileToEntry (path, bs') = toEntry path 0 (BL.fromStrict bs')

isPrefixOf :: String -> String -> Bool
isPrefixOf pre s = pre == take (length pre) s

isSuffixOf :: String -> String -> Bool
isSuffixOf suf s = suf == drop (length s - length suf) s
