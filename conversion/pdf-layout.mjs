// Positioned text extraction for PDF facsimiles.
//
// `pdftohtml -xml` reports every text fragment with its exact position, size, font
// family, colour, bold/italic and links. We turn that into per-line text boxes (in
// points) so the reader can overlay editable text exactly where the original sits.

import { spawnSync } from "node:child_process";
import { cleanFontFamily, buildLines, assignAlignment, assignParagraphs } from "./pdf-layout-core.mjs";

export {
  cleanFontFamily, buildLines, lineToRuns, assignParagraphs, assignAlignment, groupParagraphs, round2,
} from "./pdf-layout-core.mjs";

const XML_ZOOM = 4; // finer coordinates than the default 1.5 (≈0.25pt resolution)

const LIGATURES = {
  "\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl",
  "\ufb05": "st", "\ufb06": "st",
};

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function cleanText(s) {
  return s
    .replace(/[\ufb00-\ufb06]/g, (c) => LIGATURES[c] || c)
    .replace(/[\u200b\u200c\u200d\ufeff]/g, "")
    .replace(/\u00a0/g, " ");
}

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) out[m[1]] = decodeEntities(m[2]);
  return out;
}

/** Parse the inline markup (<b>, <i>, <a href>) of one <text> element into runs. */
function parseInline(inner) {
  const runs = [];
  let bold = 0, italic = 0, href = null;
  const re = /<(\/?)(b|i|u|a)\b([^>]*)>|<[^>]+>|([^<]+)/g;
  for (const m of inner.matchAll(re)) {
    if (m[4] != null) {
      const text = cleanText(decodeEntities(m[4]));
      if (!text) continue;
      const last = runs[runs.length - 1];
      if (last && last.bold === !!bold && last.italic === !!italic && last.href === href) {
        last.text += text;
      } else {
        runs.push({ text, bold: !!bold, italic: !!italic, href });
      }
      continue;
    }
    if (!m[2]) continue;
    const closing = m[1] === "/";
    switch (m[2]) {
      case "b": bold += closing ? -1 : 1; break;
      case "i": italic += closing ? -1 : 1; break;
      case "a":
        href = closing ? null : (attrs(m[3]).href || null);
        break;
      default: break;
    }
  }
  return runs;
}

/** Parse pdftohtml -xml output into pages of text fragments (units: points). */
export function parsePdfHtmlXml(xml, pageSizes = []) {
  const pages = [];
  // pdftohtml declares each <fontspec> once (where first used); later pages reuse the ids
  const fonts = {};
  const pageRe = /<page\b([^>]*)>([\s\S]*?)<\/page>/g;
  for (const pm of xml.matchAll(pageRe)) {
    const pa = attrs(pm[1]);
    const number = Number(pa.number);
    const xmlW = Number(pa.width);
    // pdftohtml's effective scale is not the -zoom value; derive it from the real
    // page width (points, from pdfinfo) so every coordinate lands in points.
    const ptW = pageSizes[number - 1]?.width ?? pageSizes[0]?.width;
    const scale = ptW && xmlW ? xmlW / ptW : XML_ZOOM;
    for (const fm of pm[2].matchAll(/<fontspec\b([^>]*)\/?>/g)) {
      const fa = attrs(fm[1]);
      fonts[fa.id] = {
        size: Number(fa.size) / scale,
        family: cleanFontFamily(fa.family),
        color: (fa.color || "#000000").toLowerCase(),
      };
    }
    const frags = [];
    for (const tm of pm[2].matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
      const ta = attrs(tm[1]);
      const font = fonts[ta.font];
      if (!font) continue;
      const runs = parseInline(tm[2]);
      if (!runs.length || !runs.some((r) => r.text.trim())) continue;
      frags.push({
        x: Number(ta.left) / scale,
        y: Number(ta.top) / scale,
        w: Number(ta.width) / scale,
        h: Number(ta.height) / scale,
        font,
        runs,
      });
    }
    pages.push({ number, frags, width: xmlW / scale, height: Number(pa.height) / scale });
  }
  return pages;
}


/**
 * Run pdftohtml and return, per page, positioned line boxes ready for FXD nodes.
 * @returns {Array<{ number:number, lines:Array }>}
 */
export function extractPositionedLines(pdfPath, pageSizes = []) {
  const r = spawnSync(
    "pdftohtml",
    ["-xml", "-i", "-zoom", String(XML_ZOOM), "-stdout", pdfPath],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error((r.stderr || "pdftohtml failed").trim());
  return parsePdfHtmlXml(r.stdout || "", pageSizes).map((p) => {
    const lines = buildLines(p.frags);
    assignAlignment(lines, p.width);
    assignParagraphs(lines);
    return { number: p.number, width: p.width, height: p.height, lines };
  });
}
