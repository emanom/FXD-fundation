#!/usr/bin/env node
// Reads an FXD document model JSON from stdin or a file, packs to .fxd on disk.
// Used by the Pandoc Lua custom writer.

import { readFileSync, writeFileSync } from "node:fs";
import { fromModel } from "../writer/fxd-writer.mjs";

const args = process.argv.slice(2);
let input = null;
let output = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "-o" && args[i + 1]) { output = args[++i]; continue; }
  if (!args[i].startsWith("-")) input = args[i];
}

const jsonText = input ? readFileSync(input, "utf8") : readFileSync(0, "utf8");
const model = JSON.parse(jsonText);
if (model.meta && !Array.isArray(model.meta.authors)) model.meta.authors = [];
if (!output) {
  console.error("Usage: node pack-json.mjs model.json -o out.fxd");
  process.exit(1);
}

const doc = fromModel(model);
const buf = await doc.pack({ pretty: true });
writeFileSync(output, buf);
console.error(`Wrote ${output} (${buf.length} bytes)`);
