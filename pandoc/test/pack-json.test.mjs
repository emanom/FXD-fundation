// Test pack-json.mjs (Pandoc bridge pack step) without requiring Pandoc.

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { openFxd } from "../../writer/fxd-writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const packScript = join(here, "../pack-json.mjs");

test("pack-json.mjs packs a model JSON to .fxd", async () => {
  const model = {
    version: "1.0",
    profile: "FXD-Core",
    meta: { title: "From JSON", language: "en" },
    page: { width: 612, height: 792, unit: "pt", margins: { top: 72, right: 72, bottom: 72, left: 72 } },
    nodes: [
      { id: "h1", type: "heading", level: 1, content: [{ type: "text", text: "Hi" }] },
      { id: "cb1", type: "codeblock", lang: "lua", text: "print('ok')" },
    ],
  };
  const jsonPath = join(here, "_test-model.json");
  const fxdPath = join(here, "_test-out.fxd");
  writeFileSync(jsonPath, JSON.stringify(model));
  execFileSync("node", [packScript, jsonPath, "-o", fxdPath], { stdio: "pipe" });
  const buf = readFileSync(fxdPath);
  const { document, integrityOk } = await openFxd(buf);
  assert.equal(document.meta.title, "From JSON");
  assert.equal(document.nodes[1].type, "codeblock");
  assert.equal(integrityOk, true);
  unlinkSync(jsonPath);
  unlinkSync(fxdPath);
});
