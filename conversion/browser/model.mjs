// Browser-safe FXD model builder (no node:* imports, no DOM).
//
// In-browser converters (Markdown, HTML, DOCX, PDF) build their output with
// ModelBuilder and return a plain "model":
//
//   { document, datasets, assets }
//     document : the FXD document body (model/document.json shape, no datasets)
//     datasets : { key: { columns, rows } }
//     assets   : { "assets/<sha256-16>.<ext>": Uint8Array }
//
// The reader feeds a model through its own client-side packer (crypto.subtle) so
// integrity hashing, index derivation and layout caching are identical to a
// server-produced file. Node tests pack the same model with writer/fxd-writer.mjs
// (see modelToFxd in conversion/browser/pack-node.mjs) which also schema-validates it.
//
// Node ids mirror pandoc/fxd-writer.lua ("p_1", "ul_2", ...); headings take a
// Pandoc-style auto identifier ("executive-summary") when one is available.

export const FXD_VERSION = "1.0";
export const ENGINE_VERSION = "0.1.0";

// ---------------------------------------------------------------------------
// Inline run helpers
// ---------------------------------------------------------------------------

const STYLE_KEYS = ["weight", "italic", "underline", "strike", "sub", "sup", "color", "code"];

export const textRun = (text, style = {}) => {
  const run = { type: "text", text: String(text) };
  for (const k of STYLE_KEYS) if (style[k] !== undefined && style[k] !== false) run[k] = style[k];
  return run;
};

function sameStyle(a, b) {
  return STYLE_KEYS.every((k) => a[k] === b[k]);
}

/**
 * Merge adjacent text runs that share a style, drop empty text, and keep other run
 * kinds (link/ref/footnoteMarker/math/break) as they are.
 */
