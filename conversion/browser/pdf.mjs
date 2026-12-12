// PDF -> FXD "facsimile" model using pdf.js (no Poppler, no server).
//
// Same contract as pdfToFxd() in conversion/convert.mjs so the reader's PDF editing keeps
// working: one fixed-placement image per page (the raster), plus editable paragraph nodes
// placed at the exact position of the original text:
//
//   meta.import = { kind: "pdf-facsimile", pages, source, dpi, layout: "positioned-text" }
//   paragraph: { style: "pdf-N", placement: {mode:"fixed",page,x,y,w,h},
//                pdf: { para, align?, lines } }
//
// pdf.js replaces both Poppler tools:
//   pdftoppm  -> page.render() to a canvas, exported as PNG       (renderPage)
//   pdftohtml -> page.getTextContent() converted to line fragments, then the very same
//                pure grouping code (pdf-layout-core.mjs) turns fragments into paragraphs.
//
// Known gaps vs Poppler: pdf.js does not expose text colour, so it is sampled from the rendered
// page pixels (dominantTextColor); bold/italic come from the font name/flags. Text rotated by
// exactly a quarter turn (axis labels, margin stamps) is laid out in its own rotated frame and
// stored with pdf.rot (clockwise degrees, 90 or 270); diagonal text and vertical (CJK) writing
// modes stay in the raster, uneditable.

import { ModelBuilder, plainText } from "./model.mjs";
import {
  buildLines, assignAlignment, assignParagraphs, groupParagraphs, cleanFontFamily, round2, dominantTextColor,
} from "../pdf-layout-core.mjs";

export const PDF_RASTER_DPI = 150;

/**
 * Import budget. The whole document is held in memory (page PNGs, then the packed zip), so long
 * PDFs are rasterised at a lower resolution and a runaway import is cut off with a warning rather
 * than taking the tab down.
 */
export const PDF_MAX_PAGES = 500;
export const PDF_MAX_BYTES = 250 * 1024 * 1024;

/** Raster resolution for a document of `pages` pages (150 dpi up to 40 pages, down to 72 dpi). */
export function rasterDpiForPages(pages) {
  if (pages <= 40) return PDF_RASTER_DPI;
  if (pages <= 120) return 120;
  if (pages <= 300) return 96;
  return 72;
}

