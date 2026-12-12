// test/layout.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutDocument, paginate, LAYOUT_ENGINE_VERSION } from "../fxd-layout.mjs";

const A4ish = { width: 612, height: 792, unit: "pt", margins: { top: 72, right: 72, bottom: 72, left: 72 } };

function doc(nodes, page = A4ish) {
  return { version: "1.0", profile: "FXD-Core", page, nodes };
}
function para(id, text) { return { id, type: "paragraph", content: [{ type: "text", text }] }; }
function heading(id, level, text) { return { id, type: "heading", level, content: [{ type: "text", text }] }; }

const LOREM = "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. ".repeat(4);

test("engine reports its version and basic geometry", () => {
  const L = layoutDocument(doc([para("p1", "Hello world.")]));
  assert.equal(L.engine, LAYOUT_ENGINE_VERSION);
  assert.equal(L.pageWidth, 612);
  assert.equal(L.pageHeight, 792);
  assert.equal(L.unit, "pt");
  assert.equal(L.margins.left, 72);
  assert.equal(L.contentWidth, 612 - 144);
});

test("a short document fits on one page", () => {
  const L = layoutDocument(doc([heading("h", 1, "Title"), para("p", "A short paragraph.")]));
  assert.equal(L.pageCount, 1);
  assert.ok(L.pages[0].boxes.length >= 2);
});

test("DETERMINISM: identical input yields byte-identical layout", () => {
  const d = doc([heading("h", 1, "Report"), para("p1", LOREM), para("p2", LOREM)]);
  const a = JSON.stringify(layoutDocument(d));
  const b = JSON.stringify(layoutDocument(structuredClone(d)));
  assert.equal(a, b);
});

test("determinism holds across many runs", () => {
  const d = doc([para("p", LOREM), para("q", LOREM)]);
  const ref = JSON.stringify(layoutDocument(d));
  for (let i = 0; i < 20; i++) assert.equal(JSON.stringify(layoutDocument(d)), ref);
});

test("long content paginates across multiple pages", () => {
  const paras = [];
  for (let i = 0; i < 12; i++) paras.push(para("p" + i, LOREM));
  const L = layoutDocument(doc(paras));
  assert.ok(L.pageCount > 1, "should overflow one page, got " + L.pageCount);
});

test("every box stays within the content box", () => {
  const paras = [];
  for (let i = 0; i < 15; i++) paras.push(para("p" + i, LOREM));
  const L = layoutDocument(doc(paras));
  const top = L.margins.top, bottom = L.pageHeight - L.margins.bottom;
  for (const page of L.pages) {
    for (const b of page.boxes) {
      assert.ok(b.y >= top - 0.01, `box above content top on page ${page.index}: ${b.y}`);
      // box top must be within the page's content region
      assert.ok(b.y <= bottom + 0.01, `box below content bottom: ${b.y}`);
      assert.ok(b.x >= L.margins.left - 0.01, "box left of margin");
    }
  }
});

test("a paragraph splits across a page boundary when needed", () => {
  // one giant paragraph taller than a page
  const big = "word ".repeat(2000);
  const L = layoutDocument(doc([para("p", big)]));
  assert.ok(L.pageCount > 1);
  // the same node id should appear on more than one page
  const pagesWithP = L.pages.filter(pg => pg.boxes.some(b => b.nodeId === "p")).length;
  assert.ok(pagesWithP > 1, "paragraph should span pages");
});

test("a figure is kept together (never split across pages)", () => {
  // fill most of a page, then a tall figure that won't fit in the remainder
  const fillers = [];
  for (let i = 0; i < 8; i++) fillers.push(para("f" + i, LOREM));
  const figure = {
    id: "fig", type: "figure", label: "Figure 1",
    content: { id: "v", type: "vector", viewBox: "0 0 100 80", shapes: [] },
    caption: [{ type: "text", text: "A tall figure." }],
  };
  const L = layoutDocument(doc([...fillers, figure]));
  // the figure box must appear on exactly one page, in one piece
  const figPages = L.pages.filter(pg => pg.boxes.some(b => b.nodeId === "fig"));
  assert.equal(figPages.length, 1, "figure must not split");
});

test("a heading is not left orphaned at the bottom of a page", () => {
  // fill a page so only a sliver remains, then heading + paragraph
  const fillers = [];
  for (let i = 0; i < 9; i++) fillers.push(para("f" + i, LOREM));
  const L = layoutDocument(doc([...fillers, heading("h", 2, "New Section"), para("after", LOREM)]));
  // find the page holding the heading; the same page should hold the first line of 'after'
  let headingPage = -1;
  L.pages.forEach((pg, i) => { if (pg.boxes.some(b => b.nodeId === "h")) headingPage = i; });
  const afterOnHeadingPage = L.pages[headingPage].boxes.some(b => b.nodeId === "after");
  assert.ok(afterOnHeadingPage, "paragraph after heading should start on the heading's page");
});

