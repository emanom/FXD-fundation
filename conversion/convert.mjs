// Core conversion: document file/buffer → .fxd via Pandoc (+ Poppler for PDF facsimiles).

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, unlinkSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, extname, basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FxdDocument, openFxd, text } from "../writer/fxd-writer.mjs";
import { extractPositionedLines, groupParagraphs, round2 } from "./pdf-layout.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, "..");
// Pandoc is an external process and cannot read inside an Electron app.asar archive,
// so the Lua filters are unpacked next to it (app.asar.unpacked, see app/package.json).
const unasar = (p) => p.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
export const FXD_WRITER = unasar(join(ROOT, "pandoc/fxd-writer.lua"));
export const PROMOTE_HEADINGS = unasar(join(ROOT, "pandoc/promote-headings.lua"));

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

const PDF_RASTER_DPI = 150;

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

function requirePoppler() {
  for (const cmd of ["pdfinfo", "pdftoppm", "pdftotext"]) {
    if (!hasCommand(cmd)) {
      throw new Error(`${cmd} not found (install poppler: brew install poppler)`);
    }
  }
}

/**
 * Parse pdfinfo stdout into page geometry and metadata.
 * @param {string} pdfPath
 */
export function readPdfInfo(pdfPath) {
  const out = run("pdfinfo", [pdfPath]).stdout || "";
  const pagesMatch = /^Pages:\s+(\d+)/m.exec(out);
  const sizeMatch = /^Page size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts/m.exec(out);
  const titleMatch = /^Title:\s+(.+)$/m.exec(out);
  if (!pagesMatch || !sizeMatch) {
    throw new Error(`Could not parse pdfinfo for ${basename(pdfPath)}`);
  }
  return {
    pages: Number(pagesMatch[1]),
    width: Number(sizeMatch[1]),
    height: Number(sizeMatch[2]),
    title: titleMatch ? titleMatch[1].trim() : null,
  };
}

function extractPdfText(pdfPath) {
  return run("pdftotext", ["-layout", pdfPath, "-"]).stdout || "";
}

function textBlocksFromPdf(raw) {
  return String(raw)
    .replace(/\u00a0/g, " ")
    .split(/\n{2,}/)
    .map((block) => block.replace(/[ \t]+\n/g, "\n").trim())
    .filter(Boolean);
}

/**
 * Convert a PDF to .fxd as a visual facsimile (page rasters) plus a text layer.
 * @param {string} pdfPath
 * @param {{ outputPath?: string }} opts
 */
