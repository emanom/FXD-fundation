# FXD — Foundation (schema, tooling, Pandoc bridge)

**Positioning:** the open, local-first document format for reports and agents — open anything,
edit it in the browser, save it with its data intact and verified. PDF is an input (fix a typo,
extract structure), not a PDF-suite product. DocLang interop is the planned AI interchange path;
FXD stays the editable, verifiable container.

Reference implementation of the **FXD (Flexible eXchange Document)** format: a ZIP-of-JSON
semantic document model with stable node IDs, typed table datasets, integrity manifest,
and a Pandoc conversion path. Code is Apache 2.0; the specification is CC-BY 4.0
(see `LICENSE` and `SPEC-LICENSE`).

**Strategic direction:** FXD is a Pandoc-aligned output format. Use Pandoc's 45+ input
readers to produce `.fxd`; FXD adds typed tables, enforced IDs, content-addressed assets,
and SHA-256 integrity on top. The web reader (`reader/`) runs entirely in your browser
(see `reader/privacy.html`); GitHub Pages can host it via `.github/workflows/pages.yml`.

```bash
npm test                  # 223 tests across all JS modules
npm run build:reader-libs # rebuild reader/fxd-convert.js + reader/vendor/ (in-browser converters)
npm run app               # desktop app (Electron; see app/README.md)
npm run validate          # validate sample against schema
npm run corpus:build      # build conformance corpus
npm run fixtures:rebuild  # regenerate reader test fixture from writer
npm run convert -- corpus/sources/minimal.md -o out.fxd
npm run api               # reader + conversion API on http://localhost:3920
pandoc doc.md -t pandoc/fxd-writer.lua -o doc.fxd
```

## What's here

```
fxd-foundation/
├── schema/
│   ├── fxd-core.schema.json   # FXD JSON Schema (CC-BY 4.0)
│   └── sample.fxd.json
├── engine/
│   └── fxd-formula-engine.mjs # FXD-Tables extension: formula evaluation
├── writer/
│   ├── fxd-writer.mjs         # Build & package .fxd containers
│   └── index-derive.mjs       # Auto back-of-book index terms from headings
├── reader/
│   ├── index.html             # Browser reader + editor
│   ├── fxd-convert.js         # Generated: in-browser md/html/docx/pdf converters (esbuild)
│   └── vendor/                # pdf.js, mammoth (lazy-loaded) + licenses
├── editor/
│   └── fxd-editor.mjs         # Programmatic edit API
├── layout/
│   ├── fxd-layout.mjs         # Deterministic pagination (Latin scripts)
│   └── layout-cache.mjs       # layout/pages.bin encode/decode
├── pandoc/
│   ├── fxd-writer.lua         # Pandoc custom writer → .fxd
│   ├── fxd-reader.lua         # Pandoc custom reader (FXD → AST)
│   ├── promote-headings.lua   # DOCX/ODT: Title styles + numbered lines → headings
│   └── pack-json.mjs          # JSON model → zip packer
├── pandoc-fxd/                # Haskell reader/writer (upstream PR path)
├── conversion/
│   ├── convert.mjs            # Shared convert logic (Pandoc + PDF facsimile)
│   ├── pdf-layout-core.mjs    # Pure PDF line/paragraph grouping (shared with browser)
│   └── browser/               # Server-free converters (Markdown, HTML, DOCX, PDF)
├── scripts/
│   └── build-reader-libs.mjs  # Bundles conversion/browser → reader/fxd-convert.js
├── app/                       # Electron desktop wrapper (local API + reader)
├── cli/
│   └── convert-to-fxd.mjs     # fxd-convert CLI
├── api/
│   └── server.mjs             # Local REST conversion API (:3920)
├── corpus/
│   ├── build.mjs              # 10-file conformance corpus
│   └── files/                 # Generated .fxd test files
└── validate.mjs
```

## Conversion CLI & API

Convert documents to `.fxd` via Pandoc. PDF opens as a visual facsimile
(`pdftoppm` page images + `pdftotext` text layer; requires Poppler). Markdown, HTML, Word and
PDF can also be converted entirely in the browser (see "In-browser conversion").

**CLI:**
```bash
npm run convert -- report.docx -o report.fxd
# or after npm link: fxd-convert notes.md
```

