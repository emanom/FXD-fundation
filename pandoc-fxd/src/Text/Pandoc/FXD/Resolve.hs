{-# LANGUAGE OverloadedStrings #-}
module Text.Pandoc.FXD.Resolve
  ( resolveDatasets
  , defaultResolveScript
  ) where

import Control.Monad (filterM)
import qualified Data.Aeson as A
import qualified Data.Aeson.KeyMap as KM
import qualified Data.ByteString.Lazy as BL
import qualified Data.Text as T
import qualified Data.Text.Encoding as TE
import System.Directory (doesFileExist)
import System.Environment (lookupEnv)
import System.Exit (ExitCode (..))
import System.Process (readProcessWithExitCode)

resolveDatasets :: FilePath -> KM.KeyMap A.Value -> IO (KM.KeyMap A.Value)
resolveDatasets scriptPath datasets
  | KM.null datasets = pure datasets
  | otherwise = KM.fromList <$> mapM resolvePair (KM.toList datasets)
  where
    resolvePair (k, v) = do
      resolved <- resolveDataset scriptPath v
      pure (k, resolved)

resolveDataset :: FilePath -> A.Value -> IO A.Value
resolveDataset scriptPath v = do
  exists <- doesFileExist scriptPath
  if not exists
    then pure v
    else do
      let input = T.unpack (TE.decodeUtf8 (BL.toStrict (A.encode v)))
      (code, out, err) <- readProcessWithExitCode "node" [scriptPath] input
      if code /= ExitSuccess
        then fail ("resolve-datasets.mjs failed: " ++ err)
        else case A.eitherDecode (BL.fromStrict (TE.encodeUtf8 (T.pack out))) of
               Left e  -> fail ("resolve-datasets.mjs invalid JSON: " ++ e)
               Right j -> pure j

defaultResolveScript :: IO FilePath
defaultResolveScript = do
  envScript <- lookupEnv "FXD_RESOLVE_SCRIPT"
  case envScript of
    Just p -> pure p
    Nothing -> do
      let candidates =
            [ "writer/resolve-datasets.mjs"
            , "../writer/resolve-datasets.mjs"
            , "../../writer/resolve-datasets.mjs"
            ]
      found <- filterM doesFileExist candidates
      case found of
        (p:_) -> pure p
        []    -> pure "writer/resolve-datasets.mjs"
