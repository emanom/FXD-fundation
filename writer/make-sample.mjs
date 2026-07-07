import { writeFileSync } from "node:fs";
import { FxdDocument, openFxd, text, ref, fnMarker } from "./fxd-writer.mjs";

const d = new FxdDocument({
  title: "Quarterly Revenue Report",
  authors: ["Manny"],
  summary: "Q1-Q2 revenue by region with a computed total.",
  styles: {
    tokens: { accent: "#378ADD", ink: "#04342C" },
    typeScale: { h1: { size: 24, weight: 700, color: "$ink" }, body: { size: 11, lineHeight: 1.5 } },
  },
});
d.heading(1, "Quarterly Revenue Report", { id: "h_intro", style: "h1", index: ["revenue", "report"] });
const fn = d.footnote("Figures are unaudited.", { id: "fn_1" });
d.dataset("revenue",
  [
    { id: "region", name: "Region", type: "text" },
    { id: "q1", name: "Q1", type: "currency", format: "AUD", aggregate: "sum" },
    { id: "q2", name: "Q2", type: "currency", format: "AUD", aggregate: "sum" },
    { id: "total", name: "Total", type: "formula" },
  ],
  [
    { region: { value: "APAC" }, q1: { value: 1200 }, q2: { value: 1500 }, total: { formula: "=q1+q2" } },
    { region: { value: "EMEA" }, q1: { value: 800 },  q2: { value: 950 },  total: { formula: "=q1+q2" } },
    { region: { value: "Americas" }, q1: { value: 2100 }, q2: { value: 2400 }, total: { formula: "=q1+q2" } },
  ]
);
const tbl = d.table("revenue", { id: "tbl_rev", sortable: true, reorderableColumns: true, defaultSort: { column: "total", dir: "desc" } });
const tableNode = d.doc.nodes.pop();
d.paragraph([ text("Revenue grew across all regions this half. See "), ref("fig_tbl", "Table 1"), text(" for the breakdown."), fnMarker(fn) ], { id: "p_lead", style: "body" });
d.figure("Table 1", tableNode, "Revenue by region (AUD, thousands).", { id: "fig_tbl" });

const buf = await d.pack({ pretty: true });
writeFileSync("sample.fxd", buf);

const opened = await openFxd(buf);
console.log("Wrote sample.fxd (" + buf.length + " bytes)");
console.log("Profile:", opened.manifest.profile, "| parts:", Object.keys(opened.manifest.parts).length);
console.log("Outline:", opened.index.outline.map(o => o.title).join(", "));
console.log("Index terms:", opened.index.entries.map(e => e.term).join(", "));
console.log("Resolved totals:", JSON.stringify(opened.datasets.revenue.resolved));
console.log("Integrity:", opened.integrity.every(p => p.ok) ? "ALL OK" : "FAILED");
