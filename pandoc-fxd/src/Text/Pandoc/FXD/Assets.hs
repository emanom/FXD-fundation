{-# LANGUAGE OverloadedStrings #-}
module Text.Pandoc.FXD.Assets
  ( resolveImageSrc
  ) where

import qualified Data.ByteString as BS
import qualified Data.ByteString.Base64 as B64
import qualified Data.Map.Strict as M
import qualified Data.Text as T
import qualified Data.Text.Encoding as TE
import Text.Pandoc.FXD.Container (sha256Hex)

resolveImageSrc
  :: M.Map FilePath BS.ByteString
  -> T.Text
  -> (T.Text, M.Map FilePath BS.ByteString)
resolveImageSrc assets src =
  case ingestDataUri src of
    Nothing -> (src, assets)
    Just (path, bytes) ->
      (T.pack path, M.insert path bytes assets)

ingestDataUri :: T.Text -> Maybe (FilePath, BS.ByteString)
ingestDataUri src
  | "data:" `T.isPrefixOf` src =
      let rest = T.drop 5 src
      in case T.breakOn ";base64," rest of
           (mime, b64)
             | not (T.null b64) -> decodeAsset (mimeToExt mime) b64
           _ -> Nothing
  | otherwise = Nothing

decodeAsset :: String -> T.Text -> Maybe (FilePath, BS.ByteString)
decodeAsset ext b64 =
  let bytes = B64.decodeLenient (TE.encodeUtf8 b64)
  in if BS.null bytes
       then Nothing
       else
         let hash = T.take 16 (sha256Hex bytes)
             path = "assets/" ++ T.unpack hash ++ "." ++ ext
         in Just (path, bytes)

mimeToExt :: T.Text -> String
mimeToExt mime =
  case T.takeWhile (/= ';') mime of
    "image/png"     -> "png"
    "image/jpeg"    -> "jpg"
    "image/gif"     -> "gif"
    "image/webp"    -> "webp"
    "image/svg+xml" -> "svg"
    other           -> case T.stripPrefix "image/" other of
      Just sub | not (T.null sub) -> T.unpack sub
      _           -> "bin"
