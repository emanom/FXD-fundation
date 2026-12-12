# FXD — The Document Format After PDF

*A lean, AI-native document format for fixed-layout publishing, live structured data, and rich media.*

> **Status (reconciled).** This was originally a forward-looking plan. Much of it is now
> **built and tested** — a working `FXD-Core` schema, a formula engine, a writer, a
> deterministic layout engine, and a full browser-based reader/editor with HTML and PDF
> export, all in **223 passing JS tests** (plus 12 Haskell round-trip tests). This document has been updated to mark what
> exists versus what remains, and to record where the implementation deliberately
> diverged from the original plan. Legend: **✅ built** · **◑ partial** · **🔲 not yet**.

---

## 1. What we're actually trying to beat

PDF won because it solved one problem perfectly: **a document looks identical everywhere, forever.** Any replacement has to inherit that guarantee or it's dead on arrival. But PDF's design (1993, descended from PostScript) bakes in limitations we no longer have to accept:

| PDF limitation | What FXD does instead | Status |
|---|---|---|
| Content is positioned glyphs — not editable, barely reflowable | Content is a typed semantic tree; layout is *derived*, not baked | ✅ |
| Tables are visual lines, not data | Tables are real data models with sortable rows/columns and formulas | ✅ |
| Text extraction is lossy and order-scrambled | Reading order, hierarchy, and structure are first-class | ✅ |
| No live/interactive content | Cells, sorts, column reorder, editing are native | ✅ |
| Accessibility is bolted on (tags) | The semantic tree *is* the structure; exports carry it | ◑ |
| Bloated, opaque binary | Lean, inspectable, diffable, streamable ZIP of JSON | ✅ |
| Hostile to machines | Designed to be read, diffed, and patched by AI | ✅ |

The thesis, unchanged and validated by the build: **separate the semantic model from the rendered layout**, ship both in one container, and make the model the source of truth. PDF is a photograph of a document; FXD is the document plus a photograph.

---

## 2. Core architecture

### 2.1 Dual-layer model ✅ (semantic) / ◑ (layout)

Every FXD file carries — or can derive — two synchronized layers:

1. **Semantic layer** ✅ — a structured tree of typed nodes (headings, paragraphs, lists, tables, images, vectors, figures, footnotes). This is the source of truth: editable, queryable, reflowable. It ships in `model/document.json`.
2. **Layout layer** ◑ — a resolved, fixed presentation produced from the semantic layer by a **deterministic layout engine**. The engine is built (`layout/`) and produces paginated page boxes; the writer caches output in `layout/pages.bin`. Readers load the cache for geometry; painting directly from boxes is future work.

A conforming reader can re-flow from the semantic layer (responsive, accessible, editable) ✅ or render fixed pages via the layout engine ✅. Both agree because the layout layer is produced deterministically from the semantic layer + a pinned engine version (`LAYOUT_ENGINE_VERSION`), which measures text with a built-in character-width table rather than platform fonts — so pagination is byte-identical on any machine ✅.

> **Divergence from the original plan.** The plan's node example baked layout onto each
> node (`"layout": { "page": 3, "x": 72, ... }`). The implementation keeps layout strictly
> *derived and separate*, which matches §2.1's own thesis better than the original example
> did. Nodes carry semantics (and optional `placement`/`align`); coordinates are computed.

### 2.2 Container ✅ (JSON) / 🔲 (CBOR, lazy layout)

A ZIP-based package (familiar, tooling everywhere, like `.docx`/`.epub`) with a strict internal layout. **As built:**

```
document.fxd  (zip)
├── manifest.json          // version, engine version, SHA-256 integrity hashes   ✅
├── model/
│   ├── document.json      // the semantic tree                                   ✅
│   └── data/              // table datasets, split out for streaming             ✅
│       └── <key>.json
├── index/
│   ├── outline.json       // headings → outline                                  ✅
│   └── entries.json       // back-of-book index entries                          ✅
├── assets/
│   └── <hash>.<ext>       // content-addressed images (dedupe by hash)           ✅
└── (planned) assets/fonts, signatures/                         🔲
```

Design rules:
- **JSON for authoring** ✅; **CBOR for shipping** 🔲 (same schema, ~40% smaller — not yet implemented).
- **Content-addressed assets** ✅ — identical images dedupe by hash automatically.
- **Separate data from presentation** ✅ — each table's dataset lives in `model/data/` and is hashed independently.
- **Cached layout layer** ✅ — `layout/pages.bin` written at pack time (JSON payload, engine-version pinned); per-page lazy streaming 🔲.
- **Integrity manifest** ✅ — every part carries a SHA-256; the reader re-verifies on load and re-hashes on save.

