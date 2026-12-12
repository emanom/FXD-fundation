// Node-only: import DocLang and pack a validating .fxd (uses fxd-writer).
import { fromModel } from "../../writer/fxd-writer.mjs";
import { doclangToFxd } from "./doclang-to-fxd.mjs";

/**
 * Import DocLang and pack to .fxd bytes.
 */
export async function doclangToFxdBytes(input, opts = {}) {
  const model = await doclangToFxd(input, opts);
  const ed = fromModel(model.document);
  for (const [path, bytes] of Object.entries(model.assets || {})) {
    ed._assets.set(path, Buffer.from(bytes));
  }
  ed.doc.datasets = model.datasets;
  if (model.index) ed.doc.index = model.index;
  if (Object.keys(model.datasets).length) {
    ed.doc.profile = "FXD-Tables";
  }
  const buffer = await ed.pack({
    allowInvalid: !!opts.allowInvalid,
    resolveFormulas: true,
    modified: opts.modified,
    created: opts.created,
  });
  return { buffer, model };
}
