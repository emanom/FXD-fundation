# Upstream Pandoc contribution guide

This package is structured to drop into the [Pandoc](https://github.com/jgm/pandoc) tree with minimal renaming.

## Quick copy

From a Pandoc checkout:

```bash
cd pandoc-fxd
chmod +x scripts/prepare-upstream.sh
./scripts/prepare-upstream.sh /path/to/pandoc
```

## Module layout

| This repo | Pandoc target |
|-----------|---------------|
| `Text.Pandoc.Readers.FXD` | `src/Text/Pandoc/Readers/FXD.hs` |
| `Text.Pandoc.Writers.FXD` | `src/Text/Pandoc/Writers/FXD.hs` |
| `Text.Pandoc.FXD.*` | `src/Text/Pandoc/FXD/*` (internal) |

The public reader/writer modules mirror other formats (`Text.Pandoc.Readers.HTML`, `Text.Pandoc.Writers.HTML`, etc.).

**Not for upstream:** `app/Main.hs` (`pandoc-fxd` CLI) stays in this repo. Upstream Pandoc wires `readFXD` / `writeFXD` into the main binary; formula resolution via Node (`Text.Pandoc.FXD.Resolve`) is optional and can remain a foundation-repo bridge until a native engine exists.

## Integration checklist

1. Copy modules (see script above).
2. Add to `pandoc.cabal`:
   - `zip-archive`, `cryptonite`, `memory`, `base16-bytestring`, `base64-bytestring`
3. Register format in `Text.Pandoc.App` / reader and writer lists as `fxd`.
4. Wire `readFXD` / `writeFXD` into the binary reader/writer dispatch tables.
   - **Reader**: use the `ByteString` reader path (`.fxd` is a zip, not UTF-8 text).
5. Add golden tests under `test/fxd/` using files from `corpus/files/`.
6. Document in `doc/custom-readers-and-writers.md` that the Lua bridge remains available for older Pandoc builds.

## Reader / writer contract

- **Input**: `.fxd` is a binary zip (use `ByteString` reader path in Pandoc, not `Text`).
- **Output**: `writeFXD` returns strict `ByteString` zip bytes.
- **Tables**: datasets are split to `model/data/<key>.json`; profile becomes `FXD-Tables` when datasets are present.
- **Assets**: `data:` URI images are content-addressed under `assets/<hash16>.<ext>`.
- **Index**: `packFxd` derives `index/outline.json` and `index/entries.json` from heading nodes (mirrors `writer/fxd-writer.mjs`).
- **Resolved cache**: `openFxd` strips `datasets.*.resolved` on read so AST round-trips do not bloat zip output (mirrors `pandoc/unpack-json.mjs`). Re-resolve at pack time when needed.

## GHC / standalone package

The **library** depends only on `pandoc-types` and builds on GHC 9.14+:

```bash
cd pandoc-fxd && cabal test
```

The **`pandoc-fxd` CLI** in this repo shells out to the `pandoc` binary for non-FXD formats (no link to the Haskell `pandoc` library). Use it for local dev until native `fxd` lands upstream.

## Lua bridge

Until native `fxd` is in upstream Pandoc, users should continue with:

```bash
pandoc doc.md -t pandoc/fxd-writer.lua -o out.fxd
pandoc doc.fxd -f pandoc/fxd-reader.lua -t html -o out.html
```

## Test corpus

Conformance fixtures live in `corpus/files/` (build with `npm run corpus:build`). Pandoc sources for CLI/Lua smoke tests:

- `corpus/sources/minimal.md` — headings, lists, code
- `corpus/sources/typed-table.md` — pipe table → `FXD-Tables`
