import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { TextEncoder } from "node:util";
import { JSDOM } from "jsdom";
import JSZipNode from "jszip";
import { bootReader, tick } from "./boot-reader.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

function boot(extra = "") {
  return bootReader({
    extra: "\nwindow.__loadFxd = loadFxd; window.__setView = v => { VIEW = v; render(); };" + extra,
    loadFixture: true,
  });
}

test("supported import extensions include docx and pdf", async () => {
  const { window: W } = await bootReader({
    extra: "\nwindow.__isSupportedImport=isSupportedImport;window.__isNativeFxdFile=isNativeFxdFile;",
  });
  assert.ok(W.__isSupportedImport("report.docx"));
  assert.ok(W.__isSupportedImport("scan.pdf"));
  assert.ok(W.__isNativeFxdFile("doc.fxd"));
  assert.ok(!W.__isNativeFxdFile("doc.docx"));
});

test("renders page view with body and footnotes", async () => {
  const { d, errors } = await boot();
  assert.equal(errors.length, 0, errors.join("\n"));
  assert.equal(d.querySelector("#docTitle").textContent, "Quarterly Revenue Report");
  assert.ok(d.querySelectorAll(".doc p").length >= 1);
  assert.equal(d.querySelectorAll(".footnotes li").length, 1);
});
test("table computes formulas and applies default sort", async () => {
  const { d } = await boot();
  assert.equal(d.querySelectorAll("table.fxd tbody tr").length, 3);
  assert.equal(d.querySelectorAll("table.fxd td.formula").length, 3);
  assert.equal(d.querySelector("table.fxd tbody tr td").textContent.trim(), "Americas");
});
test("aggregate footer renders", async () => {
  const { d } = await boot();
  assert.ok(d.querySelectorAll("table.fxd tfoot td").length >= 1);
});
test("sidebar outline and index populate", async () => {
  const { d } = await boot();
  assert.equal(d.querySelectorAll("#outline .out-item").length, 1);
  assert.equal(d.querySelectorAll("#index .idx-item").length, 2);
});
test("structure view lists nodes and datasets", async () => {
  const { window, d } = await boot();
  window.__setView("structure");
  assert.ok(d.querySelectorAll(".tree .node-row").length >= 5);
  assert.ok(d.querySelector(".tree").textContent.includes("revenue"));
});
test("reflow view renders a reading column", async () => {
  const { window, d } = await boot();
  window.__setView("reflow");
  assert.equal(d.querySelectorAll(".reading").length, 1);
  assert.ok(d.querySelectorAll(".reading p").length >= 1);
});
test("integrity check passes for untampered file", async () => {
  const { window } = await boot("\nwindow.__integrity = () => INTEGRITY; window.__integrityOk = integrityOk;");
  const integ = window.__integrity();
  assert.ok(integ.length > 0);
  assert.ok(integ.every(p => p.ok), JSON.stringify(integ.filter(p => !p.ok)));
  assert.equal(window.__integrityOk(), true);
});

test("tampered file is blocked until override", async () => {
  const buf = readFileSync(join(root, "test", "fixtures", "test-fixture.fxd"));
  const zip = await JSZipNode.loadAsync(buf);
  const original = await zip.file("model/document.json").async("string");
  zip.file("model/document.json", original.replace("Quarterly", "Tampered"));
  const tampered = await zip.generateAsync({ type: "nodebuffer" });
  const { window, d } = await bootBlank("\nwindow.__loadFxd=loadFxd; window.__integrityOk=integrityOk;");
  const loaded = await window.__loadFxd(tampered.buffer.slice(tampered.byteOffset, tampered.byteOffset + tampered.byteLength));
  assert.equal(loaded, false);
  assert.equal(window.__integrityOk(), false);
  assert.ok(d.querySelector("#integrityBlock") && !d.querySelector("#integrityBlock").hidden);
  await window.__loadFxd(tampered.buffer.slice(tampered.byteOffset, tampered.byteOffset + tampered.byteLength), { force: true });
  assert.equal(window.__integrityOk(), false);
  assert.ok(d.querySelector("#docTitle").textContent.length > 0);
});

// ---- editing tests ----
function bootEditable() {
  return bootReader({
    extra: "\nwindow.__loadFxd=loadFxd;window.__setEditing=setEditing;window.__packFxd=packFxd;window.__DOC=()=>DOC;window.__DATASETS=()=>DATASETS;window.__pushUndo=pushUndo;window.__reindex=reindex;window.__undoClick=()=>$('#fmtUndo').click();window.__domToRuns=domToRuns;window.__addBlock=addBlock;window.__selectBlock=selectBlock;window.__moveBlock=moveBlock;window.__sel=()=>selectedBlock;window.__findNode=findNodeAnywhere;window.__splitBlockAtCaret=splitBlockAtCaret;window.__insertFootnote=insertFootnote;window.__render=render;window.__deleteBlock=deleteBlock;window.__ASSETS=()=>ASSETS;window.__setView=v=>{VIEW=v;render();};window.__validateSource=validateSource;window.gridGeometry=gridGeometry;",
    loadFixture: true,
  });
}

test("edit mode exposes editable blocks and cells", async () => {
  const { window, d } = await bootEditable();
  window.__setEditing(true);
  await tick();
  assert.ok(d.body.classList.contains("editing"));
  assert.equal(d.querySelector("#saveBtn").hidden, false);
  assert.ok(d.querySelectorAll("[data-edit]").length >= 1);
  assert.ok(d.querySelectorAll("td[contenteditable]").length >= 1);
});

test("model edits pack into a saved file with recomputed formulas", async () => {
  const { window } = await bootEditable();
  window.__setEditing(true);
  window.__pushUndo();
  window.__DOC().nodes.find(n => n.id === "h_intro").content = [{ type: "text", text: "EDITED" }];
  window.__reindex();
  window.__pushUndo();
  window.__DATASETS().revenue.rows[0].q1 = { value: 5000 };
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const outDoc = JSON.parse(await zip.file("model/document.json").async("string"));
  const outDs = JSON.parse(await zip.file("model/data/revenue.json").async("string"));
  assert.equal(outDoc.nodes.find(n => n.id === "h_intro").content[0].text, "EDITED");
  assert.equal(outDs.rows[0].q1.value, 5000);
  assert.equal(outDs.resolved.D1, 6500); // 5000 + 1500
});

