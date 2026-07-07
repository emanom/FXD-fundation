# FXD Strategic Redirection Report
*Audience: AI agent. This document outlines what FXD is, what is wrong with its current trajectory, how to fix it by aligning with Pandoc, and how to monetise the result. Read sections in order; each builds on the last.*

---

## 1. Executive Summary

FXD (Flexible eXchange Document) is a ZIP-of-JSON document format whose source of truth is a typed semantic node tree. Its core value propositions are: machine-readable structure without OCR, stable node IDs for surgical patching, typed table datasets, content-addressed assets, and SHA-256 integrity. These are sound design decisions solving a real problem.

**The problem is not what FXD is trying to do. The problem is that it is attempting to build an entire document ecosystem from scratch when a mature foundation already exists.**

Pandoc is a universal document converter with 45+ input/output formats, an internal AST that independently arrived at almost the same node model as FXD, and a large active community. The two projects are more complementary than competitive.

**Core recommendation:** Reposition FXD as a Pandoc output format that adds what Pandoc currently lacks — typed table data, stable enforced node IDs, content-addressed assets, and SHA-256 integrity — rather than competing with the entire document ecosystem.

---

## 2. Current State of FXD

### 2.1 Genuine Strengths (preserve these)

| Strength | Why it matters |
|---|---|
| Semantic node tree | Structure is stated, not reconstructed from glyph positions |
| Stable node IDs | Surgical patches without document regeneration; clean diffs |
| Tables as typed datasets | Column types, aggregates; no OCR reconstruction needed |
| Content-addressed assets | SHA-256 hash embedding; deduplication; integrity |
| Inert by default | No executable code in FXD-Core; safe to parse untrusted files |
| No external fetches | Documents cannot phone home; privacy-safe |
| ZIP-of-JSON container | Pragmatic; same as .docx/.xlsx/.odt; tooling exists |

### 2.2 Critical Gaps (fix these before Pandoc integration)

**Gap 1 — Flat node array instead of sectioned tree**
`nodes` is a flat ordered list. Structural queries like "give me all content within Section 3" require inferring nesting from heading levels — exactly the reconstruction heuristic FXD claims to eliminate. The node model needs optional parent-child nesting at the section level, with the flat array preserved as a serialisation fallback for reading order.

**Gap 2 — Missing `codeblock` node type**
`code` exists as an inline run property but there is no block-level code node with a `lang` attribute. Technical documentation and AI-generated content need this as a first-class element. Conspicuous absence; will be immediately noticed.

**Gap 3 — Formula evaluation as a core conformance requirement**
Requiring every conforming reader to implement a topological-sort formula dependency engine (cycle detection, error propagation) is high implementation cost. Move formula evaluation to an optional `FXD-Tables` extension profile. Core readers only need to handle `{ "value": ... }` cells.

**Gap 4 — Deterministic layout claim is unproven**
The spec claims byte-identical rendering on any machine via a built-in width table. This claim fails for CJK text, bidirectional text, ligatures, combining Unicode characters, and complex scripts (Devanagari, Arabic). Scope the claim honestly to supported character sets until proven otherwise.

**Gap 5 — FXD-Dynamic profile is unresolved**
A single sentence mentions an optional WASM-bearing profile in the security-properties section. This creates uncertainty about the security boundary without resolving it. Remove all references to FXD-Dynamic from the Core spec until it is fully specified.

**Gap 6 — No ecosystem**
The spec references a reference reader and writer library but neither is published. A document format without tooling is a design document. Phase 1 work (see Section 6) addresses this.

---

## 3. Pandoc — The Existing Foundation

### 3.1 What Pandoc is

Pandoc is an open-source universal document converter written in Haskell. It converts between 45+ formats: Markdown, HTML, LaTeX, DOCX, EPUB, ODT, RST, AsciiDoc, Org, MediaWiki, and others. At its core it defines a typed AST that represents document semantics. Every format is either read into this AST or written from it. The AST is the canonical representation.

Pandoc ships with most Linux distributions, is on Homebrew, and is actively maintained. It is widely used in academic publishing, technical documentation, and static site generation.

