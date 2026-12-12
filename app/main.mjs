// FXD desktop app — Electron main process.
//
// Starts the local reader + conversion server (api/server.mjs) on a free
// loopback port and shows the reader in a window. Markdown / HTML / Word / PDF
// convert in the renderer with no server at all; the server is only used for
// the optional Pandoc formats (LaTeX, RST, Org, ODT, EPUB).
//
// Run from the repo:  npm run app      Packaged:  see app/README.md

import { app, BrowserWindow, Menu, dialog, shell } from "electron";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

// Packaged builds stage the server + reader under app/build/fxd (see stage.mjs);
// in a checkout we use the repo root directly.
const staged = join(here, "build", "fxd");
const root = existsSync(join(staged, "api", "server.mjs")) ? staged : join(here, "..");

// GUI apps on macOS/Linux get a minimal PATH, so Pandoc/Poppler installed via
// Homebrew etc. would not be found. Extend it with the usual locations.
const extraPath = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/usr/bin"];
process.env.PATH = [...new Set([...(process.env.PATH || "").split(":"), ...extraPath])]
  .filter(Boolean)
  .join(":");

let mainWindow = null;
let baseUrl = null;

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

  mainWindow.loadURL(baseUrl);
  mainWindow.on("closed", () => {
    mainWindow = null;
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
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      baseUrl = await startLocalServer();
    } catch (e) {
      dialog.showErrorBox("FXD Reader", `Could not start the local server:\n${e.message}`);
      app.quit();
      return;
    }
    buildMenu();
    createWindow();
    app.on("activate", () => {
      if (!BrowserWindow.getAllWindows().length) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
