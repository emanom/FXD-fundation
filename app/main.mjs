// FXD desktop app — Electron main process.
//
// Starts the local reader + conversion server (api/server.mjs) on a free
// loopback port and shows the reader in a window. Markdown / HTML / Word / PDF
// convert in the renderer with no server at all; the server is only used for
// the optional Pandoc formats (LaTeX, RST, Org, ODT, EPUB).
//
// Run from the repo:  npm run app      Packaged:  see app/README.md

import { app, BrowserWindow, Menu, dialog, shell } from "electron";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, dirname, delimiter, basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { filesFromArgv, openInPageScript, hasNodeOnPath, writeNodeShim, MAX_OPEN_BYTES } from "./open-files.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// Packaged builds stage the server + reader under app/build/fxd (see stage.mjs);
// in a checkout we use the repo root directly.
const staged = join(here, "build", "fxd");
const root = existsSync(join(staged, "api", "server.mjs")) ? staged : join(here, "..");

// GUI apps on macOS/Linux get a minimal PATH, so Pandoc/Poppler installed via
// Homebrew etc. would not be found. Extend it with the usual locations.
const extraPath = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/usr/bin"];
if (process.platform !== "win32") {
  process.env.PATH = [...new Set([...(process.env.PATH || "").split(delimiter), ...extraPath])]
    .filter(Boolean)
    .join(delimiter);
}

// The Pandoc formats (LaTeX, RST, Org, ODT, EPUB) shell out to `node`. If the machine has none,
// put a launcher on PATH that runs this app's own binary in Node mode (ELECTRON_RUN_AS_NODE).
function ensureNodeForPandoc() {
  if (hasNodeOnPath()) return;
  const dir = writeNodeShim(join(app.getPath("userData"), "bin"), process.execPath);
  process.env.PATH = [dir, process.env.PATH || ""].join(delimiter);
}

let mainWindow = null;
let baseUrl = null;

// Files to show once the reader page has loaded (association / "Open with" / command line).
let pageReady = false;
const pendingFiles = [];

async function openInWindow(path) {
  try {
    if (statSync(path).size > MAX_OPEN_BYTES) {
      dialog.showErrorBox("FXD Reader", `${basename(path)} is larger than ${MAX_OPEN_BYTES / 1024 / 1024} MB and cannot be opened this way. Use Open inside the app instead.`);
      return;
    }
    const data = readFileSync(path).toString("base64");
    await mainWindow.webContents.executeJavaScript(openInPageScript(path, data));
  } catch (e) {
    dialog.showErrorBox("FXD Reader", `Could not open ${basename(path)}:\n${e.message}`);
  }
}

function openFiles(paths) {
  for (const p of paths) {
    if (mainWindow && pageReady) openInWindow(p);
    else pendingFiles.push(p);
  }
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
}

// macOS: double-click / "Open with" / drop on the Dock icon. Can fire before the app is ready.
app.on("open-file", (event, path) => {
  event.preventDefault();
  openFiles([path]);
});

async function startLocalServer() {
  const { startServer } = await import(pathToFileURL(join(root, "api", "server.mjs")).href);
  const port = await startServer(0, "127.0.0.1");
  return `http://127.0.0.1:${port}`;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 720,
    minHeight: 480,
    title: "FXD Reader",
    backgroundColor: "#1b1f22",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Keep the window on our own origin; open anything else in the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && !url.startsWith(baseUrl)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(baseUrl) && !url.startsWith("blob:")) {
      event.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  pageReady = false;
  mainWindow.webContents.on("did-finish-load", () => {
    pageReady = true;
    // one at a time: each open replaces the current document
    for (const p of pendingFiles.splice(0)) openInWindow(p);
  });

  mainWindow.loadURL(baseUrl);
  mainWindow.on("closed", () => {
    mainWindow = null;
    pageReady = false;
  });
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac ? [{ role: "appMenu" }] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// One window per app: a second launch focuses the existing one.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv, cwd) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    openFiles(filesFromArgv(argv, { packaged: app.isPackaged, cwd }));
  });

  app.whenReady().then(async () => {
    try {
      baseUrl = await startLocalServer();
    } catch (e) {
      dialog.showErrorBox("FXD Reader", `Could not start the local server:\n${e.message}`);
      app.quit();
      return;
    }
    try { ensureNodeForPandoc(); } catch (e) { console.warn("node shim failed:", e.message); }
    buildMenu();
    pendingFiles.push(...filesFromArgv(process.argv, { packaged: app.isPackaged }));
    createWindow();
    app.on("activate", () => {
      if (!BrowserWindow.getAllWindows().length) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
