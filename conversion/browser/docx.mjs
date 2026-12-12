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
  // Word comments: the reference becomes a superscript tag, the bodies a trailing dl (see collectComments)
  "comment-reference => sup",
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
// Text colour. mammoth drops run colour, so before it runs every coloured run (no character
// style of its own) is tagged with a synthetic character style "FxdC_RRGGBB"; the style map
// turns that into <span class="fxd-c-rrggbb"> and applyColourClasses() turns the class into an
// inline colour for the HTML converter. Any failure leaves the file untouched.
// ---------------------------------------------------------------------------

const COLOUR_STYLE_PREFIX = "FxdC_";

/** @returns {Promise<{ bytes: Uint8Array, colours: string[] }>} */
export async function tagRunColours(bytes, JSZip) {
  if (!JSZip) return { bytes, colours: [] };
  try {
    const zip = await JSZip.loadAsync(bytes);
    const docFile = zip.file("word/document.xml");
    const stylesFile = zip.file("word/styles.xml");
    if (!docFile || !stylesFile) return { bytes, colours: [] };
    const colours = new Set();
    const xml = (await docFile.async("string")).replace(/<w:rPr>([\s\S]*?)<\/w:rPr>/g, (all, inner) => {
      if (/<w:rStyle\b/.test(inner)) return all;
      const m = /<w:color\b[^>]*\bw:val="([0-9A-Fa-f]{6})"/.exec(inner);
      if (!m) return all;
      const hex = m[1].toLowerCase();
      if (hex === "000000") return all;
      colours.add(hex);
      return `<w:rPr><w:rStyle w:val="${COLOUR_STYLE_PREFIX}${hex}"/>${inner}</w:rPr>`;
    });
    if (!colours.size) return { bytes, colours: [] };
    const defs = [...colours].map((hex) =>
      `<w:style w:type="character" w:customStyle="1" w:styleId="${COLOUR_STYLE_PREFIX}${hex}"><w:name w:val="${COLOUR_STYLE_PREFIX}${hex}"/></w:style>`).join("");
    const styles = (await stylesFile.async("string")).replace(/<\/w:styles>\s*$/, `${defs}</w:styles>`);
    zip.file("word/document.xml", xml);
    zip.file("word/styles.xml", styles);
    return { bytes: await zip.generateAsync({ type: "uint8array" }), colours: [...colours] };
  } catch {
    return { bytes, colours: [] };
  }
}

function applyColourClasses(doc) {
  for (const el of doc.querySelectorAll("span[class]")) {
    const m = /(?:^|\s)fxd-c-([0-9a-f]{6})(?:\s|$)/.exec(el.getAttribute("class"));
    if (!m) continue;
    el.setAttribute("style", `color:#${m[1]}`);
    el.removeAttribute("class");
  }
}

/**
 * mammoth appends Word comments as <dl><dt id="comment-N">Comment [XX1]</dt><dd>…</dd></dl>
 * and links the in-text tags to them. Turn that into a plain "Comments" section and keep the
 * in-text tags as superscript labels (no dead in-page links).
 */
export function collectComments(doc) {
  const dls = [...doc.body.querySelectorAll("dl")].filter((dl) => /^comment-\d+$/.test(dl.querySelector("dt")?.getAttribute("id") || ""));
  for (const a of doc.querySelectorAll('a[href^="#comment-ref-"]')) a.remove();
  for (const a of [...doc.querySelectorAll('a[href^="#comment-"]')]) a.replaceWith(...a.childNodes);
  if (!dls.length) return 0;
  const section = [];
  for (const dl of dls) {
    for (const dt of dl.querySelectorAll("dt")) {
      const dd = dt.nextElementSibling;
      const label = collapse(dt.textContent).replace(/^Comment\s*/i, "");
      const strong = doc.createElement("strong");
      strong.textContent = label;
      const paras = dd ? [...dd.children] : [];
      const first = paras.shift() || doc.createElement("p");
      first.insertBefore(doc.createTextNode(" "), first.firstChild);
      first.insertBefore(strong, first.firstChild);
      section.push(first, ...paras);
    }
    dl.remove();
  }
  const h = doc.createElement("h2");
  h.textContent = "Comments";
  doc.body.append(h, ...section);
  return section.length;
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

  let bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const tagged = await tagRunColours(bytes, opts.JSZip || globalThis.JSZip);
  bytes = tagged.bytes;
  const styleMap = [...STYLE_MAP, ...tagged.colours.map((hex) => `r[style-name='${COLOUR_STYLE_PREFIX}${hex}'] => span.fxd-c-${hex}`)];
  // mammoth's browser build reads `arrayBuffer`; its Node build reads `buffer`.
  const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  let result;
  try {
    result = await mammoth.convertToHtml({ arrayBuffer, buffer: bytes }, { styleMap });
  } catch (e) {
    // mammoth surfaces raw zip errors ("Can't find end of central directory"); say what is wrong.
    const err = new Error(`${opts.filename ? `"${opts.filename}"` : "This file"} is not a readable Word (.docx) document — it may be corrupt, password-protected, or a different file type.`);
    err.cause = e;
    throw err;
  }

  const doc = new DP().parseFromString(`<!doctype html><html><body>${result.value}</body></html>`, "text/html");
  applyColourClasses(doc);
  promoteHeadings(doc, { cover: opts.cover });
  collectComments(doc);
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
