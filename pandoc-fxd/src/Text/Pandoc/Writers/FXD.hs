{-# LANGUAGE OverloadedStrings #-}
-- | Upstream-facing Pandoc writer module (contrib path: @Text.Pandoc.Writers.FXD@).
module Text.Pandoc.Writers.FXD
  ( writeFXD
  , writeFXDBytes
  , writeFXDBytesIO
  ) where

import qualified Data.ByteString as BS
import Text.Pandoc.Definition (Pandoc)
import qualified Text.Pandoc.FXD.Writer as Internal

writeFXD :: Pandoc -> BS.ByteString
writeFXD = Internal.writeFXDBytes

writeFXDBytes :: Pandoc -> BS.ByteString
writeFXDBytes = Internal.writeFXDBytes

writeFXDBytesIO :: Bool -> Pandoc -> IO BS.ByteString
writeFXDBytesIO = Internal.writeFXDBytesIO
