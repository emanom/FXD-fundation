// Tests for the in-browser converters (conversion/browser/*): Markdown, HTML, DOCX, PDF,
// the packed-file contract, parity with the Pandoc/Poppler path, the reader wiring and
// the committed bundle (reader/fxd-convert.js).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { TextEncoder, TextDecoder } from "node:util";
import { webcrypto } from "node:crypto";
import { JSDOM } from "jsdom";
import JSZipNode from "jszip";
import { bootReader as bootReaderDom } from "../../reader/test/boot-reader.mjs";
import mammoth from "mammoth";

import { markdownToModel } from "../browser/markdown.mjs";
import { htmlToModel } from "../browser/html.mjs";
import { fxdToDoclang } from "../doclang/fxd-to-doclang.mjs";
import { validateDoclangXml } from "../doclang/validate.mjs";
import { docxToModel, promoteHeadings, levelFromNumbered, isCoverCandidate } from "../browser/docx.mjs";
import { pdfToModel, fragmentsFromTextContent, clampRasterScale, rasterDpiForPages } from "../browser/pdf.mjs";
import { dominantTextColor } from "../pdf-layout-core.mjs";
import { pandocIdentifier, decodeDataUri, tableFromGrid } from "../browser/model.mjs";
import { modelToFxd } from "../browser/pack-node.mjs";
import { openFxd } from "../../writer/fxd-writer.mjs";
import { convertBufferToFxd, convertFileToFxdAsync, hasCommand } from "../convert.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const require = createRequire(import.meta.url);

// pdf.js (legacy/CJS build) logs a canvas polyfill warning when loaded in Node
const quiet = (fn) => { const log = console.log, warn = console.warn; console.log = console.warn = () => {}; try { return fn(); } finally { console.log = log; console.warn = warn; } };
const pdfjs = quiet(() => require("pdfjs-dist/legacy/build/pdf.js"));

const pandocOk = hasCommand("pandoc");
const popplerOk = hasCommand("pdftoppm") && hasCommand("pdfinfo") && hasCommand("pdftotext") && hasCommand("pdftohtml");
const { window: jsdomWindow } = new JSDOM("");
const DOMParser = jsdomWindow.DOMParser;

const PNG_1x1 = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

/** Pack a model, then verify the container (schema-validated by the writer) and integrity. */
async function roundTrip(model) {
  const buf = await modelToFxd(model);
  const opened = await openFxd(buf, { strictIntegrity: true });
  assert.equal(opened.integrityOk, true);
  return opened;
}

const types = (nodes) => nodes.map((n) => n.type);
const headingTexts = (nodes) => nodes.filter((n) => n.type === "heading").map((n) => [n.level, n.content.map((r) => r.text || "").join("")]);
const textOf = (runs) => runs.map((r) => r.text || "").join("");

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

test("pandocIdentifier matches Pandoc auto identifiers", () => {
  assert.equal(pandocIdentifier("1. Executive Summary"), "executive-summary");
  assert.equal(pandocIdentifier("Hello, World!"), "hello-world");
  assert.equal(pandocIdentifier("  "), "section");
  assert.equal(pandocIdentifier("Café Münster"), "cafe-munster");
});

test("decodeDataUri decodes base64 and rejects junk", () => {
  const dec = decodeDataUri(`data:image/png;base64,${Buffer.from(PNG_1x1).toString("base64")}`);
  assert.equal(dec.mime, "image/png");
  assert.deepEqual([...dec.bytes], [...PNG_1x1]);
  assert.equal(decodeDataUri("http://x/y.png"), null);
});

test("tableFromGrid types numeric columns and keeps header names", () => {
  const { columns, rows } = tableFromGrid(["Item", "Qty"], [["a", "3"], ["b", "1,500"]]);
  assert.deepEqual(columns.map((c) => [c.name, c.type]), [["Item", "text"], ["Qty", "number"]]);
  assert.equal(rows[1].c2.value, 1500);
});

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

test("markdown: blocks, inline formatting, footnotes and tables validate and pack", async () => {
  const src = [
    "---", "title: Smoke", "author: [A, B]", "lang: en-AU", "---", "",
    "# Intro *here*", "",
    "Some **bold**, _italic_, `code`, ~~gone~~, H~2~O, E=mc^2^ and a [link](http://x.com \"t\").[^1]",
    "Soft wrapped line.  ", "Hard break.", "",
    "- one", "- two", "  - nested", "- three", "",
    "3. first", "4. second", "",
    "> quoted", "",
    "| Item | Qty |", "|------|-----|", "| a | 3 |", "| b | 5 |", "",
    "```js", "const a = 1;", "```", "",
    "Setext", "------", "", "***", "",
    "[^1]: The note.",
  ].join("\n");
  const model = markdownToModel(src, { filename: "smoke.md" });
  const { document, datasets } = await roundTrip(model);

  assert.equal(document.meta.title, "Smoke");
  assert.deepEqual(document.meta.authors, ["A", "B"]);
  assert.equal(document.meta.language, "en-AU");
  assert.deepEqual(types(document.nodes), [
    "heading", "paragraph", "list", "list", "paragraph", "table", "codeblock", "heading", "paragraph", "footnote",
  ]);
  const para = document.nodes[1];
  assert.ok(para.content.some((r) => r.type === "text" && r.weight === 700 && r.text === "bold"));
  assert.ok(para.content.some((r) => r.italic && r.text === "italic"));
  assert.ok(para.content.some((r) => r.code && r.text === "code"));
  assert.ok(para.content.some((r) => r.strike));
  assert.ok(para.content.some((r) => r.sub && r.text === "2"));
  assert.ok(para.content.some((r) => r.sup && r.text === "2"));
  assert.ok(para.content.some((r) => r.type === "link" && r.href === "http://x.com"));
  assert.ok(para.content.some((r) => r.type === "footnoteMarker"));
  assert.ok(para.content.some((r) => r.type === "break"), "hard break kept");
  assert.equal(document.nodes[2].items.length, 4, "nested list flattened into the parent list");
  assert.equal(document.nodes[3].ordered, true);
  assert.equal(document.nodes[6].lang, "js");
  assert.equal(document.nodes[9].content[0].text, "The note.");
  const ds = Object.values(datasets)[0];
  assert.deepEqual(ds.columns.map((c) => c.name), ["Item", "Qty"]);
  assert.equal(ds.rows.length, 2);
});

test("markdown: plain text, empty input and odd syntax never throw", async () => {
  for (const src of ["", "\n\n", "just text", "* * *", "[unclosed", "![img](x.png) and <b>html</b> &amp; &copy;", "```\nunterminated", "| a | b |\n|---|"]) {
    const model = markdownToModel(src, { filename: "t.txt" });
    await roundTrip(model);
  }
  const m = markdownToModel("![alt text](x.png) and <b>html</b> &amp; &copy;");
  assert.equal(textOf(m.document.nodes[0].content), "alt text and html & \u00a9");
});

