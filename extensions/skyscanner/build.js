// Builds the browser extension packages from the userscript Skyscanner.js.
//
//   node extensions/skyscanner/build.js
//
// Needs only Node.js (no npm packages). Run it from the repository root. It writes
//   dist/          Chrome / Edge package (Manifest V3)
//   dist-firefox/  Firefox package (same content script, Firefox-specific manifest keys)
//
// The extension's content.js is the unmodified userscript plus two generated parts:
//   1. a small shim that provides the GM_* functions the userscript calls (storage via
//      localStorage, plus GM_info with the @icon), and
//   2. a guard that runs the script only on URLs matching the userscript's @include regex.
// manifest.json is generated from the userscript header (@version) and a fixed list of domains.
// Icons and translations are copied from extensions/skyscanner/icons and /_locales.

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const src = fs.readFileSync(path.join(root, "Skyscanner.js"), "utf8");

// --- Read the metadata header ---
const header = src.match(/==UserScript==([\s\S]*?)==\/UserScript==/)[1];
const meta = (key) => (header.match(new RegExp("@" + key + "\\s+(.+)")) || [])[1]?.trim();
const include = meta("include"); // /regex/ -> checked in the wrapper
const regexSource = include.replace(/^\/|\/$/g, "");

// @version is YYYYMMDD with an optional .N suffix for several releases per day (e.g.
// 20261117 or 20261117.2) -> manifest year.month.day[.N]; each part is at most 65535
const parsed = /^(\d{8})(?:\.(\d+))?$/.exec(meta("version"));
if (!parsed) throw new Error("Unexpected @version format: " + meta("version"));
const [, ymd, suffix] = parsed;
const version = `${ymd.slice(0, 4)}.${+ymd.slice(4, 6)}.${+ymd.slice(6, 8)}` + (suffix ? `.${+suffix}` : "");

// --- GM_* shim: localStorage + storage event (also fires between iframes/tabs) ---
const shim = `
(function () {
  const P = "gm_";
  const listeners = new Map();
  let nextId = 1;
  // The script reads its @icon through GM_info (see the panel's icon button)
  window.GM_info = { script: { icon: ${JSON.stringify(meta("icon"))} } };
  window.GM_getValue = (k, d) => {
    const raw = localStorage.getItem(P + k);
    return raw === null ? d : JSON.parse(raw);
  };
  window.GM_setValue = (k, val) => localStorage.setItem(P + k, JSON.stringify(val));
  window.GM_deleteValue = (k) => localStorage.removeItem(P + k);
  window.GM_addValueChangeListener = (k, cb) => {
    const id = nextId++;
    const fn = (e) => {
      if (e.key !== P + k) return;
      cb(k, e.oldValue === null ? undefined : JSON.parse(e.oldValue),
            e.newValue === null ? undefined : JSON.parse(e.newValue), true);
    };
    listeners.set(id, fn);
    window.addEventListener("storage", fn);
    return id;
  };
  window.GM_removeValueChangeListener = (id) => {
    window.removeEventListener("storage", listeners.get(id));
    listeners.delete(id);
  };
})();
`;

// @include replacement: embed the regex via JSON.stringify (no double escaping of the
// slashes); the whole userscript only runs on matching URLs.
const guard = `if (new RegExp(${JSON.stringify(regexSource)}).test(location.href)) {\n`;
const contentJs = shim + "\n" + guard + src + "\n}\n";

// TODO: check/extend the Skyscanner domains (match patterns don't allow a wildcard TLD)
const tlds = ["com", "net", "de", "fr", "es", "co.uk", "it", "nl", "at", "ch", "com.br"];
// The first path segment is localized too: /trasporti/voli/ (Italian), /transporte/passagens-aereas/ (Brazil)
const paths = ["transport", "trasporti", "transporte"];
const matches = tlds.flatMap((t) => paths.map((p) => `https://www.skyscanner.${t}/${p}/*`));

const manifest = {
  manifest_version: 3,
  // Texts live in extensions/skyscanner/_locales/<lang>/messages.json
  default_locale: "en",
  name: "__MSG_extName__",
  description: "__MSG_extDescription__",
  version,
  icons: { 16: "icons/icon16.png", 32: "icons/icon32.png", 48: "icons/icon48.png", 128: "icons/icon128.png" },
  content_scripts: [
    {
      matches,
      js: ["content.js"],
      run_at: "document_start",
      world: "MAIN", // the page's fetch/XHR have to be patched (the isolated world doesn't see them)
      all_frames: true, // the script scrapes via iframe
    },
  ],
};

// Firefox variant (same content script): needs an add-on id, host permissions up front
// and the data collection declaration (MAIN-world content scripts need Firefox 128+).
const firefoxManifest = {
  ...manifest,
  host_permissions: matches,
  browser_specific_settings: {
    gecko: {
      // Permanent once published; a deleted add-on's id can never be used again on addons.mozilla.org
      id: "cheapest-flights-roundtrips@mykarean.github.io",
      // 140 / 142 are the first versions that know data_collection_permissions
      strict_min_version: "140.0",
      data_collection_permissions: { required: ["none"] },
    },
    gecko_android: { strict_min_version: "142.0" },
  },
};

function writePackage(dir, manifestObject) {
  const out = path.join(root, dir);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "content.js"), contentJs);
  fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifestObject, null, 2));
  fs.cpSync(path.join(__dirname, "icons"), path.join(out, "icons"), { recursive: true });
  fs.cpSync(path.join(__dirname, "_locales"), path.join(out, "_locales"), { recursive: true });
}

writePackage("dist", manifest);
writePackage("dist-firefox", firefoxManifest);
console.log(`Built version ${version} into dist/ and dist-firefox/`);
