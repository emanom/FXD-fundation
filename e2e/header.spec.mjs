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

  test("clicking the view icon returns to page view", async ({ page }) => {
    for (const vp of [{ name: "desktop", width: 1280, height: 800 }, ...NARROW]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/reader/index.html");
      await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
      await expect(page.locator("#viewGroupToggle")).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("#viewGroupToggle")).toHaveAttribute("aria-label", "Page view");

      await page.locator("#viewGroupToggle").click();
      await page.locator('#viewToggle [data-view="reflow"]').click();
      await expect(page.locator("#stage")).toHaveClass(/reflow/);
      await expect(page.locator("#viewGroupBody")).toBeHidden();
      await expect(page.locator("#viewGroupToggle")).toHaveAttribute("aria-pressed", "false");

      await page.locator("#viewGroupToggle").click();
      await expect(page.locator("#stage")).not.toHaveClass(/reflow/);
      await expect(page.locator(".page").first()).toBeVisible();
      await expect(page.locator('#viewToggle [data-view="page"]')).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("#viewGroupToggle")).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator('#viewToggle [data-view="reflow"]')).toBeVisible();
      await expect(page.locator('#viewToggle [data-view="reflow"]')).toHaveText(/Reflow/);
    }
  });

  test("top-level actions are icons and nested options stay text", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/reader/index.html");
    await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();

    for (const [sel, name, title] of [
      ["#newBtn", "New", "Create a blank document"],
      ["#openBtn", "Open", "Open a document"],
      ["#editBtn", "Edit", "Edit document content"],
      ["#saveBtn", "Save", "Save as .fxd file"],
      ["#viewGroupToggle", "Page view", "Page view"],
    ]) {
      const btn = page.locator(sel);
      await expect(btn, name).toHaveAttribute("aria-label", name);
      await expect(btn, name).toHaveAttribute("title", title);
      expect((await btn.innerText()).trim(), name).toBe("");
      await expect(btn.locator("svg:not([hidden])")).toBeVisible();
    }

    await page.click("#editBtn");
    const edit = page.locator("#editBtn");
    await expect(edit).toHaveAttribute("aria-label", "Done");
    await expect(edit).toHaveAttribute("title", "Finish editing");
    await expect(edit).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#doneIcon")).toBeVisible();
    await expect(page.locator("#editIcon")).toBeHidden();
    expect((await edit.innerText()).trim()).toBe("");
    const cancel = page.locator("#cancelEditBtn");
    await expect(cancel).toHaveAttribute("aria-label", "Cancel");
    await expect(cancel).toHaveAttribute("title", "Discard edits from this session");
    expect((await cancel.innerText()).trim()).toBe("");

    await page.click("#openMenuBtn");
    await expect(page.locator("#openUrlBtn")).toHaveText("Web address");
    await page.keyboard.press("Escape");
    await page.click("#exportToggleBtn");
    await expect(page.locator("#exportPdfLabel")).toHaveText("PDF");
    await expect(page.locator("#exportHtmlBtn")).toContainText("HTML");
    await page.keyboard.press("Escape");
    await page.click("#viewGroupToggle");
    await expect(page.locator('#viewToggle [data-view="page"]')).toHaveText(/Page/);
    await expect(page.locator('#viewToggle [data-view="doclang"]')).toHaveText(/DocLang/);
  });

  test("Web address is an option of Open, including on hover", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/reader/index.html");
    await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
    await expect(page.locator("#recentMenu #openUrlBtn")).toHaveCount(1);
    await expect(page.locator(".header-group-body > #openUrlBtn")).toHaveCount(0);
    await expect(page.locator("#openUrlBtn")).toBeHidden();

    await page.locator("#openBtn").hover();
    await expect(page.locator("#openUrlBtn")).toBeVisible();
    await expect(page.locator("#openUrlBtn")).toHaveText("Web address");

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
      const sampleForm = page.locator("#openSampleFormBtn");
      await expect(sampleForm).toHaveText("Sample form");
      await boxInside(page, sampleForm, `${vp.name} Sample form`);
      const webAddress = page.locator("#openUrlBtn");
      await expect(webAddress).toHaveText("Web address");
      await boxInside(page, webAddress, `${vp.name} Web address`);
      const textFits = await webAddress.evaluate(el => el.scrollWidth <= el.clientWidth + 1);
      expect(textFits, `${vp.name} Web address is clipped`).toBe(true);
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
      await expect(page.locator("#editBtn")).toHaveAttribute("aria-label", "Done");
      await expect(page.locator("#doneIcon")).toBeVisible();
      await boxInside(page, page.locator("#cancelEditBtn"), `${vp.name} Cancel`);
      await boxInside(page, page.locator("#editBtn"), `${vp.name} Done`);
      await boxInside(page, page.locator("#saveBtn"), `${vp.name} Save while editing`);
      await page.click("#cancelEditBtn");
      expect(dialogs, `${vp.name} cancel with no edits`).toEqual([]);
      await expect(page.locator("#editBtn")).toHaveAttribute("aria-label", "Edit");
      await expect(page.locator("#editIcon")).toBeVisible();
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
      await expect(page.locator("#editBtn")).toHaveAttribute("aria-label", "Edit");
      await expect(page.locator("#cancelEditBtn")).toBeHidden();
      await expect(page.getByText("Temporary edit.")).toHaveCount(0);
      await expect(page.getByText("This review summarises").first()).toBeVisible();
    }
  });
});