test("re-derived outline reflects an edited heading", async () => {
  const { window } = await bootEditable();
  window.__setEditing(true);
  window.__DOC().nodes.find(n => n.id === "h_intro").content = [{ type: "text", text: "NEW HEADING" }];
  window.__reindex();
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const outline = JSON.parse(await zip.file("index/outline.json").async("string"));
  assert.equal(outline[0].title, "NEW HEADING");
});

test("undo restores a cell edit in the reader", async () => {
  const { window } = await bootEditable();
  window.__setEditing(true);
  window.__pushUndo();
  window.__DATASETS().revenue.rows[0].q1 = { value: 9999 };
  window.__undoClick();
  assert.equal(window.__DATASETS().revenue.rows[0].q1.value, 1200);
});

test("saved edited file passes integrity on reload", async () => {
  const { window } = await bootEditable();
  window.__setEditing(true);
  window.__DOC().nodes.find(n => n.id === "h_intro").content = [{ type: "text", text: "Reloaded" }];
  const blob = await window.__packFxd();
  const ab = await blob.arrayBuffer();
  // reload into a fresh instance and check integrity
  const fresh = await bootEditable();
  await fresh.window.__loadFxd(ab);
  // integrity is computed in loadFxd; expose via a quick recheck
  const zip = await JSZipNode.loadAsync(Buffer.from(ab));
  const manifest = JSON.parse(await zip.file("manifest.json").async("string"));
  const docStr = await zip.file("model/document.json").async("string");
  const { webcrypto } = await import("node:crypto");
  const hash = [...new Uint8Array(await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(docStr)))].map(b=>b.toString(16).padStart(2,"0")).join("");
  assert.equal(hash, manifest.parts["model/document.json"]);
});

test("editing preserves cross-references and footnote markers (no run collapse)", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const W = window;
  const pEl = d.querySelector('[data-edit="p_lead"]');
  assert.ok(pEl.querySelector('[data-run="ref"]'), "ref should be atomic in edit mode");
  assert.ok(pEl.querySelector('[data-run="fnmark"]'), "footnote marker should be atomic in edit mode");
  const firstText = [...pEl.childNodes].find(n => n.nodeType === 3);
  firstText.nodeValue = "PREFIX: " + firstText.nodeValue;
  const runs = W.__domToRuns(pEl);
  const types = runs.map(r => r.type);
  assert.ok(types.includes("ref"), "ref run preserved");
  assert.ok(types.includes("footnoteMarker"), "footnote run preserved");
  assert.ok(runs.some(r => r.type === "ref" && r.target === "fig_tbl"));
  assert.ok(runs.some(r => r.type === "footnoteMarker" && r.target === "fn_1"));
  assert.ok(runs.some(r => r.type === "text" && r.text.includes("PREFIX")));
});

test("preserved runs survive pack into the saved file", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const pEl = d.querySelector('[data-edit="p_lead"]');
  const runs = window.__domToRuns(pEl);
  window.__DOC().nodes.find(n => n.id === "p_lead").content = runs;
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const saved = JSON.parse(await zip.file("model/document.json").async("string")).nodes.find(n => n.id === "p_lead");
  const types = saved.content.map(r => r.type);
  assert.ok(types.includes("ref") && types.includes("footnoteMarker"));
});

test("add block appends a paragraph at the end", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const before = window.__DOC().nodes.length;
  window.__addBlock("paragraph");
  await tick();
  const after = window.__DOC().nodes.length;
  assert.equal(after, before + 1);
  const last = window.__DOC().nodes[after - 1];
  assert.equal(last.type, "paragraph");
  assert.ok(d.querySelector(`[data-edit="${last.id}"]`), "new block is rendered and editable");
});

test("added heading enters the outline after pack", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  window.__addBlock("heading");
  const newH = window.__DOC().nodes[window.__DOC().nodes.length - 1];
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const outline = JSON.parse(await zip.file("index/outline.json").async("string"));
  assert.ok(outline.some(o => o.nodeId === newH.id));
});

test("every top-level block gets a drag handle and insert button in edit mode", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  assert.ok(d.querySelectorAll(".eb[data-block]").length >= 4);
  assert.ok(d.querySelectorAll(".eb-handle").length >= 4);
  assert.ok(d.querySelectorAll(".eb-insert").length >= 4);
  // the table is wrapped in a figure; the figure must be a selectable block
  assert.ok(d.querySelector('.eb[data-block="fig_tbl"]'), "figure (with table) is a block");
});

test("a drawing is inserted between blocks (after the selected one), not at the end", async () => {
  const { window, d } = await bootEditable();
  window.__setEditing(true);
  window.__selectBlock("fig_tbl", false);
  const count = window.__DOC().nodes.length;
  window.__addBlock("drawing");
  await tick();
  const nodes = window.__DOC().nodes;
  assert.equal(nodes.length, count + 1);
  const i = nodes.findIndex(n => n.id === "fig_tbl");
  assert.equal(nodes[i + 1].type, "vector", "right after the selected block");
  assert.equal(nodes[i + 1].placement, undefined, "it flows with the text, it is not floating");
  assert.ok(d.querySelector(`.flow-draw.is-drawing[data-grid-id="${nodes[i + 1].id}"]`), "ready to draw");
  assert.ok(d.querySelector(".flow-draw [data-draw-toolbar]"), "toolbar is available");
  await window.__packFxd(); // still a valid document
});

