import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openFxd } from "../../../writer/fxd-writer.mjs";
import { fxdToDoclang } from "../fxd-to-doclang.mjs";
import { doclangToFxd, SUPPORTED_READ_VERSIONS } from "../doclang-to-fxd.mjs";
import { doclangToFxdBytes } from "../doclang-to-fxd-pack.mjs";
import { validateDoclangXml, SCHEMA_PATH } from "../validate.mjs";
import { parseXml } from "../xml-lite.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const corpus = (...p) => join(root, "corpus/files", ...p);

async function exportImport(fxdPath, format = "dclg") {
  const fxd = await openFxd(readFileSync(fxdPath));
  const exported = await fxdToDoclang(fxd, { format });
  const input = format === "dclx" ? exported.bytes : exported.xml;
  const model = await doclangToFxd(input, { filename: format === "dclx" ? "t.dclx" : "t.dclg" });
  return { fxd, exported, model };
}

test("supports read versions 0.10 and 0.11", () => {
  assert.deepEqual(SUPPORTED_READ_VERSIONS, ["0.10", "0.11"]);
  assert.ok(readFileSync(join(root, "conversion/doclang/schemas/0.10/doclang.xsd"), "utf8").includes('version="0.10'));
  assert.ok(readFileSync(SCHEMA_PATH, "utf8").includes('version="0.11'));
});

test("xml-lite parses DocLang namespaces and self-closing OTSL tokens", () => {
  const rootEl = parseXml(`<?xml version="1.0"?>
    <doclang xmlns="https://www.doclang.ai/ns/v0" version="0.11">
      <table><ched/>A<ched/>B<nl/><fcel/>1<fcel/>2<nl/></table>
    </doclang>`);
  assert.equal(rootEl.local, "doclang");
  assert.equal(rootEl.attrs.version, "0.11");
});

test("minimal paragraph round-trips text and meta", async () => {
  const { fxd, model } = await exportImport(corpus("01-minimal-paragraph.fxd"));
  assert.equal(model.document.meta.title, fxd.document.meta.title);
  assert.equal(model.document.nodes[0].type, "paragraph");
  assert.match(model.document.nodes[0].content.map((r) => r.text).join(""), /Hello FXD/);
  assert.equal(model.document.nodes[0].id, "p_0");
});

test("typed table restores fxd:dataset formulas", async () => {
  const { model } = await exportImport(corpus("06-typed-table.fxd"));
  const keys = Object.keys(model.datasets);
  assert.equal(keys.length, 1);
  const ds = model.datasets[keys[0]];
  const formulaCols = ds.columns.filter((c) => c.type === "formula");
  assert.ok(formulaCols.length >= 1);
  const formulas = ds.rows.flatMap((r) => Object.values(r).filter((c) => c.formula));
  assert.ok(formulas.length >= 1);
  assert.match(formulas[0].formula, /^=/);
});

test("footnotes and markers round-trip", async () => {
  const { model } = await exportImport(corpus("08-footnotes.fxd"));
  const fn = model.document.nodes.find((n) => n.type === "footnote");
  const p = model.document.nodes.find((n) => n.type === "paragraph");
  assert.ok(fn);
  assert.ok(p.content.some((r) => r.type === "footnoteMarker" && r.target === fn.id));
});

test("cross-refs restore as ref targets", async () => {
  const { model } = await exportImport(corpus("07-cross-refs.fxd"));
  const refs = model.document.nodes
    .filter((n) => n.type === "paragraph")
    .flatMap((n) => n.content.filter((r) => r.type === "ref"));
  assert.ok(refs.length >= 1);
  assert.ok(refs.every((r) => r.target));
});

test("sample.fxd → dclx → fxd packs with integrity and live formulas", async () => {
  const fxd = await openFxd(readFileSync(join(root, "reader/sample.fxd")));
  const { bytes, xml } = await fxdToDoclang(fxd, { format: "dclx" });
  assert.equal(validateDoclangXml(xml).ok, true);
  const { buffer, model } = await doclangToFxdBytes(bytes, {
    filename: "sample.dclx",
    modified: "2020-01-01T00:00:00.000Z",
    created: "2020-01-01T00:00:00.000Z",
  });
  const again = await openFxd(buffer);
  assert.equal(again.integrityOk, true);
  assert.ok(again.document.nodes.length >= 20);
  assert.ok(again.datasets.ds_regions);
  assert.equal(again.datasets.ds_regions.rows[0].growth.formula, "=fy25-fy24");
  assert.equal(model.coverage.specVersion, "0.11");
});

test("preserves unknown custom for re-export", async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<doclang xmlns="https://www.doclang.ai/ns/v0" version="0.11">
  <text>
    <custom xmlns:acme="https://example.com/ns/1"><acme:note>keep-me</acme:note></custom>
    Hello
  </text>
</doclang>`;
  const model = await doclangToFxd(xml);
  const p = model.document.nodes[0];
  assert.ok(p.doclang?.custom?.some((c) => /keep-me/.test(c)));
  const { xml: out } = await fxdToDoclang(model, { format: "dclg" });
  assert.match(out, /keep-me/);
  assert.equal(validateDoclangXml(out).ok, true, validateDoclangXml(out).output);
});

test("tolerates version 0.10 documents", async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<doclang xmlns="https://www.doclang.ai/ns/v0" version="0.10">
  <heading level="1">Title</heading>
  <text>Body</text>
</doclang>`;
  const model = await doclangToFxd(xml);
  assert.equal(model.coverage.specVersion, "0.10");
  assert.equal(model.document.nodes[0].type, "heading");
  assert.equal(model.document.nodes[1].type, "paragraph");
  // Optional: validate against 0.10 XSD when xmllint is available
  const v = validateDoclangXml(xml, join(root, "conversion/doclang/schemas/0.10/doclang.xsd"));
  assert.equal(v.ok, true, v.output);
});

test("dclx with pages/ maps to facsimile page images", async () => {
  // Build a tiny dclx with one page image via exporter after injecting a page raster
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const fxd = {
    document: {
      version: "1.0",
      profile: "FXD-Core",
      meta: { title: "Scan", authors: [], language: "en", generator: "test" },
      styles: { tokens: {}, typeScale: {} },
      page: { width: 200, height: 300, unit: "pt", margins: { top: 0, right: 0, bottom: 0, left: 0 } },
      datasets: {},
      nodes: [
        {
          id: "page0",
          type: "image",
          src: "assets/p.png",
          alt: "Page 1",
          placement: { mode: "fixed", page: 0, x: 0, y: 0, w: 200, h: 300 },
        },
        {
          id: "p1",
          type: "paragraph",
          content: [{ type: "text", text: "Hello" }],
          placement: { mode: "fixed", page: 0, x: 10, y: 20, w: 80, h: 12 },
        },
      ],
    },
    datasets: {},
    assets: { "assets/p.png": png },
  };
  const { bytes } = await fxdToDoclang(fxd, { format: "dclx" });
  const model = await doclangToFxd(bytes, { filename: "scan.dclx" });
  assert.equal(model.document.meta.import?.kind, "doclang-facsimile");
  const pages = model.document.nodes.filter((n) => n.type === "image" && n.placement?.mode === "fixed" && n.placement.x === 0);
  assert.equal(pages.length, 1);
  const text = model.document.nodes.find((n) => n.type === "paragraph");
  assert.deepEqual(text.placement, { mode: "fixed", page: 0, x: 10, y: 20, w: 80, h: 12 });
  assert.ok(model.assets[pages[0].src]);
});
