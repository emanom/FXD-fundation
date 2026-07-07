// Integration test: pandoc corpus/sources/minimal.md → .fxd (requires pandoc on PATH).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { openFxd } from "../../writer/fxd-writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const outDir = mkdtempSync(join(tmpdir(), "fxd-pandoc-test-"));
const out = join(outDir, "_pandoc-out.fxd");
after(() => rmSync(outDir, { recursive: true, force: true }));

function hasPandoc() {
  try {
    execFileSync("pandoc", ["--version"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

test("pandoc converts minimal.md to valid .fxd", { skip: !hasPandoc() && "pandoc not installed" }, async () => {
  const input = join(root, "corpus/sources/minimal.md");
  const writer = join(root, "pandoc/fxd-writer.lua");
  execFileSync("pandoc", [input, "-t", writer, "-o", out], { stdio: "pipe" });

  assert.ok(existsSync(out));
  const buf = readFileSync(out);
  assert.ok(buf.length > 100);
  assert.equal(buf[0], 0x50); // 'P'
  assert.equal(buf[1], 0x4b); // 'K'

  const { manifest, document, integrityOk } = await openFxd(buf);
  assert.equal(manifest.format, "FXD");
  assert.equal(manifest.profile, "FXD-Core");
  assert.equal(integrityOk, true);

  const types = document.nodes.map((n) => n.type);
  assert.ok(types.includes("heading"));
  assert.ok(types.includes("paragraph"));
  assert.ok(types.includes("codeblock"));
  assert.ok(types.includes("list"));

  const cb = document.nodes.find((n) => n.type === "codeblock");
  assert.equal(cb.lang, "javascript");
  assert.match(cb.text, /console\.log/);

  const list = document.nodes.find((n) => n.type === "list");
  assert.equal(list.items.length, 2);
  assert.match(list.items[0][0].text, /Item/);
});

test("pandoc maps horizontal rules to separator paragraphs", { skip: !hasPandoc() && "pandoc not installed" }, async () => {
  const { mkdtempSync, writeFileSync, readFileSync: read, rmSync } = await import("node:fs");
  const { join: j } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(j(tmpdir(), "fxd-hr-"));
  const md = j(dir, "hr.md");
  const outHr = j(dir, "hr.fxd");
  writeFileSync(md, "# Title\n\nIntro.\n\n---\n\n## Next\n");
  const writer = join(root, "pandoc/fxd-writer.lua");
  execFileSync("pandoc", [md, "-t", writer, "-o", outHr], { stdio: "pipe" });
  const { document } = await openFxd(read(outHr));
  const rules = document.nodes.filter(
    (n) => n.type === "paragraph" && n.align === "center" && n.content?.[0]?.text === "---"
  );
  assert.equal(rules.length, 1);
  rmSync(dir, { recursive: true });
});

test("pandoc reads .fxd via fxd-reader.lua to HTML", { skip: !hasPandoc() && "pandoc not installed" }, () => {
  const fxd = join(root, "corpus/files/01-minimal-paragraph.fxd");
  const reader = join(root, "pandoc/fxd-reader.lua");
  const html = execFileSync("pandoc", [fxd, "-f", reader, "-t", "html"], { encoding: "utf8" });
  assert.match(html, /Hello FXD/);
});

const corpusReaderCases = [
  { file: "02-headings.fxd", pattern: /Title/ },
  { file: "03-list.fxd", pattern: /First/ },
  { file: "04-codeblock.fxd", pattern: /function greet/ },
  { file: "08-footnotes.fxd", pattern: /Claim/ },
  { file: "10-multilingual.fxd", pattern: /Bonjour/ },
];

for (const { file, pattern } of corpusReaderCases) {
  test(`fxd-reader.lua reads ${file}`, { skip: !hasPandoc() && "pandoc not installed" }, () => {
    const fxd = join(root, "corpus/files", file);
    const reader = join(root, "pandoc/fxd-reader.lua");
    const text = execFileSync("pandoc", [fxd, "-f", reader, "-t", "plain"], { encoding: "utf8" });
    assert.match(text, pattern);
  });
}

test("Haskell-packed .fxd opens with JS integrity check", { skip: !hasPandoc() && "pandoc not installed" }, async () => {
  const { mkdtempSync, readFileSync: read, rmSync } = await import("node:fs");
  const { join: j } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { execFileSync: exec } = await import("node:child_process");
  const dir = mkdtempSync(j(tmpdir(), "fxd-hs-"));
  const hsOut = j(dir, "hs.fxd");
  exec("cabal", ["run", "-v0", "write-fxd-sample", "--", hsOut], {
    cwd: j(root, "pandoc-fxd"),
    stdio: "pipe",
  });
  const buf = read(hsOut);
  const { integrityOk, document } = await openFxd(buf);
  assert.equal(integrityOk, true);
  assert.equal(document.nodes[0].content[0].text, "Interop");
  rmSync(dir, { recursive: true });
});

function hasHaskellCli() {
  try {
    execFileSync("cabal", ["run", "-v0", "pandoc-fxd", "--", "--help"], {
      cwd: join(root, "pandoc-fxd"),
      stdio: "pipe",
    });
    return hasPandoc();
  } catch {
    return false;
  }
}

test("Haskell CLI converts typed-table.md to FXD-Tables", { skip: !hasHaskellCli() && "pandoc-fxd CLI not available" }, async () => {
  const { mkdtempSync, readFileSync: read, rmSync } = await import("node:fs");
  const { join: j } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { execFileSync: exec } = await import("node:child_process");
  const dir = mkdtempSync(j(tmpdir(), "fxd-cli-table-"));
  const outFxd = j(dir, "table.fxd");
  const input = join(root, "corpus/sources/typed-table.md");
  exec("cabal", ["run", "-v0", "pandoc-fxd", "--", "to-fxd", "-i", input, "-o", outFxd], {
    cwd: join(root, "pandoc-fxd"),
    stdio: "pipe",
  });
  const { manifest, document } = await openFxd(read(outFxd));
  assert.equal(manifest.profile, "FXD-Tables");
  assert.ok(document.nodes.some((n) => n.type === "table"));
  rmSync(dir, { recursive: true });
});

test("Haskell CLI --resolve-formulas adds resolved cache", { skip: !hasHaskellCli() && "pandoc-fxd CLI not available" }, async () => {
  const { mkdtempSync, readFileSync: read, rmSync } = await import("node:fs");
  const { join: j } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { execFileSync: exec } = await import("node:child_process");
  const dir = mkdtempSync(j(tmpdir(), "fxd-cli-resolve-"));
  const outFxd = j(dir, "resolved.fxd");
  const input = join(root, "corpus/sources/typed-table.md");
  exec(
    "cabal",
    ["run", "-v0", "pandoc-fxd", "--", "to-fxd", "-i", input, "-o", outFxd, "--resolve-formulas"],
    { cwd: join(root, "pandoc-fxd"), stdio: "pipe" }
  );
  const { datasets } = await openFxd(read(outFxd));
  const ds = Object.values(datasets || {})[0];
  assert.ok(ds?.resolved, "expected resolved snapshot on dataset");
  rmSync(dir, { recursive: true });
});
