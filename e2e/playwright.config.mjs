import { defineConfig, devices } from "@playwright/test";

// The five most-used browsers worldwide (StatCounter, Nov 2026) are Chrome, Safari, Edge,
// Firefox and Samsung Internet. They run on three engines, so these projects cover them:
//   Chrome + Edge + Samsung Internet -> Blink   (chromium, msedge, mobile-chrome)
//   Safari                           -> WebKit  (webkit: an engine proxy, not Safari itself)
//   Firefox                          -> Gecko   (firefox)
// `chrome` runs the locally installed Google Chrome instead of the bundled Chromium; set PW_CHANNEL=chrome
// to point the chromium / mobile-chrome projects at it too (offline machines).
const PORT = process.env.PORT || "4173";
export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.mjs$/,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "../playwright-report" }]] : "list",
  outputDir: "../test-results",
  use: { baseURL: `http://127.0.0.1:${PORT}`, acceptDownloads: true, trace: "retain-on-failure" },
  webServer: { command: "node e2e/serve.mjs", cwd: "..", url: `http://127.0.0.1:${PORT}/reader/index.html`, reuseExistingServer: !process.env.CI, env: { PORT } },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL || undefined } },
    { name: "chrome", use: { ...devices["Desktop Chrome"], channel: "chrome" } },
    { name: "msedge", use: { ...devices["Desktop Edge"], channel: "msedge" } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "mobile-chrome", use: { ...devices["Pixel 7"], channel: process.env.PW_CHANNEL || undefined } },
  ],
});
