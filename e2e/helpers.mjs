import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import JSZip from "jszip";

export const SECRET = "CONFIDENTIAL-ALPHA-7731";
export const KEEP = "Quarterly summary stays visible";
export const REPLACEMENT = "Redacted by editor";

/** A one-page PDF with a secret paragraph, a normal paragraph and a title. */
export async function makePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);
  page.drawText("Board Report", { x: 72, y: 700, size: 24, font: bold, color: rgb(0, 0, 0) });
  page.drawText(`Salary note: ${SECRET} approved`, { x: 72, y: 640, size: 14, font });
  page.drawText(KEEP, { x: 72, y: 560, size: 14, font });
  return Buffer.from(await doc.save());
}

/** A one-page PDF with an AcroForm text field and checkbox (for forms baseline tests). */
export async function makeFormPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText("Application", { x: 72, y: 720, size: 20, font });
  page.drawText(KEEP, { x: 72, y: 680, size: 12, font });
  page.drawText("Full name", { x: 72, y: 640, size: 12, font });
  page.drawText("I agree", { x: 72, y: 590, size: 12, font });
  const form = doc.getForm();
  const name = form.createTextField("FullName");
  name.setText("");
  name.addToPage(page, { x: 72, y: 610, width: 240, height: 22 });
  const agree = form.createCheckBox("Agree");
  agree.addToPage(page, { x: 72, y: 560, width: 14, height: 14 });
  return Buffer.from(await doc.save());
}

export async function openPdf(page, buffer, name = "board.pdf") {
  await page.goto("/reader/index.html");
  await page.setInputFiles("#file", { name, mimeType: "application/pdf", buffer });
  await page.locator(".pdf-line", { hasText: KEEP }).first().waitFor();
}

/** Click into a paragraph in edit mode, replace its text and commit the edit. */
export async function replaceParagraph(page, containing, text) {
  await page.click("#editBtn");
  const line = page.locator(".pdf-line", { hasText: containing }).first();
  await line.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(text);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
}

export async function download(page, click) {
  const [dl] = await Promise.all([page.waitForEvent("download"), click()]);
  const path = await dl.path();
  const { readFile } = await import("node:fs/promises");
  return { name: dl.suggestedFilename(), bytes: await readFile(path) };
}

/** Every text-ish byte of an .fxd (all entries, decoded), for leak checks. */
export async function fxdEntries(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const out = {};
  for (const [path, f] of Object.entries(zip.files)) if (!f.dir) out[path] = await f.async("uint8array");
  return out;
}
export const contains = (u8, s) => Buffer.from(u8).includes(Buffer.from(s));

/**
 * Largest per-channel difference from the region's median colour, measured on an image the page decodes.
 * `rect` is in page points; `frac` keeps only the right-hand part of the rectangle (0..1 from the left).
 */
export async function regionDeviation(page, bytes, rect, pageWidthPt, frac = 0) {
  return page.evaluate(async ({ b64, rect, pageWidthPt, frac }) => {
    const bin = atob(b64); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([u8]));
    const k = bmp.width / pageWidthPt;
    const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const x = Math.round((rect.x + rect.w * frac) * k), y = Math.round(rect.y * k);
    const w = Math.round(rect.w * (1 - frac) * k), h = Math.round(rect.h * k);
    const d = ctx.getImageData(x, y, w, h).data;
    const ch = [[], [], []];
    for (let i = 0; i < d.length; i += 4) { ch[0].push(d[i]); ch[1].push(d[i + 1]); ch[2].push(d[i + 2]); }
    const med = a => [...a].sort((p, q) => p - q)[a.length >> 1];
    const m = ch.map(med);
    let max = 0;
    for (let c3 = 0; c3 < 3; c3++) for (const v of ch[c3]) max = Math.max(max, Math.abs(v - m[c3]));
    return max;
  }, { b64: Buffer.from(bytes).toString("base64"), rect, pageWidthPt, frac });
}