export async function pdfToFxd(pdfPath, opts = {}) {
  requirePoppler();
  const absIn = resolve(pdfPath);
  const info = readPdfInfo(absIn);
  const sourceName = basename(absIn);
  const title = info.title || basename(absIn, extname(absIn));
  const outputPath = resolve(opts.outputPath || absIn.replace(/\.[^.]+$/, "") + ".fxd");

  const tmpDir = mkdtempSync(join(tmpdir(), "fxd-pdf-"));
  const prefix = join(tmpDir, "page");
  try {
    run("pdftoppm", ["-png", "-r", String(PDF_RASTER_DPI), absIn, prefix]);
    const pngs = readdirSync(tmpDir)
      .filter((f) => /^page-\d+\.png$/i.test(f))
      .sort((a, b) => {
        const na = Number(/^page-(\d+)\.png$/i.exec(a)?.[1] || 0);
        const nb = Number(/^page-(\d+)\.png$/i.exec(b)?.[1] || 0);
        return na - nb;
      });
    if (!pngs.length) {
      throw new Error("pdftoppm produced no page images");
    }

    const pageCount = Math.max(info.pages, pngs.length);
    const doc = new FxdDocument({
      profile: "FXD-Core",
      title,
      page: {
        width: info.width,
        height: info.height,
        unit: "pt",
        margins: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    });
    doc.doc.meta.generator = "fxd-pdf-facsimile/0.1";
    doc.doc.meta.import = {
      kind: "pdf-facsimile",
      pages: pageCount,
      source: sourceName,
      dpi: PDF_RASTER_DPI,
    };

    for (let i = 0; i < pngs.length; i++) {
      const buf = readFileSync(join(tmpDir, pngs[i]));
      const src = doc.asset(buf, "png");
      doc.image(src, `Page ${i + 1}`, {
        placement: {
          mode: "fixed",
          page: i,
          x: 0,
          y: 0,
          w: info.width,
          h: info.height,
        },
        provenance: {
          generatedBy: "pdftoppm",
          source: sourceName,
        },
      });
    }

    let positioned = null;
    if (hasCommand("pdftohtml")) {
      try {
        positioned = extractPositionedLines(absIn, [{ width: info.width, height: info.height }]);
      } catch {
        positioned = null;
      }
    }

    if (positioned && positioned.some((p) => p.lines.length)) {
      // Editable text boxes at the exact original position/size/colour of each line.
      const styleNames = new Map();
      const styleFor = (font) => {
        const size = round2(font.size);
        const key = `${font.family}|${size}`;
        if (!styleNames.has(key)) {
          const name = `pdf-${styleNames.size}`;
          styleNames.set(key, name);
          doc.doc.styles.typeScale[name] = { family: font.family || "sans-serif", size };
        }
        return styleNames.get(key);
      };
      doc.doc.meta.import.layout = "positioned-text";
      for (const page of positioned) {
        const pageIndex = page.number - 1;
        // one node per paragraph: editing wraps the whole block, while the original
        // line geometry is kept so the untouched page still matches the PDF exactly
        for (const block of groupParagraphs(page.lines)) {
          doc.paragraph(block.runs, {
            style: styleFor(block.font),
            placement: {
              mode: "fixed",
              page: pageIndex,
              x: block.x,
              y: block.y,
              w: block.w,
              h: block.h,
            },
            provenance: { generatedBy: "pdftohtml", source: sourceName },
            pdf: {
              para: `${pageIndex}.${block.para}`,
              ...(block.align ? { align: block.align } : {}),
              lines: block.lines,
            },
          });
        }
      }
    } else {
      // Fallback (no pdftohtml or no text): flowing text from pdftotext.
      const blocks = textBlocksFromPdf(extractPdfText(absIn));
      for (const block of blocks) {
        const plain = block.replace(/\n/g, " ").replace(/[ \t]{2,}/g, " ").trim();
        if (!plain) continue;
        doc.paragraph([text(plain)], {
          provenance: {
            generatedBy: "pdftotext",
            source: sourceName,
          },
        });
      }
    }

    const buffer = await doc.pack();
    writeFileSync(outputPath, buffer);

    return {
      buffer,
      outputPath,
      meta: {
        format: "pdf",
        input: absIn,
        bytes: buffer.length,
      },
    };
  } finally {
    try { rmSync(tmpDir, { recursive: true }); } catch {}
  }
}

/**
 * Convert a document on disk to .fxd (sync path — not for PDF).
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
  if (format === "pdf") {
    throw new Error("PDF conversion is async; use convertFileToFxdAsync");
  }
  if (!hasCommand("pandoc")) {
    throw new Error("pandoc not found (install: brew install pandoc)");
  }

  const outputPath = resolve(opts.outputPath || absIn.replace(/\.[^.]+$/, "") + ".fxd");
  const tmpDir = mkdtempSync(join(tmpdir(), "fxd-convert-"));
  let pandocInput = absIn;
  let cleanup = [];

  try {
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
 * Async variant with full integrity check. Handles PDF facsimiles.
 */
export async function convertFileToFxdAsync(inputPath, opts = {}) {
  const absIn = resolve(inputPath);
  const format = inferFormat(absIn);
  const result = format === "pdf"
    ? await pdfToFxd(absIn, opts)
    : convertFileToFxd(absIn, opts);
  const { manifest, document, integrityOk } = await openFxd(result.buffer);
  result.meta.profile = manifest.profile;
  result.meta.integrityOk = integrityOk;
  result.meta.title = document.meta?.title;
  result.meta.nodeCount = document.nodes?.length ?? 0;
  result.meta.import = document.meta?.import;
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
