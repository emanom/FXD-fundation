// Validate every .fxd in corpus/files against the FXD-Core schema (via open + model check).

import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openFxd } from "../writer/fxd-writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(readFileSync(join(here, "../schema/fxd-core.schema.json"), "utf8"));
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);

const dir = join(here, "files");
const files = readdirSync(dir).filter((f) => f.endsWith(".fxd"));
let failed = 0;

for (const file of files) {
  const buf = readFileSync(join(dir, file));
  const { document, datasets, integrityOk } = await openFxd(buf);
  const cleanDatasets = {};
  for (const [k, ds] of Object.entries(datasets)) {
    cleanDatasets[k] = { columns: ds.columns, rows: ds.rows };
  }
  const model = { ...document, datasets: cleanDatasets };
  const ok = validate(model);
  if (!ok || !integrityOk) {
    console.error("FAIL", file, validate.errors || "integrity");
    failed++;
  } else {
    console.log("OK", file);
  }
}

if (failed) process.exit(1);
console.log(`Validated ${files.length} corpus files.`);
