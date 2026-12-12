// Pure (environment-agnostic) PDF line/paragraph grouping.
//
// Shared by the Poppler-based importer (pdf-layout.mjs, Node) and the in-browser
// pdf.js importer (browser/pdf.mjs). No Node or DOM APIs are used here.
//
// A fragment is { x, y, w, h, font:{size,family,color}, runs:[{text,bold,italic,href}] }
// in points, origin top-left.

/** "AAAAAA+Oxygen" -> "Oxygen" (strip the PDF subset prefix). */
export function cleanFontFamily(family) {
  return String(family || "")
    .replace(/^[A-Z]{6}\+/, "")
    .replace(/[-,](Regular|Bold|Italic|Oblique|BoldItalic|BoldOblique)$/i, "")
    .replace(/(PS)?MT$/, "");
}

/**
 * Text colour of a rectangle of a rendered page, taken from the pixels (pdf.js does not expose
 * the fill colour of text). The background is the most common colour in the box; the text colour
 * is the mean of the pixels furthest from it (anti-aliased edge pixels blend towards the
 * background, so the strongest ones are the closest to the true colour).
 *
 * @param {{ data: Uint8ClampedArray|Uint8Array, width: number, height: number }} pixels RGBA
 * @param {{ x:number, y:number, w:number, h:number }} rect  in pixels
 * @returns {string|null} "#rrggbb", or null when the box has no distinguishable text pixels
 */
export function dominantTextColor(pixels, rect) {
  const { data, width, height } = pixels;
  const x0 = Math.max(0, Math.floor(rect.x)), y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.w)), y1 = Math.min(height, Math.ceil(rect.y + rect.h));
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;

  // background = most common colour (4 bits per channel buckets)
  const buckets = new Map();
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      buckets.set(key, (buckets.get(key) || 0) + 1);
    }
  }
  let bgKey = 0, bgCount = -1;
  for (const [k, n] of buckets) if (n > bgCount) { bgKey = k; bgCount = n; }
  const bg = [((bgKey >> 8) & 15) * 17, ((bgKey >> 4) & 15) * 17, (bgKey & 15) * 17];

  const px = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const dr = data[i] - bg[0], dg = data[i + 1] - bg[1], db = data[i + 2] - bg[2];
      const d = dr * dr + dg * dg + db * db;
      if (d > 60 * 60) px.push([d, data[i], data[i + 1], data[i + 2]]);
    }
  }
  if (px.length < 3) return null;
  px.sort((a, b) => b[0] - a[0]);
  const take = Math.max(3, Math.ceil(px.length * 0.2));
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < take; i++) { r += px[i][1]; g += px[i][2]; b += px[i][3]; }
  r = Math.round(r / take); g = Math.round(g / take); b = Math.round(b / take);
  // near-black stays plain black (noise from anti-aliasing must not tint ordinary text)
  if (r < 0x40 && g < 0x40 && b < 0x40 && Math.max(r, g, b) - Math.min(r, g, b) < 0x20) return "#000000";
  const hex = (v) => v.toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

const r2 = (n) => Math.round(n * 100) / 100;
const styleKeyOf = (f) => `${f.font.family}|${Math.round(f.font.size * 10) / 10}`;

/** Group fragments into editable line boxes (merged by row, style, and proximity). */
export function buildLines(frags) {
  const sorted = [...frags].sort((a, b) => (a.y + a.h) - (b.y + b.h) || a.x - b.x);
  const rows = [];
  for (const f of sorted) {
    const bottom = f.y + f.h;
    const row = rows.find((r) => Math.abs(r.bottom - bottom) <= Math.min(r.h, f.h) * 0.35);
    if (row) {
      row.items.push(f);
      row.h = Math.max(row.h, f.h);
    } else {
      rows.push({ bottom, h: f.h, items: [f] });
    }
  }
  rows.sort((a, b) => a.bottom - b.bottom);

  const lines = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let cur = null;
    for (const f of row.items) {
      const key = styleKeyOf(f);
      const gap = cur ? f.x - (cur.x + cur.w) : 0;
      if (cur && cur.key === key && gap <= f.font.size * 1.1 && gap > -f.font.size) {
        cur.frags.push(f);
        const right = Math.max(cur.x + cur.w, f.x + f.w);
        cur.y = Math.min(cur.y, f.y);
        cur.h = Math.max(cur.h, f.h);
        cur.w = right - cur.x;
      } else {
        cur = { key, x: f.x, y: f.y, w: f.w, h: f.h, font: f.font, frags: [f] };
        lines.push(cur);
      }
    }
  }
  return lines;
}

/** Convert a line's fragments into FXD inline runs (text/link) with colour + weight. */
export function lineToRuns(line) {
  const runs = [];
  const push = (run) => {
    const last = runs[runs.length - 1];
    if (last && last.type === "text" && run.type === "text"
      && last.weight === run.weight && !!last.italic === !!run.italic && last.color === run.color) {
      last.text += run.text;
    } else if (last && last.type === "link" && run.type === "link" && last.href === run.href) {
      last.text += run.text;
    } else {
      runs.push(run);
    }
  };
  for (const frag of line.frags) {
    const color = frag.font.color !== "#000000" ? frag.font.color : undefined;
    for (const r of frag.runs) {
      if (r.href) {
        push({ type: "link", text: r.text, href: r.href });
        continue;
      }
      const run = { type: "text", text: r.text };
      if (r.bold) run.weight = 700;
      if (r.italic) run.italic = true;
      if (color) run.color = color;
      push(run);
    }
  }
  // trim the box's leading/trailing whitespace (geometry already excludes it)
  const first = runs[0], last = runs[runs.length - 1];
  if (first && typeof first.text === "string") first.text = first.text.replace(/^\s+/, "");
  if (last && typeof last.text === "string") last.text = last.text.replace(/\s+$/, "");
  return runs.filter((r) => r.text !== "");
}

