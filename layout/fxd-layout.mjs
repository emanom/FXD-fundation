// fxd-layout.mjs — deterministic pagination engine.
// Scoped claim: byte-identical pagination for Latin scripts using the built-in width
// table. CJK, bidirectional, and complex scripts are not yet in the supported set.

// The deterministic layout engine. Pure function of (semanticModel, engineVersion)
// that produces a fixed, paginated layout layer with absolute coordinates.
//
//   layoutDocument(doc, datasets, opts) -> { engine, pageWidth, pageHeight, unit, pages: [...] }
//
// Determinism is the hard requirement: the same model + engine version MUST yield
// byte-identical boxes on any machine, forever. So we DO NOT use the browser's font
// metrics (which vary by platform/installed fonts). Instead we measure text with a
// built-in average-advance-width table per font category. The result won't match a
// specific font's kerning exactly, but it is identical everywhere — which is the
// actual guarantee FXD needs ("looks the same in 2046").
//
// The layout layer is what Page view renders for instant, faithful pagination, and
// what a future tagged-PDF exporter would consume. It never replaces the semantic
// model — it is derived from it and cached alongside it.

export const LAYOUT_ENGINE_VERSION = "0.1.1";

// ---------------------------------------------------------------------------
// Unit conversion -> points (the engine's internal unit)
// ---------------------------------------------------------------------------
const TO_PT = { pt: 1, px: 0.75, mm: 2.83465, in: 72 };
function toPt(value, unit) { return value * (TO_PT[unit] || 1); }

// ---------------------------------------------------------------------------
// Deterministic text measurement
// ---------------------------------------------------------------------------
// Average character advance as a fraction of font size, per category. These are
// fixed constants — the whole point is that they never depend on the environment.
// Tuned to be slightly conservative (wide) so lines don't overflow in real fonts.
const AVG_ADVANCE = { serif: 0.50, sans: 0.52, mono: 0.60 };
// Per-character width multipliers (relative to the average) for common characters,
// giving better wrapping than a flat average without sacrificing determinism.
const CHAR_CLASS = (() => {
  const m = {};
  const set = (chars, mult) => { for (const c of chars) m[c] = mult; };
  set(" ", 0.5);
  set("iIl.,:;'!|", 0.40);
  set("ftjr()[]{}-", 0.55);
  set("mwMW", 1.55);
  set("ABCDEFGHKNOPQRSUVXYZ", 1.20);
  set("0123456789", 1.0);
  return m;
})();

function charWidth(ch, fontSize, category) {
  const base = AVG_ADVANCE[category] || AVG_ADVANCE.serif;
  const mult = CHAR_CLASS[ch] != null ? CHAR_CLASS[ch] : 1.0;
  return fontSize * base * mult;
}

function measureText(text, fontSize, category) {
  let w = 0;
  for (const ch of text) w += charWidth(ch, fontSize, category);
  return w;
}

// Greedy word-wrap into lines that fit maxWidth. Returns array of line strings.
// Deterministic: pure function of inputs. Long words are hard-broken.
function wrapText(text, fontSize, category, maxWidth) {
  const lines = [];
  // normalise whitespace; explicit line breaks (\n) are honoured as forced breaks
  const paragraphs = text.split("\n");
  for (let p = 0; p < paragraphs.length; p++) {
    const words = paragraphs[p].split(/(\s+)/).filter(s => s.length);
    let line = "";
    let lineW = 0;
    const pushLine = () => { lines.push(line); line = ""; lineW = 0; };
    for (const token of words) {
      const tokenW = measureText(token, fontSize, category);
      if (lineW + tokenW <= maxWidth || line === "") {
        // hard-break a single token longer than the line
        if (tokenW > maxWidth && line === "") {
          let chunk = "", chunkW = 0;
          for (const ch of token) {
            const cw = charWidth(ch, fontSize, category);
            if (chunkW + cw > maxWidth && chunk !== "") { lines.push(chunk); chunk = ""; chunkW = 0; }
            chunk += ch; chunkW += cw;
          }
          line = chunk; lineW = chunkW;
        } else {
          line += token; lineW += tokenW;
        }
      } else {
        // trim a trailing space off the finished line for cleanliness
        pushLine();
        if (/^\s+$/.test(token)) continue; // don't start a line with whitespace
        line = token; lineW = tokenW;
      }
    }
    pushLine();
    // a forced break between paragraphs (from \n) keeps an empty line out
  }
  // drop a single trailing empty line artifact
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines.length ? lines : [""];
}

