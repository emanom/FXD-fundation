// Minimal XML → tree parser for DocLang (no Node/browser DOM dependency).
// Handles elements, attributes, text, CDATA, comments, and xmlns prefixes.
 // Not a full XML 1.0 implementation — sufficient for DocLang instances.

/**
 * @typedef {{ name: string, local: string, prefix: string, attrs: Record<string,string>, children: Node[], xmlns: Record<string,string> }} El
 * @typedef {{ type: "text", text: string } | El} Node
 */

/**
 * @param {string} xml
 * @returns {El} root element
 */
export function parseXml(xml) {
  const s = String(xml).replace(/^\uFEFF/, "");
  let i = 0;
  const xmlnsStack = [{ "": "" }];

  const peek = () => s[i];
  const startsWith = (t) => s.startsWith(t, i);

  function skipWs() {
    while (i < s.length && /[\s\n\r\t]/.test(s[i])) i++;
  }

  function readName() {
    const start = i;
    while (i < s.length && /[:A-Za-z0-9_.\-]/.test(s[i])) i++;
    return s.slice(start, i);
  }

  function readAttrValue() {
    const q = s[i++];
    if (q !== '"' && q !== "'") throw new Error(`expected quoted attribute at ${i}`);
    let out = "";
    while (i < s.length && s[i] !== q) {
      if (s[i] === "&") out += readEntity();
      else out += s[i++];
    }
    if (s[i] !== q) throw new Error("unterminated attribute");
    i++;
    return out;
  }

  function readEntity() {
    const start = i;
    i++; // &
    const end = s.indexOf(";", i);
    if (end < 0) return "&";
    const name = s.slice(i, end);
    i = end + 1;
    if (name === "amp") return "&";
    if (name === "lt") return "<";
    if (name === "gt") return ">";
    if (name === "quot") return '"';
    if (name === "apos") return "'";
    if (name.startsWith("#x")) return String.fromCodePoint(parseInt(name.slice(2), 16) || 0);
    if (name.startsWith("#")) return String.fromCodePoint(parseInt(name.slice(1), 10) || 0);
    return s.slice(start, i);
  }

  function readText() {
    let out = "";
    while (i < s.length && s[i] !== "<") {
      if (s[i] === "&") out += readEntity();
      else out += s[i++];
    }
    return out;
  }

  function parseAttrs(xmlns) {
    const attrs = {};
    const nextXmlns = { ...xmlns };
    for (;;) {
      skipWs();
      if (i >= s.length || s[i] === "/" || s[i] === ">") break;
      const name = readName();
      skipWs();
      if (s[i] !== "=") throw new Error(`expected = after attribute ${name}`);
      i++;
      skipWs();
      const value = readAttrValue();
      attrs[name] = value;
      if (name === "xmlns") nextXmlns[""] = value;
      else if (name.startsWith("xmlns:")) nextXmlns[name.slice(6)] = value;
    }
    return { attrs, xmlns: nextXmlns };
  }

  function parseElement() {
    if (s[i] !== "<") throw new Error(`expected < at ${i}`);
    i++;
    const rawName = readName();
    const colon = rawName.indexOf(":");
    const prefix = colon >= 0 ? rawName.slice(0, colon) : "";
    const local = colon >= 0 ? rawName.slice(colon + 1) : rawName;
    const parentXmlns = xmlnsStack[xmlnsStack.length - 1];
    const { attrs, xmlns } = parseAttrs(parentXmlns);
    xmlnsStack.push(xmlns);
    skipWs();
    /** @type {El} */
    const el = { name: rawName, local, prefix, attrs, children: [], xmlns };
    if (s[i] === "/") {
      i++;
      if (s[i] !== ">") throw new Error("expected />");
      i++;
      xmlnsStack.pop();
      return el;
    }
    if (s[i] !== ">") throw new Error(`expected > after <${rawName}`);
    i++;
    // content
    for (;;) {
      if (i >= s.length) throw new Error(`unclosed <${rawName}>`);
      if (startsWith("</")) {
        i += 2;
        const close = readName();
        skipWs();
        if (s[i] !== ">") throw new Error(`expected > after </${close}`);
        i++;
        if (close !== rawName) throw new Error(`mismatched close </${close}> for <${rawName}>`);
        xmlnsStack.pop();
        return el;
      }
      if (startsWith("<!--")) {
        const end = s.indexOf("-->", i + 4);
        if (end < 0) throw new Error("unterminated comment");
        i = end + 3;
        continue;
      }
      if (startsWith("<![CDATA[")) {
        const end = s.indexOf("]]>", i + 9);
        if (end < 0) throw new Error("unterminated CDATA");
        el.children.push({ type: "text", text: s.slice(i + 9, end) });
        i = end + 3;
        continue;
      }
      if (startsWith("<?")) {
        const end = s.indexOf("?>", i + 2);
        if (end < 0) throw new Error("unterminated PI");
        i = end + 2;
        continue;
      }
      if (s[i] === "<") {
        el.children.push(parseElement());
        continue;
      }
      const text = readText();
      if (text) el.children.push({ type: "text", text });
    }
  }

  // skip prolog
  skipWs();
  while (startsWith("<?") || startsWith("<!--")) {
    if (startsWith("<?")) {
      const end = s.indexOf("?>", i + 2);
      if (end < 0) throw new Error("unterminated PI");
      i = end + 2;
    } else {
      const end = s.indexOf("-->", i + 4);
      if (end < 0) throw new Error("unterminated comment");
      i = end + 3;
    }
    skipWs();
  }
  if (s[i] !== "<") throw new Error("no root element");
  return parseElement();
}

export function isEl(n) {
  return n && typeof n === "object" && !("type" in n && n.type === "text") && n.local;
}

export function elChildren(el) {
  return (el.children || []).filter(isEl);
}

export function textContent(el) {
  if (!el) return "";
  if (el.type === "text") return el.text || "";
  let out = "";
  for (const c of el.children || []) {
    if (c.type === "text") out += c.text;
    else out += textContent(c);
  }
  return out;
}

/** Serialize an element subtree back to XML (for preserving unknown custom). */
export function serializeEl(el) {
  if (!el) return "";
  if (el.type === "text") return escapeXml(el.text || "");
  const attrs = Object.entries(el.attrs || {})
    .map(([k, v]) => ` ${k}="${escapeXml(v)}"`)
    .join("");
  const kids = (el.children || []).map(serializeEl).join("");
  if (!kids) return `<${el.name}${attrs}/>`;
  return `<${el.name}${attrs}>${kids}</${el.name}>`;
}

function escapeXml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Resolve Clark-like {ns}local if needed; DocLang uses default ns. */
export function nsUri(el) {
  if (!el) return "";
  return el.xmlns?.[el.prefix || ""] || "";
}
