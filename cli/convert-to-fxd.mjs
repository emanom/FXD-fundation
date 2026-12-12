#!/usr/bin/env node
// CLI: convert a document to .fxd
// Usage: fxd-convert input.md [-o output.fxd]

import { writeFileSync } from "node:fs";
import { convertFileToFxdAsync, supportedFormats } from "../conversion/convert.mjs";

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
  console.log(`Usage: fxd-convert <input> [-o output.fxd]

Convert a document to FXD via Pandoc.

Supported inputs: ${supportedFormats().join(", ")}

Requires: pandoc for most inputs; poppler (pdfinfo, pdftoppm, pdftotext) for PDF facsimiles

Examples:
  fxd-convert report.docx -o report.fxd
  fxd-convert notes.md
  fxd-convert scan.pdf -o scan.fxd
`);
  process.exit(args.length === 0 ? 1 : 0);
}

let input = null;
let output = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "-o" && args[i + 1]) { output = args[++i]; continue; }
  if (!args[i].startsWith("-")) input = args[i];
}

if (!input) {
  console.error("Error: input file required");
  process.exit(1);
}

try {
  const result = await convertFileToFxdAsync(input, { outputPath: output });
  writeFileSync(result.outputPath, result.buffer);
  const m = result.meta;
  console.log(`Wrote ${result.outputPath} (${m.bytes} bytes)`);
  console.log(`  format: ${m.format} | profile: ${m.profile} | nodes: ${m.nodeCount} | integrity: ${m.integrityOk ? "OK" : "FAIL"}`);
  if (m.title) console.log(`  title: ${m.title}`);
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}
