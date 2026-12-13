#!/usr/bin/env node
// Keeps the Content-Security-Policy <meta> in reader/index.html in step with its inline script.
//
// The reader is one HTML file with one inline <script>. A CSP can allow that script by hash, so
// pages hosted on GitHub Pages (which cannot set headers) still refuse injected script.
// The hash changes whenever the script does:
//
//   npm run build:csp          rewrite the meta tag
//   node scripts/reader-csp.mjs --check   fail if it is stale (also run by npm test)
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "reader", "index.html");

export function inlineScriptHash(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if (scripts.length !== 1) throw new Error(`expected exactly one inline <script>, found ${scripts.length}`);
  return "sha256-" + createHash("sha256").update(scripts[0][1]).digest("base64");
}

export function policy(hash) {
  return [
    "default-src 'none'",
    `script-src 'self' '${hash}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    // http(s): user-initiated Address fetches (the page, its raster images, a public article API, or the HTML relay).
    // script-src stays locked to this site plus the inline-script hash.
    "connect-src 'self' http://localhost:3920 http://127.0.0.1:3920 https: http:",
    "worker-src 'self' blob:",
    "frame-src about: blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

const META = /<meta http-equiv="Content-Security-Policy" id="reader-csp" content="[^"]*">\n?/;
export function withPolicy(html) {
  const tag = `<meta http-equiv="Content-Security-Policy" id="reader-csp" content="${policy(inlineScriptHash(html))}">\n`;
  if (META.test(html)) return html.replace(META, tag);
  return html.replace(/(<meta name="viewport"[^>]*>\n)/, `$1${tag}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = readFileSync(file, "utf8");
  const next = withPolicy(html);
  if (process.argv.includes("--check")) {
    if (next !== html) { console.error("reader/index.html CSP hash is stale: run `npm run build:csp`"); process.exit(1); }
    console.log("CSP hash is current");
  } else if (next !== html) {
    writeFileSync(file, next);
    console.log("updated CSP meta in reader/index.html");
  } else console.log("CSP meta already current");
}
