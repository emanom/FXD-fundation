// Derive back-of-book index terms from heading titles when node.index is absent.

/** Strip leading section numbering: "1.", "2.1.", "3.2.1 " */
export function stripSectionNumber(title) {
  return String(title || "").replace(/^\d+(?:\.\d+)*\.?\s+/, "").trim();
}

/** Auto index terms from a heading title. */
export function deriveHeadingIndexTerms(title) {
  const cleaned = stripSectionNumber(title);
  if (!cleaned) return [];

  const terms = [];
  const add = (t) => {
    const s = String(t || "").trim();
    if (!s) return;
    const key = s.toLowerCase();
    if (!terms.some((x) => x.toLowerCase() === key)) terms.push(s);
  };

  add(cleaned);

  // Subtitle after em dash, en dash, or colon (e.g. "Option A — FXD as...")
  const m = cleaned.match(/^[^—–:]+[—–:]\s*(.+)$/);
  if (m) add(m[1]);

  return terms;
}

/** Explicit node.index, or auto-derived terms for headings. */
export function indexTermsForNode(node, title) {
  if (Array.isArray(node.index) && node.index.length) return node.index;
  if (node.type === "heading") return deriveHeadingIndexTerms(title);
  return [];
}
