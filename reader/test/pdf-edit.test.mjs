// In-place editing of imported PDFs: positioned text lines over the page raster.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { TextEncoder, TextDecoder } from "node:util";
import { webcrypto } from "node:crypto";
import { JSDOM, VirtualConsole } from "jsdom";
import JSZipNode from "jszip";
import { createRequire } from "node:module";
import { convertFileToFxdAsync, hasCommand } from "../../conversion/convert.mjs";
import { pdfToModel } from "../../conversion/browser/pdf.mjs";
import { modelToFxd } from "../../conversion/browser/pack-node.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const popplerOk = ["pdfinfo", "pdftoppm", "pdftotext", "pdftohtml"].every(hasCommand);

const cssShim = { escape: (s) => String(s).replace(/[^a-zA-Z0-9_\u00A0-\uFFFF-]/g, (c) => "\\" + c) };
const tick = () => new Promise((r) => setTimeout(r, 0));

// A one-page Letter PDF: a 24pt heading, a 12pt body line, and (optionally) a wrapped
// three-line 11pt paragraph.
const WRAPPED = "BT /F1 11 Tf 14 TL 72 560 Td (This paragraph wraps across) Tj T* (several lines of text in the) Tj T* (original document.) Tj ET\n";
function makePdf(dir, extra = "") {
  const stream = "BT /F1 24 Tf 72 700 Td (Big Title) Tj ET\nBT /F1 12 Tf 72 660 Td (Body line one) Tj ET\n" + extra;
  const objects = [
    "1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n",
    "2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n",
    "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj\n",
    `4 0 obj<< /Length ${Buffer.byteLength(stream)} >>stream\n${stream}endstream\nendobj\n`,
    "5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) { offsets.push(Buffer.byteLength(body)); body += obj; }
  const xrefStart = Buffer.byteLength(body);
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  body += xref + `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  const pdf = join(dir, "doc.pdf");
  writeFileSync(pdf, body);
  return pdf;
}

async function bootWith(buffer) {
  const html = readFileSync(join(root, "index.html"), "utf8");
  const scriptBody = html.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/\/\/ ---- try to auto-load[\s\S]*$/, "")
    + "\nwindow.__loadFxd=loadFxd;window.__setEditing=setEditing;window.__packFxd=packFxd;window.__DOC=()=>DOC;window.__setView=v=>{VIEW=v;render();};window.__undo=()=>$('#fmtUndo').click();window.__addBlock=addBlock;window.__lift=liftPdfParagraph;"
      + "window.__t={setRedactions:r=>{PDF_REDACTIONS=r;},deleteBlock,pdfSafeView,PDF_RASTER,toHTML,pdfFontFamily,pdfLetterSpacingPt,shapeBBox,hitTestShapes,applyAffine,findFreeSpot,newOccupancy,occupyRect,gridGeometry,placedBoundsPt,shapeGroupIdx,sel:()=>DRAW_SEL,pop:()=>DRAW_POP,setTool:t=>{DRAW_TOOL=t;},drawActive:()=>DRAW_ACTIVE};";
  const domHtml = html.replace(/<script>[\s\S]*?<\/script>/, "");
  const vc = new VirtualConsole();
  const dom = new JSDOM(domHtml, {
    runScripts: "dangerously", virtualConsole: vc,
    beforeParse(w) {
      w.JSZip = JSZipNode; w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder;
      w.requestAnimationFrame = (cb) => { cb(0); return 0; };
      w.CSS = cssShim;
      Object.defineProperty(w.HTMLImageElement.prototype, "complete", { get: () => true, configurable: true });
      try { Object.defineProperty(w, "crypto", { value: webcrypto, configurable: true }); } catch {}
      let i = 0; w.URL.createObjectURL = () => "blob:fake/" + (i++); w.URL.revokeObjectURL = () => {};
    },
  });
  const s = dom.window.document.createElement("script");
  s.textContent = scriptBody;
  dom.window.document.body.appendChild(s);
  await dom.window.__loadFxd(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
  await tick();
  return { window: dom.window, d: dom.window.document };
}

async function openPdf(extra = "") {
  const dir = mkdtempSync(join(tmpdir(), "fxd-pdfedit-"));
  try {
    const result = await convertFileToFxdAsync(makePdf(dir, extra), { outputPath: join(dir, "doc.fxd") });
    return { ...(await bootWith(result.buffer)), result };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const skip = !popplerOk && "poppler (incl. pdftohtml) not installed";

test("PDF import creates positioned, styled text lines", { skip }, async () => {
  const { window } = await openPdf();
  const lines = window.__DOC().nodes.filter((n) => n.pdf);
  assert.equal(lines.length, 2);
  const [title, body] = lines;
  const ts = window.__DOC().styles.typeScale;
  assert.equal(ts[title.style].size, 24);
  assert.equal(ts[body.style].size, 12);
  assert.equal(title.placement.mode, "fixed");
  assert.equal(title.placement.x, 72);
  assert.ok(title.placement.y < body.placement.y, "title sits above body");
  assert.equal(body.content[0].text, "Body line one");
});

test("page view shows the raster with invisible, selectable lines", { skip }, async () => {
  const { d } = await openPdf();
  assert.equal(d.querySelectorAll(".page").length, 1);
  assert.ok(d.querySelector(".page-facsimile"), "page raster present");
  const items = d.querySelectorAll(".pdf-text-item");
  assert.equal(items.length, 2);
  assert.equal(d.querySelectorAll(".pdf-text-item.is-edited").length, 0);
  assert.equal(d.querySelectorAll(".pdf-line[contenteditable]").length, 0, "read-only until Edit");
});

test("a wrapped paragraph imports as ONE node that keeps its line geometry", { skip }, async () => {
  const { window } = await openPdf(WRAPPED);
  const para = window.__DOC().nodes.find((n) => n.pdf && /wraps across/.test(n.content.map((r) => r.text).join("")));
  assert.ok(para, "paragraph node exists");
  assert.equal(para.pdf.lines.length, 3);
  assert.equal(
    para.content.map((r) => r.text).join(""),
    "This paragraph wraps across several lines of text in the original document.",
  );
  assert.ok(para.placement.h > para.pdf.lines[0].h * 2, "box spans all lines");
});

test("unedited paragraphs lay out one invisible box per original line", { skip }, async () => {
  const { d } = await openPdf(WRAPPED);
  {
    const item = [...d.querySelectorAll(".pdf-text-item")].find((i) => /wraps/.test(i.textContent));
    assert.equal(item.querySelectorAll(".pdf-line").length, 3);
    assert.equal(item.querySelectorAll("[contenteditable]").length, 0);
  }
});

test("clicking a paragraph lifts the whole block as one wrapping editable", { skip }, async () => {
  const { window, d } = await openPdf(WRAPPED);
  window.__setEditing(true);
  await tick();
  const item = [...d.querySelectorAll(".pdf-text-item")].find((i) => /wraps/.test(i.textContent));
  assert.equal(item.querySelectorAll("[contenteditable]").length, 0, "untouched paragraphs are not editable boxes");
  const fresh = window.__lift(item, 10);
  const edit = fresh.querySelector(".pdf-line[contenteditable='true']");
  assert.ok(edit, "paragraph becomes one editable block");
  assert.equal(fresh.querySelectorAll(".pdf-line").length, 1, "lines are merged, not one box per line");
  assert.equal(
    edit.textContent,
    "This paragraph wraps across several lines of text in the original document.",
  );
  assert.match(edit.getAttribute("style"), /white-space:pre-wrap/);
  assert.ok(fresh.classList.contains("is-edited"), "original ink is patched while editing");
});

test("clicking in and leaving without changes puts the paragraph back", { skip }, async () => {
  const { window, d } = await openPdf(WRAPPED);
  window.__setEditing(true);
  await tick();
  const before = window.__DOC().nodes.length;
  const item = [...d.querySelectorAll(".pdf-text-item")].find((i) => /wraps/.test(i.textContent));
  const edit = window.__lift(item, 0).querySelector(".pdf-line");
  edit.dispatchEvent(new window.FocusEvent("focus"));
  edit.dispatchEvent(new window.FocusEvent("blur"));
  await tick();
  const back = [...d.querySelectorAll(".pdf-text-item")].find((i) => /wraps/.test(i.textContent));
  assert.equal(back.classList.contains("is-edited"), false);
  assert.equal(back.querySelectorAll(".pdf-line").length, 3);
  assert.equal(window.__DOC().nodes.length, before);
  assert.ok(!window.__DOC().nodes.some((n) => n.pdf?.edited));
});

test("editing a paragraph rewrites it as a whole and persists", { skip }, async () => {
  const { window, d } = await openPdf(WRAPPED);
  window.__setEditing(true);
  await tick();
  const item = [...d.querySelectorAll(".pdf-text-item")].find((i) => /wraps/.test(i.textContent));
  const edit = window.__lift(item, 4).querySelector(".pdf-line");
  edit.dispatchEvent(new window.FocusEvent("focus"));
  edit.textContent = "A fully rewritten paragraph that is no longer split into the original three lines at all.";
  edit.dispatchEvent(new window.Event("input", { bubbles: true }));
  edit.dispatchEvent(new window.FocusEvent("blur"));
  await tick();
  const paras = window.__DOC().nodes.filter((n) => n.pdf);
  assert.equal(paras.length, 3, "still one node per paragraph");
  const node = paras.find((n) => n.pdf.edited);
  assert.match(node.content.map((r) => r.text).join(""), /^A fully rewritten paragraph/);

  window.__setEditing(false);
  await tick();
  const blob = await window.__packFxd();
  const again = await bootWith(Buffer.from(await blob.arrayBuffer()));
  const saved = again.window.__DOC().nodes.find((n) => n.pdf && n.pdf.edited);
  assert.match(saved.content.map((r) => r.text).join(""), /fully rewritten/);
  assert.equal(again.d.querySelectorAll(".pdf-text-item.is-edited").length, 1);
});

test("Enter inside a PDF paragraph adds a line break and never splits it", { skip }, async () => {
  const { window, d } = await openPdf();
  window.__setEditing(true);
  await tick();
  const before = window.__DOC().nodes.length;
  const item = d.querySelectorAll(".pdf-text-item")[1];
  const edit = window.__lift(item, 4).querySelector(".pdf-line");
  edit.dispatchEvent(new window.FocusEvent("focus"));
  edit.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await tick();
  assert.equal(window.__DOC().nodes.length, before);
});

test("emptying a PDF paragraph keeps it (blanks the original text)", { skip }, async () => {
  const { window, d } = await openPdf();
  window.__setEditing(true);
  await tick();
  const item = d.querySelectorAll(".pdf-text-item")[0];
  const line = window.__lift(item, 0).querySelector(".pdf-line");
  line.dispatchEvent(new window.FocusEvent("focus"));
  line.textContent = "";
  line.dispatchEvent(new window.Event("input", { bubbles: true }));
  line.dispatchEvent(new window.FocusEvent("blur"));
  await new Promise((r) => setTimeout(r, 10));
  const lines = window.__DOC().nodes.filter((n) => n.pdf);
  assert.equal(lines.length, 2, "node is not removed");
  assert.ok(lines.some((n) => n.pdf.edited));
});

test("elements can be added to a PDF page: text, heading, list and drawing", { skip }, async () => {
  const { window, d } = await openPdf();
  window.__setEditing(true);
  await tick();
  // the page picture must not swallow clicks
  assert.equal(d.querySelector(".page-facsimile").closest(".grid-item").classList.contains("is-facsimile"), true);
  assert.equal(d.querySelector(".grid-item.is-facsimile .grid-item-grip"), null, "no move/delete chrome on the page image");

  // click on empty page space opens the chooser
  const page = d.querySelector(".page");
  page.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 400 }));
  assert.equal(d.querySelector("#gridAddMenu").hidden, false, "add chooser opens on empty page space");
  assert.ok(d.querySelector('#gridAddMenu [data-grid-add="drawing"]'));

  // toolbar "+ Add element" places visible grid elements, not hidden flow blocks
  for (const kind of ["paragraph", "heading", "list", "drawing"]) window.__addBlock(kind);
  await tick();
  const placed = window.__DOC().nodes.filter((n) => n.placement?.mode === "grid");
  assert.equal(placed.length, 4);
  assert.equal(JSON.stringify(placed.map((n) => n.type).sort()), JSON.stringify(["heading", "list", "paragraph", "vector"]));
  assert.ok(placed.every((n) => n.placement.page === 0));
  assert.equal(d.querySelectorAll(".grid-item:not(.pdf-text-item):not(.is-facsimile)").length, 4, "they render on the page");
});

test("new elements are dropped into free gaps and never overlap each other or content", { skip }, async () => {
  const { window, d } = await openPdf();
  window.__setEditing(true);
  await tick();
  const t = window.__t, g = t.gridGeometry();

  // the finder: a band of content across the middle of the page must be avoided
  const occ = t.newOccupancy(g);
  t.occupyRect(occ, { x: 0, y: 200, w: g.pageW, h: 300 }, 8);
  const spot = t.findFreeSpot(occ, g, 200, 180, { x: 100, y: 300 }, 2);
  assert.ok(spot, "a gap exists above or below the band");
  assert.ok(spot.y + 180 <= 192 || spot.y >= 508, `spot y=${spot.y} must clear the band`);
  // a page that is completely covered has no gap
  const full = t.newOccupancy(g);
  t.occupyRect(full, { x: 0, y: 0, w: g.pageW, h: g.pageH }, 0);
  assert.equal(t.findFreeSpot(full, g, 200, 60, { x: 100, y: 100 }, 2), null);

  // adding several elements in a row stacks them instead of piling them up
  for (const kind of ["drawing", "drawing", "paragraph", "drawing"]) window.__addBlock(kind);
  await tick();
  const placed = window.__DOC().nodes.filter((n) => n.placement?.mode === "grid");
  assert.equal(placed.length, 4);
  const box = (n) => { const b = t.placedBoundsPt(n, g); return { x: b.x, y: b.y, w: b.w, h: b.h ?? 32 }; };
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
    const a = box(placed[i]), b = box(placed[j]);
    const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    assert.equal(overlap, false, `elements ${i} and ${j} must not overlap`);
  }
});

test("the draw toolbar uses compact popups, not always-visible colour grids", { skip }, async () => {
  const { window, d } = await openPdf();
  window.__setEditing(true);
  await tick();
  window.__addBlock("drawing");
  await tick();
  const tb = () => d.querySelector("[data-draw-toolbar]");
  assert.ok(tb(), "toolbar shows for the active drawing");
  assert.ok(tb().querySelector('[data-canvas-tool="select"]'), "has a select tool");
  assert.equal(tb().querySelectorAll("[data-canvas-stroke], [data-canvas-fill], [data-canvas-sw]").length, 0, "no swatches until a popup opens");
  for (const k of ["stroke", "fill", "width"]) assert.ok(tb().querySelector(`[data-canvas-pop="${k}"]`), `${k} chip`);

  tb().querySelector('[data-canvas-pop="stroke"]').dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.equal(window.__t.pop(), "stroke");
  assert.ok(tb().querySelector(".canvas-pop [data-canvas-stroke]"), "colours appear inside the popup");
  assert.equal(tb().querySelectorAll(".canvas-pop [data-canvas-fill]").length, 0);
  // picking a colour closes the popup and updates the chip
  tb().querySelector('[data-canvas-stroke="#e03131"]').dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.equal(window.__t.pop(), null);
  assert.equal(tb().querySelector(".canvas-pop"), null);
  assert.match(tb().querySelector('[data-chip-swatch="stroke"]').getAttribute("style"), /#e03131|rgb\(224, 49, 49\)/);
});

test("select tool: pick, move and resize shapes (arrows move as one) and restyle them", { skip }, async () => {
  const { window, d } = await openPdf();
  window.__setEditing(true);
  await tick();
  window.__addBlock("drawing");
  await tick();
  const t = window.__t;
  const node = window.__DOC().nodes.find((n) => n.type === "vector");
  node.shapes.push(
    { type: "rect", x: 10, y: 10, width: 40, height: 30, stroke: "#111111", strokeWidth: 2, fill: "none" },
    { type: "line", x1: 100, y1: 100, x2: 160, y2: 100, stroke: "#111111", strokeWidth: 2, group: "a1" },
    { type: "path", d: "M 150 95 L 160 100 L 150 105 Z", fill: "#111111", stroke: "#111111", strokeWidth: 1, group: "a1" },
  );
  assert.equal(t.hitTestShapes(node, { x: 10, y: 25 }, 6), 0, "outline of an unfilled rect is hit");
  assert.equal(t.hitTestShapes(node, { x: 30, y: 25 }, 6), -1, "its hollow centre is not");
  assert.equal(t.hitTestShapes(node, { x: 130, y: 101 }, 6), 1);
  assert.equal(JSON.stringify(t.shapeGroupIdx(node, 1)), "[1,2]", "line + head are one object");

  // moving applies the same offset to every shape type
  const moved = t.applyAffine(node.shapes[0], { sx: 1, sy: 1, tx: 5, ty: 7 });
  assert.equal(moved.x, 15); assert.equal(moved.y, 17); assert.equal(moved.width, 40);
  const head = t.applyAffine(node.shapes[2], { sx: 1, sy: 1, tx: 10, ty: 0 });
  assert.equal(head.d, "M 160 95 L 170 100 L 160 105 Z");
  // resizing scales about the anchor
  const grown = t.applyAffine(node.shapes[0], { sx: 2, sy: 2, tx: -10, ty: -10 });
  assert.equal(grown.x, 10); assert.equal(grown.width, 80); assert.equal(grown.height, 60);

  // end to end: drag the rectangle's edge with the select tool
  const item = d.querySelector(`.grid-item[data-grid-id="${node.id}"]`);
  const vbw = Number(node.viewBox.split(" ")[2]), vbh = Number(node.viewBox.split(" ")[3]);
  window.__t.setTool("select");
  window.__setEditing(true);
  window.__setView("page");
  await tick();
  const it = d.querySelector(`.grid-item[data-grid-id="${node.id}"]`);
  it.getBoundingClientRect = () => ({ left: 0, top: 0, width: vbw, height: vbh, right: vbw, bottom: vbh });
  const ev = (type, x, y, target) => (target || window).dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
  ev("mousedown", 10, 25, it);
  assert.equal(JSON.stringify(t.sel().idx), "[0]", "the rectangle is selected");
  ev("mousemove", 40, 55);
  ev("mouseup", 40, 55);
  await tick();
  const r = node.shapes[0];
  assert.equal(r.x, 40); assert.equal(r.y, 40);
  assert.equal(node.shapes.length, 3, "nothing was added or lost");
  // clicking on empty space clears the selection
  const it2 = d.querySelector(`.grid-item[data-grid-id="${node.id}"]`);
  it2.getBoundingClientRect = () => ({ left: 0, top: 0, width: vbw, height: vbh, right: vbw, bottom: vbh });
  ev("mousedown", 250, 170, it2);
  assert.equal(t.sel(), null);
});

test("reflow view lists the extracted text read-only", { skip }, async () => {
  const { window, d } = await openPdf();
  window.__setView("reflow");
  await tick();
  const text = d.querySelector(".pdf-reflow")?.textContent || "";
  assert.match(text, /Big Title/);
  assert.match(text, /Body line one/);
  assert.equal(d.querySelectorAll(".pdf-reflow [contenteditable]").length, 0);
});

test("pdf font names map to readable CSS stacks with the right generic family", async () => {
  const { window } = await bootWith(readFileSync(join(root, "test/fixtures/test-fixture.fxd")));
  const f = window.__t.pdfFontFamily;
  const times = f("ABCDEF+TimesNewRomanPS-BoldMT");
  assert.ok(times.startsWith('"Times New Roman", '), times);
  assert.ok(times.endsWith(", serif"), times);
  assert.match(f("ArialMT"), /^"Arial", .*"Helvetica".*, sans-serif$/);
  assert.equal(f("Oxygen"), '"Oxygen", sans-serif');
  assert.ok(f("CourierNewPSMT").endsWith(", monospace"));
  assert.ok(f("Georgia").endsWith(", serif"));
  assert.match(f("ComicSansMS"), /^"Comic Sans MS", /);
  assert.equal(f(""), "sans-serif");
  // the PDF's own serif/monospace flag decides when the name is meaningless
  assert.equal(f("Gandhi", "serif"), '"Gandhi", serif');
  assert.equal(f("Zorp", "monospace"), '"Zorp", monospace');
  assert.equal(f("Oxygen", "serif"), '"Oxygen", serif', "hint beats the sans default");
  assert.ok(f("ArialMT", "serif").endsWith(", sans-serif"), "a recognised name beats the hint");
  assert.ok(!/[;']/.test(f("Evil';}body{x:y")), "no CSS injection through font names");
});

// ---- quarter-turn rotated PDF text (browser conversion path, no Poppler) ----
const pdfjs = (() => { const log = console.log, warn = console.warn; console.log = console.warn = () => {}; try { return createRequire(import.meta.url)("pdfjs-dist/legacy/build/pdf.js"); } finally { console.log = log; console.warn = warn; } })();
const PNG_1x1 = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

function rotatedPdfBytes() {
  const stream = "BT /F1 12 Tf 1 0 0 1 72 700 Tm (Normal heading) Tj ET\nBT /F1 10 Tf 0 1 -1 0 40 300 Tm (Axis label going up) Tj ET\nBT /F1 10 Tf 0 -1 1 0 560 600 Tm (Stamp reading down) Tj ET\n";
  const objs = [
    "1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n",
    "2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n",
    "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj\n",
    `4 0 obj<< /Length ${Buffer.byteLength(stream)} >>stream\n${stream}endstream\nendobj\n`,
    "5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n",
  ];
  let body = "%PDF-1.4\n"; const off = [0];
  for (const o of objs) { off.push(Buffer.byteLength(body)); body += o; }
  const xs = Buffer.byteLength(body);
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) xref += `${String(off[i]).padStart(10, "0")} 00000 n \n`;
  body += xref + `trailer<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xs}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body));
}

