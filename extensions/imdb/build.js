// Builds the browser extension packages from the userscript IMDb.js.
//
//   node extensions/imdb/build.js
//
// Needs only Node.js (no npm packages). Run it from the repository root. It writes
//   dist-imdb/          Chrome / Edge package (Manifest V3)
//   dist-imdb-firefox/  Firefox package (same files, Firefox-specific manifest keys)
//
// content.js is the unmodified userscript. gm-shim.js (loaded before it) provides the GM_*
// functions it calls and background.js executes its cross-origin requests (GM_xmlhttpRequest).
// manifest.json is generated from the userscript header: @version, @match (content script)
// and @connect (host permissions). Icons and translations come from extensions/imdb/icons and
// /_locales.

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const src = fs.readFileSync(path.join(root, "IMDb.js"), "utf8");

// --- Read the metadata header ---
const header = src.match(/==UserScript==([\s\S]*?)==\/UserScript==/)[1];
const metaAll = (key) => [...header.matchAll(new RegExp("^//\\s*@" + key + "\\s+(.+)$", "gm"))].map((m) => m[1].trim());
const meta = (key) => metaAll(key)[0];

// @version is YYYYMMDD with an optional .N suffix for several releases per day (e.g.
// 20261117 or 20261117.2) -> manifest year.month.day[.N]; each part is at most 65535
const parsed = /^(\d{8})(?:\.(\d+))?$/.exec(meta("version"));
if (!parsed) throw new Error("Unexpected @version format: " + meta("version"));
const [, ymd, suffix] = parsed;
const version = `${ymd.slice(0, 4)}.${+ymd.slice(4, 6)}.${+ymd.slice(6, 8)}` + (suffix ? `.${+suffix}` : "");

const matches = metaAll("match"); // already valid match patterns
const connectDomains = metaAll("connect");
if (!matches.length || !connectDomains.length) throw new Error("No @match or @connect lines found in IMDb.js");
const hostPermissions = connectDomains.map((d) => `https://*.${d}/*`); // also matches the bare domain

const background = fs
  .readFileSync(path.join(__dirname, "background.js"), "utf8")
  .replace("/*ALLOWED_DOMAINS*/ []", JSON.stringify(connectDomains));
if (background.includes("/*ALLOWED_DOMAINS*/")) throw new Error("ALLOWED_DOMAINS placeholder not replaced");

const icons = { 16: "icons/icon16.png", 32: "icons/icon32.png", 48: "icons/icon48.png", 128: "icons/icon128.png" };

const manifest = {
  manifest_version: 3,
  // Texts live in extensions/imdb/_locales/<lang>/messages.json
  default_locale: "en",
  name: "__MSG_extName__",
  description: "__MSG_extDescription__",
  version,
  icons,
  // The toolbar button opens the configuration (replaces the Tampermonkey menu entry)
  action: { default_title: "__MSG_actionTitle__", default_icon: icons },
  background: { service_worker: "background.js" },
  host_permissions: hostPermissions, // the background fetches the rating sites
  content_scripts: [
    {
      matches,
      js: ["gm-shim.js", "content.js"],
      run_at: "document_start",
    },
  ],
};

// Firefox variant: event page instead of a service worker, needs an add-on id and the data
// collection declaration.
const firefoxManifest = {
  ...manifest,
  background: { scripts: ["background.js"] },
  browser_specific_settings: {
    gecko: {
      // Permanent once published; a deleted add-on's id can never be used again on addons.mozilla.org
      id: "imdb-additional-ratings@mykarean.github.io",
      // 140 / 142 are the first versions that know data_collection_permissions
      strict_min_version: "140.0",
      // The IMDb title (id, name, year) of the viewed page is sent to the rating sites
      data_collection_permissions: { required: ["browsingActivity", "websiteContent"] },
    },
    gecko_android: { strict_min_version: "142.0" },
  },
};

function writePackage(dir, manifestObject) {
  const out = path.join(root, dir);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "content.js"), src);
  fs.copyFileSync(path.join(__dirname, "gm-shim.js"), path.join(out, "gm-shim.js"));
  fs.writeFileSync(path.join(out, "background.js"), background);
  fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifestObject, null, 2));
  fs.cpSync(path.join(__dirname, "icons"), path.join(out, "icons"), { recursive: true });
  fs.cpSync(path.join(__dirname, "_locales"), path.join(out, "_locales"), { recursive: true });
}

writePackage("dist-imdb", manifest);
writePackage("dist-imdb-firefox", firefoxManifest);
console.log(`Built version ${version} into dist-imdb/ and dist-imdb-firefox/`);