export function normalizeRuns(runs) {
  const out = [];
  for (const r of runs || []) {
    if (!r) continue;
    if (r.type === "text") {
      if (r.text === "") continue;
      const last = out[out.length - 1];
      if (last && last.type === "text" && sameStyle(last, r)) last.text += r.text;
      else out.push({ ...r });
    } else if (r.type === "link") {
      if (r.text === "" && !r.href) continue;
      const last = out[out.length - 1];
      if (last && last.type === "link" && last.href === r.href) last.text += r.text;
      else out.push({ ...r });
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

/** Trim leading/trailing whitespace of a run list (in place on a copy). */
export function trimRuns(runs) {
  const out = normalizeRuns(runs);
  while (out.length && out[0].type === "break") out.shift();
  while (out.length && out[out.length - 1].type === "break") out.pop();
  const first = out[0];
  if (first && first.type === "text") first.text = first.text.replace(/^\s+/, "");
  const last = out[out.length - 1];
  if (last && last.type === "text") last.text = last.text.replace(/\s+$/, "");
  return out.filter((r) => !(r.type === "text" && r.text === ""));
}

export function plainText(runs) {
  if (!Array.isArray(runs)) return "";
  return runs.map((r) => (r.type === "break" ? " " : r.text || "")).join("");
}

// ---------------------------------------------------------------------------
// Binary / hashing helpers (work in browsers and Node >= 20)
// ---------------------------------------------------------------------------

export async function sha256hex(bytes) {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function base64ToBytes(b64) {
  const bin = globalThis.atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Decode a data: URI to { mime, bytes } (base64 or percent-encoded). Returns null if malformed. */
export function decodeDataUri(uri) {
  const m = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/is.exec(String(uri || "").trim());
  if (!m) return null;
  const mime = (m[1] || "text/plain").toLowerCase();
  const isB64 = /;base64/i.test(m[2]);
  try {
    if (isB64) return { mime, bytes: base64ToBytes(m[3].replace(/\s+/g, "")) };
    return { mime, bytes: new TextEncoder().encode(decodeURIComponent(m[3])) };
  } catch {
    return null;
  }
}

const IMAGE_EXT = {
  "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/gif": "gif",
  "image/webp": "webp", "image/svg+xml": "svg",
};
export const imageExtForMime = (mime) => IMAGE_EXT[String(mime).toLowerCase()] || null;

// ---------------------------------------------------------------------------
// Pandoc-compatible auto identifiers
// ---------------------------------------------------------------------------

/** Pandoc's `auto_identifiers`: "1. Executive Summary" -> "executive-summary". */
export function pandocIdentifier(text) {
  let s = String(text || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  s = s.replace(/[^\p{L}\p{N}_\-.\s]/gu, "").trim().toLowerCase().replace(/\s+/g, "-");
  s = s.replace(/^[^\p{L}]+/u, "");
  return s || "section";
}

// ---------------------------------------------------------------------------
// ModelBuilder
// ---------------------------------------------------------------------------

export class ModelBuilder {
  /**
   * @param {{ title?:string, authors?:string[], language?:string, generator?:string,
   *   page?:object, profile?:string, meta?:object, styles?:object }} opts
   */
  constructor(opts = {}) {
    this.opts = opts;
    this.nodes = [];
    this.datasets = {};
    this.assets = {};
    this.footnotes = [];
    this.usedIds = new Set();
    this.counter = 0;
    this.styles = opts.styles || { tokens: {}, typeScale: {} };
  }

  /** Document-unique id like "p_3". */
  newId(prefix = "n") {
    let id;
    do { id = `${prefix}_${++this.counter}`; } while (this.usedIds.has(id));
    this.usedIds.add(id);
    return id;
  }

  /** Use `preferred` when free (e.g. a Pandoc-style heading slug), else suffix -1, -2, ... */
  claimId(preferred, fallbackPrefix = "n") {
    if (!preferred) return this.newId(fallbackPrefix);
    let id = preferred;
    for (let i = 1; this.usedIds.has(id); i++) id = `${preferred}-${i}`;
    this.usedIds.add(id);
    return id;
  }

  /** Node of any type; assigns an id when missing. */
  push(node, prefix) {
    if (!node.id) node.id = this.newId(prefix || node.type);
    else this.usedIds.add(node.id);
    this.nodes.push(node);
    return node.id;
  }

  heading(level, runs, opts = {}) {
    const content = trimRuns(runs);
    const id = opts.id
      ? this.claimId(opts.id, "h")
      : opts.autoId
        ? this.claimId(pandocIdentifier(plainText(content)), "h")
        : this.newId("h");
    return this.push({
      id, type: "heading", level: Math.min(6, Math.max(1, level | 0 || 1)), content,
      ...(opts.align ? { align: opts.align } : {}),
    });
  }

  paragraph(runs, extra = {}) {
    const content = trimRuns(runs);
    if (!content.length) return null;
    return this.push({ id: this.newId("p"), type: "paragraph", content, ...extra });
  }

  codeblock(text, lang) {
    return this.push({
      id: this.newId("cb"), type: "codeblock",
      text: String(text).replace(/\n$/, ""),
      ...(lang ? { lang } : {}),
    });
  }

  list(items, ordered = false) {
    const clean = items.map((it) => trimRuns(it));
    if (!clean.length) return null;
    return this.push({ id: this.newId("ul"), type: "list", ordered: !!ordered, items: clean });
  }

  /** Horizontal rule: a marker paragraph the reader renders as <hr>. */
  rule() {
    return this.push({
      id: this.newId("hr"), type: "paragraph", align: "center",
      content: [{ type: "text", text: "---" }],
    });
  }

  /**
   * @param {{ columns:{id:string,name:string,type:string}[], rows:object[], caption?:object[] }} t
   */
  table(t) {
    const key = this.newId("ds");
    this.datasets[key] = { columns: t.columns, rows: t.rows };
    return this.push({
      id: this.newId("tbl"), type: "table", dataset: key,
      ...(t.caption && t.caption.length ? { caption: t.caption } : {}),
    });
  }

  /** Footnote bodies are appended after the document body in build(). Returns the marker run. */
  footnote(runs) {
    const id = this.newId("fn");
    this.footnotes.push({ id, type: "footnote", content: trimRuns(runs) });
    return { type: "footnoteMarker", target: id };
  }

  /** Register a binary asset (content-addressed); returns its `assets/...` path. */
  async asset(bytes, ext) {
    const hash = (await sha256hex(bytes)).slice(0, 16);
    const path = `assets/${hash}.${ext}`;
    if (!this.assets[path]) this.assets[path] = bytes;
    return path;
  }

  image(src, alt, extra = {}) {
    return this.push({
      id: this.newId("img"), type: "image", src, alt: alt || "image", ...extra,
    });
  }

  /** Assemble the final model. */
  build(overrides = {}) {
    const now = new Date().toISOString();
    const o = this.opts;
    const meta = {
      title: overrides.title || o.title || "Untitled",
      language: overrides.language || o.language || "en",
      generator: o.generator || "fxd-browser-convert/0.1",
      created: now,
      modified: now,
      authors: overrides.authors || o.authors || [],
      ...(o.meta || {}),
      ...(overrides.meta || {}),
    };
    const document = {
      version: FXD_VERSION,
      profile: o.profile || "FXD-Core",
      engine: ENGINE_VERSION,
      meta,
      page: o.page || {
        width: 612, height: 792, unit: "pt",
        margins: { top: 72, right: 72, bottom: 72, left: 72 },
      },
      styles: this.styles,
      nodes: [...this.nodes, ...this.footnotes],
    };
    return { document, datasets: this.datasets, assets: this.assets };
  }
}

/** Number-like detection used when inferring table column types. */
export function parseNumeric(s) {
  const t = String(s).trim().replace(/,(?=\d{3}(\D|$))/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/**
 * Build table columns + rows from a header row and body rows of plain strings.
 * Columns whose body cells are all numeric become `number` columns with numeric values.
 */
export function tableFromGrid(header, body) {
  const n = Math.max(header.length, ...body.map((r) => r.length), 0);
  const columns = [];
  for (let i = 0; i < n; i++) {
    const cells = body.map((r) => (r[i] ?? "").trim());
    const nonEmpty = cells.filter((c) => c !== "");
    const numeric = nonEmpty.length > 0 && nonEmpty.every((c) => parseNumeric(c) !== null);
    columns.push({
      id: `c${i + 1}`,
      name: (header[i] ?? "").trim() || `Col ${i + 1}`,
      type: numeric ? "number" : "text",
    });
  }
  const rows = body.map((r) => {
    const row = {};
    columns.forEach((c, i) => {
      const raw = (r[i] ?? "").trim();
      if (raw === "") return;
      row[c.id] = { value: c.type === "number" ? parseNumeric(raw) : raw };
    });
    return row;
  }).filter((row) => Object.keys(row).length > 0);
  return { columns, rows };
}
