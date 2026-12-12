// Browser entry: DocLang Phase B import (DocLang → FXD model).
// Bundled into reader/fxd-doclang.js alongside the exporter.

import { doclangToFxd, SUPPORTED_READ_VERSIONS, IMPORT_LIMITS } from "../doclang/doclang-to-fxd.mjs";
import { fxdToDoclang, DOCLANG_VERSION, FXD_NS, COVERAGE_LIMITS } from "../doclang/fxd-to-doclang.mjs";

async function exportDoclang(fxd, opts = {}) {
  return fxdToDoclang(fxd, opts);
}

async function importDoclang(input, opts = {}) {
  return doclangToFxd(input, opts);
}

globalThis.FxdDoclang = {
  export: exportDoclang,
  import: importDoclang,
  version: DOCLANG_VERSION,
  fxdNs: FXD_NS,
  supportedReadVersions: SUPPORTED_READ_VERSIONS,
  coverageLimits: COVERAGE_LIMITS,
  importLimits: IMPORT_LIMITS,
};
