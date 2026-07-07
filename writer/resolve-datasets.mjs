#!/usr/bin/env node
// Resolve formula cells in a single FXD dataset JSON object (stdin → stdout).
// Used by pandoc-fxd when packing FXD-Tables documents.

import { readFileSync } from "node:fs";
import { Workbook } from "../engine/fxd-formula-engine.mjs";

const ds = JSON.parse(readFileSync(0, "utf8"));
const wb = new Workbook().loadDataset(ds).recompute();
ds.resolved = wb.snapshot();
process.stdout.write(JSON.stringify(ds));
