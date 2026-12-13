import { test, expect } from "./fixtures.mjs";

// Phone and iPad widths used to clip the page-width control when its label
// was a word sitting in a toolbar that overflowed to the left.
const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "ipad", width: 768, height: 1024 },
  { name: "ipad-landscape", width: 1024, height: 768 },
  { name: "ipad-pro-landscape", width: 1194, height: 834 },
];

async function pageWidth(page) {
  return page.locator(".page").first().evaluate(el => Math.round(el.getBoundingClientRect().width));
}

/** The icon button, including its glyph, is fully on screen and hittable. */
async function expectFullControl(page, label) {
  const btn = page.locator("#displayModeBtn");
  await expect(btn).toHaveAttribute("aria-label", label);
  await expect(page.locator("#displayToggle button")).toHaveCount(1);
  await expect(btn).toHaveText("");
  const info = await btn.evaluate(el => {
    const box = el.getBoundingClientRect();
    const svg = [...el.querySelectorAll("svg")].find(node => !node.hasAttribute("hidden"));
    const glyph = svg ? svg.getBoundingClientRect() : null;
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const hit = document.elementFromPoint(x, y);
    const describe = node => {
      if (!node) return null;
      const id = node.id ? `#${node.id}` : "";
      const cls = typeof node.className === "string" ? node.className : "";
      return `${node.tagName}${id}${cls ? "." + cls.split(/\s+/).slice(0, 2).join(".") : ""}`;
    };
    const onScreen = box.width >= 28
      && box.height >= 24
      && box.left >= -0.5
      && box.right <= window.innerWidth + 0.5
      && box.top >= -0.5
      && box.bottom <= window.innerHeight + 0.5
      && glyph
      && glyph.width >= 12
      && glyph.height >= 12
      && glyph.left >= box.left - 1
      && glyph.right <= box.right + 1
      && glyph.top >= box.top - 1
      && glyph.bottom <= box.bottom + 1
      && glyph.left >= -0.5
      && glyph.right <= window.innerWidth + 0.5
      && (hit === el || !!(hit && el.contains(hit)));
    return {
      ok: onScreen,
      label: el.getAttribute("aria-label"),
      hit: describe(hit),
      box: { l: Math.round(box.left), r: Math.round(box.right), t: Math.round(box.top), b: Math.round(box.bottom) },
      glyph: glyph && { l: Math.round(glyph.left), r: Math.round(glyph.right), w: Math.round(glyph.width) },
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  });
  expect(info.ok, `${label} is clipped (${JSON.stringify(info)})`).toBe(true);
}

test.describe("page width button", () => {
  test("keeps the full icon visible and switches expand and original size", async ({ page }) => {
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/reader/index.html");
      await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
      const btn = page.locator("#displayModeBtn");
      await expect(btn).toBeEnabled();
      await expect(page.locator("#displayIconExpand")).toBeVisible();
      await expect(page.locator("#displayIconOriginal")).toBeHidden();

      await expectFullControl(page, "Expand page to window width");
      const originalWidth = await pageWidth(page);

      await btn.click();
      await expect(page.locator("body")).toHaveClass(/display-fit/);
      await expect(page.locator("#displayIconExpand")).toBeHidden();
      await expect(page.locator("#displayIconOriginal")).toBeVisible();
      await expectFullControl(page, "Show pages at original size");
      await expect.poll(() => pageWidth(page), { message: `${vp.name}: expand should change page width` }).not.toBe(originalWidth);

      await btn.click();
      await expect(page.locator("body")).not.toHaveClass(/display-fit/);
      await expect(page.locator("#displayIconExpand")).toBeVisible();
      await expectFullControl(page, "Expand page to window width");
      await expect.poll(() => pageWidth(page), { message: `${vp.name}: original size should restore page width` }).toBe(originalWidth);
    }
  });
});
