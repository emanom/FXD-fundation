{-# LANGUAGE OverloadedStrings #-}
-- | Emit a minimal .fxd for cross-language interop tests.
-- Usage: cabal exec -- runghc -package pandoc-fxd tools/WriteSample.hs OUT.fxd
import System.Environment (getArgs)
import Text.Pandoc.Writers.FXD (writeFXDBytes)
import Text.Pandoc.Definition (Pandoc(..), Meta(..), Block(..), Inline(..))
import qualified Data.ByteString as BS

main :: IO ()
main = do
  [out] <- getArgs
  BS.writeFile out (writeFXDBytes (Pandoc (Meta mempty) [Para [Str "Interop"]]))