test("rotated PDF text renders in a turned frame, lifts for editing, and exports rotated", async () => {
  const model = await pdfToModel(rotatedPdfBytes(), { pdfjs, filename: "rot.pdf", renderPage: async () => PNG_1x1 });
  const { window, d } = await bootWith(await modelToFxd(model));
  const nodes = window.__DOC().nodes.filter((n) => n.pdf);
  const up = nodes.find((n) => n.pdf.rot === 270), down = nodes.find((n) => n.pdf.rot === 90);
  assert.ok(up && down, "both rotated paragraphs imported");

  const wrapOf = (n) => d.querySelector(`[data-grid-id="${n.id}"] .pdf-rot`);
  const upWrap = wrapOf(up);
  assert.ok(upWrap, "rotated frame rendered");
  assert.match(upWrap.getAttribute("style"), /rotate\(270deg\)/);
  assert.match(wrapOf(down).getAttribute("style"), /rotate\(90deg\)/);
  // the frame is the box turned a quarter: as wide as the box is tall
  const px = (re) => parseFloat(upWrap.getAttribute("style").match(re)[1]);
  const scale = parseFloat(d.querySelector(`[data-grid-id="${up.id}"]`).style.width) / up.placement.w;
  assert.ok(Math.abs(px(/[; ]width:([\d.]+)px/) - up.placement.h * scale) < 0.5);
  assert.ok(Math.abs(px(/[; ]height:([\d.]+)px/) - up.placement.w * scale) < 0.5);
  assert.equal(d.querySelectorAll(`[data-grid-id="${nodes.find((n) => !n.pdf.rot).id}"] .pdf-rot`).length, 0, "horizontal text is not wrapped");

  window.__setEditing(true);
  await tick();
  const item = d.querySelector(`[data-grid-id="${up.id}"]`);
  const lifted = window.__lift(item, 3);
  assert.ok(lifted.querySelector(".pdf-rot .pdf-line.is-edited[contenteditable]"), "lifted block stays inside the rotated frame");

  const html = window.__t.toHTML({ forPrint: true });
  assert.match(html, /transform:rotate\(270deg\)/);
  assert.match(html, /transform:rotate\(90deg\)/);
});

