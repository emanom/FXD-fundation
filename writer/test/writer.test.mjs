// test/writer.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FxdDocument, openFxd, text, ref, fnMarker,
} from "../fxd-writer.mjs";

function sampleDoc() {
  const d = new FxdDocument({
    profile: "FXD-Tables",
    title: "Quarterly Revenue Report",
    authors: ["Manny"],
    summary: "Q1-Q2 revenue by region with a computed total.",
    styles: {
      tokens: { accent: "#378ADD", ink: "#04342C" },
      typeScale: { h1: { size: 24, weight: 700, color: "$ink" }, body: { size: 11, lineHeight: 1.5 } },
    },
  });

  d.heading(1, "Quarterly Revenue Report", { id: "h_intro", style: "h1", index: ["revenue", "report"] });

  const fn = d.footnote("Figures are unaudited.", { id: "fn_1" });

  d.dataset("revenue",
    [
      { id: "region", name: "Region", type: "text" },
      { id: "q1", name: "Q1", type: "currency", format: "AUD", aggregate: "sum" },
      { id: "q2", name: "Q2", type: "currency", format: "AUD", aggregate: "sum" },
      { id: "total", name: "Total", type: "formula" },
    ],
    [
      { region: { value: "APAC" }, q1: { value: 1200 }, q2: { value: 1500 }, total: { formula: "=q1+q2" } },
      { region: { value: "EMEA" }, q1: { value: 800 },  q2: { value: 950 },  total: { formula: "=q1+q2" } },
    ]
  );

  const tbl = d.table("revenue", {
    id: "tbl_rev", sortable: true, reorderableColumns: true,
    defaultSort: { column: "total", dir: "desc" },
  });
  // pop the table node so it can live inside a figure instead
  const tableNode = d.doc.nodes.pop();

  d.paragraph([
    text("Revenue grew across both regions this half. See "),
    ref("fig_tbl", "Table 1"),
    text(" for the breakdown."),
    fnMarker(fn),
  ], { id: "p_lead", style: "body" });

  d.figure("Table 1", tableNode, "Revenue by region (AUD, thousands).", { id: "fig_tbl" });

  return d;
}

test("builds a valid FXD-Core model", async () => {
  const d = sampleDoc();
  d.buildIndex();
  d.resolveFormulas();
  const { valid, errors } = await d.validate();
  assert.equal(valid, true, JSON.stringify(errors, null, 2));
});

test("derives outline from headings", () => {
  const d = sampleDoc();
  const idx = d.buildIndex();
  assert.equal(idx.outline.length, 1);
  assert.deepEqual(idx.outline[0], { nodeId: "h_intro", level: 1, title: "Quarterly Revenue Report" });
});

test("derives back-of-book index entries, sorted", () => {
  const d = sampleDoc();
  const idx = d.buildIndex();
  const terms = idx.entries.map((e) => e.term);
  assert.deepEqual(terms, ["report", "revenue"]); // alphabetical
  assert.deepEqual(idx.entries.find((e) => e.term === "revenue").nodes, ["h_intro"]);
});

test("resolves formula cells to values", () => {
  const d = sampleDoc();
  const resolved = d.resolveFormulas();
  // total column = index 3 = D; rows 1,2
  assert.equal(resolved.revenue.D1, 2700);
  assert.equal(resolved.revenue.D2, 1750);
});

test("auto-generates unique ids when not supplied", () => {
  const d = new FxdDocument({ title: "x" });
  const a = d.paragraph("one");
  const b = d.paragraph("two");
  assert.notEqual(a, b);
  assert.match(a, /^p_/);
});

test("packs to a zip buffer with expected layout", async () => {
  const d = sampleDoc();
  const buf = await d.pack({ pretty: true });
  assert.ok(Buffer.isBuffer(buf));
  const { manifest, document, datasets, index } = await openFxd(buf);
  assert.equal(manifest.format, "FXD");
  assert.equal(manifest.profile, "FXD-Tables");
  assert.ok(document.nodes.length >= 3);
  assert.ok(datasets.revenue, "dataset split into model/data/");
  assert.equal(index.outline.length, 1);
  assert.equal(index.entries.length, 2);
});

test("datasets are split out of the body model", async () => {
  const d = sampleDoc();
  const buf = await d.pack();
  const { document } = await openFxd(buf);
  assert.equal(document.datasets, undefined, "datasets should not be in document.json");
});

test("round-trips: resolved values survive packaging", async () => {
  const d = sampleDoc();
  const buf = await d.pack();
  const { datasets } = await openFxd(buf);
  assert.equal(datasets.revenue.resolved.D1, 2700);
});

test("integrity manifest verifies all parts", async () => {
  const d = sampleDoc();
  const buf = await d.pack();
  const { integrity } = await openFxd(buf);
  assert.ok(integrity.length > 0);
  assert.ok(integrity.every((p) => p.ok), JSON.stringify(integrity.filter((p) => !p.ok)));
});

test("tampering is detected by integrity check", async () => {
  const d = sampleDoc();
  const buf = await d.pack();
  // flip a byte region by editing the zip's document.json
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buf);
  const original = await zip.file("model/document.json").async("string");
  zip.file("model/document.json", original.replace("Quarterly", "Tampered"));
  const tampered = await zip.generateAsync({ type: "nodebuffer" });
  const { integrity } = await openFxd(tampered);
  const docPart = integrity.find((p) => p.path === "model/document.json");
  assert.equal(docPart.ok, false, "tampered document.json should fail integrity");
});

test("invalid model is rejected by pack()", async () => {
  const d = new FxdDocument({ title: "bad" });
  // inject a structurally invalid node
  d.doc.nodes.push({ id: "x", type: "heading" }); // missing level + content
  await assert.rejects(() => d.pack(), /schema validation/);
});

test("content-addressed assets dedupe", () => {
  const d = new FxdDocument({ title: "x" });
  const buf = Buffer.from("fake-png-bytes");
  const p1 = d.asset(buf, "png");
  const p2 = d.asset(Buffer.from("fake-png-bytes"), "png");
  assert.equal(p1, p2);
  assert.equal(d._assets.size, 1);
});

test("codeblock node validates and packs", async () => {
  const d = new FxdDocument({ title: "Code sample" });
  d.codeblock('console.log("hi");', { lang: "javascript", id: "cb_1" });
  const { valid } = await d.validate();
  assert.equal(valid, true);
  const buf = await d.pack();
  const { document } = await openFxd(buf);
  assert.equal(document.nodes[0].type, "codeblock");
  assert.equal(document.nodes[0].lang, "javascript");
});

test("FXD-Core skips formula resolution", () => {
  const d = new FxdDocument({ title: "Core table", profile: "FXD-Core" });
  d.dataset("t", [{ id: "a", type: "number" }], [{ a: { formula: "=1+1" } }]);
  const resolved = d.resolveFormulas();
  assert.deepEqual(resolved, {});
});

test("pack writes layout/pages.bin with hashed manifest entry", async () => {
  const d = sampleDoc();
  const buf = await d.pack();
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buf);
  assert.ok(zip.file("layout/pages.bin"), "layout cache part exists");
  const { layoutCache, integrity, manifest } = await openFxd(buf);
  assert.ok(layoutCache?.layout?.pageCount >= 1);
  assert.ok(manifest.parts["layout/pages.bin"]);
  const part = integrity.find((p) => p.path === "layout/pages.bin");
  assert.equal(part?.ok, true);
});
