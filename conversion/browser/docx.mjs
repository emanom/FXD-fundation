// DOCX -> FXD model: mammoth.js (DOCX -> semantic HTML) then the HTML converter, plus a
// port of pandoc/promote-headings.lua so Word documents keep a populated outline.
//
// mammoth is injected (`opts.mammoth`): the browser bundle lazy-loads
// vendor/mammoth.browser.min.js and passes `globalThis.mammoth`; Node tests pass the
// npm package. Images become data: URIs in mammoth's HTML and then content-addressed
// assets in the FXD model.

import { domToModel } from "./html.mjs";

// Word's built-in Title/Subtitle styles are not part of mammoth's default map.
const STYLE_MAP = [
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='Subtitle'] => h2:fresh",
  "p[style-name='Quote'] => p:fresh",
  // code: Word/pandoc "Source Code" paragraphs become one code block, "Verbatim Char" inline code
  "p[style-name='Source Code'] => pre:separator('\n')",
  "p[style-name='Code'] => pre:separator('\n')",
  "p[style-name='Preformatted Text'] => pre:separator('\n')",
  "p[style-name='HTML Preformatted'] => pre:separator('\n')",
  "p[style-name='Macro Text'] => pre:separator('\n')",
  "r[style-name='Verbatim Char'] => code",
  "r[style-name='Code Char'] => code",
  "r[style-name='HTML Code'] => code",
  "r[style-name='Source Code Char'] => code",
  "u => u",
];

const collapse = (s) => String(s || "").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------------
// Heading promotion (port of pandoc/promote-headings.lua)
// ---------------------------------------------------------------------------

/** "1. Title" -> 2, "1.2. Title" -> 3, else null. */
export function levelFromNumbered(text) {
  const t = collapse(text);
  if (/^\d+\.\d+\.\s+\S/.test(t)) return 3;
  if (/^\d+\.\s+\S/.test(t)) return 2;
  return null;
}

/** Lines like "Author: Jane" or "Date: 2026" are cover metadata, never titles. */
export function isMetadataLine(text) {
  return /^[\p{L}\p{N}][\p{L}\p{N}\s]+:/u.test(text);
}

export function isCoverCandidate(text) {
  if (text === "" || isMetadataLine(text)) return false;
  if (text.length > 100) return false;
  if (/[.!?]/.test(text) && text.length > 50) return false;
  return true;
}

function toHeading(doc, el, level) {
  const h = doc.createElement(`h${Math.min(6, Math.max(1, level))}`);
  while (el.firstChild) h.appendChild(el.firstChild);
  el.replaceWith(h);
  return h;
}

/**
 * Promote Word paragraphs that are really headings (numbered section lines, cover-page
 * title lines, single-item lists that look like section titles).
 * @param {Document} doc
 * @param {{ cover?: boolean }} [opts]
 */
export function promoteHeadings(doc, opts = {}) {
  const cover = opts.cover !== false;
  let coverSlots = 0;
  // The cover page is only the leading run of short paragraphs (metadata lines may be
  // interleaved). The first heading, table, list, code block or body-length paragraph ends it,
  // so short lines later in the document are never mistaken for titles.
  let coverOpen = true;
  const body = doc.body;
  for (const el of [...body.children]) {
    if (el.tagName === "P") {
      const txt = collapse(el.textContent);
      if (!txt) continue;
      const lvl = txt.length <= 150 ? levelFromNumbered(txt) : null;
      if (lvl) { coverOpen = false; toHeading(doc, el, lvl); continue; }
      if (cover && coverOpen && coverSlots < 2 && isCoverCandidate(txt)) {
        coverSlots++;
        toHeading(doc, el, coverSlots);
      } else if (!isMetadataLine(txt)) {
        coverOpen = false;
      }
    } else if (el.tagName === "OL") {
      coverOpen = false;
      const items = [...el.children].filter((c) => c.tagName === "LI");
      if (items.length !== 1) continue;
      const li = items[0];
      if (/^(footnote|endnote)-\d+$/.test(li.getAttribute("id") || "")) continue; // note body, not a heading
      if (li.querySelector("ul, ol, table")) continue;
      const txt = collapse(li.textContent);
      const lvl = levelFromNumbered(txt);
      let level = lvl;
      if (!level) {
        if (txt === "" || txt.length > 100) continue;
        if (/[.!?]$/.test(txt) && txt.length > 40) continue;
        if (isMetadataLine(txt)) continue;
        if (!/^\p{Lu}/u.test(txt)) continue;
        level = 2;
      }
      const h = doc.createElement(`h${level}`);
      while (li.firstChild) h.appendChild(li.firstChild);
      el.replaceWith(h);
    } else {
      coverOpen = false;
    }
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * @param {ArrayBuffer|Uint8Array} data  the .docx file bytes
 * @param {{ mammoth: object, DOMParser?: typeof DOMParser, filename?: string, cover?: boolean }} opts
 */
export async function docxToModel(data, opts = {}) {
  const mammoth = opts.mammoth || globalThis.mammoth;
  if (!mammoth) throw new Error("docxToModel needs mammoth (opts.mammoth or globalThis.mammoth)");
  const DP = opts.DOMParser || globalThis.DOMParser;
  if (!DP) throw new Error("docxToModel needs a DOMParser (pass opts.DOMParser outside a browser)");

  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  // mammoth's browser build reads `arrayBuffer`; its Node build reads `buffer`.
  const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  let result;
  try {
    result = await mammoth.convertToHtml({ arrayBuffer, buffer: bytes }, { styleMap: STYLE_MAP });
  } catch (e) {
    // mammoth surfaces raw zip errors ("Can't find end of central directory"); say what is wrong.
    const err = new Error(`${opts.filename ? `"${opts.filename}"` : "This file"} is not a readable Word (.docx) document — it may be corrupt, password-protected, or a different file type.`);
    err.cause = e;
    throw err;
  }

  const doc = new DP().parseFromString(`<!doctype html><html><body>${result.value}</body></html>`, "text/html");
  promoteHeadings(doc, { cover: opts.cover });
  const model = await domToModel(doc, {
    filename: opts.filename,
    autoHeadingIds: true,
    generator: "fxd-browser-docx/0.1",
  });
  // style-name noise ("Unrecognised paragraph style: ...") is not actionable; keep real losses
  // such as images in formats browsers cannot show.
  model.warnings = [...new Set((result.messages || []).map((m) => m.message))]
    .filter((m) => !/^Unrecognised (paragraph|run|table) style/i.test(m));
  return model;
}