// ---- edit safety: edited text must not be recoverable from a saved file ----

async function editedPdfDoc() {
  const doc = await openPdf();
  const { window } = doc;
  const D = window.__DOC();
  const node = D.nodes.find((n) => n.pdf && /Body line one/.test(n.content.map((r) => r.text).join("")));
  node.content = [{ type: "text", text: "Totally different words" }];
  node.pdf.edited = true;
  const calls = [];
  const R = window.__t.PDF_RASTER;
  R.width = async () => 1224; // pretend the page image is 2x
  R.patch = async (bytes, mime, rects) => { calls.push({ rects }); return { bytes: Uint8Array.from([137, 80, 78, 71, 1, 2, 3, calls.length]), width: 1224, height: 1584 }; };
  return { ...doc, node, calls };
}

test("saving bakes edited paragraphs into a new page image and drops the replaced text", { skip }, async () => {
  const { window, node, calls } = await editedPdfDoc();
  const view = await window.__t.pdfSafeView();
  assert.ok(view, "an edited facsimile needs a safe view");
  assert.equal(calls.length, 1);
  const r = calls[0].rects[0], p = node.placement;
  assert.ok(r.x <= p.x * 2 && r.y <= p.y * 2 && r.x + r.w >= (p.x + p.w) * 2 && r.y + r.h >= (p.y + p.h) * 2, "patch rect covers the paragraph");

  const json = JSON.stringify(view.nodes);
  assert.ok(!json.includes("Body line one"), "original text is gone from the saved nodes");
  assert.match(json, /Totally different words/);
  const scrubbed = view.nodes.find((n) => n.id === node.id);
  assert.ok(scrubbed.pdf.lines.every((l) => l.runs.length === 0));
  assert.equal(typeof scrubbed.pdf.ls, "number");

  const page = view.nodes.find((n) => n.type === "image");
  const live = window.__DOC().nodes.find((n) => n.type === "image");
  assert.notEqual(page.src, live.src, "page image is replaced by the baked copy");
  assert.ok(view.assetBytes[page.src], "baked image is shipped");

  // the live document is untouched, so undo still works
  assert.ok(JSON.stringify(window.__DOC().nodes).includes("Body line one"));
});

