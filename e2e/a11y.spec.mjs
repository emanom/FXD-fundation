import { test, expect } from "./fixtures.mjs";
import AxeBuilder from "@axe-core/playwright";
import { makePdf, openPdf, KEEP } from "./helpers.mjs";

// Accessibility baseline: axe (WCAG 2.1 A/AA + best practices) on the main states, plus a
// keyboard-only pass. Anything axe reports fails the build; known gaps must be listed here.
const KNOWN = new Set([]);

async function violations(page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze();
  return r.violations.filter(v => !KNOWN.has(v.id)).map(v => `${v.impact} ${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0].target.join(" ")}`);
}

test.describe("accessibility baseline", () => {
  test("reading, editing and the export menu have no axe violations", async ({ page }) => {
    await page.goto("/reader/index.html");
    await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
    expect(await violations(page), "reading view").toEqual([]);
    await page.click("#editBtn");
    expect(await violations(page), "edit mode").toEqual([]);
    await page.click("#exportToggleBtn");
    await expect(page.locator("#exportMenu")).toBeVisible();
    expect(await violations(page), "export menu").toEqual([]);
  });

  test("an opened PDF has no axe violations", async ({ page }) => {
    await openPdf(page, await makePdf());
    expect(await violations(page), "pdf page view").toEqual([]);
  });

  test("the document can be reached and edited with the keyboard alone", async ({ page, browserName }) => {
    // Safari on macOS only tabs to text fields unless the user turns on "Press Tab to highlight each item"
    test.skip(browserName === "webkit" && process.platform === "darwin", "macOS WebKit does not Tab to links and buttons by default");
    await page.goto("/reader/index.html");
    await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
    // first tab stop is the skip link, and it works
    await page.keyboard.press("Tab");
    await expect(page.locator(".skip-link")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#stage")).toBeFocused();

    // every control reached by Tab from the top shows a visible focus indicator
    await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    const bad = [];
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement, cs = getComputedStyle(el);
        const visible = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0 || cs.boxShadow !== "none" || el.matches("input,textarea");
        return { visible: visible || el === document.body, label: `${el.tagName}#${el.id}.${el.className} ${(el.getAttribute("aria-label") || "").slice(0, 30)}`, tag: el.tagName };
      });
      if (!info.visible) bad.push(info.label);
    }
    expect(bad, "controls with no visible focus indicator").toEqual([]);

    // Edit button works from the keyboard and puts the reader in edit mode
    await page.focus("#editBtn");
    await page.keyboard.press("Enter");
    await expect(page.locator("#editBtn")).toHaveAttribute("aria-pressed", "true");
    // an editable block takes focus by keyboard and accepts typing
    const para = page.locator("[contenteditable='true']", { hasText: "This review summarises" }).first();
    await para.focus();
    await page.keyboard.press("End");
    await page.keyboard.type(" Keyboard edit.");
    await expect(para).toContainText("Keyboard edit.");
    // menus open and close from the keyboard
    await page.focus("#exportToggleBtn");
    await page.keyboard.press("Enter");
    await expect(page.locator("#exportMenu")).toBeVisible();
    await expect(page.locator("#exportToggleBtn")).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("#exportMenu")).toBeHidden();
  });
});
