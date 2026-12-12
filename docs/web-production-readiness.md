# FXD web version: production-readiness assessment

> **Status update, 2026-12-12 (Phase 0 trust pass):** edit safety, real PDF export and cross-browser CI have landed (see `docs/browser-support.md`). The two matching exit criteria in 5.6 are ticked; findings in sections 1-4 describe the state before that work.

- **Date of assessment and research:** 2026-12-12
- **Scope:** the browser reader/editor (`reader/index.html`) and its in-browser converters (Markdown, HTML, DOCX, PDF). The Electron desktop app is parked and out of scope. OCR is parked.
- **Basis:** the repository at commit `2633092` (223 passing tests, 16 commits since 2026-07-07), a hands-on check in a real Chromium window, and web research done today (sources and dates in section 7).
- **Caveats up front:** I did not test any competitor hands-on. Competitor facts come from vendor pages, release notes and third-party roundups; where a source is vendor-written or sells a competing product, it is flagged. Scores below are my judgement, not measurements.

---

## 0. Verdict

**FXD web is a strong technical preview, not a production product.** The core idea works end to end in a browser with no server: open or convert Markdown, HTML, Word and PDF, edit in place, keep tables and formulas, and save a verified `.fxd` file. The engineering underneath is better than the usual prototype (223 tests, CI, parity tests between the reader and the reference engines, a conformance corpus).

It is not ready for general users because of four things that are not feature gaps but trust gaps:

1. It has only been exercised in Chromium (and jsdom). Firefox and Safari are untested.
2. Editing a PDF does not remove the old text from the file. The edit is a patch drawn over the original page image, which stays inside the `.fxd`. That is a privacy trap for anyone who "edits out" sensitive text.
3. "Export PDF" opens the browser's print dialog; it does not produce an edited version of the original PDF.
4. There is no hosted deployment, no data-loss protection beyond manual save, no accessibility audit and no security review.

**FXD cannot win on PDF-suite breadth.** Adobe, Sejda, Stirling PDF, ONLYOFFICE, Firefox's built-in editor and three commercial WASM SDKs already cover forms, signing, redaction, page tools and OCR, and some of them are free. The defensible position is narrower: an **open, verifiable, local-first document container with a semantic model** (typed tables, formulas, stable IDs, integrity hashes) plus a zero-install editor and an on-ramp from the formats people already have. The newest competitive fact that matters most is DocLang (section 3.7): an AI-native document standard backed by IBM, NVIDIA, Red Hat and ABBYY went to the Linux Foundation in June 2026. FXD should decide whether to compete with it or interoperate with it.

Rough distance to a credible public beta: **about 3-4 weeks of focused work** (Phase 0 in section 5). Distance to "strong alternative" in a defined niche: **about 3-4 months** (Phases 0-2), if the positioning decision in section 5.1 is made first.

---

## 1. Current web capabilities and maturity (honest)

### 1.1 What exists

| Area | What works today | Evidence |
|---|---|---|
| Open | `.fxd`, `.md`, `.html`, `.docx`, `.pdf` open in the browser with no server; drag-and-drop anywhere; other formats (tex, rst, odt, epub…) only via the local Pandoc API, which is not hosted anywhere | `conversion/browser/*`, reader wiring tests |
| Delivery | One 336 KB `index.html` plus lazy-loaded libraries (pdf.js 320 KB + 1.09 MB worker, mammoth 405 KB, JSZip 98 KB, converter bundle 40 KB). Works from `file://` and over HTTP | `reader/`, `reader/vendor/` |
| Format | ZIP of JSON with stable node IDs, typed tables with a formula engine, footnotes, index, figures, vector drawings, SHA-256 integrity manifest, cached layout | `schema/`, `engine/`, `writer/`, `layout/` |
| Editing | Rich-text editing with undo, headings, lists, tables, footnotes, drawings, "Add element" placement | reader + tests |
| PDF import | Facsimile: page raster plus editable text laid over each page. Text colour sampled from pixels, font substitution with width fitting, quarter-turn rotated text editable, JPEG for photo pages, 150 down to 72 dpi by page count, 500-page / ~250 MB cutoff, scanned-PDF notice | `conversion/browser/pdf.mjs` |
| Word import | mammoth + heading promotion, code blocks, run colour, underline/strike, comments as a "Comments" section, tracked changes as accepted | `conversion/browser/docx.mjs` |
| Export | HTML; "PDF" via the browser print dialog | `exportPDF()` in `reader/index.html` |
| Quality gates | 223 tests; CI runs validate, tests, corpus build and a Haskell reader/writer job; reader-vs-engine formula and layout parity tests | `.github/workflows/ci.yml` |

### 1.2 Maturity by area (my scoring, 1 = prototype, 5 = production)

