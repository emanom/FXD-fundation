import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { withPolicy, inlineScriptHash } from "../../scripts/reader-csp.mjs";

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "index.html"), "utf8");

test("the reader's CSP hash matches its inline script (run `npm run build:csp` if this fails)", () => {
  assert.equal(withPolicy(html), html);
  assert.match(html, new RegExp(`script-src 'self' '${inlineScriptHash(html).replace(/[+/=]/g, "\\$&")}'`));
});

test("the policy never allows inline event handlers, eval or remote loads", () => {
  const policy = /id="reader-csp" content="([^"]+)"/.exec(html)[1];
  assert.ok(!/unsafe-eval|unsafe-inline.*script-src|script-src[^;]*unsafe-inline/.test(policy));
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /object-src 'none'/);
  assert.ok(!/https?:\/\/(?!localhost|127\.0\.0\.1)/.test(policy), "no remote origins");
  assert.ok(!/ on[a-z]+="/i.test(html.replace(/<script>[\s\S]*?<\/script>/, "")), "no inline event handler attributes in the markup");
});
