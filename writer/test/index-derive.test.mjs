import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveHeadingIndexTerms, stripSectionNumber, indexTermsForNode } from "../index-derive.mjs";
import { FxdDocument } from "../fxd-writer.mjs";

test("stripSectionNumber removes dotted prefixes", () => {
  assert.equal(stripSectionNumber("1. Executive Summary"), "Executive Summary");
  assert.equal(stripSectionNumber("2.1 Genuine Strengths"), "Genuine Strengths");
});

test("deriveHeadingIndexTerms splits em-dash subtitles", () => {
  const terms = deriveHeadingIndexTerms("Option A — FXD as a Pandoc Custom Writer");
  assert.deepEqual(terms, [
    "Option A — FXD as a Pandoc Custom Writer",
    "FXD as a Pandoc Custom Writer",
  ]);
});

test("buildIndex auto-tags headings without explicit index", () => {
  const d = new FxdDocument({ title: "Test" });
  d.heading(2, "1. Executive Summary", { id: "h1" });
  d.heading(2, "Revenue by region", { id: "h2" });
  const idx = d.buildIndex();
  assert.equal(idx.entries.length, 2);
  assert.deepEqual(d.doc.nodes[0].index, ["Executive Summary"]);
  assert.deepEqual(d.doc.nodes[1].index, ["Revenue by region"]);
  assert.equal(idx.entries.find(e => e.term === "Executive Summary").nodes[0], "h1");
});

test("explicit index tags are preserved", () => {
  const node = { type: "heading", index: ["revenue", "report"] };
  assert.deepEqual(indexTermsForNode(node, "Ignored"), ["revenue", "report"]);
});
