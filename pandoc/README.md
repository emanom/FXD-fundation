# Pandoc → FXD

Convert any Pandoc-supported document to `.fxd`:

```bash
pandoc examples/sample.md -t path/to/fxd-writer.lua -o output.fxd
```

From this directory:

```bash
pandoc ../corpus/sources/minimal.md -t fxd-writer.lua -o ../fxd-example.fxd
```

Requires [Pandoc](https://pandoc.org/) **3.0+** (uses `ByteStringWriter` for binary zip output) and Node.js.

## Supported mappings

| Pandoc | FXD |
|--------|-----|
| Header | heading |
| Para | paragraph |
| CodeBlock | codeblock |
| BulletList / OrderedList | list |
| Figure | figure |
| Table | table + text dataset |
| Strong / Emph / Code / Link / Math | inline runs |
| Note | footnote + footnoteMarker |

Typed column inference and content-addressed image embedding are handled by the Node writer when assets are available; the Lua writer produces Core-profile documents.