// ---------------------------------------------------------------------------
// Block style resolution
// ---------------------------------------------------------------------------
// Default type scale (font size in pt, line-height multiple, space-before/after in pt).
const TYPE = {
  h1: { size: 24, lh: 1.2, before: 0, after: 12, category: "serif", weight: 700 },
  h2: { size: 18, lh: 1.25, before: 14, after: 8, category: "serif", weight: 700 },
  h3: { size: 14, lh: 1.3, before: 12, after: 6, category: "sans", weight: 650 },
  body: { size: 11, lh: 1.5, before: 0, after: 9, category: "serif", weight: 400 },
  caption: { size: 9, lh: 1.4, before: 4, after: 8, category: "sans", weight: 400 },
  footnote: { size: 9, lh: 1.4, before: 0, after: 4, category: "serif", weight: 400 },
  li: { size: 11, lh: 1.5, before: 0, after: 4, category: "serif", weight: 400 },
};

function styleForNode(n) {
  if (n.type === "heading") return TYPE["h" + Math.min(3, n.level)] || TYPE.h3;
  if (n.type === "paragraph") return TYPE.body;
  if (n.type === "list") return TYPE.li;
  if (n.type === "footnote") return TYPE.footnote;
  if (n.type === "codeblock") return { size: 9.5, lh: 1.35, before: 6, after: 10, category: "mono", weight: 400 };
  return TYPE.body;
}

// Flatten inline runs to plain text for measurement (layout cares about extent,
// not styling — styling is applied at render time from the model).
function runsToPlain(runs) {
  if (!Array.isArray(runs)) return "";
  return runs.map(r => {
    if (r.type === "text") return r.text || "";
    if (r.type === "link" || r.type === "ref") return r.text || r.target || "";
    if (r.type === "footnoteMarker") return "*"; // a small superscript mark
    if (r.type === "break") return "\n";
    if (r.type === "math") return r.tex || "";
    return "";
  }).join("");
}

// ---------------------------------------------------------------------------
// Block measurement -> a "fragment" with intrinsic height and its line/row data
// ---------------------------------------------------------------------------
function measureBlock(n, datasets, contentWidth) {
  const st = styleForNode(n);

  if (n.type === "codeblock") {
    const text = n.text || "";
    const lines = wrapText(text, st.size, st.category, contentWidth);
    const lineH = st.size * st.lh;
    return {
      kind: "text", node: n, style: st,
      before: st.before, after: st.after,
      lineHeight: lineH, lines,
      height: lines.length * lineH,
      breakable: true, keepWithNext: false,
      align: "left",
    };
  }

  if (n.type === "heading" || n.type === "paragraph") {
    const text = runsToPlain(n.content);
    const lines = wrapText(text, st.size, st.category, contentWidth);
    const lineH = st.size * st.lh;
    return {
      kind: "text", node: n, style: st,
      before: st.before, after: st.after,
      lineHeight: lineH, lines,
      height: lines.length * lineH,
      breakable: n.type === "paragraph",      // paragraphs may split across pages
      keepWithNext: n.type === "heading",     // a heading should not end a page alone
      align: n.align || "left",
    };
  }

  if (n.type === "list") {
    const lineH = st.size * st.lh;
    const indent = st.size * 1.6;
    const items = (n.items || []).map((it, i) => {
      const text = (n.ordered ? (i + 1) + ". " : "• ") + runsToPlain(it);
      const lines = wrapText(text, st.size, st.category, contentWidth - indent);
      return { lines, height: lines.length * lineH };
    });
    const gap = st.after; // small gap handled per-item via 'after' on TYPE.li
    const height = items.reduce((h, it) => h + it.height, 0) + Math.max(0, items.length - 1) * (lineH * 0.2);
    return {
      kind: "list", node: n, style: st, before: 4, after: 9,
      lineHeight: lineH, indent, items, height, breakable: true, keepWithNext: false, align: "left",
    };
  }

  if (n.type === "table") {
    return measureTable(n, datasets, contentWidth);
  }

  if (n.type === "figure") {
    // a figure stacks its inner block + caption, kept together on one page
    const inner = measureBlock(n.content, datasets, contentWidth);
    let capLines = [], capH = 0;
    const capSt = TYPE.caption;
    if (n.caption) {
      const capText = (n.label ? n.label + ". " : "") + runsToPlain(n.caption);
      capLines = wrapText(capText, capSt.size, capSt.category, contentWidth);
      capH = capLines.length * capSt.size * capSt.lh;
    }
    return {
      kind: "figure", node: n, style: TYPE.body, before: 10, after: 12,
      inner, caption: { lines: capLines, height: capH, style: capSt },
      height: inner.height + (capH ? capH + 6 : 0),
      breakable: false, keepWithNext: false, align: "left",
    };
  }

  if (n.type === "image") {
    // without intrinsic dimensions, reserve a sensible block; real dims would come
    // from the asset. Use a 3:2 box at content width capped at 320pt tall.
    const h = Math.min(contentWidth * 0.5, 320);
    return { kind: "image", node: n, style: TYPE.body, before: 8, after: 10, height: h, breakable: false, keepWithNext: false, align: "center" };
  }

  if (n.type === "vector") {
    let h = 120;
    if (n.viewBox) { const p = n.viewBox.split(/\s+/).map(Number); if (p.length === 4 && p[2]) h = contentWidth * (p[3] / p[2]); }
    return { kind: "vector", node: n, style: TYPE.body, before: 8, after: 10, height: Math.min(h, 400), breakable: false, keepWithNext: false, align: "center" };
  }

  // footnotes are laid out in a dedicated region, not inline
  return { kind: "skip", node: n, before: 0, after: 0, height: 0, breakable: false, keepWithNext: false };
}

