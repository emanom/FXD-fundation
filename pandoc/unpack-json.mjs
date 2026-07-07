#!/usr/bin/env node
// Unpack .fxd → JSON document model on stdout (for fxd-reader.lua).

import { readFileSync } from "node:fs";
import { openFxd } from "../writer/fxd-writer.mjs";

const path = process.argv[2];
if (!path) {
  console.error("Usage: node unpack-json.mjs document.fxd");
  process.exit(1);
}

const buf = readFileSync(path);
const { document, datasets } = await openFxd(buf);
const model = { ...document, datasets: datasets || {} };
for (const ds of Object.values(model.datasets)) delete ds.resolved;
process.stdout.write(JSON.stringify(model));
