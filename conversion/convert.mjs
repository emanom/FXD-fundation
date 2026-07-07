// Core conversion: document file/buffer → .fxd via Pandoc (+ pdftotext for PDF).

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, unlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, extname, basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openFxd } from "../writer/fxd-writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, "..");
export const FXD_WRITER = join(ROOT, "pandoc/fxd-writer.lua");
export const PROMOTE_HEADINGS = join(ROOT, "pandoc/promote-headings.lua");

const EXT_FORMAT = {
  ".md": "markdown",
  ".markdown": "markdown",
  ".html": "html",
  ".htm": "html",
  ".docx": "docx",
  ".tex": "latex",
  ".latex": "latex",
  ".rst": "rst",
  ".org": "org",
  ".odt": "odt",
  ".epub": "epub",
  ".txt": "markdown",
};

export function hasCommand(cmd) {
  try {
    execFileSync("which", [cmd], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

export function inferFormat(filename) {
  const ext = extname(filename || "").toLowerCase();
  if (ext === ".pdf") return "pdf";
  return EXT_FORMAT[ext] || null;
}

export function supportedFormats() {
  return [...Object.keys(EXT_FORMAT).map((e) => e.slice(1)), "pdf"];
}

function run(cmd, args, opts = {}) {
  const encoding = opts.encoding ?? "utf8";
  const r = spawnSync(cmd, args, { encoding, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    const err = r.stderr ?? r.stdout ?? "";
    const msg = (Buffer.isBuffer(err) ? err.toString("utf8") : String(err)).trim()
      || `${cmd} exited ${r.status}`;
    throw new Error(msg);
  }
  return r;
}

function pdfToMarkdown(pdfPath) {
  if (!hasCommand("pdftotext")) {
    throw new Error("pdftotext not found (install poppler: brew install poppler)");
  }
  const text = run("pdftotext", ["-layout", pdfPath, "-"]).stdout || "";
  const title = basename(pdfPath, extname(pdfPath));
  return `# ${title}\n\n> Converted from PDF via pdftotext; structure is heuristic.\n\n${text}`;
}

/**
 * Convert a document on disk to .fxd.
 * @param {string} inputPath
 * @param {{ outputPath?: string, profile?: string }} opts
 * @returns {{ buffer: Buffer, outputPath: string, meta: object }}
 */
export function convertFileToFxd(inputPath, opts = {}) {
  const absIn = resolve(inputPath);
  const format = inferFormat(absIn);
  if (!format) {
    throw new Error(`Unsupported extension "${extname(absIn)}". Supported: ${supportedFormats().join(", ")}`);
  }
  if (!hasCommand("pandoc")) {
    throw new Error("pandoc not found (install: brew install pandoc)");
  }

  const outputPath = resolve(opts.outputPath || absIn.replace(/\.[^.]+$/, "") + ".fxd");
  const tmpDir = mkdtempSync(join(tmpdir(), "fxd-convert-"));
  let pandocInput = absIn;
  let cleanup = [];

  try {
    if (format === "pdf") {
      const mdPath = join(tmpDir, "from-pdf.md");
      writeFileSync(mdPath, pdfToMarkdown(absIn), "utf8");
      pandocInput = mdPath;
      cleanup.push(mdPath);
    }

    const pandocArgs = [pandocInput];
    if (format === "docx" || format === "odt") {
      pandocArgs.push("-M", "fxd-promote-cover=true", "--lua-filter", PROMOTE_HEADINGS);
    }
    pandocArgs.push("-t", FXD_WRITER, "-o", outputPath);
    run("pandoc", pandocArgs);

    const buffer = readFileSync(outputPath);

    return {
      buffer,
      outputPath,
      meta: {
        format,
        input: absIn,
        bytes: buffer.length,
      },
    };
  } finally {
    for (const f of cleanup) {
      try { unlinkSync(f); } catch {}
    }
    try { rmSync(tmpDir, { recursive: true }); } catch {}
  }
}

/**
 * Async variant with full integrity check.
 */
export async function convertFileToFxdAsync(inputPath, opts = {}) {
  const result = convertFileToFxd(inputPath, opts);
  const { manifest, document, integrityOk } = await openFxd(result.buffer);
  result.meta.profile = manifest.profile;
  result.meta.integrityOk = integrityOk;
  result.meta.title = document.meta?.title;
  result.meta.nodeCount = document.nodes?.length ?? 0;
  return result;
}

/**
 * Convert an in-memory upload to .fxd.
 * @param {Buffer} data
 * @param {string} filename — used for format detection
 * @param {{ profile?: string }} opts
 */
export async function convertBufferToFxd(data, filename, opts = {}) {
  const format = inferFormat(filename);
  if (!format) {
    throw new Error(`Unsupported filename "${filename}"`);
  }
  const tmpDir = mkdtempSync(join(tmpdir(), "fxd-upload-"));
  const inputPath = join(tmpDir, basename(filename) || `upload${extname(filename) || ".md"}`);
  writeFileSync(inputPath, data);
  try {
    return await convertFileToFxdAsync(inputPath, opts);
  } finally {
    try { rmSync(tmpDir, { recursive: true }); } catch {}
  }
}
