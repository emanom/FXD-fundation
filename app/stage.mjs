#!/usr/bin/env node
// Stage the pieces the desktop app needs into app/build/fxd so electron-builder
// can package them without reaching outside the app/ directory:
//   api/ conversion/ writer/ schema/ pandoc/ reader/  +  a prod-only package.json
// Then installs the production dependencies (jszip, ajv, …) there.

import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const out = join(here, "build", "fxd");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const SKIP = /(^|\/)(test|node_modules|\.DS_Store)(\/|$)|\.test\.mjs$/;
for (const dir of ["api", "conversion", "writer", "schema", "pandoc", "reader", "layout", "engine"]) {
  cpSync(join(repo, dir), join(out, dir), {
    recursive: true,
    filter: (src) => !SKIP.test(src.slice(repo.length)),
  });
}

const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
writeFileSync(
  join(out, "package.json"),
  JSON.stringify({ name: "fxd-staged", version: pkg.version, type: "module", private: true, dependencies: pkg.dependencies }, null, 2)
);

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const r = spawnSync(npm, ["install", "--omit=dev", "--no-audit", "--no-fund"], { cwd: out, stdio: "inherit" });
if (r.status !== 0) process.exit(r.status || 1);
console.log(`Staged desktop payload at ${out}`);
