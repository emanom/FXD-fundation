// Browser entry: DocLang Phase A export (FXD → .dclg / .dclx).
// Bundled to reader/fxd-doclang.js as globalThis.FxdDoclang.

import { fxdToDoclang, DOCLANG_VERSION, FXD_NS, COVERAGE_LIMITS } from "../doclang/fxd-to-doclang.mjs";

async function exportDoclang(fxd, opts = {}) {
  return fxdToDoclang(fxd, opts);
}

globalThis.FxdDoclang = {
  export: exportDoclang,
  version: DOCLANG_VERSION,
  fxdNs: FXD_NS,
  coverageLimits: COVERAGE_LIMITS,
};
