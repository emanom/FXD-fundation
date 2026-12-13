import { test, expect } from "./fixtures.mjs";

const NARROW = [
  { name: "phone", width: 390, height: 844 },
  { name: "ipad", width: 768, height: 1024 },
  { name: "ipad-landscape", width: 1024, height: 768 },
];

async function boxInside(page, locator, label) {
  await expect(locator, label).toBeVisible();
  const info = await locator.evaluate(el => {
    const box = el.getBoundingClientRect();
    const x = box.left + Math.min(box.width / 2, 8);
    const y = box.top + box.height / 2;
    const hit = document.elementFromPoint(x, y);
    return {
      ok: box.width > 8
        && box.height > 8
        && box.left >= -0.5
        && box.right <= window.innerWidth + 0.5
        && box.top >= -0.5
        && box.bottom <= window.innerHeight + 0.5
        && (hit === el || !!(hit && el.contains(hit))),
      l: Math.round(box.left),
      r: Math.round(box.right),
      t: Math.round(box.top),
      b: Math.round(box.bottom),
      vw: window.innerWidth,
      vh: window.innerHeight,
      hit: hit && (hit.id ? `#${hit.id}` : hit.tagName),
    };
  });
  expect(info.ok, `${label} is clipped (${JSON.stringify(info)})`).toBe(true);
}

test.describe("reader header", () => {
  test("view options appear on hover", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/reader/index.html");
    await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
    await expect(page.locator("#viewGroupBody")).toBeHidden();

    await page.locator("#viewGroupToggle").hover();
    await expect(page.locator('#viewToggle [data-view="page"]')).toBeVisible();
    await expect(page.locator('#viewToggle [data-view="reflow"]')).toBeVisible();
    await expect(page.locator('#viewToggle [data-view="doclang"]')).toBeVisible();
    await expect(page.locator('#viewToggle [data-view="source"]')).toBeVisible();
    await expect(page.locator("#viewGroupToggle")).toHaveAttribute("aria-expanded", "true");

    await page.locator(".brand").hover();
    await expect(page.locator("#viewGroupBody")).toBeHidden();
    await expect(page.locator("#viewGroupToggle")).toHaveAttribute("aria-expanded", "false");
  });

  test("Address is an option of Open, including on hover", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/reader/index.html");
    await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
    await expect(page.locator("#recentMenu #openUrlBtn")).toHaveCount(1);
    await expect(page.locator(".header-group-body > #openUrlBtn")).toHaveCount(0);
    await expect(page.locator("#openUrlBtn")).toBeHidden();

    await page.locator("#openBtn").hover();
    await expect(page.locator("#openUrlBtn")).toBeVisible();
    await expect(page.locator("#openUrlBtn")).toHaveText("Address");

    await page.locator(".brand").hover();
    await expect(page.locator("#openUrlBtn")).toBeHidden();

    await page.click("#openMenuBtn");
    await expect(page.locator("#openUrlBtn")).toBeVisible();
    await expect(page.locator("#openMenuBtn")).toHaveAttribute("aria-expanded", "true");
  });

  test("Export is an option of Save, including on hover", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/reader/index.html");
    await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
    await expect(page.locator("#saveWrap #exportMenu")).toHaveCount(1);
    await expect(page.locator("#exportToggleBtn")).toHaveText("");
    await expect(page.locator("#exportToggleBtn")).toHaveAttribute("aria-label", "Export");
    const labels = await page.locator("header button").evaluateAll(btns =>
      btns.map(b => (b.innerText || "").trim()).filter(t => t === "Export"));
    expect(labels).toEqual([]);

    await expect(page.locator("#exportMenu")).toBeHidden();
    await page.locator("#saveBtn").hover();
    await expect(page.locator("#exportHtmlBtn")).toBeVisible();
    await expect(page.locator("#exportPdfBtn")).toBeVisible();
    await expect(page.locator("#exportDoclangBtn")).toBeVisible();
    await expect(page.locator("#exportPrintBtn")).toBeVisible();

    await page.locator(".brand").hover();
    await expect(page.locator("#exportMenu")).toBeHidden();
  });

  test("view, Open and Save options stay fully visible on a phone and on iPad", async ({ page }) => {
    for (const vp of NARROW) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/reader/index.html");
      await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();

      for (const [sel, label] of [
        ["#newBtn", "New"],
        ["#openBtn", "Open"],
        ["#openMenuBtn", "Open options"],
        ["#editBtn", "Edit"],
        ["#saveBtn", "Save"],
        ["#exportToggleBtn", "Export"],
        ["#displayModeBtn", "page width"],
        ["#viewGroupToggle", "View"],
      ]) {
        await boxInside(page, page.locator(sel), `${vp.name} ${label}`);
      }

      await page.click("#viewGroupToggle");
      const options = page.locator("#viewGroupBody button:visible");
      const n = await options.count();
      expect(n, `${vp.name} view options`).toBeGreaterThan(2);
      for (let i = 0; i < n; i++) await boxInside(page, options.nth(i), `${vp.name} view option ${i}`);
      await page.keyboard.press("Escape");

      await page.click("#openMenuBtn");
      await boxInside(page, page.locator("#openUrlBtn"), `${vp.name} Address`);
      await page.keyboard.press("Escape");

      await page.click("#exportToggleBtn");
      await boxInside(page, page.locator("#exportHtmlBtn"), `${vp.name} HTML export`);
      await boxInside(page, page.locator("#exportPdfBtn"), `${vp.name} PDF export`);
      await page.keyboard.press("Escape");
    }
  });

  test("Cancel discards edits from this session and stays on screen", async ({ page }) => {
    const dialogs = [];
    page.on("dialog", d => { dialogs.push(d.message()); d.accept(); });

    for (const vp of NARROW) {
      dialogs.length = 0;
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/reader/index.html");
      await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
      await expect(page.locator("#cancelEditBtn")).toBeHidden();

      await page.click("#editBtn");
      await expect(page.locator("#editBtn")).toHaveText("Done");
      await boxInside(page, page.locator("#cancelEditBtn"), `${vp.name} Cancel`);
      await boxInside(page, page.locator("#editBtn"), `${vp.name} Done`);
      await boxInside(page, page.locator("#saveBtn"), `${vp.name} Save while editing`);
      await page.click("#cancelEditBtn");
      expect(dialogs, `${vp.name} cancel with no edits`).toEqual([]);
      await expect(page.locator("#editBtn")).toHaveText("Edit");
      await expect(page.locator("#cancelEditBtn")).toBeHidden();

      await page.click("#editBtn");
      const para = page.locator("[contenteditable='true']", { hasText: "This review summarises" }).first();
      await para.click();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type("Temporary edit.");
      await page.evaluate(() => { const el = document.activeElement; if (el && el.blur) el.blur(); });
      await expect(page.getByText("Temporary edit.").first()).toBeVisible();
      dialogs.length = 0;
      await page.click("#cancelEditBtn");
      expect(dialogs.join("\n")).toMatch(/Discard edits from this session/);
      await expect(page.locator("#editBtn")).toHaveText("Edit");
      await expect(page.locator("#cancelEditBtn")).toBeHidden();
      await expect(page.getByText("Temporary edit.")).toHaveCount(0);
      await expect(page.getByText("This review summarises").first()).toBeVisible();
    }
  });
});
