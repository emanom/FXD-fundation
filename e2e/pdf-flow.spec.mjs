import { test, expect } from "./fixtures.mjs";
import { download } from "./helpers.mjs";

// Export PDF for flow documents (Markdown, Word, native .fxd): a real PDF drawn from the layout engine.

async function readPdf(page, bytes) {
  return page.evaluate(async (b64) => {
    if (!window.pdfjsLib) {
      await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "vendor/pdf.min.js"; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    }
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.min.js", location.href).href;
    const bin = atob(b64); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const doc = await pdfjsLib.getDocument({ data: u8, isEvalSupported: false }).promise;
    let text = "";
    for (let p = 1; p <= doc.numPages; p++) text += (await (await doc.getPage(p)).getTextContent()).items.map(i => i.str).join(" ") + "\n";
    const meta = await doc.getMetadata();
    return { pages: doc.numPages, text, title: meta.info.Title };
  }, Buffer.from(bytes).toString("base64"));
}

test.describe("flow document PDF export", () => {
  test("the sample exports as a real, searchable PDF", async ({ page }) => {
    await page.goto("/reader/index.html");
    await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
    await page.click("#exportToggleBtn");
    const { bytes, name } = await download(page, () => page.click("#exportPdfBtn"));
    expect(name).toMatch(/\.pdf$/);
    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
    const pdf = await readPdf(page, bytes);
    expect(pdf.pages).toBeGreaterThanOrEqual(2);
    expect(pdf.text).toContain("Northwind Advisory");
    expect(pdf.text).toContain("FY25 Annual Review");
    expect(pdf.text).toContain("This review summarises");
    expect(pdf.title).toBeTruthy();
  });

  test("a table, a list and a code block come through", async ({ page }) => {
    await page.goto("/reader/index.html");
    const md = "# Report\n\n- first item\n- second item\n\n```\nlet x = 1;\n```\n\n| Name | Amount |\n| ---- | ------ |\n| Alpha | 10 |\n| Beta | 25 |\n";
    await page.setInputFiles("#file", { name: "report.md", mimeType: "text/markdown", buffer: Buffer.from(md) });
    await expect(page.getByRole("heading", { name: "Report" }).first()).toBeVisible();
    await page.click("#exportToggleBtn");
    const { bytes } = await download(page, () => page.click("#exportPdfBtn"));
    const pdf = await readPdf(page, bytes);
    pdf.text = pdf.text.replace(/\s+/g, " ");
    for (const s of ["Report", "first item", "second item", "let x = 1;", "Alpha", "Beta", "Amount"]) expect(pdf.text, s).toContain(s);
  });

  test("text the built-in fonts cannot draw falls back to the print dialog instead of writing question marks", async ({ page }) => {
    await page.goto("/reader/index.html");
    await page.evaluate(() => {
      window.__printed = 0;
      new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.tagName === "IFRAME") n.contentWindow.print = () => { window.__printed++; }; }))).observe(document.body, { childList: true });
    });
    await page.setInputFiles("#file", { name: "jp.md", mimeType: "text/markdown", buffer: Buffer.from("# Notes\n\nこんにちは世界\n") });
    await expect(page.getByRole("heading", { name: "Notes" }).first()).toBeVisible();
    await page.click("#exportToggleBtn");
    let downloaded = false;
    page.on("download", () => { downloaded = true; });
    await page.click("#exportPdfBtn");
    await expect(page.locator("#savedToast")).toContainText("print dialog");
    await expect.poll(() => page.evaluate(() => window.__printed)).toBeGreaterThan(0);
    expect(downloaded).toBe(false);
  });
});
