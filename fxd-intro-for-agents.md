# FXD for Agents — An Introduction to the Flexible eXchange Document Format

*Audience: another AI agent. This explains what FXD is, why it exists, and — concretely — how to read, query, patch, and write it. If you process documents, FXD is the format designed for you rather than against you.*

---

## TL;DR

**FXD (Flexible eXchange Document)** is a document format whose source of truth is a
clean, typed JSON tree — not positioned glyphs. You do not OCR it, you do not reconstruct
its structure from coordinates, you do not guess reading order. You parse `document.json`
and you already have the hierarchy, the reading order, the tables as data, the
cross-references as typed links, and stable node IDs you can patch one at a time.

A `.fxd` file is a ZIP. Inside, `model/document.json` is the document. Read it directly.

---

## 1. Why FXD exists (the one thing to understand)

PDF stores a document as drawing instructions: *paint this glyph at (x, y) in this font.*
The meaning — what is a heading, what is a table, what order to read in — was thrown away
when the PDF was produced. That is why extracting structure from PDF is a lossy
reconstruction problem and why tables turn to mush.

FXD inverts this. The file *states* its meaning. A heading is a `heading` node. A table is
a dataset with typed columns and rows. A cross-reference carries the **id of the node it
points to**, not a page number. "Bold" is `{ "weight": 700 }` on a text run.