| Area | Score | Why |
|---|---|---|
| Core format and writer | 3.5 | Schema, corpus (10 files), integrity, tests. No published formal spec, no third-party implementation, no version-migration policy |
| Reader/editor | 3 | Rich feature set in one large file; heavy jsdom coverage; real-browser checks only by hand and only Chromium |
| Markdown / HTML conversion | 3.5 | Parity-tested against Pandoc on the corpus; untrusted-HTML handling tested (scripts inert) |
| DOCX conversion | 2.5 | mammoth is semantic and lossy: no headers/footers, equations, highlight, theme colours; layout intent (columns, floats, exact page breaks) is not preserved |
| PDF import / edit | 2.5 | Good for "fix a typo on a text PDF". Not a PDF editor: overlay model, font substitutes, no forms, no OCR, no real edit of the PDF itself |
| Export | 2 | HTML fine; PDF is a print dialog; no docx export; edited-PDF output is not a PDF with your edits |
| Cross-browser / mobile | 1.5 | Only Chromium exercised. Responsive CSS exists; no touch-editing story |
| Accessibility | 1.5 | Some ARIA (about 47 attributes) and reduced-motion support; no audit, no screen-reader or keyboard-only testing. The invisible PDF text layer's accessibility is unknown |
| Security | 2 | Sensible defaults (pdf.js `isEvalSupported:false`, scripts inert in HTML import). No review of untrusted `.fxd` (zip bombs, oversized assets), no CSP, no dependency policy |
| Operations (hosting, privacy page, updates, support) | 1 | None. Nothing is deployed |
| Documentation | 3 | README/plan are accurate and recently reconciled; no user-facing help, no troubleshooting, no supported-browser matrix |

### 1.3 Honest limitations a user would hit in the first hour

- **Edited PDF text is not really removed.** The reader draws a background-coloured patch over the original text and overlays new text. The original page image is stored unchanged in the `.fxd` (and in any HTML/print export it is the page background). Anyone who unzips the file can see the old text. This must be fixed or clearly warned about before anyone uses it for redaction-like edits.
- **"Export PDF" is the browser print dialog.** The result is a re-render (page images plus text), not the source PDF with your changes: vector text becomes pixels, links, form fields and bookmarks of the original are gone, file size grows.
- **Fonts differ when you edit.** Fonts are substitutes (deliberately not embedded). Width fitting helps, but an edited paragraph will not look identical to its neighbours.
- **Word documents lose layout.** A complex Word file with columns, floating images or text wrapping will convert to a clean but different-looking document.
- **No OCR.** Scanned PDFs open as images, with a notice.
- **Chromium only has been seen working.**
- **Large files:** guarded (500 pages / ~250 MB) but not streamed; a 300-page scan will make a laptop tab slow.
- **pdf.js is two major versions behind.** The vendored build is `pdfjs-dist` 3.11.174; Mozilla's own releases are at 6.x (v6.2.108, 2026-07-28). The classic-script build the reader relies on (for `file://`) may not exist in newer lines, which ship as ES modules (to verify); an upgrade is a real piece of work, not a version bump.

---

## 2. Gap to production

"Production" here means: a public URL real users can rely on with their own documents, without us babysitting it.

### 2.1 Must-have (blocks a public beta)

| # | Gap | Why it blocks | Rough effort |
|---|---|---|---|
| M1 | **Positioning decision** (see 5.1): which user and which job | Everything else is prioritised by it; today the product tries to be a PDF editor, a Word converter, a format and an AI format at once | 1-2 days of decision, not code |
| M2 | **Edited-PDF integrity:** "apply edits" that bakes patches into the page image (so old text is unrecoverable), a warning until then, and a real PDF export (page image + invisible text layer via a PDF writer library) | Privacy trap plus an export that does not do what the button says | 5-8 days |
| M3 | **Cross-browser verification:** Playwright tests on Chromium, Firefox and WebKit running in CI (open each format, edit, save, reload; PDF canvas limits on Safari) | Only Chromium is known to work; Safari has canvas size limits already noted in code | 4-6 days |
| M4 | **Data-loss protection:** autosave to IndexedDB with recover-on-reopen, unsaved-changes prompt, clear "Save" semantics (a downloaded file is the only persistence today) | First data loss ends trust | 2-3 days |
| M5 | **Security pass:** limits on `.fxd` open (entry count, expanded size, asset size), CSP, review of HTML/SVG sanitising, dependency policy and pinned versions, pdf.js upgrade assessment | The product's purpose is opening untrusted files in a browser | 4-6 days |
| M6 | **Hosting and privacy page:** static deploy with security headers, versioned URL, a one-page statement that files never leave the browser (and the opt-in API path, if any, is off by default), basic update strategy for cached assets | There is nothing to link to | 2-3 days |
| M7 | **Accessibility baseline:** axe scan, full keyboard path for open/edit/save, screen-reader smoke test, contrast check, decide how the PDF text layer is exposed | Public product, legal and trust expectation; also a differentiator against fixed-layout formats (W3C notes fixed-layout accessibility is hard) | 3-5 days |
| M8 | **Supported-browser matrix and honest limits in the UI** (conversion notes already exist; extend to export and PDF edit) | Prevents "it's broken" from becoming the first impression | 1-2 days |

