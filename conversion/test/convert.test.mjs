// Tests for conversion CLI/API core.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir, homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import http from "node:http";
import {
  convertFileToFxdAsync,
  convertBufferToFxd,
  hasCommand,
  inferFormat,
  supportedFormats,
  readPdfInfo,
} from "../convert.mjs";
import { openFxd } from "../../writer/fxd-writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const minimal = join(root, "corpus/sources/minimal.md");
const popplerOk = hasCommand("pdftoppm") && hasCommand("pdfinfo") && hasCommand("pdftotext");
const resumePdf = join(
  homedir(),
  "Downloads/Emmanuel Letellier - Resume - Senior IT Professional.pdf",
);

test("inferFormat detects markdown and pdf", () => {
  assert.equal(inferFormat("a.md"), "markdown");
  assert.equal(inferFormat("a.pdf"), "pdf");
  assert.equal(inferFormat("a.xyz"), null);
});

test("assignAlignment detects centred and right-aligned lines", async () => {
  const { assignAlignment } = await import("../pdf-layout.mjs");
  const L = (x, w) => ({ x, w });
  // page 612pt wide, text block spans 72..540
  const body = L(72, 468), centred = L(206, 200), right = L(480, 60), left = L(72, 150), narrowMid = L(150, 120);
  const lines = assignAlignment([body, centred, right, left, narrowMid], 612);
  assert.equal(body.align, undefined, "full-width line stays left");
  assert.equal(centred.align, "center");
  assert.equal(right.align, "right");
  assert.equal(left.align, undefined);
  assert.equal(narrowMid.align, undefined);
  assert.equal(lines.length, 5);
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

test("convertBufferToFxd: cover heuristic stops at the first real heading (short body lines stay body text)", { skip: !hasCommand("pandoc") && "pandoc not installed" }, async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, readFileSync: read, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { openFxd } = await import("../../writer/fxd-writer.mjs");
  const dir = mkdtempSync(join(tmpdir(), "fxd-cover-test2-"));
  try {
    writeFileSync(join(dir, "g.md"), "# Guide\n\nRun this\n\nnpm install\n\nAnother short line\n");
    execFileSync("pandoc", [join(dir, "g.md"), "-o", join(dir, "g.docx")]);
    const result = await convertBufferToFxd(read(join(dir, "g.docx")), "g.docx");
    const { index } = await openFxd(result.buffer);
    assert.deepEqual(index.outline.map((o) => o.title), ["Guide"]);
  } finally {
    rmSync(dir, { recursive: true });
  }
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

function makeTinyPdf(dir) {
  // Minimal valid 1-page Letter PDF with selectable text (no pdflatex required).
  const pdf = join(dir, "tiny.pdf");
  const stream = "BT /F1 24 Tf 72 720 Td (Hello facsimile) Tj ET\n";
  const objects = [
    "1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n",
    "2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n",
    "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj\n",
    `4 0 obj<< /Length ${Buffer.byteLength(stream)} >>stream\n${stream}endstream\nendobj\n`,
    "5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "utf8"));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(body, "utf8");
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += xref;
  body += `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  writeFileSync(pdf, body);
  return pdf;
}

test("PDF facsimile conversion embeds page images + text", {
  skip: !popplerOk && "poppler (pdfinfo/pdftoppm/pdftotext) not installed",
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fxd-pdf-test-"));
  try {
    const pdf = makeTinyPdf(dir);
    const out = join(dir, "tiny.fxd");
    const result = await convertFileToFxdAsync(pdf, { outputPath: out });
    assert.equal(result.meta.format, "pdf");
    assert.equal(result.meta.integrityOk, true);
    assert.equal(result.meta.import?.kind, "pdf-facsimile");

    const { document, assets } = await openFxd(result.buffer);
    assert.equal(document.page.width, 612);
    assert.equal(document.page.height, 792);
    assert.equal(document.page.margins?.top, 0);
    assert.equal(document.meta.import?.kind, "pdf-facsimile");

    const pageImages = document.nodes.filter(
      (n) => n.type === "image" && n.placement?.mode === "fixed",
    );
    assert.ok(pageImages.length >= 1, "expected at least one fixed page image");
    assert.equal(pageImages.length, document.meta.import.pages);
    for (const img of pageImages) {
      assert.ok(assets[img.src]?.length > 100, `missing asset ${img.src}`);
      assert.equal(img.placement.x, 0);
      assert.equal(img.placement.y, 0);
      assert.equal(img.placement.w, 612);
      assert.equal(img.placement.h, 792);
    }

    const textNodes = document.nodes.filter((n) => n.type === "paragraph" && n.provenance);
    assert.ok(textNodes.length >= 1, "expected extracted text paragraphs");
    if (hasCommand("pdftohtml")) {
      const line = textNodes.find((n) => n.pdf);
      assert.ok(line, "expected positioned (editable) text lines");
      assert.equal(line.placement.mode, "fixed");
      assert.equal(line.placement.x, 72);
      assert.equal(document.styles.typeScale[line.style].size, 24);
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("resume PDF facsimile (local acceptance)", {
  skip: (!popplerOk && "poppler not installed")
    || (!existsSync(resumePdf) && "resume PDF not in Downloads"),
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fxd-resume-test-"));
  try {
    const info = readPdfInfo(resumePdf);
    assert.equal(info.pages, 3);
    assert.equal(info.width, 612);
    assert.equal(info.height, 792);

    const out = join(dir, "resume.fxd");
    const result = await convertFileToFxdAsync(resumePdf, { outputPath: out });
    assert.equal(result.meta.integrityOk, true);
    assert.equal(result.meta.import?.kind, "pdf-facsimile");
    assert.equal(result.meta.import?.pages, 3);

    const { document, assets } = await openFxd(result.buffer);
    const pageImages = document.nodes.filter(
      (n) => n.type === "image" && n.placement?.mode === "fixed",
    );
    assert.equal(pageImages.length, 3);
    assert.equal(Object.keys(assets).length, 3);
    assert.ok(document.nodes.some((n) => n.type === "paragraph"));
  } finally {
    rmSync(dir, { recursive: true });
  }
});
