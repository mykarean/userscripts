// Executes the cross-origin requests of GM_xmlhttpRequest (see gm-shim.js) and opens the
// configuration when the toolbar button is clicked.
//
// ALLOWED_DOMAINS is filled in by build.js from the @connect lines of IMDb.js; requests to any
// other host are refused.
const ALLOWED_DOMAINS = /*ALLOWED_DOMAINS*/ [];

const pending = new Map(); // request id -> AbortController

function isAllowed(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && ALLOWED_DOMAINS.some((d) => u.hostname === d || u.hostname.endsWith("." + d));
  } catch {
    return false;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;

  if (msg.type === "gm-xhr-abort") {
    const controller = pending.get(msg.id);
    if (controller) controller.abort();
    return;
  }
  if (msg.type !== "gm-xhr") return;

  const d = msg.details;
  if (!isAllowed(d.url)) {
    sendResponse({ error: "domain not allowed: " + d.url });
    return;
  }

  const controller = new AbortController();
  pending.set(msg.id, controller);
  let timedOut = false;
  const timer = d.timeout
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, d.timeout)
    : 0;

  const hasBody = d.method !== "GET" && d.method !== "HEAD";
  fetch(d.url, {
    method: d.method,
    headers: d.headers,
    body: hasBody ? d.data : undefined,
    signal: controller.signal,
    credentials: "omit", // no cookies of the rating sites are sent
    redirect: "follow",
  })
    .then(async (r) => {
      const responseText = await r.text();
      sendResponse({
        status: r.status,
        statusText: r.statusText,
        responseText,
        responseHeaders: [...r.headers].map(([k, v]) => `${k}: ${v}`).join("\r\n"),
        finalUrl: r.url,
      });
    })
    .catch((e) => {
      sendResponse({ error: timedOut ? "timeout" : controller.signal.aborted ? "abort" : String(e) });
    })
    .finally(() => {
      clearTimeout(timer);
      pending.delete(msg.id);
    });

  return true; // the response is sent asynchronously
});

// There is no userscript manager menu: the toolbar button opens the configuration on the
// IMDb title page of the current tab (does nothing on other tabs).
chrome.action.onClicked.addListener((tab) => {
  if (tab.id === undefined) return;
  chrome.tabs.sendMessage(tab.id, { type: "gm-menu-command" }, () => void chrome.runtime.lastError);
});
