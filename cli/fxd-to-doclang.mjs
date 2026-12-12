#!/usr/bin/env node
// CLI: export an FXD document to DocLang v0.11 (.dclg XML or .dclx OPC archive).
 //
 // Usage: fxd-to-doclang <input.fxd> [-o out.dclg|.dclx] [--format dclg|dclx] [--validate] [--source file.pdf]

import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { openFxd } from "../writer/fxd-writer.mjs";
import {
  fxdToDoclang,
  sha256hex,
  DOCLANG_VERSION,
  FXD_NS,
} from "../conversion/doclang/fxd-to-doclang.mjs";
import { validateDoclangXml } from "../conversion/doclang/validate.mjs";

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
  console.log(`Usage: fxd-to-doclang <input.fxd> [-o out.dclg|.dclx] [options]

Export an FXD document to DocLang ${DOCLANG_VERSION} (Phase A).

Options:
  -o <path>           Output path (default: <input>.dclg or .dclx)
  --format dclg|dclx  Output format (default: inferred from -o, else dclg)
  --validate          Validate emitted XML against vendored DocLang XSD
  --source <file>     Include original source bytes as the OPC \`source\` part (.dclx only)
  --json              Print coverage JSON to stdout after writing

Examples:
  fxd-to-doclang report.fxd
  fxd-to-doclang report.fxd -o report.dclx --format dclx --validate
  fxd-to-doclang report.fxd -o report.dclx --source original.pdf
`);
  process.exit(args.length === 0 ? 1 : 0);
}

let input = null;
let output = null;
let format = null;
let validate = false;
let sourcePath = null;
let jsonOut = false;

for (let i = 0; i < args.length; i++) {
  if (args[i] === "-o" && args[i + 1]) { output = args[++i]; continue; }
  if (args[i] === "--format" && args[i + 1]) { format = args[++i]; continue; }
  if (args[i] === "--validate") { validate = true; continue; }
  if (args[i] === "--source" && args[i + 1]) { sourcePath = args[++i]; continue; }
  if (args[i] === "--json") { jsonOut = true; continue; }
  if (!args[i].startsWith("-")) input = args[i];
}

if (!input) {
  console.error("Error: input .fxd file required");
  process.exit(1);
}

if (!format) {
  if (output && /\.dclx$/i.test(output)) format = "dclx";
  else format = "dclg";
}

try {
  const buffer = readFileSync(input);
  const opened = await openFxd(buffer);
  const source = sourcePath
    ? { bytes: readFileSync(sourcePath), name: basename(sourcePath) }
    : null;
  const result = await fxdToDoclang(opened, { format, source });

  if (validate) {
    const v = validateDoclangXml(result.xml);
    if (!v.ok) {
      console.error("DocLang XSD validation failed:");
      console.error(v.output);
      process.exit(2);
    }
  }

  const outPath = output || input.replace(/\.fxd$/i, "") + (format === "dclx" ? ".dclx" : ".dclg");
  if (format === "dclx") {
    writeFileSync(outPath, result.bytes);
  } else {
    writeFileSync(outPath, result.xml);
  }

  const hash = sha256hex(format === "dclx" ? result.bytes : result.xml);
  console.log(`Wrote ${outPath}`);
  console.log(`  format: DocLang ${DOCLANG_VERSION} (${format})`);
  console.log(`  sha256: ${hash}`);
  console.log(`  fxd extension ns: ${FXD_NS}`);
  if (validate) console.log("  schema: valid");
  if (result.coverage.skipped.length) {
    console.log(`  skipped: ${result.coverage.skipped.length} node(s)`);
  }
  if (jsonOut) {
    console.log(JSON.stringify({ outPath, hash, coverage: result.coverage }, null, 2));
  }
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}
