// DocLang → FXD importer (Phase B).
//
 // Reads `.dclg` / `.xml` or `.dclx` OPC archives and builds an FXD model:
 //   - semantic elements → FXD nodes
 //   - <location> boxes + pages/N.* → PDF-facsimile placement
 //   - fxd:dataset custom → typed columns + formula cells
 //   - unknown custom / foreign elements preserved under meta.doclang / node.doclang
 //
 // Spec versions: read-tolerant for 0.10 and 0.11 (and undeclared); write path
 // remains Phase A's strict 0.11 exporter.

import JSZip from "jszip";
import { FXD_NS, DOCLANG_NS, DOCLANG_VERSION } from "./fxd-to-doclang.mjs";
import { parseXml, isEl, elChildren, textContent, serializeEl, nsUri } from "./xml-lite.mjs";

export const SUPPORTED_READ_VERSIONS = ["0.10", "0.11"];

export const IMPORT_LIMITS = [
  "Phase B maps DocLang semantics into FXD; layout is placement boxes when present, otherwise flow.",
  "Colour and font-size never round-trip (DocLang has no counterpart).",
  "OTSL tables without fxd:dataset become plain text datasets (no formulas).",
  "Unknown DocLang elements and non-FXD custom blocks are kept under meta/node.doclang for re-export.",
  "Audio/video tracks and field_region forms are preserved as opaque doclang blobs, not interactive FXD forms.",
  "Vector geometry synthesized to SVG on export is imported as an image, not editable vector shapes.",
  "Spec read-tolerate: 0.10 and 0.11; undeclared version accepted with a warning. Write remains 0.11.",
];

/**
 * Import DocLang XML string or .dclx bytes into an FXD model package.
 *
 * @param {string|Uint8Array|ArrayBuffer} input
 * @param {{ filename?: string, pack?: boolean }} [opts]
 * @returns {Promise<{ document: object, datasets: object, assets: Record<string,Uint8Array>, index: object, coverage: object, warnings: string[] }>}
 */
export async function doclangToFxd(input, opts = {}) {
  const opened = await openDoclangInput(input, opts.filename);
  const ctx = new ImportContext(opened);
  ctx.import();
  return {
    document: ctx.document,
    datasets: ctx.datasets,
    assets: ctx.assets,
    index: ctx.index,
    coverage: ctx.coverageReport(),
    warnings: ctx.warnings,
    sourcePart: opened.sourcePart || null,
  };
}

/**
 * Open .dclg text or .dclx archive into parts.
 */
export async function openDoclangInput(input, filename = "") {
  const name = (filename || "").toLowerCase();
  if (typeof input === "string") {
    return { xml: input, parts: {}, pages: {}, assets: {}, sourcePart: null, format: "dclg" };
  }
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : toU8(input);
  // ZIP magic
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const zip = await JSZip.loadAsync(bytes);
    const docFile = zip.file("document.xml");
    if (!docFile) throw new Error("DocLang archive missing document.xml");
    const xml = await docFile.async("string");
    const pages = {};
    const assets = {};
    let sourcePart = null;
    for (const path of Object.keys(zip.files)) {
      if (zip.files[path].dir) continue;
      if (/^pages\/\d+\./i.test(path)) {
        pages[path] = await zip.file(path).async("uint8array");
      } else if (path.startsWith("assets/")) {
        assets[path] = await zip.file(path).async("uint8array");
      } else if (path === "source" || /^source\./i.test(path)) {
        sourcePart = { path, bytes: await zip.file(path).async("uint8array") };
      }
    }
    return { xml, parts: zip.files, pages, assets, sourcePart, format: "dclx" };
  }
  // Treat as UTF-8 XML
  const xml = new TextDecoder("utf-8").decode(bytes);
  if (!/<doclang[\s>]/i.test(xml)) {
    throw new Error(`Not a DocLang document${name ? ` (${name})` : ""}`);
  }
  return { xml, parts: {}, pages: {}, assets: {}, sourcePart: null, format: "dclg" };
}

// ---------------------------------------------------------------------------
 // Import context
 // ---------------------------------------------------------------------------