### 3.2 Pandoc AST vs FXD Node Model

The mapping is almost one-to-one. Both projects independently modelled the same semantic reality.

| FXD concept | Pandoc equivalent | Notes |
|---|---|---|
| `heading` (level 1-6) | `Header Int Attr [Inline]` | Identical semantics; Pandoc adds Attr for id/class/kvpairs |
| `paragraph` | `Para [Inline]` | Equivalent |
| `list` (ordered/unordered) | `OrderedList` / `BulletList` | Equivalent; Pandoc supports list attributes |
| `table` (typed dataset) | `Table Attr Caption ColSpec TableHead [TableBody] TableFoot` | Pandoc 2.11+ has rich table model; typed column data is FXD's addition |
| `figure` | `Figure Attr Caption [Block]` | Added Pandoc 3.x; equivalent |
| `image` | `Image Attr [Inline] Target` | Equivalent; Pandoc uses path not hash |
| inline code run | `Code Attr Text` | Equivalent |
| inline math run | `Math MathType Text (TeX)` | Identical |
| link run | `Link Attr [Inline] Target` | Equivalent |
| footnote marker + node | `Note [Block]` | Pandoc inlines footnotes; FXD separates them |
| stable node id | `Attr` (`.id` field) | Present in Pandoc but not always populated by readers |
| `codeblock` (missing in FXD) | `CodeBlock Attr Text` | Pandoc has this; FXD needs to add it |

### 3.3 What Pandoc Does Not Solve (FXD's genuine additions)

- **Typed table data** — Pandoc tables are layout-oriented, not data-oriented. No column types, no formulas, no aggregates.
- **Content-addressed assets** — Pandoc references images by path. FXD embeds by SHA-256 hash.
- **SHA-256 manifest integrity** — Pandoc has no integrity model.
- **Deterministic fixed-layout rendering** — Pandoc produces output in target formats but does not guarantee byte-identical pagination independent of platform fonts.
- **Enforced stable node IDs** — Pandoc's Attr includes an identifier field but readers don't consistently populate it; no uniqueness enforcement.
- **AI-native framing** — Pandoc was not designed with machine-reading as a primary use case.

---

## 4. Strategic Options for Pandoc Alignment

### Option A — FXD as a Pandoc Custom Writer (Shallow, Fast)
Write a Pandoc custom writer in Lua that accepts Pandoc's AST and emits a .fxd ZIP. Anyone who can get a document into Pandoc (which covers 40+ input formats) can produce FXD with one command.

- Effort: 2-4 weeks
- FXD spec unchanged
- Immediate access to Pandoc's entire reader ecosystem on day one
- Limitation: typed table data and integrity features still need handling since Pandoc's AST has no column types

### Option B — FXD as a Bidirectional Pandoc Format (Deep, Permanent)
Implement both a Pandoc reader and writer for FXD in Haskell and contribute to Pandoc core. Makes FXD a first-class Pandoc format: `pandoc -f fxd -t html`, `pandoc -f markdown -t fxd`, etc.

- Effort: 3-6 months including maintainer review
- Requires Haskell competency
- Maximum reach; part of Pandoc ecosystem permanently
- Risk: Pandoc maintainers may reject if spec issues are unresolved

### Option C — Adopt Pandoc's AST as FXD's Internal Model (Full Convergence)
Revise FXD's node model to be an explicit extension of Pandoc's AST, adding only typed table datasets, content-addressed assets, enforced stable IDs, and integrity. FXD becomes: Pandoc AST + packaging layer + extensions.

- Effort: 1-2 months of spec revision
- Future-proof; any Pandoc AST improvement benefits FXD
- Risk: FXD loses some autonomy; major Pandoc AST changes require FXD updates

### Recommended path
**Start with Option A immediately** to establish tooling and prove the format. **Run Option B in parallel** as a medium-term goal, cleaning up the spec gaps first. **Option C is the long-term north star** but requires community buy-in and should not be forced.

---

## 5. Recommended Architecture

