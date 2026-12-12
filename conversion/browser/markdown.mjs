// Markdown / plain text -> FXD model, with no dependencies (works in browsers and Node).
//
// Mirrors the node mapping of pandoc/fxd-writer.lua: headings (Pandoc-style auto ids),
// paragraphs, lists, code blocks, tables (as typed datasets), footnotes, links, inline
// formatting, math, horizontal rules. Supported syntax is "CommonMark + the Pandoc
// extensions FXD uses": YAML metadata, pipe tables, footnotes ([^1] / ^[inline]),
// ~sub~ / ^sup^ / ~~strike~~, $math$, {#id} heading attributes.
//
// Not supported (dropped or kept as plain text): raw HTML blocks, grid/simple tables,
// definition lists, images (alt text is kept, as in the Pandoc writer).

import { ModelBuilder, textRun, plainText, normalizeRuns, tableFromGrid } from "./model.mjs";

// ---------------------------------------------------------------------------
// Inline parsing
// ---------------------------------------------------------------------------

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", mdash: "\u2014",
  ndash: "\u2013", hellip: "\u2026", copy: "\u00a9", reg: "\u00ae", trade: "\u2122",
  lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", times: "\u00d7",
};

function decodeEntity(name) {
  if (name[0] === "#") {
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    try { return Number.isFinite(code) ? String.fromCodePoint(code) : null; } catch { return null; }
  }
  return ENTITIES[name.toLowerCase()] ?? null;
}