test("markdown: title falls back to first heading, then file name", () => {
  assert.equal(markdownToModel("# Hello\n\nx").document.meta.title, "Hello");
  assert.equal(markdownToModel("just text", { filename: "my notes.txt" }).document.meta.title, "my notes");
});

test("markdown: ids are unique, including colliding heading slugs", async () => {
  const { document } = await roundTrip(markdownToModel("# Same\n\n# Same\n\n## Same\n\ntext"));
  const ids = document.nodes.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids.slice(0, 3), ["same", "same-1", "same-2"]);
});

test("markdown parity with Pandoc: corpus sources produce the same structure", { skip: !pandocOk && "pandoc not installed" }, async () => {
  for (const name of ["minimal.md", "typed-table.md"]) {
    const data = readFileSync(join(root, "corpus/sources", name));
    const viaPandoc = await openFxd((await convertBufferToFxd(data, name)).buffer);
    const viaBrowser = await roundTrip(markdownToModel(data.toString("utf8"), { filename: name }));
    assert.deepEqual(types(viaBrowser.document.nodes), types(viaPandoc.document.nodes), name);
    assert.deepEqual(headingTexts(viaBrowser.document.nodes), headingTexts(viaPandoc.document.nodes), name);
    const code = (d) => d.nodes.filter((n) => n.type === "codeblock").map((n) => [n.lang, n.text.trim()]);
    assert.deepEqual(code(viaBrowser.document), code(viaPandoc.document), name);
    const items = (d) => d.nodes.filter((n) => n.type === "list").map((n) => n.items.map(textOf));
    assert.deepEqual(items(viaBrowser.document), items(viaPandoc.document), name);
    // heading ids follow Pandoc's auto identifiers
    assert.deepEqual(
      viaBrowser.document.nodes.filter((n) => n.type === "heading").map((n) => n.id),
      viaPandoc.document.nodes.filter((n) => n.type === "heading").map((n) => n.id), name);
    // tables: same row/column counts (the browser path also uses the header row as column names)
    const dsB = Object.values(viaBrowser.datasets), dsP = Object.values(viaPandoc.datasets);
    assert.equal(dsB.length, dsP.length);
    dsB.forEach((d, i) => {
      assert.equal(d.columns.length, dsP[i].columns.length);
      assert.equal(d.rows.length, dsP[i].rows.length - 1, "Pandoc keeps the header as a data row");
    });
  }
});

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

const HTML_SAMPLE = `<!doctype html><html lang="en-AU"><head><title>Page title</title><meta name="author" content="Jane"><style>p{}</style><script>alert(1)</script></head><body>
<h1 id="top">Hello <em>world</em></h1>
<p>Para with <strong>bold</strong>, <a href="http://a.b/c">a link</a>, <a href="javascript:alert(1)">bad</a> and a note<sup><a href="#footnote-1" id="footnote-ref-1">[1]</a></sup>.</p>
<p><img src="data:image/png;base64,${Buffer.from(PNG_1x1).toString("base64")}" alt="a dot"></p>
<p><img src="https://example.com/tracker.png" alt="remote"></p>
<ul><li>a<ul><li>a1</li></ul></li><li><p>b</p></li></ul>
<table><thead><tr><th>Item</th><th>Qty</th></tr></thead><tbody><tr><td>x</td><td>3</td></tr></tbody></table>
<pre><code class="language-js">let a;</code></pre>
<div>loose text <b>b</b></div><hr>
<ol><li id="footnote-1"><p>The footnote <a href="#footnote-ref-1">back</a></p></li></ol>
</body></html>`;

test("html: structure, assets, footnotes; scripts and remote images are inert", async () => {
  const model = await htmlToModel(HTML_SAMPLE, { DOMParser, filename: "page.html" });
  const { document, datasets, assets } = await roundTrip(model);

  assert.equal(document.meta.title, "Page title");
  assert.equal(document.meta.language, "en-AU");
  assert.deepEqual(document.meta.authors, ["Jane"]);
  assert.deepEqual(types(document.nodes), [
    "heading", "paragraph", "image", "paragraph", "list", "table", "codeblock", "paragraph", "paragraph", "footnote",
  ]);
  assert.equal(document.nodes[0].id, "top", "heading keeps its html id");
  const img = document.nodes[2];
  assert.equal(img.alt, "a dot");
  assert.ok(assets[img.src], "data: image embedded as a content-addressed asset");
  assert.match(img.src, /^assets\/[0-9a-f]{16}\.png$/);
  assert.equal(textOf(document.nodes[3].content), "remote", "remote image is not fetched, alt text kept");
  const p1 = document.nodes[1];
  assert.ok(p1.content.some((r) => r.type === "link" && r.href === "http://a.b/c"));
  assert.ok(!JSON.stringify(document).includes("javascript:"), "javascript: link dropped");
  assert.ok(p1.content.some((r) => r.type === "footnoteMarker"));
  assert.equal(textOf(document.nodes[9].content), "The footnote");
  assert.equal(document.nodes[4].items.length, 3, "nested list flattened");
  assert.equal(Object.values(datasets)[0].columns[1].type, "number");
  assert.ok(!JSON.stringify(document).includes("alert(1)"));
});

test("html: table cells keep links and icons; remote images stay unloaded without fetchImage", async () => {
  const html = `<table><thead><tr><th>Type</th><th>Icon</th></tr></thead><tbody><tr><th>Mail</th><td><img src="https://support.fyi.app/hc/article_attachments/1" alt="icon.gif"><a href="https://support.fyi.app/hc/en-us/articles/360042991771">Email AutoFile</a> <a href="javascript:alert(1)">bad</a></td></tr></tbody></table>`;
  const plain = await htmlToModel(html, { DOMParser, filename: "cell.html" });
  const { document, datasets } = await roundTrip(plain);
  const table = document.nodes.find((n) => n.type === "table");
  assert.ok(table, "a table with a link stays a table");
  const ds = datasets[table.dataset];
  const cells = ds.rows.flatMap((row) => Object.values(row));
  assert.ok(cells.some((c) => c.header === "row" && c.value === "Mail"));
  const rich = cells.find((c) => Array.isArray(c.content));
  assert.ok(rich.content.some((r) => r.type === "link" && r.href === "https://support.fyi.app/hc/en-us/articles/360042991771"));
  assert.ok(rich.content.some((r) => r.type === "text" && r.text.includes("icon.gif")));
  assert.ok(!JSON.stringify(document).includes("javascript:"));
  assert.equal(document.nodes.some((n) => n.type === "image"), false);
});

