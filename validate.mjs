import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync } from "fs";

const schema = JSON.parse(readFileSync("./schema/fxd-core.schema.json","utf8"));
const doc = JSON.parse(readFileSync("./schema/sample.fxd.json","utf8"));

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);
const ok = validate(doc);
if (ok) { console.log("SAMPLE VALID against FXD-Core schema"); }
else { console.log("INVALID:"); console.log(JSON.stringify(validate.errors, null, 2)); process.exit(1); }