### 2.3 The node model ✅

Everything is a node with a stable ID, a type, and typed properties. Eight node types are implemented: `heading`, `paragraph`, `list`, `table`, `figure`, `image`, `vector`, `footnote`. Inline content is an ordered list of typed **runs** — `text`, `link`, `ref` (cross-reference to a node id), `footnoteMarker`, `math`, and `break` (soft line break) — so "bold" is `{ "weight": 700 }` on a run and a cross-reference *knows its target's id*, never a brittle page number.

```json
{
  "id": "p_lead",
  "type": "paragraph",
  "content": [
    { "type": "text", "text": "Revenue grew across all regions. See " },
    { "type": "ref", "text": "Table 1", "target": "fig_tbl" },
    { "type": "footnoteMarker", "target": "fn_1" }
  ]
}
```

This is the concrete contrast with PDF: the file *states* what each piece of text is, so there is nothing to reverse-engineer.

---

## 3. Feature scope

### 3.1 Text & hierarchy ✅
- Heading hierarchy that *is* the document outline — no separate bookmark list to drift. ✅
- Rich inline runs: weight, italic, code, sub/superscript, links, cross-references, inline math, soft breaks. ✅
- Real reading order independent of visual position. ✅
- Reflowable by default; the layout engine resolves fixed pages on demand. ✅
- Word-style editing: Enter splits/continues paragraphs, alignment (left/center/right), block conversion (Normal/H1–H3). ✅

### 3.2 Indexes & navigation
- **Auto-generated outline** from headings. ✅
- **Back-of-book index** from per-node index tags, navigable in the sidebar. ✅
- **Cross-references** as typed links to node IDs, never page numbers. ✅
- **In-document search** with highlighting ✅ — *live search over the model.* A prebuilt full-text index shipped in the file (`index/fulltext.bin`) is 🔲 (not needed at current scale).

### 3.3 Footnotes, endnotes, citations
- Footnotes as linked node pairs (marker ↔ note) that survive reflow ✅; insertable from the toolbar ✅.
- **Citation nodes** with structured CSL-JSON metadata and bibliography regeneration. 🔲

### 3.4 Tables — the headline feature ✅
- Tables are a **real data model**: columns typed (number, text, date, currency, formula), rows are records. ✅
- **Live re-ordering**: click a header to sort, drag headers to reorder columns. ✅
- **Spreadsheet cells**: any cell can hold a formula referencing others, evaluated by a dependency-graph engine — tokenizer → Pratt parser → dependency graph → topological sort (Kahn) → eval, with cycle detection (`#CYCLE!`) and error propagation (`#DIV/0!`, `#REF!`, …). ✅ (21 tests)
- Frozen headers, per-column formatting, footer/aggregate rows (sum/avg/count/min/max). ✅ Formula columns inherit currency formatting from sibling columns. ✅
- Merged cells 🔲. Large-table virtualization 🔲 (datasets already stream from `model/data/`).
- Cells are editable in the reader; typing `=` makes a live formula. ✅

### 3.5 Rich media
- **Images**: embedded, content-addressed, hydrated to blob URLs on load; insertable from a file picker. ✅ Responsive/progressive variants 🔲.
- **Vectors**: real geometry, rendered as SVG. Supports primitives — `path`, `rect`, `line`, `circle`, `ellipse`, `text`. ✅ *(Primitive support beyond raw paths was added during the build — an extension to the original plan.)*
- **Video & audio**: 🔲 (an `FXD-Media` profile, see §6).

### 3.6 Interactivity (sandboxed, optional)
- Declarative interactions only: sort, filter, column reorder, expand/collapse ✅ for tables.
- **No arbitrary scripting in the base profile** — the deliberate lesson from PDF/JavaScript and Flash. Interactivity is data the reader interprets, never code it executes. ✅ (the `.fxd` carries no executable content)
- An optional, clearly-flagged **dynamic profile** with sandboxed WASM. 🔲

### 3.7 Accessibility ◑
- The semantic tree *is* the accessibility structure: reading order, headings, alt text, table headers, language are structural, not optional tags. ✅ by construction. The HTML export emits semantic tags and working in-page anchors for refs/footnotes. ✅
- A formal accessibility-conformance checker and ARIA-complete reader pass: 🔲.

### 3.8 Forms 🔲
- Typed form fields bound to the data model with declarative validation. Not yet built. The closest existing primitive is the editable table/cell model, which forms could reuse.

---

## 4. AI-native design ✅

This is where FXD earns its "for the future" claim, and the build bears it out:

