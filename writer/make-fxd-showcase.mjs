// make-fxd-showcase.mjs — demo document about FXD format & reader (all features).
import { writeFileSync, mkdirSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { FxdDocument, openFxd, text, link, ref, fnMarker, inlineImage, math } from "./fxd-writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// ---- illustrative SVG assets (self-contained, no external deps) ----------------

function makeFxdLogoSvg() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" role="img" aria-label="FXD">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0d7d72"/><stop offset="100%" stop-color="#1fb6a8"/></linearGradient></defs>
  <rect width="32" height="32" rx="7" fill="url(#g)"/>
  <text x="16" y="21" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" font-weight="700" fill="#fff" letter-spacing="-0.5">FXD</text>
</svg>`;
}

function makeHeroCoverSvg() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 400" role="img" aria-label="Structured document emerging from a fixed page">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#e8f6f4"/><stop offset="100%" stop-color="#f4f6f8"/></linearGradient>
    <linearGradient id="glow" x1="0.5" y1="0" x2="0.5" y2="1"><stop offset="0%" stop-color="#1fb6a8" stop-opacity="0.35"/><stop offset="100%" stop-color="#1fb6a8" stop-opacity="0"/></linearGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="18"/></filter>
  </defs>
  <rect width="720" height="400" fill="url(#sky)"/>
  <ellipse cx="360" cy="120" rx="200" ry="80" fill="url(#glow)" filter="url(#blur)"/>
  <rect x="80" y="60" width="200" height="280" rx="6" fill="#fff" stroke="#c8ced4" stroke-width="1.5"/>
  <rect x="96" y="88" width="168" height="10" rx="2" fill="#d5d9de"/>
  <rect x="96" y="108" width="140" height="6" rx="2" fill="#e8ebee"/>
  <rect x="96" y="122" width="155" height="6" rx="2" fill="#e8ebee"/>
  <rect x="96" y="136" width="130" height="6" rx="2" fill="#e8ebee"/>
  <text x="180" y="200" text-anchor="middle" font-family="Georgia,serif" font-size="28" fill="#8a939c" opacity="0.5">PDF</text>
  <path d="M290 200 L360 200" stroke="#0d7d72" stroke-width="3" marker-end="url(#none)"/>
  <polygon points="350,195 365,200 350,205" fill="#0d7d72"/>
  <rect x="400" y="48" width="260" height="304" rx="10" fill="#04342C"/>
  <rect x="416" y="72" width="228" height="12" rx="3" fill="#1fb6a8" opacity="0.9"/>
  <text x="428" y="82" font-family="ui-monospace,monospace" font-size="9" fill="#04342C">{ "type": "heading"</text>
  <rect x="416" y="96" width="200" height="8" rx="2" fill="#0d7d72" opacity="0.7"/>
  <rect x="428" y="118" width="180" height="8" rx="2" fill="#1fb6a8" opacity="0.5"/>
  <rect x="428" y="134" width="160" height="8" rx="2" fill="#1fb6a8" opacity="0.4"/>
  <rect x="416" y="158" width="228" height="12" rx="3" fill="#1fb6a8" opacity="0.9"/>
  <text x="428" y="168" font-family="ui-monospace,monospace" font-size="9" fill="#04342C">{ "type": "table"</text>
  <rect x="428" y="186" width="196" height="56" rx="4" fill="#0a2922" stroke="#1fb6a8" stroke-width="1"/>
  <line x1="428" y1="206" x2="624" y2="206" stroke="#1fb6a8" stroke-width="0.75" opacity="0.5"/>
  <line x1="480" y1="186" x2="480" y2="242" stroke="#1fb6a8" stroke-width="0.75" opacity="0.5"/>
  <text x="520" y="330" text-anchor="middle" font-family="system-ui,sans-serif" font-size="13" font-weight="600" fill="#5a6570">Semantic JSON — the source of truth</text>
</svg>`;
}

