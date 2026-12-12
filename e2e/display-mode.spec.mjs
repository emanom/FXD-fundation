import { test, expect } from "./fixtures.mjs";

// Phone and iPad widths used to clip the start of "Original" because that
// control sat beside "Expand" in a toolbar that overflowed to the left.
const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "ipad", width: 768, height: 1024 },
  { name: "ipad-landscape", width: 1024, height: 768 },
  { name: "ipad-pro-landscape", width: 1194, height: 834 },
];

async function pageWidth(page) {
  return page.locator(".page").first().evaluate(el => Math.round(el.getBoundingClientRect().width));
}

/** The whole label, including the first letter, is on screen and hittable. */
async function expectFullLabel(page, label) {
  const btn = page.locator("#displayModeBtn");
  await expect(btn).toHaveText(label);
  await expect(page.locator("#displayToggle button")).toHaveCount(1);
  const info = await btn.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getClientRects()[0];
    const box = el.getBoundingClientRect();
    const y = text.top + text.height / 2;
    const describe = node => {
      if (!node) return null;
      const id = node.id ? `#${node.id}` : "";
      const cls = typeof node.className === "string" ? node.className : "";
      return `${node.tagName}${id}${cls ? "." + cls.split(/\s+/).slice(0, 2).join(".") : ""}`;
    };
    const hit = x => {
      const node = document.elementFromPoint(x, y);
      return { ok: node === el || !!(node && el.contains(node)), node: describe(node) };
    };
    const start = hit(text.left + 1);
    const end = hit(Math.max(text.left + 1, text.right - 1));
    return {
      ok: !!text
        && text.width > 8
        && text.left >= -0.5
        && text.right <= window.innerWidth + 0.5
        && text.left >= box.left - 1
        && text.right <= box.right + 1
        && start.ok
        && end.ok
        && el.scrollWidth <= el.clientWidth + 1,
      label: el.textContent,
      textL: Math.round(text.left),
      textR: Math.round(text.right),
      btnL: Math.round(box.left),
      btnR: Math.round(box.right),
      vw: window.innerWidth,
      start,
      end,
    };
  });
  expect(info.ok, `${label} is clipped (${JSON.stringify(info)})`).toBe(true);
}

test.describe("page width button", () => {
  test("keeps the full label visible and switches Original and Expand", async ({ page }) => {
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/reader/index.html");
      await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
      const btn = page.locator("#displayModeBtn");
      await expect(btn).toBeEnabled();

      await expectFullLabel(page, "Expand");
      await expect(btn).toHaveAttribute("title", "Expand page to window width");
      const originalWidth = await pageWidth(page);

      await btn.click();
      await expect(page.locator("body")).toHaveClass(/display-fit/);
      await expectFullLabel(page, "Original");
      await expect(btn).toHaveAttribute("title", "Show pages at original size");
      await expect.poll(() => pageWidth(page), { message: `${vp.name}: Expand should change page width` }).not.toBe(originalWidth);

      await btn.click();
      await expect(page.locator("body")).not.toHaveClass(/display-fit/);
      await expectFullLabel(page, "Expand");
      await expect.poll(() => pageWidth(page), { message: `${vp.name}: Original should restore page width` }).toBe(originalWidth);
    }
  });
});