- **Readable structure** ✅ — a model ingests `document.json` and gets clean hierarchy, reading order, and table data with zero OCR or layout-reconstruction guesswork.
- **Stable node IDs** ✅ — an AI (or a human, via the **Source view**) can patch one paragraph or one cell and emit a minimal diff. The reader's Source view edits the raw JSON model with structural validation before applying — a concrete realization of "the file is meant to be read and patched."
- **Semantic queries** ✅ — "find all tables with a column named revenue" is a tree query, not a vision problem.
- **Diffable** ✅ — two FXD files diff cleanly at the node level.
- **Embedded provenance** ◑ — the schema reserves per-node `provenance`; not yet surfaced in tooling.
- **`llms.txt`-style summary** ◑ — `meta.summary` exists and is used (e.g. HTML export metadata); a richer pre-computed summary node is future work.

---

## 5. Security & integrity

- **Inert by default** ✅ — no executable content in the base profile; the file is data only.
- **Integrity manifest** ✅ — SHA-256 of every part; the reader verifies on open and re-hashes on save, so a tampered part is detectable.
- **No phone-home, no external resource loading** ✅ — the base file pulls nothing; images are embedded, not fetched.
- **Deterministic rendering** ✅ — a pinned layout-engine version means a 2026 file paginates byte-identically in 2046.
- **Detached digital signatures** with an explicit signed-region model. 🔲

---

## 6. Engineering roadmap (reconciled)

### Phase 0 — Specification ✅ (core) / ◑ (formal prose)
- The `FXD-Core` **node schema** is JSON Schema (draft 2020-12) and validates the sample. ✅
- The **formula language** is implemented (grammar realized in the tokenizer/parser). ✅
- The **layout-resolution algorithm** is implemented and deterministic. ✅
- **Conformance profiles** named (`FXD-Core`, `FXD-Media`, `FXD-Tables`); Core + Tables built. ✅
- A standalone formal spec document and open publication: 🔲.

### Phase 1 — Reference reader ✅
A web-based reader, **shipped as a single self-contained HTML file** (no install, no build step), that:
- Renders fixed, paginated pages via the layout engine. ✅
- Toggles **four views**: Page (real multi-page sheets), Reflow (responsive column), Structure (node tree + dataset values with resolved formulas), Source (editable validated JSON). ✅
- Supports in-document search, table sort/column-reorder, and full block editing. ✅
- **Beyond the original plan:** a complete editor (add/delete/reorder/insert blocks, inline editing of text, lists, and cells, image insertion, undo/redo), plus **HTML and PDF export**. ✅

> **Stack divergence.** The plan specified a **Rust→WASM** core. The reference reader is
> instead **plain JavaScript in one HTML file**. This trades the WASM performance/safety
> story for zero-install, zero-build, view-source simplicity — arguably *more* aligned
> with the "web-first, renders in a browser tab with no plugin" adoption thesis. A
> Rust/WASM core remains a sound choice for a hardened, high-performance production engine
> parsing untrusted files at scale; it is now an *option*, not a prerequisite.

### Phase 2 — Reference writer / Pandoc bridge ✅ (core) / ◑ (Haskell core)
- A **writer library** that creates FXD programmatically and packs a downloadable `.fxd` with a derived index, resolved formulas (FXD-Tables), and an integrity manifest. ✅
- **Pandoc Lua writer** (`pandoc/fxd-writer.lua`) — primary acquisition path: any Pandoc input format → `.fxd`. ✅
- **Exporters**: FXD→HTML ✅, FXD→PDF (via browser print) ✅. FXD→docx 🔲.
- **PDF import** ◑ — built as a **visual facsimile**, not a structural reconstruction: each page is a full-bleed raster with the text laid over it as positioned, editable paragraphs (Poppler `pdftoppm` + `pdftotext` on the local API; pdf.js in the browser). A semantic PDF→FXD rebuild (headings, tables, reading order) remains **deprioritized**. Text colour is sampled from the page raster and quarter-turn rotated text is editable; known gaps: font embedding (substitutes only, by design), diagonal text, OCR and lazy loading of very long PDFs (see README "Known gaps").
- **Conversion without a server** ✅ — Markdown, HTML, DOCX and PDF convert entirely in the browser (`conversion/browser/`, bundled to `reader/fxd-convert.js`); other Pandoc formats still use the local API.
- **Desktop app** ◑ (parked; web reader first) — Electron wrapper (`app/`) around the reader + local API; built and run on macOS arm64 only. `.fxd` files open via association / argv / drag-drop; Pandoc formats need system Pandoc (a `node` launcher is provided when none is installed). Open items: signing/notarisation, `dist` installers and other OSes.
- **Pandoc core integration** (Haskell reader/writer) — library builds on GHC 9.14; upstream PR pending. ◑