### Layer 1 — Semantics (Pandoc-aligned AST)
The document body is a tree of typed nodes compatible with Pandoc's Block and Inline type hierarchy. This covers headings, paragraphs, lists, images, figures, inline formatting, links, footnotes, math, and code blocks. No FXD-specific invention needed here — inherit Pandoc's model and its correctness.

Addition at this layer: every Block node carries a **mandatory stable `id` attribute**. Writers must assign IDs; readers must preserve them. This is the foundation of patch-and-diff capability.

### Layer 2 — Extensions (FXD-specific value)
- Typed table datasets in `model/data/<key>.json` with column types (`text`, `number`, `currency`, `date`) and aggregate metadata. Formula support is an extension profile, not a core conformance requirement.
- Content-addressed asset embedding: images at `assets/<sha256>.<ext>` rather than referenced by path.
- Enforced stable IDs: validated for uniqueness and format at write time; mutations preserve IDs unless explicitly reassigned.
- AI-native metadata in `meta`: structured summary, topics, entity tags for downstream agents.

### Layer 3 — Packaging and Integrity (ZIP + Manifest)
Unchanged from the current FXD design. Every part SHA-256-hashed; manifest updated on any write. Already well-specified.

### Required spec changes

| Change | Rationale |
|---|---|
| Add `codeblock` node type with `lang` attribute | Required for technical content; conspicuous absence |
| Support optional section nesting | Headings should optionally wrap child content; flat array preserved for compat |
| Move formula evaluation to extension profile | Reduces conformance cost; value cells remain in core |
| Remove FXD-Dynamic mention from Core spec | Resolves security boundary ambiguity |
| Scope deterministic layout to supported scripts | Replace unsupported claim with honest coverage statement |
| Add AI metadata fields to `meta` block | `topics[]`, `entities[]`, `agent-hints{}` alongside existing `summary` and `language` |
| Map IDs to Pandoc Attr format | Enables 1:1 mapping for Pandoc integration |

---

## 6. Implementation Roadmap

### Phase 1 — Foundation (0–8 weeks)
Goal: working tooling so FXD can be produced from any document today; spec gaps fixed.

1. Publish FXD Core spec under CC-BY 4.0 in a public git repository.
2. Apply spec corrections: add `codeblock`, define optional section nesting, remove FXD-Dynamic reference, scope layout claim.
3. Write a Pandoc Lua custom writer that converts Pandoc's AST to .fxd ZIP output covering all core node types.
4. Write a reference FXD reader in JavaScript (Node.js): unzip, validate manifest, expose node tree. Publish on npm under Apache 2.0.
5. Publish a minimal test corpus: ten .fxd files covering each node type, one with a typed table, one with cross-references, one multilingual. This becomes the conformance test suite.

### Phase 2 — Pandoc Integration (2–4 months)
Goal: FXD as a bidirectional Pandoc format.

1. Implement a Haskell Pandoc reader for FXD producing Pandoc's native AST. Map stable FXD node IDs to Pandoc Attr identifiers.
2. Implement a Haskell Pandoc writer for FXD producing a valid .fxd ZIP with enforced stable IDs and separate typed table datasets.
3. Open a pull request against `pandoc` on GitHub. Maintain as a standalone Hackage package in the interim.
4. Build `pandoc-fxd` CLI: a thin wrapper adding FXD-specific options (asset hashing mode, ID assignment strategy, table type inference).

### Phase 3 — Ecosystem and AI Pipeline (4–9 months)
Goal: FXD as the preferred document format for AI pipelines.

1. Build an FXD conversion API: hosted REST endpoint accepting PDF, DOCX, HTML, or Markdown; returns .fxd. PDF ingestion uses Pandoc + pdftotext or a PDF parser; DOCX and HTML use Pandoc natively. First commercial product.
2. Publish a Python library for agent use: `fxd.load(path)` returns a document object with `.nodes`, `.query(type)`, `.patch(id, new_node)`, `.save(path)`.
3. Release LangChain and LlamaIndex document loaders for FXD. Makes FXD first-class for RAG pipelines.
4. Ship a VS Code extension: syntax highlighting for `document.json`, rendered preview, inline validation.

### Phase 4 — Version-Controlled Document Storage (9–18 months)
Goal: launch the core commercial product.

