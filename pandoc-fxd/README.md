# pandoc-fxd

Haskell library for bidirectional conversion between FXD (`.fxd` zip containers) and [Pandoc's AST](https://hackage.haskell.org/package/pandoc-types). Intended as the upstream contribution path for native `pandoc -f fxd -t html` support.

## Status

| Component | Status |
|-----------|--------|
| `Text.Pandoc.Readers.FXD` / `Writers.FXD` | Upstream-facing module paths |
| `Text.Pandoc.FXD.Convert` | Headings, paragraphs, lists, code, images, tables, figures, footnotes, refs |
| `Text.Pandoc.FXD.Container` | Zip pack/unpack, manifest hashes, index + assets |
| `Text.Pandoc.FXD.Index` | Outline / back-of-book index derivation |
| `pandoc-fxd` CLI executable | Enabled — shells to `pandoc` on PATH (no libpandoc link) |
| Lua bridge (`pandoc/fxd-reader.lua`) | Working via `ByteStringReader` |

## Build

Requires GHC ≥ 9.8 and `cabal-install`:

```bash
cd pandoc-fxd
cabal update    # first time only
cabal build
cabal test      # needs corpus: npm run corpus:build (from repo root)
```

## API

```haskell
import Text.Pandoc.Readers.FXD (readFXD, readFXDBytes)
import Text.Pandoc.Writers.FXD (writeFXD, writeFXDBytes)

-- FXD bytes → Pandoc AST
case readFXDBytes bs of
  Left err -> ...
  Right doc -> ...

-- Pandoc AST → FXD bytes (includes model/data/*.json for tables)
let out = writeFXDBytes doc
```

Internal modules live under `Text.Pandoc.FXD.*` for shared types, container I/O, and conversion logic.

## Interim Pandoc usage (Lua)

Until this library lands in upstream Pandoc, use the Lua custom reader/writer:

```bash
# Markdown → FXD
pandoc corpus/sources/minimal.md -t pandoc/fxd-writer.lua -o out.fxd

# FXD → HTML
pandoc corpus/files/01-minimal-paragraph.fxd -f pandoc/fxd-reader.lua -t html -o out.html
```

The Lua reader requires `ByteStringReader` (binary zip input) and Node.js for `unpack-json.mjs`.

## CLI (`pandoc-fxd`)

Requires `pandoc` on `PATH` (uses subprocess JSON bridge, not the Haskell `pandoc` library):

```bash
cd pandoc-fxd && cabal build pandoc-fxd

# Markdown → FXD
cabal run pandoc-fxd -- to-fxd -i ../corpus/sources/minimal.md -o ../fxd-example.fxd

# FXD → HTML
cabal run pandoc-fxd -- from-fxd -i ../corpus/files/01-minimal-paragraph.fxd -o ../out.html

# FXD-Tables: resolve formulas via Node (writer/resolve-datasets.mjs)
cabal run pandoc-fxd -- to-fxd -i ../corpus/sources/typed-table.md -o out.fxd --resolve-formulas
```

Run from the repo root (or set `FXD_RESOLVE_SCRIPT`) so formula resolution can find `writer/resolve-datasets.mjs`.

## Roadmap

1. PR to Pandoc — see [`UPSTREAM.md`](UPSTREAM.md).
2. Native formula engine in Haskell (today: Node bridge for `FXD-Tables`).