test("a long table splits and repeats its header by default", () => {
  const cols = [{ id: "a", name: "A", type: "number" }, { id: "b", name: "B", type: "number" }];
  const rows = [];
  for (let i = 0; i < 80; i++) rows.push({ a: { value: i }, b: { value: i * 2 } });
  const datasets = { big: { columns: cols, rows } };
  const d = doc([{ id: "t", type: "table", dataset: "big" }]);
  const L = layoutDocument(d, datasets);
  assert.ok(L.pageCount > 1, "large table should span pages");
  const tableBoxes = L.pages.flatMap(pg => pg.boxes.filter(b => b.type === "table" && b.nodeId === "t"));
  assert.ok(tableBoxes.length > 1, "table rendered as multiple slices");
  assert.ok(tableBoxes.every(b => b.showHeader), "header repeats on each slice");
  // total rows across slices equals the dataset size
  const totalRows = tableBoxes.reduce((s, b) => s + b.rowCount, 0);
  assert.equal(totalRows, 80);
});

test("table footer (aggregate) appears once, on the last slice", () => {
  const cols = [{ id: "a", name: "A", type: "number", aggregate: "sum" }];
  const rows = []; for (let i = 0; i < 60; i++) rows.push({ a: { value: 1 } });
  const datasets = { t: { columns: cols, rows } };
  const L = layoutDocument(doc([{ id: "tbl", type: "table", dataset: "t" }]), datasets);
  const slices = L.pages.flatMap(pg => pg.boxes.filter(b => b.type === "table"));
  const withFooter = slices.filter(b => b.showFooter);
  assert.equal(withFooter.length, 1, "exactly one slice shows the footer");
  assert.equal(withFooter[0], slices[slices.length - 1], "footer is on the last slice");
});

test("unit conversion: mm and in pages compute sane sizes", () => {
  const mm = layoutDocument(doc([para("p", "x")], { width: 210, height: 297, unit: "mm", margins: { top: 20, right: 20, bottom: 20, left: 20 } }));
  // 210mm ~ 595pt (A4 width)
  assert.ok(Math.abs(mm.pageWidth - 595.3) < 1, "A4 width in pt: " + mm.pageWidth);
  const inch = layoutDocument(doc([para("p", "x")], { width: 8.5, height: 11, unit: "in", margins: { top: 1, right: 1, bottom: 1, left: 1 } }));
  assert.equal(inch.pageWidth, 612);  // 8.5in = 612pt
  assert.equal(inch.margins.left, 72);
});

test("list items lay out with indentation and contribute height", () => {
  const list = { id: "ul", type: "list", ordered: false, items: [
    [{ type: "text", text: "first item" }],
    [{ type: "text", text: "second item" }],
    [{ type: "text", text: "third item" }],
  ] };
  const L = layoutDocument(doc([list]));
  const items = L.pages[0].boxes.filter(b => b.type === "listitem");
  assert.equal(items.length, 3);
  assert.ok(items.every(b => b.x > L.margins.left), "items are indented");
});

test("paginate() convenience returns the page count", () => {
  const paras = []; for (let i = 0; i < 12; i++) paras.push(para("p" + i, LOREM));
  assert.equal(paginate(doc(paras), {}), layoutDocument(doc(paras)).pageCount);
});

test("forced line breaks (\\n via break run) increase line count", () => {
  const single = layoutDocument(doc([{ id: "p", type: "paragraph", content: [{ type: "text", text: "one two three" }] }]));
  const broken = layoutDocument(doc([{ id: "p", type: "paragraph", content: [{ type: "text", text: "one" }, { type: "break" }, { type: "text", text: "two" }, { type: "break" }, { type: "text", text: "three" }] }]));
  const lineCount = L => L.pages[0].boxes.find(b => b.nodeId === "p").lines.length;
  assert.ok(lineCount(broken) > lineCount(single));
});

test("layout cache round-trips through pages.bin encoding", async () => {
  const { encodeLayoutCache, decodeLayoutCache, LAYOUT_CACHE_PATH } = await import("../layout-cache.mjs");
  const L = layoutDocument(doc([heading("h", 1, "Title"), para("p", "Body text.")]));
  const bytes = encodeLayoutCache(L);
  const decoded = decodeLayoutCache(bytes);
  assert.equal(decoded.layout.pageCount, L.pageCount);
  assert.equal(LAYOUT_CACHE_PATH, "layout/pages.bin");
});

test("figure content is laid out once, inside the figure; section children are part of the flow", () => {
  const datasets = { d: { columns: [{ id: "k", name: "K", type: "text" }], rows: [{ k: { value: "a" } }] } };
  const fig = { id: "fig", type: "figure", label: "Table 1", caption: [{ type: "text", text: "Cap" }], content: { id: "inner_tbl", type: "table", dataset: "d" } };
  const sec = { ...heading("h", 1, "Section"), children: [para("child", "Nested paragraph."), fig] };
  const L = layoutDocument(doc([sec]), datasets);
  const boxes = L.pages.flatMap((p) => p.boxes);
  assert.ok(boxes.some((b) => b.nodeId === "child"), "heading children are laid out");
  assert.equal(boxes.filter((b) => b.nodeId === "fig").length, 1);
  assert.equal(boxes.filter((b) => b.nodeId === "inner_tbl").length, 0, "the figure's table is not placed a second time");
  assert.equal(boxes.find((b) => b.nodeId === "fig").inner.type, "table");
});