function measureTable(n, datasets, contentWidth) {
  const ds = datasets[n.dataset];
  const st = TYPE.body;
  const rowH = st.size * 1.6 + 6;       // cell line height + padding
  const headerH = rowH;
  if (!ds) return { kind: "table", node: n, style: st, before: 8, after: 12, rowH, headerH, rows: 0, height: rowH, breakable: true, keepWithNext: false, align: "left" };
  const bodyRows = ds.rows.length;
  const hasAgg = ds.columns.some(c => c.aggregate);
  const footH = hasAgg ? rowH : 0;
  const height = headerH + bodyRows * rowH + footH;
  return {
    kind: "table", node: n, style: st, before: 8, after: 12,
    columns: ds.columns, rowH, headerH, footH, bodyRows,
    height, breakable: true, keepWithNext: false, align: "left",
    repeatHeader: n.frozenHeader !== false,
  };
}

// ---------------------------------------------------------------------------
// Pagination: flow measured fragments into pages
// ---------------------------------------------------------------------------
function flowNodes(nodes) {
  const out = [];
  const walk = (list) => {
    for (const n of list || []) {
      out.push(n);
      if (n.type === "heading" && Array.isArray(n.children)) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

export function layoutDocument(doc, datasets = {}, opts = {}) {
  const pg = doc.page || { width: 612, height: 792, unit: "pt", margins: {} };
  const unit = pg.unit || "pt";
  const W = toPt(pg.width, unit);
  const H = toPt(pg.height, unit);
  const m = pg.margins || {};
  const mTop = toPt(m.top ?? 72, unit), mBottom = toPt(m.bottom ?? 72, unit);
  const mLeft = toPt(m.left ?? 72, unit), mRight = toPt(m.right ?? 72, unit);
  const contentWidth = W - mLeft - mRight;
  const contentTop = mTop;
  const contentBottom = H - mBottom;
  const contentHeight = contentBottom - contentTop;

  // measure all body blocks (footnotes handled separately)
  // Placed (grid/fixed) nodes sit at explicit coordinates and never take part in flow.
  const isPlaced = n => n?.placement?.mode === "grid" || n?.placement?.mode === "fixed";
  // Section children are part of the flow; a figure's content is measured as part of the figure
  // itself, so it must not be laid out a second time.
  const flow = flowNodes(doc.nodes);
  const bodyNodes = flow.filter(n => n.type !== "footnote" && !isPlaced(n));
  const footnotes = flow.filter(n => n.type === "footnote");
  const frags = bodyNodes.map(n => measureBlock(n, datasets, contentWidth));

  const pages = [];
  let page = newPage();
  let y = contentTop;

  function newPage() { return { index: pages.length, boxes: [] }; }
  function pushPage() { pages.push(page); page = newPage(); y = contentTop; }
  function room() { return contentBottom - y; }

  function place(box) { page.boxes.push(box); }

  for (let fi = 0; fi < frags.length; fi++) {
    const f = frags[fi];
    if (f.kind === "skip") continue;

    // space-before (collapsed at the top of a page)
    const before = page.boxes.length === 0 ? 0 : f.before;

    // keep-with-next: if this is a heading and the next block's first line wouldn't
    // also fit, move the heading to the next page.
    if (f.keepWithNext && fi + 1 < frags.length) {
      const next = frags[fi + 1];
      const need = before + f.height + (next.before || 0) + firstChunkHeight(next);
      if (need > room() && room() < contentHeight) { pushPage(); }
    }

    // non-breakable block that doesn't fit -> next page (unless it can't fit any page)
    if (!f.breakable) {
      const need = (page.boxes.length === 0 ? 0 : f.before) + f.height;
      if (need > room() && page.boxes.length > 0) pushPage();
      y += (page.boxes.length === 0 ? 0 : f.before);
      layoutNonBreakable(f);
      continue;
    }

    // breakable blocks: text, list, table can split across pages
    y += before;
    if (f.kind === "text") flowText(f);
    else if (f.kind === "list") flowList(f);
    else if (f.kind === "table") flowTable(f);
    y += f.after;
  }

  // footnotes region: place at the end (simple model — a real impl ties them to the
  // page of their marker; here we collect them after the body, on the last page or a
  // new one). This keeps the engine deterministic and simple for FXD-Core.
  if (footnotes.length) {
    const fnFrags = footnotes.map((n, i) => {
      const st = TYPE.footnote;
      const text = (i + 1) + ". " + runsToPlain(n.content);
      const lines = wrapText(text, st.size, st.category, contentWidth);
      return { node: n, lines, lineHeight: st.size * st.lh, height: lines.length * st.size * st.lh, style: st };
    });
    const totalFn = fnFrags.reduce((h, f) => h + f.height + 3, 0) + 14;
    if (totalFn > room()) pushPage();
    // separator
    place({ type: "rule", x: mLeft, y, w: contentWidth * 0.35 });
    y += 10;
    for (const f of fnFrags) {
      place({ type: "footnote", nodeId: f.node.id, x: mLeft, y, w: contentWidth, lines: f.lines, lineHeight: f.lineHeight, fontSize: f.style.size });
      y += f.height + 3;
    }
  }

  pushPage(); // flush the final page

  return {
    engine: LAYOUT_ENGINE_VERSION,
    pageWidth: W, pageHeight: H, unit: "pt",
    margins: { top: mTop, right: mRight, bottom: mBottom, left: mLeft },
    contentWidth, contentHeight,
    pageCount: pages.length,
    pages,
  };

  // ---- inner flow helpers (close over page/y/place/pushPage) ----
  function firstChunkHeight(f) {
    if (f.kind === "text") return f.lineHeight;
    if (f.kind === "list") return f.lineHeight;
    if (f.kind === "table") return f.headerH + f.rowH;
    return Math.min(f.height, contentHeight);
  }

  function layoutNonBreakable(f) {
    if (f.kind === "figure") {
      const box = { type: "figure", nodeId: f.node.id, x: mLeft, y, w: contentWidth, height: f.height, inner: serializeInner(f.inner), caption: f.caption.lines.length ? { lines: f.caption.lines, fontSize: f.caption.style.size, lineHeight: f.caption.style.size * f.caption.style.lh } : null };
      place(box); y += f.height + f.after;
    } else if (f.kind === "image" || f.kind === "vector") {
      place({ type: f.kind, nodeId: f.node.id, x: mLeft, y, w: contentWidth, height: f.height });
      y += f.height + f.after;
    } else {
      // fallback: place whole
      place({ type: f.kind, nodeId: f.node.id, x: mLeft, y, w: contentWidth, height: f.height });
      y += f.height + f.after;
    }
  }

  function serializeInner(inner) {
    if (!inner) return null;
    if (inner.kind === "table") return { type: "table", nodeId: inner.node.id, rows: inner.bodyRows, headerH: inner.headerH, rowH: inner.rowH, footH: inner.footH, columns: inner.columns?.map(c => ({ id: c.id, name: c.name, type: c.type })) };
    return { type: inner.kind, nodeId: inner.node.id, height: inner.height };
  }

  function flowText(f) {
    let i = 0;
    while (i < f.lines.length) {
      if (room() < f.lineHeight && page.boxes.length > 0) pushPage();
      const fit = Math.max(1, Math.floor(room() / f.lineHeight));
      const slice = f.lines.slice(i, i + fit);
      place({ type: "text", nodeId: f.node.id, x: mLeft, y, w: contentWidth, fontSize: f.style.size, lineHeight: f.lineHeight, align: f.align, lines: slice, startLine: i });
      y += slice.length * f.lineHeight;
      i += slice.length;
      if (i < f.lines.length) pushPage();
    }
  }

  function flowList(f) {
    for (let idx = 0; idx < f.items.length; idx++) {
      const it = f.items[idx];
      if (it.height > room() && it.lines.length > 1) {
        // split the item's lines across pages
        let li = 0;
        while (li < it.lines.length) {
          if (room() < f.lineHeight && page.boxes.length > 0) pushPage();
          const fit = Math.max(1, Math.floor(room() / f.lineHeight));
          const slice = it.lines.slice(li, li + fit);
          place({ type: "listitem", nodeId: f.node.id, item: idx, x: mLeft + f.indent, y, w: contentWidth - f.indent, fontSize: f.style.size, lineHeight: f.lineHeight, lines: slice });
          y += slice.length * f.lineHeight; li += slice.length;
          if (li < it.lines.length) pushPage();
        }
      } else {
        if (it.height > room() && page.boxes.length > 0) pushPage();
        place({ type: "listitem", nodeId: f.node.id, item: idx, x: mLeft + f.indent, y, w: contentWidth - f.indent, fontSize: f.style.size, lineHeight: f.lineHeight, lines: it.lines });
        y += it.height;
      }
    }
  }

  function flowTable(f) {
    let row = 0;
    let firstSlice = true;
    while (true) {
      // need at least header + 1 row to start a slice on a page
      if (room() < f.headerH + f.rowH && page.boxes.length > 0) pushPage();
      const avail = room() - f.headerH;
      let rowsFit = Math.max(1, Math.floor(avail / f.rowH));
      const remaining = f.bodyRows - row;
      // reserve footer space if this slice will include the last row
      const willFinish = rowsFit >= remaining;
      let usableRows = rowsFit;
      if (willFinish && f.footH) {
        if ((f.headerH + remaining * f.rowH + f.footH) > room()) {
          // not enough for footer too; take fewer rows so footer lands next page
          usableRows = Math.max(1, Math.floor((avail - f.footH) / f.rowH));
        }
      }
      const take = Math.min(usableRows, remaining);
      const isLast = (row + take) >= f.bodyRows;
      place({
        type: "table", nodeId: f.node.id,
        x: mLeft, y, w: contentWidth,
        headerH: f.headerH, rowH: f.rowH,
        rowStart: row, rowCount: take,
        showHeader: f.repeatHeader || firstSlice,
        showFooter: isLast && f.footH > 0,
        footH: f.footH,
        columns: f.columns ? f.columns.map(c => ({ id: c.id, name: c.name, type: c.type, aggregate: c.aggregate, format: c.format })) : [],
      });
      y += f.headerH + take * f.rowH + (isLast && f.footH ? f.footH : 0);
      row += take; firstSlice = false;
      if (row >= f.bodyRows) break;
      pushPage();
    }
  }
}

// Convenience: produce just the page count (used in tests / quick checks).
export function paginate(doc, datasets, opts) {
  return layoutDocument(doc, datasets, opts).pageCount;
}
