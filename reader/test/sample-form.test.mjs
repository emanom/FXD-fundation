// The committed sample PDF has real AcroForm fields and a signature box.
// Importing it and filling + signing in the reader must stick.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { pdfToModel } from "../../conversion/browser/pdf.mjs";
import { modelToFxd } from "../../conversion/browser/pack-node.mjs";
import { bootReader, tick } from "./boot-reader.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pdfPath = join(here, "../sample-form.pdf");
const htmlPath = join(here, "../index.html");
const require = createRequire(import.meta.url);
const quiet = (fn) => {
  const log = console.log, warn = console.warn;
  console.log = console.warn = () => {};
  try { return fn(); } finally { console.log = log; console.warn = warn; }
};
const pdfjs = quiet(() => require("pdfjs-dist/legacy/build/pdf.js"));
const PNG_1x1 = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
));

const textOf = (n) => (n.content || []).map((r) => r.text || "").join("");

async function importedSample() {
  const bytes = new Uint8Array(readFileSync(pdfPath));
  assert.ok(bytes.length > 500, "sample-form.pdf is present");
  return pdfToModel(bytes, {
    pdfjs,
    filename: "sample-form.pdf",
    renderPage: async () => PNG_1x1,
  });
}

test("sample-form.pdf is an AcroForm with text, a choice, a checkbox and a signature box", async () => {
  const model = await importedSample();
  const forms = model.document.nodes.filter((n) => n.pdf?.form);
  const kinds = forms.map((n) => n.pdf.form.kind).sort();
  assert.deepEqual(kinds, ["checkbox", "choice", "text"]);
  const text = forms.find((n) => n.pdf.form.kind === "text");
  const choice = forms.find((n) => n.pdf.form.kind === "choice");
  const box = forms.find((n) => n.pdf.form.kind === "checkbox");
  assert.equal(text.pdf.form.name, "Full name");
  assert.equal(text.pdf.form.value, "");
  assert.equal(choice.pdf.form.name, "Role");
  assert.deepEqual(choice.pdf.form.options, ["Applicant", "Reviewer", "Approver"]);
  assert.equal(box.pdf.form.name, "Agree");
  assert.equal(box.pdf.form.value, false);
  const sign = model.document.nodes.find((n) => /Sign here/.test(textOf(n)));
  assert.ok(sign, "the page has a Sign here label");
  assert.ok(sign.placement.w > 20 && sign.placement.h > 8);
});

test("the Open menu and the empty state both offer the sample form", () => {
  const html = readFileSync(htmlPath, "utf8");
  assert.match(html, /id="openSampleFormBtn"[^>]*>Sample form</);
  assert.match(html, /id="sampleFormLink"[^>]*>open the sample form</);
  assert.match(html, /openSampleForm\(/);
  assert.match(html, /id="signNameInput"/);
  assert.match(html, /id="signPlaceBtn"[^>]*>Place signature</);
  assert.match(html, /id="signDrawBtn"[^>]*>Draw instead</);
  assert.ok(html.indexOf('id="signPlaceBtn"') < html.indexOf('id="signDrawBtn"'));
  const signFn = html.slice(html.indexOf("function setSignMode"), html.indexOf("function placeSignatureAt"));
  assert.equal(/prompt\(/.test(signFn), false);
});

test("filling the sample and placing a signature updates the open document", async () => {
  const model = await importedSample();
  const signLabel = model.document.nodes.find((n) => /Sign here/.test(textOf(n)));
  const buf = await modelToFxd(model);
  const { window, d } = await bootReader({
    buffer: buf,
    extra: "window.__setEditing=setEditing;window.__placeSignatureAt=placeSignatureAt;"
      + "window.__DOC=()=>DOC;window.__armSign=name=>{SIGN_NAME=name;SIGN_KIND='typed';SIGN_INK=null;SIGN_MODE=true;document.body.classList.add('signing');};"
      + "window.__signs=()=>PDF_SIGNATURES;",
  });
  window.__setEditing(true);
  await tick();

  const name = [...d.querySelectorAll('input[type="text"][data-form-id]')].find((el) => el.placeholder === "Full name");
  const choice = d.querySelector("select[data-form-id]");
  const box = d.querySelector('input[type="checkbox"][data-form-id]');
  assert.ok(name, "text field is on the page");
  assert.ok(choice, "choice field is a dropdown");
  assert.ok(box, "checkbox is on the page");
  assert.deepEqual([...choice.options].map((o) => o.value).filter(Boolean), ["Applicant", "Reviewer", "Approver"]);

  name.value = "Alex Example";
  name.dispatchEvent(new window.Event("input", { bubbles: true }));
  name.dispatchEvent(new window.Event("change", { bubbles: true }));
  choice.value = "Reviewer";
  choice.dispatchEvent(new window.Event("change", { bubbles: true }));
  box.checked = true;
  box.dispatchEvent(new window.Event("change", { bubbles: true }));

  const pageEl = d.querySelector(".page");
  pageEl.getBoundingClientRect = () => ({
    left: 0, top: 0, width: 612, height: 792, right: 612, bottom: 792, x: 0, y: 0, toJSON() { return this; },
  });
  const p = signLabel.placement;
  window.__armSign("Jordan Signer");
  window.__placeSignatureAt(pageEl, p.x + p.w / 2, p.y + p.h / 2);

  const doc = window.__DOC();
  const forms = doc.nodes.filter((n) => n.pdf?.form);
  assert.equal(forms.find((n) => n.pdf.form.name === "Full name").pdf.form.value, "Alex Example");
  assert.equal(forms.find((n) => n.pdf.form.name === "Role").pdf.form.value, "Reviewer");
  assert.equal(forms.find((n) => n.pdf.form.name === "Agree").pdf.form.value, true);

  const sig = window.__signs()[0];
  assert.equal(window.__signs().length, 1);
  assert.equal(sig.text, "Jordan Signer");
  assert.equal(sig.kind, "typed");
  assert.ok(sig.w > 20 && sig.h > 8);
  const clickX = p.x + p.w / 2, clickY = p.y + p.h / 2;
  assert.ok(Math.abs(sig.x - clickX) < 1, "signature starts at the Sign here click");
  assert.ok(clickY >= sig.y - 1 && clickY <= sig.y + sig.h + 1, "signature covers the Sign here label");
  let mark = null;
  for (let i = 0; i < 40 && !mark; i++) {
    mark = d.querySelector(".pdf-sign-mark");
    if (!mark) await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(mark, "signature is drawn on the page");
  assert.match(mark.textContent, /Jordan Signer/);
});
