// HTML -> FXD model using the DOM (browser DOMParser, or jsdom's in tests).
//
// Block mapping mirrors pandoc/fxd-writer.lua: headings, paragraphs, lists (nested
// lists are flattened into the parent list), <pre> code blocks, tables (as typed
// datasets), <hr>. Containers (div, section, blockquote, figure, ...) are flattened.
// Additions over the Pandoc path: data: URI images become content-addressed image
// assets. http(s) images are embedded only when the caller passes fetchImage
// (Address does; opening a local HTML file does not). Scripts stay skipped, and
// mammoth-style footnotes (#footnote-N) become real footnote nodes.

import {
  ModelBuilder, textRun, normalizeRuns, trimRuns, plainText, tableFromGrid,
  decodeDataUri, imageExtForMime,
} from "./model.mjs";

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "HEAD", "NOSCRIPT", "TEMPLATE", "TITLE", "META", "LINK", "IFRAME", "OBJECT", "EMBED", "CANVAS"]);
const INLINE_TAGS = new Set([
  "A", "ABBR", "ACRONYM", "B", "BDI", "BDO", "BIG", "BR", "CITE", "CODE", "DATA", "DEL", "DFN", "EM", "FONT",
  "I", "IMG", "INS", "KBD", "LABEL", "MARK", "Q", "S", "SAMP", "SMALL", "SPAN", "STRIKE", "STRONG", "SUB", "SUP",
  "TIME", "TT", "U", "VAR", "WBR",
]);

const collapse = (s) => s.replace(/[ \t\r\n\f]+/g, " ");

/** A real hyperlink, not a script URL. javascript:, vbscript: and data: stay unlinked. */
function isKeptHref(href) {
  const h = String(href || "").trim();
  if (!h) return false;
  return !/^\s*(javascript|vbscript|data):/i.test(h);
}

function cellHasLinkOrImage(cell) {
  if (cell.querySelector("img[src]")) return true;
  for (const a of cell.querySelectorAll("a[href]")) {
    if (isKeptHref(a.getAttribute("href"))) return true;
  }
  return false;
}

const RASTER_MIME = {
  "image/png": "image/png",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/gif": "image/gif",
  "image/webp": "image/webp",
};