const isWs = (c) => c === undefined || /\s/.test(c);
const isAlnum = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** Index of the `]` matching the `[` at `open`, or -1. */
function findClosingBracket(src, open) {
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    const c = src[j];
    if (c === "\\") { j++; continue; }
    if (c === "`") {
      const m = /^`+/.exec(src.slice(j));
      const end = src.indexOf(m[0], j + m[0].length);
      if (end !== -1) { j = end + m[0].length - 1; continue; }
    }
    if (c === "[") depth++;
    else if (c === "]") { depth--; if (depth === 0) return j; }
  }
  return -1;
}

/** Parse "(dest "title")" starting at `i` (which must be "("). Returns { href, end } or null. */
function parseLinkTail(src, i) {
  if (src[i] !== "(") return null;
  let j = i + 1;
  while (/\s/.test(src[j] || "")) j++;
  let href = "";
  if (src[j] === "<") {
    const end = src.indexOf(">", j);
    if (end === -1) return null;
    href = src.slice(j + 1, end);
    j = end + 1;
  } else {
    let depth = 0;
    while (j < src.length) {
      const c = src[j];
      if (c === "\\" && j + 1 < src.length) { href += src[j + 1]; j += 2; continue; }
      if (/\s/.test(c)) break;
      if (c === "(") depth++;
      if (c === ")") { if (depth === 0) break; depth--; }
      href += c; j++;
    }
  }
  while (/\s/.test(src[j] || "")) j++;
  if (src[j] === '"' || src[j] === "'" || src[j] === "(") {
    const close = src[j] === "(" ? ")" : src[j];
    const end = src.indexOf(close, j + 1);
    if (end === -1) return null;
    j = end + 1;
    while (/\s/.test(src[j] || "")) j++;
  }
  if (src[j] !== ")") return null;
  return { href, end: j + 1 };
}

/** Find the closer for an emphasis-style delimiter that opens at `i`. */
function findCloser(src, i, delim) {
  const len = delim.length;
  const ch = delim[0];
  // opener must be followed by non-whitespace
  if (isWs(src[i + len])) return -1;
  if (ch === "_" && isAlnum(src[i - 1])) return -1;
  for (let j = i + len; j < src.length; j++) {
    const c = src[j];
    if (c === "\\") { j++; continue; }
    if (c === "`") {
      const m = /^`+/.exec(src.slice(j));
      const end = src.indexOf(m[0], j + m[0].length);
      if (end !== -1) { j = end + m[0].length - 1; continue; }
    }
    if (!src.startsWith(delim, j)) continue;
    if (j === i + len) continue; // empty
    if (isWs(src[j - 1])) continue;
    if (len === 1 && ch !== "~" && (src[j + 1] === ch || src[j - 1] === ch)) continue;
    if (ch === "_" && isAlnum(src[j + len])) continue;
    return j;
  }
  return -1;
}

const styleWith = (style, patch) => ({ ...style, ...patch });

function parseInline(src, ctx, style = {}) {
  const out = [];
  let buf = "";
  const flush = () => { if (buf) { out.push(textRun(buf, style)); buf = ""; } };
  const n = src.length;
  let i = 0;

  while (i < n) {
    const c = src[i];

    if (c === "\\") {
      const nx = src[i + 1];
      if (nx === "\n") { flush(); out.push({ type: "break" }); i += 2; while (src[i] === " ") i++; continue; }
      if (nx && /[!-/:-@[-`{-~]/.test(nx)) { buf += nx; i += 2; continue; }
      buf += c; i++; continue;
    }

    if (c === "\n") {
      if (/ {2,}$/.test(buf)) { buf = buf.replace(/ +$/, ""); flush(); out.push({ type: "break" }); }
      else buf = buf.replace(/ +$/, "") + " ";
      i++;
      while (src[i] === " ") i++;
      continue;
    }

    if (c === "`") {
      const m = /^`+/.exec(src.slice(i));
      const fence = m[0];
      let end = i + fence.length;
      let found = -1;
      while ((end = src.indexOf(fence, end)) !== -1) {
        if (src[end + fence.length] !== "`" && src[end - 1] !== "`") { found = end; break; }
        end += fence.length;
      }
      if (found !== -1) {
        flush();
        let code = src.slice(i + fence.length, found).replace(/\n/g, " ");
        if (/^ .* $/.test(code) && code.trim() !== "") code = code.slice(1, -1);
        out.push(textRun(code, styleWith(style, { code: true })));
        i = found + fence.length;
        continue;
      }
      buf += fence; i += fence.length; continue;
    }

    if (c === "$") {
      const dd = /^\$\$([\s\S]+?)\$\$/.exec(src.slice(i));
      const sd = /^\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/.exec(src.slice(i));
      const m = dd || sd;
      if (m) { flush(); out.push({ type: "math", tex: m[1].trim() }); i += m[0].length; continue; }
    }

    if (c === "&") {
      const m = /^&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/i.exec(src.slice(i, i + 12));
      if (m) {
        const ch = decodeEntity(m[1]);
        if (ch !== null) { buf += ch; i += m[0].length; continue; }
      }
    }

    if (c === "<") {
      const rest = src.slice(i);
      const auto = /^<((?:https?|ftp|mailto):[^\s>]+|[^\s@>]+@[^\s>]+\.[^\s>]+)>/i.exec(rest);
      if (auto) {
        flush();
        const href = /^[a-z]+:/i.test(auto[1]) ? auto[1] : `mailto:${auto[1]}`;
        out.push({ type: "link", text: auto[1].replace(/^mailto:/i, ""), href });
        i += auto[0].length;
        continue;
      }
      const tag = /^<(\/?)([A-Za-z][A-Za-z0-9]*)\b[^>]*>/.exec(rest);
      if (tag) {
        flush();
        if (tag[2].toLowerCase() === "br") out.push({ type: "break" });
        i += tag[0].length;
        continue;
      }
    }

    if (c === "!" && src[i + 1] === "[") {
      const close = findClosingBracket(src, i + 1);
      if (close !== -1) {
        const alt = plainText(parseInline(src.slice(i + 2, close), ctx));
        const tail = src[close + 1] === "(" ? parseLinkTail(src, close + 1) : null;
        if (tail) { buf += alt; i = tail.end; continue; }
      }
    }

    if (c === "^" && src[i + 1] === "[") {
      const close = findClosingBracket(src, i + 1);
      if (close !== -1) {
        flush();
        out.push(ctx.b.footnote(parseInline(src.slice(i + 2, close), ctx)));
        i = close + 1;
        continue;
      }
    }

    if (c === "[") {
      const close = findClosingBracket(src, i);
      if (close !== -1) {
        const inner = src.slice(i + 1, close);
        // footnote reference
        if (inner[0] === "^" && ctx.fnDefs.has(inner.slice(1))) {
          flush();
          out.push(ctx.b.footnote(parseInline(ctx.fnDefs.get(inner.slice(1)), ctx)));
          i = close + 1;
          continue;
        }
        let href = null;
        let end = close + 1;
        if (src[close + 1] === "(") {
          const tail = parseLinkTail(src, close + 1);
          if (tail) { href = tail.href; end = tail.end; }
        } else if (src[close + 1] === "[") {
          const close2 = src.indexOf("]", close + 2);
          if (close2 !== -1) {
            const label = (src.slice(close + 2, close2) || inner).toLowerCase().replace(/\s+/g, " ").trim();
            if (ctx.refs.has(label)) { href = ctx.refs.get(label); end = close2 + 1; }
          }
        } else {
          const label = inner.toLowerCase().replace(/\s+/g, " ").trim();
          if (ctx.refs.has(label)) href = ctx.refs.get(label);
        }
        if (href !== null) {
          flush();
          const text = plainText(parseInline(inner, ctx));
          out.push({ type: "link", text: text || href, href });
          i = end;
          continue;
        }
      }
    }

    if (c === "*" || c === "_") {
      const candidates = src.startsWith(c.repeat(3), i) ? [c.repeat(3), c.repeat(2), c]
        : src.startsWith(c.repeat(2), i) ? [c.repeat(2), c] : [c];
      let done = false;
      for (const delim of candidates) {
        const close = findCloser(src, i, delim);
        if (close === -1) continue;
        flush();
        const patch = delim.length === 3 ? { weight: 700, italic: true }
          : delim.length === 2 ? { weight: 700 } : { italic: true };
        out.push(...parseInline(src.slice(i + delim.length, close), ctx, styleWith(style, patch)));
        i = close + delim.length;
        done = true;
        break;
      }
      if (done) continue;
      buf += c; i++;
      continue;
    }

    if (c === "~") {
      if (src.startsWith("~~", i)) {
        const close = findCloser(src, i, "~~");
        if (close !== -1) {
          flush();
          out.push(...parseInline(src.slice(i + 2, close), ctx, styleWith(style, { strike: true })));
          i = close + 2;
          continue;
        }
      } else {
        const m = /^~([^\s~]+)~/.exec(src.slice(i));
        if (m) { flush(); out.push(...parseInline(m[1], ctx, styleWith(style, { sub: true }))); i += m[0].length; continue; }
      }
    }

    if (c === "^") {
      const m = /^\^([^\s^]+)\^/.exec(src.slice(i));
      if (m) { flush(); out.push(...parseInline(m[1], ctx, styleWith(style, { sup: true }))); i += m[0].length; continue; }
    }

    buf += c; i++;
  }
  flush();
  return normalizeRuns(out);
}

// ---------------------------------------------------------------------------
// Block parsing
// ---------------------------------------------------------------------------

const RE_ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RE_HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const RE_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/;
const RE_LIST = /^( *)([-+*]|\d{1,9}[.)])(?:( +)(.*)|)$/;
const RE_TABLE_DELIM = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const RE_SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;

function listMarker(line) {
  const m = RE_LIST.exec(line);
  if (!m) return null;
  if (RE_HR.test(line)) return null;
  const markerLen = m[2].length;
  const spaces = m[3] ? m[3].length : 1;
  return {
    indent: m[1].length,
    ordered: /\d/.test(m[2][0]),
    marker: m[2],
    contentIndent: m[1].length + markerLen + (spaces > 4 ? 1 : spaces),
    rest: m[4] ?? "",
  };
}

function startsBlock(line, allowAnyOrdered = false) {
  if (RE_FENCE.test(line) && !/`/.test(RE_FENCE.exec(line)[2])) return true;
  if (RE_ATX.test(line)) return true;
  if (RE_HR.test(line)) return true;
  if (/^ {0,3}>/.test(line)) return true;
  const lm = listMarker(line);
  if (lm && lm.rest.trim() !== "" && (!lm.ordered || allowAnyOrdered || /^1[.)]$/.test(lm.marker))) return true;
  return false;
}

function splitRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") { cur += "|"; i++; continue; }
    if (s[i] === "|") { cells.push(cur); cur = ""; continue; }
    cur += s[i];
  }
  cells.push(cur);
  return cells;
}

function langFromInfo(info) {
  const m = /^\{?\s*\.?([\w+#.-]+)/.exec(info.trim());
  return m ? m[1] : "";
}

/** Strip a trailing {#id .class} attribute block from heading text. */
function headingAttrs(text) {
  const m = /\s*\{([^{}]*)\}\s*$/.exec(text);
  if (!m) return { text, id: null };
  const idm = /#([^\s}]+)/.exec(m[1]);
  return { text: text.slice(0, m.index), id: idm ? idm[1] : null };
}

/**
 * Parse one list starting at lines[start]. Nested lists are flattened into the same list.
 * @returns {{ ordered:boolean, items:object[][], next:number }}
 */
function parseList(lines, start, ctx) {
  const first = listMarker(lines[start]);
  const baseIndent = first.indent;
  const ordered = first.ordered;
  const items = [];
  let i = start;

  while (i < lines.length) {
    const lm = listMarker(lines[i]);
    if (!lm || lm.indent < baseIndent || lm.indent > baseIndent + 1) break;
    if (lm.ordered !== ordered) break;

    const itemLines = [lm.rest];
    const contentIndent = lm.contentIndent;
    i++;
    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*$/.test(line)) {
        // blank: continue the item only if the next non-blank line is indented under it
        let j = i;
        while (j < lines.length && /^\s*$/.test(lines[j])) j++;
        if (j < lines.length && lines[j].search(/\S/) >= contentIndent) {
          for (; i < j; i++) itemLines.push("");
          continue;
        }
        break;
      }
      const indent = line.search(/\S/);
      const sibling = listMarker(line);
      if (indent >= contentIndent) { itemLines.push(line.slice(contentIndent)); i++; continue; }
      if (sibling && indent > baseIndent) { itemLines.push(line.slice(Math.min(indent, contentIndent))); i++; continue; }
      if (sibling && indent <= baseIndent + 1) break;
      if (startsBlock(line, true)) break;
      // lazy continuation of the item's paragraph
      itemLines.push(line.trim());
      i++;
    }

    // Split the item into its own text and nested list region.
    let nestedAt = itemLines.findIndex((l, idx) => idx > 0 && listMarker(l) && listMarker(l).rest.trim() !== "");
    if (nestedAt === -1) nestedAt = itemLines.length;
    const own = itemLines.slice(0, nestedAt).join("\n");
    const paras = own.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    const runs = [];
    paras.forEach((p, idx) => {
      if (idx > 0) runs.push(textRun(" "));
      runs.push(...parseInline(p, ctx));
    });
    items.push(normalizeRuns(runs));

    const region = itemLines.slice(nestedAt);
    let k = 0;
    while (k < region.length) {
      if (/^\s*$/.test(region[k])) { k++; continue; }
      if (listMarker(region[k])) {
        const nested = parseList(region, k, ctx);
        items.push(...nested.items);
        k = nested.next;
      } else {
        k++;
      }
    }
  }
  return { ordered, items, next: i };
}

function parseBlocks(lines, ctx) {
  const b = ctx.b;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { i++; continue; }

    // fenced code
    const fence = RE_FENCE.exec(line);
    if (fence && !(fence[1][0] === "`" && fence[2].includes("`"))) {
      const marker = fence[1];
      const indent = line.search(/\S/);
      const body = [];
      i++;
      const closeRe = new RegExp(`^ {0,3}${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`);
      while (i < lines.length && !closeRe.test(lines[i])) {
        body.push(lines[i].replace(new RegExp(`^ {0,${indent}}`), ""));
        i++;
      }
      i++; // closing fence
      b.codeblock(body.join("\n"), langFromInfo(fence[2]));
      continue;
    }

    // ATX heading
    const atx = RE_ATX.exec(line);
    if (atx) {
      const { text, id } = headingAttrs(atx[2] || "");
      b.heading(atx[1].length, parseInline(text, ctx), id ? { id } : { autoId: true });
      i++;
      continue;
    }

    if (RE_HR.test(line)) { b.rule(); i++; continue; }

    // block quote: Pandoc maps it to a Div, which the FXD writer flattens
    if (/^ {0,3}>/.test(line)) {
      const quoted = [];
      while (i < lines.length && (/^ {0,3}>/.test(lines[i]) || (!/^\s*$/.test(lines[i]) && quoted.length && !startsBlock(lines[i])))) {
        quoted.push(lines[i].replace(/^ {0,3}> ?/, ""));
        i++;
      }
      parseBlocks(quoted, ctx);
      continue;
    }

    // list
    const lm = listMarker(line);
    if (lm && (lm.rest.trim() !== "")) {
      const list = parseList(lines, i, ctx);
      if (list.items.length) { b.list(list.items, list.ordered); i = list.next; continue; }
    }

    // pipe table
    if (line.includes("|") && i + 1 < lines.length && RE_TABLE_DELIM.test(lines[i + 1]) && lines[i + 1].includes("-")
      && (lines[i + 1].includes("|") || splitRow(line).length > 1)) {
      const header = splitRow(line);
      const delim = splitRow(lines[i + 1]);
      if (header.length === delim.length || delim.length > 0) {
        i += 2;
        const body = [];
        while (i < lines.length && !/^\s*$/.test(lines[i]) && lines[i].includes("|")) {
          body.push(splitRow(lines[i]));
          i++;
        }
        const cellText = (s) => plainText(parseInline(s.trim(), ctx));
        const { columns, rows } = tableFromGrid(header.map(cellText), body.map((r) => r.map(cellText)));
        b.table({ columns, rows });
        continue;
      }
    }

    // indented code block
    if (/^( {4}|\t)/.test(line)) {
      const body = [];
      while (i < lines.length && (/^( {4}|\t)/.test(lines[i]) || /^\s*$/.test(lines[i]))) {
        body.push(lines[i].replace(/^( {4}|\t)/, ""));
        i++;
      }
      while (body.length && body[body.length - 1].trim() === "") body.pop();
      b.codeblock(body.join("\n"));
      continue;
    }

    // paragraph (with setext heading detection)
    const para = [line.replace(/^\s+/, "")];
    i++;
    let setext = 0;
    while (i < lines.length && !/^\s*$/.test(lines[i])) {
      const sx = RE_SETEXT.exec(lines[i]);
      if (sx) { setext = sx[1][0] === "=" ? 1 : 2; i++; break; }
      if (startsBlock(lines[i])) break;
      para.push(lines[i].replace(/^\s+/, "").replace(/\s+$/, (m) => (m.length >= 2 ? "  " : "")));
      i++;
    }
    const text = para.join("\n").replace(/\s+$/, "");
    if (setext) {
      const { text: t, id } = headingAttrs(text.replace(/\n/g, " "));
      b.heading(setext, parseInline(t, ctx), id ? { id } : { autoId: true });
    } else {
      b.paragraph(parseInline(text, ctx));
    }
  }
}

