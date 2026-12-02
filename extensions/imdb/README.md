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
node extensions/imdb/build.js
```

Output: `dist-imdb/` (Chrome/Edge) and `dist-imdb-firefox/` (Firefox). The GitHub Actions workflow
`.github/workflows/imdb-extension.yml` runs exactly this command. Load `dist-imdb/` via
`chrome://extensions` -> Developer mode -> "Load unpacked" to test.

## Icon

The icon is drawn by [`make-icons.py`](make-icons.py) (Python 3 + Pillow); `icon-source.png` and
`icons/icon<size>.png` are its output. To redraw them, from the repository root:

```
pip install pillow
python extensions/imdb/make-icons.py
```

How the star is built (all parameters are constants at the top of the script):

1. **Tips:** five points every 72 degrees at `TIP_RADIUS` from the centre.
2. **Long lines:** each of the five pentagram lines (tip to the tip two further on) is drawn as
   *one* quadratic Bezier arc, bent away from the centre by `BEND` (fraction of the line's
   length; 0 = straight). The flank of a tip, the edge of the white centre and the flank of the
   next tip are three parts of the same arc, so the edge flows from tip to tip without a kink.
   A larger `BEND` also makes the star fatter, because the armpits move outwards.
3. **Armpits:** the inner corners are where two arcs cross. They stay sharp.
4. **Tips rounded:** only the five tips are rounded (an "opening": erode, then dilate, by
   `TIP_ROUNDING`), and the result is clipped with the exact outline again. This leaves the
   armpits exactly where the arcs cross, so the white centre ends precisely in them.
5. **Colours:** one wedge per tip from the centre (the wedge borders run through the armpits),
   then the white centre on top, then everything is cut out with the mask from step 4. The first
   colour in `TIP_COLOURS` is the top tip.
6. **Background:** a dark squircle (`SQUIRCLE_EXPONENT`: 2 = circle, higher = squarer).
7. **Antialiasing:** Pillow draws hard-edged shapes, so everything is drawn on a fixed
   4096 px canvas and scaled down with a box filter to every target size. That averages many
   sub-pixels per output pixel and gives clean, soft edges (drawing at only 2x showed visible
   stair steps).

Useful variations: `python extensions/imdb/make-icons.py --out some/folder` writes to another
folder instead of overwriting the files.

## Publishing (Chrome Web Store)

The workflow uploads and submits every new `@version` automatically, once the following exists:

1. The store item has been created by hand once (upload `dist-imdb` zipped in the dashboard, fill
   in the listing, privacy policy URL: `https://mykarean.github.io/userscripts/imdb-extension/privacy.html`, published from `extensions/imdb/privacy.html` by the `pages` workflow).
2. Repository variable `CWS_IMDB_EXTENSION_ID` = the item id from the dashboard. The secrets
   `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN` and the variable `CWS_PUBLISHER_ID` are
   shared with the Skyscanner extension.

`cws-status.yml` and `cws-publish.yml` (manual runs) have an `extension` input to pick `imdb`.
