# Browser extension build

The browser extension is built from the userscript [`IMDb.js`](../IMDb.js). Nothing is minified or
obfuscated.

## How the package is made

| File in the package | Origin |
|---|---|
| `content.js` | `IMDb.js`, unmodified |
| `gm-shim.js` | [`gm-shim.js`](gm-shim.js): the `GM_*` functions the userscript calls (`GM_getValue`/`GM_setValue` via `localStorage`, `GM_addStyle`, `GM_registerMenuCommand`, `GM_xmlhttpRequest`), loaded before `content.js` |
| `background.js` | [`background.js`](background.js): runs the cross-origin requests of `GM_xmlhttpRequest` and opens the configuration when the toolbar button is clicked |
| `manifest.json` | generated: `@version`, `@match` (content script) and `@connect` (host permissions and the domain allow-list in `background.js`) are read from the userscript header |
| `icons/`, `_locales/` | copied from this folder |

Differences to the userscript manager:

- The "Configuration" menu entry becomes the toolbar button (click it on an IMDb title page).
- Requests to the rating sites are sent without cookies; the `User-Agent` header of the userscript
  is not applied (the browser sets its own).
- `GM_xmlhttpRequest` supports `method`, `url`, `headers`, `data`, `timeout` and the
  `onload`/`onerror`/`ontimeout`/`onabort`/`onloadend` callbacks. Add more to `gm-shim.js` /
  `background.js` if `IMDb.js` ever needs them (e.g. `responseType`).
- A new `@connect` domain in `IMDb.js` is picked up by the next build automatically.

The Firefox package has the same files plus Firefox-specific manifest keys
(`background.scripts` instead of a service worker, `browser_specific_settings`).

## Build

Requires Node.js (any current version, no npm packages). From the repository root:

```
node imdb-extension/build.js
```

Output: `dist-imdb/` (Chrome/Edge) and `dist-imdb-firefox/` (Firefox). The GitHub Actions workflow
`.github/workflows/imdb-extension.yml` runs exactly this command. Load `dist-imdb/` via
`chrome://extensions` -> Developer mode -> "Load unpacked" to test.

## Publishing (Chrome Web Store)

The workflow uploads and submits every new `@version` automatically, once the following exists:

1. The store item has been created by hand once (upload `dist-imdb` zipped in the dashboard, fill
   in the listing, privacy policy URL: `docs/imdb-extension/privacy.html` on GitHub Pages).
2. Repository variable `CWS_IMDB_EXTENSION_ID` = the item id from the dashboard. The secrets
   `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN` and the variable `CWS_PUBLISHER_ID` are
   shared with the Skyscanner extension.

`cws-status.yml` and `cws-publish.yml` (manual runs) have an `extension` input to pick `imdb`.
