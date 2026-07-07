// layout-cache.mjs — serialize/deserialize the deterministic layout layer for .fxd containers.
import { LAYOUT_ENGINE_VERSION } from "./fxd-layout.mjs";

export const LAYOUT_CACHE_PATH = "layout/pages.bin";

/**
 * @param {import("./fxd-layout.mjs").LayoutResult} layout
 * @param {string} [generated] ISO timestamp; pass one for reproducible output.
 */
export function encodeLayoutCache(layout, generated) {
  const payload = {
    engine: LAYOUT_ENGINE_VERSION,
    generated: generated || new Date().toISOString(),
    layout,
  };
  return Buffer.from(JSON.stringify(payload), "utf8");
}

/** @returns {{ engine: string, generated: string, layout: import("./fxd-layout.mjs").LayoutResult } | null} */
export function decodeLayoutCache(bytes) {
  try {
    const text = Buffer.isBuffer(bytes) ? bytes.toString("utf8") : new TextDecoder().decode(bytes);
    const payload = JSON.parse(text);
    if (!payload || payload.engine !== LAYOUT_ENGINE_VERSION || !payload.layout) return null;
    return payload;
  } catch {
    return null;
  }
}