test("html: Zendesk Documents overview keeps in-table links and embeds raster icons", async () => {
  const recorded = JSON.parse(readFileSync(join(root, "e2e/fixtures/zendesk-documents-overview.json"), "utf8"));
  const html = `<!doctype html><html><head><title>${recorded.article.title}</title></head><body><h1>${recorded.article.title}</h1>${recorded.article.body}<p><a href="javascript:alert(1)">bad link</a></p></body></html>`;
  const fetched = [];
  const model = await htmlToModel(html, {
    DOMParser,
    filename: "360028296491-Documents-overview.html",
    pageUrl: recorded.article.html_url,
    fetchImage: async (url) => {
      fetched.push(url);
      return { mime: "image/png", bytes: PNG_1x1 };
    },
  });
  const { document, datasets, assets } = await roundTrip(model);
  const table = document.nodes.find((n) => n.type === "table");
  assert.ok(table, "the document-type grid stays a table");
  const ds = datasets[table.dataset];
  assert.deepEqual(ds.columns.map((c) => c.name), ["Type", "Icon", "Shortcut", "Details"]);
  const iconCell = ds.rows[0][ds.columns[1].id];
  assert.equal(iconCell.content[0].type, "image");
  assert.equal(iconCell.content[0].alt, "1401a_Incoming_email.gif");
  assert.ok(assets[iconCell.content[0].src], "icon bytes are an asset");
  const details = ds.rows[0][ds.columns[3].id];
  assert.ok(details.content.some((r) => r.type === "link" && r.href === "https://support.fyi.app/hc/en-us/articles/360042991771"));
  assert.equal(ds.rows[0][ds.columns[0].id].header, "row");
  const shots = document.nodes.filter((n) => n.type === "image");
  assert.ok(shots.length >= 3, "screenshots outside the table stay images");
  assert.equal(document.nodes.filter((n) => n.type === "heading").length, 16);
  const upload = JSON.stringify(document);
  assert.match(upload, /"text":"Upload"/);
  assert.ok(upload.includes('"weight":700'));
  assert.ok(fetched.some((u) => u.includes("/hc/article_attachments/")));
  assert.ok(!upload.includes("javascript:"));
  assert.ok(!upload.includes("alert(1)"));

  const { xml } = await fxdToDoclang({ document, datasets, assets }, { format: "dclg", includeNodeIds: false });
  const v = validateDoclangXml(xml);
  assert.equal(v.ok, true, v.output);
  assert.match(xml, /<table>/);
  assert.match(xml, /<ched\/>Type<ched\/>Icon<ched\/>Shortcut<ched\/>Details<nl\/>/);
  assert.match(xml, /<rhed\/>Incoming Email<fcel\/><picture><description>1401a_Incoming_email\.gif<\/description><src uri="assets\/[^"]+"\/><\/picture>/);
  assert.match(xml, /<text><href uri="https:\/\/support\.fyi\.app\/hc\/en-us\/articles\/360042991771"\/>Email AutoFile<\/text>/);
  assert.match(xml, /<bold>Upload<\/bold>/);
  assert.equal((xml.match(/<heading /g) || []).length, 16);
  assert.ok(!xml.includes("javascript:"));
});

test("html: fragments and garbage still convert", async () => {
  for (const html of ["", "plain text only", "<p>unclosed <b>bold", "<table></table>", "<ul></ul><ol></ol>", "<img src='data:image/png;base64,@@@'>"]) {
    await roundTrip(await htmlToModel(html, { DOMParser }));
  }
  const m = await htmlToModel("plain text only", { DOMParser });
  assert.equal(m.document.nodes[0].type, "paragraph");
});

// ---------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------

test("docx heuristics: numbered lines and cover candidates", () => {
  assert.equal(levelFromNumbered("1. Executive Summary"), 2);
  assert.equal(levelFromNumbered("1.2. Details"), 3);
  assert.equal(levelFromNumbered("1.2 Details"), null);
  assert.equal(levelFromNumbered("Just text"), null);
  assert.ok(isCoverCandidate("Strategic Redirection Report"));
  assert.ok(!isCoverCandidate("Author: Jane"));
  assert.ok(!isCoverCandidate("x".repeat(101)));
  assert.ok(!isCoverCandidate("A fairly long sentence that ends with a full stop, so it is body text."));
});

function promoted(html, opts) {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");
  promoteHeadings(doc, opts);
  return [...doc.body.children].map((el) => el.tagName.toLowerCase());
}

test("docx cover heuristic only applies to the leading short paragraphs", () => {
  // cover page: two short lines, metadata in between, then body
  assert.deepEqual(promoted("<p>Annual Report</p><p>Author: Jane</p><p>FY2025</p><p>A long body sentence that ends with a full stop and runs on well past the cover limit of fifty characters.</p>"),
    ["h1", "p", "h2", "p"]);
  // a real heading ends the cover: later short lines and code stay body text
  assert.deepEqual(promoted("<h1>Guide</h1><p>Run this</p><p>npm install</p>"), ["h1", "p", "p"]);
  // a body-length first paragraph ends it too
  assert.deepEqual(promoted("<p>This opening paragraph is body text, so nothing after it is a cover line.</p><p>Short line</p><p>npm test</p>"),
    ["p", "p", "p"]);
  // tables / lists / code blocks end it
  assert.deepEqual(promoted("<table><tr><td>x</td></tr></table><p>Short line</p>"), ["table", "p"]);
  assert.deepEqual(promoted("<pre>code</pre><p>Short line</p>"), ["pre", "p"]);
  assert.deepEqual(promoted("<ul><li>a</li></ul><p>Short line</p>"), ["ul", "p"]);
  // numbered sections still promote anywhere
  assert.deepEqual(promoted("<h1>Guide</h1><p>1. Setup</p>"), ["h1", "h2"]);
  // cover disabled
  assert.deepEqual(promoted("<p>Title</p><p>Sub</p>", { cover: false }), ["p", "p"]);
});

test("docx: corrupt files give a readable error, not a raw zip error", async () => {
  await assert.rejects(
    () => docxToModel(new Uint8Array([1, 2, 3, 4]), { mammoth, DOMParser, filename: "broken.docx" }),
    (e) => /"broken\.docx" is not a readable Word/.test(e.message) && !/central directory/i.test(e.message),
  );
});

function makeDocx(dir, markdown) {
  writeFileSync(join(dir, "in.md"), markdown);
  execFileSync("pandoc", [join(dir, "in.md"), "-o", join(dir, "in.docx")]);
  return readFileSync(join(dir, "in.docx"));
}

