#!/usr/bin/env node
// Build the assets the single-file reader loads for in-browser conversion:
//
//   reader/fxd-convert.js                    bundle of conversion/browser/* (classic script, no deps)
//   reader/fxd-doclang.js                    FXD ↔ DocLang export and import (uses page JSZip)
//   reader/vendor/mammoth.browser.min.js     DOCX -> HTML   (mammoth, BSD-2-Clause)
//   reader/vendor/pdf.min.js                 PDF parsing    (pdf.js 3.x classic build, Apache-2.0)
//   reader/vendor/pdf.worker.min.js          pdf.js worker
//   reader/vendor/pdf-lib.min.js             PDF writing for Export PDF (pdf-lib, MIT)
//
// The outputs are committed so the reader works from file:// or any static host without a
// build step. Re-run after changing conversion/browser/* or bumping mammoth / pdfjs-dist:
//
//   npm run build:reader-libs

import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleOptions, doclangBundleOptions } from "./reader-libs-config.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const reader = join(root, "reader");
const vendor = join(reader, "vendor");
mkdirSync(vendor, { recursive: true });

const pkgVersion = (name) => JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8")).version;

await build(bundleOptions(root, join(reader, "fxd-convert.js")));
await build(doclangBundleOptions(root, join(reader, "fxd-doclang.js")));

const copies = [
  ["mammoth/mammoth.browser.min.js", "mammoth.browser.min.js"],
  ["mammoth/LICENSE", "LICENSE-mammoth.txt"],
  ["pdfjs-dist/build/pdf.min.js", "pdf.min.js"],
  ["pdfjs-dist/build/pdf.worker.min.js", "pdf.worker.min.js"],
  ["pdfjs-dist/LICENSE", "LICENSE-pdfjs.txt"],
  ["pdf-lib/dist/pdf-lib.min.js", "pdf-lib.min.js"],
  ["pdf-lib/LICENSE.md", "LICENSE-pdf-lib.txt"],
];
for (const [from, to] of copies) copyFileSync(join(root, "node_modules", from), join(vendor, to));

const kb = (p) => `${Math.round(statSync(p).size / 1024)} KB`;
console.log(`reader/fxd-convert.js               ${kb(join(reader, "fxd-convert.js"))}`);
console.log(`reader/fxd-doclang.js               ${kb(join(reader, "fxd-doclang.js"))}`);
for (const f of ["mammoth.browser.min.js", "pdf.min.js", "pdf.worker.min.js", "pdf-lib.min.js"]) {
  console.log(`reader/vendor/${f.padEnd(24)} ${kb(join(vendor, f))}`);
}
console.log(`mammoth ${pkgVersion("mammoth")}, pdfjs-dist ${pkgVersion("pdfjs-dist")}, pdf-lib ${pkgVersion("pdf-lib")}`);