class ImportContext {
  constructor(opened) {
    this.xml = opened.xml;
    this.pageParts = opened.pages || {};
    this.assetParts = opened.assets || {};
    this.sourcePart = opened.sourcePart;
    this.format = opened.format;
    this.warnings = [];
    this.assets = { ...this.assetParts };
    this.datasets = {};
    this.index = { outline: [], entries: [] };
    this.nodes = [];
    this.threadToId = new Map(); // thread_id -> node id
    this.pendingRefs = []; // { run, threadId, kind: 'ref'|'footnoteMarker' }
    this.idCounter = 0;
    this.currentPage = 0;
    this.pageWidth = 612;
    this.pageHeight = 792;
    this.hasLocations = false;
    this.mapped = {
      heading: 0, paragraph: 0, list: 0, table: 0, picture: 0,
      code: 0, footnote: 0, formula: 0, pageBreak: 0, other: 0, preserved: 0,
    };
    this.preservedTop = [];
    this.specVersion = null;
    this.document = null;
  }

  genId(prefix) {
    return `${prefix}_${(this.idCounter++).toString(36)}`;
  }

  import() {
    const root = parseXml(this.xml);
    if (root.local !== "doclang") {
      throw new Error(`Expected <doclang> root, got <${root.name}>`);
    }
    this.specVersion = root.attrs.version || null;
    if (this.specVersion && !SUPPORTED_READ_VERSIONS.includes(this.specVersion)) {
      this.warnings.push(
        `DocLang version ${this.specVersion} is not in the supported set (${SUPPORTED_READ_VERSIONS.join(", ")}); importing best-effort`,
      );
    } else if (!this.specVersion) {
      this.warnings.push("DocLang document has no version attribute; assuming 0.11 vocabulary");
      this.specVersion = DOCLANG_VERSION;
    }

    const kids = elChildren(root);
    let head = null;
    const body = [];
    for (const c of kids) {
      if (c.local === "head") head = c;
      else body.push(c);
    }

    const meta = this.readHead(head);
    // Emit page images first when present (facsimile)
    const pageNums = Object.keys(this.pageParts)
      .map((p) => {
        const m = /^pages\/(\d+)\./i.exec(p);
        return m ? { n: Number(m[1]), path: p } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.n - b.n);

    for (const { n, path } of pageNums) {
      const ext = (/\.([^.]+)$/.exec(path) || [, "png"])[1].toLowerCase();
      const src = `assets/page-${n}.${ext}`;
      this.assets[src] = toU8(this.pageParts[path]);
      this.nodes.push({
        id: this.genId("page"),
        type: "image",
        src,
        alt: `Page ${n}`,
        placement: {
          mode: "fixed",
          page: n - 1,
          x: 0,
          y: 0,
          w: this.pageWidth,
          h: this.pageHeight,
        },
        provenance: { generatedBy: "doclang-import", source: path },
      });
    }

    this.currentPage = 0;
    for (const el of body) this.consumeTop(el);

    this.resolveRefs();

    const isFacsimile = pageNums.length > 0 || this.hasLocations;
    if (isFacsimile) {
      meta.import = {
        kind: pageNums.length ? "doclang-facsimile" : "doclang-positioned",
        pages: Math.max(pageNums.length, this.currentPage + 1),
        source: "doclang",
        version: this.specVersion,
        ...(this.hasLocations ? { layout: "positioned-text" } : {}),
      };
    }

    // Profile: tables → FXD-Tables
    const profile = Object.keys(this.datasets).length ? "FXD-Tables" : "FXD-Core";

    this.document = {
      version: "1.0",
      profile,
      engine: "0.1.0",
      meta,
      styles: { tokens: {}, typeScale: {} },
      page: {
        width: this.pageWidth,
        height: this.pageHeight,
        unit: "pt",
        margins: isFacsimile
          ? { top: 0, right: 0, bottom: 0, left: 0 }
          : { top: 72, right: 72, bottom: 72, left: 72 },
      },
      datasets: this.datasets,
      nodes: this.nodes,
    };

    if (this.preservedTop.length) {
      this.document.meta.doclang = this.document.meta.doclang || {};
      this.document.meta.doclang.preserved = this.preservedTop;
    }

    this.buildIndex();
  }

  readHead(head) {
    const meta = {
      title: "Untitled",
      authors: [],
      language: "en",
      generator: "fxd-doclang-import/0.1",
      created: new Date().toISOString(),
      modified: new Date().toISOString(),
    };
    const doclangMeta = {
      version: this.specVersion,
      ns: DOCLANG_NS,
      format: this.format,
    };
    if (!head) {
      meta.doclang = doclangMeta;
      return meta;
    }
    for (const c of elChildren(head)) {
      if (c.local === "default_resolution") {
        const w = Number(c.attrs.width);
        const h = Number(c.attrs.height);
        if (Number.isFinite(w) && w > 0) this.pageWidth = w;
        if (Number.isFinite(h) && h > 0) this.pageHeight = h;
      } else if (c.local === "custom") {
        this.readFxdCustom(c, meta, doclangMeta);
      } else {
        // preserve unknown head children
        doclangMeta.head = doclangMeta.head || [];
        doclangMeta.head.push(serializeEl(c));
        this.mapped.preserved++;
      }
    }
    meta.doclang = doclangMeta;
    return meta;
  }

  readFxdCustom(customEl, meta, doclangMeta) {
    const foreign = [];
    for (const c of elChildren(customEl)) {
      const uri = nsUri(c);
      if (uri === FXD_NS || c.prefix === "fxd") {
        switch (c.local) {
          case "title": meta.title = textContent(c); break;
          case "summary": meta.summary = textContent(c); break;
          case "language": meta.language = textContent(c); break;
          case "author": meta.authors.push(textContent(c)); break;
          case "generator": meta.generator = textContent(c); break;
          case "bridge":
            doclangMeta.bridge = { ...c.attrs };
            if (c.attrs.profile) doclangMeta.fxdProfile = c.attrs.profile;
            break;
          case "import":
            try { doclangMeta.priorImport = JSON.parse(textContent(c)); } catch { doclangMeta.priorImport = textContent(c); }
            break;
          case "index":
            this.readFxdIndex(c);
            break;
          default:
            foreign.push(serializeEl(c));
        }
      } else {
        foreign.push(serializeEl(c));
        this.mapped.preserved++;
      }
    }
    if (foreign.length) doclangMeta.custom = foreign;
  }

  readFxdIndex(indexEl) {
    for (const e of elChildren(indexEl)) {
      if (e.local !== "entry") continue;
      const term = e.attrs.term || "";
      const nodes = (e.attrs.nodes || "").split(/\s+/).filter(Boolean);
      if (term) this.index.entries.push({ term, nodes });
    }
  }

  consumeTop(el) {
    if (el.local === "page_break") {
      this.mapped.pageBreak++;
      this.currentPage += 1;
      return;
    }
    const node = this.elementToNode(el);
    if (node) {
      if (Array.isArray(node)) this.nodes.push(...node);
      else this.nodes.push(node);
    }
  }

  elementToNode(el) {
    switch (el.local) {
      case "heading": this.mapped.heading++; return this.headingNode(el);
      case "text": this.mapped.paragraph++; return this.textNode(el);
      case "list": this.mapped.list++; return this.listNode(el);
      case "table": this.mapped.table++; return this.tableNode(el);
      case "picture": this.mapped.picture++; return this.pictureNode(el);
      case "code": this.mapped.code++; return this.codeNode(el);
      case "formula": this.mapped.formula++; return this.formulaAsParagraph(el);
      case "footnote": this.mapped.footnote++; return this.footnoteNode(el);
      case "page_header":
      case "page_footer":
      case "track":
      case "group":
      case "index":
      case "field_region":
      case "field_heading":
      case "field_item":
        return this.opaquePreserve(el);
      default:
        return this.opaquePreserve(el);
    }
  }

  opaquePreserve(el) {
    this.mapped.other++;
    this.mapped.preserved++;
    const id = this.genId("dl");
    const head = readElementHead(el);
    this.registerThread(head.threadId, id);
    const node = {
      id,
      type: "paragraph",
      content: [{ type: "text", text: textContent(el).trim() || `[${el.local}]` }],
      doclang: {
        element: el.local,
        xml: serializeEl(el),
      },
    };
    this.applyPlacement(node, head);
    this.preservedTop.push({ id, element: el.local });
    return node;
  }

  headingNode(el) {
    const head = readElementHead(el);
    const id = head.nodeId || this.genId("h");
    this.registerThread(head.threadId, id);
    const level = Math.min(6, Math.max(1, Number(el.attrs.level) || 1));
    const { content, deferred } = this.inlineContent(el, head);
    const node = { id, type: "heading", level, content };
    this.applyHeadExtras(node, head);
    this.applyPlacement(node, head);
    this.queueDeferred(deferred);
    return node;
  }

  textNode(el) {
    const head = readElementHead(el);
    // Index sidecar from Phase A: <text><custom>fxd:index</custom>Index</text>
    if (head.fxdIndex) {
      for (const e of head.fxdIndexEntries) {
        if (e.local !== "entry") continue;
        const term = e.attrs.term || "";
        const nodes = (e.attrs.nodes || "").split(/\s+/).filter(Boolean);
        if (term) this.index.entries.push({ term, nodes });
      }
      const plain = bodyText(el, head).trim();
      if (plain === "Index" || plain === "") return null;
    }
    const id = head.nodeId || this.genId("p");
    this.registerThread(head.threadId, id);
    const { content, deferred } = this.inlineContent(el, head);
    const node = { id, type: "paragraph", content };
    this.applyHeadExtras(node, head);
    this.applyPlacement(node, head);
    this.queueDeferred(deferred);
    return node;
  }

  listNode(el) {
    const head = readElementHead(el);
    const id = head.nodeId || this.genId("ul");
    this.registerThread(head.threadId, id);
    const ordered = el.attrs.class === "ordered";
    const items = [];
    // Walk: ldiv then following content until next ldiv
    const kids = el.children || [];
    let i = 0;
    // skip element head children already consumed conceptually
    const bodyKids = kids.filter((c) => isEl(c) ? !isHeadEl(c.local) : true);
    i = 0;
    while (i < bodyKids.length) {
      const c = bodyKids[i];
      if (isEl(c) && c.local === "ldiv") {
        i++;
        const runs = [];
        while (i < bodyKids.length) {
          const n = bodyKids[i];
          if (isEl(n) && n.local === "ldiv") break;
          if (isEl(n) && n.local === "list") {
            // nested list — flatten marker as note; push nested later as separate? keep as text hint
            runs.push(...this.inlineContent(n, readElementHead(n)).content);
            i++;
            continue;
          }
          if (isEl(n) && n.local === "text") {
            runs.push(...this.inlineContent(n, readElementHead(n)).content);
            i++;
            continue;
          }
          if (n.type === "text") {
            const t = n.text.replace(/^\s+/, "");
            if (t) runs.push({ type: "text", text: t });
            i++;
            continue;
          }
          if (isEl(n)) {
            runs.push(...this.inlineContent(n, readElementHead(n)).content);
            i++;
            continue;
          }
          i++;
        }
        items.push(runs.length ? runs : [{ type: "text", text: "" }]);
        continue;
      }
      i++;
    }
    const node = { id, type: "list", ordered, items };
    this.applyHeadExtras(node, head);
    this.applyPlacement(node, head);
    return node;
  }

  tableNode(el) {
    const head = readElementHead(el);
    const id = head.nodeId || this.genId("tbl");
    this.registerThread(head.threadId, id);

    let dsId = null;
    let ds = null;
    const otsl = otslToDataset(el);
    if (head.fxdDataset) {
      ({ id: dsId, dataset: ds } = head.fxdDataset);
      overlayOtslRich(ds, otsl);
    } else {
      dsId = this.genId("ds");
      ds = otsl;
    }
    this.datasets[dsId] = ds;

    const node = {
      id,
      type: "table",
      dataset: dsId,
      sortable: true,
      reorderableColumns: true,
    };
    if (head.caption) node.caption = [{ type: "text", text: head.caption }];
    if (head.label) {
      // Phase A puts the figure's id/thread on the exported <table>; keep that id on the figure.
      const inner = { ...node, id: this.genId("tbl") };
      const fig = {
        id,
        type: "figure",
        label: head.label,
        content: inner,
        ...(head.caption ? { caption: [{ type: "text", text: head.caption }] } : {}),
      };
      this.applyPlacement(fig, head);
      this.applyHeadExtras(fig, head);
      return fig;
    }
    this.applyHeadExtras(node, head);
    this.applyPlacement(node, head);
    return node;
  }

  pictureNode(el) {
    const head = readElementHead(el);
    const id = head.nodeId || this.genId("img");
    this.registerThread(head.threadId, id);
    const srcEl = elChildren(el).find((c) => c.local === "src");
    const uri = srcEl?.attrs?.uri || "";
    let src = uri;
    if (uri && !/^https?:/i.test(uri) && !/^data:/i.test(uri)) {
      const bytes = this.assetParts[uri] || this.pageParts[uri] || this.assets[uri];
      if (bytes) src = this.stageAsset(uri, bytes);
      else src = uri.startsWith("assets/") ? uri : `assets/${uri.replace(/^.*\//, "")}`;
    }
    const image = {
      id: this.genId("img"),
      type: "image",
      src,
      alt: head.description || head.label || "",
    };
    if (head.label || head.caption) {
      const fig = {
        id,
        type: "figure",
        label: head.label || "Figure",
        content: image,
        ...(head.caption ? { caption: [{ type: "text", text: head.caption }] } : {}),
      };
      this.applyHeadExtras(fig, head);
      this.applyPlacement(fig, head);
      return fig;
    }
    image.id = id;
    this.applyHeadExtras(image, head);
    this.applyPlacement(image, head);
    return image;
  }

  codeNode(el) {
    const head = readElementHead(el);
    const id = head.nodeId || this.genId("cb");
    this.registerThread(head.threadId, id);
    const text = bodyText(el, head);
    const node = { id, type: "codeblock", text };
    if (head.label) node.lang = head.label;
    this.applyHeadExtras(node, head);
    this.applyPlacement(node, head);
    return node;
  }

  formulaAsParagraph(el) {
    const head = readElementHead(el);
    const id = head.nodeId || this.genId("p");
    this.registerThread(head.threadId, id);
    const tex = bodyText(el, head);
    const node = {
      id,
      type: "paragraph",
      content: [{ type: "math", tex }],
    };
    this.applyHeadExtras(node, head);
    this.applyPlacement(node, head);
    return node;
  }

  footnoteNode(el) {
    const head = readElementHead(el);
    const id = head.nodeId || this.genId("fn");
    this.registerThread(head.threadId, id);
    const { content, deferred } = this.inlineContent(el, head);
    const node = { id, type: "footnote", content };
    this.applyHeadExtras(node, head);
    this.queueDeferred(deferred);
    return node;
  }

  inlineContent(el, head) {
    const content = [];
    const deferred = [];
    const walk = (nodes, fmt = {}) => {
      for (const n of nodes || []) {
        if (n.type === "text") {
          const t = n.text;
          if (!t) continue;
          // skip pure whitespace between block tags, keep meaningful spaces
          const run = { type: "text", text: t };
          Object.assign(run, fmt);
          content.push(run);
          continue;
        }
        if (!isEl(n)) continue;
        if (isHeadEl(n.local)) continue;
        switch (n.local) {
          case "bold":
            walk(n.children, { ...fmt, weight: 700 });
            break;
          case "italic":
            walk(n.children, { ...fmt, italic: true });
            break;
          case "underline":
            walk(n.children, { ...fmt, underline: true });
            break;
          case "strikethrough":
            walk(n.children, { ...fmt, strike: true });
            break;
          case "superscript":
            walk(n.children, { ...fmt, sup: true });
            break;
          case "subscript":
            walk(n.children, { ...fmt, sub: true });
            break;
          case "content":
            walk(n.children, fmt);
            break;
          case "formula":
            content.push({ type: "math", tex: textContent(n) });
            break;
          case "picture": {
            const h = readElementHead(n);
            const srcEl = (n.children || []).find((c) => isEl(c) && c.local === "src");
            const uri = srcEl?.attrs?.uri || "";
            if (uri) content.push({ type: "image", src: uri, alt: h.description || "image" });
            else if (h.description) content.push({ type: "text", text: h.description });
            break;
          }
          case "code":
            // FXD inline code is typically a text run; keep plain text (no schema `code` flag).
            content.push({ type: "text", text: textContent(n) });
            break;
          case "text": {
            // nested text may carry href/xref in element head
            const h = readElementHead(n);
            if (h.href) {
              const nested = this.inlineContent({ children: n.children || [] });
              const inner = nested.content.filter((r) => r.type !== "text" || r.text !== "");
              const text = inner.map((r) => r.text || "").join("").trim() || bodyText(n, h) || h.href;
              const link = { type: "link", text, href: h.href };
              const formatted = inner.some((r) => r.type !== "text" || r.weight || r.italic || r.underline || r.strike || r.sup || r.sub);
              if (formatted && inner.length) link.content = inner;
              content.push(link);
            } else if (h.xrefThreadId) {
              const text = bodyText(n, h);
              const run = { type: "ref", text, threadId: h.xrefThreadId };
              // footnote heuristic: superscript-only body that equals the thread id
              const onlySup = elChildren(n).length === 1 && elChildren(n)[0].local === "superscript";
              if (onlySup || (/^\d+$/.test(text.trim()) && text.trim() === String(h.xrefThreadId))) {
                run.kind = "footnoteMarker";
              }
              content.push(run);
              deferred.push(run);
            } else {
              walk(n.children, fmt);
            }
            break;
          }
          case "href":
            // bare href in head already handled
            break;
          default:
            // unknown inline — flatten text, preserve on last run if needed
            walk(n.children, fmt);
            break;
        }
      }
    };
    walk(el.children);
    // Trim leading/trailing whitespace-only runs from block boundaries
    while (content.length && content[0].type === "text" && !content[0].text.trim()) content.shift();
    while (content.length && content[content.length - 1].type === "text" && !content[content.length - 1].text.trim()) content.pop();
    if (!content.length) content.push({ type: "text", text: "" });
    return { content, deferred };
  }

  queueDeferred(runs) {
    for (const r of runs || []) this.pendingRefs.push(r);
  }

  registerThread(threadId, nodeId) {
    if (threadId == null) return;
    this.threadToId.set(Number(threadId), nodeId);
  }

  resolveRefs() {
    // Also scan all content for unresolved threadId fields
    const visitRuns = (runs) => {
      if (!Array.isArray(runs)) return;
      for (let i = 0; i < runs.length; i++) {
        const r = runs[i];
        if (!r || r.threadId == null) continue;
        const target = this.threadToId.get(Number(r.threadId));
        if (!target) {
          // leave as plain text
          runs[i] = { type: "text", text: r.text || "" };
          continue;
        }
        const targetNode = this.nodes.find((n) => n.id === target);
        if (r.kind === "footnoteMarker" || targetNode?.type === "footnote") {
          runs[i] = { type: "footnoteMarker", target };
        } else {
          runs[i] = { type: "ref", text: r.text || "", target };
        }
      }
    };
    for (const n of this.nodes) {
      if (n.content) visitRuns(n.content);
      if (n.caption) visitRuns(n.caption);
      if (n.type === "list" && Array.isArray(n.items)) n.items.forEach(visitRuns);
      if (n.type === "figure" && n.content?.content) visitRuns(n.content.content);
    }
  }

  applyPlacement(node, head) {
    if (!head.box) return;
    this.hasLocations = true;
    const [x0, y0, x1, y1] = head.box;
    node.placement = {
      mode: "fixed",
      page: this.currentPage,
      x: x0,
      y: y0,
      w: Math.max(0, x1 - x0),
      h: Math.max(0, y1 - y0),
    };
  }

  applyHeadExtras(node, head) {
    if (head.foreignCustom?.length || head.unknownHead?.length) {
      node.doclang = node.doclang || {};
      if (head.foreignCustom?.length) node.doclang.custom = head.foreignCustom;
      if (head.unknownHead?.length) node.doclang.head = head.unknownHead;
    }
    if (head.description && node.type === "image" && !node.alt) node.alt = head.description;
  }

  stageAsset(path, bytes) {
    const p = path.startsWith("assets/") || path.startsWith("pages/")
      ? (path.startsWith("pages/") ? `assets/${path.replace(/\//g, "_")}` : path)
      : `assets/${path.replace(/^.*\//, "")}`;
    // Keep pages as assets/pages_N.ext for non-page-image staging; full-bleed already handled
    if (path.startsWith("pages/")) {
      // For picture refs to page images — rare; store under assets/
      this.assets[p] = toU8(bytes);
      return p;
    }
    this.assets[path] = toU8(bytes);
    return path;
  }

  buildIndex() {
    const outline = [];
    for (const n of this.nodes) {
      if (n.type === "heading") {
        outline.push({
          nodeId: n.id,
          level: n.level || 1,
          title: (n.content || []).map((r) => r.text || "").join(""),
        });
      }
    }
    this.index.outline = outline;
    // entries may already be filled from fxd:index
  }

  coverageReport() {
    return {
      specVersion: this.specVersion,
      format: this.format,
      fxdNs: FXD_NS,
      mapped: { ...this.mapped },
      pageParts: Object.keys(this.pageParts).length,
      assetParts: Object.keys(this.assets).length,
      datasets: Object.keys(this.datasets).length,
      warnings: [...this.warnings],
      limits: IMPORT_LIMITS,
      supportedReadVersions: [...SUPPORTED_READ_VERSIONS],
    };
  }
}

// ---------------------------------------------------------------------------
 // Element head
 // ---------------------------------------------------------------------------

const HEAD_ELS = new Set([
  "label", "thread", "xref", "href", "layer", "location",
  "caption", "description", "summary", "custom",
]);

function isHeadEl(local) {
  return HEAD_ELS.has(local);
}

function readElementHead(el) {
  const head = {
    label: null,
    threadId: null,
    xrefThreadId: null,
    href: null,
    box: null,
    caption: null,
    description: null,
    summary: null,
    nodeId: null,
    fxdDataset: null,
    fxdIndex: false,
    fxdIndexEntries: [],
    foreignCustom: [],
    unknownHead: [],
  };
  const locs = [];
  for (const c of el.children || []) {
    if (!isEl(c)) {
      // text before first non-head means head is done — but locations etc. are only at start
      if (c.type === "text" && c.text.trim()) break;
      continue;
    }
    if (!isHeadEl(c.local)) break;
    switch (c.local) {
      case "label":
        head.label = c.attrs.value || textContent(c) || null;
        break;
      case "thread":
        head.threadId = Number(c.attrs.thread_id);
        break;
      case "xref":
        head.xrefThreadId = Number(c.attrs.thread_id);
        break;
      case "href":
        head.href = c.attrs.uri || null;
        break;
      case "location":
        locs.push(Number(c.attrs.value));
        break;
      case "caption":
        head.caption = textContent(c);
        break;
      case "description":
        head.description = textContent(c);
        break;
      case "summary":
        head.summary = textContent(c);
        break;
      case "custom":
        parseCustomHead(c, head);
        break;
      case "layer":
        break;
      default:
        head.unknownHead.push(serializeEl(c));
    }
  }
  if (locs.length >= 4) head.box = locs.slice(0, 4);
  return head;
}

function parseCustomHead(customEl, head) {
  for (const c of elChildren(customEl)) {
    const uri = nsUri(c);
    if (uri === FXD_NS || c.prefix === "fxd") {
      if (c.local === "node") head.nodeId = c.attrs.id || null;
      else if (c.local === "dataset") head.fxdDataset = parseFxdDataset(c);
      else if (c.local === "index") {
        head.fxdIndex = true;
        head.fxdIndexEntries = elChildren(c);
      } else if (c.local === "vector") {
        // ignore synthesized/omitted flags
      } else {
        head.foreignCustom.push(serializeEl(c));
      }
    } else {
      head.foreignCustom.push(serializeEl(c));
    }
  }
}

function parseFxdDataset(dsEl) {
  const id = dsEl.attrs.id || "dataset";
  const columns = [];
  const rows = [];
  for (const c of elChildren(dsEl)) {
    if (c.local === "column") {
      const col = {
        id: c.attrs.id,
        name: c.attrs.name || c.attrs.id,
        type: c.attrs.type || "text",
      };
      if (c.attrs.format) col.format = c.attrs.format;
      if (c.attrs.aggregate) col.aggregate = c.attrs.aggregate;
      columns.push(col);
    } else if (c.local === "row") {
      const row = {};
      for (const cell of elChildren(c)) {
        if (cell.local !== "cell") continue;
        const colId = cell.attrs.column;
        if (!colId) continue;
        const entry = {};
        if (cell.attrs.formula) {
          entry.formula = cell.attrs.formula;
          // Prefer live formula over the flattened display value from export.
        } else if (cell.attrs.value !== undefined) {
          const v = cell.attrs.value;
          entry.value = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(v) ? Number(v) : v;
        }
        if (cell.attrs.header === "row") entry.header = "row";
        row[colId] = entry;
      }
      rows.push(row);
    }
  }
  return { id, dataset: { columns, rows } };
}

function bodyText(el, head) {
  // text content excluding element-head children
  let out = "";
  let pastHead = false;
  for (const c of el.children || []) {
    if (!pastHead && isEl(c) && isHeadEl(c.local)) continue;
    pastHead = true;
    if (c.type === "text") out += c.text;
    else if (isEl(c)) out += textContent(c);
  }
  return out;
}

const OTSL_TOKENS = ["ched", "fcel", "ecel", "lcel", "ucel", "xcel", "rhed", "corn", "srow"];

function overlayOtslRich(ds, otsl) {
  if (!ds || !otsl) return;
  (otsl.rows || []).forEach((orow, ri) => {
    const row = ds.rows?.[ri];
    if (!row) return;
    (ds.columns || []).forEach((col, ci) => {
      const srcCol = otsl.columns?.[ci];
      const src = srcCol ? orow[srcCol.id] : null;
      if (!src) return;
      const dest = row[col.id] || (row[col.id] = {});
      if (src.content) dest.content = src.content;
      if (src.header === "row") dest.header = "row";
    });
  });
}

function cellRunsFromNodes(nodes) {
  const content = [];
  const walk = (list, fmt = {}) => {
    for (const n of list || []) {
      if (n.type === "text") {
        if (n.text) content.push({ type: "text", text: n.text, ...fmt });
        continue;
      }
      if (!isEl(n) || isHeadEl(n.local)) continue;
      switch (n.local) {
        case "bold": walk(n.children, { ...fmt, weight: 700 }); break;
        case "italic": walk(n.children, { ...fmt, italic: true }); break;
        case "underline": walk(n.children, { ...fmt, underline: true }); break;
        case "strikethrough": walk(n.children, { ...fmt, strike: true }); break;
        case "superscript": walk(n.children, { ...fmt, sup: true }); break;
        case "subscript": walk(n.children, { ...fmt, sub: true }); break;
        case "content": walk(n.children, fmt); break;
        case "picture": {
          const h = readElementHead(n);
          const srcEl = (n.children || []).find((c) => isEl(c) && c.local === "src");
          const uri = srcEl?.attrs?.uri || "";
          if (uri) content.push({ type: "image", src: uri, alt: h.description || "image" });
          else if (h.description) content.push({ type: "text", text: h.description });
          break;
        }
        case "text": {
          const h = readElementHead(n);
          if (h.href) {
            const before = content.length;
            walk(n.children, fmt);
            const inner = content.splice(before).filter((r) => r.type !== "text" || r.text !== "");
            const text = inner.map((r) => r.text || "").join("").trim() || h.href;
            const link = { type: "link", text, href: h.href };
            const formatted = inner.some((r) => r.type !== "text" || r.weight || r.italic || r.underline || r.strike || r.sup || r.sub);
            if (formatted && inner.length) link.content = inner;
            content.push(link);
          } else walk(n.children, fmt);
          break;
        }
        default:
          walk(n.children, fmt);
      }
    }
  };
  walk(nodes);
  return content.filter((r) => !(r.type === "text" && r.text === ""));
}

function runsAreRich(runs) {
  return runs.some((r) => r.type === "link" || r.type === "image" || (r.type === "text" && (r.weight || r.italic || r.underline || r.strike || r.sup || r.sub)));
}

function otslToDataset(tableEl) {
  const cells = [];
  let row = [];
  let headers = null;
  const pushRow = () => {
    if (!row.length) return;
    if (!headers) headers = row.map((t, i) => ({ id: `c${i}`, name: t || `Column ${i + 1}`, type: "text" }));
    else {
      const obj = {};
      headers.forEach((h, i) => {
        obj[h.id] = { value: row[i] ?? "" };
      });
      cells.push(obj);
    }
    row = [];
  };
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (!isEl(n)) {
        if (n.type === "text" && row.length) {
          // append text to last cell started
        }
        continue;
      }
      if (isHeadEl(n.local)) continue;
      if (OTSL_TOKENS.includes(n.local)) {
        // cell token — following text/elements until next token belong to this cell
        row.push("");
        continue;
      }
      if (n.local === "nl") {
        // fill last cell text accumulated via adjacent text — handled below
        // Actually text between tokens was not captured; fix with sequential scan
        pushRow();
        continue;
      }
    }
  };
  // Better sequential scan
  headers = null;
  row = [];
  let mode = "header"; // first row = headers
  const seq = tableEl.children || [];
  let i = 0;
  while (i < seq.length) {
    const n = seq[i];
    if (!isEl(n)) { i++; continue; }
    if (isHeadEl(n.local)) { i++; continue; }
    if (OTSL_TOKENS.includes(n.local)) {
      const token = n.local;
      i++;
      const gathered = [];
      let cellText = "";
      while (i < seq.length) {
        const m = seq[i];
        if (isEl(m) && (OTSL_TOKENS.includes(m.local) || m.local === "nl" || isHeadEl(m.local))) break;
        gathered.push(m);
        if (m.type === "text") cellText += m.text;
        else if (isEl(m)) cellText += textContent(m);
        i++;
      }
      const entry = { text: cellText.trim() };
      if (token === "rhed") entry.header = "row";
      const runs = cellRunsFromNodes(gathered);
      if (runsAreRich(runs)) entry.content = runs;
      row.push(entry);
      continue;
    }
    if (n.local === "nl") {
      if (mode === "header") {
        headers = row.map((t, idx) => ({
          id: slugId(t.text) || `c${idx}`,
          name: t.text || `Column ${idx + 1}`,
          type: "text",
        }));
        // dedupe ids
        const seen = new Set();
        for (const h of headers) {
          let id = h.id;
          let n = 2;
          while (seen.has(id)) id = `${h.id}${n++}`;
          seen.add(id);
          h.id = id;
        }
        mode = "body";
        row = [];
      } else {
        cells.push(otslRow(headers, row));
        row = [];
      }
      i++;
      continue;
    }
    i++;
  }
  if (row.length && mode === "body" && headers) cells.push(otslRow(headers, row));
  return { columns: headers || [{ id: "c0", name: "Column 1", type: "text" }], rows: cells };
}

function otslRow(headers, row) {
  const obj = {};
  (headers || []).forEach((h, idx) => {
    const cell = row[idx];
    const entry = { value: cell?.text ?? "" };
    if (cell?.header === "row") entry.header = "row";
    if (cell?.content) entry.content = cell.content;
    obj[h.id] = entry;
  });
  return obj;
}

function slugId(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 32);
}

function toU8(buf) {
  if (buf instanceof Uint8Array) return buf;
  return new Uint8Array(buf);
}

// Packing to .fxd bytes lives in ./doclang-to-fxd-pack.mjs (Node-only; pulls in fxd-writer).
