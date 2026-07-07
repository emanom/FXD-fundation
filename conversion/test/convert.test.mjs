// Tests for conversion CLI/API core.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import http from "node:http";
import {
  convertFileToFxdAsync,
  convertBufferToFxd,
  hasCommand,
  inferFormat,
  supportedFormats,
} from "../convert.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const minimal = join(root, "corpus/sources/minimal.md");

test("inferFormat detects markdown and pdf", () => {
  assert.equal(inferFormat("a.md"), "markdown");
  assert.equal(inferFormat("a.pdf"), "pdf");
  assert.equal(inferFormat("a.xyz"), null);
});

test("supportedFormats includes pdf", () => {
  assert.ok(supportedFormats().includes("pdf"));
  assert.ok(supportedFormats().includes("md"));
});

test("convertFileToFxdAsync converts minimal.md", { skip: !hasCommand("pandoc") && "pandoc not installed" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fxd-convert-test-"));
  try {
    const out = join(dir, "_out-minimal.fxd");
    const result = await convertFileToFxdAsync(minimal, { outputPath: out });
    assert.ok(result.buffer.length > 100);
    assert.equal(result.buffer[0], 0x50);
    assert.equal(result.meta.integrityOk, true);
    assert.ok(result.meta.nodeCount >= 4);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("convertBufferToFxd converts upload buffer", { skip: !hasCommand("pandoc") && "pandoc not installed" }, async () => {
  const data = readFileSync(minimal);
  const result = await convertBufferToFxd(data, "minimal.md");
  assert.equal(result.meta.format, "markdown");
  assert.equal(result.meta.integrityOk, true);
});

test("convertBufferToFxd converts docx with tables", { skip: !hasCommand("pandoc") && "pandoc not installed" }, async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, readFileSync: read, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "fxd-docx-test-"));
  const md = join(dir, "rich.md");
  const docx = join(dir, "rich.docx");
  writeFileSync(md, "# Title\n\n| A | B |\n|---|---|\n| 1 | 2 |\n");
  execFileSync("pandoc", [md, "-o", docx]);
  const result = await convertBufferToFxd(read(docx), "rich.docx");
  assert.equal(result.meta.format, "docx");
  assert.equal(result.meta.integrityOk, true);
  assert.ok(result.meta.nodeCount >= 2);
  rmSync(dir, { recursive: true });
});

test("convertBufferToFxd promotes Word cover lines to outline headings", { skip: !hasCommand("pandoc") && "pandoc not installed" }, async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, readFileSync: read, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { openFxd } = await import("../../writer/fxd-writer.mjs");
  const dir = mkdtempSync(join(tmpdir(), "fxd-cover-test-"));
  const docx = join(dir, "cover.docx");
  writeFileSync(join(dir, "cover.md"), "FXD\n\nStrategic Redirection Report\n\n1. Executive Summary\n\nBody.\n");
  execFileSync("pandoc", [join(dir, "cover.md"), "-o", docx]);
  const result = await convertBufferToFxd(read(docx), "cover.docx");
  const { index } = await openFxd(result.buffer);
  assert.ok(index.outline.length >= 2, "expected cover + section headings");
  assert.equal(index.outline[0].title, "FXD");
  assert.ok(index.entries.length >= 2, "expected auto-derived index entries");
  assert.ok(index.entries.some(e => e.term === "FXD"));
  assert.ok(index.entries.some(e => e.term === "Executive Summary"));
  rmSync(dir, { recursive: true });
});

test("CLI prints help", () => {
  const out = execFileSync("node", [join(root, "cli/convert-to-fxd.mjs"), "--help"], { encoding: "utf8" });
  assert.match(out, /fxd-convert/);
  assert.match(out, /pandoc/);
});

test("API POST /convert", { skip: !hasCommand("pandoc") && "pandoc not installed" }, async () => {
  const { spawn } = await import("node:child_process");
  const serverPath = join(root, "api/server.mjs");
  const proc = spawn("node", [serverPath], { env: { ...process.env, PORT: "3922" }, stdio: "pipe" });
  await new Promise((r) => setTimeout(r, 400));

  try {
    const data = readFileSync(minimal);
    const res = await fetch("http://localhost:3922/convert", {
      method: "POST",
      headers: { "X-Filename": "minimal.md", "Content-Type": "application/octet-stream" },
      body: data,
    });
    assert.equal(res.status, 200);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf[0], 0x50);
    assert.equal(res.headers.get("x-fxd-integrity"), "ok");
  } finally {
    proc.kill();
  }
});