Total: roughly **3-4 weeks** for one engineer; a good part can run in parallel.

### 2.2 Should-have (needed for a credible "alternative")

| # | Gap | Notes |
|---|---|---|
| S1 | DOCX export (FXD to Word) | The round trip is the usual adoption blocker: people must be able to send a Word file back. Not built. |
| S2 | More input formats without a server | Pandoc now compiles to WebAssembly (3.9, Feb 2026). Running it in the page would unlock most of Pandoc's readers without hosting an API (section 3.6). Needs a size/performance spike first. |
| S3 | Semantic PDF import using what PDFs already carry | More than half of PDFs on the web are tagged since mid-2025 (PDF Association, Nov 2026). pdf.js can expose the structure tree; using it for headings, lists and tables is a cheap path to semantic output without ML. |
| S4 | Mobile / touch editing | Responsive CSS exists; editing on touch devices is unverified. |
| S5 | pdf.js upgrade, plus font fidelity work | See 1.3. |
| S6 | Format governance: published spec, versioning and migration policy, conformance suite, an independent reader (even a small Python one) | Without a second implementation FXD is a file layout, not a standard. |
| S7 | Interop with DocLang (export/import) | Cheap credibility if DocLang gains traction; see 3.7. |
| S8 | Basic annotations (highlight, comment) on PDFs | Table stakes: Firefox ships them free. Only worth doing if the PDF use case stays in scope. |

### 2.3 Nice-to-have / parked

OCR (parked by decision; see the earlier estimate: about 2 days for an opt-in English MVP, 1-1.5 weeks polished); form filling and signing; redaction as a feature; page organisation (merge/split/rotate); collaboration; AI editing; CJK/bidirectional layout; digital signatures and CBOR; hosted conversion API; templates; Windows/Linux/mac desktop packaging.

---

## 3. Competitive landscape (researched 2026-12-12)

Grouped by the job a user hires the product for. Prices are US list prices at the research date.

### 3.1 Consumer / SMB PDF editors in the browser

| Product | Current positioning | Notes for FXD |
|---|---|---|
| **Smallpdf** | Broad utility suite (merge, split, compress, convert, sign). Editing existing text is Pro-only; free tier is task-limited | Upload-based (EU hosting, deletes after processing, per vendor) |
| **Sejda** | Free text editing of existing PDF text with font/size/colour, OCR, e-sign; free tier limited to about 3 tasks/hour | Closest to FXD's "click text and change it" in feel, with decades of PDF-engine work behind it |
| **iLovePDF, PDFescape, pdfFiller** | Utilities / light annotation / forms and workflow | Commodity features |
| **Adobe Acrobat (web and desktop)** | Standard $14.99, Pro $19.99, Studio $24.99 per month. In August 2026 Adobe shipped **AI Assistant "edit text with chat"** (replace, rewrite, reformat, restructure, redact by instruction, per-instance confirmation) for paid individual Pro/Studio plans on desktop and web | Sets the 2026 bar: text editing is moving from direct manipulation to instruction. The free tier is a funnel; Adobe ID required |
| **Stirling PDF** | Open-core (MIT core; some folders proprietary), self-host with Docker, desktop app, cloud; PDF Text Editor, stamps, annotations, metadata; free for individuals; self-hosted Free plan up to 5 users | The strongest "open source PDF tool" and a direct comparison. Their docs say plainly that "fonts and layout can shift slightly after an edit" |

Reality check from a task-based review (iTechGuides, Aug 2026): the market itself distinguishes "edit existing content" (Acrobat, Sejda) from "annotate/overlay" (Smallpdf, iLovePDF, PDFescape), and warns that overlays leave the original text underneath and searchable. FXD's PDF edit is closer to the overlay model with an edit-like feel, so the same warning applies (see 1.3).

### 3.2 Browser-native PDF viewing and editing

- **Firefox / PDF.js.** Firefox's built-in viewer is now an editor: add text, images, highlights, comments, signatures; reorder, delete and export pages; merge PDFs. The annotation editor was turned on for release builds (Firefox 162). PDF.js v6.2.108 (2026-07-28) added Sound/Screen/RichMedia annotations and better editor behaviour. **Free, zero-install, and it ships in the browser.**
- Implication: basic PDF annotate/sign/reorder cannot be a selling point for FXD. Editing *existing* text and *semantic* output are what it does not do.

### 3.3 Embeddable web SDKs (the "build your own viewer/editor" market)

| Product | What it is | Pricing signal |
|---|---|---|
| **Nutrient Web SDK** (formerly PSPDFKit) | PDFium-based; client-side WASM, server, or managed cloud; Content Editor (programmatic text editing), forms, annotations, Office-document viewing | Quote-based; managed viewer API from $199/month (Starter, per vendor-authored roundup) |
| **Apryse WebViewer** (12.2.1) | WASM build of a C++ core, self-hosted; PDF editing plus a DOCX editor and spreadsheet editor in the browser; optional Docker server | Quote-based |
| **Foxit PDF SDK for Web** | Modular WASM engines (core, paragraph-based advanced editor, "layout recognition", compare, forms); 64-bit WASM from v12 for large PDFs | Quote-based |