function rasterMagicOk(bytes, mime) {
  const b = bytes;
  if (!b || b.length < 12) return false;
  if (mime === "image/gif") return b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
  if (mime === "image/png") return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  if (mime === "image/jpeg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === "image/webp") return b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  return false;
}

function absoluteHttpUrl(src, pageUrl) {
  try {
    const u = new URL(src, pageUrl || undefined);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.href;
  } catch {
    return "";
  }
}

/**
 * Embed http(s) images when the caller supplies fetchImage (Address does; a local
 * HTML file does not, so opening a file still cannot contact another server).
 * The map is keyed by the raw src attribute, which is what imageInline looks up.
 */
async function embedFetchedImages(doc, builder, assetMap, opts) {
  if (typeof opts.fetchImage !== "function") return;
  const pending = [];
  const seen = new Set();
  for (const img of doc.querySelectorAll("img[src]")) {
    const src = img.getAttribute("src") || "";
    if (!src || src.startsWith("data:") || assetMap.has(src) || seen.has(src)) continue;
    const abs = absoluteHttpUrl(src, opts.pageUrl);
    if (!abs) continue;
    seen.add(src);
    pending.push({ src, abs });
  }
  const fetched = await Promise.all(pending.map(async (job) => {
    try { return { ...job, got: await opts.fetchImage(job.abs) }; }
    catch { return { ...job, got: null }; }
  }));
  for (const job of fetched) {
    const got = job.got;
    const bytes = got && got.bytes;
    const mime = RASTER_MIME[String(got && got.mime || "").toLowerCase()];
    if (!mime || !bytes || !bytes.length || !rasterMagicOk(bytes, mime)) continue;
    const ext = imageExtForMime(mime);
    if (!ext) continue;
    assetMap.set(job.src, await builder.asset(bytes, ext));
  }
}

function parseStyleAttr(el) {
  const css = el.getAttribute?.("style");
  if (!css) return {};
  const out = {};
  for (const decl of css.split(";")) {
    const [k, v] = decl.split(":").map((x) => (x || "").trim().toLowerCase());
    if (!k || !v) continue;
    if (k === "font-weight" && (v === "bold" || v === "bolder" || Number(v) >= 600)) out.weight = 700;
    else if (k === "font-style" && (v === "italic" || v === "oblique")) out.italic = true;
    else if (k === "text-decoration" || k === "text-decoration-line") {
      if (v.includes("underline")) out.underline = true;
      if (v.includes("line-through")) out.strike = true;
    } else if (k === "color" && /^#[0-9a-f]{3,8}$/.test(v)) out.color = v;
  }
  return out;
}

/** Marker object that the paragraph flusher turns into a block-level image node. */
const imageMarker = (path, alt) => ({ __image: path, alt });

class HtmlConverter {
  constructor(builder, opts, assetMap, notes) {
    this.b = builder;
    this.opts = opts;
    this.assetMap = assetMap; // data URI -> assets/ path
    this.notes = notes; // note element id -> <li>
  }

  // ----- inline -----------------------------------------------------------

  inlineNode(node, style) {
    if (node.nodeType === 3) {
      const t = collapse(node.nodeValue || "");
      return t ? [textRun(t, style)] : [];
    }
    if (node.nodeType !== 1) return [];
    return this.inlineElement(node, style);
  }

  inlineChildren(el, style) {
    const out = [];
    for (const c of el.childNodes) out.push(...this.inlineNode(c, style));
    return out;
  }

  inlineElement(el, style) {
    const tag = el.tagName;
    if (SKIP_TAGS.has(tag)) return [];
    let st = { ...style, ...parseStyleAttr(el) };
    switch (tag) {
      case "B": case "STRONG": st = { ...st, weight: 700 }; break;
      case "I": case "EM": case "CITE": case "DFN": case "VAR": st = { ...st, italic: true }; break;
      case "U": case "INS": st = { ...st, underline: true }; break;
      case "S": case "STRIKE": case "DEL": st = { ...st, strike: true }; break;
      case "SUB": st = { ...st, sub: true }; break;
      case "SUP": st = { ...st, sup: true }; break;
      case "CODE": case "KBD": case "SAMP": case "TT": st = { ...st, code: true }; break;
      case "BR": return [{ type: "break" }];
      case "WBR": return [];
      case "IMG": return this.imageInline(el);
      case "A": return this.anchor(el, st);
      default: break;
    }
    // a sup that only wraps a footnote reference becomes the marker itself
    if (tag === "SUP") {
      const a = el.querySelector?.("a[href^='#footnote-'], a[href^='#endnote-']");
      if (a && collapse(el.textContent || "").trim().length <= 6) return this.anchor(a, style);
    }
    return this.inlineChildren(el, st);
  }

  anchor(el, st) {
    const href = (el.getAttribute("href") || "").trim();
    const noteId = href.startsWith("#") ? href.slice(1) : null;
    if (noteId && /^(footnote|endnote)-\d+$/.test(noteId) && this.notes.has(noteId)) {
      return [this.b.footnote(this.noteRuns(this.notes.get(noteId)))];
    }
    const inner = trimRuns(this.inlineChildren(el, st).filter((r) => !r.__image));
    if (!href || /^\s*(javascript|vbscript|data):/i.test(href)) return inner;
    if (href.startsWith("#") && !el.textContent?.trim()) return [];
    const text = plainText(inner);
    if (!text) return [];
    const link = { type: "link", text, href };
    // Keep bold/italic inside the link. A link run's `text` is only the plain fallback.
    if (inner.some((r) => r.type !== "text" || r.weight || r.italic || r.underline || r.strike || r.code || r.sup || r.sub || r.color)) {
      link.content = inner;
    }
    return [link];
  }

  noteRuns(li) {
    const clone = li.cloneNode(true);
    for (const back of clone.querySelectorAll("a[href^='#footnote-ref-'], a[href^='#endnote-ref-']")) back.remove();
    const parts = [];
    const blocks = [...clone.children].filter((c) => /^(P|DIV)$/.test(c.tagName));
    if (blocks.length) blocks.forEach((p, i) => { if (i) parts.push(textRun(" ")); parts.push(...this.inlineChildren(p, {})); });
    else parts.push(...this.inlineChildren(clone, {}));
    return trimRuns(parts);
  }

  imageInline(el) {
    const src = el.getAttribute("src") || "";
    const alt = el.getAttribute("alt") || "";
    const asset = this.assetMap.get(src);
    if (asset) return [imageMarker(asset, alt)];
    return alt ? [textRun(alt)] : [];
  }

  /** Inline runs for a table cell, with embedded images as real image runs. */
  cellRuns(cell) {
    return this.inlineChildren(cell, {}).map((r) => (
      r.__image ? { type: "image", src: r.__image, alt: r.alt || "image" } : r
    ));
  }

  // ----- blocks -----------------------------------------------------------

  flushInline(runs) {
    let cur = [];
    const emit = () => { if (cur.length) this.b.paragraph(cur); cur = []; };
    for (const r of runs) {
      if (r.__image) { emit(); this.b.image(r.__image, r.alt); } else cur.push(r);
    }
    emit();
  }

  /** Walk a container's children, grouping loose inline content into paragraphs. */
  blockChildren(parent) {
    let inline = [];
    const flush = () => { if (inline.length) { this.flushInline(inline); inline = []; } };
    for (const c of parent.childNodes) {
      if (c.nodeType === 3) { inline.push(...this.inlineNode(c, {})); continue; }
      if (c.nodeType !== 1) continue;
      if (SKIP_TAGS.has(c.tagName)) continue;
      if (INLINE_TAGS.has(c.tagName)) { inline.push(...this.inlineElement(c, {})); continue; }
      flush();
      this.block(c);
    }
    flush();
  }

  block(el) {
    const tag = el.tagName;
    const hm = /^H([1-6])$/.exec(tag);
    if (hm) {
      const runs = this.inlineChildren(el, {});
      const idAttr = el.getAttribute("id");
      const hOpts = this.opts.autoHeadingIds ? { autoId: true } : (idAttr ? { id: idAttr } : {});
      // headings cannot contain block images; flatten markers into nothing
      this.b.heading(Number(hm[1]), runs.filter((r) => !r.__image), hOpts);
      return;
    }
    switch (tag) {
      case "P": case "LI": case "DT": case "DD": case "SUMMARY": case "FIGCAPTION": case "ADDRESS":
        this.flushInline(this.inlineChildren(el, {}));
        return;
      case "UL": case "OL": {
        const { items } = this.listItems(el);
        if (items.length) this.b.list(items, tag === "OL");
        return;
      }
      case "PRE": {
        const code = el.querySelector("code");
        const cls = (code?.getAttribute("class") || el.getAttribute("class") || "");
        const lm = /(?:language|lang)-([\w+#-]+)/.exec(cls);
        // Word code blocks arrive as <pre>line<br>line</pre>: keep the line breaks
        const flat = el.cloneNode(true);
        for (const br of flat.querySelectorAll("br")) br.replaceWith(flat.ownerDocument.createTextNode("\n"));
        this.b.codeblock((flat.textContent || "").replace(/^\n/, ""), lm ? lm[1] : "");
        return;
      }
      case "TABLE": this.table(el); return;
      case "HR": this.b.rule(); return;
      case "IMG": this.flushInline(this.imageInline(el)); return;
      case "BR": return;
      default:
        this.blockChildren(el);
    }
  }

  listItems(list) {
    const items = [];
    for (const li of list.children) {
      if (li.tagName !== "LI") continue;
      let runs = [];
      const nested = [];
      for (const c of li.childNodes) {
        if (c.nodeType === 1 && (c.tagName === "UL" || c.tagName === "OL")) {
          nested.push(...this.listItems(c).items);
        } else if (c.nodeType === 1 && /^(P|DIV|BLOCKQUOTE)$/.test(c.tagName)) {
          const inner = this.inlineChildren(c, {});
          if (plainText(inner).trim() === "") continue;
          if (runs.length) runs.push(textRun(" "));
          runs.push(...inner);
        } else {
          runs.push(...this.inlineNode(c, {}));
        }
      }
      runs = trimRuns(runs.filter((r) => !r.__image));
      items.push(runs);
      items.push(...nested);
    }
    return { items };
  }

  table(el) {
    const cellText = (c) => collapse(c.textContent || "").trim();
    const rows = [...el.querySelectorAll("tr")].filter((tr) => tr.closest("table") === el);
    if (!rows.length) return;
    const grid = rows.map((tr) => ({
      cells: [...tr.children].filter((c) => c.tagName === "TH" || c.tagName === "TD"),
      inHead: !!tr.closest("thead"),
    }));
    let header = [];
    let body = grid;
    const first = grid[0];
    if (first && (first.inHead || (first.cells.length && first.cells.every((c) => c.tagName === "TH")))) {
      header = first.cells;
      body = grid.slice(1);
    }
    // A plain grid stays a dataset. Cells that hold links or images cannot: dataset
    // values are literal strings, so those cells used to lose both.
    if (grid.some((row) => row.cells.some((c) => cellHasLinkOrImage(c)))) {
      this.richTable(header, body, el);
      return;
    }
    const headerText = header.map(cellText);
    const { columns, rows: outRows } = tableFromGrid(headerText, body.map((r) => r.cells.map(cellText)));
    if (!columns.length) return;
    const cap = el.querySelector("caption");
    this.b.table({
      columns, rows: outRows,
      caption: cap ? trimRuns(this.inlineChildren(cap, {})) : [],
    });
  }

  richTable(header, body, el) {
    const plainOf = (runs) => collapse(runs.map((r) => (
      r.type === "image" ? (r.alt || "") : r.type === "break" ? " " : (r.text || "")
    )).join("")).trim();
    const rich = (runs) => runs.some((r) => (
      r.type === "link" || r.type === "image"
      || (r.type === "text" && (r.weight || r.italic || r.underline || r.strike || r.code || r.sup || r.sub || r.color))
    ));
    const headerText = header.map((c) => plainOf(this.cellRuns(c)));
    const bodyCells = body.map((row) => row.cells.map((c) => ({
      runs: this.cellRuns(c),
      rowHeader: c.tagName === "TH",
    })));
    const { columns } = tableFromGrid(headerText, bodyCells.map((row) => row.map((c) => plainOf(c.runs))));
    if (!columns.length) return;
    const rows = bodyCells.map((row) => {
      const out = {};
      columns.forEach((col, i) => {
        const cell = row[i];
        if (!cell || (!cell.runs.length && !cell.rowHeader)) return;
        const valueText = plainOf(cell.runs);
        if (valueText === "" && !cell.runs.some((r) => r.type === "image")) return;
        let value = valueText;
        if (col.type === "number" && valueText !== "") {
          const n = Number(valueText.replace(/,/g, ""));
          if (Number.isFinite(n)) value = n;
        }
        const stored = { value };
        if (cell.rowHeader) stored.header = "row";
        if (rich(cell.runs)) stored.content = cell.runs;
        out[col.id] = stored;
      });
      return out;
    }).filter((row) => Object.keys(row).length);
    const cap = [...el.children].find((c) => c.tagName === "CAPTION");
    this.b.table({
      columns,
      rows,
      caption: cap ? trimRuns(this.inlineChildren(cap, {})) : [],
    });
  }
}

/** Collect footnote/endnote list items so references can be inlined as footnote nodes. */
function collectNotes(doc) {
  const notes = new Map();
  for (const li of doc.querySelectorAll("li[id^='footnote-'], li[id^='endnote-']")) {
    const id = li.getAttribute("id");
    if (/^(footnote|endnote)-\d+$/.test(id)) notes.set(id, li);
  }
  return notes;
}

function removeNoteLists(doc, notes) {
  for (const li of notes.values()) {
    const list = li.parentElement;
    if (list && [...list.children].every((c) => notes.has(c.getAttribute("id") || ""))) list.remove();
    else li.remove();
  }
}

/**
 * Convert a parsed HTML Document to an FXD model.
 * @param {Document} doc
 * @param {{ filename?:string, title?:string, autoHeadingIds?:boolean, language?:string, generator?:string, pageUrl?:string, fetchImage?:(url:string)=>Promise<{mime:string,bytes:Uint8Array}|null> }} [opts]
 */
export async function domToModel(doc, opts = {}) {
  const b = new ModelBuilder({ generator: opts.generator || "fxd-browser-html/0.1" });

  // embed data: URI images as content-addressed assets, then any http(s) images
  // the caller has agreed to fetch (Address). Local HTML never passes fetchImage.
  const assetMap = new Map();
  for (const img of doc.querySelectorAll("img[src^='data:']")) {
    const src = img.getAttribute("src");
    if (assetMap.has(src)) continue;
    const dec = decodeDataUri(src);
    const ext = dec && imageExtForMime(dec.mime);
    if (dec && ext && dec.bytes.length) assetMap.set(src, await b.asset(dec.bytes, ext));
  }
  await embedFetchedImages(doc, b, assetMap, opts);

  const notes = collectNotes(doc);
  const conv = new HtmlConverter(b, opts, assetMap, notes);
  // Note bodies are read from the detached <li> elements; the lists leave the body flow.
  removeNoteLists(doc, notes);
  const body = doc.body || doc.documentElement;
  conv.blockChildren(body);

  const docTitle = (doc.querySelector("title")?.textContent || "").trim();
  const firstHeading = b.nodes.find((n) => n.type === "heading");
  const stem = opts.filename ? opts.filename.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "") : "";
  const authorMeta = doc.querySelector("meta[name='author' i]")?.getAttribute("content");
  const title = opts.title || docTitle || (firstHeading ? plainText(firstHeading.content) : "") || stem || "Untitled";
  return b.build({
    title,
    authors: authorMeta ? [authorMeta] : [],
    language: doc.documentElement?.getAttribute("lang") || opts.language || "en",
  });
}

/**
 * Convert an HTML string to an FXD model.
 * @param {string} html
 * @param {{ DOMParser?: typeof DOMParser } & Parameters<typeof domToModel>[1]} [opts]
 */
export async function htmlToModel(html, opts = {}) {
  const DP = opts.DOMParser || globalThis.DOMParser;
  if (!DP) throw new Error("htmlToModel needs a DOMParser (pass opts.DOMParser outside a browser)");
  const doc = new DP().parseFromString(String(html ?? ""), "text/html");
  return domToModel(doc, opts);
}

export { normalizeRuns };