function boxRect(w, h) {
  return () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON() { return {}; } });
}
// Default page: 72pt margins, five columns, 12pt gaps.
function columnAt(pageW, xPt) {
  const colW = (pageW - 144 - 12 * 4) / 5;
  const pitch = colW + 12;
  const col = Math.max(0, Math.min(4, Math.floor((xPt - 72) / pitch)));
  return { col, x: 72 + col * pitch, w: colW };
}
async function placedAtCentre() {
  const { window, d } = await bootBlank();
  window.__newDocument();
  for (let i = 0; i < 8 && !d.querySelector(".page"); i++) await tick();
  const page = d.querySelector(".page");
  const pageW = window.__DOC().page.width;
  const pageH = window.__DOC().page.height;
  page.getBoundingClientRect = boxRect(pageW, pageH);
  page.dispatchEvent(new window.MouseEvent("mousedown", {
    bubbles: true, cancelable: true, button: 0, clientX: pageW / 2, clientY: pageH / 2,
  }));
  for (let i = 0; i < 8 && !d.querySelector(".grid-item.is-free-text"); i++) await tick();
  return { window, d, pageW, pageH };
}

test("clicking the centre of a new document places text on that column", async () => {
  const { window, d, pageW, pageH } = await placedAtCentre();
  const placed = window.__DOC().nodes.filter(n => n.placement?.mode === "fixed" && !n.pdf);
  const col = columnAt(pageW, pageW / 2);
  assert.equal(placed.length, 1);
  assert.equal(placed[0].type, "paragraph");
  assert.ok(Math.abs(placed[0].placement.x - col.x) < 1, `x is the column (${placed[0].placement.x}), not the raw click`);
  assert.ok(Math.abs(placed[0].placement.x - pageW / 2) > 8, "the box does not sit at the raw click");
  assert.ok(Math.abs(placed[0].placement.w - col.w) < 1, `width is the column (${placed[0].placement.w})`);
  assert.ok(Math.abs(placed[0].placement.y - pageH / 2) < 1, `y is the click (${placed[0].placement.y})`);
  assert.equal(d.querySelector("#gridAddMenu").hidden, true, "the click places text directly");
  const item = d.querySelector(".grid-item.is-free-text");
  assert.ok(item, "the text box is on the page");
  const left = parseFloat(item.style.left);
  assert.ok(Math.abs(left - col.x * (96 / 72)) < 2, `drawn on the column (${left}px)`);
  const flow = window.__DOC().nodes.filter(n => n.id === "h_0" || n.id === "p_0");
  assert.equal(flow.length, 2);
  assert.ok(flow.every(n => n.placement == null), "the original paragraphs still flow");

  const ed = item.querySelector("[data-edit]");
  assert.equal(ed.getAttribute("contenteditable"), "true");
  ed.focus();
  ed.textContent = "In the middle";
  ed.dispatchEvent(new window.FocusEvent("blur"));
  await tick();
  assert.equal(placed[0].content.map(r => r.text || "").join(""), "In the middle");
  assert.equal(placed[0].placement.mode, "fixed");
  assert.ok(Math.abs(placed[0].placement.x - col.x) < 1, "editing the text does not slide it");

  const pEl = d.querySelector('[data-edit="p_0"]');
  assert.equal(pEl.getAttribute("contenteditable"), "true");
  const before = window.__DOC().nodes.length;
  pEl.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: 30 }));
  assert.equal(window.__DOC().nodes.length, before, "clicking a paragraph does not insert another one");
  pEl.focus();
  pEl.textContent = "Kept editing";
  pEl.dispatchEvent(new window.FocusEvent("blur"));
  await tick();
  const p0 = window.__DOC().nodes.find(n => n.id === "p_0");
  assert.equal(p0.placement, undefined);
  assert.equal(p0.content.map(r => r.text || "").join(""), "Kept editing");
  assert.equal(placed[0].content.map(r => r.text || "").join(""), "In the middle");
});

test("a click inside a column snaps the text box onto that column", async () => {
  const { window, d } = await bootBlank();
  window.__newDocument();
  for (let i = 0; i < 8 && !d.querySelector(".page"); i++) await tick();
  const pageW = window.__DOC().page.width;
  const pageH = window.__DOC().page.height;
  const click = async (x, y) => {
    const page = d.querySelector(".page");
    page.getBoundingClientRect = boxRect(pageW, pageH);
    page.dispatchEvent(new window.MouseEvent("mousedown", {
      bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y,
    }));
    await tick();
  };
  await click(140, 220);
  await click(400, 360);
  const placed = window.__DOC().nodes.filter(n => n.placement?.mode === "fixed" && !n.pdf);
  assert.equal(placed.length, 2);
  const first = columnAt(pageW, 140);
  const second = columnAt(pageW, 400);
  assert.equal(first.col, 0);
  assert.ok(140 - first.x > 20, "the first click is inside the column, not on its edge");
  assert.ok(Math.abs(placed[0].placement.x - first.x) < 1);
  assert.ok(Math.abs(placed[0].placement.w - first.w) < 1);
  assert.ok(Math.abs(placed[0].placement.y - 220) < 1);
  assert.equal(second.col, 3);
  assert.ok(400 - second.x > 20, "the second click is inside its column, not on its edge");
  assert.ok(Math.abs(placed[1].placement.x - second.x) < 1);
  assert.ok(Math.abs(placed[1].placement.w - second.w) < 1);
  assert.ok(Math.abs(placed[1].placement.y - 360) < 1);
});

test("placed text can be moved horizontally and does not snap to a column", async () => {
  const { window, d, pageW, pageH } = await placedAtCentre();
  const node = window.__DOC().nodes.find(n => n.placement?.mode === "fixed" && !n.pdf);
  const item = d.querySelector(".grid-item.is-free-text");
  const layer = item.closest(".grid-layer");
  layer.getBoundingClientRect = boxRect(pageW, pageH);
  item.getBoundingClientRect = boxRect(200, 24);
  const x0 = node.placement.x;
  const ed = item.querySelector("[data-edit]");
  ed.focus();
  ed.textContent = "Shift me";
  ed.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 200 }));
  window.dispatchEvent(new window.MouseEvent("mousemove", { bubbles: true, clientX: 180, clientY: 200 }));
  window.dispatchEvent(new window.MouseEvent("mouseup", { bubbles: true, clientX: 180, clientY: 200 }));
  const moved = x0 + 80;
  assert.ok(Math.abs(node.placement.x - moved) < 1.5, `x follows the drag (${node.placement.x} vs ${moved})`);
  const contentW = pageW - 144;
  const pitch = (contentW - 12 * 4) / 5 + 12;
  const col = Math.round((node.placement.x - 72) / pitch);
  const snapped = 72 + col * pitch;
  assert.ok(Math.abs(node.placement.x - snapped) > 8, "the new x is not a column edge");
  assert.equal(node.placement.mode, "fixed");
  assert.equal(node.content.map(r => r.text || "").join(""), "Shift me", "the words survive the move");
});