1. Build `fxd-store`: a git-backed document storage service where each commit is a set of node-level patches. Stable IDs and per-part hashing make commits small and semantically meaningful (e.g. "paragraph `p_42` updated" not "bytes 2048–2310 changed").
2. Enterprise compliance features: immutable audit log, author attribution at node level, rollback to any version, PDF export of any version.

---

## 7. Licensing Strategy

Document format adoption depends almost entirely on how easy the format is to implement. Restrictive licensing kills formats.

| Asset | Licence |
|---|---|
| FXD specification | CC-BY 4.0 — free to implement, adapt, redistribute with attribution |
| Reference reader / writer (JS, Python) | Apache 2.0 — permissive, commercially embeddable |
| Pandoc reader / writer (Haskell) | GPL-2.0+ with Classpath Exception — matches Pandoc's licence; required for core contribution |
| Layout engine | Apache 2.0 for library; commercial OEM licence with SLA available |
| Conversion API / fxd-store | Commercial — proprietary hosted service |

If any aspect of the layout engine (particularly the width-table approach to deterministic pagination) is patentable, publish a defensive patent pledge before the spec is widely adopted. Do not patent the format itself — prior art (Pandoc AST, OOXML, ODF) makes structural claims unpatentable and format patents produce litigation, not adoption.

---

## 8. Revenue Model

Since the spec and reference implementations are open and free, revenue comes from services and tooling built on top.

### Near-term: Conversion API
Hosted REST API converting documents to/from FXD. Pricing: per-document or per-GB. Enterprise: flat monthly fee with SLA. PDF-to-FXD is the high-value conversion — PDFs are the most common enterprise document format and the most painful to process.

### Medium-term: fxd-store
Managed document store with node-level version control. Target: organisations needing auditable document history — legal, compliance, financial services, regulated industries. Pricing: per-seat or per-GB with a free tier.

### Long-term: Enterprise and OEM
- Layout engine OEM licence for vendors embedding FXD rendering in closed-source products.
- Conformance certification program (fee-based; validates against test corpus).
- SLA-backed enterprise support contracts.

### What not to do
- Do not charge for the specification.
- Do not build a visual editor in the near term — enormous investment, competition with Google Docs and Notion.
- Do not restrict the Pandoc integration commercially — it must be fully open to get merged into Pandoc core.

---

## 9. Risk Register

| Risk | Severity | Mitigation |
|---|---|---|
| Deterministic layout claim cannot be fulfilled across all scripts | High | Scope to supported character sets in v1; publish a tested character set table |
| Pandoc maintainers decline FXD contribution | Medium | Maintain as standalone Hackage package and Lua writer; community benefit remains |
| Typed table model conflicts with Pandoc's Table AST | Medium | Carry column type metadata in Pandoc key-value attributes; define canonical mapping in FXD-Pandoc bridge spec |
| Formula evaluation creates ecosystem fragmentation | Medium | Move to extension profile; readers without FXD-Tables expose raw value cells |
| Cold start: no documents, no tools, no adoption | High | Phase 1 Lua writer converts any Pandoc-supported format to FXD immediately |
| Existing competitors (Docling, MarkItDown) win PDF extraction market | Medium | FXD is an authoring and storage format, not primarily an extraction format; the API is an entry point, not the core value |
| Maintainability burden of layout engine | Low–Medium | Version-pinned engine (already in spec); open-source under Apache 2.0 to allow community contributions |

---

## 10. Summary of Key Actions

Ordered by priority:

1. Fix the spec gaps: add `codeblock`, optional section nesting, move formulas to extension profile, scope layout claim, remove FXD-Dynamic reference from Core.
2. Publish the spec under CC-BY 4.0 and reference implementations under Apache 2.0 in a public repository.
3. Ship a Pandoc Lua writer in the next four weeks — this is the highest-leverage single action.
4. Build the conversion API as the first commercial product.
5. Pursue Pandoc core integration (Haskell reader + writer) as a six-month goal, after spec is clean.

---

## 11. Ecosystem alignment: Open Knowledge Format (OKF)

