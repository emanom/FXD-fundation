import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { filesFromArgv, openInPageScript, writeNodeShim, hasNodeOnPath } from "../open-files.mjs";

function tmp() { return mkdtempSync(join(tmpdir(), "fxd-app-")); }

test("filesFromArgv: packaged argv is [exe, ...files]; flags, missing paths and directories are ignored", () => {
  const dir = tmp();
  try {
    writeFileSync(join(dir, "a.fxd"), "x");
    mkdirSync(join(dir, "folder"));
    const argv = ["/App/FXD Reader", "--remote-debugging-port=9333", "a.fxd", "missing.fxd", "folder"];
    assert.deepEqual(filesFromArgv(argv, { packaged: true, cwd: dir }), [join(dir, "a.fxd")]);
  } finally { rmSync(dir, { recursive: true }); }
});

test("filesFromArgv: in a checkout argv is [electron, appDir, ...files]", () => {
  const dir = tmp();
  try {
    writeFileSync(join(dir, "b.fxd"), "x");
    assert.deepEqual(filesFromArgv(["/electron", ".", join(dir, "b.fxd")], { packaged: false, cwd: "/" }), [join(dir, "b.fxd")]);
    assert.deepEqual(filesFromArgv(["/electron", "."], { packaged: false }), []);
  } finally { rmSync(dir, { recursive: true }); }
});

test("openInPageScript rebuilds the file bytes and name for the reader's openFile()", async () => {
  const bytes = Buffer.from([0, 1, 2, 250, 255]);
  const script = openInPageScript("/some/dir/My Doc.fxd", bytes.toString("base64"));
  let received;
  class FakeFile { constructor(parts, name) { this.bytes = [...parts[0]]; this.name = name; } }
  const run = new Function("atob", "File", "window", `return ${script}`);
  await run((b) => Buffer.from(b, "base64").toString("binary"), FakeFile, { openFile: async (f) => { received = f; } });
  assert.equal(received.name, "My Doc.fxd");
  assert.deepEqual(received.bytes, [...bytes]);
});

test("writeNodeShim: the launcher runs a command through the given binary", { skip: process.platform === "win32" && "unix shim" }, () => {
  const dir = tmp();
  try {
    const shimDir = writeNodeShim(join(dir, "bin"), process.execPath);
    assert.ok(statSync(join(shimDir, "node")).mode & 0o111, "executable");
    const r = spawnSync(join(shimDir, "node"), ["-p", "6*7"], { encoding: "utf8" });
    assert.equal(r.stdout.trim(), "42");
    // with only the shim directory on PATH, `node` resolves
    assert.equal(hasNodeOnPath({ PATH: shimDir }), true);
    assert.equal(hasNodeOnPath({ PATH: join(dir, "nowhere") }), false);
  } finally { rmSync(dir, { recursive: true }); }
});
