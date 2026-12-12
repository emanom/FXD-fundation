# DocLang vs FXD: interoperate, replace, or hybrid?

- **Date of research:** 2026-12-12
- **Question (from the user):** dig into DocLang (Linux Foundation / IBM / NVIDIA / Red Hat / ABBYY) and recommend: interoperate, replace FXD, or hybrid.
- **Scope:** analysis only. No product code changed. OCR and desktop stay parked.
- **Basis:** the DocLang spec v0.11 (read in full: structure, tables, fields, archive format, annexes), the `doclang-project` community and viewer repositories, doclang.ai, the Linux Foundation announcement, Docling's documentation and docling-core changelog, plus a re-read of FXD's schema and writer. I did not run Docling or the DocLang tooling myself. Sources are in section 9; what I could not verify is in 7.4.

---

## 0. Recommendation (read this first)

**Hybrid, interoperability first. Do not replace FXD with DocLang, and do not compete with it head-on.**

> **DocLang is how machines read a document. FXD is how a document is authored, edited, verified and kept.** Treat DocLang as FXD's AI-interchange profile: export to it, import from it, keep FXD as the editable, verifiable container.

Reasons in one paragraph each:

1. **They solve different problems.** DocLang is a *serialization of parsed document content for models and pipelines*: constrained XML, bounding boxes, reading order, governance flags, token efficiency. It has no editing model, no stable node identities, no integrity manifest, no layout engine and no live table formulas. FXD is an *editable, verifiable document container* with exactly those things. They overlap on structure and on "page image plus semantic content in a ZIP", and complement each other everywhere else.
2. **Replacing FXD would throw away what is distinctive** (section 4) and adopt a format that is still 0.x with minor versions that may break, no public roadmap and no registered adopters yet.
3. **Competing head-on is not winnable.** DocLang has Linux Foundation / Joint Development Foundation governance, an ISO-standardisation intent, IBM, NVIDIA, Red Hat, ABBYY and HumanSignal as founders, native support in Docling and (per doclang.ai) ABBYY FineReader Engine, and its own browser viewer. FXD is one repository.
4. **Interop gets FXD something it cannot build alone: a semantic PDF on-ramp.** Docling already turns PDFs into structured DocLang (reading order, tables, figures) with ML. FXD's in-browser PDF import is geometry only. A DocLang importer gives FXD semantic PDF input without bundling a model, and gives DocLang's ecosystem a way to *edit and verify* what it extracted.
5. **It positions FXD correctly for the AI era.** "FXD documents can be handed to any model pipeline as DocLang, and DocLang output can be edited, signed and kept as FXD" is a clear story. "Another AI-native format" is not.

Cost of the recommended path: about **3-4 weeks** of work (section 6), well inside the Phase 1 roadmap in `docs/web-production-readiness.md`, and it **replaces or shrinks** two items there (the semantic-PDF work and any future OCR work; see 6.4).

**Tripwires that would change this recommendation** are in section 7.

---

## 1. What DocLang is (as of 2026-12-12)

### 1.1 Governance and maturity

| Fact | Detail | Source |
|---|---|---|
| Origin | Initial draft from IBM Research Europe, Zurich (the Docling team), "building on prior work in the Docling open-source project" | `doclang-project/community` |
| Formal launch | **2026-06-09**: LF AI & Data launched the DocLang Specification Working Group. Founders: IBM, NVIDIA, Red Hat (premier members); contributors ABBYY, HumanSignal. Operates under the Joint Development Foundation's vendor-neutral model | Linux Foundation press release |
| Intent | "Developed as an open consortium effort **with the intent of ISO standardization**" | community repo |
| Spec status | **v0.11**. IBM says it is "still at version 0.x and treating minor versions as potentially breaking" | spec.md; IBM Research |
| Versioning rule | From 1.0, semantic-versioning-style compatibility (an `X.Y` instance conforms to `X.Z` for `Y<Z`). Before 1.0, no such guarantee | spec "Conformance / Compatibility" |
| Roadmap | "A public roadmap document will be published"; none yet, meeting notes only. **No 1.0 date** | community repo |
| Adopters | The community repo lists **"(none registered yet)"** | community repo |
| Producers | **Docling** (IBM, hosted by LF AI & Data) exports `.dclg` / `.dclg.xml` and `.dclx` archives, and reads them back; docling-core tracks the spec closely (v0.6 in June 2026, v0.8 in October, **v0.11 tracks support on 2026-12-07**). doclang.ai says **ABBYY FineReader Engine** also supports it natively (vendor claim) | Docling docs, docling-core changelog, doclang.ai |
| Reference tooling | XSD and Schematron schemas; a reference toolkit; a **browser viewer** (Apache-2.0, created 2026-06-22) | doclang-project repos |
| Scale of the neighbour project | Docling: 32 million downloads and 64,000 GitHub stars (IBM Research, Aug 2026) | IBM Research |

