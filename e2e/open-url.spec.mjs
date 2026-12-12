import { test, expect } from "./fixtures.mjs";
import { createServer } from "node:http";

test.describe("open from address", () => {
  test("Address control fetches same-origin HTML and converts it like a local file", async ({ page, baseURL }) => {
    await page.goto("/reader/index.html");
    await expect(page.locator("#openUrlBtn")).toBeVisible();
    await page.click("#openUrlBtn");
    await expect(page.locator("#openUrlPop")).toBeVisible();
    await expect(page.locator("#openUrlInput")).toBeFocused();

    const sample = new URL("/e2e/fixtures/open-url-sample.html", baseURL).href;
    await page.fill("#openUrlInput", sample);
    await page.click("#openUrlGo");

    await expect(page.getByRole("heading", { name: "Address open heading" }).first()).toBeVisible();
    await expect(page.getByText("Body from a fetched HTML page").first()).toBeVisible();
    // Scripts from the page must not execute; javascript: links are dropped in conversion.
    const leaked = await page.evaluate(() => window.__shouldNotRun === true);
    expect(leaked).toBe(false);
    const hasJsLink = await page.evaluate(() =>
      !!document.querySelector('a[href^="javascript:"], a[href*="javascript:"]'));
    expect(hasJsLink).toBe(false);
  });

  test("Address control explains when CORS blocks the fetch", async ({ page }) => {
    const server = createServer((req, res) => {
      // Intentionally no Access-Control-Allow-Origin → cross-origin fetch fails.
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><body><h1>Secret</h1></body></html>");
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    const blockedUrl = `http://127.0.0.1:${port}/cors-blocked.html`;

    try {
      await page.goto("/reader/index.html");
      await page.click("#openUrlBtn");
      await page.fill("#openUrlInput", blockedUrl);
      await page.click("#openUrlGo");
      await expect(page.locator("#savedToast")).toContainText(/CORS|blocked|unreachable/i, { timeout: 10000 });
      // Document should not have switched to the blocked page content.
      await expect(page.getByRole("heading", { name: "Secret" })).toHaveCount(0);
    } finally {
      await new Promise(r => server.close(r));
    }
  });
});
