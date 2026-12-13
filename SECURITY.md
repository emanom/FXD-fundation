# Security notes for the FXD web reader

Last reviewed 2026-12-13. This covers `reader/index.html` and what it loads. The desktop app is parked and not covered.

## Threat model

The reader runs entirely in the browser. It makes no network requests except to load itself
(and, when served over http(s), `sample.fxd`), plus optional **user-initiated** fetches when
you paste an `http(s)` address into **Address**. If that site lets the browser read the response,
the fetch goes straight there. A Zendesk help-center article is read from that site's public
Help Center API. Any other public page the browser cannot read is fetched via the public relay
`https://proxy.cors.dev/`, which sees the address; localhost and private-network hosts are never
sent to it. Address also fetches raster images (PNG, JPEG, GIF, WebP) referenced by that page and
embeds them in the file; a local HTML file still does not. The main risk is **opening a file you did not create**: a `.fxd` (or a converted PDF, Word or HTML file) is untrusted input that the page parses,
decompresses and renders.

## What is enforced

| Risk | Defence | Where |
| ---- | ------- | ----- |
| Script in a document (links, SVG assets, markup) | Links allow only `http(s)`, `mailto`, `tel`, relative and `#`; whitespace/control characters inside a scheme are ignored when checking. SVG assets render through `<img>` (never inlined), so their scripts do not run. All text is HTML-escaped; colours must look like colours. | `safeHref`, `safeColor`, `resolveImageSrc` |
| Tracking or data leaks through remote content | At render time, images may only come from the file's own `assets/` or an embedded `data:image/...;base64` URL. A remote `img` URL shows a placeholder. Address may fetch rasters while converting a page the user pasted, then stores those bytes as assets. | `resolveImageSrc`, Address `fetchImage` |
| Anything that slips past the above | A Content-Security-Policy `<meta>`: `default-src 'none'`, scripts only from this site plus the hash of the one inline script (`script-src` is not loosened), no `eval`, no inline handlers, no remote images/fonts/frames, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`. `connect-src` allows `'self'`, the optional localhost converter, and `http:`/`https:` only so **Address** can fetch a page the user pasted and the raster images on it (directly, from a public article API, or through the public HTML relay). | `scripts/reader-csp.mjs` (hash kept current by `npm run build:csp`, checked by `npm test`) |
| Decompression bombs and huge files | `.fxd` over 300 MB, over 20,000 entries, a JSON part over 64 MB, an asset over 100 MB, more than 1 GB in total, an entry expanding more than 200x, or over 100,000 nodes is refused before parsing. Other imports are capped at 200 MB. | `LIMITS`, `checkZipLimits`, `checkModel` |
| Malformed models | Shape checked before use; reserved dataset names (`__proto__` etc.) rejected; asset lookups use own-property checks. | `checkModel`, `resolveImageSrc` |
| A crafted link sending your files elsewhere | `?api=` is only honoured for this origin or localhost; `?import=` only for this origin. | `CONVERT_API_BASE`, start-up loader |
| Tampered files | SHA-256 manifest verified on open; a mismatch blocks editing and export unless you override. | `loadFxd` |
| Exported HTML | Carries its own CSP (`default-src 'none'; img-src data:`) and the same link and colour filtering. | `toHTML` |
| pdf.js code execution (CVE-2024-4367) | The vendored pdf.js 3.11 is affected; it is opened with `isEvalSupported: false` and the CSP forbids `eval`, so the exploit path is closed twice. Upgrading to pdf.js 4.2.67+ is tracked below. | `conversion/browser/pdf.mjs` |

Tested in real browsers by `e2e/security.spec.mjs` (a hostile file with script-bearing SVG, a
`java<TAB>script:` link, CSS injection through a colour, remote images and a prototype key; zip
bombs; crafted `?api=`), `e2e/open-url.spec.mjs` (Address fetch, public pages that omit CORS headers, article icons and in-table links, and a clear message when a page still cannot be loaded), and by
`e2e/fixtures.mjs`, which fails CSP violations and unexpected foreign loads (user-initiated
`http(s)` document fetches from Address are allowed).

## Known limits

- **No HTTP security headers on GitHub Pages.** The CSP is a `<meta>`, which cannot set
  `frame-ancestors`, so the site can be framed (clickjacking). Move to a host that sets headers
  (or put a proxy in front) before handling sensitive documents.
- `style-src` keeps `'unsafe-inline'` because the reader sets inline styles from data. Style
  injection cannot run script, and `img-src` stops it loading remote images.
- Auto-saved drafts in IndexedDB are unencrypted and can contain text you replaced in a PDF until
  you save. Anyone with access to the browser profile can read them.
- A `.fxd` is verified against its own manifest, not against a signature, so integrity does not
  prove who wrote it. Signing is planned.
- The PDF converter still uses the vendored pdf.js 3.11.174. `npm audit` flags it (GHSA-wgrm-67xf-hhpq);
  the mitigation above applies. Upgrading is a larger change because pdf.js 4+ is ES-module only.
- `npm audit` also flags `tar`, `glob` and `rimraf` through the optional native `canvas`
  dependency of pdf.js; they are build-time/dev-only and not shipped to the browser.

## Dependencies

- Everything the page loads is vendored in `reader/` (`jszip`, `mammoth`, `pdf.js`, `pdf-lib`)
  with its licence in `reader/vendor/`, and refreshed with `npm run build:reader-libs`.
- Dependabot opens weekly update PRs for npm and GitHub Actions. Update vendored libraries from
  those PRs, then run `npm run build:reader-libs`, `npm run build:csp` and `npm test`.

## Reporting

Open a private security advisory on the GitHub repository, or email the maintainer listed there.
