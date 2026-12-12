// Node-only DocLang XSD validation via xmllint.
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DOCLANG_VERSION } from "./fxd-to-doclang.mjs";

export const SCHEMA_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "schemas/0.11/doclang.xsd",
);

/**
 * Validate DocLang XML against the vendored v0.11 XSD.
 * @returns {{ ok: boolean, output: string, status?: number }}
 */
export function validateDoclangXml(xml, schemaPath = SCHEMA_PATH) {
  const dir = mkdtempSync(join(tmpdir(), "fxd-dclg-"));
  const xmlPath = join(dir, "document.xml");
  try {
    writeFileSync(xmlPath, xml.endsWith("\n") ? xml : xml + "\n");
    const r = spawnSync("xmllint", ["--noout", "--schema", schemaPath, xmlPath], {
      encoding: "utf8",
    });
    const output = `${r.stderr || ""}${r.stdout || ""}`.trim();
    return { ok: r.status === 0, output, status: r.status };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function schemaVersion(schemaPath = SCHEMA_PATH) {
  try {
    const xsd = readFileSync(schemaPath, "utf8");
    const m = /version="([0-9.]+)"/.exec(xsd);
    return m ? m[1] : DOCLANG_VERSION;
  } catch {
    return DOCLANG_VERSION;
  }
}

// Re-export for convenience so `from "./fxd-to-doclang.mjs"` callers that only
 // need validation can import from here instead.
export { DOCLANG_VERSION } from "./fxd-to-doclang.mjs";