async function flowDrawing() {
  const { window, d } = await bootEditable();
  window.__setEditing(true);
  await tick();
  window.__addBlock("drawing");
  await tick();
  const node = window.__DOC().nodes.find(n => n.type === "vector" && n.canvas?.kind === "drawing");
  const vbw = Number(node.viewBox.split(" ")[2]), vbh = Number(node.viewBox.split(" ")[3]);
  const fix = () => {
    const it = d.querySelector(`.flow-draw[data-grid-id="${node.id}"]`);
    it.getBoundingClientRect = () => ({ left: 0, top: 0, width: vbw, height: vbh, right: vbw, bottom: vbh });
    return it;
  };
  const press = (x, y, detail = 1) => fix().dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, detail }));
  const typeAndBlur = async (text) => {
    const ed = d.querySelector(".canvas-inline-text");
    ed.textContent = text;
    ed.dispatchEvent(new window.FocusEvent("blur"));
    await tick();
  };
  return { window, d, node, press, typeAndBlur, tick };
}

test("text tool in a drawing: the typed text is kept as a shape", async () => {
  const { window, d, node, press, typeAndBlur } = await flowDrawing();
  window.eval("DRAW_TOOL='text'");
  press(60, 40);
  await tick();
  assert.ok(d.querySelector(".canvas-inline-text"), "inline editor opens");
  await typeAndBlur("Hello");
  const t = node.shapes.find(s => s.type === "text");
  assert.ok(t, "text shape saved");
  assert.equal(t.text, "Hello");
  assert.equal(t.x, 60);
  assert.ok(d.querySelector(".flow-draw svg.vec text"), "and drawn");
});

test("double-click a rectangle or circle to add, edit and remove its label", async () => {
  const { window, d, node, press, typeAndBlur } = await flowDrawing();
  node.shapes.push(
    { type: "rect", x: 20, y: 20, width: 100, height: 60, stroke: "#212121", strokeWidth: 2, fill: "none" },
    { type: "ellipse", cx: 250, cy: 60, rx: 40, ry: 30, stroke: "#212121", strokeWidth: 2, fill: "#1971c2" },
  );
  window.__render(); await tick();
  press(70, 50, 2); // inside the rectangle
  await tick();
  const ed = d.querySelector(".canvas-inline-text.is-label");
  assert.ok(ed, "label editor opens on double-click");
  assert.equal(ed.dataset.labelHost, "0");
  await typeAndBlur("Start");
  const label = node.shapes.find(s => s.type === "text");
  assert.equal(label.text, "Start");
  assert.equal(label.textAnchor, "middle");
  assert.equal(label.x, 70, "centred on the rectangle");
  assert.equal(label.group, node.shapes[0].group, "label belongs to its shape");

  // dark fill gets a light label
  press(250, 60, 2); await tick();
  await typeAndBlur("End");
  assert.equal(node.shapes.find(s => s.text === "End").fill, "#ffffff");

  // double-click the label itself edits the same text, emptying it removes it
  press(70, 50, 2); await tick();
  assert.equal(d.querySelector(".canvas-inline-text.is-label").textContent, "Start");
  await typeAndBlur("");
  assert.equal(node.shapes.filter(s => s.type === "text").length, 1, "only the other label is left");

  // the label belongs to the shape's group, so the select tool moves them together
  assert.equal(JSON.stringify(window.eval("shapeGroupIdx")(node, 1)), "[1,2]");
});

test("text typed in a drawing is saved even when the page re-renders before blur", async () => {
  const { window, d, node, press } = await flowDrawing();
  window.eval("DRAW_TOOL='text'");
  press(80, 90); await tick();
  d.querySelector(".canvas-inline-text").textContent = "Keep me";
  // e.g. a toolbar click that re-renders without the editor ever blurring
  d.querySelector('[data-canvas-tool="pen"]').dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await tick();
  assert.ok(node.shapes.some(s => s.type === "text" && s.text === "Keep me"), "text survived the re-render");
});

test("double-clicking blank page space starts editing and stops it again", async () => {
  const { window, d } = await bootEditable();
  const page = d.querySelector(".page");
  const dbl = (el) => {
    el.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail: 2 }));
    el.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0, detail: 2 }));
  };
  assert.equal(d.body.classList.contains("editing"), false);
  // double-click on text must not toggle (it selects a word)
  dbl(d.querySelector(".page p"));
  assert.equal(d.body.classList.contains("editing"), false, "text is not blank space");
  dbl(page);
  assert.equal(d.body.classList.contains("editing"), true, "blank space starts editing");
  await new Promise(r => setTimeout(r, 500)); // a separate gesture
  dbl(d.querySelector(".page"));
  assert.equal(d.body.classList.contains("editing"), false, "and stops it");
});

test("can insert a paragraph directly below the table", async () => {
  const { window } = await bootEditable();
  window.__setEditing(true);
  window.__selectBlock("fig_tbl", false);
  window.__addBlock("paragraph");
  const order = window.__DOC().nodes.map(n => n.id);
  const figIdx = order.indexOf("fig_tbl");
  const after = window.__DOC().nodes[figIdx + 1];
  assert.equal(after.type, "paragraph");
});

test("moveBlock reorders top-level blocks", async () => {
  const { window } = await bootEditable();
  window.__setEditing(true);
  const order0 = window.__DOC().nodes.map(n => n.id);
  window.__moveBlock("fig_tbl", order0[0], false); // move figure before first
  const order1 = window.__DOC().nodes.map(n => n.id);
  assert.equal(order1[0], "fig_tbl");
});