test("docx: cover lines and numbered sections become headings; tables, lists, footnotes survive", { skip: !pandocOk && "pandoc not installed" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fxd-bdocx-"));
  try {
    const docx = makeDocx(dir, "FXD\n\nStrategic Redirection Report\n\n1. Executive Summary\n\nBody with a note.[^1]\n\n## Section\n\n- a\n- b\n\n| A | B |\n|---|---|\n| x | 2 |\n\n[^1]: A footnote.\n");
    const model = await docxToModel(docx, { mammoth, DOMParser, filename: "in.docx" });
    const { document, datasets, index } = await roundTrip(model);
    assert.deepEqual(index.outline.map((o) => [o.level, o.title]), [
      [1, "FXD"], [2, "Strategic Redirection Report"], [2, "Executive Summary"], [2, "Section"],
    ]);
    assert.ok(document.nodes.some((n) => n.type === "list"));
    assert.ok(document.nodes.some((n) => n.type === "footnote" && textOf(n.content).includes("A footnote")));
    assert.equal(Object.values(datasets)[0].rows.length, 1);
    assert.ok(index.entries.some((e) => e.term === "Executive Summary"), "auto index terms derived");

    // parity: the Pandoc server path yields the same outline
    const viaPandoc = await openFxd((await convertBufferToFxd(docx, "in.docx")).buffer);
    assert.deepEqual(index.outline.map((o) => o.title), viaPandoc.index.outline.map((o) => o.title));
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("docx: Word code blocks, inline code and strikethrough survive; style-name noise is not reported", { skip: !pandocOk && "pandoc not installed" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fxd-bdocx-code-"));
  try {
    const docx = makeDocx(dir, "# Guide\n\nRun `npm test` now and ~~never~~ always.\n\n```python\nprint(\"hi\")\nx = 1\n```\n\nAfter.\n");
    const model = await docxToModel(docx, { mammoth, DOMParser, filename: "in.docx" });
    const { document } = await roundTrip(model);
    const code = document.nodes.find((n) => n.type === "codeblock");
    assert.ok(code, "a code block");
    assert.equal(code.text, 'print("hi")\nx = 1');
    const para = document.nodes.find((n) => n.type === "paragraph");
    assert.ok(para.content.some((r) => r.text === "npm test" && r.code), JSON.stringify(para.content));
    assert.ok(para.content.some((r) => r.text === "never" && r.strike));
    assert.deepEqual(model.warnings.filter((w) => /Unrecognised/.test(w)), []);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

/** Minimal hand-built .docx (no Pandoc): body is raw WordprocessingML. */
async function handDocx(bodyXml, { comments = "" } = {}) {
  const z = new JSZipNode();
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  z.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>${comments ? '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>' : ""}</Types>`);
  z.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${comments ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>' : ""}</Relationships>`);
  z.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}></w:styles>`);
  if (comments) z.file("word/comments.xml", `<?xml version="1.0" encoding="UTF-8"?><w:comments ${W}>${comments}</w:comments>`);
  z.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document ${W} xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:body>${bodyXml}</w:body></w:document>`);
  return z.generateAsync({ type: "uint8array" });
}

test("docx: run colour and underline survive (mammoth alone drops colour)", async () => {
  const body = '<w:p><w:r><w:t xml:space="preserve">Plain text that is long enough to stay a body paragraph rather than a title. </w:t></w:r><w:r><w:rPr><w:b/><w:color w:val="C00000"/></w:rPr><w:t>red bold</w:t></w:r><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve"> under</w:t></w:r><w:r><w:rPr><w:color w:val="000000"/></w:rPr><w:t xml:space="preserve"> black</w:t></w:r></w:p>';
  const model = await docxToModel(await handDocx(body), { mammoth, DOMParser, JSZip: JSZipNode, filename: "c.docx" });
  const { document } = await roundTrip(model);
  const runs = document.nodes.find((n) => n.type === "paragraph").content;
  const red = runs.find((r) => r.text === "red bold");
  assert.ok(red, JSON.stringify(runs));
  assert.equal(red.color, "#c00000");
  assert.ok(red.weight >= 600 || red.bold, "bold kept alongside colour");
  assert.ok(runs.some((r) => r.text.includes("under") && r.underline));
  assert.ok(runs.filter((r) => r.color).length === 1, "explicit black and plain text carry no colour");
  // without JSZip the file still converts, just without colour
  const plain = await docxToModel(await handDocx(body), { mammoth, DOMParser, filename: "c.docx" });
  assert.ok(!(await roundTrip(plain)).document.nodes.find((n) => n.type === "paragraph").content.some((r) => r.color));
});

test("docx: comments become a Comments section; tracked changes read as accepted; text boxes are kept", async () => {
  const body = [
    '<w:p><w:commentRangeStart w:id="0"/><w:r><w:t>Commented text</w:t></w:r><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>',
    '<w:p><w:r><w:t xml:space="preserve">Kept </w:t></w:r><w:ins w:id="1" w:author="A"><w:r><w:t>inserted</w:t></w:r></w:ins><w:del w:id="2" w:author="A"><w:r><w:delText xml:space="preserve"> removed</w:delText></w:r></w:del></w:p>',
    '<w:p><w:r><w:pict><w:txbxContent><w:p><w:r><w:t>Inside a text box</w:t></w:r></w:p></w:txbxContent></w:pict></w:r></w:p>',
  ].join("");
  const comments = '<w:comment w:id="0" w:author="Jane Doe" w:initials="JD"><w:p><w:r><w:t>Please check this.</w:t></w:r></w:p></w:comment>';
  const model = await docxToModel(await handDocx(body, { comments }), { mammoth, DOMParser, JSZip: JSZipNode, filename: "c.docx" });
  const { document } = await roundTrip(model);
  const texts = document.nodes.map((n) => (n.content ? n.content.map((r) => r.text).join("") : n.text || ""));
  assert.ok(texts.some((t) => /^Commented text\[JD1\]$/.test(t)), JSON.stringify(texts));
  const h = document.nodes.findIndex((n) => n.type === "heading" && /^Comments$/.test(n.content.map((r) => r.text).join("")));
  assert.ok(h > 0, "Comments heading");
  assert.match(texts[h + 1], /\[JD1\]\s+Please check this\./);
  assert.ok(!texts.join("\n").includes("↑"), "no back-link arrow");
  assert.ok(texts.includes("Kept inserted"), JSON.stringify(texts));
  assert.ok(!texts.join("\n").includes("removed"));
  assert.ok(texts.includes("Inside a text box"));
});

test("docx: images become assets and bad files fail clearly", { skip: !pandocOk && "pandoc not installed" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fxd-bdocx-img-"));
  try {
    writeFileSync(join(dir, "dot.png"), PNG_1x1);
    writeFileSync(join(dir, "img.md"), "# T\n\n![A dot](dot.png)\n\nafter\n");
    execFileSync("pandoc", ["img.md", "-o", "img.docx"], { cwd: dir });
    const model = await docxToModel(readFileSync(join(dir, "img.docx")), { mammoth, DOMParser });
    const { document, assets } = await roundTrip(model);
    const img = document.nodes.find((n) => n.type === "image");
    assert.ok(img && assets[img.src]);
    await assert.rejects(() => docxToModel(new Uint8Array([1, 2, 3]), { mammoth, DOMParser }));
  } finally {
    rmSync(dir, { recursive: true });
  }
});

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

function makePdfBytes(lines, { pages = 1 } = {}) {
  // lines: [{ font:"F1"|"F2", size, x, y, text, rot?: 90|270 }]  (rot: clockwise degrees on the page)
  const tm = (l) => (l.rot === 90 ? `0 -1 1 0 ${l.x} ${l.y} Tm` : l.rot === 270 ? `0 1 -1 0 ${l.x} ${l.y} Tm` : `1 0 0 1 ${l.x} ${l.y} Tm`);
  const stream = lines.map((l) => `BT /${l.font} ${l.size} Tf ${tm(l)} (${l.text}) Tj ET`).join("\n") + "\n";
  const pageObjs = Array.from({ length: pages }, (_, i) => `${6 + i} 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 3 0 R /Resources<< /Font<< /F1 4 0 R /F2 5 0 R >> >> >>endobj\n`);
  const objs = [
    "1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n",
    `2 0 obj<< /Type /Pages /Kids [${pageObjs.map((_, i) => `${6 + i} 0 R`).join(" ")}] /Count ${pages} >>endobj\n`,
    `3 0 obj<< /Length ${Buffer.byteLength(stream)} >>stream\n${stream}endstream\nendobj\n`,
    "4 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n",
    "5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>endobj\n",
    ...pageObjs,
  ];
  let body = "%PDF-1.4\n";
  const off = [0];
  for (const o of objs) { off.push(Buffer.byteLength(body)); body += o; }
  const xs = Buffer.byteLength(body);
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) xref += `${String(off[i]).padStart(10, "0")} 00000 n \n`;
  body += xref + `trailer<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xs}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body));
}

const TINY_LINES = [
  { font: "F1", size: 24, x: 72, y: 720, text: "Hello facsimile" },
  { font: "F2", size: 12, x: 72, y: 690, text: "Second line in bold" },
  { font: "F1", size: 12, x: 72, y: 676, text: "and a wrapped follow-up line" },
];

test("pdf: facsimile model has page rasters, positioned editable text and valid packing", async () => {
  const progress = [];
  const model = await pdfToModel(makePdfBytes(TINY_LINES), {
    pdfjs, filename: "tiny.pdf", renderPage: async () => PNG_1x1, onProgress: (d, t) => progress.push([d, t]),
  });
  const { document, assets } = await roundTrip(model);

  assert.deepEqual(progress, [[1, 1]]);
  assert.equal(document.meta.title, "tiny");
  assert.equal(document.page.width, 612);
  assert.equal(document.page.height, 792);
  assert.equal(document.page.margins.top, 0);
  assert.deepEqual(document.meta.import, { kind: "pdf-facsimile", pages: 1, source: "tiny.pdf", dpi: 150, layout: "positioned-text" });

  const pages = document.nodes.filter((n) => n.type === "image" && n.placement?.mode === "fixed");
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].placement, { mode: "fixed", page: 0, x: 0, y: 0, w: 612, h: 792 });
  assert.ok(assets[pages[0].src]);

  const paras = document.nodes.filter((n) => n.type === "paragraph");
  assert.equal(paras.length, 2, "title line, then a wrapped body paragraph");
  const title = paras[0];
  assert.equal(title.placement.mode, "fixed");
  assert.equal(title.placement.x, 72);
  assert.equal(document.styles.typeScale[title.style].size, 24);
  assert.equal(textOf(title.content), "Hello facsimile");
  assert.equal(title.pdf.para, "0.0");
  const body = paras[1];
  assert.equal(body.pdf.lines.length, 2);
  assert.ok(body.content.some((r) => r.weight === 700 && r.text.startsWith("Second line in bold")), "bold from the font name");
  assert.equal(title.provenance.generatedBy, "pdfjs");
});

test("pdf: fragmentsFromTextContent merges words, adds spaces, keeps quarter-turn text, applies links", () => {
  const viewport = { transform: [1, 0, 0, -1, 0, 792], width: 612, height: 792 };
  const content = {
    styles: { f1: { fontFamily: "sans-serif", ascent: 0.9, descent: -0.2 } },
    items: [
      { str: "Hello", transform: [12, 0, 0, 12, 72, 700], width: 30, fontName: "f1" },
      { str: "World", transform: [12, 0, 0, 12, 106, 700], width: 32, fontName: "f1" }, // 4pt gap, no space glyph
      { str: "rot", transform: [0, 12, -12, 0, 300, 400], width: 20, fontName: "f1" }, // rotated 90deg (counter-clockwise)
      { str: "   ", transform: [12, 0, 0, 12, 200, 600], width: 10, fontName: "f1" }, // whitespace only
      { str: "\ufb01nal", transform: [12, 0, 0, 12, 72, 650], width: 30, fontName: "f1" }, // ligature
    ],
  };
  const frags = fragmentsFromTextContent(content, viewport, { links: [{ url: "http://x.y", rect: [80, 80, 200, 100] }] });
  assert.equal(frags.length, 3);
  assert.equal(frags[0].runs[0].text, "Hello World");
  assert.equal(frags[0].x, 72);
  assert.equal(frags[0].font.size, 12);
  assert.equal(frags[0].y, 792 - 700 - 0.9 * 12, "top = baseline - ascent");
  // text rotated a quarter turn is kept, in its own frame, marked with its rotation
  assert.equal(frags[1].rot, 270, "reads bottom-to-top");
  assert.equal(frags[1].runs[0].text, "rot");
  assert.equal(frags[2].runs[0].text, "final");
  // link rect is in viewport coords (top-left origin); the first fragment sits inside it
  assert.equal(frags[0].runs[0].href, "http://x.y");
  assert.equal(frags[2].runs[0].href, null);
});

function makePixels(w, h, bg = [255, 255, 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = bg[0]; data[i * 4 + 1] = bg[1]; data[i * 4 + 2] = bg[2]; data[i * 4 + 3] = 255; }
  return { data, width: w, height: h };
}
/** Sparse "ink" (about a third of the pixels) in a box, like anti-aliased text strokes. */
function ink(px, box, rgb) {
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      if ((x + y) % 3 !== 0) continue;
      const i = (y * px.width + x) * 4;
      px.data[i] = rgb[0]; px.data[i + 1] = rgb[1]; px.data[i + 2] = rgb[2];
    }
  }
}

test("pdf: dominantTextColor reads text colour off rendered pixels", () => {
  const box = { x: 10, y: 10, w: 60, h: 14 };
  const red = makePixels(100, 40); ink(red, box, [220, 20, 30]);
  assert.equal(dominantTextColor(red, box), "#dc141e");
  const dark = makePixels(100, 40); ink(dark, box, [10, 10, 12]);
  assert.equal(dominantTextColor(dark, box), "#000000", "near-black is plain black");
  const white = makePixels(100, 40, [20, 40, 120]); ink(white, box, [255, 255, 255]);
  assert.equal(dominantTextColor(white, box), "#ffffff", "light text on a dark background");
  assert.equal(dominantTextColor(makePixels(100, 40), box), null, "blank area has no colour");
  assert.equal(dominantTextColor(red, { x: 500, y: 500, w: 5, h: 5 }), null, "outside the page");
});

test("pdf: text colour is sampled per item and split into runs", () => {
  const viewport = { transform: [1, 0, 0, -1, 0, 792], width: 612, height: 792 };
  const content = {
    styles: { f1: { fontFamily: "sans-serif", ascent: 0.9, descent: -0.2 } },
    items: [
      { str: "Plain", transform: [12, 0, 0, 12, 72, 700], width: 30, fontName: "f1" },
      { str: " ", transform: [12, 0, 0, 12, 102, 700], width: 3, fontName: "f1" },
      { str: "Red", transform: [12, 0, 0, 12, 106, 700], width: 20, fontName: "f1" },
    ],
  };
  const sampleColor = (x) => (x < 100 ? "#000000" : "#cc0000");
  const frags = fragmentsFromTextContent(content, viewport, { sampleColor });
  assert.deepEqual(frags.map((f) => [f.runs[0].text, f.font.color]), [["Plain", "#000000"], ["Red", "#cc0000"]]);
});

test("pdf: coloured text ends up as run colours in the model (via page pixels)", async () => {
  const px = makePixels(612, 792);
  // title line: baseline 720pt, 24pt text => box roughly x 72.., y 792-720-21 = 51 .. 56
  ink(px, { x: 72, y: 52, w: 160, h: 22 }, [0, 80, 200]);
  const model = await pdfToModel(makePdfBytes(TINY_LINES), {
    pdfjs, filename: "c.pdf", renderPage: async () => ({ png: PNG_1x1, pixels: px }),
  });
  const { document } = await roundTrip(model);
  const paras = document.nodes.filter((n) => n.type === "paragraph");
  assert.equal(paras[0].content[0].color, "#0050c8");
  assert.equal(paras[1].content.some((r) => r.color), false, "other text stays default (no colour property)");
});

test("pdf: huge pages are rasterised below the canvas pixel budget", () => {
  const s = clampRasterScale(150 / 72, 2384, 3370); // A0
  assert.ok(s < 150 / 72);
  assert.ok(2384 * s * 3370 * s <= 16_000_000 * 1.001);
  assert.equal(clampRasterScale(150 / 72, 612, 792), 150 / 72, "normal pages keep 150 dpi");
});

test("pdf: quarter-turn rotated text becomes an editable rotated paragraph", async () => {
  const model = await pdfToModel(makePdfBytes([
    { font: "F1", size: 12, x: 72, y: 700, text: "Horizontal text" },
    { font: "F1", size: 10, x: 40, y: 300, text: "Sideways label going up", rot: 270 },
    { font: "F2", size: 10, x: 560, y: 600, text: "Reading downwards", rot: 90 },
  ]), { pdfjs, filename: "r.pdf", renderPage: async () => PNG_1x1 });
  const { document } = await roundTrip(model);
  const paras = document.nodes.filter((n) => n.type === "paragraph");
  assert.equal(paras.length, 3);
  const [h, up, down] = paras;
  assert.equal(h.pdf.rot, undefined);
  assert.equal(up.pdf.rot, 270);
  assert.equal(textOf(up.content), "Sideways label going up");
  // the box is the on-page footprint: tall and narrow, left of the text origin line
  assert.ok(up.placement.h > up.placement.w * 5, JSON.stringify(up.placement));
  assert.ok(up.placement.x < 40 && up.placement.x + up.placement.w > 40, "glyphs rise to the left of the baseline at x=40");
  assert.ok(Math.abs(up.placement.y + up.placement.h - (792 - 300)) < 2, "text starts at the bottom (y=792-300) and reads upwards");
  // its line geometry is in the rotated frame: one long line, as wide as the box is tall
  assert.equal(up.pdf.lines.length, 1);
  assert.ok(Math.abs(up.pdf.lines[0].w - up.placement.h) < 1.5);
  assert.equal(down.pdf.rot, 90);
  assert.equal(textOf(down.content), "Reading downwards");
  assert.ok(down.placement.x < 560 && down.placement.x + down.placement.w > 560, "glyphs rise to the right of the baseline at x=560");
  assert.ok(Math.abs(down.placement.y - (792 - 600)) < 2, "starts at the top (y=792-600) and reads downwards");
  assert.ok(new Set(paras.map((p) => p.pdf.para)).size === 3, "paragraph keys stay unique");
  assert.equal(up.pdf.generic, undefined, "sans fonts need no generic hint");
});

test("pdf: serif/monospace fallbacks from the font flags are kept as a hint", () => {
  const viewport = { transform: [1, 0, 0, -1, 0, 792], width: 612, height: 792 };
  const content = {
    styles: { a: { fontFamily: "serif" }, b: { fontFamily: "monospace" }, c: { fontFamily: "sans-serif" } },
    items: [
      { str: "Serif", transform: [12, 0, 0, 12, 72, 700], width: 30, fontName: "a" },
      { str: "Mono", transform: [12, 0, 0, 12, 72, 600], width: 30, fontName: "b" },
      { str: "Sans", transform: [12, 0, 0, 12, 72, 500], width: 30, fontName: "c" },
    ],
  };
  const frags = fragmentsFromTextContent(content, viewport, { getFont: (id) => ({ name: { a: "ABCDEF+Gandhi", b: "XYZ+Whatever", c: "Plain" }[id] }) });
  assert.deepEqual(frags.map((f) => f.font.generic), ["serif", "monospace", "sans-serif"]);
});

test("pdf: long documents get a lower raster resolution; runaway imports are cut off with a note", async () => {
  assert.equal(rasterDpiForPages(10), 150);
  assert.equal(rasterDpiForPages(100), 120);
  assert.equal(rasterDpiForPages(250), 96);
  assert.equal(rasterDpiForPages(900), 72);

  const scales = [];
  const renderPage = async (_page, scale) => { scales.push(scale); return PNG_1x1; };
  const lines = [{ font: "F1", size: 12, x: 72, y: 700, text: "Page text" }];

  const long = await pdfToModel(makePdfBytes(lines, { pages: 50 }), { pdfjs, renderPage });
  assert.equal(long.document.meta.import.dpi, 120);
  assert.ok(scales.every((s) => Math.abs(s - 120 / 72) < 1e-9));
  assert.ok(long.warnings.some((w) => /120 dpi/.test(w)), JSON.stringify(long.warnings));

  const capped = await pdfToModel(makePdfBytes(lines, { pages: 6 }), { pdfjs, renderPage, maxPages: 4 });
  assert.equal(capped.document.meta.import.pages, 4);
  assert.equal(capped.document.nodes.filter((n) => n.type === "image").length, 4);
  assert.ok(capped.warnings.some((w) => /only the first 4/.test(w)), JSON.stringify(capped.warnings));
  await roundTrip(capped);

  const big = new Uint8Array(2000);
  const heavy = await pdfToModel(makePdfBytes(lines, { pages: 5 }), { pdfjs, renderPage: async () => big, maxBytes: 3000 });
  assert.equal(heavy.document.meta.import.pages, 2, "stops once the page images reach the byte budget");
  assert.ok(heavy.warnings.some((w) => /stopped after page 2 of 5/.test(w)), JSON.stringify(heavy.warnings));

  const jpg = await pdfToModel(makePdfBytes(lines), { pdfjs, renderPage: async () => ({ png: PNG_1x1, ext: "jpg" }) });
  assert.ok(Object.keys((await roundTrip(jpg)).assets).some((k) => k.endsWith(".jpg")), "renderers may return JPEG pages");
});

test("pdf: image-only page gets a raster but no text layer; broken PDFs fail clearly", async () => {
  const empty = makePdfBytes([]);
  const model = await pdfToModel(empty, { pdfjs, renderPage: async () => PNG_1x1 });
  assert.equal(model.document.meta.import.layout, undefined);
  assert.match(model.warnings[0], /No selectable text/);
  assert.equal(model.document.nodes.filter((n) => n.type === "paragraph").length, 0);
  await roundTrip(model);
  await assert.rejects(() => pdfToModel(new Uint8Array([1, 2, 3, 4]), { pdfjs, renderPage: async () => PNG_1x1 }), /valid PDF|Could not read/i);
});

test("pdf parity with Poppler: same page geometry, text and positions", { skip: !popplerOk && "poppler not installed" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fxd-bpdf-"));
  try {
    const bytes = makePdfBytes(TINY_LINES);
    const path = join(dir, "tiny.pdf");
    writeFileSync(path, bytes);
    const server = await openFxd((await convertFileToFxdAsync(path, { outputPath: join(dir, "tiny.fxd") })).buffer);
    const browser = await roundTrip(await pdfToModel(bytes, { pdfjs, filename: "tiny.pdf", renderPage: async () => PNG_1x1 }));

    assert.deepEqual(browser.document.page, server.document.page);
    const paras = (d) => d.nodes.filter((n) => n.type === "paragraph");
    assert.deepEqual(paras(browser.document).map((p) => textOf(p.content)), paras(server.document).map((p) => textOf(p.content)));
    paras(browser.document).forEach((p, i) => {
      const q = paras(server.document)[i];
      assert.ok(Math.abs(p.placement.x - q.placement.x) <= 1, "x within 1pt");
      assert.ok(Math.abs(p.placement.y - q.placement.y) <= 6, "y within a line-box difference");
      assert.equal(p.pdf.lines.length, q.pdf.lines.length);
      assert.equal(document_size(browser.document, p), document_size(server.document, q));
    });
    assert.equal(browser.document.meta.import.pages, server.document.meta.import.pages);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
const document_size = (doc, p) => doc.styles.typeScale[p.style].size;

// ---------------------------------------------------------------------------
// Reader wiring + committed bundle (jsdom)
// ---------------------------------------------------------------------------

function bootReader(extra = "", beforeParse) {
  return bootReaderDom({
    extra: "\nwindow.__t = { packConvertedModel, convertToFxd, loadFxd, canConvertInBrowser, openFile, getDoc: () => DOC };" + extra,
    beforeParse,
  });
}

const fakeFile = (name, data) => ({
  name,
  arrayBuffer: async () => { const b = Buffer.from(data); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); },
});

test("reader: converts Markdown in the browser without touching the network, and loads it", async () => {
  const { window, errors } = await bootReader("", (w) => {
    w.fetch = () => { throw new Error("network must not be used for in-browser formats"); };
    w.FxdConvert = {
      canConvert: (n) => /\.md$/i.test(n),
      convertToModel: async (file) => markdownToModel(Buffer.from(await file.arrayBuffer()).toString("utf8"), { filename: file.name }),
    };
  });
  const T = window.__t;
  assert.equal(T.canConvertInBrowser("a.md"), true);
  assert.equal(T.canConvertInBrowser("a.tex"), false);

  const buf = await T.convertToFxd(fakeFile("notes.md", "# Notes\n\nHello **there**.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n"));
  const opened = await openFxd(Buffer.from(buf), { strictIntegrity: true });
  assert.equal(opened.document.meta.title, "Notes");
  assert.deepEqual(opened.index.outline.map((o) => o.title), ["Notes"]);
  assert.equal(Object.keys(opened.datasets).length, 1);

  assert.equal(await T.loadFxd(buf), true);
  assert.equal(window.document.querySelector("#docTitle").textContent, "Notes");
  assert.equal(errors.length, 0, errors.join("\n"));
});

test("reader: a failing browser converter falls back to the API, then reports the browser error", async () => {
  const calls = [];
  const { window } = await bootReader("", (w) => {
    w.fetch = async (url) => { calls.push(url); throw new TypeError("Failed to fetch"); };
    w.FxdConvert = { canConvert: () => true, convertToModel: async () => { throw new Error("PDF is password-protected"); } };
  });
  await assert.rejects(() => window.__t.convertToFxd(fakeFile("x.pdf", "%PDF")), /password-protected/);
  assert.equal(calls.length, 1, "API was attempted as a fallback");
});

test("reader: conversion notes are shown, and a second open during a conversion is refused", async () => {
  let release, calls = 0;
  const gate = new Promise((r) => { release = r; });
  const { window } = await bootReader("", (w) => {
    const store = new Map();
    Object.defineProperty(w, "localStorage", { configurable: true, value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
    } });
    w.FxdConvert = {
      canConvert: () => true,
      convertToModel: async (file) => {
        calls++;
        await gate;
        const m = await markdownToModel("# Scan\n\nbody", { filename: file.name });
        m.warnings = ["No selectable text was found", "second note"];
        return m;
      },
    };
  });
  const toast = () => window.document.querySelector("#savedToast").textContent;
  const first = window.__t.openFile(fakeFile("a.md", "x"));
  await new Promise((r) => setTimeout(r, 20));
  await window.__t.openFile(fakeFile("b.md", "y"));
  assert.match(toast(), /Still opening the previous file/);
  assert.equal(calls, 1, "the second file did not start converting");
  release();
  await first;
  assert.match(toast(), /^Converted and opened — No selectable text was found \(\+1 more\)$/);
  assert.equal(window.__t.getDoc().meta.title, "Scan");
  await new Promise((r) => setTimeout(r, 100)); // let the post-open work (recent-docs) finish
  window.close(); // clears the toast timers that would keep the test process alive
});

test("reader: dropping a file anywhere on the page opens it", async () => {
  const { window } = await bootReader("");
  const opened = [];
  window.openFile = async (f) => { opened.push(f.name); };
  const drop = (target, files) => {
    const ev = new window.Event("drop", { bubbles: true, cancelable: true });
    ev.dataTransfer = { files };
    target.dispatchEvent(ev);
    return ev;
  };
  const file = fakeFile("doc.fxd", "x");
  assert.equal(drop(window.document.body, [file]).defaultPrevented, true);
  assert.deepEqual(opened, ["doc.fxd"]);
  drop(window.document.body, []);                 // internal drags carry no files
  assert.deepEqual(opened, ["doc.fxd"]);
});

test("reader: formats without a browser converter still use the API", async () => {
  const calls = [];
  const { window } = await bootReader("", (w) => {
    w.fetch = async (url) => { calls.push(url); throw new TypeError("Failed to fetch"); };
    w.FxdConvert = { canConvert: () => false, convertToModel: async () => { throw new Error("unreachable"); } };
  });
  await assert.rejects(() => window.__t.convertToFxd(fakeFile("x.tex", "\\section{A}")), /\.tex files need the optional local converter.*npm run api/);
  assert.match(calls[0], /\/convert$/);
});

test("reader: API conversion errors are explained (static host 404, real server errors, bad .fxd)", async () => {
  let reply;
  const { window } = await bootReader("", (w) => {
    w.fetch = async () => reply();
    w.FxdConvert = { canConvert: () => false, convertToModel: async () => { throw new Error("unreachable"); } };
  });
  const T = window.__t;
  const resp = (status, body) => ({ ok: status < 400, status, json: async () => { if (body == null) throw new SyntaxError("no json"); return body; }, arrayBuffer: async () => new ArrayBuffer(0) });

  reply = () => resp(404, null);
  await assert.rejects(() => T.convertToFxd(fakeFile("x.rst", "Title\n=====")), (e) => e.converterUnavailable && /\.rst files need the optional local converter/.test(e.message) && !/404/.test(e.message));
  reply = () => resp(503, { error: "pandoc not installed on server" });
  await assert.rejects(() => T.convertToFxd(fakeFile("x.tex", "a")), /^Error: pandoc not installed on server$/);
  reply = () => resp(500, null);
  await assert.rejects(() => T.convertToFxd(fakeFile("x.tex", "a")), /Conversion failed \(500\)/);

  await assert.rejects(() => T.loadFxd(new Uint8Array([1, 2, 3, 4]).buffer), /not a valid \.fxd file/);
  const zip = new JSZipNode();
  zip.file("hello.txt", "hi");
  await assert.rejects(async () => T.loadFxd(await zip.generateAsync({ type: "arraybuffer" })), /not a valid \.fxd file \(missing manifest\.json\)/);
});

test("committed bundle (reader/fxd-convert.js) is up to date with conversion/browser/*", async () => {
  const { build } = await import("esbuild");
  const { bundleOptions } = await import("../../scripts/reader-libs-config.mjs");
  const out = await build({ ...bundleOptions(root, join(root, "reader/fxd-convert.js")), write: false });
  const fresh = Buffer.from(out.outputFiles[0].contents).toString("utf8");
  const committed = readFileSync(join(root, "reader/fxd-convert.js"), "utf8");
  assert.equal(committed, fresh, "run `npm run build:reader-libs` and commit the result");
});

test("committed DocLang bundle (reader/fxd-doclang.js) is up to date", async () => {
  const { build } = await import("esbuild");
  const { doclangBundleOptions } = await import("../../scripts/reader-libs-config.mjs");
  const out = await build({ ...doclangBundleOptions(root, join(root, "reader/fxd-doclang.js")), write: false });
  const fresh = Buffer.from(out.outputFiles[0].contents).toString("utf8");
  const committed = readFileSync(join(root, "reader/fxd-doclang.js"), "utf8");
  assert.equal(committed, fresh, "run `npm run build:reader-libs` and commit the result");
});

test("committed bundle works in a browser-like window: md, html and docx via lazy-loaded mammoth", async () => {
  const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { runScripts: "outside-only" });
  const w = dom.window;
  w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder;
  Object.defineProperty(w, "crypto", { value: webcrypto, configurable: true });
  w.eval(readFileSync(join(root, "reader/fxd-convert.js"), "utf8"));
  const F = w.FxdConvert;
  assert.deepEqual([...F.formats].sort(), ["docx", "htm", "html", "markdown", "md", "pdf", "txt"]);
  assert.ok(F.canConvert("A.DOCX") && F.canConvert("x.pdf") && !F.canConvert("x.tex") && !F.canConvert("noext"));

  const md = await F.convertToModel(fakeFile("a.md", "# Title\n\ntext"));
  assert.equal(md.document.nodes[0].type, "heading");
  const html = await F.convertToModel(fakeFile("a.html", "<h1>Hi</h1><p>there</p>"));
  assert.equal(html.document.meta.title, "Hi");
  await assert.rejects(() => F.convertToModel(fakeFile("a.md", "")), /empty/i);
  await assert.rejects(() => F.convertToModel(fakeFile("a.xyz", "x")), /Unsupported/);

  if (pandocOk) {
    // the bundle lazy-loads mammoth from vendor/; emulate that script load with the committed vendor file
    w.eval(readFileSync(join(root, "reader/vendor/mammoth.browser.min.js"), "utf8"));
    assert.ok(w.mammoth, "vendored mammoth exposes a global");
    const dir = mkdtempSync(join(tmpdir(), "fxd-bundle-"));
    try {
      // (a short sentence would be promoted as a cover line by the Word heuristics)
      const docx = makeDocx(dir, "# Doc title\n\nThis body paragraph is long enough, and ends with a full stop, to stay body text.\n");
      // hand over an ArrayBuffer from the window's own realm, as a real File would
      const inWindowRealm = async () => { const ab = new w.ArrayBuffer(docx.length); new w.Uint8Array(ab).set(docx); return ab; };
      const model = await F.convertToModel({ name: "d.docx", arrayBuffer: inWindowRealm });
      assert.equal(model.document.nodes[0].type, "heading");
      assert.ok(model.document.nodes.some((n) => n.type === "paragraph"));
    } finally {
      rmSync(dir, { recursive: true });
    }
  }
});
