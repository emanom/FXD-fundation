// make-fixture.mjs — builds test/fixtures/test-fixture.fxd with stable node ids that
// the reader and editor test suites assert against. Kept separate from the shipped
// demo sample.fxd (which is intentionally richer and changes freely).
import { writeFileSync, mkdirSync } from "fs";
import { FxdDocument, openFxd, text, ref, fnMarker } from "./fxd-writer.mjs";

const d = new FxdDocument({ profile: "FXD-Tables", title: "Quarterly Revenue Report", authors: ["Manny"], summary: "Q1-Q2 revenue by region with a computed total." });
d.heading(1, "Quarterly Revenue Report", { id: "h_intro", index: ["revenue", "report"] });
const fn = d.footnote("Figures are unaudited.", { id: "fn_1" });
d.paragraph([text("Revenue grew across all regions this half. See "), ref("fig_tbl", "Table 1"), text(" for the breakdown."), fnMarker(fn)], { id: "p_lead" });
d.list(["APAC led growth", "EMEA steady", "Americas strongest"], { id: "ul_points", ordered: false });
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const src = d.asset(png, "png");
d.image(src, "Revenue trend sparkline", { id: "img_spark" });
d.dataset("revenue",
  [{ id: "region", name: "Region", type: "text" }, { id: "q1", name: "Q1", type: "currency", format: "AUD", aggregate: "sum" }, { id: "q2", name: "Q2", type: "currency", format: "AUD", aggregate: "sum" }, { id: "total", name: "Total", type: "formula" }],
  [{ region: { value: "APAC" }, q1: { value: 1200 }, q2: { value: 1500 }, total: { formula: "=q1+q2" } },
   { region: { value: "EMEA" }, q1: { value: 800 }, q2: { value: 950 }, total: { formula: "=q1+q2" } },
   { region: { value: "Americas" }, q1: { value: 2100 }, q2: { value: 2400 }, total: { formula: "=q1+q2" } }]
);
d.table("revenue", { id: "tbl_rev", sortable: true, reorderableColumns: true, defaultSort: { column: "total", dir: "desc" } });
const tableNode = d.doc.nodes.pop();
d.figure("Table 1", tableNode, "Revenue by region (AUD, thousands).", { id: "fig_tbl" });

const buf = await d.pack({ pretty: true });
mkdirSync("../reader/test/fixtures", { recursive: true });
writeFileSync("../reader/test/fixtures/test-fixture.fxd", buf);
writeFileSync("test-fixture.fxd", buf);
const o = await openFxd(buf);
console.log("test-fixture.fxd:", buf.length, "bytes | integrity:", o.integrity.every(p => p.ok) ? "OK" : "FAIL");
