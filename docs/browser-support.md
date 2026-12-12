# Browser support and CI

Last reviewed 2026-12-12.

## Which browsers

"Top 5" is by worldwide share in StatCounter's all-platform ranking for November 2026
(<https://gs.statcounter.com/browser-market-share>, read 2026-12-12):

| Rank | Browser | Share | Engine | How CI covers it |
| ---- | ------- | ----- | ------ | ---------------- |
| 1 | Chrome | 69.6% | Blink | `chromium` project (Playwright's Chromium build) |
| 2 | Safari | 16.2% | WebKit | `webkit` project (Playwright's WebKit build) |
| 3 | Edge | 5.0% | Blink | `msedge` project (real Microsoft Edge) |
| 4 | Firefox | 2.5% | Gecko | `firefox` project (Playwright's Firefox build) |
| 5 | Samsung Internet | 2.0% | Blink | `mobile-chrome` project (Pixel 7 emulation on Chromium) |

Opera (1.8%) is sixth and not covered separately; it is also Blink.

What this does and does not prove:

- Playwright's WebKit is a build of the WebKit engine, **not Safari**. It catches engine bugs
  (canvas, downloads, file input, `crypto.subtle`), not Safari-only behaviour such as its
  download prompts, private-mode storage limits or iOS quirks. Before a public launch, smoke
  Safari on a Mac and an iPhone by hand.
- Samsung Internet is Chromium-based but is not tested as itself. The mobile project only checks
  the reader in a phone-sized, touch-emulated Chromium.
- Chrome and Edge share an engine, so most failures show up in both or neither.
- The rankings move; re-check before each release and change the matrix in
  `e2e/playwright.config.mjs` and `.github/workflows/ci.yml` if the top five change.

## What is tested

`e2e/` holds Playwright specs. They run the real reader in each browser:

- `smoke.spec.mjs`: open the sample, edit, save `.fxd`, reopen it, export HTML, import Markdown;
  fails on any script error.
- `pdf-edit.spec.mjs`: generates a PDF, replaces a paragraph, and proves the old text is gone
  from the saved `.fxd` (every zip entry, plus the page image pixels), from exported HTML, and from
  the exported PDF (text layer and rendered pixels). It includes a control that the original
  image does contain the ink, so the pixel check can fail.

The jsdom suite (`npm test`) cannot do this: jsdom has no canvas.

## Running it

```bash
npm ci
npx playwright install chromium firefox webkit   # msedge: npx playwright install msedge
npm run test:e2e -- --project=firefox            # or chromium, webkit, msedge, mobile-chrome
```

Locally you can use the browsers already installed on the machine: `--project=chrome` runs Google
Chrome, `--project=msedge` runs Edge, and `PW_CHANNEL=chrome` points the `chromium` and
`mobile-chrome` projects at Chrome too.

CI (`.github/workflows/ci.yml`, job `browsers`) runs one matrix leg per project on Ubuntu, uploads
the Playwright report and traces on failure, and retries a failing test once.

## Known gaps

- One WebKit run of the "Export PDF" spec failed on first use after installing the browser and
  passed on every one of the 7 later runs; if it recurs in CI, capture the extracted text lines in the assertion.
- Real-device coverage (Safari on macOS/iOS, Samsung Internet on Android) is manual.
- Accessibility baseline (axe WCAG 2.1 AA + keyboard pass) is in `e2e/a11y.spec.mjs`. No manual screen-reader pass yet. No performance checks yet.
