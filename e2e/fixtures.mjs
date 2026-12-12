import { test as base, expect } from "@playwright/test";

// Every test also proves the page's Content-Security-Policy was never violated and that the
// reader only ever talks to its own origin (the privacy page promises this).
export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const violations = [], foreign = [];
    await page.addInitScript(() => {
      window.__csp = [];
      document.addEventListener("securitypolicyviolation", e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    page.on("request", r => {
      const u = r.url();
      if (u.startsWith(baseURL) || /^(data|blob|about):/.test(u)) return;
      // User-initiated Open-from-address may fetch remote http(s) documents (connect-src allows it).
      // Still refuse unexpected foreign loads (scripts, images, styles, frames, …).
      const kind = r.resourceType();
      if (/^https?:/i.test(u) && (kind === "fetch" || kind === "xhr")) return;
      foreign.push(u);
    });
    page.on("console", m => { if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text()); });
    await use(page);
    const seen = await page.evaluate(() => window.__csp || []).catch(() => []);
    expect([...violations, ...seen], "CSP violations").toEqual([]);
    expect(foreign, "requests to other origins").toEqual([]);
  },
});
export { expect };
