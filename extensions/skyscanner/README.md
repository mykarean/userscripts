# Browser extension build

The browser extension is built from the userscript [`Skyscanner.js`](../Skyscanner.js). Nothing is
minified or obfuscated.

## How `content.js` is made

`content.js` is the userscript file as it is, wrapped like this:

1. a small shim that defines the `GM_*` functions the userscript calls (`GM_getValue`,
   `GM_setValue`, `GM_deleteValue`, value change listeners via `localStorage`, and `GM_info.script.icon`),
2. a guard `if (new RegExp(<@include regex>).test(location.href)) { ... }` around the userscript code.

`manifest.json` is generated from the userscript header (`@version` becomes the manifest version)
and a fixed list of Skyscanner domains. Icons and translations are copied from `icons/` and
`_locales/` in this folder. The Firefox package has the same files plus Firefox-specific manifest
keys (`browser_specific_settings`, `host_permissions`).

## Build

Requires Node.js (any current version, no npm packages). From the repository root:

```
node extensions/skyscanner/build.js
```

Output: `dist/` (Chrome/Edge) and `dist-firefox/` (Firefox). The GitHub Actions workflow
`.github/workflows/skyscanner-extension.yml` runs exactly this command.
