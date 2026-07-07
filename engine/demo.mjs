import { Workbook } from "./fxd-formula-engine.mjs";
import { readFileSync } from "fs";
const doc = JSON.parse(readFileSync("./schema/sample.fxd.json","utf8"));
const wb = new Workbook().loadDataset(doc.datasets.revenue).recompute();
console.log("Resolved totals from sample.fxd.json:");
console.log("  APAC total (C1):", wb.get("D1"));
console.log("  EMEA total (C2):", wb.get("D2"));