Reading: DocLang is young (six months old as a standards effort), moving fast, heavily backed, and unfinished. It is real and will probably become the default *machine-facing* representation in the Docling/IBM/NVIDIA ecosystem.

### 1.2 Technical shape

- **Encoding:** constrained XML (`.dclg`), designed so that each tag maps to one LLM token; vocabulary capped around 1,000 tokens; properties are pushed into leading child elements (an "element head") rather than attributes; "one document, one representation" (two correct readers should emit byte-identical output).
- **Content model:** semantic elements (text, headings with level, lists, code, `formula`, `picture`, `table`, fields, tracks), inline formatting (bold, italic, underline, strikethrough, super/subscript, handwriting, text direction), hyperlinks, cross-references by `thread_id`, split structures across columns/pages, page breaks with continuation, custom vocabularies via namespaces.
- **Geometry:** every element can carry `<location>` values (bounding box or quadrilateral on a coordinate grid, default resolution configurable), plus page size per page. Reading order is the document order.
- **Tables:** **OTSL** (optimized table structure language): structural tokens (`<ched/>` header cell, `<fcel/>` filled cell, `<nl/>` new row, merge extension tokens). Cell content is text or nested semantic elements. No typed values, no formulas.
- **Formulas:** `<formula>` holds **LaTeX** (typesetting of equations). It is not a spreadsheet formula.
- **Fields (forms):** `field_region`, `field_item`, `key`, `value` with `class="read_only"` or `"fillable"`, and `hint`. A representation of form structure and fill state; no behaviour.
- **Media:** audio, video and transcript **tracks** (speakers, timestamps) as first-class elements.
- **Metadata:** a document head with title, authors, date, languages, topic, summary, `generated_by` (e.g. which VLM produced it), page sizes, and **`document_hash`** (hash of the *source* document). A large **governance and compliance** vocabulary (licences, stewardship, PII handling, extraction scope, RAG permissions, training and fine-tuning constraints), mapped informatively to GDPR, the EU AI Act, ISO 27001/27701 and ISO 23894. It states it does not itself claim conformance to those frameworks.
- **Archive (`.dclx`):** a ZIP using **Open Packaging Conventions** (the Office Open XML container model): `[Content_Types].xml`, `_rels/.rels`, `document.xml`, optional `pages/N.png` page images, `assets/`, `audio/`, `video/`, and optionally the **original source file unmodified** (for example the PDF it came from), with a source descriptor. Docling's loader enforces size caps (512 MiB per member, 2 GiB total by default).
- **Viewer:** browser-based, client-side. Shows preview (flowing or paged), formatted markup, page images with bounding-box overlays and linked selection, validates against the vendored XSD per version using libxml2 compiled to WebAssembly, renders formulas with KaTeX. Optional **editing** (inspector, bounding-box handles, add/remove elements, drag to reorder, raw source view, save) and optional in-browser **"read from page" OCR with Granite-Docling (about a 1.2 GB first-use download)**. It can be embedded in an iframe and driven by `postMessage`, including while a model is still writing the document ("streaming").

### 1.3 What DocLang explicitly is not

Its own site: "Not a converter. Not an API. A standard." It is not an authoring format or an editor: its editing in the viewer exists to correct model output (bounding boxes, ordering, adding/removing elements), not to write documents. It has no pagination algorithm, so it does not promise identical rendering across implementations.

---

## 2. Side-by-side feature coverage

Legend: **yes** = specified and implemented; **partial** = exists in some form; **no** = not in the spec as of v0.11 (for DocLang) or not built (for FXD).

