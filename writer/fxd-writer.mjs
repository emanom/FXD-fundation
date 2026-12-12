// fxd-writer.mjs
// Builds FXD-Core documents and packages them into the .fxd zip container.
//
// Pipeline:
//   builder API  ->  semantic model (validates against fxd-core.schema.json)
//                ->  derived index (outline from headings, back-of-book entries)
//                ->  resolved table values (via the formula engine)
//                ->  zip container (manifest + model + datasets + index + assets)
//
// The container layout matches the format plan:
//   document.fxd (zip)
//   ├── manifest.json
//   ├── model/document.json        (body nodes, meta, styles, page)
//   ├── model/data/<dataset>.json  (each dataset split out for streaming)
//   ├── index/outline.json
//   ├── index/entries.json
//   └── assets/...                 (content-addressed)

import JSZip from "jszip";
import { createHash } from "node:crypto";
import { Workbook } from "../engine/fxd-formula-engine.mjs";
import { layoutDocument } from "../layout/fxd-layout.mjs";
import { encodeLayoutCache, decodeLayoutCache, LAYOUT_CACHE_PATH } from "../layout/layout-cache.mjs";
import { flattenNodes, walkNodes, hasTablesProfile } from "./node-utils.mjs";
import { indexTermsForNode } from "./index-derive.mjs";

export { LAYOUT_CACHE_PATH };

const FORMAT_VERSION = "1.0";
const ENGINE_VERSION = "0.1.0";

// Current time, unless SOURCE_DATE_EPOCH (seconds) pins it for reproducible builds.
function nowISO() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  if (epoch && /^\d+$/.test(epoch)) return new Date(Number(epoch) * 1000).toISOString();
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// ID generation — stable, short, document-unique.
// ---------------------------------------------------------------------------
function makeIdGen() {
  const seen = new Set();
  let counter = 0;
  return (prefix = "n") => {
    let id;
    do { id = `${prefix}_${(counter++).toString(36)}`; } while (seen.has(id));
    seen.add(id);
    return id;
  };
}

// ---------------------------------------------------------------------------
// Inline run helpers — small constructors so callers don't hand-write objects.
// ---------------------------------------------------------------------------
export const text = (t, opts = {}) => ({ type: "text", text: t, ...opts });
export const link = (t, href) => ({ type: "link", text: t, href });
export const ref = (target, t) => (t ? { type: "ref", text: t, target } : { type: "ref", target });
export const fnMarker = (target) => ({ type: "footnoteMarker", target });
export const math = (tex) => ({ type: "math", tex });
export const inlineImage = (src, alt, opts = {}) => ({ type: "image", src, alt, ...opts });

// Normalize a string or run-array into a runs array.
function runs(content) {
  if (typeof content === "string") return [text(content)];
  if (Array.isArray(content)) return content.map((r) => (typeof r === "string" ? text(r) : r));
  return [content];
}

// ---------------------------------------------------------------------------
// Document builder
// ---------------------------------------------------------------------------
export class FxdDocument {
  constructor(opts = {}) {
    this.genId = makeIdGen();
    this.doc = {
      version: FORMAT_VERSION,
      profile: opts.profile || "FXD-Core",
      engine: ENGINE_VERSION,
      meta: {
        title: opts.title || "Untitled",
        authors: opts.authors || [],
        language: opts.language || "en-AU",
        created: opts.created || nowISO(),
        modified: opts.modified || nowISO(),
        generator: "fxd-writer/0.1",
        ...(opts.summary ? { summary: opts.summary } : {}),
        ...(opts.topics ? { topics: opts.topics } : {}),
        ...(opts.entities ? { entities: opts.entities } : {}),
        ...(opts["agent-hints"] ? { "agent-hints": opts["agent-hints"] } : {}),
      },
      styles: opts.styles || { tokens: {}, typeScale: {} },
      page: opts.page || {
        width: 612, height: 792, unit: "pt",
        margins: { top: 72, right: 72, bottom: 72, left: 72 },
      },
      datasets: {},
      nodes: [],
    };
    this._assets = new Map(); // path -> Buffer
  }