function makeReaderMockupSvg() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 380" role="img" aria-label="FXD reader interface mockup">
  <rect width="640" height="380" rx="12" fill="#1a1f24"/>
  <rect x="12" y="12" width="616" height="28" rx="6" fill="#2a3138"/>
  <circle cx="30" cy="26" r="5" fill="#ff5f57"/><circle cx="48" cy="26" r="5" fill="#febc2e"/><circle cx="66" cy="26" r="5" fill="#28c840"/>
  <rect x="200" y="20" width="240" height="12" rx="4" fill="#3d464f"/>
  <rect x="12" y="48" width="140" height="320" rx="6" fill="#232a30"/>
  <rect x="24" y="64" width="80" height="8" rx="2" fill="#1fb6a8"/>
  <rect x="24" y="82" width="110" height="6" rx="2" fill="#4a5560"/>
  <rect x="24" y="96" width="95" height="6" rx="2" fill="#4a5560"/>
  <rect x="24" y="110" width="105" height="6" rx="2" fill="#4a5560"/>
  <rect x="160" y="48" width="468" height="320" rx="6" fill="#f7f8f9"/>
  <rect x="176" y="64" width="200" height="10" rx="2" fill="#d5d9de"/>
  <rect x="176" y="88" width="436" height="248" rx="4" fill="#fff" stroke="#e8ebee"/>
  <rect x="192" y="104" width="120" height="8" rx="2" fill="#1fb6a8" opacity="0.6"/>
  <rect x="192" y="124" width="380" height="5" rx="1" fill="#e8ebee"/>
  <rect x="192" y="136" width="360" height="5" rx="1" fill="#e8ebee"/>
  <rect x="192" y="148" width="340" height="5" rx="1" fill="#e8ebee"/>
  <rect x="192" y="172" width="200" height="80" rx="4" fill="#d7f0ec" stroke="#1fb6a8" stroke-width="1"/>
  <rect x="192" y="268" width="380" height="5" rx="1" fill="#e8ebee"/>
  <rect x="192" y="280" width="350" height="5" rx="1" fill="#e8ebee"/>
  <rect x="400" y="56" width="48" height="18" rx="4" fill="#1fb6a8"/>
  <text x="424" y="69" text-anchor="middle" font-family="system-ui,sans-serif" font-size="9" font-weight="600" fill="#fff">Page</text>
  <text x="320" y="368" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" fill="#8a939c">FXD Reader — Page, Reflow, Tree &amp; JSON views</text>
</svg>`;
}

function makeZipAnatomySvg() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 320" role="img" aria-label="FXD zip container layout">
  <rect width="480" height="320" rx="10" fill="#fafbfc"/>
  <rect x="40" y="40" width="160" height="200" rx="8" fill="#e8f6f4" stroke="#1fb6a8" stroke-width="2"/>
  <text x="120" y="72" text-anchor="middle" font-family="system-ui,sans-serif" font-size="14" font-weight="700" fill="#04342C">document.fxd</text>
  <text x="120" y="92" text-anchor="middle" font-family="ui-monospace,monospace" font-size="10" fill="#5a6570">ZIP archive</text>
  <path d="M210 90 L250 90" stroke="#0d7d72" stroke-width="2"/><polygon points="245,85 255,90 245,95" fill="#0d7d72"/>
  <rect x="260" y="48" width="180" height="24" rx="4" fill="#fff" stroke="#c8ced4"/><text x="272" y="64" font-family="ui-monospace,monospace" font-size="10" fill="#04342C">manifest.json</text>
  <rect x="260" y="80" width="180" height="24" rx="4" fill="#fff" stroke="#c8ced4"/><text x="272" y="96" font-family="ui-monospace,monospace" font-size="10" fill="#04342C">model/document.json</text>
  <rect x="260" y="112" width="180" height="24" rx="4" fill="#d7f0ec" stroke="#1fb6a8"/><text x="272" y="128" font-family="ui-monospace,monospace" font-size="10" fill="#04342C">model/data/*.json</text>
  <rect x="260" y="144" width="180" height="24" rx="4" fill="#fff" stroke="#c8ced4"/><text x="272" y="160" font-family="ui-monospace,monospace" font-size="10" fill="#04342C">index/outline.json</text>
  <rect x="260" y="176" width="180" height="24" rx="4" fill="#fff" stroke="#c8ced4"/><text x="272" y="192" font-family="ui-monospace,monospace" font-size="10" fill="#04342C">index/entries.json</text>
  <rect x="260" y="208" width="180" height="24" rx="4" fill="#fff" stroke="#c8ced4"/><text x="272" y="224" font-family="ui-monospace,monospace" font-size="10" fill="#04342C">assets/&lt;hash&gt;.*</text>
  <text x="240" y="290" text-anchor="middle" font-family="system-ui,sans-serif" font-size="12" fill="#5a6570">Every part is hashed in the manifest for integrity verification</text>
</svg>`;
}

