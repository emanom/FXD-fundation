#!/usr/bin/env node
// CLI: emit an Open Knowledge Format (OKF) concept document from a .fxd file.
//
// OKF (Google, 2026) represents knowledge as a directory of markdown files with
// YAML frontmatter. This exporter treats an FXD document as one OKF "concept":
// it maps FXD `meta` onto OKF's reserved frontmatter fields and renders a
// navigable markdown body (outline + table inventory) so an agent can decide
// whether to open the full .fxd. The .fxd remains the high-fidelity payload;
// the OKF stub is the index-shelf entry that points back to it via `resource`.
//
// Usage: fxd-to-okf <input.fxd> [-o concept.md] [--resource <uri>]

import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { openFxd } from "../writer/fxd-writer.mjs";

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
  console.log(`Usage: fxd-to-okf <input.fxd> [-o concept.md] [--resource <uri>]

Emit an OKF concept document (markdown + YAML frontmatter) from a .fxd file.

Options:
  -o <path>          Output markdown path (default: <input>.md)
  --resource <uri>   Value for the OKF \`resource\` field (default: input path)
  --type <type>      OKF \`type\` field (default: "FXD Document")

Examples:
  fxd-to-okf report.fxd
  fxd-to-okf report.fxd -o knowledge/reports/q1.md --resource https://docs.acme/q1.fxd
`);
  process.exit(args.length === 0 ? 1 : 0);
}

let input = null;
let output = null;
let resource = null;
let okfType = "FXD Document";
for (let i = 0; i < args.length; i++) {
  if (args[i] === "-o" && args[i + 1]) { output = args[++i]; continue; }
  if (args[i] === "--resource" && args[i + 1]) { resource = args[++i]; continue; }
  if (args[i] === "--type" && args[i + 1]) { okfType = args[++i]; continue; }
  if (!args[i].startsWith("-")) input = args[i];
}

if (!input) {
  console.error("Error: input .fxd file required");
  process.exit(1);
}

try {
  const buffer = readFileSync(input);
  const { document, datasets, index } = await openFxd(buffer);
  const md = toOkfConcept(document, datasets, index, {
    resource: resource || input,
    type: okfType,
  });
  const outPath = output || input.replace(/\.fxd$/i, "") + ".md";
  writeFileSync(outPath, md);
  console.log(`Wrote ${outPath} (OKF concept, type: ${okfType})`);
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// FXD document -> OKF concept markdown
// ---------------------------------------------------------------------------

export function toOkfConcept(document, datasets = {}, index = null, opts = {}) {
  const meta = document.meta || {};
  const firstHeading = (document.nodes || []).find((n) => n.type === "heading");

  // --- OKF reserved frontmatter fields (the interoperability surface) ---
  const title = meta.title && meta.title !== "Untitled"
    ? meta.title
    : (firstHeading ? plainText(firstHeading.content) : "Untitled");
  const description = meta.summary || firstParagraphText(document.nodes) || "";
  // tags: topics first, then entities, de-duplicated.
  const tags = dedupe([...(meta.topics || []), ...(meta.entities || [])]);
  const timestamp = meta.modified || meta.created || new Date().toISOString();

  const frontmatter = {
    type: opts.type || "FXD Document",
    title,
    description,
    resource: opts.resource || "",
    tags,
    timestamp,
  };

  // --- markdown body: navigable structure for the consuming agent ---
  const body = [];
  if (meta.authors && meta.authors.length) {
    body.push(`**Authors:** ${meta.authors.join(", ")}`);
  }
  if (meta.language) body.push(`**Language:** ${meta.language}`);
  if (body.length) body.push("");

  const outline = (index && index.outline) || deriveOutline(document.nodes);
  if (outline.length) {
    body.push("## Outline", "");
    for (const o of outline) {
      const lvl = Math.max(1, (o.level || 1));
      body.push(`${"  ".repeat(lvl - 1)}- ${o.title || ""}`);
    }
    body.push("");
  }

  const dsKeys = Object.keys(datasets || {});
  if (dsKeys.length) {
    body.push("## Tables", "");
    for (const key of dsKeys) {
      const ds = datasets[key];
      const cols = (ds.columns || [])
        .map((c) => `\`${c.name || c.id}\` (${c.type})`)
        .join(", ");
      body.push(`- **${key}** — ${(ds.rows || []).length} rows; columns: ${cols}`);
    }
    body.push("");
  }

  return renderFrontmatter(frontmatter) + "\n" + body.join("\n").trimEnd() + "\n";
}

// --- YAML frontmatter rendering (minimal, no external deps) ---
function renderFrontmatter(obj) {
  const lines = ["---"];
  for (const [key, val] of Object.entries(obj)) {
    if (Array.isArray(val)) {
      lines.push(`${key}: [${val.map(yamlScalar).join(", ")}]`);
    } else {
      lines.push(`${key}: ${yamlScalar(val)}`);
    }
  }
  lines.push("---");
  return lines.join("\n");
}

function yamlScalar(v) {
  if (v == null) return '""';
  const s = String(v);
  // Quote when the value could be misparsed (colons, special chars) or is empty.
  if (s === "" || /[:#\[\]{}",&*!|>%@`]|^\s|\s$/.test(s)) {
    return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return s;
}

// --- small FXD helpers (mirror writer/reader behaviour) ---
function plainText(content) {
  if (!Array.isArray(content)) return "";
  return content.map((r) => r.text || "").join("");
}

function firstParagraphText(nodes) {
  const walk = (arr) => {
    for (const n of arr || []) {
      if (n.type === "paragraph") return plainText(n.content);
      if (n.children) { const t = walk(n.children); if (t) return t; }
    }
    return "";
  };
  return walk(nodes);
}

function deriveOutline(nodes) {
  const out = [];
  const walk = (arr) => {
    for (const n of arr || []) {
      if (n.type === "heading") {
        out.push({ level: n.level, title: plainText(n.content) });
      }
      if (n.children) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

function dedupe(arr) {
  return [...new Set(arr.filter(Boolean))];
}