### Phase 3 — Authoring integrations 🔲
- "Save as FXD" from word processors, design tools, report generators; a virtual-printer driver. Not started.

### Phase 4 — Ecosystem 🔲
- Native/OS preview integration, mobile readers, validation & accessibility checkers, a signing/verification service.

### Tech stack (as built vs. suggested)
- **Core**: JavaScript, single-file reader ✅ (plan suggested Rust→WASM 🔲 — see divergence above).
- **Schema**: JSON Schema ✅; CBOR wire format 🔲.
- **Layout engine**: a deterministic flow layout with a frozen per-document version ✅.

---

## 7. The hard part: adoption (unchanged — still the real problem)

The technical core is now largely built; the analysis here stands and remains the gating concern.

1. **Be a superset of PDF's guarantee.** "Looks identical everywhere" is delivered by the deterministic layout engine ✅; **signable** is 🔲 and is the most important remaining trust feature for enterprise.
2. **Read the old world flawlessly.** Importing PDF, Word, HTML and Markdown is the single most important adoption lever — more than any feature. Word/HTML/Markdown and PDF-as-facsimile now work (◑ — no structural PDF reconstruction, no OCR).
3. **Lead with a wedge: documents with live data.** Now demonstrable — the flagship sample is a financial report with sortable tables and live formula totals that its PDF twin cannot replicate. ✅
4. **Web-first, zero-install reader.** Delivered, and then some: one HTML file, no plugin. ✅
5. **Open spec + permissive license + reference implementation.** Reference implementation exists ✅; open spec publication and licensing 🔲.
6. **AI tooling as a growth engine.** The Source view and clean node model make FXD genuinely an LLM-read/write-native format today. ✅

### Realistic risks (unchanged)
- **Browsers render PDF natively** — counter with live tables, accessibility, AI-readability (all built).
- **"Good enough" inertia** — target those who feel PDF's pain: data publishers, accessibility teams, archivists, AI pipelines.
- **Scope creep into "a worse web browser"** — the inert-by-default rule and conformance profiles remain the guardrail.

---

## 8. The first milestone (90 days) — essentially met

1. Lock the `FXD-Core` schema (text, hierarchy, footnotes, images, data-model tables with formulas). **✅ done.**
2. Web reader: instant fixed-layout render + reflow toggle + live table sort/reorder + in-doc search. **✅ done** (plus editing, Source view, and exports beyond the brief).
3. Writer library + Pandoc bridge. **✅ done** (writer + `pandoc/fxd-writer.lua` + conformance corpus).
4. One flagship example that visibly does what its PDF twin cannot. **✅ done**

Three of four milestone items are complete; Pandoc core integration (bidirectional Haskell format) is the headline of what's next.

---

## 9. What's actually next

In priority order, reconciled against the strategic redirection:

1. **Pandoc core integration** — Haskell reader/writer for `pandoc -f fxd -t html` (Phase 2).
2. **Hosted conversion API** — deploy the existing local REST API (`api/server.mjs`) with auth, quotas, SLA (Phase 3 commercial layer). The local API and in-browser converters already exist.
3. **Paint Page view from cached layout boxes** — skip DOM measurement for pixel-exact pagination.
4. **Digital signatures** — enterprise-trust feature (§5).
5. **CBOR wire encoding** for size, and **video/audio** for the `FXD-Media` profile.

---

## Appendix: implementation snapshot

- **Modules**: `schema/`, `engine/` (FXD-Tables), `writer/`, `reader/`, `editor/`, `layout/`, `pandoc/`, `conversion/` (Pandoc/Poppler + `browser/`), `api/`, `cli/`, `app/` (Electron), `corpus/`.
- **Tests**: 223 passing across JS modules + 12 Haskell `pandoc-fxd` round-trip tests.
- **Node types**: heading (optional `children`), paragraph, codeblock, list, table, figure, image, vector, footnote.
- **Inline runs**: text, link, ref, footnoteMarker, math, break.
- **Exports**: standalone HTML, print-to-PDF (both from the semantic model). FXD→docx is not built.
- **Imports**: native `.fxd`; Markdown / HTML / DOCX / PDF in the browser; Pandoc formats via the local API; PDF opens as an editable facsimile.
- **Editing**: text, lists, tables, images, plus drawings (pen, shapes, arrows, text, shape labels) in the flow of normal documents and in free space on PDF pages.

*This document reconciles the original plan with the implementation as built. The vision held; the roadmap has simply moved.*
