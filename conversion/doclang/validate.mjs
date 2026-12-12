// Node-only DocLang XSD validation via xmllint.
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DOCLANG_VERSION } from "./fxd-to-doclang.mjs";

const SCHEMAS_DIR = join(dirname(fileURLToPath(import.meta.url)), "schemas");

export const SCHEMA_PATH = join(SCHEMAS_DIR, "0.11/doclang.xsd");

/** Resolve vendored XSD for a MAJOR.MINOR version (falls back to 0.11). */
export function schemaPathForVersion(version) {
  const mm = /^(\d+)\.(\d+)/.exec(String(version || ""));
  if (mm) {
    const key = `${mm[1]}.${mm[2]}`;
    const p = join(SCHEMAS_DIR, key, "doclang.xsd");
    if (existsSync(p)) return p;
  }
  return SCHEMA_PATH;
}

/**
 * Validate DocLang XML against a vendored XSD (default: v0.11, or the document's version).
 * @returns {{ ok: boolean, output: string, status?: number, schemaPath?: string }}
 */
export function validateDoclangXml(xml, schemaPath) {
  let path = schemaPath;
  if (!path) {
    const m = /\bversion\s*=\s*"(\d+\.\d+(?:\.\d+)?)"/.exec(xml);
    path = schemaPathForVersion(m?.[1]);
  }
  const dir = mkdtempSync(join(tmpdir(), "fxd-dclg-"));
  const xmlPath = join(dir, "document.xml");
  try {
    writeFileSync(xmlPath, xml.endsWith("\n") ? xml : xml + "\n");
    const r = spawnSync("xmllint", ["--noout", "--schema", path, xmlPath], {
      encoding: "utf8",
    });
    if (r.error) {
      return {
        ok: false,
        output: `xmllint unavailable (${r.error.message}). Install libxml2-utils.`,
        status: r.status ?? -1,
        schemaPath: path,
      };
    }
    const output = `${r.stderr || ""}${r.stdout || ""}`.trim();
    return { ok: r.status === 0, output, status: r.status, schemaPath: path };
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