| Dimension | DocLang v0.11 | FXD (this repo) | Who is ahead |
|---|---|---|---|
| **Primary purpose** | Machine-readable output of parsed documents; model input/output; interchange | Editable, verifiable document container; authoring and exchange | Different goals |
| **Encoding** | XML, token-optimised; `.dclg`; `.dclx` OPC archive | ZIP of JSON (`manifest.json`, `model/document.json`, datasets, assets, index); `.fxd` | Neutral. XML+OPC vs JSON+ZIP |
| **Semantic structure** | Headings, paragraphs, lists, code, tables, formulas, figures, fields, tracks, hyperlinks, cross-refs | Headings, paragraphs, lists, code blocks, tables (datasets), figures, images, footnotes, back-of-book index, links and typed refs, inline math, vector drawings | Comparable; FXD has footnotes, index and vector; DocLang has fields, tracks and audio/video |
| **Geometry / layout hints** | Bounding boxes or quadrilaterals on every element; page sizes; page-break continuation | Placement fields; pdf facsimile frames with page boxes and rotation; **plus a deterministic pagination engine** that guarantees identical pages (Latin scripts) | FXD for reproducible layout; DocLang for universal per-element boxes |
| **Node identity** | **No** stable element IDs. `thread_id` exists only for cross-references and split structures | **Stable node IDs**, referenced by refs, patches, index and provenance | **FXD** |
| **Integrity / tamper evidence** | **No** content integrity. `document_hash` hashes the *source* document only; OPC allows signatures but the spec does not use them | **SHA-256 per part in the manifest**, verified on open, content-addressed assets | **FXD** |
| **Provenance** | `generated_by`, `language`/`topic` with classifier and score | `provenance` objects on nodes | Comparable; DocLang's is geared to ML pipelines |
| **Tables** | OTSL grid, merged cells; cell content is text or elements; **no types, no formulas** | Datasets with typed columns (text, number, currency, date, boolean, formula), typed cells, formula evaluation (FXD-Tables profile) | **FXD** for data tables; DocLang for compact merged-cell structure from scans |
| **Formulas** | LaTeX math only | Inline math **and** spreadsheet-style formulas in tables | Different things; FXD has both |
| **Forms** | Field regions with read-only vs fillable values and hints (structure only) | None | **DocLang** (today) |
| **Signing** | None (`signature` is only a picture label) | None yet (planned as a must-ship per user decision) | Neither |
| **Redaction** | Governance metadata signals (e.g. PII handling and "redacted" transformation levels), no mechanism | None yet | Neither (DocLang has vocabulary, not behaviour) |
| **Governance / policy metadata** | **Extensive** (licences, PII, extraction scope, RAG and training permissions) | Minimal (`meta`) | **DocLang** |
| **Editing model** | No edit operations or patch semantics in the spec. The viewer edits model output | Programmatic edit API (`editor/`), node-addressed patches, **full browser editor** | **FXD** |
| **PDF on-ramp** | Via **Docling** (Python, ML layout and table models): reading order, tables, figures. Server or local, heavy | In-browser pdf.js: page raster plus positioned text, geometry only; no semantics yet | **DocLang/Docling** for semantic quality; FXD for zero-install |
| **Page-image fidelity (facsimile)** | `.dclx` can carry page images and the original source | PDF facsimile: full-page raster per page with editable text on top | Comparable concept; FXD adds in-place editing |
| **OCR** | Docling pipelines; viewer's Granite-Docling in browser (1.2 GB) | Parked | DocLang |
| **Local-first / no server** | The *format* is neutral; the **viewer** is client-side. The conversion that creates DocLang from PDFs runs in Python | Entire reader/editor and md/html/docx/pdf converters run in the browser, from `file://` | **FXD** for authoring and conversion; DocLang for viewing |
| **Browser experience** | Viewer (preview, overlay, validate, light edit, embed API) | Full editor, formulas, drawings, export, layout | **FXD** (edit); DocLang's embed/streaming API is notable |
| **Machine efficiency** | Purpose-built: token-aligned tags, OTSL ("5 structural tokens where HTML needs 28", per doclang.ai) | JSON tree; not token-optimised | **DocLang** |
| **Conformance tooling** | XSD + Schematron, reference toolkit | JSON Schema, corpus of 10 files, validator, parity tests | Comparable |
| **Governance / standing** | Linux Foundation / JDF, multi-vendor, ISO intent | Single repository, Apache-2.0 / CC-BY | **DocLang** |
| **Spec stability** | 0.x, minor versions may break, no roadmap, no adopters yet | Own schema at v1 profile model; one maintainer, so stable but unproven | Neither is proven |
| **Ecosystem** | Docling (large), ABBYY, viewer | Pandoc writer/reader (Lua, Haskell), API, desktop app (parked) | **DocLang** |

**Summary:** DocLang is ahead on machine-facing richness, governance metadata, PDF semantics via Docling, forms *structure*, media and standing. FXD is ahead on identity, integrity, typed tables and formulas, editing, deterministic layout, and local-first authoring. Very little is truly duplicated.

