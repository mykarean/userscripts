// Uploads a new LISTED version of an existing add-on to addons.mozilla.org (AMO API v5), with the source
// code attached (AMO asks for it because the package is built from the userscript).
//
//   node extensions/amo-upload.js --addon <id|slug|guid> --xpi firefox.zip --source source.zip --version 2026.12.2
//
// Needs Node.js 20+ (global fetch/FormData) and the API credentials from
// https://addons.mozilla.org/developers/addon/api/key/ in AMO_JWT_ISSUER and AMO_JWT_SECRET.
// Nothing secret is printed. The first version of an add-on has to be created by hand on the website;
// this script only adds versions.
//
// Steps: (1) skip if the version already exists, (2) upload the package and wait for the validation,
// (3) check it as a new version of the add-on (version_exists, version_not_greater ...), (4) create the
// version with the source archive. Exit code 0 also covers "version already on AMO".

const crypto = require("crypto");
const fs = require("fs");

const API = "https://addons.mozilla.org/api/v5";

function arg(name) {
  const i = process.argv.indexOf("--" + name);
  if (i === -1 || !process.argv[i + 1]) throw new Error(`Missing --${name}`);
  return process.argv[i + 1];
}

const addon = arg("addon");
const xpiPath = arg("xpi");
const sourcePath = arg("source");
const version = arg("version");
const issuer = process.env.AMO_JWT_ISSUER;
const secret = process.env.AMO_JWT_SECRET;
if (!issuer || !secret) throw new Error("AMO_JWT_ISSUER and AMO_JWT_SECRET must be set");

// A fresh short-lived token for every request (HS256, "JWT" prefix, exp at most 5 minutes after iat)
function authHeader() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: issuer, jti: crypto.randomUUID(), iat, exp: iat + 120 })}`;
  const sig = crypto.createHmac("sha256", secret).update(unsigned).digest("base64url");
  return { Authorization: `JWT ${unsigned}.${sig}` };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Server errors (502/503/504) are retried a few times; everything else fails right away
async function request(method, path, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(API + path, { method, headers: authHeader(), body });
    const text = await res.text();
    if (res.ok) {
      try { return JSON.parse(text); } catch { return null; }
    }
    if ([502, 503, 504].includes(res.status) && attempt < 4) {
      await sleep(5000 * attempt);
      continue;
    }
    throw new Error(`${method} ${path} -> HTTP ${res.status}: ${text.slice(0, 800)}`);
  }
}

const addonPath = `/addons/addon/${encodeURIComponent(addon)}`;

async function main() {
  // 1) Is this version already on AMO (any listed state)?
  const list = await request("GET", `${addonPath}/versions/?filter=all_without_unlisted&page_size=50`);
  const known = (list.results || []).map((v) => v.version);
  console.log(`Versions on AMO: ${known.join(", ") || "(none)"}`);
  if (known.includes(version)) {
    console.log(`Version ${version} is already on AMO - nothing to do.`);
    return;
  }

  // 2) Upload the package and wait until AMO has validated it
  const form = new FormData();
  form.append("upload", new Blob([fs.readFileSync(xpiPath)]), "firefox.zip");
  form.append("channel", "listed");
  const created = await request("POST", "/addons/upload/", form);
  const uuid = created.uuid;
  console.log(`Upload ${uuid} created, waiting for the validation ...`);

  // The status with the extra "check it as a new version of this add-on" run (full_check + addon). If AMO
  // answers 404 for that variant, fall back to the plain status; the version create runs its own checks.
  const uploadPath = `/addons/upload/${uuid}/`;
  let statusPath = `${uploadPath}?full_check=true&addon=${encodeURIComponent(addon)}`;
  let detail = null;
  let notFound = 0;
  for (let i = 0; i < 60; i++) {
    try {
      detail = await request("GET", statusPath);
    } catch (err) {
      if (!/HTTP 404/.test(err.message)) throw err;
      detail = null;
      if (statusPath !== uploadPath) {
        console.log("Status with full_check answered 404, using the plain upload status instead.");
        statusPath = uploadPath;
        continue;
      }
      // A fresh upload can be invisible for a few seconds, so a 404 counts as "not there yet" for a minute.
      if (++notFound > 12) throw err;
      await sleep(5000);
      continue;
    }
    if (detail.processed) break;
    await sleep(5000);
  }
  if (!detail || !detail.processed) throw new Error("The validation did not finish within 5 minutes");

  // 3) The checks AMO runs for a new version of this add-on
  if (!detail.valid) {
    const messages = (detail.validation?.messages || []).map((m) => `${m.type || ""} ${m.id || ""}: ${m.message || m.description || ""}`.trim());
    throw new Error(`Upload ${uuid} is not valid:\n  ${messages.join("\n  ") || JSON.stringify(detail.validation || {}).slice(0, 800)}`);
  }
  console.log(`Upload ${uuid} is valid (version ${detail.version || "?"}).`);

  // 4) Create the version; the source archive needs multipart/form-data
  const vform = new FormData();
  vform.append("upload", uuid);
  vform.append("source", new Blob([fs.readFileSync(sourcePath)]), "source.zip");
  const result = await request("POST", `${addonPath}/versions/`, vform);
  const created_version = result?.current_version || result?.version || result;
  console.log(`Version ${created_version?.version || version} submitted to AMO (file status: ${created_version?.file?.status || "unknown"}).`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