/** 2D affine multiply, pdf.js convention: result = m1 x m2. */
function mul(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

const BOLD_RE = /bold|black|heavy|semibold|demi|extrabold/i;
const ITALIC_RE = /italic|oblique|slanted/i;

/**
 * Resolve bold/italic/family for a pdf.js font id.
 * @param {string} fontId  item.fontName
 * @param {object} styles  textContent.styles
 * @param {(id:string)=>object|null} getFont  returns pdf.js Font object when loaded
 */
export function describeFont(fontId, styles, getFont) {
  const font = getFont ? getFont(fontId) : null;
  const name = String(font?.name || font?.loadedName || "");
  const css = styles?.[fontId]?.fontFamily || "sans-serif";
  const family = name ? cleanFontFamily(name) : css;
  // pdf.js derives a generic fallback (serif / sans-serif / monospace) from the font flags;
  // it decides the substitute when the font's own name means nothing to the reader.
  const g = String(css).split(",").pop().trim().toLowerCase();
  return {
    family: family || css,
    generic: g === "serif" || g === "monospace" ? g : "sans-serif",
    bold: !!(font?.bold) || BOLD_RE.test(name),
    italic: !!(font?.italic) || ITALIC_RE.test(name),
    ascent: styles?.[fontId]?.ascent,
    descent: styles?.[fontId]?.descent,
  };
}

/** Frame (text-aligned) rect -> page rect, for a quarter-turn rotated frame on a W x H page. */
export function frameRectToPage(rot, r, W, H) {
  if (rot === 270) return { x: r.y, y: H - (r.x + r.w), w: r.h, h: r.w };
  if (rot === 90) return { x: W - (r.y + r.h), y: r.x, w: r.h, h: r.w };
  return { x: r.x, y: r.y, w: r.w, h: r.h };
}

/**
 * Convert one page's pdf.js text content into line-fragment objects (points, origin
 * top-left) accepted by buildLines(). Fragments of quarter-turn rotated text carry `rot`
 * (90: reads top-to-bottom, 270: reads bottom-to-top) and are expressed in that text's own frame
 * (x along the text, y down the glyphs' height), see frameRectToPage().
 *
 * @param {{ items: object[], styles: object }} content   page.getTextContent() result
 * @param {{ transform:number[], width:number, height:number }} viewport  scale-1 viewport
 * @param {{ getFont?:Function, sampleColor?:(x:number,y:number,w:number,h:number)=>string|null,
 *           links?:Array<{rect:number[], url:string}> }} [env]
 *        sampleColor reads the text colour from the rendered page (points, origin top-left)
 *        links[].rect is already in viewport (top-left, points) coordinates: [x0,y0,x1,y1]
 */
export function fragmentsFromTextContent(content, viewport, env = {}) {
  const frags = [];
  let prev = null; // last open fragment, for merging consecutive items on one baseline

  const W = viewport.width, H = viewport.height;
  const linkAt = (x, y, w, h) => {
    const cx = x + w / 2, cy = y + h / 2;
    for (const l of env.links || []) {
      if (cx >= l.rect[0] && cx <= l.rect[2] && cy >= l.rect[1] && cy <= l.rect[3]) return l.url;
    }
    return null;
  };

  for (const item of content.items || []) {
    if (typeof item.str !== "string" || item.str === "") continue;
    if (content.styles?.[item.fontName]?.vertical) { prev = null; continue; }
    const tx = mul(viewport.transform, item.transform);
    const size = Math.hypot(tx[2], tx[3]);
    if (!size) { prev = null; continue; }
    let rot = 0;
    if (Math.abs(tx[1]) > 0.05 * Math.abs(tx[0])) {
      // only exact quarter turns are editable; diagonal text stays visible in the raster
      if (Math.abs(tx[0]) > 0.05 * Math.abs(tx[1])) { prev = null; continue; }
      rot = tx[1] < 0 ? 270 : 90;
    }
    const f = describeFont(item.fontName, content.styles, env.getFont);
    const ascent = typeof f.ascent === "number" && f.ascent > 0 ? f.ascent : 0.89;
    const descent = typeof f.descent === "number" && f.descent < 0 ? f.descent : -0.21;
    const x = rot === 270 ? H - tx[5] : rot === 90 ? tx[5] : tx[4];
    const baseline = rot === 270 ? tx[4] : rot === 90 ? W - tx[4] : tx[5];
    const w = Math.abs(item.width) || size * 0.5 * item.str.length;
    const y = baseline - ascent * size;
    const h = (ascent - descent) * size;
    const pg = frameRectToPage(rot, { x, y, w, h }, W, H);
    const href = linkAt(pg.x, pg.y, pg.w, pg.h);
    // whitespace-only items carry no ink: they take the colour of their neighbour
    const color = env.sampleColor && item.str.trim() ? env.sampleColor(pg.x, pg.y, pg.w, pg.h) : null;

    const mergeable = prev
      && prev.rot === rot
      && Math.abs(prev.baseline - baseline) <= 0.5
      && Math.abs(prev.size - size) <= 0.1
      && prev.fontKey === `${f.family}|${f.bold}|${f.italic}`
      && prev.href === href
      && (!color || !prev.color || color === prev.color)
      && x >= prev.x + prev.w - size * 0.3
      && x - (prev.x + prev.w) < size * 3;

    if (mergeable) {
      const gap = x - (prev.x + prev.w);
      const needsSpace = gap > size * 0.18 && !/\s$/.test(prev.text) && !/^\s/.test(item.str);
      prev.text += (needsSpace ? " " : "") + item.str;
      prev.w = x + w - prev.x;
      if (color && !prev.color) prev.color = color;
      continue;
    }

    prev = {
      x, y, w, h, size, baseline, rot, text: item.str, href,
      fontKey: `${f.family}|${f.bold}|${f.italic}`,
      font: { size, family: f.family, generic: f.generic, color: "#000000" },
      color,
      bold: f.bold, italic: f.italic,
    };
    frags.push(prev);
  }

  // trim whitespace the geometry should not include, drop empties, shape for buildLines
  const out = [];
  for (const fr of frags) {
    const lead = /^\s*/.exec(fr.text)[0].length;
    const trail = /\s*$/.exec(fr.text)[0].length;
    const text = fr.text.trim();
    if (!text) continue;
    const spaceW = fr.size * 0.28;
    const x = fr.x + lead * spaceW;
    const w = Math.max(1, fr.w - (lead + trail) * spaceW);
    out.push({
      x, y: fr.y, w, h: fr.h, rot: fr.rot,
      font: { size: fr.font.size, family: fr.font.family, generic: fr.font.generic, color: fr.color || fr.font.color },
      runs: [{ text: text.replace(/[\ufb00-\ufb06]/g, (c) => LIGATURES[c] || c).replace(/\u00a0/g, " "), bold: fr.bold, italic: fr.italic, href: fr.href }],
    });
  }
  return out;
}

const LIGATURES = {
  "\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl", "\ufb05": "st", "\ufb06": "st",
};

/**
 * Group a page's fragments into paragraph blocks. Rotated text is grouped within its own
 * frame, then each block is mapped back to a page-space box; `block.lines` stay in frame space.
 * @returns {Array<{ rot:number, box:{x:number,y:number,w:number,h:number}, block:object }>}
 */
export function pageBlocks(frags, W, H) {
  const out = [];
  for (const rot of [0, 270, 90]) {
    const group = frags.filter((f) => (f.rot || 0) === rot);
    if (!group.length) continue;
    const lines = buildLines(group);
    assignAlignment(lines, rot ? H : W);
    assignParagraphs(lines);
    for (const block of groupParagraphs(lines)) {
      const box = frameRectToPage(rot, block, W, H);
      out.push({ rot, block, box: { x: round2(box.x), y: round2(box.y), w: round2(box.w), h: round2(box.h) } });
    }
  }
  return out;
}

const JPEG_THRESHOLD_BYTES = 1_500_000;

/** Largest canvas (in pixels) we render a page into; Safari refuses canvases above ~16.7M. */
export const MAX_RASTER_PIXELS = 16_000_000;

/** Reduce `scale` so a page of `w` x `h` points stays within the canvas budget. */
export function clampRasterScale(scale, w, h, maxPixels = MAX_RASTER_PIXELS) {
  const area = Math.max(1, w * h);
  return Math.min(scale, Math.sqrt(maxPixels / area));
}

/**
 * Default rasteriser: render a page into a canvas and return the PNG bytes plus the RGBA pixels
 * (used to read text colours). Browser only. Oversized pages are rendered at a lower scale.
 */
export async function renderPageWithPixels(page, scale) {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: clampRasterScale(scale, base.width, base.height) });
  const canvas = globalThis.document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("canvas.toBlob failed"))), "image/png");
  });
  let png = new Uint8Array(await blob.arrayBuffer());
  let ext = "png";
  let pixels = null;
  try {
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    pixels = { data: img.data, width: img.width, height: img.height };
  } catch { /* colours stay default */ }
  // photo-heavy pages compress far better as JPEG; text pages stay lossless PNG
  if (png.length > JPEG_THRESHOLD_BYTES) {
    try {
      const jb = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
      if (jb && jb.size < png.length * 0.6) { png = new Uint8Array(await jb.arrayBuffer()); ext = "jpg"; }
    } catch { /* keep the PNG */ }
  }
  canvas.width = canvas.height = 0; // release the bitmap
  return { png, pixels, ext };
}

