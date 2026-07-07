{-# LANGUAGE OverloadedStrings #-}
module Text.Pandoc.FXD.Reader
  ( readFXDBytes
  ) where

import qualified Data.ByteString as BS
import Text.Pandoc.Definition (Pandoc(..))
import Text.Pandoc.FXD.Container (FxdParts(..), openFxd)
import Text.Pandoc.FXD.Convert (fxdMetaToMeta, fxdNodesToBlocks)
import Text.Pandoc.FXD.Types (fxdMeta, fxdNodes)

readFXDBytes :: BS.ByteString -> Either String Pandoc
readFXDBytes bs = case openFxd bs of
  Left e -> Left e
  Right parts ->
    let doc = partsDocument parts
    in Right $ Pandoc (fxdMetaToMeta (fxdMeta doc))
                      (fxdNodesToBlocks (fxdNodes doc) (partsDatasets parts))
