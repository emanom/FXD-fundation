// FXD → DocLang v0.11 exporter (Phase A).
//
 // Emits:
//   .dclg  — bare DocLang XML (`document` root `<doclang>`)
 //   .dclx  — OPC ZIP: [Content_Types].xml, _rels/.rels, document.xml,
 //            optional pages/N.(png|jpg|…), assets/*, optional source part
 //
 // Typed dataset cells and formulas are flattened to display text in OTSL
 // `<table>` cells, and preserved losslessly under a namespaced `<custom>`
 // block (see FXD_NS) for Phase B re-import.

import JSZip from "jszip";
import { Workbook, makeAddr } from "../../engine/fxd-formula-engine.mjs";

export const DOCLANG_VERSION = "0.11";
export const DOCLANG_NS = "https://www.doclang.ai/ns/v0";
/** Namespaced FXD extension carrying node ids, typed cells, formulas, index. */
export const FXD_NS = "https://fxd.format/ns/doclang/1";
/** Relative path of the vendored XSD (from repo root). */
export const SCHEMA_RELPATH = "conversion/doclang/schemas/0.11/doclang.xsd";

const DOCUMENT_CONTENT_TYPE = "application/vnd.doclang.document+xml";
const DOCUMENT_RELATIONSHIP = "http://doclang.ai/ns/package/2026/relationships/document";
const SOURCE_RELATIONSHIP = "http://doclang.ai/ns/package/2026/relationships/source";