---

## 3. Options evaluated

### Option A: Replace FXD with DocLang (adopt it as *the* format)

- **For:** one fewer standard; instant ecosystem (Docling, ABBYY, viewer); governance and ISO path; LLM-optimised.
- **Against:** loses stable IDs, integrity, typed tables and formulas, deterministic layout and the whole editor's data model (all would have to be re-added as DocLang extensions, which the spec does not yet have a place for beyond `custom` vocabularies). v0.x with breaking minor versions and no roadmap. DocLang is an *output* format; making it an authoring format would put FXD's editing semantics on a base that was not designed for them. FXD's users would get an XML format with fewer guarantees than they have today.
- **Verdict:** **No.**

### Option B: Ignore DocLang, keep FXD standalone

- **For:** no dependency on someone else's 0.x spec.
- **Against:** FXD's "AI-ready document" story is exactly the space DocLang now owns publicly. Pipelines built on Docling will emit DocLang, not FXD. FXD's PDF-semantics gap stays unfixable without ML.
- **Verdict:** **No.** It risks irrelevance in the very audience FXD's positioning targets (agents and AI pipelines).

### Option C: Interoperate (bridges only)

- **For:** cheap, low-risk, immediately useful; keeps both identities.
- **Against:** by itself it does not say what FXD *is* relative to DocLang.
- **Verdict:** necessary, but needs a positioning statement.

### Option D: Hybrid (recommended) = Interop + clear division of roles + selective upstream engagement

- FXD remains the **authoring/editing/verification container**; DocLang is the **machine interchange**; bridges both ways; FXD proposes (not depends on) upstream extensions for what DocLang lacks.
- **Verdict:** **Yes.**

---

## 4. What FXD keeps under the hybrid

These are the reasons FXD still exists. None has an equivalent in DocLang v0.11.

1. **Stable node IDs** and node-addressed patching: safe concurrent or agent edits, "change only this paragraph".
2. **Integrity**: SHA-256 manifest verified on open; content-addressed assets. (Signing, planned, builds on this.)
3. **Typed tables and a formula engine** (FXD-Tables): reports and statements whose numbers recompute and validate. DocLang tables are text grids.
4. **Deterministic layout** (pagination engine, layout cache, parity tests): "same pages everywhere".
5. **The editor and local-first conversion**: open, convert and edit md/html/docx/pdf in a browser tab with no server.
6. **Pandoc alignment** and the FXD writer/reader.
7. **Footnotes, back-of-book index, vector drawings** as first-class nodes.

