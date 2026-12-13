import { test, expect } from "./fixtures.mjs";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ARTICLE_URL = "https://support.fyi.app/hc/en-us/articles/360028296491-Documents-overview";
const ARTICLE_API = "https://support.fyi.app/api/v2/help_center/en-us/articles/360028296491.json";
const recorded = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/zendesk-documents-overview.json", import.meta.url)), "utf8"));
const HOSTILE = `<script>window.__shouldNotRun = true;</script><p><a href="javascript:alert(1)">bad link</a></p>`;
const GIF_1x1 = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
const EMAIL_AUTOFILE = "https://support.fyi.app/hc/en-us/articles/360042991771";

async function fulfillArticleIcons(page) {
  await page.route(/https:\/\/support\.fyi\.app\/hc\/article_attachments\//, async route => {
    await route.fulfill({
      status: 200,
      contentType: "image/gif",
      headers: { "access-control-allow-origin": "*" },
      body: GIF_1x1,
    });
  });
}

function articleDocument(bodyExtra = "") {
  const title = recorded.article.title;
  const body = String(recorded.article.body || "") + bodyExtra;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;
}

function withHostileArticle(jsonText) {
  const data = JSON.parse(jsonText);
  const article = data.article || {};
  return JSON.stringify({
    article: {
      id: article.id,
      title: article.title,
      html_url: article.html_url,
      body: String(article.body || "") + HOSTILE,
    },
  });
}

async function articleJsonForTest(route) {
  let raw = "";
  try {
    const upstream = await route.fetch();
    if (upstream.ok()) raw = await upstream.text();
  } catch { /* live help center unreachable from this run */ }
  if (!raw) raw = JSON.stringify(recorded);
  return withHostileArticle(raw);
}

async function openAddressDialog(page) {
  await page.click("#openMenuBtn");
  await expect(page.locator("#recentMenu")).toBeVisible();
  await expect(page.locator("#openUrlBtn")).toBeVisible();
  await page.click("#openUrlBtn");
}

test.describe("open from address", () => {
  test("Address control fetches same-origin HTML and converts it like a local file", async ({ page, baseURL }) => {
    await page.goto("/reader/index.html");
    await expect(page.locator("#openUrlBtn")).toBeHidden();
    await openAddressDialog(page);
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

  test("Address opens a Zendesk help-center article that sends no CORS headers", async ({ page }) => {
    await fulfillArticleIcons(page);
    await page.route(ARTICLE_API, async route => {
      const body = await articleJsonForTest(route);
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body,
      });
    });

    await page.goto("/reader/index.html");
    await openAddressDialog(page);
    await page.fill("#openUrlInput", ARTICLE_URL);
    await page.click("#openUrlGo");

    await expect(page.getByRole("heading", { name: "Documents overview" }).first()).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("FYI provides a central location").first()).toBeVisible();
    await expect(page.getByText("bad link").first()).toBeVisible();
    await expect(page.locator(`.doc a[href="${EMAIL_AUTOFILE}"]`)).toBeVisible();
    await expect(page.locator(".doc img").first()).toBeVisible();
    const leaked = await page.evaluate(() => window.__shouldNotRun === true);
    expect(leaked).toBe(false);
    const hasJsLink = await page.evaluate(() =>
      !!document.querySelector('a[href^="javascript:"], a[href*="javascript:"]'));
    expect(hasJsLink).toBe(false);
    await expect(page.locator("#openUrlError")).toBeHidden();
  });

  test("Address opens a public page with no CORS headers through the relay", async ({ page }) => {
    // example.com sends no Access-Control-Allow-Origin, so the direct fetch fails in the browser.
    // Playwright's route.fulfill does not enforce CORS, so this test lets that direct fetch hit
    // the network and only steps in for the relay. If the relay cannot be reached, the recorded
    // article is replayed through the same relay URL.
    const pageUrl = "https://example.com/";
    await fulfillArticleIcons(page);
    let relayHits = 0;
    await page.route(/https:\/\/proxy\.cors\.dev\/https:\/\/example\.com\/?$/, async route => {
      relayHits += 1;
      expect(route.request().url()).toContain("https://example.com/");
      let body = "";
      try {
        const upstream = await route.fetch();
        if (upstream.ok()) {
          const text = await upstream.text();
          if (text.includes("Example Domain")) {
            body = text.includes("</body>") ? text.replace("</body>", `${HOSTILE}</body>`) : text + HOSTILE;
          }
        }
      } catch { /* relay unreachable */ }
      if (!body) body = articleDocument(HOSTILE);
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        headers: { "access-control-allow-origin": "*" },
        body,
      });
    });

    await page.goto("/reader/index.html");
    await openAddressDialog(page);
    await page.fill("#openUrlInput", pageUrl);
    await page.click("#openUrlGo");

    await expect(page.getByRole("heading", { name: /Example Domain|Documents overview/ }).first()).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("bad link").first()).toBeVisible();
    expect(relayHits).toBe(1);
    const leaked = await page.evaluate(() => window.__shouldNotRun === true);
    expect(leaked).toBe(false);
    const hasJsLink = await page.evaluate(() =>
      !!document.querySelector('a[href^="javascript:"], a[href*="javascript:"]'));
    expect(hasJsLink).toBe(false);
  });

  test("Address explains when a page still cannot be loaded", async ({ page }) => {
    const server = createServer((req, res) => {
      // Intentionally no Access-Control-Allow-Origin. Loopback must not be sent to the public relay.
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><body><h1>Secret</h1></body></html>");
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    const blockedUrl = `http://127.0.0.1:${port}/cors-blocked.html`;
    const relayed = [];
    page.on("request", req => {
      if (req.url().includes("proxy.cors.dev")) relayed.push(req.url());
    });

    try {
      await page.goto("/reader/index.html");
      await openAddressDialog(page);
      await page.fill("#openUrlInput", blockedUrl);
      await page.click("#openUrlGo");
      await expect(page.locator("#openUrlPop")).toBeVisible();
      await expect(page.locator("#openUrlError")).toBeVisible();
      await expect(page.locator("#openUrlError")).toContainText(/could not be loaded/i);
      await expect(page.locator("#openUrlError")).toContainText(/does not allow the browser to read it/i);
      await expect(page.getByRole("heading", { name: "Secret" })).toHaveCount(0);
      expect(relayed).toEqual([]);
    } finally {
      await new Promise(r => server.close(r));
    }
  });
});