/**
 * Assign paragraph indexes so Reflow can rejoin consecutive lines of the same block.
 * Lines must already be in reading order (top to bottom).
 */
/** Do two lines share an alignment anchor (left edge, centre line, or right edge)? */
function sameAnchor(a, b) {
  if (a.align === "center" && b.align === "center") {
    return Math.abs((a.x + a.w / 2) - (b.x + b.w / 2)) <= 3;
  }
  if (a.align === "right" && b.align === "right") {
    return Math.abs((a.x + a.w) - (b.x + b.w)) <= 3;
  }
  return Math.abs(b.x - a.x) <= a.font.size * 3;
}

export function assignParagraphs(lines) {
  let para = -1;
  let prev = null;
  for (const line of lines) {
    const sameBlock = prev
      && prev.key === line.key
      && line.y > prev.y
      && (line.y - prev.y) <= prev.h * 1.7
      && sameAnchor(prev, line);
    if (!sameBlock) para++;
    line.para = para;
    prev = line;
  }
  return lines;
}

/**
 * Detect centred / right-aligned lines so an edited line can grow around the
 * same anchor instead of always growing to the right. Sets `line.align` to
 * "center" or "right"; left-aligned lines get no property.
 */
export function assignAlignment(lines, pageWidth) {
  if (!lines.length || !pageWidth) return lines;
  const minLeft = Math.min(...lines.map((l) => l.x));
  const maxRight = Math.max(...lines.map((l) => l.x + l.w));
  const span = maxRight - minLeft;
  if (span <= 0) return lines;
  for (const l of lines) {
    if (l.w > span * 0.92) continue; // a full-width line is ambiguous: keep left
    const centre = l.x + l.w / 2;
    if (Math.abs(centre - pageWidth / 2) <= 3 && l.x > minLeft + 6) l.align = "center";
    else if (Math.abs(l.x + l.w - maxRight) <= 2 && l.x > minLeft + span * 0.3) l.align = "right";
  }
  // a near-full-width line is ambiguous on its own, but it is centred when it sits on the
  // page centre line right next to a centred line (the middle of a centred paragraph)
  for (let pass = 0; pass < 3; pass++) {
    lines.forEach((l, i) => {
      if (l.align || l.w <= span * 0.92) return;
      if (Math.abs(l.x + l.w / 2 - pageWidth / 2) > 3) return;
      const near = [lines[i - 1], lines[i + 1]].filter(Boolean);
      if (near.some((o) => o.align === "center" && o.font?.size === l.font?.size
        && Math.abs(o.y - l.y) <= l.h * 2.2)) l.align = "center";
    });
  }
  return lines;
}

/**
 * Merge consecutive lines of the same `para` into one paragraph block. A block keeps
 * the original line geometry (`lines`, relative to the block's box) so the unedited
 * page can still lay out invisible text exactly over each line, while editing treats
 * the whole paragraph as one wrapping text block.
 *
 * @returns {Array<{ para:number, font:object, x:number, y:number, w:number, h:number,
 *   align?:string, runs:Array, lines:Array<{x:number,y:number,w:number,h:number,sep:string,runs:Array}> }>}
 */
export function groupParagraphs(lines) {
  const blocks = [];
  for (const line of lines) {
    const runs = lineToRuns(line);
    if (!runs.length) continue;
    const last = blocks[blocks.length - 1];
    if (last && last.para === line.para) last.items.push({ line, runs });
    else blocks.push({ para: line.para, items: [{ line, runs }] });
  }
  return blocks.map((b) => {
    const x = Math.min(...b.items.map((i) => i.line.x));
    const y = Math.min(...b.items.map((i) => i.line.y));
    const right = Math.max(...b.items.map((i) => i.line.x + i.line.w));
    const bottom = Math.max(...b.items.map((i) => i.line.y + i.line.h));
    const first = b.items[0].line;
    let prevText = "";
    const joined = [];
    const outLines = b.items.map(({ line, runs }, idx) => {
      // wrapped lines rejoin with a space; after a hyphen they join directly
      const sep = idx === 0 ? "" : (/-$/.test(prevText) ? "" : " ");
      prevText = runs.map((r) => r.text).join("");
      if (sep) {
        const tail = joined[joined.length - 1];
        if (tail && tail.type === "text") tail.text += sep;
        else joined.push({ type: "text", text: sep });
      }
      for (const r of runs) joined.push({ ...r });
      return {
        x: r2(line.x - x), y: r2(line.y - y), w: r2(line.w), h: r2(line.h),
        sep, runs,
      };
    });
    const aligns = new Set(b.items.map((i) => i.line.align || "left"));
    const align = aligns.size === 1 ? [...aligns][0] : "left";
    return {
      para: b.para,
      font: first.font,
      x: r2(x), y: r2(y), w: r2(right - x), h: r2(bottom - y),
      ...(align !== "left" ? { align } : {}),
      runs: joined,
      lines: outLines,
    };
  });
}

export { r2 as round2 };