function makeFeatureChartSvg() {
  const items = [
    { label: "Structure", v: 95 },
    { label: "Tables", v: 90 },
    { label: "Edit", v: 88 },
    { label: "Integrity", v: 92 },
    { label: "Interop", v: 85 },
  ];
  const w = 480, h = 200, pad = { t: 20, r: 20, b: 36, l: 12 };
  const chartW = w - pad.l - pad.r;
  const chartH = h - pad.t - pad.b;
  const slot = chartW / items.length;
  const barW = slot * 0.55;
  const bars = items.map((d, i) => {
    const bh = Math.round((d.v / 100) * chartH);
    const x = pad.l + i * slot + (slot - barW) / 2;
    const y = pad.t + chartH - bh;
    return `<rect x="${x.toFixed(1)}" y="${y}" width="${barW.toFixed(1)}" height="${bh}" rx="5" fill="#1fb6a8"/>
<text x="${(x + barW / 2).toFixed(1)}" y="${h - 10}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" fill="#5a6570">${d.label}</text>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="FXD capability scores">
  <rect width="100%" height="100%" fill="#fafbfc"/>
  <line x1="${pad.l}" y1="${pad.t + chartH}" x2="${w - pad.r}" y2="${pad.t + chartH}" stroke="#c8ced4"/>
  ${bars}
</svg>`;
}

// ---- document builder helpers ------------------------------------------------

function tableNode(d, builder) { builder(); return d.doc.nodes.pop(); }

function tabPanel(d, group, label, buildContent, opts = {}) {
  const id = opts.id || `p_${d.doc.nodes.length}`;
  const nodes = [];
  buildContent(d, nodes);
  if (!nodes.length) nodes.push({ id: `${id}_c`, type: "paragraph", content: [text("")] });
  const first = nodes[0];
  first.ui = { group, role: "tabpanel", label, ...(opts.defaultSelected ? { defaultSelected: true } : {}) };
  for (const n of nodes) d.doc.nodes.push(n);
  return first.id;
}

function accordionItem(d, group, label, buildContent, opts = {}) {
  const id = opts.id || `p_${d.doc.nodes.length}`;
  const nodes = [];
  buildContent(d, nodes);
  if (!nodes.length) nodes.push({ id: `${id}_c`, type: "paragraph", content: [text("")] });
  const first = nodes[0];
  first.ui = { group, role: "accordion-item", label, ...(opts.defaultOpen ? { defaultOpen: true } : {}) };
  for (const n of nodes) d.doc.nodes.push(n);
  return first.id;
}

function rule(d, opts = {}) {
  return d.paragraph([text("---")], { id: opts.id, align: "center" });
}

// ---- build document ----------------------------------------------------------

const d = new FxdDocument({
  profile: "FXD-Tables",
  title: "FXD — Format & Reader Showcase",
  authors: ["FXD Foundation"],
  language: "en-AU",
  summary: "A visual tour of the Flexible eXchange Document format and browser reader: semantic structure, live tables, figures, tabs, accordions, integrity, and every view mode.",
  topics: ["FXD", "document format", "semantic documents", "reader", "Pandoc"],
  entities: ["Pandoc", "FXD Foundation", "JSON Schema"],
  "agent-hints": { chunking: "by-heading", sensitivity: "public" },
  page: {
    width: 612, height: 792, unit: "pt",
    margins: { top: 72, right: 72, bottom: 72, left: 72 },
  },
});

const logoSrc = d.asset(Buffer.from(makeFxdLogoSvg(), "utf8"), "svg");
d.doc.page.header = {
  left: [
    inlineImage(logoSrc, "FXD", { height: 20 }),
    text(" FXD Foundation", { weight: 600 }),
  ],
  right: [text("Showcase document")],
};
d.doc.page.footer = {
  center: [text("Page {page} of {pages}")],
};

const heroSrc = d.asset(Buffer.from(makeHeroCoverSvg(), "utf8"), "svg");
const readerSrc = d.asset(Buffer.from(makeReaderMockupSvg(), "utf8"), "svg");
const zipSrc = d.asset(Buffer.from(makeZipAnatomySvg(), "utf8"), "svg");
const chartSrc = d.asset(Buffer.from(makeFeatureChartSvg(), "utf8"), "svg");

// ---- Cover -------------------------------------------------------------------
d.heading(1, "FXD", { id: "h_title", index: ["FXD", "Flexible eXchange Document"] });
d.heading(2, "Format & Reader Showcase", { id: "h_sub", index: ["showcase", "reader"] });

const fnZip = d.footnote("A .fxd file is a ZIP archive. Unzip it and start with model/document.json.", { id: "fn_zip" });
const fnAgent = d.footnote([text("See also "), link("FXD for Agents", "https://github.com/fxd-format/fxd-foundation")], { id: "fn_agents" });

d.paragraph([
  text("Welcome to the ", { italic: true }),
  text("Flexible eXchange Document", { weight: 700 }),
  text(" — a format where "),
  text("meaning is stored, not painted", { italic: true }),
  fnMarker(fnZip),
  text(". This demo document is about the project itself: how FXD works, what the reader can do, and why structured documents beat fixed pages for editing and automation."),
  fnMarker(fnAgent),
], { id: "p_intro", index: ["introduction", "semantic"] });

d.figure("Cover",
  { id: "img_hero", type: "image", src: heroSrc, alt: "Illustration: structured JSON emerging from a fixed PDF page" },
  [text("From positioned glyphs to a typed node tree — FXD keeps the semantics.")],
  { id: "fig_hero" }
);

d.paragraph([
  text("Use the view toggle in the toolbar to switch between "),
  text("Page", { weight: 600 }),
  text(", "),
  text("Reflow", { weight: 600 }),
  text(", "),
  text("Tree", { weight: 600 }),
  text(", and "),
  text("JSON", { weight: 600 }),
  text(" — four lenses on the same file. Try "),
  link("Edit", "https://example.com/reader-edit"),
  text(" mode to change this text live, then save a new .fxd with a fresh integrity manifest."),
], { id: "p_views_tease" });

// ---- Section: Why FXD --------------------------------------------------------
d.heading(2, "Why FXD exists", { id: "h_why", index: ["why FXD", "PDF"] });

d.paragraph([
  text("PDF answers one question well: "),
  text("will it look identical everywhere?", { italic: true }),
  text(" FXD answers a different set: "),
  text("what is this document?", { italic: true }),
  text(" Can I query it, patch a single paragraph, recompute a table, or convert it without guessing? See "),
  ref("fig_reader", "Figure 2"),
  text(" for the reader experience."),
], { id: "p_why" });

d.list([
  [text("Headings, paragraphs, lists — "), text("typed nodes", { code: true }), text(" with stable IDs")],
  [text("Tables as "), text("datasets", { weight: 600 }), text(" with optional formula cells (FXD-Tables profile)")],
  [text("Cross-references and footnotes as "), text("links to node IDs", { code: true }), text(", not page numbers")],
  [text("SHA-256 "), text("integrity manifest", { weight: 600 }), text(" on every part of the container")],
], { id: "ul_why", ordered: false });

d.figure("Figure 2",
  { id: "img_reader", type: "image", src: readerSrc, alt: "Mockup of the FXD reader with sidebar and page view" },
  [text("The browser reader: outline, search, pagination, and live table evaluation.")],
  { id: "fig_reader" }
);

rule(d, { id: "rule_1" });

// ---- Section: Container (codeblock + image) ------------------------------------
d.heading(2, "Inside the .fxd container", { id: "h_container", index: ["container", "zip", "manifest"] });

d.paragraph([
  text("Open any .fxd as a ZIP. The layout is fixed and documented — tools can rely on paths. Content-addressed assets deduplicate by hash."),
], { id: "p_container" });

d.codeblock(`document.fxd  (zip)
├── manifest.json           # SHA-256 per part
├── model/document.json     # semantic tree — start here
├── model/data/<key>.json   # table datasets
├── index/outline.json      # derived from headings
├── index/entries.json      # back-of-book index
├── layout/pages.bin        # cached pagination (optional)
└── assets/<hash>.<ext>     # images & binaries`, { id: "cb_layout", lang: "text" });

d.figure("Figure 3",
  { id: "img_zip", type: "image", src: zipSrc, alt: "Diagram of FXD zip internal layout" },
  [text("Container anatomy. Tampering with any part breaks the integrity check on open.")],
  { id: "fig_zip" }
);

// ---- Section: Reader views (tabs) --------------------------------------------
d.heading(2, "Four views of one document", { id: "h_views", index: ["views", "page", "reflow"] });

d.paragraph([
  text("The reader never duplicates the model — it "),
  text("re-renders", { italic: true }),
  text(" the same nodes[] array. Tabs below summarise each view (click to explore in the toolbar)."),
], { id: "p_views" });

const tabsGroup = "views_demo";
tabPanel(d, tabsGroup, "Page", (_d, nodes) => {
  nodes.push({
    id: "p_tab_page",
    type: "paragraph",
    content: [
      text("Paginated sheets sized to the document's "),
      text("page", { code: true }),
      text(" spec. Running headers and footers appear on every sheet. Block heights are measured in the browser for faithful breaks — figures and tables won't split awkwardly."),
    ],
  });
}, { defaultSelected: true });

tabPanel(d, tabsGroup, "Reflow", (_d, nodes) => {
  nodes.push({
    id: "p_tab_reflow",
    type: "paragraph",
    content: [
      text("A responsive reading column. The document "),
      text("header band", { weight: 600 }),
      text(" shows here; footers stay in Page view because page numbers need pagination. Best for long-form reading on any screen width."),
    ],
  });
});

tabPanel(d, tabsGroup, "Tree", (_d, nodes) => {
  nodes.push({
    id: "p_tab_tree",
    type: "paragraph",
    content: [
      text("Pretty-prints the node tree: types, IDs, dataset keys, and resolved values. What PDF hides — structure — is visible and inspectable."),
    ],
  });
});

tabPanel(d, tabsGroup, "JSON", (_d, nodes) => {
  nodes.push({
    id: "p_tab_json",
    type: "paragraph",
    content: [
      text("Raw "),
      text("model/document.json", { code: true }),
      text(". Validate against structural rules, edit by hand, and Apply to update the live document. The format's premise: the file "),
      text("is", { italic: true }),
      text(" clean JSON."),
    ],
  });
});

// ---- Section: Live tables ----------------------------------------------------
d.heading(2, "Live data tables", { id: "h_tables", index: ["tables", "formulas"] });

const fnFormula = d.footnote([text("Formulas use the bundled engine: "), math("=q1+q2"), text(" per row, with aggregates in the footer.")], { id: "fn_formula" });

d.paragraph([
  text("Tables point at named datasets. Cells can hold literals or formulas — the reader "),
  text("recomputes on every render", { weight: 700 }),
  text(". Click headers to sort; drag to reorder columns."),
  fnMarker(fnFormula),
], { id: "p_tables" });

d.dataset("ds_compare",
  [
    { id: "feature", name: "Capability", type: "text" },
    { id: "pdf", name: "PDF", type: "number" },
    { id: "fxd", name: "FXD", type: "number" },
    { id: "delta", name: "FXD − PDF", type: "formula" },
  ],
  [
    { feature: { value: "Queryable structure" }, pdf: { value: 2 }, fxd: { value: 10 }, delta: { formula: "=fxd-pdf" } },
    { feature: { value: "Live table formulas" }, pdf: { value: 1 }, fxd: { value: 10 }, delta: { formula: "=fxd-pdf" } },
    { feature: { value: "Stable node IDs" }, pdf: { value: 0 }, fxd: { value: 10 }, delta: { formula: "=fxd-pdf" } },
    { feature: { value: "Integrity manifest" }, pdf: { value: 3 }, fxd: { value: 10 }, delta: { formula: "=fxd-pdf" } },
    { feature: { value: "Visual fidelity" }, pdf: { value: 10 }, fxd: { value: 8 }, delta: { formula: "=fxd-pdf" } },
  ]
);
d.table("ds_compare", {
  id: "tbl_compare",
  sortable: true,
  reorderableColumns: true,
  defaultSort: { column: "delta", dir: "desc" },
  caption: [text("Subjective scores (1–10). Formula column updates live — sort by Δ to rank FXD advantages.")],
});

d.figure("Figure 4",
  { id: "img_chart", type: "image", src: chartSrc, alt: "Bar chart of FXD capability areas" },
  [text("Capability snapshot. Tables and vectors can coexist with raster and SVG imagery.")],
  { id: "fig_chart" }
);

// ---- Section: Rich content (accordion + vector) ------------------------------
d.heading(2, "Rich content blocks", { id: "h_rich", index: ["figures", "vectors", "images"] });

d.paragraph([
  text("FXD-Core supports figures, inline and block images, SVG vectors, code blocks, and optional UI hints for tabs and accordions — all in one ordered "),
  text("nodes[]", { code: true }),
  text(" stream."),
], { id: "p_rich" });

const accGroup = "features_acc";
accordionItem(d, accGroup, "Figures & images", (_d, nodes) => {
  nodes.push({
    id: "p_acc_fig",
    type: "paragraph",
    content: [text("A "), text("figure", { code: true }), text(" wraps content (image, table, or vector) with a numbered label and caption. Assets are stored under "), text("assets/<hash>.ext", { code: true }), text(" and verified against the manifest.")],
  });
}, { defaultOpen: true });

accordionItem(d, accGroup, "Vectors & code", (_d, nodes) => {
  nodes.push({
    id: "p_acc_vec",
    type: "paragraph",
    content: [text("Vector diagrams are shape lists rendered as inline SVG — ideal for pipelines. Code blocks preserve monospace snippets; see the authoring example below.")],
  });
});

accordionItem(d, accGroup, "UI hints", (_d, nodes) => {
  nodes.push({
    id: "p_acc_ui",
    type: "paragraph",
    content: [text("Optional "), text("ui", { code: true }), text(" metadata groups nodes into tabs or accordions in supporting readers. Reading order stays the flat "), text("nodes[]", { code: true }), text(" array — hints are presentation, not a second tree.")],
  });
});

d.codeblock(`import { FxdDocument, text, ref } from "./fxd-writer.mjs";
const d = new FxdDocument({ title: "My report" });
d.heading(1, "Hello FXD");
const buf = await d.pack({ pretty: true });`, { id: "cb_snippet", lang: "javascript" });

const pipelineVec = [
  { type: "rect", x: 8, y: 28, width: 88, height: 44, rx: 8, fill: "#e8f6f4", stroke: "#1fb6a8", strokeWidth: 2 },
  { type: "text", x: 18, y: 55, text: "DOCX / MD", fill: "#04342C", fontSize: 12 },
  { type: "line", x1: 96, y1: 50, x2: 138, y2: 50, stroke: "#0d7d72", strokeWidth: 2 },
  { type: "rect", x: 138, y: 28, width: 88, height: 44, rx: 8, fill: "#d7f0ec", stroke: "#1fb6a8", strokeWidth: 2 },
  { type: "text", x: 158, y: 55, text: "Pandoc", fill: "#04342C", fontSize: 12 },
  { type: "line", x1: 226, y1: 50, x2: 268, y2: 50, stroke: "#0d7d72", strokeWidth: 2 },
  { type: "rect", x: 268, y: 28, width: 88, height: 44, rx: 8, fill: "#1fb6a8", stroke: "#0d7d72", strokeWidth: 2 },
  { type: "text", x: 292, y: 55, text: ".fxd", fill: "#fff", fontSize: 13 },
  { type: "line", x1: 356, y1: 50, x2: 398, y2: 50, stroke: "#0d7d72", strokeWidth: 2 },
  { type: "rect", x: 398, y: 28, width: 88, height: 44, rx: 8, fill: "#e8f6f4", stroke: "#1fb6a8", strokeWidth: 2 },
  { type: "text", x: 418, y: 55, text: "Reader", fill: "#04342C", fontSize: 12 },
];
const pipelineNode = tableNode(d, () => d.vector(pipelineVec, {
  id: "vec_pipeline",
  viewBox: "0 0 500 100",
  alt: "Conversion pipeline: office formats through Pandoc to FXD and the reader",
}));
d.figure("Figure 5", pipelineNode, [text("Authoring path: Pandoc-aligned input readers produce .fxd; the browser reader opens it natively.")], { id: "fig_pipeline" });

// ---- Section: Editing & security ---------------------------------------------
d.heading(2, "Editing, export & integrity", { id: "h_edit", index: ["editing", "integrity", "export"] });

d.paragraph([
  text("Edit mode keeps inline runs — "), text("refs", { code: true }), text(", "), text("links", { code: true }), text(", footnote markers, bold/italic — through round-trip. Saving re-packs the ZIP, re-derives the index, resolves formulas, and re-hashes every part."),
], { id: "p_edit" });

d.list([
  [text("Export HTML — self-contained, semantic, with working anchors")],
  [text("Export PDF — print dialog with @page size from the document spec")],
  [text("Integrity pill — tampered files blocked unless you explicitly override")],
], { id: "ol_export", ordered: true });

d.paragraph([
  text("Cross-references like "),
  ref("fig_hero", "Figure Cover"),
  text(" and "),
  ref("tbl_compare", "the comparison table"),
  text(" scroll to their targets and flash on click. Search highlights matches across views."),
], { id: "p_refs" });

// ---- Section: Get started ----------------------------------------------------
d.heading(2, "Get started", { id: "h_start", index: ["get started", "install"] });

d.paragraph([
  text("Clone the foundation repo, run tests, and open the reader locally or via the API server:"),
], { id: "p_start" });

d.codeblock(`git clone https://github.com/fxd-format/fxd-foundation
cd fxd-foundation && npm install && npm test
npm run api    # http://localhost:3920
node writer/make-fxd-showcase.mjs   # rebuild this file`, { id: "cb_start", lang: "shell" });

d.paragraph([
  text("Convert Markdown or Word with Pandoc: "),
  text('pandoc doc.md -t pandoc/fxd-writer.lua -o doc.fxd', { code: true }),
  text(". Read "),
  link("README.md", "https://github.com/fxd-format/fxd-foundation"),
  text(" for the full toolchain map."),
], { id: "p_convert" });

d.paragraph([
  text("You are reading a living demo — "),
  text("toggle views, sort the table, follow footnotes", { weight: 600 }),
  text(", and explore the Tree to see every node ID. Welcome to FXD."),
], { id: "p_close", index: ["welcome"] });

// ---- pack --------------------------------------------------------------------
const outDir = join(here, "../reader");
mkdirSync(outDir, { recursive: true });

const buf = await d.pack({ pretty: true });
writeFileSync(join(here, "fxd-showcase.fxd"), buf);
writeFileSync(join(outDir, "fxd-showcase.fxd"), buf);

const o = await openFxd(buf);
console.log("fxd-showcase.fxd:", buf.length, "bytes");
console.log("nodes:", o.document.nodes.length);
console.log("node types:", [...new Set(o.document.nodes.map(n => n.type))].join(", "));
console.log("assets:", Object.keys(o.manifest.parts).filter(p => p.startsWith("assets/")).length);
console.log("integrity:", o.integrity.every(p => p.ok) ? "ALL OK" : "FAIL");
