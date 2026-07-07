// test/editor.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { editFxd, EditableDocument } from "../fxd-editor.mjs";
import { openFxd } from "../../writer/fxd-writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const samplePath = join(here, "../../reader/test/fixtures/test-fixture.fxd");

function loadSampleBuffer() { return readFileSync(samplePath); }

async function freshEditable() {
  return editFxd(loadSampleBuffer());
}

test("round-trips a packed .fxd into an editable document", async () => {
  const ed = await freshEditable();
  assert.ok(ed instanceof EditableDocument);
  assert.equal(ed.doc.meta.title, "Quarterly Revenue Report");
  assert.ok(ed.doc.nodes.length >= 3);
  assert.ok(ed.doc.datasets.revenue);
});

test("locate finds top-level and figure-nested nodes", async () => {
  const ed = await freshEditable();
  assert.equal(ed.getNode("h_intro").type, "heading");
  // the table lives inside the figure
  assert.equal(ed.getNode("tbl_rev").type, "table");
});

test("setText edits a heading and survives re-pack", async () => {
  const ed = await freshEditable();
  ed.setText("h_intro", "Annual Revenue Report");
  const buf = await ed.pack();
  const { document } = await openFxd(buf);
  const h = document.nodes.find((n) => n.id === "h_intro");
  assert.equal(h.content[0].text, "Annual Revenue Report");
});

test("setCellValue changes a value and formulas recompute on re-pack", async () => {
  const ed = await freshEditable();
  // APAC q1 is row 0; bump it from 1200 to 2000 -> total should become 3500
  ed.setCellValue("revenue", "q1", 0, 2000);
  const buf = await ed.pack();
  const { datasets } = await openFxd(buf);
  // total column is index 3 -> D, row 1
  assert.equal(datasets.revenue.resolved.D1, 3500);
});

test("setCellFormula injects a formula that resolves", async () => {
  const ed = await freshEditable();
  // make APAC q2 a formula = q1 * 2  (q1=1200 -> 2400), total = 1200+2400 = 3600
  ed.setCellFormula("revenue", "q2", 0, "=q1*2");
  const buf = await ed.pack();
  const { datasets } = await openFxd(buf);
  assert.equal(datasets.revenue.resolved.C1, 2400); // q2 col index 2 -> C
  assert.equal(datasets.revenue.resolved.D1, 3600); // total
});

test("addRow appends and recomputes its formula", async () => {
  const ed = await freshEditable();
  const idx = ed.addRow("revenue", { region: "LATAM", q1: 500, q2: 700, total: { formula: "=q1+q2" } });
  assert.equal(idx, ed.doc.datasets.revenue.rows.length - 1);
  const buf = await ed.pack();
  const { datasets } = await openFxd(buf);
  const totalAddr = "D" + (idx + 1);
  assert.equal(datasets.revenue.resolved[totalAddr], 1200);
});

test("deleteRow removes a row", async () => {
  const ed = await freshEditable();
  const n0 = ed.doc.datasets.revenue.rows.length;
  ed.deleteRow("revenue", 0);
  assert.equal(ed.doc.datasets.revenue.rows.length, n0 - 1);
});

test("insertNode adds a paragraph after a node and re-derives index on pack", async () => {
  const ed = await freshEditable();
  const id = ed.insertNode(
    { type: "paragraph", content: [{ type: "text", text: "Inserted commentary." }], index: ["commentary"] },
    { after: "h_intro" }
  );
  assert.ok(id);
  const buf = await ed.pack();
  const { document, index } = await openFxd(buf);
  const pos = document.nodes.findIndex((n) => n.id === id);
  const hpos = document.nodes.findIndex((n) => n.id === "h_intro");
  assert.equal(pos, hpos + 1);
  // new index term should appear after re-derivation
  assert.ok(index.entries.some((e) => e.term === "commentary"));
});

test("deleteNode removes a top-level node", async () => {
  const ed = await freshEditable();
  ed.deleteNode("p_lead");
  assert.equal(ed.getNode("p_lead"), null);
});

test("moveNode reorders top-level nodes", async () => {
  const ed = await freshEditable();
  const firstBefore = ed.doc.nodes[0].id;
  ed.moveNode(firstBefore, ed.doc.nodes.length - 1);
  assert.notEqual(ed.doc.nodes[0].id, firstBefore);
  assert.equal(ed.doc.nodes[ed.doc.nodes.length - 1].id, firstBefore);
});

test("new ids never collide with existing ones", async () => {
  const ed = await freshEditable();
  const ids = new Set(ed.doc.nodes.map((n) => n.id));
  for (let i = 0; i < 50; i++) {
    const id = ed.insertNode({ type: "paragraph", content: [{ type: "text", text: "x" }] });
    assert.equal(ids.has(id), false, `collision on ${id}`);
    ids.add(id);
  }
});

test("undo reverts a text edit; redo re-applies it", async () => {
  const ed = await freshEditable();
  const original = ed.getNode("h_intro").content[0].text;
  ed.setText("h_intro", "Changed");
  assert.equal(ed.getNode("h_intro").content[0].text, "Changed");
  assert.equal(ed.undo(), true);
  assert.equal(ed.getNode("h_intro").content[0].text, original);
  assert.equal(ed.redo(), true);
  assert.equal(ed.getNode("h_intro").content[0].text, "Changed");
});

test("undo reverts a cell edit", async () => {
  const ed = await freshEditable();
  ed.setCellValue("revenue", "q1", 0, 9999);
  assert.equal(ed.doc.datasets.revenue.rows[0].q1.value, 9999);
  ed.undo();
  assert.equal(ed.doc.datasets.revenue.rows[0].q1.value, 1200);
});

test("transaction groups mutations into one undo step", async () => {
  const ed = await freshEditable();
  const before = ed.getNode("h_intro").content[0].text;
  ed.transaction((d) => {
    d.setText("h_intro", "A");
    d.setCellValue("revenue", "q1", 0, 1);
    d.addRow("revenue", { region: "Z", q1: 1, q2: 1, total: { formula: "=q1+q2" } });
  });
  assert.equal(ed.getNode("h_intro").content[0].text, "A");
  ed.undo(); // single step reverts all three
  assert.equal(ed.getNode("h_intro").content[0].text, before);
  assert.equal(ed.doc.datasets.revenue.rows[0].q1.value, 1200);
});

test("edited document still validates against the schema", async () => {
  const ed = await freshEditable();
  ed.setText("h_intro", "Edited Title");
  ed.setCellValue("revenue", "q1", 0, 1500);
  ed.insertNode({ type: "heading", level: 2, content: [{ type: "text", text: "New Section" }] }, "end");
  const { valid, errors } = await ed.validate();
  assert.equal(valid, true, JSON.stringify(errors, null, 2));
});

test("re-packed edited file passes integrity verification", async () => {
  const ed = await freshEditable();
  ed.setText("h_intro", "Integrity Test");
  const buf = await ed.pack();
  const { integrity } = await openFxd(buf);
  assert.ok(integrity.length > 0);
  assert.ok(integrity.every((p) => p.ok));
});

test("editing errors are explicit", async () => {
  const ed = await freshEditable();
  assert.throws(() => ed.setText("nope", "x"), /node not found/);
  assert.throws(() => ed.setCellValue("nope", "q1", 0, 1), /dataset not found/);
  assert.throws(() => ed.deleteRow("revenue", 999), /row not found/);
});
