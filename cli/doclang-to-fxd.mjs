#!/usr/bin/env node
// CLI: import DocLang (.dclg / .dclx) into an FXD package (Phase B).
//
 // Usage: doclang-to-fxd <input.dclg|.dclx> [-o out.fxd] [--json]

import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { createHash } from "node:crypto";
import { SUPPORTED_READ_VERSIONS } from "../conversion/doclang/doclang-to-fxd.mjs";
import { doclangToFxdBytes } from "../conversion/doclang/doclang-to-fxd-pack.mjs";

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
  console.log(`Usage: doclang-to-fxd <input.dclg|.dclx|.xml> [-o out.fxd] [options]

Import DocLang (v${SUPPORTED_READ_VERSIONS.join(" / ")}) into an FXD package (Phase B).

Options:
  -o <path>    Output .fxd path (default: <input>.fxd)
  --json       Print coverage JSON after writing
  --allow-invalid  Pack even if Ajv reports schema warnings

Examples:
  doclang-to-fxd report.dclg
  doclang-to-fxd report.dclx -o report.fxd
`);
  process.exit(args.length === 0 ? 1 : 0);
}

let input = null;
let output = null;
let jsonOut = false;
let allowInvalid = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "-o" && args[i + 1]) { output = args[++i]; continue; }
  if (args[i] === "--json") { jsonOut = true; continue; }
  if (args[i] === "--allow-invalid") { allowInvalid = true; continue; }
  if (!args[i].startsWith("-")) input = args[i];
}

if (!input) {
  console.error("Error: input DocLang file required");
  process.exit(1);
}

try {
  const raw = readFileSync(input);
  const { buffer, model } = await doclangToFxdBytes(raw, {
    filename: basename(input),
    allowInvalid,
  });
  const outPath = output || input.replace(/\.(dclg|dclx|xml)$/i, "") + ".fxd";
  writeFileSync(outPath, buffer);
  const hash = createHash("sha256").update(buffer).digest("hex");
  console.log(`Wrote ${outPath}`);
  console.log(`  sha256: ${hash}`);
  console.log(`  DocLang ${model.coverage.specVersion} → FXD ${model.document.profile}`);
  console.log(`  nodes: ${model.document.nodes.length}, datasets: ${Object.keys(model.datasets).length}`);
  if (model.warnings.length) {
    for (const w of model.warnings) console.log(`  warning: ${w}`);
  }
  if (jsonOut) {
    console.log(JSON.stringify({ outPath, hash, coverage: model.coverage }, null, 2));
  }
} catch (e) {
  console.error(`Error: ${e.message}`);
  if (e.errors) console.error(JSON.stringify(e.errors.slice(0, 5), null, 2));
  process.exit(1);
}
