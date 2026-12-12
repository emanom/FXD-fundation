# FXD Reader — desktop app

A thin Electron shell around the web reader. It starts the local server
(`api/server.mjs`) on a random loopback port and shows the reader in a window.

- **Markdown, HTML, Word and PDF** convert inside the window — no Pandoc, no Poppler,
  no network.
- **LaTeX, RST, Org, ODT, EPUB** use the bundled server's Pandoc path. Install
  [Pandoc](https://pandoc.org/installing.html) separately; the app adds the usual
  Homebrew/system locations to `PATH` so it is found even when launched from the Dock.
  Pandoc is not bundled (licence/size); the app works fully without it for the four
  formats above.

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
into `app/build/fxd` and installs production dependencies there, so the build is
self-contained. Run `npm run build:reader-libs` at the repo root first if you changed
`conversion/browser/` (the generated `reader/fxd-convert.js` is committed).

Code signing / notarisation are not configured — add `mac.identity` / `win.certificateFile`
to the `build` section of `package.json` for distributable releases.