test("the packed .fxd has no replaced text in any entry", { skip }, async () => {
  const { window } = await editedPdfDoc();
  const view = await window.__t.pdfSafeView();
  const blob = await window.__packFxd(view);
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  for (const [path, f] of Object.entries(zip.files)) {
    if (f.dir) continue;
    const bytes = await f.async("nodebuffer");
    assert.ok(!bytes.includes(Buffer.from("Body line one")), `${path} still has the replaced text`);
  }
  const manifest = JSON.parse(await zip.file("manifest.json").async("string"));
  assert.ok(Object.keys(manifest.parts).some((p) => p.startsWith("assets/")));
});

test("exported HTML is built from the safe view and the live document is restored", { skip }, async () => {
  const { window } = await editedPdfDoc();
  const view = await window.__t.pdfSafeView();
  const html = window.__t.toHTML({ view });
  assert.ok(!html.includes("Body line one"));
  assert.match(html, /Totally different words/);
  assert.ok(JSON.stringify(window.__DOC().nodes).includes("Body line one"), "live nodes restored after export");
});

test("an untouched PDF needs no safe view", { skip }, async () => {
  const { window } = await openPdf();
  assert.equal(await window.__t.pdfSafeView(), null);
});

test("a failed bake is reported, not swallowed", { skip }, async () => {
  const { window } = await editedPdfDoc();
  window.__t.PDF_RASTER.patch = async () => { throw new Error("canvas is unavailable"); };
  await assert.rejects(() => window.__t.pdfSafeView(), /canvas is unavailable/);
});

