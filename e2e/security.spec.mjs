import { test, expect } from "./fixtures.mjs";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import JSZip from "jszip";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sha = b => createHash("sha256").update(b).digest("hex");

/** Rebuild an .fxd with the given edits and a manifest that matches, so only the content is hostile. */
async function craft({ edit, extra = {}, limits = {} }) {
  const zip = await JSZip.loadAsync(readFileSync(join(root, "reader/sample.fxd")));
  const doc = JSON.parse(await zip.file("model/document.json").async("string"));
  edit?.(doc);
  zip.file("model/document.json", JSON.stringify(doc));
  for (const [path, data] of Object.entries(extra)) zip.file(path, data);
  const parts = {};
  for (const path of Object.keys(zip.files)) {
    if (zip.files[path].dir || path === "manifest.json") continue;
    parts[path] = sha(await zip.file(path).async("nodebuffer"));
  }
  const manifest = JSON.parse(await zip.file("manifest.json").async("string"));
  zip.file("manifest.json", JSON.stringify({ ...manifest, parts }));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

test.describe("untrusted .fxd files", () => {
  test("a hostile file cannot run script or contact another server", async ({ page }) => {
    const evil = [];
    await page.route("**://evil.test/**", route => { evil.push(route.request().url()); route.abort(); });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" onload="window.__pwned=1"><script>window.__pwned=2</script><circle r="5" onclick="window.__pwned=3"/></svg>`;
    const buffer = await craft({
      extra: { "assets/evil.svg": svg },
      edit(doc) {
        doc.nodes.unshift(
          { id: "x1", type: "paragraph", content: [
            { type: "link", text: "click me", href: "java\tscript:window.__pwned=4" },
            { type: "link", text: "data link", href: "data:text/html,<script>window.__pwned=5</script>" },
            { type: "text", text: "red text", color: "red;background:url(http://evil.test/css.png)" },
            { type: "image", src: "http://evil.test/inline.png", alt: "remote inline" },
          ] },
          { id: "x2", type: "image", src: "http://evil.test/pixel.png", alt: "remote block" },
          { id: "x3", type: "image", src: "assets/evil.svg", alt: "svg with script" },
          { id: "x4", type: "image", src: "constructor", alt: "proto key" },
        );
      },
    });
    await page.goto("/reader/index.html");
    await page.setInputFiles("#file", { name: "hostile.fxd", mimeType: "application/zip", buffer });
    await expect(page.getByText("click me").first()).toBeVisible();
    await page.waitForTimeout(500);

    const hrefs = await page.$$eval("a", as => as.filter(a => /click me|data link/.test(a.textContent)).map(a => a.getAttribute("href")));
    expect(hrefs).toEqual(["#", "#"]);
    await page.getByText("click me").first().evaluate(el => el.click());
    expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
    expect(evil, "requests to the attacker's server").toEqual([]);
    expect(await page.locator("img[src^='http']").count()).toBe(0);
    expect(await page.evaluate(() => document.body.innerHTML.includes("evil.test"))).toBe(false);
    // the SVG shows as an image, not as live markup
    expect(await page.locator("svg[onload], svg script").count()).toBe(0);
  });

  test("files that expand too much are refused before they are read", async ({ page }) => {
    await page.goto("/reader/index.html");
    const refuse = async (buffer, pattern) => {
      await page.setInputFiles("#file", { name: "big.fxd", mimeType: "application/zip", buffer });
      await expect(page.locator("#savedToast")).toContainText(pattern);
      // still showing the document that was open before
      await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();
    };
    // 20,001 entries
    await refuse(await craft({ extra: Object.fromEntries(Array.from({ length: 20001 }, (_, i) => [`assets/n${i}.txt`, "x"])) }), /too large to open safely/);
    // a 70 MB JSON entry that deflates to ~70 KB
    await refuse(await craft({ extra: { "model/data/huge.json": Buffer.alloc(70 * 1024 * 1024, 32) } }), /too large to open safely/);
  });

  test("a file that is not a valid model is rejected with a message", async ({ page }) => {
    await page.goto("/reader/index.html");
    const buffer = await craft({ edit(doc) { doc.nodes = "nope"; } });
    await page.setInputFiles("#file", { name: "bad.fxd", mimeType: "application/zip", buffer });
    await expect(page.locator("#savedToast")).toContainText(/not a valid \.fxd/);
  });

  test("a crafted ?api= link cannot point the converter at another site", async ({ page }) => {
    const seen = [];
    await page.route("**://attacker.test/**", route => { seen.push(route.request().url()); route.abort(); });
    await page.goto("/reader/index.html?api=https://attacker.test");
    await page.setInputFiles("#file", { name: "x.odt", mimeType: "application/octet-stream", buffer: Buffer.from("not really odt") });
    await page.waitForTimeout(800);
    expect(seen).toEqual([]);
  });
});
