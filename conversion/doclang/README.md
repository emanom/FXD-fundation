# DocLang bridge (Phase A export + Phase B import)

## Phase A — FXD → DocLang

Exports FXD documents to **DocLang v0.11** as:

- `.dclg` — bare XML (`<doclang xmlns="https://www.doclang.ai/ns/v0">`)
- `.dclx` — OPC ZIP (`document.xml`, `[Content_Types].xml`, `_rels/.rels`, optional `pages/`, `assets/`, `source`)

Typed table cells and formulas are flattened to OTSL display text and preserved under the FXD extension namespace:

`https://fxd.format/ns/doclang/1`

## Phase B — DocLang → FXD

Imports `.dclg` / `.dclx` / `.xml`:

- Semantics → FXD nodes (headings, paragraphs, lists, tables, pictures, code, footnotes, refs)
- `<location>` boxes + `pages/N.*` → PDF-facsimile placement (`meta.import.kind = doclang-facsimile`)
- `fxd:dataset` custom → typed columns + formula cells
- Unknown / non-FXD `custom` preserved under `meta.doclang` / `node.doclang` and re-emitted on export
- Read-tolerate **0.10** and **0.11** (vendored XSDs under `schemas/`); write remains strict 0.11

## Vendored schemas

```bash
# 0.11 (write + validate)
curl -fsSL https://raw.githubusercontent.com/doclang-project/doclang/main/doclang/schemas/0.11/doclang.xsd \
  -o conversion/doclang/schemas/0.11/doclang.xsd
# 0.10 (read-tolerant validate)
curl -fsSL https://raw.githubusercontent.com/doclang-project/doclang/v0.10.1/doclang/schemas/0.10/doclang.xsd \
  -o conversion/doclang/schemas/0.10/doclang.xsd
```

## CLI

```bash
npx fxd-to-doclang report.fxd -o report.dclx --format dclx --validate
npx doclang-to-fxd report.dclx -o report.fxd
```

## Reader

- **Export ▾ → Export DocLang** → `.dclx`
- **Open** accepts `.dclg` / `.dclx` (in-browser via `reader/fxd-doclang.js`)