  // --- node adders (each returns the node id for refs) -------------------
  heading(level, content, opts = {}) {
    const id = opts.id || this.genId("h");
    const node = { id, type: "heading", level, content: runs(content) };
    if (opts.style) node.style = opts.style;
    if (opts.index) node.index = opts.index;
    if (opts.children) node.children = opts.children;
    this.doc.nodes.push(node);
    return id;
  }

  codeblock(text, opts = {}) {
    const id = opts.id || this.genId("cb");
    const node = { id, type: "codeblock", text: String(text) };
    if (opts.lang) node.lang = opts.lang;
    this.doc.nodes.push(node);
    return id;
  }

  paragraph(content, opts = {}) {
    const id = opts.id || this.genId("p");
    const node = { id, type: "paragraph", content: runs(content) };
    if (opts.style) node.style = opts.style;
    if (opts.index) node.index = opts.index;
    if (opts.placement) node.placement = opts.placement;
    if (opts.provenance) node.provenance = opts.provenance;
    if (opts.pdf) node.pdf = opts.pdf;
    this.doc.nodes.push(node);
    return id;
  }

  list(items, opts = {}) {
    const id = opts.id || this.genId("ul");
    this.doc.nodes.push({
      id, type: "list", ordered: !!opts.ordered,
      items: items.map((it) => runs(it)),
    });
    return id;
  }

  footnote(content, opts = {}) {
    const id = opts.id || this.genId("fn");
    this.doc.nodes.push({ id, type: "footnote", content: runs(content) });
    return id;
  }

  image(src, alt, opts = {}) {
    const id = opts.id || this.genId("img");
    const node = { id, type: "image", src, alt };
    if (opts.variants) node.variants = opts.variants;
    if (opts.placement) node.placement = opts.placement;
    if (opts.provenance) node.provenance = opts.provenance;
    this.doc.nodes.push(node);
    return id;
  }

