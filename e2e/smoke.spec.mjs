import { test, expect } from "@playwright/test";
import { download } from "./helpers.mjs";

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
});