What FXD no longer needs to build: an ML PDF parser, audio/video tracks, a governance vocabulary from scratch (it can map FXD `meta` to DocLang's governance head instead), and token-efficient serialisation.

---

## 5. How the two map (first-pass; verify during the spike)

Mapping is judged from the spec and FXD's schema; element names should be checked against the exact v0.11 vocabulary before coding.

| FXD | DocLang | Notes |
|---|---|---|
| `heading` (level) | heading with level | Direct |
| `paragraph` with inline runs (weight, style, colour, links) | text with `bold`, `italic`, `underline`, `strikethrough`, `superscript`, `subscript`, `href` | Colour and font size have no DocLang counterpart in the formatting list; carry as `custom` or drop on export |
| `list` (ordered/unordered, nested) | list with items and markers | Direct |
| `codeblock` | code | Direct |
| `table` + dataset (typed cells, formulas) | OTSL `table` | **Lossy on export:** types and formulas flatten to displayed text. Preserve typed values and formulas in a namespaced `custom` block so an FXD reader can restore them (see 6.3) |
| inline `math` | `formula` (LaTeX) | Direct if FXD math is LaTeX-compatible; verify |
| `figure`, `image` | `picture` with `src`, caption | Direct; assets go under `assets/` in `.dclx` |
| `vector` drawing | none | Export as SVG picture asset |
| `footnote`, `ref` | cross-reference by `thread_id`, hyperlinks | Footnotes have no named counterpart: model as referenced text with `thread` |
| back-of-book `index` | none | Export as a list or drop; keep in `custom` |
| `placement`, PDF facsimile frames | `<location>` boxes, `pages/N.png` | Good fit: page images and boxes translate naturally |
| `provenance` on nodes | `generated_by`, `custom` | Partial |
| manifest hashes, node IDs | `document_hash` (source only), `custom` | Carry node IDs as `custom` attributes if the spec allows; otherwise sidecar mapping part in the `.dclx` |
| *(none)* | `field_region` / `field_item` / fillable values | Importer should map to FXD form nodes once FXD has forms (user decision: forms are must-ship) |
| *(none)* | governance metadata | Import into FXD `meta` as a namespaced block; export from `meta` where set |
| *(none)* | audio/video tracks | Out of scope; preserve on import as an opaque asset part |

**Round-trip rule of thumb:** FXD to DocLang to FXD is lossy for typed data and node IDs unless carried in `custom`; DocLang to FXD to DocLang should preserve content and geometry. Define the contract with tests on the existing corpus.

---

## 6. Interop plan (scoped)

All estimates are for one engineer.

### 6.1 Phase A: FXD to DocLang export (about 1 week)

**Status: done (2026-12-12).** Implementation: `conversion/doclang/`, CLI `fxd-to-doclang`, reader **Export ▾ → Export DocLang**, vendored XSD at `conversion/doclang/schemas/0.11/doclang.xsd`. Extension namespace: `https://fxd.format/ns/doclang/1`.

- Serialize an FXD document to `.dclg` v0.11 (text, headings, lists, code, tables as OTSL, formulas, pictures, links, footnotes as references, page breaks and locations for facsimile pages).
- `.dclx` output (OPC): `document.xml`, `pages/N.png` for facsimile pages, `assets/`, **the original source PDF as the `source` part when available** (pass `--source` on the CLI; not auto-detected yet).
- Put typed cell values and formulas in a namespaced `custom` extension so they survive.
- Validate against the vendored DocLang XSD in tests (Node `xmllint`; the DocLang viewer approach with WASM libxml2 remains available for a future in-page validator).
- Surface as **Export > DocLang** in the reader.

### 6.2 Phase B: DocLang to FXD import (about 1-1.5 weeks)

**Status: done (2026-12-12).** Implementation: `conversion/doclang/doclang-to-fxd.mjs`, CLI `doclang-to-fxd`, reader Open accepts `.dclg`/`.dclx`, vendored XSDs for **0.10** and **0.11**. Round-trip tests cover Phase A fixtures.

- Open `.dclg` / `.xml` / `.dclx`: map semantics to FXD nodes; map `location` boxes and `pages/N.png` to facsimile pages with editable text, using the existing PDF-facsimile model; keep the original source as an asset when present in the archive.
- Preserve unknown elements and `custom` blocks in a namespaced extension so a re-export loses nothing (`node.doclang` / `meta.doclang`).
- Support the current spec version and the previous one (read-tolerate 0.10 + 0.11; write remains strict 0.11).
- Test with Phase A round-trips; optional follow-up: real Docling `--to doclang` / `--to dclx` fixtures.

### 6.3 Phase C: upstream engagement (ongoing, small)

Raise, as proposals or issues, the things FXD already has and DocLang lacks, *using DocLang's own extension points*:

1. **Optional stable element identifiers** (for patching and referencing).
2. **A content integrity profile**: per-part hashes in the OPC package and optional package signature (OPC already supports signing).
3. **Typed table cells and formula cells** as a registered extension namespace.
4. A note on **layout determinism** as an optional hint.

This earns a seat at the table cheaply and keeps FXD's differentiators from being re-invented incompatibly. Do **not** make FXD's roadmap depend on acceptance.

### 6.4 Effect on the existing roadmap (`docs/web-production-readiness.md`)

- **S3 (semantic PDF import from tagged structure):** keep the cheap, in-browser tagged-structure path for well-formed PDFs, but **do not build ML-grade PDF understanding**. For scans and hard layouts the answer becomes "run Docling and import its DocLang".
- **S7 (DocLang interop):** upgrade from "cheap credibility" to **Phase 1 priority**, since it is now the proposed strategic answer.
- **OCR (parked):** a better future route than bundling OCR is importing OCR'd DocLang from Docling. The DocLang viewer's own in-browser OCR needs a ~1.2 GB download, which confirms that bundling is heavy. Keep OCR parked.
- **Phase 0 items are unchanged** (edit safety, cross-browser, autosave, security, hosting, accessibility). Interop depends on none of them.

### 6.5 Positioning text (for README and landing)

> **FXD is the editable, verifiable document. DocLang is the machine-readable view of it.** Export any FXD to DocLang for your model pipeline. Import DocLang (from Docling or ABBYY) to edit, review, sign and keep the result.

---

## 7. Risks, tripwires, and what to watch

### 7.1 Risks of the hybrid

| Risk | Mitigation |
|---|---|
| DocLang is 0.x and minor versions may break; the importer/exporter chases a moving target | Pin to a version; support current and previous; keep a spec-version field in every bridge test; add a CI job that validates against the vendored XSD |
| Lossy round trips surprise users | Document exactly what is preserved; carry typed data in `custom`; add round-trip tests on the corpus |
| Maintenance cost of a second format | Keep bridges thin and one-directional where possible; share a small mapping table; no new core model |
| Confusing message ("which format do I use?") | Use the positioning in 6.5; the UI says "Export for AI (DocLang)" and "Save (FXD)" |
| DocLang absorbs FXD's role | See tripwires |

### 7.2 Tripwires that would flip the decision toward "replace / adopt DocLang as base"

Reconsider if **three or more** of these happen:

1. DocLang adds **stable element IDs and an edit/patch model**.
2. DocLang adds **content integrity and signatures** in its archive profile.
3. DocLang gains **typed cells or formulas** (even as a registered extension).
4. The working group publishes a **1.0 with a compatibility promise** and a roadmap.
5. The DocLang **viewer or another tool becomes a general editor** (not only a corrector of model output).
6. Registered **adopters outside the founders** appear and an ISO ballot starts.

If so, the sensible move is to make FXD an *application profile* of DocLang (FXD semantics inside a DocLang package) rather than a separate format.

### 7.3 Tripwires that would justify doubling down on FXD

- DocLang explicitly scopes itself to *output only* in its charter or spec.
- The working group declines identity/integrity extensions.
- Users ask for formulas, signing, forms and offline editing that DocLang tooling does not provide.

### 7.4 Things I could not verify

- Exact v0.11 element names for some FXD constructs (footnotes, index) and whether `custom` can carry attributes on core elements; check during Phase A.
- GitHub activity numbers for the doclang repos (the API was rate-limited; a page scrape showed zero stars, which I do not trust).
- ABBYY FineReader support is the project's own claim on doclang.ai; I did not find ABBYY's own documentation.
- I did not run Docling's DocLang export or the DocLang viewer; the description of both is from their documentation and source.

---

## 8. Implications for the user's other decisions

| Decision | Effect of this analysis |
|---|---|
| Host on GitHub Pages | The DocLang viewer is itself a static, client-side app, which confirms the model works. Static hosting is also the right place for the DocLang export/import bridges |
| Browsers: top 5 only | No change; the DocLang viewer relies on WebAssembly (libxml2) and large downloads for OCR, a caution against heavy in-browser model work |
| Must-ship signing, forms, redaction | **DocLang has no signing and no redaction mechanism** (only metadata signals and picture labels) and only the *structure* of forms. Doing these properly in FXD (on top of integrity hashes, with real flattening for redaction) is a **differentiator** rather than catch-up. Map FXD forms to DocLang `fillable` fields in the bridge once built |

---

## 9. Sources (retrieved 2026-12-12)

- DocLang specification v0.11. https://github.com/doclang-project/doclang/blob/main/spec.md (read in full; Annexes A-D include the reference, the archive format, recommendations and future extensions)
- DocLang site: https://doclang.ai/ (positioning, FAQ, governance statement; contains vendor claims about Docling and ABBYY support)
- Linux Foundation, "LF AI & Data Foundation Launches DocLang Specification Working Group" (2026-06-09). https://www.linuxfoundation.org/press/lf-ai-data-foundation-launches-doclang-specification-working-group-to-advance-an-open-standard-for-ai-native-documents
- DocLang community and governance repository (history, intent of ISO standardisation, roadmap status, adopters list). https://github.com/doclang-project/community
- DocLang viewer repository and API (features, editing, OCR, embedding). https://github.com/doclang-project/viewer , https://doclang.ai/viewer/
- IBM Research, "Introducing DocLang" (page dated 2026-08-12; also shows a stale metadata date). https://research.ibm.com/blog/doclang-ai-native-doc-standard
- Docling documentation: supported formats and Docling Document API (`export_to_doclang`, `save_as_doclang`, `save_as_doclang_archive`, `load_from_doclang_archive`). https://docling-project.github.io/docling/usage/supported_formats/ , https://docling-project.github.io/docling/reference/docling_document/
- docling-core changelog (DocLang support timeline; v2.110.0 on 2026-12-07 adopts DocLang 0.11 tracks). https://github.com/docling-project/docling-core/blob/main/CHANGELOG.md
- FXD side: `schema/fxd-core.schema.json`, `writer/fxd-writer.mjs`, `fxd-intro-for-agents.md`, `docs/web-production-readiness.md` in this repository.