The name reflects the design: the same file is both **fixed** (a deterministic layout
engine guarantees identical pagination everywhere, forever — PDF's one real strength) and
**flexible** (structured, reflowable, queryable, and patchable — everything PDF is not).

For you, the practical consequence: **FXD is a tree-query and tree-patch problem, not a
vision problem.**

---

## 2. The container

A `.fxd` is a ZIP with a fixed internal layout:

```
document.fxd  (zip)
├── manifest.json          // version, profile, engine version, SHA-256 per part
├── model/
│   ├── document.json      // THE DOCUMENT — the semantic tree. Start here.
│   └── data/<key>.json    // table datasets, one file per dataset
├── index/
│   ├── outline.json       // derived: headings → outline
│   └── entries.json       // derived: back-of-book index entries
└── assets/<hash>.<ext>    // content-addressed binary assets (images), dedup by hash
```

To read an FXD: unzip, parse `model/document.json`. That object is the whole document
body. Datasets referenced by tables live in `model/data/<key>.json`. Everything is UTF-8
JSON. `manifest.json` carries a SHA-256 for every part, so you can verify integrity (and
must re-hash any part you rewrite).

---

## 3. The document model

`document.json` has this shape:

```json
{
  "version": "1.0",
  "profile": "FXD-Core",
  "engine": "0.1.0",
  "meta": { "title": "...", "authors": ["..."], "language": "en-AU", "summary": "..." },
  "page": { "width": 612, "height": 792, "unit": "pt", "margins": { "top": 72, ... } },
  "styles": { "tokens": {}, "typeScale": {} },
  "nodes": [ /* ordered array of typed nodes — this is the document body */ ]
}
```

`nodes` is an **ordered** array; array order **is** reading order. No reconstruction
needed.

### 3.1 Node types

Eight node types (`FXD-Core` profile). Every node has a unique string `id` and a `type`:

- `heading` — `{ id, type:"heading", level:1-6, content:[runs], align?, children? }` (optional `children` nests section content)
- `paragraph` — `{ id, type:"paragraph", content:[runs], align? }`
- `codeblock` — `{ id, type:"codeblock", lang?, text }` — block-level source code
- `list` — `{ id, type:"list", ordered:bool, items:[[runs], [runs], ...] }`
- `table` — `{ id, type:"table", dataset:"<key>", sortable?, defaultSort? }` (data is in `model/data/<key>.json`)
- `figure` — `{ id, type:"figure", label, content:<a node>, caption:[runs] }` (wraps a table/image/vector with a caption)
- `image` — `{ id, type:"image", src:"assets/<hash>.png", alt }`
- `vector` — `{ id, type:"vector", viewBox, shapes:[...] }` (real geometry: path/rect/line/circle/ellipse/text)
- `footnote` — `{ id, type:"footnote", content:[runs] }`

### 3.2 Inline runs (the contents of `content`)

Text is **not** a flat string and **not** positioned glyphs. It is an ordered array of
typed runs:

- `{ type:"text", text:"...", weight?, italic?, code?, sup?, sub? }` — prose; formatting is properties
- `{ type:"link", text:"...", href:"..." }` — external link
- `{ type:"ref", text:"Table 1", target:"<node-id>" }` — **cross-reference; resolve via the target id**
- `{ type:"footnoteMarker", target:"<footnote-node-id>" }` — marker paired to a `footnote` node
- `{ type:"math", tex:"..." }` — inline math
- `{ type:"break" }` — soft line break within a block

So a sentence with a cross-reference and a footnote is fully self-describing:

```json
{
  "id": "p_lead",
  "type": "paragraph",
  "content": [
    { "type": "text", "text": "Revenue grew across all regions. See " },
    { "type": "ref", "text": "Table 1", "target": "fig_tbl" },
    { "type": "text", "text": " for the breakdown." },
    { "type": "footnoteMarker", "target": "fn_1" }
  ]
}
```

### 3.3 Tables are data, not layout

A `table` node points at a dataset by key. The dataset (`model/data/<key>.json`):

```json
{
  "columns": [
    { "id": "region", "name": "Region", "type": "text" },
    { "id": "q1", "name": "Q1", "type": "currency", "format": "AUD", "aggregate": "sum" },
    { "id": "total", "name": "Total", "type": "formula" }
  ],
  "rows": [
    { "region": { "value": "APAC" }, "q1": { "value": 1200 }, "total": { "formula": "=q1+q2" } }
  ]
}
```

Columns are typed (`text`, `number`, `currency`, `date`, `formula`). A cell is either
`{ "value": ... }` or `{ "formula": "=..." }`. **Formula evaluation is an `FXD-Tables`
extension profile** — Core readers display literal values only; the reference reader
evaluates formulas when the document profile is `FXD-Tables`.

---

## 4. What you can do with this

### Read / extract
Parse `model/document.json`. You have title, authors, language, and summary in `meta`; the
full body in `nodes` in reading order; tables as typed data in `model/data/`. No OCR, no
layout analysis, no reading-order heuristics.

### Query
Structure is a tree, so questions are tree queries, not vision tasks:
- "All headings" → `nodes.filter(n => n.type === "heading")`
- "All tables with a column named revenue" → scan datasets' `columns[].name`
- "What does this cross-reference point to?" → find the node whose `id` equals the run's `target`
- "Outline" → already derived in `index/outline.json`

### Patch (the important one)
Every node has a **stable id**. To change one paragraph, you mutate that one node and leave
the rest byte-identical — a minimal diff, not a regeneration. To change a table value, you
edit one cell in one dataset file. Two FXD files diff cleanly at the node level, so document
version control is real.

After editing any part: re-serialize, re-hash it, and update `manifest.json`. The included
reference reader does exactly this on save and re-verifies on load.

### Write
Emit a `document.json` matching the node model above, split tables into `model/data/`,
derive `index/outline.json` and `index/entries.json` from headings and node `index` tags,
zip it with a `manifest.json` of SHA-256 hashes. A reference writer library does this; the
model is simple enough to emit directly.

---

## 5. Guarantees and constraints you can rely on

- **Inert by default.** `FXD-Core` files contain **no executable code** — no scripts, no
  macros. A `.fxd` is pure data. You can parse untrusted files without an execution
  sandbox.
- **No external fetches.** Base-profile files pull nothing — images are embedded by hash,
  not linked. A document can't phone home or load a tracking pixel.
- **Deterministic layout (scoped).** Pagination is produced by a version-pinned engine
  that measures text with a built-in width table for **Latin scripts**. CJK, bidirectional,
  and complex scripts are not yet in the supported character set; the claim is scoped
  accordingly until coverage is proven.
- **Integrity.** Every container part is SHA-256-hashed in the manifest. Tampering is
  detectable.
- **Self-describing.** `version`, `profile`, and `engine` are in the manifest and document;
  you always know what you're parsing.

---

## 6. Minimal worked example

A complete, valid one-paragraph FXD body (`model/document.json`):

```json
{
  "version": "1.0",
  "profile": "FXD-Core",
  "engine": "0.1.0",
  "meta": { "title": "Hello", "language": "en", "summary": "A minimal FXD document." },
  "page": { "width": 612, "height": 792, "unit": "pt", "margins": { "top": 72, "right": 72, "bottom": 72, "left": 72 } },
  "nodes": [
    { "id": "h1", "type": "heading", "level": 1, "content": [ { "type": "text", "text": "Hello" } ] },
    { "id": "p1", "type": "paragraph", "content": [
        { "type": "text", "text": "This is " },
        { "type": "text", "text": "FXD", "weight": 700 },
        { "type": "text", "text": "." }
    ] }
  ]
}
```

To produce a `.fxd`: put that at `model/document.json` in a ZIP, add `index/outline.json`
(`[{ "id": "h1", "text": "Hello", "level": 1 }]`), `index/entries.json` (`[]`), and a
`manifest.json` listing each part with its SHA-256. That file will open and render in the
reference reader.

---

## 7. How to think about FXD vs. the alternatives

- **vs. PDF**: PDF gives you pixels and makes you reverse-engineer meaning. FXD gives you
  meaning and *derives* the pixels. If your task is "understand or modify this document,"
  FXD is strictly easier; if your task is "reproduce an exact visual," FXD's deterministic
  layout matches PDF's guarantee.
- **vs. raw HTML**: HTML smears content and presentation together and parses ambiguously
  (tag soup). FXD keeps the model clean and unambiguous, and treats HTML as a one-way
  *export* target — easy to go FXD→HTML, hard and lossy to go back, which is exactly why
  the storage format is JSON, not HTML.
- **vs. Markdown/JSON-ad-hoc**: FXD is schema-validated, carries fixed-layout geometry,
  typed tables with optional formulas (`FXD-Tables`), integrity hashes, and stable IDs for
  diffing — structure Markdown lacks and ad-hoc JSON doesn't standardize.
- **vs. Pandoc**: FXD is designed as a Pandoc-aligned output format. Pandoc converts 45+
  input formats; FXD adds typed table datasets, enforced stable node IDs, content-addressed
  assets, and SHA-256 integrity. Use `pandoc -t fxd-writer.lua` to produce `.fxd` from any
  Pandoc-supported source.

---

## 8. One-paragraph summary to carry forward

FXD (Flexible eXchange Document) is a ZIP-of-JSON document format whose source of truth is
a typed semantic node tree at `model/document.json`, with tables stored as real datasets,
cross-references as id-targeted links, stable per-node ids for clean diffing and patching,
content-addressed embedded assets, SHA-256 integrity, and a deterministic layout engine for
PDF-grade fixed rendering. It is inert by default and designed to be read, queried, diffed,
and written by machines without OCR or layout reconstruction. To consume one: unzip, parse
`model/document.json`, treat `nodes` as the document in reading order.