  // Register binary asset, content-addressed; returns the assets/ path to use as src.
  asset(buffer, ext) {
    const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 16);
    const path = `assets/${hash}.${ext}`;
    if (!this._assets.has(path)) this._assets.set(path, buffer);
    return path;
  }

  vector(shapes, opts = {}) {
    const id = opts.id || this.genId("vec");
    const node = { id, type: "vector", shapes };
    if (opts.viewBox) node.viewBox = opts.viewBox;
    if (opts.alt) node.alt = opts.alt;
    this.doc.nodes.push(node);
    return id;
  }

  // Register a dataset; returns its key for use by table().
  dataset(key, columns, rows) {
    this.doc.datasets[key] = { columns, rows };
    return key;
  }

  table(datasetKey, opts = {}) {
    const id = opts.id || this.genId("tbl");
    const node = { id, type: "table", dataset: datasetKey };
    for (const k of ["caption", "frozenHeader", "frozenColumns", "sortable", "reorderableColumns", "defaultSort"]) {
      if (opts[k] !== undefined) node[k] = k === "caption" ? runs(opts[k]) : opts[k];
    }
    this.doc.nodes.push(node);
    return id;
  }

  figure(label, innerNode, caption, opts = {}) {
    const id = opts.id || this.genId("fig");
    this.doc.nodes.push({
      id, type: "figure", label,
      content: innerNode,
      ...(caption ? { caption: runs(caption) } : {}),
    });
    return id;
  }

  // --- derivation --------------------------------------------------------

  // Build outline from headings + back-of-book index from node.index tags
  // (auto-derived from heading titles when index is absent).
  buildIndex() {
    const outline = [];
    const entryMap = new Map();

    const addTerms = (nodeId, terms) => {
      for (const term of terms) {
        if (!entryMap.has(term)) entryMap.set(term, new Set());
        entryMap.get(term).add(nodeId);
      }
    };

    walkNodes(this.doc.nodes, (n) => {
      if (n.type === "heading") {
        const title = plainText(n.content);
        outline.push({ nodeId: n.id, level: n.level, title });
        const terms = indexTermsForNode(n, title);
        if (!Array.isArray(n.index) || n.index.length === 0) n.index = terms;
        addTerms(n.id, terms);
        return;
      }
      if (Array.isArray(n.index)) addTerms(n.id, n.index);
    });

    const entries = [...entryMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([term, ids]) => ({ term, nodes: [...ids] }));

    this.doc.index = { outline, entries };
    return this.doc.index;
  }

  // Resolve every dataset's formula cells to concrete values.
  // Returns { datasetKey: { addr: value } } and also annotates a `resolved`
  // map onto each dataset for the reader's first paint.
  resolveFormulas() {
    if (!hasTablesProfile(this.doc.profile)) return {};
    const all = {};
    for (const [key, ds] of Object.entries(this.doc.datasets)) {
      const wb = new Workbook().loadDataset(ds).recompute();
      all[key] = wb.snapshot();
      ds.resolved = wb.snapshot();
    }
    return all;
  }

  // --- validation --------------------------------------------------------
  async validate() {
    const { default: Ajv } = await import("ajv/dist/2020.js");
    const { default: addFormats } = await import("ajv-formats");
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const { dirname, join } = await import("node:path");
    const here = dirname(fileURLToPath(import.meta.url));
    const schema = JSON.parse(readFileSync(join(here, "../schema/fxd-core.schema.json"), "utf8"));
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);
    // Validation runs against the model WITHOUT derived `resolved` caches,
    // which are not part of the schema. Strip them for the check.
    const clean = stripResolved(this.doc);
    const validate = ajv.compile(schema);
    const ok = validate(clean);
    return { valid: ok, errors: validate.errors || [] };
  }

  // --- packaging ---------------------------------------------------------
  // Deterministic output: pass opts.modified (or set SOURCE_DATE_EPOCH) to pin
  // every timestamp the container carries — meta.modified, the layout cache's
  // "generated" stamp, and the zip entries' mtimes — so identical content
  // packs to identical bytes.
  async pack(opts = {}) {
    if (opts.created) this.doc.meta.created = opts.created;
    this.doc.meta.modified = opts.modified || nowISO();
    this.buildIndex();
    if (hasTablesProfile(this.doc.profile) || opts.resolveFormulas) this.resolveFormulas();

    const { valid, errors } = await this.validate();
    if (!valid && !opts.allowInvalid) {
      const e = new Error("FXD model failed schema validation");
      e.errors = errors;
      throw e;
    }

    const zip = new JSZip();
    // Pin zip entry mtimes to meta.modified; JSZip's default (wall-clock now)
    // would make byte output differ between otherwise identical packs.
    const zipDate = new Date(this.doc.meta.modified);
    // createFolders: false — implicit folder entries get JSZip's wall-clock date
    // and would reintroduce nondeterminism; readers don't need them.
    const fileOpts = { date: zipDate, createFolders: false };

    // Split datasets out of the body model for independent streaming.
    const body = { ...this.doc };
    const datasets = body.datasets;
    delete body.datasets;
    const index = body.index;
    delete body.index;

    // manifest with integrity hashes
    const parts = {};
    const addJson = (path, obj) => {
      const s = JSON.stringify(obj, null, opts.pretty ? 2 : 0);
      zip.file(path, s, fileOpts);
      parts[path] = sha256(s);
    };

    addJson("model/document.json", body);
    for (const [key, ds] of Object.entries(datasets)) {
      addJson(`model/data/${key}.json`, ds);
    }
    addJson("index/outline.json", index?.outline || []);
    addJson("index/entries.json", index?.entries || []);

    const layout = layoutDocument(body, datasets);
    const layoutBytes = encodeLayoutCache(layout, this.doc.meta.modified);
    zip.file(LAYOUT_CACHE_PATH, layoutBytes, fileOpts);
    parts[LAYOUT_CACHE_PATH] = sha256(layoutBytes);

    for (const [path, buf] of this._assets) {
      zip.file(path, buf, fileOpts);
      parts[path] = sha256(buf);
    }

    const manifest = {
      format: "FXD",
      version: FORMAT_VERSION,
      profile: this.doc.profile,
      engine: ENGINE_VERSION,
      created: this.doc.meta.created,
      parts, // path -> sha256, the integrity manifest
    };
    zip.file("manifest.json", JSON.stringify(manifest, null, 2), fileOpts);

    return zip.generateAsync({
      type: opts.type || "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
  }
}

/** Build an FxdDocument from a plain model object (for Pandoc bridge and corpus tooling). */
export function fromModel(model) {
  const ed = new FxdDocument({
    profile: model.profile,
    title: model.meta?.title,
    authors: model.meta?.authors,
    language: model.meta?.language,
    summary: model.meta?.summary,
    topics: model.meta?.topics,
    entities: model.meta?.entities,
    "agent-hints": model.meta?.["agent-hints"],
    styles: model.styles,
    page: model.page,
  });
  ed.doc.version = model.version || FORMAT_VERSION;
  ed.doc.engine = model.engine || ENGINE_VERSION;
  ed.doc.meta = { ...ed.doc.meta, ...model.meta };
  if (!Array.isArray(ed.doc.meta.authors)) ed.doc.meta.authors = [];
  ed.doc.nodes = model.nodes || [];
  ed.doc.datasets = model.datasets || {};
  if (model.index) ed.doc.index = model.index;
  return ed;
}

// ---------------------------------------------------------------------------
// Reader-side helper: open a .fxd buffer back into its parts (round-trip test).
// ---------------------------------------------------------------------------
export async function openFxd(buffer, opts = {}) {
  const zip = await JSZip.loadAsync(buffer);
  const readJson = async (p) => JSON.parse(await zip.file(p).async("string"));
  const manifest = await readJson("manifest.json");
  const document = await readJson("model/document.json");
  const datasets = {};
  const assets = {};
  for (const path of Object.keys(zip.files)) {
    const m = /^model\/data\/(.+)\.json$/.exec(path);
    if (m) datasets[m[1]] = await readJson(path);
    if (/^assets\//.test(path) && !zip.files[path].dir) {
      assets[path] = await zip.file(path).async("nodebuffer");
    }
  }
  const outline = await readJson("index/outline.json");
  const entries = await readJson("index/entries.json");

  let layoutCache = null;
  const layoutFile = zip.file(LAYOUT_CACHE_PATH);
  if (layoutFile) {
    layoutCache = decodeLayoutCache(await layoutFile.async("nodebuffer"));
  }

  // verify integrity
  const integrity = [];
  for (const [path, expected] of Object.entries(manifest.parts)) {
    const f = zip.file(path);
    if (!f) { integrity.push({ path, ok: false, reason: "missing" }); continue; }
    const isJson = path.endsWith(".json");
    const content = isJson ? await f.async("string") : await f.async("nodebuffer");
    const ok = sha256(content) === expected;
    integrity.push({ path, ok, reason: ok ? undefined : "hash-mismatch" });
  }

  const integrityOk = integrity.every((p) => p.ok);
  if (opts.strictIntegrity && !integrityOk) {
    const e = new Error("FXD integrity verification failed");
    e.integrity = integrity;
    throw e;
  }

  return { manifest, document, datasets, assets, index: { outline, entries }, layoutCache, integrity, integrityOk };
}

// ---------------------------------------------------------------------------
// utilities
// ---------------------------------------------------------------------------
function sha256(data) { return createHash("sha256").update(data).digest("hex"); }

function plainText(content) {
  if (!Array.isArray(content)) return "";
  return content.map((r) => r.text || "").join("");
}

function stripResolved(doc) {
  const clone = JSON.parse(JSON.stringify(doc));
  if (clone.datasets) for (const ds of Object.values(clone.datasets)) delete ds.resolved;
  return clone;
}