In June 2026 Google published the **Open Knowledge Format (OKF v0.1)** — a vendor-neutral
open spec for representing the metadata, context, and curated knowledge that AI agents need.
An OKF *bundle* is a directory of markdown files, one file per "concept" (a table, dataset,
metric, runbook, API…), each with YAML frontmatter (`type`, `title`, `description`,
`resource`, `tags`, `timestamp`) and a markdown body. Concepts cross-link with plain
markdown links, forming a knowledge graph. Reference tooling: an enrichment agent that walks
a BigQuery dataset and drafts a concept per table, plus a single-file static HTML visualizer.

### 11.1 Relationship to FXD: different layer, not a competitor

OKF and FXD operate at different levels and are **complementary, not competing**:

| | FXD | OKF |
|---|---|---|
| Unit | One rich document | A library of knowledge concepts |
| Source of truth | Typed JSON node tree (`document.json`) | Markdown + YAML frontmatter |
| Job | Represent / edit / render a single document faithfully | Organise / index a corpus for agent retrieval |
| Graph | Intra-document (`ref` runs target node ids) | Inter-document (markdown links between concepts) |

FXD is a high-fidelity **document atom**; OKF is the **index shelf** those atoms sit on. The
natural integration is to expose an `.fxd` as a first-class OKF concept (`type: FXD Document`)
whose `resource` field points back at the `.fxd`. OKF handles "agent discovers and navigates
the corpus"; FXD handles "agent opens the actual structured document without OCR."

### 11.2 Strategic signal and tension

OKF validates two FXD bets: (1) the open, agent-native, "lives in version control" framing,
and (2) the single self-contained HTML viewer with no backend and no data leaving the page —
which is exactly FXD's reader delivery model.

The tension to internalise: OKF deliberately bets *against* structure — *"Just markdown. Just
files. Just YAML frontmatter. No new runtime, no required SDK… minimally opinionated."* A
Google-backed spec popularising "markdown is enough for agents" is a narrative headwind for
FXD's "typed JSON is worth the tooling cost" thesis. **FXD's defensible boundary** is precisely
where OKF's minimalism runs out: typed tables, formula evaluation, fixed-layout fidelity,
SHA-256 integrity, and node-level patch/diff. Make this boundary explicit in positioning —
FXD is the payload behind an OKF index entry, not a replacement for markdown concept docs.

### 11.3 Metadata → OKF frontmatter mapping

The exporter (`cli/fxd-to-okf.mjs`, `npm run okf`) renders an FXD document as one OKF concept.
The mapping onto OKF's reserved frontmatter fields:

| OKF field | FXD source | Fallback |
|---|---|---|
| `type` | (constant / `--type`) | `"FXD Document"` |
| `title` | `meta.title` | first `heading` text → `"Untitled"` |
| `description` | `meta.summary` | first paragraph text → `""` |
| `resource` | `--resource` (URI/path to the `.fxd`) | input path |
| `tags` | `meta.topics` ++ `meta.entities` (de-duplicated) | `[]` |
| `timestamp` | `meta.modified` | `meta.created` → now |

The markdown body is generated for agent navigation: authors/language, the document **outline**
(from `index/outline.json` or derived from headings, nested by level), and a **table inventory**
(each dataset's row count and typed columns). The `.fxd` stays the editable, live-table,
integrity-checked source; the OKF stub is a lightweight, linkable pointer to it.

### 11.4 Recommended actions (low cost, high signal)

- **Do**: ship the metadata exporter (done — `cli/fxd-to-okf.mjs`); track OKF spec/repo
  evolution as a potential distribution channel; consider an "FXD-aware OKF consumer" for the
  Phase 3 RAG loaders (LangChain / LlamaIndex), with FXD as the high-fidelity payload behind
  OKF's lightweight index.
- **Don't**: pivot FXD toward a markdown/frontmatter format — that discards its entire
  differentiation. OKF lives a layer *above* FXD, not in place of it.

---

*The project has a good foundation. The redirection is about focus and leverage, not rebuilding. Use what Pandoc has already proven, add what it lacks, and build the commercial layer on top of the format's strongest properties.*
