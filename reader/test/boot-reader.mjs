// One jsdom boot for the reader. Tests that open reader/index.html share the
// CSS, image, crypto and blob-URL shims so they cannot drift apart.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TextEncoder, TextDecoder } from "node:util";
import { webcrypto } from "node:crypto";
import { JSDOM, VirtualConsole } from "jsdom";
import JSZipNode from "jszip";

const here = dirname(fileURLToPath(import.meta.url));
const htmlPath = join(here, "../index.html");
const fixturePath = join(here, "fixtures/test-fixture.fxd");

// jsdom does not implement CSS.escape, which the reader uses for outline ids.
const cssShim = { escape: (s) => String(s).replace(/[^a-zA-Z0-9_\u00A0-\uFFFF-]/g, (c) => "\\" + c) };

export const tick = () => new Promise((r) => setTimeout(r, 0));

function toArrayBuffer(buf) {
  if (buf instanceof ArrayBuffer) return buf;
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

/**
 * @param {{ extra?: string, beforeParse?: (window: object) => void, buffer?: ArrayBuffer|Uint8Array|Buffer, loadFixture?: boolean }} [opts]
 * `loadFixture` opens reader/test/fixtures/test-fixture.fxd. `buffer` opens those bytes instead.
 * Pass `extra` script text to publish reader functions on `window`.
 */
export async function bootReader(opts = {}) {
  const html = readFileSync(htmlPath, "utf8");
  const inline = html.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/\/\/ ---- try to auto-load[\s\S]*$/, "")
    + (opts.extra || "")
    + ((opts.buffer || opts.loadFixture) ? "\nwindow.__bootLoadFxd = loadFxd;" : "");
  const domHtml = html
    .replace(/<script>[\s\S]*?<\/script>/, "")
    .replace(/<script src="[^"]*"><\/script>/g, "");
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push(e.message));
  const dom = new JSDOM(domHtml, {
    runScripts: "dangerously",
    virtualConsole: vc,
    beforeParse(window) {
      window.JSZip = JSZipNode;
      window.TextEncoder = TextEncoder;
      window.TextDecoder = TextDecoder;
      window.requestAnimationFrame = (cb) => { cb(0); return 0; };
      window.CSS = cssShim;
      // jsdom never fetches images, so img.complete stays false and waitForImagesIn hangs.
      Object.defineProperty(window.HTMLImageElement.prototype, "complete", { get: () => true, configurable: true });
      try { Object.defineProperty(window, "crypto", { value: webcrypto, configurable: true }); } catch { /* already present */ }
      let i = 0;
      window.URL.createObjectURL = () => "blob:fake/" + (i++);
      window.URL.revokeObjectURL = () => {};
      opts.beforeParse?.(window);
    },
  });
  const s = dom.window.document.createElement("script");
  s.textContent = inline;
  dom.window.document.body.appendChild(s);
  if (opts.buffer || opts.loadFixture) {
    const raw = opts.buffer || readFileSync(fixturePath);
    await dom.window.__bootLoadFxd(toArrayBuffer(raw));
    await tick();
  }
  return { window: dom.window, d: dom.window.document, errors };
}