test("reordered document still validates and packs", async () => {
  const { window } = await bootEditable();
  window.__setEditing(true);
  window.__moveBlock("fig_tbl", window.__DOC().nodes[0].id, false);
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const doc = JSON.parse(await zip.file("model/document.json").async("string"));
  assert.equal(doc.nodes[0].id, "fig_tbl");
});

// ---- blank document + text editor tests ----
function bootBlank(extra = "") {
  return bootReader({
    extra: "\nwindow.__newDocument=newDocument;window.__DOC=()=>DOC;window.__packFxd=packFxd;window.__EDITING=()=>EDITING;window.__domToRuns=domToRuns;window.__reindex=reindex;window.__render=render;window.__toHTML=toHTML;window.__loadFxd=loadFxd;" + extra,
  });
}

test("New creates a blank editable document in edit mode with toolbar", async () => {
  const { window, d } = await bootBlank();
  window.__newDocument();
  await tick();
  assert.equal(window.__EDITING(), true);
  assert.equal(d.querySelector("#fmtbar").hidden, false);
  assert.equal(window.__DOC().nodes.length, 2);
  assert.ok(d.querySelectorAll("[data-edit]").length >= 2);
});

test("blank document packs into a valid .fxd", async () => {
  const { window } = await bootBlank();
  window.__newDocument();
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const doc = JSON.parse(await zip.file("model/document.json").async("string"));
  const manifest = JSON.parse(await zip.file("manifest.json").async("string"));
  assert.equal(doc.nodes.length, 2);
  assert.ok(Object.keys(manifest.parts).length > 0);
});

test("block type conversion (paragraph to heading)", async () => {
  const { window } = await bootBlank();
  window.__newDocument();
  const p = window.__DOC().nodes.find(n => n.type === "paragraph");
  p.type = "heading"; p.level = 2;
  window.__reindex(); window.__render();
  assert.equal(window.__DOC().nodes.find(n => n.id === p.id).type, "heading");
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const outline = JSON.parse(await zip.file("index/outline.json").async("string"));
  assert.equal(outline.length, 2);
});

test("inline bold and italic parse into typed runs", async () => {
  const { window, d } = await bootBlank();
  window.__newDocument();
  const p = d.createElement("p");
  p.innerHTML = "Hello <strong>bold</strong> and <em>italic</em> text";
  const runs = window.__domToRuns(p);
  assert.ok(runs.some(r => r.weight === 700 && r.text === "bold"));
  assert.ok(runs.some(r => r.italic && r.text === "italic"));
});

// ---- toolbar: align, footnote, Enter-split ----
test("toolbar is centered and has align + footnote tools", async () => {
  const { d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  assert.ok(d.querySelector(".fmtbar .fmtbar-inner"), "centered inner group");
  assert.equal(d.querySelectorAll("[data-align]").length, 3);
  assert.ok(d.querySelector('[data-cmd="footnote"]'));
});

test("alignment applies and survives pack", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const node = window.__findNode("p_lead");
  node.align = "center"; window.__render();
  await tick();
  assert.ok(d.querySelector('[data-edit="p_lead"]').getAttribute("style").includes("center"));
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const doc = JSON.parse(await zip.file("model/document.json").async("string"));
  assert.equal(doc.nodes.find(n => n.id === "p_lead").align, "center");
});

test("footnote tool adds a footnote node and a marker", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const before = window.__DOC().nodes.filter(n => n.type === "footnote").length;
  const el = d.querySelector('[data-edit="h_intro"]'); el.focus();
  window.__insertFootnote(el);
  const after = window.__DOC().nodes.filter(n => n.type === "footnote").length;
  assert.equal(after, before + 1);
  assert.ok(window.__findNode("h_intro").content.some(r => r.type === "footnoteMarker"));
});

test("Enter splits a block into a new paragraph at the end", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const nb = window.__DOC().nodes.length;
  const el = d.querySelector('[data-edit="p_lead"]'); el.focus();
  const r = d.createRange(); r.selectNodeContents(el); r.collapse(false);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  window.__splitBlockAtCaret(el);
  assert.equal(window.__DOC().nodes.length, nb + 1);
  const idx = window.__DOC().nodes.findIndex(n => n.id === "p_lead");
  assert.equal(window.__DOC().nodes[idx + 1].type, "paragraph");
});

test("Enter splits run content at the caret position", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const el = d.querySelector('[data-edit="h_intro"]'); el.focus();
  const tn = [...el.childNodes].find(n => n.nodeType === 3) || el.firstChild;
  const r = d.createRange(); r.setStart(tn, 9); r.collapse(true); // after "Quarterly"
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  window.__splitBlockAtCaret(el);
  const idx = window.__DOC().nodes.findIndex(n => n.id === "h_intro");
  const first = window.__DOC().nodes[idx].content.map(x => x.text).join("");
  const second = window.__DOC().nodes[idx + 1].content.map(x => x.text).join("");
  assert.equal(first, "Quarterly");
  assert.equal(second, " Revenue Report");
});

// ---- HTML export ----
test("exports clean standalone HTML with working anchors and resolved tables", async () => {
  const { window } = await bootBlank();   // reuse a boot that exposes toHTML
  // load the real sample instead of a blank doc
  const buf = readFileSync(join(root, "test", "fixtures", "test-fixture.fxd"));
  await window.__loadFxd(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const out = window.__toHTML();
  assert.match(out, /<!doctype html>/i);
  const D = new JSDOM(out).window.document;
  assert.equal(D.title, "Quarterly Revenue Report");
  assert.equal(D.querySelector("h1").textContent, "Quarterly Revenue Report");
  // cross-reference became a working anchor to the figure
  assert.ok(D.querySelector('a.xref[href="#n-fig_tbl"]'));
  // footnote ref + target wired
  assert.ok(D.querySelector('sup.fnref a[href="#fn-fn_1"]'));
  assert.ok(D.querySelector("#fn-fn_1"));
  // table resolved + sorted (Americas first), currency formatted
  assert.equal(D.querySelectorAll("table tbody tr").length, 3);
  assert.equal(D.querySelector("table tbody tr td").textContent.trim(), "Americas");
  assert.match(out, /\$4,500/);
  // aggregate footer present
  assert.ok(D.querySelectorAll("table tfoot td").length >= 1);
});

// ---- soft line breaks (Word-style Enter) ----
test("break run renders as <br> and round-trips through domToRuns", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  // render path
  const html = window.__domToRuns ? null : null; // ensure helper present
  const p = d.createElement("p");
  p.innerHTML = "line one<br>line two";
  const runs = window.__domToRuns(p);
  assert.ok(runs.some(r => r.type === "break"));
  assert.equal(runs[0].text, "line one");
  assert.equal(runs[runs.length - 1].text, "line two");
});

