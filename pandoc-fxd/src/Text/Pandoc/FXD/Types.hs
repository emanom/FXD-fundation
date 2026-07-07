{-# LANGUAGE DeriveGeneric #-}
{-# LANGUAGE OverloadedStrings #-}
module Text.Pandoc.FXD.Types where

import qualified Data.Aeson.KeyMap as KM
import Data.Aeson (FromJSON, ToJSON, Value, withObject, (.:), (.:?), (.=), (.!=))
import Data.Aeson.Types (Parser)
import qualified Data.Aeson as A
import GHC.Generics (Generic)
import Data.Text (Text)

data FxdDocument = FxdDocument
  { fxdVersion :: Text
  , fxdProfile :: Text
  , fxdEngine  :: Maybe Text
  , fxdMeta    :: FxdMeta
  , fxdStyles  :: Maybe Value
  , fxdPage    :: Value
  , fxdNodes   :: [FxdNode]
  , fxdDatasets :: Maybe (KM.KeyMap Value)
  } deriving (Show, Generic)

data FxdMeta = FxdMeta
  { metaTitle    :: Maybe Text
  , metaAuthors  :: [Text]
  , metaLanguage :: Maybe Text
  } deriving (Show, Generic)

data FxdNode = FxdNode
  { nodeId       :: Text
  , nodeType     :: Text
  , nodeLevel    :: Maybe Int
  , nodeContent  :: Maybe [FxdRun]
  , nodeText     :: Maybe Text
  , nodeLang     :: Maybe Text
  , nodeOrdered  :: Maybe Bool
  , nodeItems    :: Maybe [[FxdRun]]
  , nodeDataset  :: Maybe Text
  , nodeChildren :: Maybe [FxdNode]
  , nodeCaption  :: Maybe [FxdRun]
  , nodeContentNode :: Maybe FxdNode
  , nodeSrc      :: Maybe Text
  , nodeAlt      :: Maybe Text
  , nodeIndex    :: Maybe [Text]
  } deriving (Show, Generic)

data FxdRun = FxdRun
  { runType   :: Text
  , runText   :: Maybe Text
  , runHref   :: Maybe Text
  , runTarget :: Maybe Text
  , runTex    :: Maybe Text
  , runWeight :: Maybe Int
  , runItalic :: Maybe Bool
  , runCode   :: Maybe Bool
  } deriving (Show, Generic)

instance FromJSON FxdDocument where
  parseJSON = withObject "FxdDocument" $ \o -> FxdDocument
    <$> o .: "version"
    <*> o .: "profile"
    <*> o .:? "engine"
    <*> o .: "meta"
    <*> o .:? "styles"
    <*> o .: "page"
    <*> o .: "nodes"
    <*> o .:? "datasets"

instance FromJSON FxdMeta where
  parseJSON = withObject "FxdMeta" $ \o -> FxdMeta
    <$> o .:? "title"
    <*> o .:? "authors" .!= []
    <*> o .:? "language"

instance FromJSON FxdNode where
  parseJSON = withObject "FxdNode" $ \o -> do
    nid   <- o .: "id"
    ntype <- o .: "type"
    level <- o .:? "level"
    (contentRuns, contentNode) <- parseNodeContent o ntype
    text_ <- o .:? "text"
    lang  <- o .:? "lang"
    ordered <- o .:? "ordered"
    items <- o .:? "items"
    dataset <- o .:? "dataset"
    children <- o .:? "children"
    caption <- o .:? "caption"
    src     <- o .:? "src"
    alt     <- o .:? "alt"
    idx     <- o .:? "index"
    pure FxdNode
      { nodeId = nid
      , nodeType = ntype
      , nodeLevel = level
      , nodeContent = contentRuns
      , nodeText = text_
      , nodeLang = lang
      , nodeOrdered = ordered
      , nodeItems = items
      , nodeDataset = dataset
      , nodeChildren = children
      , nodeCaption = caption
      , nodeContentNode = contentNode
      , nodeSrc = src
      , nodeAlt = alt
      , nodeIndex = idx
      }

parseNodeContent :: A.Object -> Text -> Parser (Maybe [FxdRun], Maybe FxdNode)
parseNodeContent o ntype
  | ntype == "figure" = do
      mn <- o .:? "content"
      pure (Nothing, mn)
  | otherwise = do
      mr <- o .:? "content"
      pure (mr, Nothing)

instance FromJSON FxdRun where
  parseJSON = withObject "FxdRun" $ \o -> FxdRun
    <$> o .: "type"
    <*> o .:? "text"
    <*> o .:? "href"
    <*> o .:? "target"
    <*> o .:? "tex"
    <*> o .:? "weight"
    <*> o .:? "italic"
    <*> o .:? "code"

instance ToJSON FxdDocument where
  toJSON d = A.object $ concat
    [ [ "version" .= fxdVersion d
      , "profile" .= fxdProfile d
      , "meta"    .= fxdMeta d
      , "page"    .= fxdPage d
      , "nodes"   .= fxdNodes d
      ]
    , maybe [] (\e -> ["engine" .= e]) (fxdEngine d)
    , maybe [] (\s -> ["styles" .= s]) (fxdStyles d)
    , maybe [] (\ds -> ["datasets" .= ds]) (fxdDatasets d)
    ]

instance ToJSON FxdMeta where
  toJSON m = A.object
    [ "title"    .= metaTitle m
    , "authors"  .= metaAuthors m
    , "language" .= metaLanguage m
    ]

instance ToJSON FxdNode where
  toJSON n = A.object $
    [ "id" .= nodeId n, "type" .= nodeType n ] ++
    maybe [] (\v -> ["level" .= v]) (nodeLevel n) ++
    contentFields n ++
    maybe [] (\v -> ["text" .= v]) (nodeText n) ++
    maybe [] (\v -> ["lang" .= v]) (nodeLang n) ++
    maybe [] (\v -> ["ordered" .= v]) (nodeOrdered n) ++
    maybe [] (\v -> ["items" .= v]) (nodeItems n) ++
    maybe [] (\v -> ["dataset" .= v]) (nodeDataset n) ++
    maybe [] (\v -> ["children" .= v]) (nodeChildren n) ++
    maybe [] (\v -> ["caption" .= v]) (nodeCaption n) ++
    maybe [] (\v -> ["src" .= v]) (nodeSrc n) ++
    maybe [] (\v -> ["alt" .= v]) (nodeAlt n) ++
    maybe [] (\v -> ["index" .= v]) (nodeIndex n)

contentFields n =
  case nodeContentNode n of
    Just cn -> ["content" .= cn]
    Nothing -> maybe [] (\v -> ["content" .= v]) (nodeContent n)

instance ToJSON FxdRun where
  toJSON r = A.object $
    ["type" .= runType r] ++
    maybe [] (\v -> ["text" .= v]) (runText r) ++
    maybe [] (\v -> ["href" .= v]) (runHref r) ++
    maybe [] (\v -> ["target" .= v]) (runTarget r) ++
    maybe [] (\v -> ["tex" .= v]) (runTex r) ++
    maybe [] (\v -> ["weight" .= v]) (runWeight r) ++
    maybe [] (\v -> ["italic" .= v]) (runItalic r) ++
    maybe [] (\v -> ["code" .= v]) (runCode r)