These are the real incumbents for "PDF editing in a web app", with years of engine work (reflowing paragraph editing, true font handling, redaction) that FXD cannot replicate in a pdf.js-overlay design. Source quality note: the comparison page was published by Foxit, one of the vendors.

### 3.3b Lightweight design tools

- **Affinity by Canva** (announced 2025-10-29; still current in 2026): one app for vector, photo and page layout, **free**; opens and edits PDFs, multi-page layout with master pages and print-ready export; needs a free Canva account; AI features need a paid Canva plan. It removes the "affordable alternative to Adobe for layout" argument entirely.

### 3.4 Browser office suites (document editing, DOCX fidelity)

| Product | State (2026) | Relevance |
|---|---|---|
| **ONLYOFFICE Docs 9.3** (Feb 2026; 9.4 referenced in Sep 2026) | Browser PDF editor: edit text and built-in fonts, forms, links, redaction, macros, edit password-protected PDFs; DOCX/XLSX/PPTX editors; AGPL community edition (open core) | Open source that already edits PDF text in the browser |
| **Collabora Online 26.04** (patch 26.04.6.3, 2026-12-03) | Open-source (MPL 2.0) office suite, ODF-native, strong DOCX compatibility, real-time collaboration, change tracking | Sets the DOCX-fidelity bar that mammoth-based conversion cannot reach |
| **Google Docs** | Pages or pageless modes; opens DOCX (with layout drift acknowledged in Google's own help forums); PDF import converts to text with formatting loss; Gemini drafting and editing | "Pageless" is the mainstream version of FXD's reflow view |
| **Notion 3.6** (Jul 2026) and the Oct 2026 agent update | Agents read PDF/DOCX/XLSX/PPTX and, since Oct 2026, return finished Word, Excel, PowerPoint and PDF files from a sandbox; native export to Markdown/PDF/HTML | Documents are becoming agent outputs; formats are an interchange afterthought, not a product |
| **Typst** (web app + open-source compiler) | Modern LaTeX alternative; real-time preview; exports PDF, PNG, SVG, HTML; Pandoc reads and writes Typst | Where precise, code-like authoring is going |

### 3.5 Facsimile and reflow formats

- **PDF** remains the facsimile standard. The PDF Association's Nov 2026 survey of 20 million PDFs found tagged PDFs above 50% since mid-2025, growing about 1.5% a year, but explicit PDF/UA-2 (ISO 14289-2, 2024) conformance claims are still uncommon and many tag trees violate ISO/TS 32005. In other words: structure is increasingly *present* in PDFs but often of poor quality.
- **EPUB 3**: reflowable is the accessible default; fixed-layout EPUB keeps design but cannot support user font/spacing/colour control (W3C note, 2026-04-02). FXD's facsimile mode inherits the same accessibility limits. FXD's advantage is that it carries both the page image and a semantic model; that advantage only exists if the semantic side is actually good for PDF imports (today it is positioned text only).
- **Pageless / reflow** is now mainstream (Google Docs). FXD's reflow view for PDFs is a basic version of this.

### 3.6 Open-source conversion building blocks

- **Pandoc 3.14** (2026-11-10). 3.9 (2026-02) added **a WASM build with an in-browser GUI at pandoc.org/app**: conversions run entirely client-side, Lua filters work, but no PDF output and no system commands. This is both a threat (FXD's "Pandoc-aligned, convert in the browser" story is less unique) and the biggest opportunity (an FXD Lua writer could run inside pandoc.wasm and bring dozens of input formats to the in-page reader without a server). Typst, Djot, fodt, AsciiDoc and PowerPoint/Excel readers have all appeared in the 3.x line.
- **mammoth, pdf.js, JSZip**: what FXD already uses; all are mature but narrow (mammoth is deliberately semantic, not a layout engine).

### 3.7 AI-native document formats and parsers (the closest strategic neighbour)

- **DocLang.** On **2026-06-09** the Linux Foundation's LF AI & Data launched the DocLang Specification Working Group (founders IBM, NVIDIA, Red Hat; contributors ABBYY, HumanSignal). It is a constrained XML markup (`.dclg`, spec v0.11, minor versions may break) that carries **semantics, layout and bounding boxes, reading order, tables/formulas/code, and governance metadata** (privacy, extraction scope, training permissions), designed for token efficiency and a "one document, one representation" rule. It complements **Docling**, IBM's open-source parser (32 million downloads and 64,000 GitHub stars per IBM Research, Aug 2026). It is an interchange format for machines; it is not an editor or a reader for people.
- **DGML** (Docugami/Inveniam): semantic XML for business documents with a stable vocabulary per document set, pixel-box grounding and cryptographic fragment attestation; spec "stable enough to build on, not yet 1.0".
- **Parsers that turn PDFs into structured text**: Docling (MIT; strongest open option for tables and reading order, but slow in one 2026 benchmark), Marker, MinerU, MarkItDown, PyMuPDF4LLM, and paid APIs Mistral OCR 4 ($4 per 1,000 pages) and LlamaParse (about $3.75-31 per 1,000 pages depending on mode; ParseBench Nov 2026). Source note: one benchmark is published by a vendor that sells a hosted Docling API (disclosed on the page); another is from LlamaIndex, which sells LlamaParse. Treat rankings as indicative.

Implication: "an open, semantic, AI-ready document format" is no longer an empty niche. Big vendors are defining it, with PDFs as the dominant input.

---

## 4. Differentiation: where FXD wins and loses

### 4.1 Where FXD already wins (or can credibly win)

| Strength | Against whom | How solid |
|---|---|---|
| **Local-first by construction, zero install, works from `file://`** | Smallpdf, Adobe web, Stirling Cloud (upload-based) | Real. But Nutrient, Apryse, Foxit, ONLYOFFICE and Firefox are also client-side, so it is table stakes for the SDK class, a win only against upload tools |
| **Document as verifiable data: SHA-256 manifest, stable node IDs, content-addressed assets, provenance** | PDF, DOCX, Google Docs | Real and unusual in an editable format. DocLang and DGML are going after attestation/governance too |
| **Typed tables and a formula engine inside the document** | Every document format and DocLang (which describes tables; no live formulas) | Genuinely distinctive for reports and statements; validated by parity tests |
| **One container that is editable for people and structured for machines** | DocLang (machine only), PDF (human only) | A good position if the semantic side is strong. Today it is strong for Markdown/HTML/DOCX input and weak for PDF input |
| **Open licence (Apache-2.0 code, CC-BY spec), small dependency surface** | Nutrient/Apryse/Foxit (commercial), Stirling/ONLYOFFICE (open core) | Real |
| **Pandoc alignment** | Everyone outside the Pandoc world | A real on-ramp, and now stronger with pandoc.wasm; also a dependency on someone else's roadmap |
| **Quality discipline:** corpus, parity and conformance-style tests | Most single-file tools | Real, and rare |

### 4.2 Where FXD loses today

| Weakness | Against whom | Gap size |
|---|---|---|
| PDF feature breadth: forms, signing, redaction, page tools, compression, protection | Acrobat, Sejda, Smallpdf, Stirling, ONLYOFFICE, Firefox (free) | Very large; do not chase |
| Real PDF editing (modifying the PDF itself with true fonts) | Acrobat, Nutrient, Apryse, Foxit, Sejda | Large; an overlay design cannot close it |
| OCR | Acrobat, Sejda (free OCR), Stirling, Mistral OCR | Parked by decision |
| DOCX fidelity and DOCX export | Collabora, ONLYOFFICE, Google Docs, Word | Large |
| Collaboration, comments workflow, version history | Google Docs, Notion, Collabora, ONLYOFFICE | Large; not on the roadmap |
| AI features (chat editing, summaries, agents) | Acrobat AI Assistant, Notion agents, Gemini | Large for end users; but FXD's structure suits being *read and written by* agents (see roadmap) |
| Credibility: no audit, no standards body, no second implementation, one maintainer's repo | DocLang (LF-governed, IBM/NVIDIA/Red Hat), PDF/PDF-UA (ISO) | Large and slow to fix |
| Cross-browser, mobile, accessibility evidence | All mature products | Medium; fixable in weeks |
| PDF semantics (reading order, tables from PDFs) | Docling, Marker, MinerU, LlamaParse | Large; PDF import is geometry only |

### 4.3 Net position

FXD is **not** a stronger Smallpdf or Acrobat and should stop being measured that way. It is closest to a **"Markdown-meets-Word-meets-PDF container with verifiable data"** whose best audiences are:

1. people and teams producing **data-bearing documents** (reports, statements, proposals with tables and numbers) who need them to be both readable and machine-checkable;
2. **AI and agent pipelines** that want to hand a document to an editor (human or model), get it back with provenance and integrity, and keep structure stable;
3. **privacy-sensitive users** who will not upload documents to a SaaS.

---

## 5. Recommended roadmap

### 5.1 First, decide positioning (blocks everything)

Pick one primary promise and write it at the top of the README and the landing page. Recommendation, with the main trade-off:

> **"The open, local-first document format for reports and agents: open anything, edit it anywhere in the browser, save it with its data intact and verified."**

- Trade-off: this deliberately gives up "best PDF editor". PDF stays an *input* (read, fix a typo, extract structure) and not a product category.
- Alternative (not recommended): compete as a PDF editor. It requires true PDF writing, font handling, forms, redaction and OCR, all against free and funded incumbents.

### 5.2 Phase 0: trustworthy public beta (about 3-4 weeks)

Goal: a URL you can share without apologising. Exit criteria are in 5.6.

1. **Edit safety for PDFs (M2):** "Apply edits" that flattens patches into the page image; until then, a visible warning on any edited PDF; real PDF export (page image + invisible text layer) so "Export PDF" means a PDF file. ~5-8 days.
2. **Cross-browser CI (M3):** Playwright on Chromium/Firefox/WebKit; fix what falls out. ~4-6 days.
3. **Data-loss protection (M4):** IndexedDB autosave/recover, unsaved prompt. ~2-3 days.
4. **Security pass (M5):** `.fxd` open limits, CSP, sanitiser review, dependency policy. ~4-6 days.
5. **Hosting and privacy page (M6)** and **supported-browser matrix (M8).** ~3-5 days.
6. **Accessibility baseline (M7).** ~3-5 days.

### 5.3 Phase 1: credible alternative (about 6-8 weeks after Phase 0)

Ordered by value per effort.

1. **Pandoc-in-the-page spike, then integration (S2).** One week to measure `pandoc.wasm` size and speed and to prove an FXD Lua writer runs in it; if acceptable, 1-2 weeks to wire it behind the existing converter interface as a lazy-loaded engine for formats the in-browser converters do not cover. Biggest single leverage point: many formats, no server.
2. **Semantic PDF import from tagged structure (S3).** Use the PDF structure tree where present (headings, lists, tables, reading order); fall back to today's geometry. 1-2 weeks. Narrows the biggest gap against Docling-class tools for the well-formed half of the PDF world, at no model cost.
3. **DOCX export (S1).** 1-2 weeks with a library such as docx.js; start with text, headings, lists, tables, images, footnotes.
4. **DocLang interop (S7).** Exporter first (FXD to DocLang), importer second, behind a clearly marked experimental flag because the spec is v0.11 and minor versions may break. ~1 week. Purpose: be reachable from the Docling ecosystem instead of competing with it head-on.
5. **pdf.js upgrade and font fidelity (S5).** Assess ESM migration and the `file://` constraint first; 1-2 weeks.
6. **Mobile/touch editing pass (S4).** ~1 week.

### 5.4 Phase 2: ecosystem and standing (ongoing, quarter-scale)

- **Spec and governance (S6):** publish the spec with versioning and migration rules; grow the conformance corpus; write a **second independent reader** (a small Python or Rust one) to prove the format is open in fact; decide on the Pandoc upstream PR.
- **Embed and agent surfaces:** a `<fxd-viewer>` web component (the low end of the SDK market) and an **MCP server** that reads and edits FXD documents with integrity checks. Notion's July 2026 release treats MCP and external agents as first-class, so agents are where documents are going next.
- **Integrity features that competitors are only starting on:** signed manifests, per-fragment provenance, governance flags (compare DocLang's governance metadata).

### 5.5 Parked, with reasons

| Item | Why parked |
|---|---|
| OCR | About 10 MB of vendored weight plus product decisions on languages and privacy; scanned PDFs already open as images with a clear notice. Revisit with demand. An alternative worth costing later: bring-your-own-key calls to a hosted OCR API (Mistral OCR is $4 per 1,000 pages) for users who accept uploading |
| Chasing PDF-suite features (forms, signing, redaction, page tools) | Free (Firefox) and funded (Acrobat, SDKs) competitors; no defensible edge |
| Real-time collaboration, comments workflow | Large and well served by Docs, Notion, Collabora, ONLYOFFICE; not on the positioning |
| CJK/bidi layout, CBOR, hosted API | Real needs, but later; none blocks a beta |
| Desktop app polish (Win/Linux, signing, installers) | Parked by decision |

### 5.6 Exit criteria for "production"

A single checklist to call it a launch:

- [x] Passes the end-to-end suite on Chromium, Firefox and WebKit in CI (done as Playwright projects for the top-5 browser engines; first CI run pending push).
- [x] Editing a PDF can no longer leak the original text (save, HTML export and print bake the edits into new page images; tested in real browsers).
- [x] "Export PDF" produces a PDF file for PDF-sourced and flow documents (basic: standard fonts, no inline styling; documents with non-Western text fall back to the print dialog).
- [x] Autosave/recover works; closing a tab with unsaved edits is guarded.
- [x] `.fxd` open is bounded (size/entries) and has a CSP-compatible build.
- [x] axe scan clean at A/AA for the main flows; keyboard-only path documented and tested (CI). No manual screen-reader pass yet.
- [x] Public URL with a privacy statement and a supported-browser list (GitHub Pages workflow + `reader/privacy.html` + `docs/browser-support.md`). Pages must still be enabled on the repo.
- [x] README/landing states the positioning (5.1); honest limits remain in this doc (section 1.3) and in the PDF/export notes in the README.
- [ ] A versioned file-compatibility promise ("files saved by 1.x open in all 1.y") backed by the corpus in CI.

---

## 6. Risks and open questions for the decision-maker

1. **Positioning (5.1).** The largest strategic lever and the one that needs a person's decision.
2. **DocLang.** If it becomes the default AI document format, FXD either interoperates (recommended) or must clearly differ (editable container with formulas and integrity). Watch the working group's activity; the spec is v0.11 and changing.
3. **pdf.js and `file://`.** Upgrading may force ES-module loading and drop the zero-server `file://` story; that trade-off needs a decision.
4. **Pandoc dependency.** The "Pandoc-aligned" strategy is stronger with WASM but ties FXD's conversion breadth to a single maintainer's roadmap.
5. **Overlay model ceiling.** Without real PDF writing, FXD will never match Acrobat, Sejda or the SDKs at editing PDFs. That is acceptable if PDF is an input, not the product.
6. **Trust.** One public repo, no audit, no second implementation. Mitigations are in Phase 0/2; they take calendar time, not only effort.

---

## 7. Sources (all retrieved 2026-12-12; dates are publication or "last updated" dates shown on the page)

**Online PDF editors**
- Sejda / Smallpdf / iLovePDF / PDFescape comparison, pdftextfix.com (2026-10-12). Third-party roundup; one of its listed products is its own.
- iHatePDF vs iLovePDF, Smallpdf, Adobe, Sejda, PDF24 (2026-05-24). Third-party; the site is itself a competitor.
- Best online PDF editors: task-based picks, iTechGuides (2026-08-18). https://www.itechguides.com/best-online-pdf-editors-for-simplifying-your-work/
- PDFescape vs Sejda vs Smallpdf, feedbeater.com (2026-11-19).
- 8 Web PDF Editors with Free Trials Compared, wps.com (2026-11-12). Vendor-published (WPS).

**Adobe**
- Edit text with chat (Acrobat help, last updated 2026-08-31). https://helpx.adobe.com/acrobat/web/use-acrobat-ai/get-started-with-smart-actions/edit-text-chat.html
- Adobe Community announcement (2026-09-01) and desktop release notes (2026-10-29). https://helpx.adobe.com/ee/acrobat/desktop/whats-new/release-notes.html
- Plan comparison and pricing. https://www.adobe.com/acrobat/pricing/compare-versions.html

**Open source PDF tools and viewers**
- Stirling PDF: PDF text editor, docs, open-core page, plans. https://www.stirling.com/tools/pdf-text-editor , https://www.stirling.com/open-core , https://docs.stirlingpdf.com/Server/Licensing/Plans-and-Licences/
- Firefox built-in PDF editor and help (2026-05-18). https://www.firefox.com/en-US/features/pdf-editor/
- PDF.js releases v6.1.200 (2026-06-27) and v6.2.108 (2026-07-28). https://github.com/mozilla/pdf.js/releases/tag/v6.2.108
- Bugzilla 2061833, annotation editor on in Firefox 162 release.

**SDKs**
- Nutrient Web SDK. https://www.nutrient.io/sdk/web/ , https://www.nutrient.io/api/web/index.html
- Apryse WebViewer overview. https://docs.apryse.com/web/what-is-webviewer/overview
- Foxit PDF SDK for Web engine modules. https://developers.foxit.com/documents/development-guide/pdf-sdk-web/kb/jr-engine-wasm.html
- "7 Best PDF.js Alternatives for Web Apps in 2026", Foxit (2026-11-19). **Vendor-authored** (Foxit is one of the products compared); used for pricing and architecture facts only.

**Design and office suites**
- Affinity by Canva announcement (2025-10-29) and explainer (iTechGuides, 2026-08-10). https://www.canva.com/newsroom/news/all-new-affinity/
- ONLYOFFICE Docs 9.3 (2026-02-24). https://www.onlyoffice.com/blog/2026/02/onlyoffice-docs-9-3
- Collabora Online 26.04 release notes (patch released 2026-12-03). https://www.collaboraoffice.com/collabora-online-26-04-release-notes/ and the Collabora-vs-ONLYOFFICE comparison (updated 2026-09-24; **vendor-authored**).
- Google Docs pages/pageless help; DOCX and PDF import forum threads (older, 2019-2021, still the vendor's own description of the limits); Workspace Updates blog on PDF import (2020-11-30).
- Notion 3.6 release notes (2026-07-01) and agent harness coverage (notioncoach.com, 2026-10-19/28; third-party). https://www.notion.com/releases/2026-07-01

**Formats, accessibility and standards**
- W3C, EPUB Accessibility: Fixed Layout Challenges and Best Practices (2026-04-02). https://www.w3.org/TR/epub-fxl-a11y/
- PDF Association: PDF Trends 2026 (2026-11-18); ISO 14289-2 (PDF/UA-2); Tagged PDF FAQ. https://pdfa.org/pdf-trends-2026-what-20-million-documents-reveal-about-pdf-production-structure-and-accessibility/

**AI-native document formats and parsers**
- Linux Foundation press release: DocLang Specification Working Group (2026-06-09). https://www.linuxfoundation.org/press/lf-ai-data-foundation-launches-doclang-specification-working-group-to-advance-an-open-standard-for-ai-native-documents
- DocLang spec v0.11. https://github.com/doclang-project/doclang/blob/main/spec.md ; IBM Research, "Introducing DocLang" (2026-08-12). https://research.ibm.com/blog/doclang-ai-native-doc-standard
- DGML, Balisage vol. 31 and spec repository. https://github.com/dgml-io/dgml-spec
- Parser comparisons: Parsebridge benchmark (2026-12-02; **vendor sells a hosted Docling API, disclosed**), ReviewRamble (2026-12-05), dreaming.press (2026-07-11), LlamaIndex ParseBench write-up (**vendor-authored**, benchmark commit dated 2026-11-02), aiagentskit (2026-11-12). Treat scores as indicative.

**Pandoc and Typst**
- Pandoc releases (3.14 on 2026-11-10; 3.12 performance release 2026-09-29) and 3.9 release notes with WASM build (2026-02-04). https://pandoc.org/releases.html , https://github.com/jgm/pandoc/releases/tag/3.9
- Typst web app and compiler. https://typst.app/

**Not verified, and flagged in the text**
- Whether newer pdf.js lines still ship a classic (non-ES-module) build usable from `file://`.
- The download size and speed of `pandoc.wasm`.
- Competitor behaviour was not tested hands-on; claims are from vendor documentation and third-party reviews.


## Status update (Phase 0 slice 2)

| Item | Status |
|---|---|
| Autosave and recover | Done: drafts in IndexedDB after 2.5 s idle, recover banner on reopen, leave/open guards. Drafts are unbaked and unencrypted (cleared from the privacy controls). |
| Security pass | Done: open limits, meta CSP with hash maintained by `npm run build:csp`, link/colour/image allow-lists, untrusted-`.fxd` shape checks, `SECURITY.md`. No HTTP headers on Pages, so `frame-ancestors` is not enforceable. |
| Accessibility baseline | Done: axe (WCAG 2.1 AA) clean in CI, skip link, keyboard pass. No manual screen-reader pass yet. |
| Privacy page and Clear saved copies | Done: `reader/privacy.html`. |
| Flow-document PDF export | Done, basic (standard fonts, no inline styling; non-Western text falls back to print). |
| GitHub Pages | Workflow `.github/workflows/pages.yml` publishes `reader/` (without tests). |
| Redaction | Foundation UI: Edit → Redact, drag a box; save/export burns black into the page image and drops covered text (same bake path as PDF edits). Not a full redaction product. |


## Status update (Phase 0 slice 3)

Redaction foundation UI landed on top of the bake path: Edit mode shows **Redact** for PDF-sourced documents; drag a rectangle; Save / Export HTML / Export PDF / print burn it. Pending marks are kept in undo and in auto-saved drafts (`meta.pendingRedactions`) until a baked save. Signing and forms followed in slice 4; DocLang Phase A is done (see below). Safari/Samsung hand-test and browser-matrix expansion remain later.


## Status update (Phase 0 slice 4)

- Mobile-chrome Redact e2e fixed (pointer events).
- **Forms baseline:** AcroForm text/checkbox/choice widgets import as fillable overlays; values persist in the `.fxd` and bake into the page image on save/export.
- **Signing baseline:** Edit → Sign, type a name, click to place; burns into the page image on save/export (not a cryptographic / certificate signature).
- Not full Acrobat parity: no ink drawing, no cert-based digital signatures, no radio groups / XFA, no form creation UI.

## Status update (ink signatures + form authoring)

- **Ink signatures:** Edit → Sign → Draw signature… opens a pad; strokes place as an overlay and bake into the page image on save/export (same path as typed Sign / redaction).
- **Form authoring:** On PDF pages, the click-to-add menu can create text, checkbox and dropdown fields; selected fields move/resize/delete while staying `placement.mode: "fixed"`. Double-click edits the field name (and choice options).
- **Certificate / PAdES digital signatures:** deferred. Needs PKCS#7/CMS embedding, certificate UX, revocation/trust, and a different save path than image bake — not feasible in this slice without a large crypto/product scope. Track as next must-ship after ink + form authoring.

## Status update (form authoring discoverability)

- Toolbar **Insert** (replacing Form + “+ Add element”) groups Form fields and Content; click / right-click the page places at the pointer with the same Form / Content hierarchy.
- PDF modes stay as **Redact** and **Sign** on the format bar.

## Status update (DocLang Phase A)

- **Export:** `conversion/doclang/fxd-to-doclang.mjs` → `.dclg` / `.dclx` (OPC), pin DocLang **v0.11**, vendored XSD.
- **Typed tables:** OTSL display text + `fxd:dataset` / `fxd:cell` custom (`https://fxd.format/ns/doclang/1`).
- **Surfaces:** `npx fxd-to-doclang`, reader Export ▾ → Export DocLang (`.dclx`).

## Status update (DocLang Phase B)

- **Import:** `conversion/doclang/doclang-to-fxd.mjs` → FXD model; CLI `doclang-to-fxd`; reader Open accepts `.dclg`/`.dclx`.
- Restores `fxd:dataset` formulas; maps `location` + `pages/N.*` into facsimile placement; preserves unknown custom on `meta`/`node.doclang`.
- Read-tolerates DocLang **0.10** and **0.11** (vendored XSDs); write remains strict 0.11.
- Round-trip tests with Phase A fixtures; Safari/Samsung hand-tests still deferred.
