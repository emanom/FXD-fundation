import { test, expect } from "./fixtures.mjs";
import { download } from "./helpers.mjs";
import JSZip from "jszip";

async function tinyDocx(text) {
  const z = new JSZip();
  z.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  z.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  z.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  return z.generateAsync({ type: "nodebuffer" });
}

// Core reader journey on every browser engine: open, edit, save, reopen, export, import.

test.describe("reader smoke", () => {
  test("opens the sample without script errors", async ({ page }) => {
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto("/reader/index.html");
    await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
    expect(errors.filter(e => !/favicon/i.test(e))).toEqual([]);
  });

  test("edit, save, reopen and export", async ({ page }) => {
    await page.goto("/reader/index.html");
    await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
    await page.click("#editBtn");
    const para = page.locator("[contenteditable='true']", { hasText: "This review summarises" }).first();
    await para.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Edited in the smoke test.");
    await page.evaluate(() => document.activeElement && document.activeElement.blur());

    const saved = await download(page, () => page.click("#saveBtn"));
    expect(saved.name).toMatch(/\.fxd$/);
    expect(saved.bytes.subarray(0, 2).toString()).toBe("PK");

    await page.goto("/reader/index.html");
    await page.setInputFiles("#file", { name: saved.name, mimeType: "application/zip", buffer: saved.bytes });
    await expect(page.getByText("Edited in the smoke test.").first()).toBeVisible();

    await page.click("#exportToggleBtn");
    const html = await download(page, () => page.click("#exportHtmlBtn"));
    expect(html.bytes.toString()).toContain("Edited in the smoke test.");
  });

  test("imports Markdown in the browser", async ({ page }) => {
    await page.goto("/reader/index.html");
    await page.setInputFiles("#file", { name: "note.md", mimeType: "text/markdown", buffer: Buffer.from("# Smoke heading\n\nSome *body* text.\n") });
    await expect(page.getByRole("heading", { name: "Smoke heading" }).first()).toBeVisible();
    await expect(page.getByText("Some body text.").first()).toBeVisible();
  });

  test("imports Word and HTML in the browser", async ({ page }) => {
    await page.goto("/reader/index.html");
    await page.setInputFiles("#file", { name: "memo.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: await tinyDocx("Word body text") });
    await expect(page.getByText("Word body text").first()).toBeVisible();
    await page.setInputFiles("#file", { name: "page.html", mimeType: "text/html", buffer: Buffer.from("<h1>Html heading</h1><p>Html body</p>") });
    await expect(page.getByRole("heading", { name: "Html heading" }).first()).toBeVisible();
  });
});
