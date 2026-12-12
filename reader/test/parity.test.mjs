// The single-file reader inlines copies of the formula engine and the layout engine.
// These tests run the inlined copies and the canonical modules (engine/, layout/) on the
// same inputs and require identical results, so the two cannot drift apart unnoticed.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Workbook as CanonWorkbook } from "../../engine/fxd-formula-engine.mjs";
import { layoutDocument as canonLayout } from "../../layout/fxd-layout.mjs";
import { openFxd } from "../../writer/fxd-writer.mjs";
import { stripSectionNumber as canonStrip, deriveHeadingIndexTerms as canonDerive, indexTermsForNode as canonIndex } from "../../writer/index-derive.mjs";
import { bootReader } from "./boot-reader.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");

async function bootInlined() {
  const { window } = await bootReader({
    extra: "\nwindow.__p = { Workbook, layoutDocument, stripSectionNumber, deriveHeadingIndexTerms, indexTermsForNode };",
  });
  return window.__p;
}

const col = (id) => ({ id, label: id, type: "number" });
const F = (formula) => ({ formula });
const V = (value) => ({ value });

// Every operator, function, error path and reference style the engine supports.
const FORMULA_CASES = [
  "=a+b", "=a-b*2", "=(a+b)*c", "=-a+b", "=a^2", "=2^3^2", "=a/b", "=a/0", "=a%2",
  "=SUM(a,b,c)", "=SUM(A1:A3)", "=SUM(A1:C3)", "=AVG(a,b,c)", "=AVERAGE(A1:A3)", "=COUNT(A1:A3)", "=MIN(a,b,c)", "=MAX(a,b,c)",
  "=ROUND(a/3,2)", "=ROUND(a/3)", "=ABS(-a)", "=ABS(b-a)",
  "=IF(a>b,1,2)", "=IF(a=b,\"eq\",\"ne\")", "=IF(a<>b,a,b)", "=IF(a>=b,a,b)", "=IF(a<=b,a,b)", "=IF(1/0,1,2)",
  "=\"x\"&a", "=a&\"-\"&b", "=A1+$B$1", "=$A$1*2", "=SUM($A$1:$A$3)",
  "=TRUE", "=FALSE", "=TRUE+1",
  "=NOPE(a)", "=ZZ99", "=a+", "=)(", "=1+", "=\"unterminated", "=A1+A2+", "=SUM()", "=SUM(a", "=a b",
  "=d", "=e", "=SELF", "=1/0+1", "=ROUND(1/0)", "=MAX()", "=MIN(\"a\")", "=SUM(\"a\",1)", "=--a", "=+a",
  "=1e3+1", "=.5*2", "=0.1+0.2", "=a<b", "=a=a", "=\"a\"<\"b\"", "=IF(a>1,IF(b>1,\"both\",\"a\"),\"none\")",
];

function datasetFor(cases) {
  const cols = [col("a"), col("b"), col("c"), col("d"), col("e"), col("f")];
  const rows = [
    { a: V(10), b: V(4), c: V(2), d: F("=e+1"), e: F("=d+1"), f: F("=a+b") },
    { a: V(-3), b: V(7), c: V(0), d: V(1), e: V(2), f: F("=a*c") },
    { a: V(1.5), b: V(1.5), c: V(100), d: V(""), e: V("text"), f: F("=e&d") },
  ];
  cases.forEach((f, i) => {
    cols.push(col(`g${i}`));
    rows.forEach((r) => { r[`g${i}`] = F(f); });
  });
  return { columns: cols, rows };
}

function snapshot(wb, ds) {
  const out = {};
  ds.rows.forEach((_, ri) => ds.columns.forEach((c, ci) => {
    const addr = String.fromCharCode(65 + (ci % 26)) + (ri + 1);
    out[`${c.id}${ri}`] = wb.get(ci < 26 ? addr : `${String.fromCharCode(64 + Math.floor(ci / 26))}${String.fromCharCode(65 + (ci % 26))}${ri + 1}`);
  }));
  return out;
}

test("parity: inlined formula engine matches engine/ on every operator, function and error path", async () => {
  const { Workbook } = await bootInlined();
  const ds = datasetFor(FORMULA_CASES);
  const a = new CanonWorkbook(); a.loadDataset(ds).recompute();
  const b = new Workbook(); b.loadDataset(ds); b.recompute();
  const sa = snapshot(a, ds), sb = snapshot(b, ds);
  const diffs = Object.keys(sa).filter((k) => JSON.stringify(sa[k]) !== JSON.stringify(sb[k]))
    .map((k) => `${k}: canonical=${JSON.stringify(sa[k])} reader=${JSON.stringify(sb[k])}`);
  assert.deepEqual(diffs, [], `reader formula engine drifted from engine/ (${diffs.length} cells)`);
  assert.ok(Object.keys(sa).length > 200, "the comparison covers many cells");
});

const FXD_FILES = [
  ...readdirSync(join(root, "corpus/files")).filter((f) => f.endsWith(".fxd")).map((f) => join(root, "corpus/files", f)),
  join(root, "reader/sample.fxd"), join(root, "reader/fxd-showcase.fxd"), join(root, "reader/test/fixtures/test-fixture.fxd"),
];