/** PNG-only rasteriser (kept for callers that do not need colours). */
export async function renderPageToPng(page, scale) {
  return (await renderPageWithPixels(page, scale)).png;
}


/** Map a pdf.js Widget annotation to a simple FXD form kind, or null if unsupported. */
function formKindOf(a) {
  const ft = String(a.fieldType || "").toUpperCase();
  if (ft === "TX") return "text";
  if (ft === "CH") return "choice";
  if (ft === "BTN") {
    // Pushbuttons are actions, not fillable values; radio/checkbox are.
    if (a.pushButton) return null;
    if (a.checkBox || a.radioButton || a.fieldFlags != null) return "checkbox";
    return "checkbox";
  }
  return null;
}
function formValueOf(a, kind) {
  if (kind === "checkbox") {
    const v = a.fieldValue ?? a.buttonValue;
    if (v === true || v === "Yes" || v === "On" || v === "ON" || v === a.exportValue) return true;
    if (Array.isArray(v) && v.length) return true;
    return false;
  }
  if (a.fieldValue == null) return "";
  if (Array.isArray(a.fieldValue)) return a.fieldValue.map(String).join(", ");
  return String(a.fieldValue);
}

function viewportRect(viewport, rect) {
  // pdf.js viewports expose convertToViewportRectangle; fall back to a manual transform
  if (typeof viewport.convertToViewportRectangle === "function") {
    const r = viewport.convertToViewportRectangle(rect);
    return [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
  }
  const [a, b] = [mul(viewport.transform, [1, 0, 0, 1, rect[0], rect[1]]), mul(viewport.transform, [1, 0, 0, 1, rect[2], rect[3]])];
  return [Math.min(a[4], b[4]), Math.min(a[5], b[5]), Math.max(a[4], b[4]), Math.max(a[5], b[5])];
}

/**
 * Convert PDF bytes into an FXD facsimile model.
 *
 * @param {ArrayBuffer|Uint8Array} data
 * @param {{
 *   pdfjs?: object,                         pdf.js module (defaults to globalThis.pdfjsLib)
 *   filename?: string,
 *   renderPage?: (page:object, scale:number) => Promise<Uint8Array|{png:Uint8Array,pixels?:object,ext?:string}>,
 *   maxPages?: number,    stop importing after this many pages (default PDF_MAX_PAGES)
 *   maxBytes?: number,    stop once the page images add up to this many bytes (default PDF_MAX_BYTES)
 *   dpi?: number,         raster resolution (default: by page count, see rasterDpiForPages)
 *   onProgress?: (done:number, total:number) => void,
 * }} [opts]
 */
export async function pdfToModel(data, opts = {}) {
  const pdfjs = opts.pdfjs || globalThis.pdfjsLib;
  if (!pdfjs) throw new Error("pdfToModel needs pdf.js (opts.pdfjs or globalThis.pdfjsLib)");
  const renderPage = opts.renderPage || renderPageWithPixels;
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);

  const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, isEvalSupported: false });
  let pdf;
  try {
    pdf = await task.promise;
  } catch (e) {
    const msg = e?.name === "PasswordException" ? "PDF is password-protected"
      : e?.name === "InvalidPDFException" ? "Not a valid PDF file" : (e?.message || "Could not read PDF");
    throw new Error(msg);
  }

  try {
    const total = pdf.numPages;
    const meta = await pdf.getMetadata().catch(() => null);
    const sourceName = opts.filename ? opts.filename.replace(/^.*[\\/]/, "") : "document.pdf";
    const stem = sourceName.replace(/\.[^.]+$/, "");
    const title = (meta?.info?.Title && String(meta.info.Title).trim()) || stem;

    const first = await pdf.getPage(1);
    const v1 = first.getViewport({ scale: 1 });
    const pageW = round2(v1.width), pageH = round2(v1.height);

    const b = new ModelBuilder({
      generator: "fxd-pdf-facsimile/0.1",
      page: { width: pageW, height: pageH, unit: "pt", margins: { top: 0, right: 0, bottom: 0, left: 0 } },
    });

    const maxPages = Math.max(1, opts.maxPages || PDF_MAX_PAGES);
    const maxBytes = opts.maxBytes || PDF_MAX_BYTES;
    const dpi = opts.dpi || rasterDpiForPages(Math.min(total, maxPages));
    const scale = dpi / 72;
    const pageText = [];
    const allFormFields = [];
    const notes = [];
    let imageBytes = 0;
    let imported = 0;
    for (let n = 1; n <= total; n++) {
      if (n > maxPages) {
        notes.push(`This PDF has ${total} pages; only the first ${maxPages} were imported.`);
        break;
      }
      const page = n === 1 ? first : await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 1 });

      // a renderer returns PNG bytes, or { png, pixels } when it can also supply the RGBA pixels
      const rendered = await renderPage(page, scale);
      const png = ArrayBuffer.isView(rendered) ? rendered : rendered.png;
      const pixels = ArrayBuffer.isView(rendered) ? null : rendered.pixels || null;
      const ext = ArrayBuffer.isView(rendered) ? "png" : rendered.ext || "png";
      imageBytes += png.length;
      const src = await b.asset(png, ext);
      b.image(src, `Page ${n}`, {
        placement: { mode: "fixed", page: n - 1, x: 0, y: 0, w: pageW, h: pageH },
        provenance: { generatedBy: "pdfjs", source: sourceName },
      });

      // Fonts are resolved while the page renders; make sure they are loaded for text-only runs too.
      if (typeof page.getOperatorList === "function") { try { await page.getOperatorList(); } catch { /* text still usable */ } }
      const content = await page.getTextContent();
      const links = [];
      const formWidgets = [];
      try {
        for (const a of await page.getAnnotations({ intent: "display" })) {
          if (a.subtype === "Link" && a.url && a.rect) links.push({ url: a.url, rect: viewportRect(viewport, a.rect) });
          else if (a.subtype === "Widget" && a.rect) {
            const kind = formKindOf(a);
            if (!kind) continue;
            const [x0, y0, x1, y1] = viewportRect(viewport, a.rect);
            formWidgets.push({
              kind,
              name: String(a.fieldName || a.alternativeText || `field-${formWidgets.length + 1}`),
              value: formValueOf(a, kind),
              options: kind === "choice" ? (a.options || []).map(o => String(o?.exportValue ?? o?.displayValue ?? o)).filter(Boolean) : undefined,
              box: { x: round2(x0), y: round2(y0), w: round2(x1 - x0), h: round2(y1 - y0) },
            });
          }
        }
      } catch { /* annotations are optional */ }

      const getFont = (id) => {
        try { return page.commonObjs.has(id) ? page.commonObjs.get(id) : null; } catch { return null; }
      };
      const k = pixels ? pixels.width / viewport.width : 0;
      const sampleColor = pixels
        ? (x, y, w, h) => dominantTextColor(pixels, { x: x * k, y: y * k, w: w * k, h: h * k })
        : null;
      const frags = fragmentsFromTextContent(content, viewport, { getFont, links, sampleColor });
      const blocks = pageBlocks(frags, viewport.width, viewport.height);
      pageText.push({ number: n, blocks });
      for (const f of formWidgets) allFormFields.push({ ...f, page: n - 1 });

      page.cleanup?.();
      imported = n;
      opts.onProgress?.(n, total);
      if (imageBytes > maxBytes && n < total) {
        notes.push(`This PDF is very large: stopped after page ${n} of ${total} to keep memory in check.`);
        break;
      }
    }
    if (dpi < PDF_RASTER_DPI) notes.push(`Long document: pages are shown at ${dpi} dpi to keep memory in check.`);

    const hasText = pageText.some((p) => p.blocks.length);
    b.opts.meta = {
      import: {
        kind: "pdf-facsimile", pages: imported, source: sourceName, dpi,
        ...(hasText ? { layout: "positioned-text" } : {}),
      },
    };

    if (hasText) {
      const styleNames = new Map();
      const styleFor = (font) => {
        const size = round2(font.size);
        const key = `${font.family}|${size}`;
        if (!styleNames.has(key)) {
          const name = `pdf-${styleNames.size}`;
          styleNames.set(key, name);
          b.styles.typeScale[name] = { family: font.family || "sans-serif", size };
        }
        return styleNames.get(key);
      };
      for (const page of pageText) {
        const pageIndex = page.number - 1;
        for (const { rot, box, block } of page.blocks) {
          b.push({
            type: "paragraph",
            content: block.runs,
            style: styleFor(block.font),
            placement: { mode: "fixed", page: pageIndex, x: box.x, y: box.y, w: box.w, h: box.h },
            provenance: { generatedBy: "pdfjs", source: sourceName },
            pdf: {
              para: `${pageIndex}.${rot ? `r${rot}.` : ""}${block.para}`,
              ...(rot ? { rot } : {}),
              ...(block.font.generic && block.font.generic !== "sans-serif" ? { generic: block.font.generic } : {}),
              ...(block.align ? { align: block.align } : {}),
              lines: block.lines,
            },
          }, "p");
        }
      }
    }

    for (const f of allFormFields) {
      const label = f.kind === "checkbox" ? (f.value ? "Yes" : "No") : String(f.value || "");
      b.push({
        type: "paragraph",
        content: [{ type: "text", text: label }],
        placement: { mode: "fixed", page: f.page, x: f.box.x, y: f.box.y, w: Math.max(8, f.box.w), h: Math.max(10, f.box.h) },
        provenance: { generatedBy: "pdfjs", source: sourceName },
        pdf: {
          form: {
            kind: f.kind,
            name: f.name,
            value: f.value,
            ...(f.options && f.options.length ? { options: f.options } : {}),
          },
        },
      }, "form");
    }
    if (allFormFields.length) {
      b.opts.meta = {
        ...(b.opts.meta || {}),
        import: { ...(b.opts.meta?.import || {}), forms: allFormFields.length },
      };
    }

    const model = b.build({ title, language: meta?.info?.Language || "en" });
    const warnings = [...notes];
    if (!hasText) warnings.unshift("No selectable text was found (scanned or image-only PDF). The pages are shown as images; text cannot be edited.");
    if (allFormFields.length) warnings.push(`Imported ${allFormFields.length} fillable form field${allFormFields.length === 1 ? "" : "s"} (text, checkbox or choice).`);
    if (warnings.length) model.warnings = warnings;
    return model;
  } finally {
    try { await pdf.destroy(); } catch { /* ignore */ }
  }
}

export { plainText };