// ---------------------------------------------------------------------------
// Front matter and definitions
// ---------------------------------------------------------------------------

function parseFrontMatter(lines) {
  const meta = {};
  if (lines[0] !== "---") return { meta, rest: lines };
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "---" || lines[i] === "...") { end = i; break; }
  }
  if (end === -1) return { meta, rest: lines };
  const unquote = (v) => v.trim().replace(/^(["'])(.*)\1$/, "$2");
  let currentList = null;
  for (const l of lines.slice(1, end)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(l);
    if (kv) {
      const [, key, val] = kv;
      currentList = null;
      if (val === "") { meta[key] = []; currentList = key; }
      else if (/^\[.*\]$/.test(val)) meta[key] = val.slice(1, -1).split(",").map(unquote).filter(Boolean);
      else meta[key] = unquote(val);
      continue;
    }
    const li = /^\s*-\s+(.*)$/.exec(l);
    if (li && currentList) meta[currentList].push(unquote(li[1]));
  }
  return { meta, rest: lines.slice(end + 1) };
}

function extractDefinitions(lines) {
  const refs = new Map();
  const fnDefs = new Map();
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fn = /^\[\^([^\]\s]+)\]:\s?(.*)$/.exec(line);
    if (fn) {
      const body = [fn[2]];
      while (i + 1 < lines.length && (/^( {2,}|\t)\S/.test(lines[i + 1]) || (/^\s*$/.test(lines[i + 1]) && /^( {4}|\t)\S/.test(lines[i + 2] || "")))) {
        i++;
        body.push(lines[i].trim());
      }
      fnDefs.set(fn[1], body.filter((s) => s !== "").join(" "));
      continue;
    }
    const ref = /^ {0,3}\[([^\]^][^\]]*)\]:\s*<?([^\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/.exec(line);
    if (ref) { refs.set(ref[1].toLowerCase().replace(/\s+/g, " ").trim(), ref[2]); continue; }
    out.push(line);
  }
  return { refs, fnDefs, lines: out };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Convert Markdown (or plain text) to an FXD model.
 * @param {string} source
 * @param {{ filename?: string, title?: string, language?: string }} [opts]
 * @returns {{ document: object, datasets: object, assets: object }}
 */
export function markdownToModel(source, opts = {}) {
  const text = String(source ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "    ")
    .replace(/<!--[\s\S]*?-->/g, "");
  const { meta, rest } = parseFrontMatter(text.split("\n"));
  const defs = extractDefinitions(rest);

  const b = new ModelBuilder({ generator: "fxd-browser-md/0.1" });
  const ctx = { b, refs: defs.refs, fnDefs: defs.fnDefs };
  parseBlocks(defs.lines, ctx);

  const firstHeading = b.nodes.find((n) => n.type === "heading");
  const stem = opts.filename ? opts.filename.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "") : "";
  const title = meta.title || opts.title || (firstHeading ? plainText(firstHeading.content) : "") || stem || "Untitled";
  const authors = [].concat(meta.author || meta.authors || []).filter(Boolean);
  return b.build({
    title,
    authors,
    language: meta.lang || meta.language || opts.language || "en",
  });
}
