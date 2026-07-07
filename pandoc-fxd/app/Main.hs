{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE OverloadedStrings #-}
module Main where

import qualified Data.Aeson as A
import qualified Data.ByteString as BS
import qualified Data.ByteString.Lazy as BL
import qualified Data.Text as T
import qualified Data.Text.Encoding as TE
import qualified Data.Text.IO as TIO
import Data.Char (toLower)
import System.FilePath (takeExtension)
import System.Exit (ExitCode (..))
import System.Process (readProcessWithExitCode)
import Options.Applicative
import Text.Pandoc.Definition (Pandoc(..))
import Text.Pandoc.Readers.FXD (readFXDBytes)
import Text.Pandoc.Writers.FXD (writeFXDBytesIO)

data Mode
  = ToFxd
      { toInput    :: FilePath
      , toOutput   :: FilePath
      , toFormat   :: Maybe T.Text
      , toResolve  :: Bool
      }
  | FromFxd
      { fromInput  :: FilePath
      , fromOutput :: FilePath
      , fromFormat :: T.Text
      }

main :: IO ()
main = execParser opts >>= run

opts :: ParserInfo Mode
opts = info (mode <**> helper)
  (fullDesc <> progDesc "Convert between FXD and other formats (requires pandoc on PATH)")

mode :: Parser Mode
mode = subparser
  ( command "to-fxd"
      ( info
          (ToFxd <$> inputArg <*> outputArg <*> optional formatArg <*> resolveFlag)
          (progDesc "Convert a Pandoc-readable file to .fxd")
      )
  <> command "from-fxd"
      ( info
          (FromFxd <$> inputArg <*> outputArg <*> fromFormatArg)
          (progDesc "Convert .fxd to another format via Pandoc")
      )
  )

inputArg :: Parser FilePath
inputArg = strOption (long "input" <> short 'i' <> metavar "FILE" <> help "Input file")

outputArg :: Parser FilePath
outputArg = strOption (long "output" <> short 'o' <> metavar "FILE" <> help "Output file")

formatArg :: Parser T.Text
formatArg = strOption
  ( long "from" <> metavar "FORMAT" <> help "Pandoc input format (default: from extension)" )

fromFormatArg :: Parser T.Text
fromFormatArg = option str
  ( long "to" <> metavar "FORMAT" <> value "html"
      <> help "Pandoc output format for from-fxd (default: html)"
  )

resolveFlag :: Parser Bool
resolveFlag = switch
  ( long "resolve-formulas" <> help "Resolve FXD-Tables formulas via Node (writer/resolve-datasets.mjs)" )

run :: Mode -> IO ()
run = \case
  ToFxd inp out fmt resolve -> do
    doc <- readPandocFile inp fmt
    bs <- writeFXDBytesIO resolve doc
    BS.writeFile out bs
    putStrLn $ "Wrote FXD: " ++ out
  FromFxd inp out fmt -> do
    bs <- BS.readFile inp
    case readFXDBytes bs of
      Left e -> fail e
      Right doc -> do
        outText <- writePandocFile doc fmt
        TIO.writeFile out outText
        putStrLn $ "Wrote " ++ T.unpack fmt ++ ": " ++ out

readPandocFile :: FilePath -> Maybe T.Text -> IO Pandoc
readPandocFile path fmtHint = do
  let fmt = maybe (formatFromExt path) id fmtHint
  (code, out, err) <-
    readProcessWithExitCode "pandoc" ["-f", T.unpack fmt, "-t", "json", path] ""
  if code /= ExitSuccess
    then fail ("pandoc read failed: " ++ err)
    else case A.eitherDecode (BL.fromStrict (TE.encodeUtf8 (T.pack out))) of
           Left e  -> fail ("pandoc JSON decode failed: " ++ e)
           Right d -> pure d

writePandocFile :: Pandoc -> T.Text -> IO T.Text
writePandocFile doc fmt = do
  let json = BL.toStrict (A.encode doc)
  (code, out, err) <-
    readProcessWithExitCode "pandoc" ["-f", "json", "-t", T.unpack fmt]
      (T.unpack (TE.decodeUtf8 json))
  if code /= ExitSuccess
    then fail ("pandoc write failed: " ++ err)
    else pure (T.pack out)

formatFromExt :: FilePath -> T.Text
formatFromExt path =
  case map toLower (takeExtension path) of
    ".md"        -> "markdown"
    ".markdown"  -> "markdown"
    ".html"      -> "html"
    ".htm"       -> "html"
    ".tex"       -> "latex"
    ".json"      -> "json"
    ".docx"      -> "docx"
    ".odt"       -> "odt"
    ".rst"       -> "rst"
    ".org"       -> "org"
    ".txt"       -> "markdown"
    ext | not (null ext) -> T.pack (drop 1 ext)
    _  -> "markdown"