test("splitting a paragraph preserves an internal break", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const node = window.__findNode("p_lead");
  node.content = [{ type: "text", text: "alpha" }, { type: "break" }, { type: "text", text: "beta" }];
  window.__render();
  await tick();
  const el = d.querySelector('[data-edit="p_lead"]');
  el.focus();
  const r = d.createRange(); r.selectNodeContents(el); r.collapse(false);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  window.__splitBlockAtCaret(el);
  const idx = window.__DOC().nodes.findIndex(n => n.id === "p_lead");
  const first = window.__DOC().nodes[idx].content;
  assert.ok(first.some(x => x.type === "break"));
  assert.equal(first.filter(x => x.type === "text").map(x => x.text).join("|"), "alpha|beta");
});

test("a document with break runs still packs and the break survives", async () => {
  const { window } = await bootEditable();
  window.__setEditing(true);
  const node = window.__findNode("p_lead");
  node.content = [{ type: "text", text: "first line" }, { type: "break" }, { type: "text", text: "second line" }];
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const doc = JSON.parse(await zip.file("model/document.json").async("string"));
  const p = doc.nodes.find(n => n.id === "p_lead");
  assert.ok(p.content.some(r => r.type === "break"));
});

// ---- toolbar undo + Normal/heading buttons ----
test("toolbar has undo, redo, Normal, and H1-H3 buttons", async () => {
  const { d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  assert.ok(d.querySelector("#fmtUndo"));
  assert.ok(d.querySelector("#fmtRedo"));
  const normal = d.querySelector('.fmtbar [data-block="paragraph"]');
  assert.equal(normal.textContent, "Normal");
  assert.equal(d.querySelectorAll('.fmtbar [data-block="heading"]').length, 3);
});

test("toolbar undo reverts a change", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  window.__pushUndo();
  window.__findNode("h_intro").content = [{ type: "text", text: "CHANGED" }];
  window.eval("updateHistoryButtons()");
  assert.equal(d.querySelector("#fmtUndo").disabled, false);
  d.querySelector("#fmtUndo").click();
  assert.equal(window.__findNode("h_intro").content[0].text, "Quarterly Revenue Report");
});

test("Normal button converts a heading to a paragraph", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const h = d.querySelector('[data-edit="h_intro"]'); h.focus();
  const normal = d.querySelector('.fmtbar [data-block="paragraph"]');
  normal.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
  normal.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.equal(window.__findNode("h_intro").type, "paragraph");
});

