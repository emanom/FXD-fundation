{-# LANGUAGE OverloadedStrings #-}
module Text.Pandoc.FXD.Writer
  ( writeFXDBytes
  , writeFXDBytesIO
  ) where

import qualified Data.Aeson as A
import qualified Data.Aeson.KeyMap as KM
import qualified Data.ByteString as BS
import qualified Data.Text as T
import Text.Pandoc.Definition (Pandoc(..))
import Text.Pandoc.FXD.Container (packFxd)
import Text.Pandoc.FXD.Types
import Text.Pandoc.FXD.Convert (FxdBuild(..), metaToFxdMeta, pandocToFxdBuild)
import Text.Pandoc.FXD.Resolve (defaultResolveScript, resolveDatasets)

defaultPage :: A.Value
defaultPage = A.object
  [ "width" A..= (612 :: Int)
  , "height" A..= (792 :: Int)
  , "unit" A..= ("pt" :: T.Text)
  , "margins" A..= A.object
      [ "top" A..= (72 :: Int), "right" A..= (72 :: Int)
      , "bottom" A..= (72 :: Int), "left" A..= (72 :: Int)
      ]
  ]

defaultStyles :: A.Value
defaultStyles = A.object
  [ "tokens" A..= (A.object [] :: A.Value)
  , "typeScale" A..= (A.object [] :: A.Value)
  ]

writeFXDBytes :: Pandoc -> BS.ByteString
writeFXDBytes doc = packDoc doc (pandocToFxdBuild doc)

writeFXDBytesIO :: Bool -> Pandoc -> IO BS.ByteString
writeFXDBytesIO resolveFormulas doc = do
  let build = pandocToFxdBuild doc
  datasets <-
    if resolveFormulas && not (KM.null (buildDatasets build))
      then do
        script <- defaultResolveScript
        resolveDatasets script (buildDatasets build)
      else pure (buildDatasets build)
  pure $ packDoc doc build { buildDatasets = datasets }

packDoc :: Pandoc -> FxdBuild -> BS.ByteString
packDoc doc build =
  let Pandoc m _ = doc
      FxdBuild nodes datasets assets = build
      profile = if KM.null datasets then "FXD-Core" else "FXD-Tables"
      fxdDoc = FxdDocument
        { fxdVersion = "1.0"
        , fxdProfile = profile
        , fxdEngine = Just "0.1.0"
        , fxdMeta = metaToFxdMeta m
        , fxdStyles = Just defaultStyles
        , fxdPage = defaultPage
        , fxdNodes = nodes
        , fxdDatasets = Nothing
        }
  in packFxd fxdDoc datasets assets