test("parity: inlined layout engine matches layout/ on the corpus and samples", async () => {
  const { layoutDocument } = await bootInlined();
  const bad = [];
  for (const file of FXD_FILES) {
    const { document, datasets } = await openFxd(readFileSync(file));
    const a = canonLayout(document, datasets);
    const b = layoutDocument(document, datasets);
    // JSON round trip: same-realm plain objects (the reader runs inside a jsdom window), key order ignored
    const keep = (l) => JSON.parse(JSON.stringify({ engine: l.engine, pageCount: l.pageCount, pw: l.pageWidth, ph: l.pageHeight, cw: l.contentWidth, margins: l.margins, boxes: l.pages.map((p) => p.boxes) }));
    if (!isDeepStrictEqual(keep(a), keep(b))) bad.push(file.replace(root + "/", ""));
  }
  assert.deepEqual(bad, [], "reader layout engine drifted from layout/ for these files");
});

function stressDocument(pageSpec) {
  const words = "layout parity pagination widows orphans keep together figure caption table header footer split".split(" ");
  const sentence = (n, seed) => Array.from({ length: n }, (_, i) => words[(i * 7 + seed) % words.length]).join(" ") + ".";
  const text = (t) => [{ type: "text", text: t }];
  const nodes = [];
  let id = 0;
  const nid = (p) => `${p}_${id++}`;
  for (let s = 0; s < 6; s++) {
    const children = [];
    for (let p = 0; p < 7; p++) children.push({ id: nid("p"), type: "paragraph", content: text(sentence(12 + ((s * 13 + p * 29) % 90), s + p)) });
    children.push({ id: nid("l"), type: "list", ordered: s % 2 === 0, items: Array.from({ length: 4 + s }, (_, i) => text(sentence(6 + i * 5, i))) });
    children.push({ id: nid("c"), type: "codeblock", text: Array.from({ length: 5 + s * 3 }, (_, i) => `line ${i} of the code`).join("\n") });
    if (s % 2 === 0) {
      children.push({ id: nid("t"), type: "figure", label: `Table ${s}`, caption: text(sentence(18, s)), content: { id: nid("tt"), type: "table", dataset: s === 0 ? "big" : "small" } });
    } else {
      children.push({ id: nid("i"), type: "image", src: "assets/x.png", alt: "x" });
    }
    nodes.push({ id: nid("h"), type: "heading", level: 1 + (s % 3), content: text(`Section ${s} ${sentence(3, s)}`), children });
    nodes.push({ id: nid("p"), type: "paragraph", content: text(sentence(30, s)) });
  }
  nodes.push({ id: "tbl_top", type: "table", dataset: "big" });
  nodes.push({ id: "fn_1", type: "footnote", content: text("A footnote that is rather long ".repeat(8)) });
  nodes.push({ id: "fn_2", type: "footnote", content: text("Second footnote") });
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ k: { value: `row ${i}` }, v: { value: i * 3 } }));
  const cols = [{ id: "k", name: "Key", type: "text" }, { id: "v", name: "Value", type: "number", aggregate: "sum" }];
  return {
    doc: { page: pageSpec, nodes },
    datasets: { big: { columns: cols, rows: rows(140) }, small: { columns: cols.slice(0, 1), rows: rows(5) } },
  };
}

test("parity: inlined index helpers match writer/index-derive.mjs", async () => {
  const { stripSectionNumber, deriveHeadingIndexTerms, indexTermsForNode } = await bootInlined();
  const titles = [
    "",
    "1. Executive Summary",
    "2.1 Genuine Strengths",
    "3.2.1 Nested heading",
    "Option A — FXD as a Pandoc Custom Writer",
    "Option B – alternate dash",
    "Title: subtitle after colon",
    "No split here",
    "1. Already numbered: with a subtitle",
  ];
  // JSON round trip: the reader returns arrays from the jsdom realm.
  const json = (v) => JSON.parse(JSON.stringify(v));
  for (const title of titles) {
    assert.equal(stripSectionNumber(title), canonStrip(title), title);
    assert.deepEqual(json(deriveHeadingIndexTerms(title)), canonDerive(title), title);
  }
  const explicit = { type: "heading", index: ["revenue", "report"] };
  const heading = { type: "heading" };
  const emptyIndex = { type: "heading", index: [] };
  const paragraph = { type: "paragraph" };
  for (const [node, title] of [[explicit, "Ignored"], [heading, "1. Executive Summary"], [emptyIndex, "Hello"], [paragraph, "1. Executive Summary"]]) {
    assert.deepEqual(json(indexTermsForNode(node, title)), canonIndex(node, title));
  }
});

test("parity: inlined layout engine matches layout/ on a long synthetic document (all block kinds, several page sizes)", async () => {
  const { layoutDocument } = await bootInlined();
  const specs = [
    { width: 612, height: 792, unit: "pt", margins: { top: 72, right: 72, bottom: 72, left: 72 } },
    { width: 210, height: 297, unit: "mm", margins: { top: 20, right: 15, bottom: 25, left: 15 } },
    { width: 5, height: 7, unit: "in", margins: { top: 36, right: 36, bottom: 36, left: 36 } },
  ];
  for (const spec of specs) {
    const { doc, datasets } = stressDocument(spec);
    const a = canonLayout(doc, datasets);
    const b = layoutDocument(doc, datasets);
    assert.ok(a.pageCount > 5, `the stress document spans several pages (${a.pageCount})`);
    assert.equal(b.pageCount, a.pageCount, `page count for ${spec.width}x${spec.height}${spec.unit}`);
    const json = (l) => JSON.parse(JSON.stringify(l.pages.map((p) => p.boxes)));
    assert.deepEqual(json(b), json(a), `boxes for ${spec.width}x${spec.height}${spec.unit}`);
  }
});
