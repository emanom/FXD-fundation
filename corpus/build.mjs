// Build the conformance corpus (~10 .fxd files covering core node types).

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FxdDocument, text, ref, fnMarker } from "../writer/fxd-writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "files");
mkdirSync(outDir, { recursive: true });

// Corpus files are tracked conformance fixtures: pin all timestamps so a
// rebuild with unchanged content produces byte-identical output.
const STAMP = "2026-01-01T00:00:00.000Z";

async function write(name, doc) {
  const buf = await doc.pack({ pretty: true, created: STAMP, modified: STAMP });
  const path = join(outDir, name);
  writeFileSync(path, buf);
  console.log("wrote", path);
}

// 1. minimal paragraph
{
  const d = new FxdDocument({ title: "Minimal", summary: "Single paragraph." });
  d.paragraph("Hello FXD.");
  await write("01-minimal-paragraph.fxd", d);
}

// 2. headings
{
  const d = new FxdDocument({ title: "Headings" });
  d.heading(1, "Title");
  d.heading(2, "Section");
  d.paragraph("Body text.");
  await write("02-headings.fxd", d);
}

// 3. list
{
  const d = new FxdDocument({ title: "Lists" });
  d.list(["First", "Second"], { ordered: false });
  d.list(["Step one", "Step two"], { ordered: true });
  await write("03-list.fxd", d);
}

// 4. codeblock
{
  const d = new FxdDocument({ title: "Code" });
  d.codeblock('function greet() {\n  return "hello";\n}', { lang: "javascript" });
  await write("04-codeblock.fxd", d);
}

// 5. image placeholder
{
  const d = new FxdDocument({ title: "Image" });
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const src = d.asset(png, "png");
  d.image(src, "One-pixel placeholder");
  await write("05-image.fxd", d);
}

// 6. typed table (FXD-Tables)
{
  const d = new FxdDocument({ title: "Typed table", profile: "FXD-Tables" });
  d.dataset("sales", [
    { id: "item", name: "Item", type: "text" },
    { id: "qty", name: "Qty", type: "number", aggregate: "sum" },
    { id: "total", name: "Total", type: "formula" },
  ], [
    { item: { value: "Widget" }, qty: { value: 3 }, total: { formula: "=qty*10" } },
    { item: { value: "Gadget" }, qty: { value: 5 }, total: { formula: "=qty*10" } },
  ]);
  d.table("sales");
  await write("06-typed-table.fxd", d);
}

// 7. cross-references
{
  const d = new FxdDocument({ title: "Cross-refs" });
  d.dataset("empty", [{ id: "a", type: "text" }], [{ a: { value: "x" } }]);
  d.table("empty", { id: "t1" });
  d.paragraph([text("See "), ref("t1", "Table A"), text(".")]);
  await write("07-cross-refs.fxd", d);
}

// 8. footnotes
{
  const d = new FxdDocument({ title: "Footnotes" });
  const fn = d.footnote("Source: internal.");
  d.paragraph([text("Claim"), fnMarker(fn), text(".")]);
  await write("08-footnotes.fxd", d);
}

// 9. figure
{
  const d = new FxdDocument({ title: "Figure", profile: "FXD-Tables" });
  d.dataset("d", [{ id: "v", type: "text" }], [{ v: { value: "42" } }]);
  const tblNode = { id: "inner", type: "table", dataset: "d" };
  d.figure("Figure 1", tblNode, "A small table.");
  await write("09-figure.fxd", d);
}

// 10. multilingual + AI meta
{
  const d = new FxdDocument({
    title: "Multilingual",
    language: "fr",
    summary: "French and English in one document.",
    topics: ["i18n", "demo"],
    entities: ["Paris", "FXD"],
    "agent-hints": { chunkBy: "heading" },
  });
  d.heading(1, "Bonjour");
  d.paragraph("Ceci est un paragraphe en français.");
  d.heading(2, "Hello", {
    children: [
      { id: "p_en", type: "paragraph", content: [{ type: "text", text: "English nested under section." }] },
    ],
  });
  await write("10-multilingual.fxd", d);
}

console.log("Corpus build complete.");