const EXT_MIME = {
  rels: "application/vnd.openxmlformats-package.relationships+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  gif: "image/gif",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  webm: "video/webm",
  pdf: "application/pdf",
  xml: "application/xml",
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Convert an opened FXD package (or loose model) to DocLang.
 *
 * @param {{ document: object, datasets?: object, assets?: Record<string, Uint8Array|Buffer>, index?: object }} fxd
 * @param {{ format?: "dclg"|"dclx"|"xml", source?: { bytes: Uint8Array|Buffer, name?: string, contentType?: string }, includeNodeIds?: boolean }} [opts]
 * @returns {Promise<{ xml: string, bytes?: Uint8Array, format: string, coverage: object, assets: Array<{path:string, bytes:Uint8Array}> }>}
 */
export async function fxdToDoclang(fxd, opts = {}) {
  const format = opts.format || "dclg";
  const ctx = new ExportContext(fxd, opts);
  const xml = ctx.buildXml();
  const coverage = ctx.coverageReport();

  if (format === "dclg" || format === "xml") {
    return { xml, format: "dclg", coverage, assets: [] };
  }

  const { bytes, assets } = await packDclx(xml, ctx);
  return { xml, bytes, format: "dclx", coverage, assets };
}

/** @deprecated Use fxdToDoclang — kept as a named alias. */
export const fxdToDoclangAsync = fxdToDoclang;
export const toDoclang = fxdToDoclang;

// ---------------------------------------------------------------------------
// Export context
// ---------------------------------------------------------------------------

class ExportContext {
  constructor(fxd, opts) {
    this.doc = fxd.document || fxd;
    this.datasets = { ...(fxd.datasets || this.doc.datasets || {}) };
    this.assets = fxd.assets || {};
    this.index = fxd.index || null;
    this.opts = opts;
    this.includeNodeIds = opts.includeNodeIds !== false;
    this.source = opts.source || null;

    // Pre-resolve formulas for display text
    for (const [id, ds] of Object.entries(this.datasets)) {
      if (!ds || ds.resolved) continue;
      try {
        const wb = new Workbook().loadDataset(ds).recompute();
        ds.resolved = wb.snapshot();
      } catch {
        /* leave unresolved; display falls back to formula string */
      }
      this.datasets[id] = ds;
    }

    this.threadByNodeId = new Map();
    this.nextThread = 1;
    this.skipped = [];
    this.mapped = {
      heading: 0, paragraph: 0, list: 0, table: 0, figure: 0, image: 0,
      codeblock: 0, footnote: 0, formula: 0, pageImage: 0, other: 0,
    };
    this.pageParts = []; // { n, path, bytes, ext }
    this.assetParts = []; // { path, bytes }
    this.usedAssetPaths = new Set();

    // Assign threads to targetable nodes up front
    for (const n of this.doc.nodes || []) {
      if (!n || !n.id) continue;
      if (n.type === "footnote" || n.type === "figure" || n.type === "table" || n.type === "heading") {
        this.ensureThread(n.id);
      }
    }
  }

  ensureThread(nodeId) {
    if (!nodeId) return null;
    if (!this.threadByNodeId.has(nodeId)) {
      this.threadByNodeId.set(nodeId, this.nextThread++);
    }
    return this.threadByNodeId.get(nodeId);
  }

  buildXml() {
    const parts = [];
    parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
    parts.push(`<doclang xmlns="${DOCLANG_NS}" version="${DOCLANG_VERSION}">`);
    parts.push(this.buildHead());

    const nodes = this.doc.nodes || [];
    let lastPage = null;
    let emittedBody = false;

    for (const node of nodes) {
      if (!node || !node.type) continue;

      // Full-bleed page rasters → pages/N.* in the archive; skip as body pictures
      // (semantic text on that page still exports with <location>).
      if (isFullBleedPageImage(node, this.doc.page)) {
        this.registerPageImage(node);
        this.mapped.pageImage++;
        const page = node.placement?.page ?? 0;
        if (emittedBody && lastPage !== null && page !== lastPage) {
          parts.push("  <page_break/>");
        }
        lastPage = page;
        continue;
      }

      const page = node.placement?.page;
      if (emittedBody && page != null && lastPage != null && page !== lastPage) {
        parts.push("  <page_break/>");
      }
      if (page != null) lastPage = page;

      const xml = this.nodeToXml(node, "  ");
      if (xml) {
        parts.push(xml);
        emittedBody = true;
      }
    }

    // Footnotes that were only referenced (already emitted when encountered in nodes)
    // Back-of-book index → custom sidecar list at end when present
    const indexXml = this.indexToXml("  ");
    if (indexXml) parts.push(indexXml);

    parts.push(`</doclang>`);
    return parts.join("\n") + "\n";
  }

  buildHead() {
    const meta = this.doc.meta || {};
    const page = this.doc.page || {};
    const lines = ["  <head>"];
    if (page.width && page.height) {
      lines.push(`    <default_resolution width="${escAttr(String(Math.round(page.width)))}" height="${escAttr(String(Math.round(page.height)))}"/>`);
    }
    // DocLang <meta> currently has no attributes in the XSD; carry FXD meta in custom.
    lines.push(`    <custom xmlns:fxd="${FXD_NS}">`);
    lines.push(`      <fxd:bridge version="1" doclang="${DOCLANG_VERSION}" profile="${escAttr(this.doc.profile || "FXD-Core")}"/>`);
    if (meta.title) lines.push(`      <fxd:title>${escText(meta.title)}</fxd:title>`);
    if (meta.summary) lines.push(`      <fxd:summary>${escText(meta.summary)}</fxd:summary>`);
    if (meta.language) lines.push(`      <fxd:language>${escText(meta.language)}</fxd:language>`);
    if (Array.isArray(meta.authors)) {
      for (const a of meta.authors) lines.push(`      <fxd:author>${escText(String(a))}</fxd:author>`);
    }
    if (meta.generator) lines.push(`      <fxd:generator>${escText(meta.generator)}</fxd:generator>`);
    if (meta.import) {
      lines.push(`      <fxd:import>${escText(JSON.stringify(meta.import))}</fxd:import>`);
    }
    lines.push(`    </custom>`);
    lines.push("  </head>");
    return lines.join("\n");
  }

  nodeToXml(node, indent) {
    switch (node.type) {
      case "heading": this.mapped.heading++; return this.headingXml(node, indent);
      case "paragraph": this.mapped.paragraph++; return this.textXml(node, indent);
      case "list": this.mapped.list++; return this.listXml(node, indent);
      case "table": this.mapped.table++; return this.tableXml(node, indent);
      case "figure": this.mapped.figure++; return this.figureXml(node, indent);
      case "image": this.mapped.image++; return this.pictureXml(node, indent);
      case "codeblock": this.mapped.codeblock++; return this.codeXml(node, indent);
      case "footnote": this.mapped.footnote++; return this.footnoteXml(node, indent);
      case "vector": this.mapped.other++; return this.vectorAsPicture(node, indent); // synthesized SVG when shapes present
      default:
        this.skipped.push({ id: node.id, type: node.type, reason: "unsupported-node-type" });
        this.mapped.other++;
        return null;
    }
  }

  elementHead(node, { caption, description, label, extraCustom } = {}) {
    const bits = [];
    if (label) bits.push(`<label value="${escAttr(label)}"/>`);
    const tid = node?.id ? this.threadByNodeId.get(node.id) : null;
    if (tid) bits.push(`<thread thread_id="${tid}"/>`);
    if (node?.placement && hasBox(node.placement)) {
      const { x, y, w, h } = node.placement;
      bits.push(
        `<location value="${num(x)}"/><location value="${num(y)}"/><location value="${num(x + w)}"/><location value="${num(y + h)}"/>`,
      );
    }
    if (caption) {
      const cap = typeof caption === "string" ? caption : runsToPlain(caption);
      if (cap) bits.push(`<caption>${escText(cap)}</caption>`);
    }
    if (description) bits.push(`<description>${escText(description)}</description>`);

    const customKids = [];
    if (this.includeNodeIds && node?.id) {
      customKids.push(`<fxd:node id="${escAttr(node.id)}"/>`);
    }
    if (extraCustom) customKids.push(...extraCustom);
    // Phase B: re-emit preserved foreign custom so DocLang→FXD→DocLang keeps unknowns.
    if (Array.isArray(node?.doclang?.custom)) {
      for (const frag of node.doclang.custom) {
        if (typeof frag === "string" && frag.trim()) customKids.push(frag);
      }
    }
    if (customKids.length) {
      bits.push(`<custom xmlns:fxd="${FXD_NS}">${customKids.join("")}</custom>`);
    }
    return bits;
  }

  headingXml(node, indent) {
    const level = Math.min(6, Math.max(1, Number(node.level) || 1));
    const head = this.elementHead(node);
    const body = runsToInlineXml(node.content, this);
    return wrap(indent, "heading", body, { attrs: ` level="${level}"`, head });
  }

  textXml(node, indent) {
    const head = this.elementHead(node);
    const body = runsToInlineXml(node.content, this);
    return wrap(indent, "text", body, { head });
  }

  listXml(node, indent) {
    const ordered = !!node.ordered;
    const head = this.elementHead(node);
    const items = node.items || [];
    const chunks = [];
    let i = 0;
    for (const item of items) {
      i++;
      if (Array.isArray(item) && item[0]?.type === "list") {
        // nested list as sole content — rare; emit marker + nested list
        chunks.push(`<ldiv/>`);
        chunks.push(this.listXml(item[0], "").trim());
        continue;
      }
      const marker = ordered ? `${i}.` : "•";
      chunks.push(`<ldiv><marker>${escText(marker)}</marker></ldiv>`);
      if (item && item.type === "list") {
        chunks.push(this.listXml(item, "").trim());
      } else {
        chunks.push(`<text>${runsToInlineXml(item, this)}</text>`);
      }
    }
    const attrs = ordered ? ` class="ordered"` : "";
    return wrap(indent, "list", chunks.join(""), { attrs, head });
  }

  tableXml(node, indent) {
    const dsId = node.dataset;
    const ds = dsId ? this.datasets[dsId] : null;
    const headExtra = [];
    if (ds) headExtra.push(...datasetCustomXml(dsId, ds));
    const head = this.elementHead(node, {
      caption: node.caption,
      label: node.label,
      extraCustom: headExtra,
    });

    let otsl = "";
    if (ds && Array.isArray(ds.columns) && Array.isArray(ds.rows)) {
      otsl = datasetToOtsl(ds, this);
    } else if (Array.isArray(node.rows)) {
      // inline grid fallback
      for (const row of node.rows) {
        const cells = row.cells || row;
        for (const cell of cells) {
          const tag = cell.header ? "ched" : "fcel";
          otsl += `<${tag}/>${escText(cellText(cell))}`;
        }
        otsl += `<nl/>`;
      }
    } else {
      this.skipped.push({ id: node.id, type: "table", reason: "empty-or-missing-dataset" });
    }
    return wrap(indent, "table", otsl, { head });
  }

  figureXml(node, indent) {
    const inner = node.content;
    if (!inner) {
      this.skipped.push({ id: node.id, type: "figure", reason: "empty-figure" });
      return null;
    }
    if (inner.type === "table") {
      // Figure wrapping a table: export as table with figure caption/label/thread
      return this.tableXml({
        ...inner,
        id: node.id || inner.id,
        caption: node.caption || inner.caption,
        label: node.label || inner.label,
        placement: node.placement || inner.placement,
      }, indent);
    }
    if (inner.type === "image") {
      return this.pictureXml({
        ...inner,
        id: node.id || inner.id,
        caption: node.caption,
        label: node.label,
        alt: inner.alt || node.label,
        placement: node.placement || inner.placement,
      }, indent);
    }
    if (inner.type === "vector") {
      return this.vectorAsPicture({
        ...inner,
        id: node.id || inner.id,
        caption: node.caption,
        label: node.label,
        placement: node.placement || inner.placement,
      }, indent);
    }
    this.skipped.push({ id: node.id, type: "figure", reason: `unsupported-inner:${inner.type}` });
    return null;
  }

  pictureXml(node, indent) {
    const src = node.src;
    if (!src) {
      this.skipped.push({ id: node.id, type: "image", reason: "missing-src" });
      return null;
    }
    const assetPath = this.stageAsset(src);
    const head = this.elementHead(node, {
      caption: node.caption,
      description: node.alt,
      label: node.label,
    });
    const body = `<src uri="${escAttr(assetPath)}"/>`;
    return wrap(indent, "picture", body, { head });
  }

  vectorAsPicture(node, indent) {
    if (node.src) return this.pictureXml(node, indent);
    // Synthesize an SVG asset from shapes when possible
    if (Array.isArray(node.shapes) && node.shapes.length) {
      const svg = vectorShapesToSvg(node);
      const hash = sha256hex(svg).slice(0, 16);
      const path = `assets/${hash}.svg`;
      const bytes = enc(svg);
      this.assets[path] = bytes;
      this.assetParts.push({ path, bytes });
      this.usedAssetPaths.add(path);
      const head = this.elementHead(node, {
        caption: node.caption,
        description: node.alt,
        label: node.label,
        extraCustom: [`<fxd:vector synthesized="svg"/>`],
      });
      return wrap(indent, "picture", `<src uri="${escAttr(path)}"/>`, { head });
    }
    const head = this.elementHead(node, {
      caption: node.caption,
      description: node.alt || "FXD vector drawing (geometry omitted in Phase A)",
      label: node.label,
      extraCustom: [`<fxd:vector omitted="true"/>`],
    });
    this.skipped.push({ id: node.id, type: "vector", reason: "no-shapes-or-src" });
    return wrap(indent, "picture", "", { head });
  }

  codeXml(node, indent) {
    const head = [];
    if (node.lang) head.push(`<label value="${escAttr(node.lang)}"/>`);
    if (node.placement && hasBox(node.placement)) {
      const { x, y, w, h } = node.placement;
      head.push(
        `<location value="${num(x)}"/><location value="${num(y)}"/><location value="${num(x + w)}"/><location value="${num(y + h)}"/>`,
      );
    }
    if (this.includeNodeIds && node.id) {
      head.push(`<custom xmlns:fxd="${FXD_NS}"><fxd:node id="${escAttr(node.id)}"/></custom>`);
    }
    const text = node.text ?? runsToPlain(node.content) ?? "";
    const body = needsCdata(text)
      ? `<content><![CDATA[${escapeCdata(text)}]]></content>`
      : escText(text);
    return wrap(indent, "code", body, { head });
  }

  footnoteXml(node, indent) {
    this.ensureThread(node.id);
    const head = this.elementHead(node);
    const body = runsToInlineXml(node.content, this);
    return wrap(indent, "footnote", body, { head });
  }

  indexToXml(indent) {
    const entries = this.index?.entries;
    if (!Array.isArray(entries) || !entries.length) return null;
    const kids = [`<fxd:index>`];
    for (const e of entries) {
      const nodes = (e.nodes || []).map((id) => escAttr(id)).join(" ");
      kids.push(`<fxd:entry term="${escAttr(e.term || "")}" nodes="${nodes}"/>`);
    }
    kids.push(`</fxd:index>`);
    return `${indent}<text>\n${indent}  <custom xmlns:fxd="${FXD_NS}">${kids.join("")}</custom>\n${indent}  Index\n${indent}</text>`;
  }

  registerPageImage(node) {
    const page = (node.placement?.page ?? this.pageParts.length) + 1; // 1-based
    const src = node.src;
    const bytes = this.assets[src];
    if (!bytes) {
      this.skipped.push({ id: node.id, type: "page-image", reason: "missing-asset", src });
      return;
    }
    const ext = extOf(src) || "png";
    const path = `pages/${page}.${ext}`;
    this.pageParts.push({ n: page, path, bytes: toU8(bytes), ext });
  }

  stageAsset(src) {
    // Keep stable path under assets/ for non-page images
    const bytes = this.assets[src];
    let path = src.startsWith("assets/") ? src : `assets/${src.replace(/^.*\//, "")}`;
    if (bytes) {
      if (!this.usedAssetPaths.has(path)) {
        this.assetParts.push({ path, bytes: toU8(bytes) });
        this.usedAssetPaths.add(path);
      }
      return path;
    }
    // External / data URI — pass through
    return src;
  }

  coverageReport() {
    return {
      doclangVersion: DOCLANG_VERSION,
      schemaPath: SCHEMA_RELPATH,
      fxdNs: FXD_NS,
      mapped: { ...this.mapped },
      skipped: [...this.skipped],
      pageParts: this.pageParts.length,
      assetParts: this.assetParts.length,
      limits: COVERAGE_LIMITS,
    };
  }
}

export const COVERAGE_LIMITS = [
  "Phase A is FXD→DocLang export only (no import).",
  "Formatting mapped: bold/italic/underline/strike/sup/sub; colour and font size dropped (no DocLang counterpart).",
  "Typed cells/formulas: display text in OTSL; full typed model in fxd: custom (FXD_NS).",
  "Vector drawings: shapes are synthesized to SVG assets when possible; otherwise empty picture + fxd:vector omitted.",
  "Back-of-book index exported as fxd:index custom, not DocLang <index>.",
  "PDF facsimile page rasters go to pages/N.* in .dclx; not re-emitted as body <picture>.",
  "Original source PDF included as OPC source part only when opts.source is provided.",
  "Audio/video tracks, field_region forms, and governance metadata are out of scope for Phase A.",
];

// ---------------------------------------------------------------------------
// OTSL + dataset custom
 // ---------------------------------------------------------------------------

function datasetToOtsl(ds, ctx) {
  let out = "";
  for (const col of ds.columns) {
    out += `<ched/>${escText(col.name || col.id)}`;
  }
  out += `<nl/>`;
  ds.rows.forEach((row, ri) => {
    ds.columns.forEach((col, ci) => {
      const cell = row[col.id] || {};
      const tag = cell.header === "row" ? "rhed" : "fcel";
      const body = Array.isArray(cell.content) && cell.content.length
        ? runsToInlineXml(cell.content, ctx)
        : escText(displayCell(ds, cell, col, ri, ci));
      out += `<${tag}/>${body}`;
    });
    out += `<nl/>`;
  });
  return out;
}

function displayCell(ds, cell, col, ri, ci) {
  if (cell.formula && ds.resolved) {
    const addr = makeAddr(ci, ri);
    const v = ds.resolved[addr];
    if (v !== undefined && v !== null) return String(v);
  }
  if (cell.value !== undefined && cell.value !== null) return String(cell.value);
  if (cell.formula) return String(cell.formula);
  return "";
}

function datasetCustomXml(dsId, ds) {
  const parts = [`<fxd:dataset id="${escAttr(dsId)}">`];
  for (const col of ds.columns || []) {
    const attrs = [
      `id="${escAttr(col.id)}"`,
      `name="${escAttr(col.name || col.id)}"`,
      `type="${escAttr(col.type || "text")}"`,
    ];
    if (col.format) attrs.push(`format="${escAttr(col.format)}"`);
    if (col.aggregate) attrs.push(`aggregate="${escAttr(col.aggregate)}"`);
    parts.push(`<fxd:column ${attrs.join(" ")}/>`);
  }
  (ds.rows || []).forEach((row, ri) => {
    parts.push(`<fxd:row>`);
    (ds.columns || []).forEach((col, ci) => {
      const cell = row[col.id] || {};
      const attrs = [`column="${escAttr(col.id)}"`];
      if (cell.formula) attrs.push(`formula="${escAttr(cell.formula)}"`);
      const resolved = ds.resolved ? ds.resolved[makeAddr(ci, ri)] : undefined;
      if (cell.header === "row") attrs.push(`header="row"`);
      if (cell.value !== undefined) attrs.push(`value="${escAttr(String(cell.value))}"`);
      else if (resolved !== undefined && resolved !== null) attrs.push(`value="${escAttr(String(resolved))}"`);
      parts.push(`<fxd:cell ${attrs.join(" ")}/>`);
    });
    parts.push(`</fxd:row>`);
  });
  parts.push(`</fxd:dataset>`);
  return parts;
}

// ---------------------------------------------------------------------------
 // Inline runs
 // ---------------------------------------------------------------------------

function runsToInlineXml(content, ctx) {
  if (content == null) return "";
  if (typeof content === "string") return escText(content);
  if (!Array.isArray(content)) {
    if (content.type === "list") return ""; // handled by listXml
    return escText(content.text || "");
  }
  let out = "";
  for (const run of content) {
    if (run == null) continue;
    if (typeof run === "string") { out += escText(run); continue; }
    switch (run.type) {
      case "text":
        out += formatText(run);
        break;
      case "link": {
        const inner = Array.isArray(run.content) && run.content.length
          ? runsToInlineXml(run.content.filter((r) => r.type !== "link"), ctx)
          : escText(run.text || run.href || "");
        out += `<text><href uri="${escAttr(run.href || "")}"/>${inner}</text>`;
        break;
      }
      case "ref": {
        const tid = run.target ? ctx.ensureThread(run.target) : null;
        if (tid) out += `<text><xref thread_id="${tid}"/>${escText(run.text || "")}</text>`;
        else out += escText(run.text || "");
        break;
      }
      case "footnoteMarker": {
        const tid = run.target ? ctx.ensureThread(run.target) : null;
        if (tid) out += `<text><xref thread_id="${tid}"/><superscript>${escText(String(tid))}</superscript></text>`;
        break;
      }
      case "math":
        out += `<formula>${escText(run.tex || run.text || "")}</formula>`;
        ctx.mapped.formula++;
        break;
      case "image": {
        const alt = run.alt || "image";
        const src = run.src && ctx ? ctx.stageAsset(run.src) : "";
        if (!src) { out += escText(alt); break; }
        out += `<picture><description>${escText(alt)}</description><src uri="${escAttr(src)}"/></picture>`;
        break;
      }
      default:
        if (run.text) out += formatText(run);
        break;
    }
  }
  return out;
}

function formatText(run) {
  let t = escText(run.text || "");
  if (!t) return "";
  const weight = run.weight;
  if (weight != null && Number(weight) >= 600) t = `<bold>${t}</bold>`;
  if (run.style === "italic" || run.italic) t = `<italic>${t}</italic>`;
  if (run.underline) t = `<underline>${t}</underline>`;
  if (run.strike || run.strikethrough) t = `<strikethrough>${t}</strikethrough>`;
  if (run.sup || run.superscript) t = `<superscript>${t}</superscript>`;
  if (run.sub || run.subscript) t = `<subscript>${t}</subscript>`;
  return t;
}

function runsToPlain(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content.text || "";
  return content.map((r) => (typeof r === "string" ? r : (r.text || r.tex || ""))).join("");
}

function cellText(cell) {
  if (typeof cell === "string" || typeof cell === "number") return String(cell);
  return String(cell?.value ?? cell?.text ?? cell?.formula ?? "");
}

// ---------------------------------------------------------------------------
 // .dclx packaging
 // ---------------------------------------------------------------------------

async function packDclx(xml, ctx) {
  const assets = [];
  const extensions = new Set(["rels"]);

  for (const p of ctx.pageParts) {
    assets.push({ path: p.path, bytes: p.bytes });
    extensions.add(p.ext);
  }
  for (const a of ctx.assetParts) {
    assets.push({ path: a.path, bytes: a.bytes });
    const e = extOf(a.path);
    if (e) extensions.add(e);
  }

  let sourcePart = null;
  if (ctx.source?.bytes) {
    const name = ctx.source.name || "source.pdf";
    const ext = extOf(name);
    sourcePart = {
      path: "source",
      bytes: toU8(ctx.source.bytes),
      contentType: ctx.source.contentType || EXT_MIME[ext] || "application/octet-stream",
      name,
    };
    assets.push({ path: sourcePart.path, bytes: sourcePart.bytes });
  }

  const contentTypes = buildContentTypes(extensions, !!sourcePart, sourcePart?.contentType);
  const rels = buildRels(!!sourcePart);

  const entries = [
    { path: "[Content_Types].xml", bytes: enc(contentTypes) },
    { path: "_rels/.rels", bytes: enc(rels) },
    ...assets.map((a) => ({ path: a.path, bytes: a.bytes })),
    { path: "document.xml", bytes: enc(xml.endsWith("\n") ? xml : xml + "\n") },
  ];
  entries.sort((a, b) => a.path.localeCompare(b.path));

  const zip = new JSZip();
  for (const { path, bytes } of entries) {
    zip.file(path, bytes, { compression: "DEFLATE" });
  }
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return { bytes, assets: entries };
}

function buildContentTypes(extensions, hasSource, sourceType) {
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`,
  ];
  for (const ext of [...extensions].sort()) {
    const mime = EXT_MIME[ext] || "application/octet-stream";
    lines.push(`  <Default Extension="${ext}" ContentType="${mime}"/>`);
  }
  lines.push(`  <Override PartName="/document.xml" ContentType="${DOCUMENT_CONTENT_TYPE}"/>`);
  if (hasSource) {
    lines.push(`  <Override PartName="/source" ContentType="${escAttr(sourceType || "application/octet-stream")}"/>`);
  }
  lines.push(`</Types>`);
  return lines.join("\n") + "\n";
}

function buildRels(hasSource) {
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`,
    `  <Relationship Id="rId1"`,
    `    Type="${DOCUMENT_RELATIONSHIP}"`,
    `    Target="document.xml"/>`,
  ];
  if (hasSource) {
    lines.push(`  <Relationship Id="rId2"`);
    lines.push(`    Type="${SOURCE_RELATIONSHIP}"`);
    lines.push(`    Target="source"/>`);
  }
  lines.push(`</Relationships>`);
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function wrap(indent, tag, body, { attrs = "", head = [] } = {}) {
  const headXml = head.length ? head.join("") : "";
  return `${indent}<${tag}${attrs}>${headXml}${body}</${tag}>`;
}

function isFullBleedPageImage(node, page) {
  if (node.type !== "image" || node.placement?.mode !== "fixed") return false;
  const p = node.placement;
  if (!page) return p.x === 0 && p.y === 0;
  return p.x === 0 && p.y === 0 &&
    Math.abs((p.w ?? 0) - (page.width ?? 0)) < 1 &&
    Math.abs((p.h ?? 0) - (page.height ?? 0)) < 1;
}

function hasBox(p) {
  return p && ["x", "y", "w", "h"].every((k) => typeof p[k] === "number");
}

function escText(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escAttr(s) {
  return escText(s).replace(/"/g, "&quot;");
}

function needsCdata(s) {
  return /[<>&]/.test(s);
}

function escapeCdata(s) {
  // XML CDATA cannot contain "]]>" — split if present
  return String(s).replace(/]]>/g, "]]]]><![CDATA[>");
}

function vectorShapesToSvg(node) {
  const vb = node.viewBox || "0 0 400 100";
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${escAttr(vb)}">`];
  for (const s of node.shapes || []) {
    if (s.type === "rect") {
      parts.push(
        `<rect x="${num(s.x)}" y="${num(s.y)}" width="${num(s.width)}" height="${num(s.height)}"${s.rx != null ? ` rx="${num(s.rx)}"` : ""}${s.fill ? ` fill="${escAttr(s.fill)}"` : ""}${s.stroke ? ` stroke="${escAttr(s.stroke)}"` : ""}${s.strokeWidth != null ? ` stroke-width="${num(s.strokeWidth)}"` : ""}/>`,
      );
    } else if (s.type === "line") {
      parts.push(
        `<line x1="${num(s.x1)}" y1="${num(s.y1)}" x2="${num(s.x2)}" y2="${num(s.y2)}"${s.stroke ? ` stroke="${escAttr(s.stroke)}"` : ""}${s.strokeWidth != null ? ` stroke-width="${num(s.strokeWidth)}"` : ""}/>`,
      );
    } else if (s.type === "text") {
      parts.push(
        `<text x="${num(s.x)}" y="${num(s.y)}"${s.fill ? ` fill="${escAttr(s.fill)}"` : ""}>${escText(s.text || "")}</text>`,
      );
    } else if (s.type === "circle") {
      parts.push(
        `<circle cx="${num(s.cx ?? s.x)}" cy="${num(s.cy ?? s.y)}" r="${num(s.r)}"${s.fill ? ` fill="${escAttr(s.fill)}"` : ""}${s.stroke ? ` stroke="${escAttr(s.stroke)}"` : ""}/>`,
      );
    } else if (s.type === "path" && s.d) {
      parts.push(`<path d="${escAttr(s.d)}"${s.fill ? ` fill="${escAttr(s.fill)}"` : ""}${s.stroke ? ` stroke="${escAttr(s.stroke)}"` : ""}/>`);
    }
  }
  parts.push(`</svg>`);
  return parts.join("");
}

function num(n) {
  if (!Number.isFinite(n)) return "0";
  return String(Math.round(n * 1000) / 1000);
}

function extOf(path) {
  const m = /\.([A-Za-z0-9]+)$/.exec(path || "");
  return m ? m[1].toLowerCase() : "";
}

function toU8(buf) {
  if (buf instanceof Uint8Array) return buf;
  return new Uint8Array(buf);
}

function enc(s) {
  return new TextEncoder().encode(s);
}

/**
 * SHA-256 hex of string or bytes (pure JS — works in Node and browsers).
 * Used for content-addressed synthesized assets and CLI reports.
 */
export function sha256hex(data) {
  const bytes = typeof data === "string" ? enc(data) : toU8(data);
  return sha256(bytes);
}

// Minimal SHA-256 (public domain style) — avoids node:crypto so the exporter
 // can ship in the reader without a separate Node polyfill.
function sha256(message) {
  const K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19,
  ]);
  const l = message.length;
  const bitLenHi = Math.floor(l / 0x20000000);
  const bitLenLo = (l << 3) >>> 0;
  const withOne = l + 1;
  const padLen = (withOne % 64 < 56) ? 56 - (withOne % 64) : 120 - (withOne % 64);
  const total = withOne + padLen + 8;
  const buf = new Uint8Array(total);
  buf.set(message);
  buf[l] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 8, bitLenHi, false);
  view.setUint32(total - 4, bitLenLo, false);

  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let i = 0; i < total; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[j] + w[j]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  let hex = "";
  for (let i = 0; i < 8; i++) hex += H[i].toString(16).padStart(8, "0");
  return hex;
}