**Local API + web reader** (Phase 3 MVP):
```bash
npm run api   # http://localhost:3920 — reader UI + POST /convert

# Open http://localhost:3920 in a browser and use **Open** to load .fxd or convert
# Markdown, Word, HTML, LaTeX, PDF, etc. in one step (POST /convert on same origin).

curl -X POST http://localhost:3920/convert \
  -H "X-Filename: minimal.md" \
  --data-binary @corpus/sources/minimal.md \
  -o out.fxd
```

Supported inputs: `md`, `html`, `docx`, `latex`, `rst`, `org`, `odt`, `epub`, `txt`, `pdf`.

The CLI/API require **pandoc**; for PDF, **poppler** (`pdfinfo`, `pdftoppm`, `pdftotext`).

### In-browser conversion (no server, no API)

The reader converts **Markdown (`.md`, `.markdown`, `.txt`), HTML, Word (`.docx`) and PDF
entirely client-side** — files never leave the machine. Open `reader/index.html` directly
(or serve `reader/` from any static host) and drop a file on it.

| Format | In-browser engine | Notes |
|--------|-------------------|-------|
| Markdown / text | built-in parser | YAML front matter, tables → typed datasets, footnotes, `{#id}` anchors |
| HTML | `DOMParser` | `data:` images become assets. Remote images are fetched only when the caller passes a fetcher (Address does; a local HTML file does not) |
| DOCX | [mammoth](https://github.com/mwilliamson/mammoth.js) + the `promote-headings.lua` heuristics ported to JS | Title/Subtitle styles, numbered section lines, cover-page titles |
| PDF | [pdf.js](https://mozilla.github.io/pdf.js/) | Same *facsimile* model as the Poppler path: page rasters at 150 dpi + positioned, editable text |

Formats the browser can't handle (LaTeX, RST, Org, ODT, EPUB, …) still go through the
optional local converter (`npm run api`, needs Pandoc). If the browser converter fails on a
file and the API is reachable, the reader falls back to it automatically.

**Build step.** The converters are plain ES modules in `conversion/browser/`, bundled by
esbuild into the committed classic script `reader/fxd-convert.js`; pdf.js and mammoth are
copied to `reader/vendor/` and lazy-loaded on first use. After changing anything in
`conversion/browser/`, run `npm run build:reader-libs` (a test fails if the committed
bundle is stale). A classic script (not an ES module) is used so the reader also works from
`file://`; PDF import works there too via pdf.js's fake-worker fallback, though it is
faster over `http://`.

**PDF fidelity vs Poppler:** pdf.js does not expose text colour, so the browser path samples it
from the rendered page pixels (per text item; light-on-dark text works, near-black is kept as
plain black). Colour is per pdf.js text item, so two colours inside one item become one run
(the item's dominant colour). Bold/italic are inferred from font names/flags.

Text turned by exactly a quarter (axis labels, margin stamps, "CONFIDENTIAL" bands) is imported
as editable too: the paragraph's lines are laid out in a frame turned 90° or 270° and the node
carries `pdf.rot` (clockwise degrees; 90 reads top-to-bottom, 270 bottom-to-top). `placement` is
the on-page footprint; the line geometry is in the turned frame. Diagonal text (watermarks) and
vertical writing modes stay in the raster. The Poppler/API path does not produce rotated
paragraphs.

Fonts are substitutes, chosen from the PDF's font name and, when the name means nothing to the
reader, from the serif/monospace flag pdf.js reports (`pdf.generic`). Edited text is also
letter-spaced so a substitute font matches the original line width. Embedding the PDF's own
fonts is deliberately not done: PDF fonts are usually subsets (any newly typed glyph would be
missing) and their licences often forbid re-distribution.

**Edits are permanent when you save or export.** An edited paragraph is a patch over the page
image, so the old ink would still be in the image and the old text in the paragraph's imported
lines. Saving (`.fxd`), exporting HTML and printing therefore work from a "safe view": the patch
is painted into a new copy of the page image (content-addressed, so the old image is not
shipped) and the original line text is dropped. Nothing in the saved file can give the replaced
text back; the open document keeps it, so undo still works until you close the tab. Deleting an
imported paragraph blanks it rather than removing it, for the same reason. If a page cannot be
baked (for example the browser has no canvas), the reader asks before writing a file that could
still contain the old text.

**Forms and signing (baseline).** AcroForm text, checkbox and choice fields import as fillable
overlays. On a PDF in Edit mode, add fields from the toolbar **Form** button, or click /
right-click the page to place at the pointer — fields appear instantly with a default name;
double-click or right-click → Rename to change the label/options. **Insert** adds text and other
content. **Sign** asks you to type your name, then click the page to place that signature (drawing is optional); **Redact** draws black boxes.
Redact, signatures and filled form appearances burn into the page image on save/export. This is
not Acrobat parity: no certificate / PAdES signatures, no radio groups / XFA, and no live
AcroForm widgets in the exported PDF.

**Views.** Page / Reflow / Tree / **DocLang** / JSON — DocLang shows the live document as
coloured, foldable XML (same converter as Export ▾ → DocLang). Arrows expand and collapse
elements; Tree does the same for each dataset.

**Export PDF** (PDF-sourced documents) builds a real PDF in the browser with the vendored
[pdf-lib](https://pdf-lib.js.org/): each page is the patched page image with edited and added
content drawn in, plus an invisible text layer so it stays searchable. Limits: added tables and
other complex blocks are skipped (the toast says how many), added text blocks are not in the
text layer, rotated text is not in the text layer, and it is not the original vector PDF.

**Export PDF for other documents** (Markdown, Word, native `.fxd`) draws the layout engine's pages
with the PDF standard fonts: headings, paragraphs, lists, code, tables with totals, rules,
footnotes, images, drawings and figure captions, with real selectable text. Limits: inline
bold/italic and links are not carried over, running headers/footers are not drawn, and the standard
fonts cover Western European text only. If a document uses other characters (CJK, Greek, arrows),
the reader says so and uses the print dialog instead of writing question marks. "Print..." is
always available in the Export menu.

The page image is always the faithful rendering. Limits on import size, since the whole
document is held in browser memory: pages above ~16 megapixels are rasterised at a lower scale;
long documents use a lower resolution (150 dpi up to 40 pages, then 120, 96 and 72 dpi from
120 / 300 pages); photo-heavy pages are stored as JPEG; and an import stops, with a note, after
500 pages or once the page images reach ~250 MB. Scanned (image-only) PDFs open as images with
a note that there is no text layer. OCR is not built in: a usable engine (Tesseract WASM plus
language data) is 10+ MB, heavy to run in a tab and needs a decision on language packs and
hosting. The place to add one is `pdfToModel` (`renderPage` already hands back the page pixels).

**Word (.docx) in the browser** keeps code blocks (Word "Source Code" / "Code" / "Preformatted
Text" paragraph styles) and inline code ("Verbatim Char" / "Code Char" / "HTML Code"), underline
and strikethrough. Run colour is kept (mammoth drops it, so runs are tagged with a synthetic
character style before mammoth runs; needs `JSZip`, which the reader already loads). Comments are
appended as a "Comments" section with `[JD1]` tags at the commented text; tracked changes read
as accepted (insertions kept, deletions dropped); text boxes are kept as paragraphs. Mammoth
warnings that are not actionable ("Unrecognised paragraph style") are dropped; the rest (e.g.
unsupported image types) are shown after the file opens. Not carried over: headers/footers,
equations, text highlighting, theme (non-RGB) colours and comment author/date.
Conversion notes (scanned PDF, Word warnings) appear in the "Converted and opened" toast, and
opening a second file while one is still converting is refused instead of racing it.

**Word / ODT import:** `promote-headings.lua` runs automatically for `docx` and `odt`.
It promotes Word Title/Subtitle custom styles, numbered section lines (`1. Executive Summary`),
single-item ordered lists that look like section titles, and (for cover pages) the first two
short title lines to headings so the reader **outline** populates. On pack, headings without
explicit `index` tags get **auto-derived back-of-book index terms** (section numbers stripped;
em-dash subtitles split).

## (1) FXD-Core schema

A JSON Schema (draft 2020-12) defining the **semantic layer** — the editable source
of truth from which fixed layout is later derived. Highlights:

- **Node model**: `heading` (optional `children` for section nesting), `paragraph`,
  `codeblock`, `list`, `image`, `vector`, `table`, `figure`, `footnote`. Every node has a
  stable `id` (for refs + diffing).
- **Inline runs**: text with styling, `link`, `ref`, `footnoteMarker`, inline `math`.
- **Tables as data**: a `table` node points at a named dataset. Cells hold a literal
  `value` in `FXD-Core`; `FXD-Tables` adds `formula` cells evaluated by the engine.
- **Profiles**: `FXD-Core` (inert base), `FXD-Media`, `FXD-Tables` (formula evaluation).
- **AI metadata**: `meta.topics`, `meta.entities`, `meta.agent-hints` for downstream agents.
- **UI hints (optional)**: nodes may include `ui` presentation hints (`group`, `role`,
  `label`, `defaultOpen`, `defaultSelected`) for interactive readers (tabs/accordions).
  These hints are non-canonical: `nodes[]` remains sequential source-of-truth and
  unsupported readers must render in plain reading order.

Validate:
```bash
node validate.mjs        # -> "SAMPLE VALID against FXD-Core schema"
```

## (2) Formula engine (`FXD-Tables` extension)

A dependency-graph evaluator for table cells. Pure ESM, zero runtime deps.

Pipeline: **tokenize → Pratt parse → AST → collect deps → topological sort
(Kahn) → evaluate in order**. Cycles are detected and yield `#CYCLE!`; errors
(`#DIV/0!`, `#VALUE!`, `#NAME?`, `#REF!`, `#ERROR!`) propagate through dependents.
Bad user input never throws.

Supported: `+ - * / ^`, unary minus, parentheses, comparisons (`= <> < <= > >=`),
string concat (`&`), `SUM AVG COUNT MIN MAX ROUND ABS IF`, A1 refs (`A1`, `$A$1`),
ranges (`A1:B3`), and dataset column-id refs (`=q1+q2`, rewritten per row).

Public API:
```js
import { Workbook, evalFormula } from "./fxd-formula-engine.mjs";

// One-off:
evalFormula("=SUM(A1:A3)", { A1: 1, A2: 2, A3: 3 });   // 6

// Stateful workbook:
const wb = new Workbook();
wb.setValue("A1", 10);
wb.setFormula("A2", "=A1*2");
wb.get("A2");                                            // 20

// From an FXD dataset:
wb.loadDataset(doc.datasets.revenue).recompute();
wb.get("D1");                                            // computed total
```

Run tests / demo:
```bash
cd engine && node --test    # 21 passing
node engine/demo.mjs        # evaluates sample.fxd.json totals -> 2700, 1750
```

## (3) Writer library

A fluent builder that turns an authoring API into a packaged `.fxd` file.

Pipeline: **builder API → semantic model → derive index (outline + back-of-book)
→ resolve formulas (via the engine) → validate against the schema → zip container
with integrity manifest.**

```js
import { FxdDocument, text, ref, fnMarker } from "./fxd-writer.mjs";

const d = new FxdDocument({ title: "Quarterly Revenue Report", authors: ["Manny"] });
d.heading(1, "Quarterly Revenue Report", { index: ["revenue"] });
const fn = d.footnote("Figures are unaudited.");
d.dataset("revenue", columns, rows);              // rows may contain {formula:"=q1+q2"}
const tbl = d.table("revenue", { sortable: true });
d.paragraph([ text("See "), ref(figId, "Table 1"), fnMarker(fn) ]);

const buf = await d.pack({ pretty: true });        // -> validated zip Buffer
```

Container layout produced (matches the format plan):
```
sample.fxd (zip)
├── manifest.json            # format/version/profile + integrity hashes of every part
├── model/document.json      # body nodes, meta, styles, page (datasets stripped out)
├── model/data/<key>.json    # each dataset split out for independent streaming
├── index/outline.json       # derived from headings
├── index/entries.json       # back-of-book index (node.index tags + auto from headings)
├── layout/pages.bin         # cached deterministic layout (engine version pinned)
└── assets/<hash>.<ext>      # content-addressed, deduped
```

Key behaviours, all covered by tests:
- **Auto IDs** when not supplied; **outline derived** from headings; **index entries**
  from explicit `node.index` tags or auto-derived heading titles (`index-derive.mjs`).
- **Formulas resolved** at pack time; resolved values cached per dataset (`datasets.<key>.resolved`, optional schema field).
- **Layout cached** at pack time in `layout/pages.bin` for fast reload.
- **Schema-validated** before packaging; `pack()` throws on an invalid model.
- **Integrity manifest** (sha256 per part); `openFxd()` verifies it and **detects
  tampering** (`integrityOk`, optional `strictIntegrity`). `openFxd(buffer)` round-trips
  a file back into its parts (including `layoutCache` when present).

Run / generate:
```bash
cd writer && node --test          # 19 passing
npm run fixtures:rebuild          # reader/test/fixtures/test-fixture.fxd
node make-sample.mjs              # writes sample.fxd
```

## (4) Web reader

A single self-contained `index.html` (the formula engine is bundled inline) that
opens `.fxd` files and converts Markdown, HTML, Word and PDF **in the browser with no
server** (see "In-browser conversion"). Other formats (LaTeX, RST, Org, ODT, EPUB) need
`npm run api` and `http://localhost:3920`, where **Open** POSTs uploads to `/convert` on
the same origin (falls back to `http://localhost:3920` when opened as a static file).
Drop a file on the page or use **Open** — native `.fxd` loads directly.

Four views of the same document, toggled in the top bar:
- **Page** — real multi-page sheets via the layout engine, sized to the page spec.
- **Reflow** — responsive reading column; the same semantic model, re-flowed. Also the
  editing surface.
- **Tree** — the raw node tree and datasets, so you can see what PDF hides:
  every node's type, id, hierarchy, the dataset schema, and the actual row values with
  resolved formulas.
- **JSON** — the raw document model as editable JSON. Edit by hand, **Validate**
  against the core structural rules (node types, required fields, unique ids, dataset
  references), and **Apply** to update the live document. Leans directly on the format's
  premise that the file *is* clean, inspectable JSON.

Live behaviours, all test-covered (79 jsdom tests, including PDF/drawing editing):
- **Tables recompute through the bundled engine** on every render — formula cells
  are evaluated live, not read from a cache. This is the thesis made interactive.
- **Click a header to sort** (asc → desc → clear); sorting is by *resolved* value,
  so formula columns sort correctly.
- **Drag headers to reorder columns**; the data model makes this trivial.
- **Aggregate footer** (sum/avg/count/min/max) per column, recomputed on sort.
- **Cross-references and footnote markers** scroll to and flash their target.
- **Sidebar** outline + back-of-book index, both navigable. Outline and index are
  re-derived on load (`reindex()`); index terms are auto-generated from heading titles
  when nodes lack explicit `index` tags. Document title falls back to the first H1 when
  `meta.title` is missing or "Untitled". Pandoc horizontal rules render as `<hr>`.
- **In-document search** with live highlighting.
- **Integrity check** verifies every part's hash against the manifest on open.
  Tampered files are **blocked by default** with a visible status pill and an explicit
  "Open anyway (unsafe)" override. Export sanitization blocks `javascript:`/`data:` links;
  alignment is restricted to left/center/right; heading levels are clamped to 1–6.
- **JSZip** is bundled locally (`reader/jszip.min.js`) — no CDN dependency.

Image nodes resolve `src` against hydrated `assets/` blob URLs when present; missing
assets show a labelled placeholder.

Run / use:
```bash
npm run api                     # reader + conversion at http://localhost:3920
cd reader && node --test test    # 79 jsdom tests
```

## (5) Editing layer

FXD documents are editable — this is the headline difference from PDF, and it works
because the semantic model is the source of truth, so editing is "mutate the node
tree and re-derive," never "reconstruct a page."

Two ways to edit, both built and tested:

**Programmatic** (`editor/fxd-editor.mjs`) — round-trips a packed `.fxd` into a live
`EditableDocument`, mutate it, re-pack:
```js
import { editFxd } from "./fxd-editor.mjs";
const ed = await editFxd(buffer);          // open a packed .fxd into a live doc
ed.setText("h_intro", "New Title");        // edit a heading
ed.setCellValue("revenue", "q1", 0, 2000); // edit a cell -> formulas recompute on pack
ed.setCellFormula("revenue", "q2", 0, "=q1*2");
ed.addRow("revenue", { region: "LATAM", q1: 500, q2: 700, total: { formula: "=q1+q2" } });
ed.insertNode({ type: "paragraph", content: [{ type: "text", text: "..." }] }, { after: "h_intro" });
ed.moveNode(id, 0); ed.deleteNode(id);
ed.undo(); ed.redo();                       // history with transactions
const buf = await ed.pack();                // re-derives index, resolves formulas, re-hashes
```
Mutators: `setText/setContent`, `setHeadingLevel`, `setCellValue/setCellFormula`,
`addRow/deleteRow`, `insertNode/deleteNode/moveNode`, `setTitle`. `locate(id)` finds a
node anywhere (top level or inside a figure); new ids never collide with existing ones.
`transaction(fn)` groups several mutations into one undo step.

**Interactive** (in the reader) — the top bar has three button groups:
- **Edit** toggle (greyed out until a document is loaded); **New** creates a fresh document.
- **Open** — native `.fxd` / `.zip`, or convert from Markdown, Word, HTML and PDF directly
  in the browser; LaTeX, RST, Org, ODT, EPUB and other Pandoc formats need `npm run api`.
- **Address** — paste an `http(s)` page URL; fetches and converts HTML like a local `.html` file.
  Pages that omit CORS headers are still opened when the HTML can be read another way (a Zendesk
  help-center article uses that site's public Help Center API; other public pages use a public
  relay). Local and private addresses that the browser cannot read are reported in the dialog
  and are not sent to the relay. Raster images on that page (PNG, JPEG, GIF, WebP) are fetched and
  embedded in the file. Opening a local HTML file still does not fetch remote images. Scripts in
  the page are not run, and `javascript:` links are dropped.
- **Save FXD** (enabled once a document is loaded, ⌘/Ctrl+S); **Export ▾** dropdown —
  **HTML**, **PDF**, **DocLang** (`.dclx`, DocLang v0.11), and **Print…**.

Click `Edit` (or use "start a blank document" from the empty state) to enter editing:
- A fresh document — a title heading and a paragraph — is created already in edit mode.
- A **centered formatting toolbar** (shown in edit mode) provides bold, italic, inline
  code, heading levels H1–H3, body/paragraph, **left/center/right alignment**, link
  insertion, and a **footnote tool** that creates a footnote and drops its marker at the
  cursor. ⌘/Ctrl+B and ⌘/Ctrl+I are shortcuts; buttons reflect the caret's current
  block type, alignment, and inline styles.
- **Enter behaves like Word**: in a paragraph, Enter inserts a soft line break (a
  `break` run, rendered `<br>`); pressing Enter again on an empty line ends the
  paragraph and starts a new one. In a heading, Enter creates a new paragraph below.
  Shift+Enter always inserts a soft break. Line breaks are preserved through editing,
  packing, and HTML export.
- Headings, paragraphs, and footnotes are `contenteditable`; cells are editable
  (type `=q1+q2` into a cell to make it a formula). Inline runs — cross-references,
  footnote markers, links, bold/italic/code — are preserved on edit, never flattened.
- **Insert** (toolbar) adds text, headings, lists, drawings, images, and (on PDFs) form
  fields; flow docs also get tabs, accordion, table, and footnote. Click or right-click
  empty page space to place at the pointer. Every block has a drag handle to reorder and
  a + button to insert directly below it.
- Tables recompute live; the outline re-derives when a heading changes.
- Undo/redo (⌘/Ctrl+Z, ⌘/Ctrl+Shift+Z) and **Save FXD** (⌘/Ctrl+S) re-pack entirely
  client-side — index re-derived, formulas resolved, every part re-hashed — to a valid
  file that passes integrity on reload.
- **Export ▾ → HTML** produces a clean, self-contained `.html` from the semantic
  model: inline runs become semantic tags, cross-references and footnotes become working
  in-page anchor links, tables resolve their formulas to values (honouring the default
  sort and currency formatting), and minimal inline CSS (with dark-mode support) makes
  the file stand alone in any browser. One-way presentation export — the `.fxd` keeps
  the editable model, live tables, and integrity manifest.
- **Export ▾ → DocLang** writes a DocLang v0.11 `.dclx` OPC archive (semantic XML
  plus assets). Typed table cells and formulas are flattened for OTSL display and kept
  in a namespaced `custom` block for round-trip. **Open** also accepts `.dclg` / `.dclx`.
  CLIs: `npx fxd-to-doclang file.fxd`, `npx doclang-to-fxd file.dclx`.
  See `docs/doclang-vs-fxd.md` and `conversion/doclang/README.md`.
- **Export ▾ → PDF** downloads a real PDF for PDF-sourced and flow documents (layout-
  drawn). **Print…** opens the browser print dialog when you want that path instead.

### PDF editing and drawings

Opening a PDF produces a *facsimile* document (`meta.import.kind = "pdf-facsimile"`): each
page is a full-bleed raster image with the text laid over it as positioned, editable
paragraphs, so the page keeps its original look and you edit text where it sits. Page view
does not re-paginate these documents.

- **Drawings** are `vector` nodes (`canvas.kind = "drawing"`). The draw toolbar offers
  Select/move, Pen, Rectangle, Ellipse, Arrow and Text, plus line colour, fill colour and
  line width. Arrows and shape labels are stored as grouped shapes (`group` on each shape).
- On a **PDF page** a drawing is placed in free space at the click point. On a **normal
  document** it is inserted into the flow at that point (or after the selected / visible
  block), shifting the content below it.
- **Double-click a rectangle or ellipse** to add, edit or remove a centred label.
- **Double-click blank page space** to turn editing on or off.

## (6) Layout engine

A deterministic pagination engine scoped to **Latin scripts** using a built-in character-width
table. CJK, bidirectional, and complex scripts are not yet in the supported set.

It handles word-wrap, flows blocks across pages, and applies layout rules: paragraphs
and lists split across page boundaries; tables split with their header repeated on each
slice and the aggregate footer shown once on the last slice; figures and images are
kept together (never split); a heading is never orphaned at the foot of a page. Page
geometry comes from the document's own `page` spec, with unit conversion (pt/px/mm/in).

The reader's **Page view** uses the layout engine for page geometry (size, margins,
page count) and loads a cached `layout/pages.bin` when present. Block placement on
screen still measures rendered DOM heights for fidelity with browser fonts; painting
directly from `layout.pages[].boxes` is the path to pixel-exact pages.

```js
import { layoutDocument, paginate } from "./fxd-layout.mjs";
import { encodeLayoutCache, decodeLayoutCache, LAYOUT_CACHE_PATH } from "./layout-cache.mjs";
const layout = layoutDocument(doc, datasets);
// -> { engine, pageWidth, pageHeight, margins, contentWidth, pageCount, pages:[{index,boxes}] }
const bytes = encodeLayoutCache(layout);  // -> layout/pages.bin payload
```
Run: `cd layout && node --test` (16 passing).

Known limitations: Page view clips the live HTML flow into page windows, so visual line
positions approximate the engine's deterministic model (CSS rendering ≠ the width
table); for pixel-exact pages, render directly from `layout.pages[].boxes`. Footnotes
are collected at the document end rather than per-page.

## Security & integrity

- **Inert by default** — no executable content in FXD-Core; documents are data only.
- **Declarative UI hints only** — optional `node.ui` fields are presentation metadata,
  not executable behavior.
- **SHA-256 manifest** on every container part; writer, editor, and reader verify hashes.
- **Fail-closed reader** — tampered loads blocked unless the user explicitly overrides.
- **Export hardening** — unsafe link schemes stripped; alignment and heading levels validated.
- **Pinned JSZip** — reader loads `jszip.min.js` from the repo, not a CDN.

`openFxd(buffer, { strictIntegrity: true })` throws on tampered containers (used by
conversion API and strict tooling). The editor hydrates binary assets on round-trip.

**Inlined engines:** the single-file reader carries copies of the formula and layout engines.
`reader/test/parity.test.mjs` runs both copies against `engine/` and `layout/` (an operator /
function / error-path formula matrix, the corpus and samples, and a long synthetic document at
three page sizes) and fails on any drift. The layout cache version is `0.1.1`: figure content
is no longer laid out a second time and list items split across pages like paragraphs do.

## Handoff: roadmap

1. ~~**Writer library**~~ — **DONE** (`writer/`).
2. ~~**Web reader**~~ — **DONE** (`reader/`).
3. ~~**Editing layer**~~ — **DONE** (`editor/` + interactive editing).
4. ~~**Layout engine**~~ — **DONE** (`layout/`).
5. ~~**Layout cache**~~ — **DONE** (`layout/pages.bin` at pack time).
6. ~~**Pandoc Lua writer**~~ — **DONE** (`pandoc/fxd-writer.lua`).
7. ~~**Conformance corpus**~~ — **DONE** (`corpus/`, 10 files).
8. ~~**Conversion CLI + local API**~~ — **DONE** (`cli/convert-to-fxd.mjs`, `api/server.mjs`).
9. **Pandoc core integration** — Haskell library in [`pandoc-fxd/`](pandoc-fxd/) with upstream module paths (`Text.Pandoc.Readers.FXD` / `Writers.FXD`), corpus round-trip tests, and Lua `fxd-reader.lua` for Pandoc 3. Upstream PR pending.
10. ~~**In-browser conversion**~~ — **DONE** (Markdown, HTML, DOCX, PDF with no server; `conversion/browser/`).
11. ~~**PDF facsimile import + editing, drawings**~~ — **DONE** (Poppler path and pdf.js path).
12. ~~**Desktop app**~~ — **BUILT, partly verified** (`app/`; see [Known gaps](#known-gaps--remaining-work)).
13. **Hosted conversion API** — deploy `api/server.mjs` with auth, quotas, SLA (Phase 3 commercial).

### Deprioritized

- **Structural PDF→FXD reconstruction** — PDF import is a visual facsimile (page raster plus
  positioned editable text; Poppler on the server, pdf.js in the browser), not a semantic
  rebuild of headings, tables and reading order.
- **FXD → Word (.docx) export** — not built.

## Known gaps / remaining work

**Desktop app (`app/`)** — *parked for now; the web reader is the focus. The code is kept as-is.*
- Only a macOS arm64 `dist:dir` build has been run and checked (launch with a file argument,
  `open -a`, second-instance open, in-window conversions, `.tex` through the bundled server).
  `npm run dist` (dmg / nsis / AppImage) and Windows/Linux are untested.
- LaTeX, RST, Org, ODT and EPUB need **system Pandoc** (not bundled). `node` is not required:
  when none is on `PATH` the app writes a `node` launcher that runs its own binary with
  `ELECTRON_RUN_AS_NODE`. The Windows `node.cmd` variant is untested.
- Files over 100 MB are not opened through file association / command line (use **Open**).
- No code signing / notarisation, default icon.
- Packaging notes: electron-builder drops nested `node_modules`, so `ajv`, `ajv-formats` and
  `jszip` are declared in `app/package.json` and unpacked with `asarUnpack`
  (`build/fxd/**`, `node_modules/**`) so the external Pandoc/Node processes can read the
  Lua filters and `pack-json.mjs`. `conversion/convert.mjs` rewrites `app.asar` paths to
  `app.asar.unpacked` for the same reason.

**Conversion**
- The DOCX cover-page heuristic now only looks at the leading run of short paragraphs (the first
  heading, table, list, code block or body-length paragraph ends it). A real cover page whose
  first line is a long sentence is therefore not detected as a cover.

**PDF fidelity**
- The page image is faithful; the editable text on top is approximate: fonts are substituted
  (not embedded, see above), so edited lines can look somewhat different from the original.
- Text colour is sampled from the page raster; a single colour per pdf.js text item, and text
  over photos or gradients can pick up the wrong colour.
- Quarter-turn rotated text is editable; diagonal text and vertical (CJK) writing modes are not.
- No OCR (parked, see above): scanned PDFs have no editable text, and the reader says so.
- Very long PDFs are imported at a reduced resolution and cut off at 500 pages / ~250 MB of page
  images (with a note); there is no streaming or lazy per-page import yet.

**Other**
- Page view does not yet paint from cached layout boxes.
- Not started: hosted conversion API, digital signatures, CBOR encoding, audio/video
  (`FXD-Media`), CJK/bidi layout, formal spec publication, Phase 3/4 integrations.

### Known limitations / TODO in the engine
- Column-id refs (`q1`) only resolve inside `loadDataset` context; standalone
  `evalFormula` treats digit-suffixed barewords as A1 refs. Fine for current scope.
- No string functions beyond `&` concat (no `LEFT/MID/CONCATENATE`), no date math,
  no `VLOOKUP`-style lookups yet.
- `IF` evaluates both branches' ASTs lazily (only the taken branch), but does not
  short-circuit dependency collection — both branches' deps are in the graph. Safe,
  but a cycle in an untaken branch still flags `#CYCLE!`. Revisit if needed.
- Recompute is full-graph, not incremental. Fine to ~10k cells; add dirty-subgraph
  recompute for very large datasets.

## Test summary

| Module | Tests |
|--------|------:|
| `engine/` | 21 |
| `layout/` | 17 |
| `writer/` | 19 (includes `index-derive`) |
| `editor/` | 17 |
| `reader/` (incl. `pdf-edit`) | 81 |
| `reader/` parity (inlined engine/layout vs `engine/`, `layout/`) | 3 |
| `pandoc/` (JS) | 12 |
| `conversion/` (Pandoc/Poppler API) | 12 |
| `conversion/browser` (in-browser converters, reader wiring, bundle) | 37 |
| `app/` (desktop file-open and node-shim helpers) | 4 |
| **Total (JS)** | **223** |

Haskell `pandoc-fxd`: `cd pandoc-fxd && cabal test` (12 round-trip tests; requires corpus).