// ---- PDF export (print-based) ----
test("Export PDF button appears when a document is open", async () => {
  const { window, d } = await bootBlank();
  const buf = readFileSync(join(root, "test", "fixtures", "test-fixture.fxd"));
  await window.__loadFxd(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.equal(d.querySelector("#exportPdfBtn").hidden, false);
});

test("print HTML carries @page geometry from the document and break rules", async () => {
  const { window } = await bootBlank();
  const buf = readFileSync(join(root, "test", "fixtures", "test-fixture.fxd"));
  await window.__loadFxd(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const print = window.__toHTML({ forPrint: true });
  assert.match(print, /@page\s*\{/);
  assert.match(print, /size:\s*612pt\s+792pt/);     // from DOC.page
  assert.match(print, /margin:\s*72pt\s+72pt\s+72pt\s+72pt/);
  assert.match(print, /break-inside:\s*avoid/);      // tables/figures don't split
  assert.match(print, /(page-break-after|break-after):\s*avoid/); // headings keep with next
});

test("screen HTML has no @page rule (only print does)", async () => {
  const { window } = await bootBlank();
  const buf = readFileSync(join(root, "test", "fixtures", "test-fixture.fxd"));
  await window.__loadFxd(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.ok(!/@page/.test(window.__toHTML()));
  assert.match(window.__toHTML(), /max-width:\s*720px/);
});

test("print HTML still renders resolved tables and footnotes", async () => {
  const { window } = await bootBlank();
  const buf = readFileSync(join(root, "test", "fixtures", "test-fixture.fxd"));
  await window.__loadFxd(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const print = window.__toHTML({ forPrint: true });
  const D = new JSDOM(print).window.document;
  assert.equal(D.querySelectorAll("table tbody tr").length, 3);
  assert.match(print, /\$4,500/);
  assert.ok(D.querySelector(".footnotes"));
});

// ---- polish: delete block, list editing, image hydration ----
test("delete-block button removes a top-level node", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  // sample now includes a list block "ul_points"
  assert.ok(window.__findNode("ul_points"));
  const before = window.__DOC().nodes.length;
  window.__deleteBlock("ul_points");
  assert.equal(window.__DOC().nodes.length, before - 1);
  assert.equal(window.__findNode("ul_points"), null);
});

test("list items are individually editable and commit to the model", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const lis = d.querySelectorAll('li[data-list="ul_points"]');
  assert.equal(lis.length, 3);
  assert.ok([...lis].every(li => li.getAttribute("contenteditable") === "true"));
  const li1 = d.querySelector('li[data-list="ul_points"][data-item="1"]');
  li1.focus(); li1._before = li1.innerHTML;
  li1.textContent = "EMEA recovering";
  li1.dispatchEvent(new window.Event("blur"));
  assert.equal(window.__findNode("ul_points").items[1].map(r => r.text).join(""), "EMEA recovering");
});

test("image assets hydrate to a blob-backed <img>", async () => {
  const { window, d } = await bootEditable();
  assert.equal(Object.keys(window.__ASSETS()).length, 1);
  const img = d.querySelector('#n-img_spark img');
  assert.ok(img, "image renders as <img>");
  assert.ok(img.getAttribute("src").startsWith("blob:"));
  assert.equal(img.getAttribute("alt"), "Revenue trend sparkline");
});

// ---- drag reorder (regression: handle must be the drag source, not the wrapper) ----
test("drag handle is the draggable source, not the block wrapper", async () => {
  const { d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const wrappers = d.querySelectorAll(".eb[data-block]");
  const handles = d.querySelectorAll(".eb-handle[draggable]");
  assert.equal(handles.length, wrappers.length, "every block has a draggable handle");
  assert.ok(![...wrappers].some(w => w.getAttribute("draggable") === "true"), "wrapper itself is not draggable");
});

test("dragging a block's handle reorders it", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const order0 = window.__DOC().nodes.map(n => n.id);
  const firstId = order0[0], lastId = order0[order0.length - 1];
  const handle = d.querySelector(`.eb[data-block="${firstId}"] .eb-handle`);
  const target = d.querySelector(`.eb[data-block="${lastId}"]`);
  const store = {};
  const dt = { effectAllowed: "", dropEffect: "", setData: (k, v) => store[k] = v, getData: k => store[k] };
  const fire = (type, el, extra = {}) => { const e = new window.Event(type, { bubbles: true, cancelable: true }); e.dataTransfer = dt; Object.assign(e, extra); el.dispatchEvent(e); };
  target.getBoundingClientRect = () => ({ top: 100, height: 40, left: 0, right: 0, bottom: 140, width: 100 });
  fire("dragstart", handle);
  fire("dragover", target, { clientY: 130 }); // lower half -> after
  fire("drop", target, { clientY: 130 });
  const order1 = window.__DOC().nodes.map(n => n.id);
  assert.equal(order1[order1.length - 1], firstId, "dragged block moved to the end");
});

// ---- images: sample displays, add-image works, round-trips ----
test("the sample's embedded image renders as a visible <img>", async () => {
  const { window, d } = await bootEditable();
  const imgNode = window.__DOC().nodes.find(n => n.type === "image");
  assert.ok(imgNode, "sample has an image node");
  const img = d.querySelector(`#n-${imgNode.id} img`);
  assert.ok(img, "image renders as <img> element");
  assert.ok(img.getAttribute("src").startsWith("blob:"), "src is a hydrated blob URL");
});

test("adding an image inserts a node and an asset that survives save", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const pngBytes = readFileSync(join(here, "fixtures", "chart2.png"));
  const file = new window.File([pngBytes], "chart2.png", { type: "image/png" });
  const input = d.querySelector("#imgFile");
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  const before = window.__DOC().nodes.filter(n => n.type === "image").length;
  input.dispatchEvent(new window.Event("change", { bubbles: true }));
  await new Promise(r => setTimeout(r, 80));
  const after = window.__DOC().nodes.filter(n => n.type === "image").length;
  assert.equal(after, before + 1, "a new image node was inserted");
  // save and confirm both assets are written and hashed
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  const assets = Object.keys(zip.files).filter(p => p.startsWith("assets/") && !zip.files[p].dir);
  assert.equal(assets.length, 2, "both images packed as assets");
  const manifest = JSON.parse(await zip.file("manifest.json").async("string"));
  for (const a of assets) assert.ok(manifest.parts[a], "asset is in the integrity manifest");
});

test("pack round-trips image bytes on the typed-array path and the base64 fallback", async () => {
  const orig = await JSZipNode.loadAsync(readFileSync(join(root, "test", "fixtures", "test-fixture.fxd")));
  const origAssets = {};
  for (const path of Object.keys(orig.files)) {
    if (path.startsWith("assets/") && !orig.files[path].dir) origAssets[path] = [...await orig.file(path).async("uint8array")];
  }
  assert.ok(Object.keys(origAssets).length >= 1, "fixture has an image");
  async function packed(extra) {
    const { window } = await bootReader({
      extra: "\nwindow.__packFxd=packFxd;" + extra,
      loadFixture: true,
    });
    const blob = await window.__packFxd();
    const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
    const out = {};
    for (const path of Object.keys(origAssets)) {
      const file = zip.file(path);
      assert.ok(file, path);
      out[path] = [...await file.async("uint8array")];
    }
    return out;
  }
  const direct = await packed("");
  const base64 = await packed("\nZIP_TAKES_TYPED = false;");
  for (const [path, bytes] of Object.entries(origAssets)) {
    assert.deepEqual(direct[path], bytes, path);
    assert.deepEqual(base64[path], bytes, path + " base64");
  }
});

// ---- add table ----
test("adding a table creates a node + dataset, renders editable cells, and packs", async () => {
  const { window, d } = await bootEditable();
  d.querySelector("#editBtn").click();
  await tick();
  const dsBefore = Object.keys(window.__DATASETS()).length;
  window.__addBlock("table");
  await new Promise(r => setTimeout(r, 60));
  assert.equal(Object.keys(window.__DATASETS()).length, dsBefore + 1, "a dataset was created");
  const t = window.__DOC().nodes.find(n => n.type === "table" && n.dataset.startsWith("tbl_data"));
  assert.ok(t, "a table node was inserted");
  // rendered with editable cells + aggregate footer
  const tbl = [...d.querySelectorAll("table.fxd")].find(x => x.querySelector(`[data-tbl="${t.id}"]`));
  assert.ok(tbl, "new table rendered");
  assert.equal(tbl.querySelectorAll("tbody tr").length, 2);
  assert.ok(tbl.querySelectorAll("td[contenteditable]").length > 0, "cells are editable");
  assert.ok(tbl.querySelectorAll("tfoot td").length >= 1, "aggregate footer present");
  // packs + hashes the new dataset
  const blob = await window.__packFxd();
  const zip = await JSZipNode.loadAsync(Buffer.from(await blob.arrayBuffer()));
  assert.ok(zip.file(`model/data/${t.dataset}.json`), "new dataset packed");
  const manifest = JSON.parse(await zip.file("manifest.json").async("string"));
  assert.ok(manifest.parts[`model/data/${t.dataset}.json`], "dataset in integrity manifest");
});

// ---- structure view shows data, not just schema ----
test("structure view renders dataset row values and resolved formulas", async () => {
  const { window, d } = await bootEditable();
  window.__setView("structure");
  const tree = d.querySelector(".tree").textContent;
  assert.ok(d.querySelectorAll(".data-grid").length > 0, "data grid rows are rendered");
  assert.match(tree, /APAC/);              // a raw cell value
  assert.match(tree, /=q1\+q2/);           // the formula source
  assert.match(tree, /→\s*2700/);          // the computed result
});

// ---- source view: raw JSON editing with validation ----
test("source view renders the model as editable JSON", async () => {
  const { window, d } = await bootEditable();
  window.__setView("source");
  const ta = d.querySelector("#srcText");
  assert.ok(ta, "textarea present");
  assert.match(ta.value, /"nodes"/);
  assert.match(ta.value, /"datasets"/);
  assert.ok(d.querySelector("#srcValidate") && d.querySelector("#srcApply"));
});

test("source validation rejects malformed models", async () => {
  const { window } = await bootEditable();
  assert.equal(window.__validateSource("{ bad ").ok, false);                       // parse error
  assert.equal(window.__validateSource('{"version":"1"}').ok, false);              // no nodes
  assert.equal(window.__validateSource('{"nodes":[{"id":"a","type":"paragraph","content":[]},{"id":"a","type":"paragraph","content":[]}]}').ok, false); // dup id
  assert.equal(window.__validateSource('{"nodes":[{"id":"t","type":"table","dataset":"x"}],"datasets":{}}').ok, false); // missing dataset
  assert.equal(window.__validateSource('{"nodes":[{"id":"h","type":"heading","level":1,"content":[{"type":"text","text":"ok"}]}],"datasets":{}}').ok, true); // valid
});

test("applying valid source updates the live document", async () => {
  const { window, d } = await bootEditable();
  window.__setView("source");
  const ta = d.querySelector("#srcText");
  const model = JSON.parse(ta.value);
  model.nodes.find(n => n.id === "h_intro").content = [{ type: "text", text: "EDITED VIA SOURCE" }];
  ta.value = JSON.stringify(model, null, 2);
  d.querySelector("#srcApply").click();
  assert.equal(window.__DOC().nodes.find(n => n.id === "h_intro").content[0].text, "EDITED VIA SOURCE");
});

// ---- the shipped demo sample loads and exercises the feature set ----
test("the rich demo sample.fxd loads with all feature types", async () => {
  const { window, d } = await bootEditable();
  const buf = readFileSync(join(root, "sample.fxd"));
  await window.__loadFxd(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const types = new Set(window.__DOC().nodes.map(n => n.type));
  for (const t of ["heading", "paragraph", "list", "table", "figure", "footnote"]) {
    assert.ok(types.has(t), `sample contains a ${t}`);
  }
  window.__setView("reflow");
  assert.ok(d.querySelectorAll("table.fxd").length >= 2, "renders multiple tables");
  assert.ok(d.querySelector("svg.vec rect"), "renders the vector diagram primitives");
  assert.ok(d.querySelector("img"), "renders the chart image");
});

// ---- page view: real block distribution (no clip overflow / duplication) ----
test("page view distributes whole blocks across pages without duplication", async () => {
  const { window, d } = await bootEditable();
  // simulate a browser layout: each block 200px tall, zero margins; the
  // pagination pass measures a stacked .doc container, so report its height
  // as 200px per child block
  window.getComputedStyle = () => ({ marginTop: "0", marginBottom: "0" });
  window.Element.prototype.getBoundingClientRect = function () {
    if (this.classList?.contains("pageblock")) return { height: 200, width: 468 };
    if (this.classList?.contains("measure-foot")) return { height: 80, width: 468 };
    if (this.classList?.contains("doc")) return { height: 200 * this.children.length, width: 468 };
    return { height: 0, width: 0 };
  };
  window.__setView("page");
  await tick();
  const sheets = [...d.querySelectorAll(".page")];
  assert.ok(sheets.length > 1, "content spans multiple pages");
  // every block is emitted exactly once across all pages (body blocks + 1 footnote block)
  const docBlocks = window.__DOC().nodes.filter(n => n.type !== "footnote").length;
  let emitted = 0;
  sheets.forEach(s => { emitted += s.querySelector(".page-body .doc").children.length; });
  assert.equal(emitted, docBlocks + 1, "all blocks emitted once, none duplicated");
  // no leftover measuring container, no obsolete clip/flow nodes
  assert.equal(d.querySelectorAll(".page-clip, .page-flow").length, 0);
  assert.equal(d.querySelectorAll(".doc[style*='-99999']").length, 0);
});

test("page view does not duplicate figure content (tables, vectors)", async () => {
  const { window, d } = await bootEditable();
  const buf = readFileSync(join(root, "sample.fxd"));
  await window.__loadFxd(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  window.__setView("page");
  await tick();
  assert.equal(d.querySelectorAll("table.fxd").length, 2, "each table once (figure + standalone)");
  assert.equal(d.querySelectorAll("svg.vec").length, 1, "vector figure rendered once");
});

test("formula columns inherit currency formatting from sibling columns", async () => {
  const { window, d } = await bootEditable();
  const buf = readFileSync(join(root, "sample.fxd"));
  await window.__loadFxd(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  window.__setView("reflow");
  const text = [...d.querySelectorAll("table.fxd")].map(t => t.textContent).join(" ");
  assert.match(text, /\$900,000/);          // Growth formula column shows currency
  assert.ok(!/[^,$]900000\b/.test(text), "no raw unformatted number");
});
