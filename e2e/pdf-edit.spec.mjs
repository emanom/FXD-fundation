import { test, expect } from "./fixtures.mjs";
import {
  makePdf, openPdf, replaceParagraph, download, fxdEntries, contains, regionDeviation,
  SECRET, KEEP, REPLACEMENT,
} from "./helpers.mjs";

// Edited text in an imported PDF must not be recoverable from anything the user can save or export.

async function editedParagraph(page) {
  return page.evaluate((needle) => {
    const n = DOC.nodes.find(x => x.pdf && (x.content || []).some(r => (r.text || "").includes(needle)));
    const img = DOC.nodes.find(isFullBleedPageImage);
    return { rect: { ...n.placement }, pageWidth: DOC.page.width, imgSrc: img.src };
  }, REPLACEMENT);
}

test.describe("PDF edit safety", () => {
  test("a saved .fxd has no trace of the replaced text", async ({ page }) => {
    await openPdf(page, await makePdf());
    // control: the untouched import does carry the secret ink, so the pixel check can fail
    const before = await page.evaluate((needle) => {
      const n = DOC.nodes.find(x => x.pdf && (x.content || []).some(r => (r.text || "").includes(needle)));
      return { rect: { ...n.placement }, pageWidth: DOC.page.width, bytes: Array.from(ASSET_BYTES[DOC.nodes.find(isFullBleedPageImage).src]) };
    }, "CONFIDENTIAL");
    expect(await regionDeviation(page, Buffer.from(before.bytes), before.rect, before.pageWidth)).toBeGreaterThan(60);

    await replaceParagraph(page, "CONFIDENTIAL", REPLACEMENT);
    const info = await editedParagraph(page);

    const { bytes } = await download(page, () => page.click("#saveBtn"));
    const entries = await fxdEntries(bytes);
    for (const [path, data] of Object.entries(entries)) {
      expect(contains(data, SECRET), `${path} still contains the replaced text`).toBe(false);
    }
    const doc = JSON.parse(Buffer.from(entries["model/document.json"]).toString());
    const text = JSON.stringify(doc.nodes);
    expect(text).toContain(REPLACEMENT);
    expect(text).toContain(KEEP);

    const img = doc.nodes.find(n => n.type === "image" && n.src === doc.nodes.find(m => m.type === "image").src);
    const raster = entries[img.src];
    expect(raster, "page image missing from the saved file").toBeTruthy();
    expect(await regionDeviation(page, raster, info.rect, info.pageWidth)).toBeLessThan(12);
    // the untouched paragraph must still be in the raster
    const keepRect = await page.evaluate((needle) => ({ ...DOC.nodes.find(x => x.pdf && (x.content || []).some(r => (r.text || "").includes(needle))).placement }), KEEP);
    expect(await regionDeviation(page, raster, keepRect, info.pageWidth)).toBeGreaterThan(60);

    // saving is non-destructive: the live document keeps its original lines for undo
    const live = await page.evaluate((s) => JSON.stringify(DOC.nodes).includes(s), SECRET);
    expect(live).toBe(true);
  });

  test("a saved .fxd reopens with the edit intact", async ({ page }) => {
    await openPdf(page, await makePdf());
    await replaceParagraph(page, "CONFIDENTIAL", REPLACEMENT);
    const { bytes, name } = await download(page, () => page.click("#saveBtn"));
    await page.goto("/reader/index.html");
    await page.setInputFiles("#file", { name, mimeType: "application/zip", buffer: bytes });
    await page.locator(".pdf-line", { hasText: REPLACEMENT }).first().waitFor();
    expect(await page.locator("body").innerText()).not.toContain(SECRET);
    expect(await page.locator("body").innerText()).toContain(KEEP);
  });

  test("exported HTML has no trace of the replaced text", async ({ page }) => {
    await openPdf(page, await makePdf());
    await replaceParagraph(page, "CONFIDENTIAL", REPLACEMENT);
    const info = await editedParagraph(page);
    await page.click("#exportToggleBtn");
    const { bytes } = await download(page, () => page.click("#exportHtmlBtn"));
    const html = Buffer.from(bytes).toString();
    expect(html).not.toContain(SECRET);
    expect(html).toContain(REPLACEMENT);
    const m = /<img src="data:image\/(?:png|jpeg);base64,([^"]+)"/.exec(html);
    expect(m, "page image not embedded").toBeTruthy();
    expect(await regionDeviation(page, Buffer.from(m[1], "base64"), info.rect, info.pageWidth)).toBeLessThan(12);
  });

  test("Export PDF produces a real PDF without the replaced text", async ({ page }) => {
    await openPdf(page, await makePdf());
    await replaceParagraph(page, "CONFIDENTIAL", REPLACEMENT);
    const info = await editedParagraph(page);
    await page.click("#exportToggleBtn");
    await expect(page.locator("#exportPdfLabel")).toHaveText("Export PDF");
    const { bytes, name } = await download(page, () => page.click("#exportPdfBtn"));
    expect(name).toMatch(/\.pdf$/);
    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
    expect(Buffer.from(bytes).includes(Buffer.from(SECRET))).toBe(false);

    const res = await page.evaluate(async ({ b64, rect }) => {
      if (!window.pdfjsLib) {
        await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "vendor/pdf.min.js"; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
      }
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.min.js", location.href).href;
      const bin = atob(b64); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const doc = await pdfjsLib.getDocument({ data: u8 }).promise;
      const pg = await doc.getPage(1);
      const text = (await pg.getTextContent()).items.map(i => i.str).join("\n");
      const vp = pg.getViewport({ scale: 2 });
      const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      await pg.render({ canvasContext: ctx, viewport: vp }).promise;
      // right-hand 45% of the edited paragraph: the old text reached there, the new (shorter) text does not
      const x = Math.round((rect.x + rect.w * 0.55) * 2), y = Math.round(rect.y * 2), w = Math.round(rect.w * 0.45 * 2), h = Math.round(rect.h * 2);
      const d = ctx.getImageData(x, y, w, h).data;
      let min = 255;
      for (let i = 0; i < d.length; i += 4) min = Math.min(min, d[i], d[i + 1], d[i + 2]);
      return { pages: doc.numPages, text, minRight: min };
    }, { b64: Buffer.from(bytes).toString("base64"), rect: info.rect });
    expect(res.pages).toBe(1);
    expect(res.text).toContain(REPLACEMENT);
    expect(res.text).toContain(KEEP);
    expect(res.text).not.toContain(SECRET);
    expect(res.minRight, "old ink still visible in the exported page").toBeGreaterThan(200);
  });

  test("the Redact tool draws a mark that save burns into the page image", async ({ page }) => {
    await openPdf(page, await makePdf());
    await page.click("#editBtn");
    await expect(page.locator("#redactBtn")).toBeVisible();
    await page.click("#redactBtn");
    await expect(page.locator("#redactBtn")).toHaveAttribute("aria-pressed", "true");
    // PointerEvent drag (not page.mouse): Pixel 7 / touch projects do not deliver mouse
    // presses to the page the way desktop Chromium does.
    const box = await page.evaluate((needle) => {
      const n = DOC.nodes.find(x => x.pdf && (x.content || []).some(r => (r.text || "").includes(needle)));
      const pageEl = document.querySelector(".page");
      pageEl.scrollIntoView({ block: "center", inline: "nearest" });
      const r = pageEl.getBoundingClientRect();
      const pw = DOC.page.width, ph = DOC.page.height;
      const p = n.placement;
      const from = { x: r.left + (p.x / pw) * r.width, y: r.top + (p.y / ph) * r.height };
      const to = { x: r.left + ((p.x + p.w) / pw) * r.width, y: r.top + ((p.y + p.h) / ph) * r.height };
      const target = pageEl.querySelector(".grid-layer") || pageEl;
      const fire = (type, x, y, extras = {}) => target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, composed: true,
        clientX: x, clientY: y, pointerId: 1, pointerType: "touch",
        isPrimary: true, buttons: type === "pointerup" ? 0 : 1, ...extras,
      }));
      fire("pointerdown", from.x, from.y);
      fire("pointermove", to.x, to.y);
      fire("pointerup", to.x, to.y);
      return { rect: { ...p }, pageWidth: pw, marks: PDF_REDACTIONS.length };
    }, "CONFIDENTIAL");
    expect(box.marks, "pointer drag should create a redaction mark").toBe(1);
    await expect(page.locator(".pdf-redact-mark")).toHaveCount(1);
    const mark = await page.evaluate(() => PDF_REDACTIONS[0]);
    expect(mark.w).toBeGreaterThan(10);
    expect(mark.h).toBeGreaterThan(4);

    const saved = await download(page, () => page.click("#saveBtn"));
    const entries = await fxdEntries(saved.bytes);
    for (const [path, data] of Object.entries(entries)) {
      expect(contains(data, SECRET), `${path} still contains the redacted text`).toBe(false);
    }
    const doc = JSON.parse(Buffer.from(entries["model/document.json"]).toString());
    expect(JSON.stringify(doc.nodes)).toContain(KEEP);
    // Use the drawn mark (not the original paragraph) for the pixel check — drag edges can be a few points off.
    const raster = entries[doc.nodes.find(n => n.type === "image").src];
    const cover = { x: mark.x + 1, y: mark.y + 1, w: Math.max(2, mark.w - 2), h: Math.max(2, mark.h - 2) };
    expect(await regionDeviation(page, raster, cover, box.pageWidth), "the drawn box should be uniform black").toBeLessThan(12);
  });

  test("a redaction mark is burned into the saved .fxd and the exported PDF", async ({ page }) => {
    await openPdf(page, await makePdf());
    const info = await page.evaluate((needle) => {
      const n = DOC.nodes.find(x => x.pdf && (x.content || []).some(r => (r.text || "").includes(needle)));
      PDF_REDACTIONS = [{ page: n.placement.page ?? 0, ...{ x: n.placement.x, y: n.placement.y, w: n.placement.w, h: n.placement.h } }];
      return { rect: { ...n.placement }, pageWidth: DOC.page.width };
    }, "CONFIDENTIAL");

    const saved = await download(page, () => page.click("#saveBtn"));
    const entries = await fxdEntries(saved.bytes);
    for (const [path, data] of Object.entries(entries)) {
      expect(contains(data, SECRET), `${path} still contains the redacted text`).toBe(false);
    }
    const doc = JSON.parse(Buffer.from(entries["model/document.json"]).toString());
    expect(JSON.stringify(doc.nodes)).toContain(KEEP);
    const raster = entries[doc.nodes.find(n => n.type === "image").src];
    expect(await regionDeviation(page, raster, info.rect, info.pageWidth), "the box should be uniform").toBeLessThan(12);
    const brightest = await page.evaluate(async ({ b64, rect, pw }) => {
      const bin = atob(b64); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([u8]));
      const k = bmp.width / pw;
      const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      const d = ctx.getImageData(Math.round(rect.x * k), Math.round(rect.y * k), Math.round(rect.w * k), Math.round(rect.h * k)).data;
      let max = 0;
      for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i], d[i + 1], d[i + 2]);
      return max;
    }, { b64: Buffer.from(raster).toString("base64"), rect: info.rect, pw: info.pageWidth });
    expect(brightest, "the redacted box should be solid black").toBeLessThan(20);

    await page.click("#exportToggleBtn");
    const pdf = await download(page, () => page.click("#exportPdfBtn"));
    expect(Buffer.from(pdf.bytes).includes(Buffer.from(SECRET))).toBe(false);
    const text = await page.evaluate(async (b64) => {
      if (!window.pdfjsLib) {
        await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "vendor/pdf.min.js"; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
      }
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.min.js", location.href).href;
      const bin = atob(b64); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const d = await pdfjsLib.getDocument({ data: u8 }).promise;
      return (await (await d.getPage(1)).getTextContent()).items.map(i => i.str).join("\n");
    }, Buffer.from(pdf.bytes).toString("base64"));
    expect(text).toContain(KEEP);
    expect(text).not.toContain("CONFIDENTIAL");
  });
});
