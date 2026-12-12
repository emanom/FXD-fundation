# FXD Reader — desktop app

> **Status: parked.** Development focus is the web reader; this wrapper is kept working as-is
> (see "Status and known gaps" below) but is not being extended.

A thin Electron shell around the web reader. It starts the local server
(`api/server.mjs`) on a random loopback port and shows the reader in a window.

- **Markdown, HTML, Word and PDF** convert inside the window — no Pandoc, no Poppler,
  no network.
- **LaTeX, RST, Org, ODT, EPUB** use the bundled server's Pandoc path, which needs
  [Pandoc](https://pandoc.org/installing.html) installed separately (not bundled: licence/size).
  The app adds the usual Homebrew/system locations to `PATH` so it is found even when launched
  from the Dock. Pandoc's FXD writer also needs a `node`; if the machine has none, the app
  writes a small `node` launcher (in its user-data `bin/` folder) that runs the app's own binary
  with `ELECTRON_RUN_AS_NODE=1`. The four formats above work without Pandoc.

## Opening files

`.fxd` is registered as a file association. Files are opened in the existing window (the app is
single-instance) from: double-click / "Open with" / drop on the Dock icon (macOS `open-file`),
a path on the command line (`FXD Reader file.fxd`, also when the app is already running), and
drag-and-drop anywhere on the window. Any supported format works, not only `.fxd`. Files over
100 MB must be opened with **Open** inside the app.

## Run from a checkout

```bash
cd app && npm install      # installs electron + electron-builder (dev only)
npm start                  # or, from the repo root: npm run app
```

## Package

```bash
cd app
npm run dist               # stages the payload, then builds dmg / nsis / AppImage for the host OS
npm run dist:dir           # unpacked app directory (fast smoke test)
```

`stage.mjs` copies `api/ conversion/ writer/ schema/ pandoc/ reader/ layout/ engine/`
into `app/build/fxd` and installs production dependencies there. Run
`npm run build:reader-libs` at the repo root first if you changed `conversion/browser/`
(the generated `reader/fxd-convert.js` is committed).

Packaging notes (all in `app/package.json`):

- electron-builder drops nested `node_modules`, so the runtime dependencies (`ajv`,
  `ajv-formats`, `jszip`) are also declared in `app/package.json` and kept in sync with the
  root `package.json`.
- `asarUnpack` covers `build/fxd/**` and `node_modules/**`: Pandoc and the `node` helper are
  external processes and cannot read inside `app.asar`. `conversion/convert.mjs` rewrites
  `app.asar` paths to `app.asar.unpacked` for the Lua filters.
- If Electron's postinstall is blocked (npm `allowScripts`), `node_modules/electron/dist` is
  left as a stub; approve the script or re-run `node node_modules/electron/install.js`.

## Status and known gaps

Verified: dev launch, and a macOS arm64 `npm run dist:dir` build run from outside the
checkout: Markdown, HTML, DOCX, PDF in-window; `.tex` through the bundled server + Pandoc;
opening a file via argument, `open -a` (cold and warm) and second-instance; Pandoc running with
the Electron binary as `node`.

Not done:

- `npm run dist` installers, and Windows / Linux builds, are untested (including the Windows
  `node.cmd` shim and file-association launches on Windows/Linux).
- Code signing and notarisation are not configured (add `mac.identity` /
  `win.certificateFile` under `build`); the default Electron icon is used.
- Pandoc itself must be installed for the Pandoc formats.
