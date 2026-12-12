// Node-only helper: pack a browser-converter model into a validated .fxd buffer using
// the reference writer. Used by tests and tooling; the browser reader packs the same
// model with its own client-side packer (reader/index.html, packFxd).

import { fromModel } from "../../writer/fxd-writer.mjs";

/**
 * @param {{ document: object, datasets?: object, assets?: Record<string, Uint8Array> }} model
 * @param {object} [packOpts] passed to FxdDocument.pack
 * @returns {Promise<Buffer>}
 */
export async function modelToFxd(model, packOpts = {}) {
  const ed = fromModel({ ...model.document, datasets: model.datasets || {} });
  for (const [path, bytes] of Object.entries(model.assets || {})) {
    ed._assets.set(path, Buffer.from(bytes));
  }
  return ed.pack({ pretty: true, ...packOpts });
}
