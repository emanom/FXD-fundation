// Entry point of the in-browser converter bundle (reader/fxd-convert.js).
//
// Exposes `globalThis.FxdConvert`:
//   canConvert(filename)            -> boolean   (md, markdown, txt, html, htm, docx, pdf)
//   convertToModel(file, opts?)     -> Promise<{ document, datasets, assets, warnings? }>
//   formats                         -> string[]
//
// Heavy third-party libraries are NOT in the bundle; they are loaded on demand from the
// `vendor/` folder next to this script:
//   docx -> vendor/mammoth.browser.min.js   (global `mammoth`)
//   pdf  -> vendor/pdf.min.js + vendor/pdf.worker.min.js   (global `pdfjsLib`)

import { markdownToModel } from "./markdown.mjs";
import { htmlToModel } from "./html.mjs";
import { docxToModel } from "./docx.mjs";
import { pdfToModel } from "./pdf.mjs";

const EXT_KIND = {
  md: "markdown", markdown: "markdown", txt: "markdown",
  html: "html", htm: "html",
  docx: "docx",
  pdf: "pdf",
};

export const formats = Object.keys(EXT_KIND);

const extOf = (name) => {
  const m = /\.([^./\\]+)$/.exec(name || "");
  return m ? m[1].toLowerCase() : "";
};

export function canConvert(filename) {
  return Object.prototype.hasOwnProperty.call(EXT_KIND, extOf(filename));
}

// Folder this script was loaded from, so vendor/ libs resolve on http(s):// and file://.
const SCRIPT_BASE = (() => {
  try {
    const src = globalThis.document?.currentScript?.src;
    return src ? new URL(".", src).href : "";
  } catch {
    return "";
  }
})();

const loading = new Map();

function loadScript(url) {
  if (!loading.has(url)) {
    loading.set(url, new Promise((resolve, reject) => {
      const s = globalThis.document.createElement("script");
      s.src = url;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { loading.delete(url); reject(new Error(`Could not load ${url}`)); };
      globalThis.document.head.appendChild(s);
    }));
  }
  return loading.get(url);
}

async function ensureMammoth(base) {
  if (!globalThis.mammoth) await loadScript(`${base}vendor/mammoth.browser.min.js`);
  if (!globalThis.mammoth) throw new Error("DOCX support (mammoth.js) failed to load");
  return globalThis.mammoth;
}

async function ensurePdfjs(base) {
  if (!globalThis.pdfjsLib) await loadScript(`${base}vendor/pdf.min.js`);
  const lib = globalThis.pdfjsLib;
  if (!lib) throw new Error("PDF support (pdf.js) failed to load");
  if (!lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = `${base}vendor/pdf.worker.min.js`;
  return lib;
}

/** Decode text bytes: UTF-8 (BOM-aware), falling back to windows-1252 for legacy files. */
function decodeText(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/**
 * Convert a File (or any object with `name` and `arrayBuffer()`) to an FXD model.
 * @param {{ name:string, arrayBuffer:()=>Promise<ArrayBuffer> }} file
 * @param {{ baseUrl?:string, pageUrl?:string, fetchImage?:(url:string)=>Promise<{mime:string,bytes:Uint8Array}|null>, onProgress?:(done:number,total:number)=>void }} [opts]
 */
export async function convertToModel(file, opts = {}) {
  const kind = EXT_KIND[extOf(file.name)];
  if (!kind) throw new Error(`Unsupported format for in-browser conversion: ${file.name}`);
  const base = opts.baseUrl ?? SCRIPT_BASE;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytes.length) throw new Error("File is empty");

  switch (kind) {
    case "markdown":
      return markdownToModel(decodeText(bytes), { filename: file.name });
    case "html":
      return htmlToModel(decodeText(bytes), {
        filename: file.name,
        pageUrl: opts.pageUrl,
        fetchImage: opts.fetchImage,
      });
    case "docx": {
      const mammoth = await ensureMammoth(base);
      return docxToModel(bytes, { mammoth, filename: file.name });
    }
    case "pdf": {
      const pdfjs = await ensurePdfjs(base);
      return pdfToModel(bytes, { pdfjs, filename: file.name, onProgress: opts.onProgress });
    }
    default:
      throw new Error(`Unsupported format: ${kind}`);
  }
}

globalThis.FxdConvert = { canConvert, convertToModel, formats };