test("deleting an imported paragraph blanks it instead of dropping its patch", { skip }, async () => {
  const { window, node } = await editedPdfDoc();
  const target = window.__DOC().nodes.find((n) => n.pdf && n.id !== node.id);
  window.__t.deleteBlock(target.id);
  const kept = window.__DOC().nodes.find((n) => n.id === target.id);
  assert.ok(kept, "node is kept");
  assert.equal(kept.content.map((r) => r.text).join(""), "");
  assert.equal(kept.pdf.edited, true);
});

test("a redaction burns a black box into the page image and removes the covered text", { skip }, async () => {
  const { window } = await openPdf();
  const R = window.__t.PDF_RASTER, calls = [];
  R.width = async () => 1224;
  R.patch = async (bytes, mime, rects) => { calls.push(rects); return { bytes: Uint8Array.from([137, 80, 78, 71, 9, 9]), width: 1224, height: 1584 }; };
  const target = window.__DOC().nodes.find((n) => n.pdf && n.pdf.lines?.length);
  const other = window.__DOC().nodes.find((n) => n.pdf && n.id !== target.id && n.placement.y > target.placement.y + target.placement.h + 20);
  const p = target.placement;
  window.__t.setRedactions([{ page: p.page ?? 0, x: p.x + 2, y: p.y + 2, w: 10, h: 6 }]);
  const view = await window.__t.pdfSafeView();
  assert.ok(view, "a redaction alone needs a safe view");
  assert.equal(view.redactions, 1);
  const black = calls[0].find((r) => r.fill === "#000000");
  assert.ok(black && black.x <= (p.x + 2) * 2 && black.w >= 20, "black rect covers the mark at page-image scale");
  assert.ok(!view.nodes.some((n) => n.id === target.id), "the paragraph under the mark is dropped");
  if (other) assert.ok(view.nodes.some((n) => n.id === other.id), "other paragraphs stay");
  const page = view.nodes.find((n) => n.type === "image");
  assert.notEqual(page.src, window.__DOC().nodes.find((n) => n.type === "image").src);
  assert.ok(window.__DOC().nodes.some((n) => n.id === target.id), "the live document keeps it, so undo still works");
});

test("redacted text is in no entry of the saved .fxd", { skip }, async () => {
  const { window } = await openPdf();
  const R = window.__t.PDF_RASTER;
  R.width = async () => 1224;
  R.patch = async () => ({ bytes: Uint8Array.from([137, 80, 78, 71, 7, 7]), width: 1224, height: 1584 });
  const target = window.__DOC().nodes.find((n) => n.pdf && n.pdf.lines?.some((l) => l.runs.map((r) => r.text).join("").trim().length > 3));
  const text = target.pdf.lines.map((l) => l.runs.map((r) => r.text).join("")).find((t) => t.trim().length > 3).trim();
  const p = target.placement;
  window.__t.setRedactions([{ page: p.page ?? 0, x: p.x, y: p.y, w: p.w, h: p.h }]);
  const blob = await window.__packFxd(await window.__t.pdfSafeView());
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const still = [];
  for (const [path, f] of Object.entries(zip.files)) {
    if (f.dir) continue;
    if ((await f.async("nodebuffer")).includes(Buffer.from(text))) still.push(path);
  }
  assert.deepEqual(still, [], "the redacted text is gone from every entry");
});
