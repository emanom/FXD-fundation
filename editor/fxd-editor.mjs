// fxd-editor.mjs
// The editing layer on top of the writer. Turns the one-way build pipeline into
// a round-trip: open an existing .fxd into a live, mutable document, change it
// with precise node/cell operations, and re-pack — re-deriving the index,
// re-resolving formulas, and re-hashing on the way out.
//
// Design notes:
//  - Mutations target nodes by their stable id (the whole point of stable ids).
//  - Every mutation is recorded for undo/redo as a before/after snapshot of the
//    minimal affected slice; the flat node tree makes this cheap and exact.
//  - Editing never touches the layout layer directly — it edits the semantic
//    source of truth, and layout is re-derived at pack time (as before).

import { FxdDocument, openFxd } from "../writer/fxd-writer.mjs";
import { walkNodes } from "../writer/node-utils.mjs";

// ---------------------------------------------------------------------------
// Open a packed .fxd back into a live, editable FxdDocument.
// ---------------------------------------------------------------------------
export async function editFxd(buffer) {
  const parts = await openFxd(buffer);
  return EditableDocument.fromParts(parts);
}

// Re-export so callers can construct fresh editable docs too.
export { FxdDocument };

// ---------------------------------------------------------------------------
// EditableDocument — an FxdDocument you can mutate, with undo/redo.
// ---------------------------------------------------------------------------
export class EditableDocument extends FxdDocument {
  constructor(opts = {}) {
    super(opts);
    this._undo = [];
    this._redo = [];
    this._txn = null; // active transaction batch
  }

  // Rebuild a live document from opened parts (manifest/model/datasets/index).
  static fromParts({ document, datasets, assets }) {
    const ed = new EditableDocument({ profile: document.profile });
    // Replace the freshly-initialised doc wholesale with the opened model.
    ed.doc = {
      version: document.version,
      profile: document.profile,
      engine: document.engine,
      meta: { ...document.meta },
      styles: document.styles || { tokens: {}, typeScale: {} },
      page: document.page,
      datasets: {},
      nodes: document.nodes || [],
    };
    // Strip any cached `resolved` maps; they are re-derived at pack time.
    for (const [k, ds] of Object.entries(datasets || {})) {
      const clean = { columns: ds.columns, rows: ds.rows };
      ed.doc.datasets[k] = clean;
    }
    // Preserve binary assets so pack() can re-emit image bytes unchanged.
    ed._assets = new Map(Object.entries(assets || {}));
    // Re-seed the id generator so new ids never collide with existing ones.
    ed._reseedIds();
    return ed;
  }

  _reseedIds() {
    const seen = new Set();
    walkNodes(this.doc.nodes, (n) => { if (n.id) seen.add(n.id); });
    let counter = 0;
    this.genId = (prefix = "n") => {
      let id;
      do { id = `${prefix}_${(counter++).toString(36)}`; } while (seen.has(id));
      seen.add(id);
      return id;
    };
  }

  // ---- node lookup ------------------------------------------------------
  // Returns { node, parent, list, index } where list is the array containing it.
  locate(id) {
    let found = null;
    walkNodes(this.doc.nodes, (n, parent, list, index) => {
      if (found) return;
      if (n.id === id) found = { node: n, parent, list, index };
    });
    return found;
  }

  getNode(id) { const f = this.locate(id); return f ? f.node : null; }

  // ---- transactions & history ------------------------------------------
  // A mutation snapshots the whole node tree + datasets (cheap for typical docs).
  // For very large docs an agent can swap this for per-node patches.
  _snapshot() {
    return JSON.stringify({ nodes: this.doc.nodes, datasets: this.doc.datasets, meta: this.doc.meta });
  }
  _restore(snap) {
    const s = JSON.parse(snap);
    this.doc.nodes = s.nodes;
    this.doc.datasets = s.datasets;
    this.doc.meta = s.meta;
  }
  _record(before) {
    if (this._txn) return; // inside a batch; outer txn records once
    this._undo.push(before);
    if (this._undo.length > 200) this._undo.shift();
    this._redo.length = 0;
  }

  // Group several mutations into one undo step.
  transaction(fn) {
    const before = this._snapshot();
    this._txn = true;
    try { fn(this); } finally { this._txn = false; }
    this._undo.push(before);
    this._redo.length = 0;
    return this;
  }

  undo() {
    if (!this._undo.length) return false;
    const cur = this._snapshot();
    this._restore(this._undo.pop());
    this._redo.push(cur);
    return true;
  }
  redo() {
    if (!this._redo.length) return false;
    const cur = this._snapshot();
    this._restore(this._redo.pop());
    this._undo.push(cur);
    return true;
  }
  get canUndo() { return this._undo.length > 0; }
  get canRedo() { return this._redo.length > 0; }

