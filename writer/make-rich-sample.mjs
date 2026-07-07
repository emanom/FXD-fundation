// make-rich-sample.mjs — builds a comprehensive sample.fxd demonstrating every feature.
import { writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { FxdDocument, openFxd, text, link, ref, fnMarker, inlineImage } from "./fxd-writer.mjs";

const here = dirname(fileURLToPath(import.meta.url));

function makeRevenueChartSvg() {
  const data = [
    { q: "Q1", v: 4.1 },
    { q: "Q2", v: 4.5 },
    { q: "Q3", v: 4.8 },
    { q: "Q4", v: 5.2 },
  ];
  const max = 5.6;
  const w = 480, h = 210;
  const pad = { t: 18, r: 20, b: 38, l: 48 };
  const chartW = w - pad.l - pad.r;
  const chartH = h - pad.t - pad.b;
  const slot = chartW / data.length;
  const barW = slot * 0.52;
  const baseY = pad.t + chartH;
  const bars = data.map((d, i) => {
    const bh = Math.round((d.v / max) * chartH);
    const x = pad.l + i * slot + (slot - barW) / 2;
    const y = baseY - bh;
    return `<rect x="${x.toFixed(1)}" y="${y}" width="${barW.toFixed(1)}" height="${bh}" rx="4" fill="#1fb6a8"/>
<text x="${(x + barW / 2).toFixed(1)}" y="${baseY + 20}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="12" fill="#5a6570">${d.q}</text>
<text x="${(x + barW / 2).toFixed(1)}" y="${y - 7}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="600" fill="#04342C">${d.v}</text>`;
  }).join("\n");
  const grid = [0.25, 0.5, 0.75, 1].map(t => {
    const y = pad.t + chartH * (1 - t);
    const val = (max * t).toFixed(1);
    return `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${w - pad.r}" y2="${y.toFixed(1)}" stroke="#e8ebee" stroke-width="1"/>
<text x="${pad.l - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="system-ui,-apple-system,sans-serif" font-size="10" fill="#8a939c">${val}</text>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Quarterly revenue bar chart for FY25">
  <rect width="100%" height="100%" fill="#fafbfc"/>
  ${grid}
  <line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${baseY}" stroke="#c8ced4" stroke-width="1.25"/>
  <line x1="${pad.l}" y1="${baseY}" x2="${w - pad.r}" y2="${baseY}" stroke="#c8ced4" stroke-width="1.25"/>
  ${bars}
</svg>`;
}

function makeLogoSvg() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" role="img" aria-label="Northwind Advisory">
  <rect width="32" height="32" rx="7" fill="#0d7d72"/>
  <path d="M9 23V9l5.5 9.5L20 9v14" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
}

const d = new FxdDocument({
  title: "Northwind Advisory — FY25 Annual Review",
  authors: ["M. Castellano", "Northwind Advisory"],
  language: "en-AU",
  summary: "A worked example FXD document: headings, formatted prose, cross-references, footnotes, lists, multiple live tables with formulas, a chart image, a vector figure, and enough content to paginate.",
  page: {
    width: 612, height: 792, unit: "pt",
    margins: { top: 72, right: 72, bottom: 72, left: 72 },
  },
});

const logoSrc = d.asset(Buffer.from(makeLogoSvg(), "utf8"), "svg");
d.doc.page.header = {
  left: [
    inlineImage(logoSrc, "Northwind Advisory", { height: 20 }),
    text(" Northwind Advisory", { weight: 600 }),
  ],
  right: [text("Confidential")],
};
d.doc.page.footer = {
  center: [text("Page {page} of {pages}")],
};

// helper to build a table node without pushing it (for use inside figures)
function tableNode(builder) { builder(); return d.doc.nodes.pop(); }

// ---- Title & intro -------------------------------------------------------
d.heading(1, "Northwind Advisory", { id: "h_title", index: ["Northwind Advisory"] });
d.heading(2, "FY25 Annual Review", { id: "h_sub" });

const fnUnaudited = d.footnote("All figures are management estimates and remain subject to external audit.", { id: "fn_unaudited" });
const fnFY = d.footnote([text("The financial year runs 1 July to 30 June, consistent with Australian reporting conventions.")], { id: "fn_fy" });

d.paragraph([
  text("This review summarises Northwind Advisory's performance for the "),
  text("2025 financial year", { weight: 700 }),
  fnMarker(fnFY),
  text(". Revenue grew across every region, driven by strong demand for advisory engagements and the continued migration of clients onto recurring service plans. For the regional breakdown see "),
  ref("fig_revenue", "Figure 1"),
  text(", and for the detailed numbers see "),
  ref("tbl_regions", "Table 1"),
  text("."),
  fnMarker(fnUnaudited),
], { id: "p_intro", index: ["revenue"] });

d.paragraph([
  text("Three themes defined the year: "),
  text("disciplined growth", { italic: true }),
  text(", investment in automation, and a deliberate shift toward higher-margin recurring work. Each is discussed in turn below. Further commentary is available on the "),
  link("investor portal", "https://example.com/investors"),
  text("."),
], { id: "p_themes" });

// ---- Section 1: Highlights ----------------------------------------------
d.heading(2, "Highlights", { id: "h_highlights", index: ["highlights"] });
d.paragraph([text("The headline outcomes for the year were as follows:")], { id: "p_high_lead" });
d.list([
  [text("Total revenue of "), text("$18.6M", { weight: 700 }), text(", up 22% year on year.")],
  [text("Recurring revenue reached 54% of the total, up from 41%.")],
  [text("Operating margin expanded to 28%, a four-point improvement.")],
  [text("Headcount grew 12% while revenue per employee rose 9%.")],
], { id: "ul_highlights", ordered: false });

d.paragraph([text("The remainder of this document expands on these results, beginning with the regional picture.")], { id: "p_high_close" });

// ---- Section 2: Revenue by region (figure with chart image) --------------
d.heading(2, "Revenue by region", { id: "h_regions", index: ["revenue", "regions"] });

d.paragraph([
  text("Revenue is reported across four regions. The Americas remained the largest contributor, though Asia-Pacific posted the fastest growth at 31% year on year. "),
  text("Quarterly phasing", { italic: true }),
  text(" was steadier than in prior years, reflecting the larger recurring base."),
], { id: "p_regions" });

const chart = Buffer.from(makeRevenueChartSvg(), "utf8");
const chartSrc = d.asset(chart, "svg");
d.figure("Figure 1",
  { id: "img_revenue", type: "image", src: chartSrc, alt: "Quarterly revenue bar chart for FY25" },
  [text("Quarterly revenue, FY25 (A$ millions). Q4 was the strongest quarter on record.")],
  { id: "fig_revenue" }
);

// Regional table with computed totals + growth
d.dataset("ds_regions",
  [
    { id: "region", name: "Region", type: "text" },
    { id: "fy24", name: "FY24", type: "currency", format: "AUD", aggregate: "sum" },
    { id: "fy25", name: "FY25", type: "currency", format: "AUD", aggregate: "sum" },
    { id: "growth", name: "Growth", type: "formula" },
  ],
  [
    { region: { value: "Americas" }, fy24: { value: 6200000 }, fy25: { value: 7100000 }, growth: { formula: "=fy25-fy24" } },
    { region: { value: "EMEA" }, fy24: { value: 4100000 }, fy25: { value: 4950000 }, growth: { formula: "=fy25-fy24" } },
    { region: { value: "Asia-Pacific" }, fy24: { value: 3050000 }, fy25: { value: 4000000 }, growth: { formula: "=fy25-fy24" } },
    { region: { value: "Other" }, fy24: { value: 1900000 }, fy25: { value: 2550000 }, growth: { formula: "=fy25-fy24" } },
  ]
);
const regionsTbl = tableNode(() => d.table("ds_regions", { id: "tbl_regions_inner", sortable: true, reorderableColumns: true, defaultSort: { column: "fy25", dir: "desc" } }));
d.figure("Table 1", regionsTbl, [text("Revenue by region with year-on-year growth (computed). Sortable; click a header.")], { id: "tbl_regions" });

// ---- Section 3: Service lines (second table) -----------------------------
d.heading(2, "Service lines", { id: "h_services", index: ["service lines"] });
d.paragraph([
  text("Within total revenue, the mix continued to shift toward recurring service plans. The table below decomposes revenue by service line and computes each line's share of the total."),
], { id: "p_services" });

d.dataset("ds_services",
  [
    { id: "line", name: "Service line", type: "text" },
    { id: "rev", name: "Revenue", type: "currency", format: "AUD", aggregate: "sum" },
    { id: "clients", name: "Clients", type: "number", aggregate: "sum" },
    { id: "avg", name: "Avg / client", type: "formula" },
  ],
  [
    { line: { value: "Advisory" }, rev: { value: 7400000 }, clients: { value: 120 }, avg: { formula: "=rev/clients" } },
    { line: { value: "Compliance" }, rev: { value: 5200000 }, clients: { value: 260 }, avg: { formula: "=rev/clients" } },
    { line: { value: "Recurring plans" }, rev: { value: 4600000 }, clients: { value: 410 }, avg: { formula: "=rev/clients" } },
    { line: { value: "Projects" }, rev: { value: 1400000 }, clients: { value: 35 }, avg: { formula: "=rev/clients" } },
  ]
);
d.table("ds_services", { id: "tbl_services", sortable: true, reorderableColumns: true, caption: [text("Revenue and average revenue per client by service line (computed).")] });

// ---- Section 4: Automation program (vector figure) -----------------------
d.heading(2, "Automation program", { id: "h_automation", index: ["automation"] });
d.paragraph([
  text("A significant share of margin improvement came from the automation program, which reduced manual processing across onboarding and reporting. The simplified flow below shows the three stages now largely automated."),
], { id: "p_automation" });

// a small vector diagram: three boxes connected by arrows
const flow = [
  { type: "rect", x: 10, y: 30, width: 90, height: 40, rx: 6, fill: "#d7f0ec", stroke: "#1fb6a8", strokeWidth: 2 },
  { type: "text", x: 24, y: 55, text: "Capture", fill: "#04342C" },
  { type: "line", x1: 100, y1: 50, x2: 150, y2: 50, stroke: "#0d7d72", strokeWidth: 2 },
  { type: "rect", x: 150, y: 30, width: 90, height: 40, rx: 6, fill: "#d7f0ec", stroke: "#1fb6a8", strokeWidth: 2 },
  { type: "text", x: 168, y: 55, text: "Process", fill: "#04342C" },
  { type: "line", x1: 240, y1: 50, x2: 290, y2: 50, stroke: "#0d7d72", strokeWidth: 2 },
  { type: "rect", x: 290, y: 30, width: 90, height: 40, rx: 6, fill: "#d7f0ec", stroke: "#1fb6a8", strokeWidth: 2 },
  { type: "text", x: 305, y: 55, text: "Deliver", fill: "#04342C" },
];
const flowVec = tableNode(() => d.vector(flow, { id: "vec_flow_inner", viewBox: "0 0 400 100", alt: "Three-stage automated flow: Capture, Process, Deliver" }));
d.figure("Figure 2", flowVec, [text("The automated processing pipeline. Each stage runs without manual handoff.")], { id: "fig_flow" });

d.paragraph([
  text("The program is ongoing. Planned FY26 work includes extending automation to engagement scoping and to the preparation of recurring compliance lodgements."),
], { id: "p_automation_close" });

// ---- Section 5: Outlook (ordered list) -----------------------------------
d.heading(2, "Outlook for FY26", { id: "h_outlook", index: ["outlook"] });
d.paragraph([text("Management's priorities for the coming year, in order, are:")], { id: "p_outlook_lead" });
d.list([
  [text("Grow recurring revenue past 60% of the total.")],
  [text("Complete the automation of compliance lodgements.")],
  [text("Open a dedicated Asia-Pacific delivery hub.")],
  [text("Hold operating margin at or above 28% through the expansion.")],
], { id: "ol_outlook", ordered: true });

d.paragraph([
  text("Taken together, these steps are expected to sustain "),
  text("double-digit revenue growth", { weight: 700 }),
  text(" while protecting the margin gains achieved this year. Detailed guidance accompanies the "),
  ref("tbl_services", "service-line analysis"),
  text(" above."),
], { id: "p_outlook_close" });

// ---- pack ----------------------------------------------------------------
const buf = await d.pack({ pretty: true });
writeFileSync("sample-rich.fxd", buf);
writeFileSync(join(here, "../reader/sample.fxd"), buf);
writeFileSync(
  join(here, "../reader/builtin-sample.js"),
  `// Generated by writer/make-rich-sample.mjs — do not edit.\nwindow.BUILTIN_SAMPLE_FXD = ${JSON.stringify(Buffer.from(buf).toString("base64"))};\n`
);
const o = await openFxd(buf);
console.log("sample-rich.fxd:", buf.length, "bytes");
console.log("nodes:", o.document.nodes.length, "| datasets:", Object.keys(o.document.datasets || {}).length);
console.log("node types:", [...new Set(o.document.nodes.map(n => n.type))].join(", "));
console.log("assets:", Object.keys(o.manifest.parts).filter(p => p.startsWith("assets/")).length);
console.log("integrity:", o.integrity.every(p => p.ok) ? "ALL OK" : "FAIL");
