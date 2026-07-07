{-# LANGUAGE OverloadedStrings #-}
-- | Upstream-facing Pandoc reader module (contrib path: @Text.Pandoc.Readers.FXD@).
module Text.Pandoc.Readers.FXD
  ( readFXD
  , readFXDBytes
  ) where

import qualified Data.ByteString as BS
import qualified Data.Text as T
import qualified Data.Text.Encoding as TE
import Text.Pandoc.Definition (Pandoc)
import qualified Text.Pandoc.FXD.Reader as Internal

readFXD :: T.Text -> Either String Pandoc
readFXD = Internal.readFXDBytes . TE.encodeUtf8

readFXDBytes :: BS.ByteString -> Either String Pandoc
readFXDBytes = Internal.readFXDBytes