  // ---- text / inline mutations -----------------------------------------
  // Replace a block node's inline content. `runs` may be a string or run array.
  setContent(id, runs) {
    const f = this.locate(id);
    if (!f) throw new Error(`node not found: ${id}`);
    if (!("content" in f.node)) throw new Error(`node ${id} has no editable content`);
    const before = this._snapshot();
    f.node.content = normalizeRuns(runs);
    this._record(before);
    return this;
  }

  // Convenience: set a heading/paragraph to plain text (single run).
  setText(id, str) { return this.setContent(id, [{ type: "text", text: String(str) }]); }

  setHeadingLevel(id, level) {
    const f = this.locate(id);
    if (!f || f.node.type !== "heading") throw new Error(`not a heading: ${id}`);
    const before = this._snapshot();
    f.node.level = level;
    this._record(before);
    return this;
  }

  // ---- table / cell mutations ------------------------------------------
  setCellValue(datasetKey, colId, rowIndex, value) {
    const ds = this.doc.datasets[datasetKey];
    if (!ds) throw new Error(`dataset not found: ${datasetKey}`);
    if (!ds.rows[rowIndex]) throw new Error(`row ${rowIndex} out of range`);
    const before = this._snapshot();
    ds.rows[rowIndex][colId] = { value };
    this._record(before);
    return this;
  }
  setCellFormula(datasetKey, colId, rowIndex, formula) {
    const ds = this.doc.datasets[datasetKey];
    if (!ds) throw new Error(`dataset not found: ${datasetKey}`);
    if (!ds.rows[rowIndex]) throw new Error(`row ${rowIndex} out of range`);
    const f = String(formula).startsWith("=") ? formula : "=" + formula;
    const before = this._snapshot();
    ds.rows[rowIndex][colId] = { formula: f };
    this._record(before);
    return this;
  }
  addRow(datasetKey, rowObj = {}) {
    const ds = this.doc.datasets[datasetKey];
    if (!ds) throw new Error(`dataset not found: ${datasetKey}`);
    const before = this._snapshot();
    // normalise loose {col: value} into {col: {value}}
    const row = {};
    for (const [k, v] of Object.entries(rowObj)) {
      row[k] = (v && typeof v === "object" && ("value" in v || "formula" in v)) ? v : { value: v };
    }
    ds.rows.push(row);
    this._record(before);
    return ds.rows.length - 1;
  }
  deleteRow(datasetKey, rowIndex) {
    const ds = this.doc.datasets[datasetKey];
    if (!ds || !ds.rows[rowIndex]) throw new Error(`row not found`);
    const before = this._snapshot();
    ds.rows.splice(rowIndex, 1);
    this._record(before);
    return this;
  }

  // ---- structural mutations --------------------------------------------
  // Insert a pre-built node (object with at least {type}) at a position.
  // position: "end" | "start" | { before: id } | { after: id }
  insertNode(node, position = "end") {
    const before = this._snapshot();
    if (!node.id) node.id = this.genId(node.type?.[0] || "n");
    const list = this.doc.nodes;
    if (position === "end") list.push(node);
    else if (position === "start") list.unshift(node);
    else if (position.before) {
      const f = this.locate(position.before);
      if (!f || f.list !== list) throw new Error("anchor not at top level");
      list.splice(f.index, 0, node);
    } else if (position.after) {
      const f = this.locate(position.after);
      if (!f || f.list !== list) throw new Error("anchor not at top level");
      list.splice(f.index + 1, 0, node);
    }
    this._record(before);
    return node.id;
  }

  deleteNode(id) {
    const f = this.locate(id);
    if (!f || !f.list) throw new Error(`top-level node not found: ${id}`);
    const before = this._snapshot();
    f.list.splice(f.index, 1);
    this._record(before);
    return this;
  }

  // Move a top-level node to a new index.
  moveNode(id, toIndex) {
    const f = this.locate(id);
    if (!f || !f.list) throw new Error(`top-level node not found: ${id}`);
    const before = this._snapshot();
    const [n] = f.list.splice(f.index, 1);
    f.list.splice(Math.max(0, Math.min(toIndex, f.list.length)), 0, n);
    this._record(before);
    return this;
  }

  // ---- meta -------------------------------------------------------------
  setTitle(title) {
    const before = this._snapshot();
    this.doc.meta.title = title;
    this._record(before);
    return this;
  }
}

// ---------------------------------------------------------------------------
function normalizeRuns(runs) {
  if (typeof runs === "string") return [{ type: "text", text: runs }];
  if (Array.isArray(runs)) return runs.map((r) => (typeof r === "string" ? { type: "text", text: r } : r));
  return [runs];
}
