import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { openFxd } from "../../../writer/fxd-writer.mjs";
import {
  fxdToDoclang,
  DOCLANG_VERSION,
  FXD_NS,
  sha256hex,
} from "../fxd-to-doclang.mjs";
import { validateDoclangXml, SCHEMA_PATH } from "../validate.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const corpus = (...p) => join(root, "corpus/files", ...p);

async function exportFile(name, opts = {}) {
  const fxd = await openFxd(readFileSync(corpus(name)));
  return fxdToDoclang(fxd, opts);
}

test("schema artifact is vendored at 0.11", () => {
  const xsd = readFileSync(SCHEMA_PATH, "utf8");
  assert.match(xsd, /version="0\.11/);
  assert.match(xsd, /targetNamespace="https:\/\/www\.doclang\.ai\/ns\/v0"/);
});

test("minimal paragraph → valid .dclg", async () => {
  const { xml, format, coverage } = await exportFile("01-minimal-paragraph.fxd");
  assert.equal(format, "dclg");
  assert.match(xml, /version="0\.11"/);
  assert.match(xml, /Hello FXD/);
  const v = validateDoclangXml(xml);
  assert.equal(v.ok, true, v.output);
  assert.equal(coverage.mapped.paragraph, 1);
});

test("headings, lists, code, footnotes validate", async () => {
  for (const f of ["02-headings.fxd", "03-list.fxd", "04-codeblock.fxd", "08-footnotes.fxd"]) {
    const { xml } = await exportFile(f);
    const v = validateDoclangXml(xml);
    assert.equal(v.ok, true, `${f}: ${v.output}`);
  }
});

test("typed table carries OTSL display text + fxd:dataset custom", async () => {
  const { xml } = await exportFile("06-typed-table.fxd");
  const v = validateDoclangXml(xml);
  assert.equal(v.ok, true, v.output);
  assert.match(xml, new RegExp(`xmlns:fxd="${FXD_NS.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
  assert.match(xml, /<fxd:dataset /);
  assert.match(xml, /<fxd:column [^>]*type="formula"/);
  assert.match(xml, /formula="=/);
  assert.match(xml, /<ched\/>/);
  assert.match(xml, /<fcel\/>/);
  assert.match(xml, /<nl\/>/);
});

test("cross-refs become xref thread_id links", async () => {
  const { xml } = await exportFile("07-cross-refs.fxd");
  assert.equal(validateDoclangXml(xml).ok, true);
  assert.match(xml, /<xref thread_id="/);
  assert.match(xml, /<thread thread_id="/);
});

test("image exports as picture with staged asset in .dclx", async () => {
  const { xml, bytes, format } = await exportFile("05-image.fxd", { format: "dclx" });
  assert.equal(format, "dclx");
  assert.equal(validateDoclangXml(xml).ok, true);
  assert.match(xml, /<picture>/);
  assert.match(xml, /<src uri="assets\//);
  const zip = await JSZip.loadAsync(bytes);
  assert.ok(zip.file("document.xml"));
  assert.ok(zip.file("[Content_Types].xml"));
  assert.ok(zip.file("_rels/.rels"));
  const assetNames = Object.keys(zip.files).filter((p) => p.startsWith("assets/") && !p.endsWith("/"));
  assert.ok(assetNames.length >= 1);
});

test(".dclx can include source part", async () => {
  const fxd = await openFxd(readFileSync(corpus("01-minimal-paragraph.fxd")));
  const srcBytes = Buffer.from("%PDF-1.4 fake");
  const { bytes } = await fxdToDoclang(fxd, {
    format: "dclx",
    source: { bytes: srcBytes, name: "orig.pdf" },
  });
  const zip = await JSZip.loadAsync(bytes);
  assert.ok(zip.file("source"));
  const ct = await zip.file("[Content_Types].xml").async("string");
  assert.match(ct, /PartName="\/source"/);
  const rels = await zip.file("_rels/.rels").async("string");
  assert.match(rels, /relationships\/source/);
});

test("sample.fxd (rich) validates and synthesizes vector SVG", async () => {
  const fxd = await openFxd(readFileSync(join(root, "reader/sample.fxd")));
  const { xml, bytes, coverage } = await fxdToDoclang(fxd, { format: "dclx" });
  assert.equal(validateDoclangXml(xml).ok, true, validateDoclangXml(xml).output);
  assert.equal(coverage.doclangVersion, DOCLANG_VERSION);
  assert.ok(coverage.mapped.heading >= 1);
  assert.ok(coverage.mapped.table >= 1);
  const zip = await JSZip.loadAsync(bytes);
  const svgs = Object.keys(zip.files).filter((p) => p.endsWith(".svg"));
  assert.ok(svgs.length >= 1, "expected chart and/or synthesized vector SVG");
  // Stable hash smoke: document.xml present and non-trivial
  const docXml = await zip.file("document.xml").async("string");
  assert.ok(sha256hex(docXml).length === 64);
});

test("archive-demo example from upstream still validates against vendored XSD", () => {
  const demo = readFileSync(join(here, "../examples/archive-demo-document.xml"), "utf8");
  const v = validateDoclangXml(demo);
  assert.equal(v.ok, true, v.output);
});
