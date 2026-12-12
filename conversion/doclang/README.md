# DocLang bridge (Phase A — FXD → DocLang)

Exports FXD documents to **DocLang v0.11** as:

- `.dclg` — bare XML (`<doclang xmlns="https://www.doclang.ai/ns/v0">`)
- `.dclx` — OPC ZIP (`document.xml`, `[Content_Types].xml`, `_rels/.rels`, optional `pages/`, `assets/`, `source`)

Typed table cells and formulas are flattened to OTSL display text and preserved under the FXD extension namespace:

`https://fxd.format/ns/doclang/1`

## Vendored schema

`schemas/0.11/doclang.xsd` is copied from [doclang-project/doclang](https://github.com/doclang-project/doclang) (Apache-2.0). Re-fetch when bumping the pin:

```bash
curl -fsSL https://raw.githubusercontent.com/doclang-project/doclang/main/doclang/schemas/0.11/doclang.xsd \
  -o conversion/doclang/schemas/0.11/doclang.xsd
```

Validate with `xmllint` (CI / `fxd-to-doclang --validate`).

## CLI

```bash
npx fxd-to-doclang report.fxd -o report.dclg --validate
npx fxd-to-doclang report.fxd -o report.dclx --format dclx --source original.pdf
```

## Reader

**Export ▾ → Export DocLang** downloads a `.dclx` archive (in-browser via `reader/fxd-doclang.js`).

## Phase B (not in this slice)

DocLang → FXD import: open `.dclg` / `.dclx`, map semantics + `location` boxes + `pages/N.png` into the facsimile model, restore `fxd:*` custom blocks.
