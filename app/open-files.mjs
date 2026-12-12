// Helpers for opening files handed to the desktop app (file association, "Open with",
// command line) and for making `node` available to the Pandoc path.

import { existsSync, statSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { spawnSync } from "node:child_process";

/** Largest file we hand to the renderer in one go (it is passed as base64). */
export const MAX_OPEN_BYTES = 100 * 1024 * 1024;

/**
 * Files named on a command line. `argv` is process.argv (or the second-instance argv):
 * `[exe, ...args]` when packaged, `[electron, appDir, ...args]` in a checkout. Flags are ignored.
 */
export function filesFromArgv(argv, { packaged, cwd = process.cwd() } = {}) {
  return argv
    .slice(packaged ? 1 : 2)
    .filter((a) => a && !a.startsWith("-"))
    .map((a) => resolve(cwd, a))
    .filter((p) => {
      try { return existsSync(p) && statSync(p).isFile(); } catch { return false; }
    });
}

/** JS run in the reader page: rebuild the file from base64 and hand it to the reader's openFile(). */
export function openInPageScript(name, base64) {
  return `(async () => {
    await window.FXD_READY;
    const bin = atob(${JSON.stringify(base64)});
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    await window.openFile(new File([bytes], ${JSON.stringify(basename(name))}));
  })()`;
}

export function hasNodeOnPath(env = process.env) {
  const r = spawnSync("node", ["--version"], { env, stdio: "ignore" });
  return r.status === 0;
}

/**
 * Pandoc's FXD writer shells out to `node`. When no system node exists, write a tiny `node`
 * launcher that runs this app's own binary in Node mode (ELECTRON_RUN_AS_NODE) and return its
 * directory so the caller can put it on PATH.
 */
export function writeNodeShim(dir, execPath, platform = process.platform) {
  mkdirSync(dir, { recursive: true });
  if (platform === "win32") {
    writeFileSync(join(dir, "node.cmd"), `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${execPath}" %*\r\n`);
  } else {
    const file = join(dir, "node");
    const q = execPath.replace(/'/g, `'\\''`);
    writeFileSync(file, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '${q}' "$@"\n`);
    chmodSync(file, 0o755);
  }
  return dir;
}
