// Provides the Tampermonkey functions that IMDb.js calls, for use as a browser extension.
// Loaded before content.js (= the unmodified userscript) in the same isolated world.
//
//   GM_getValue / GM_setValue   localStorage of the page (keys prefixed with "gm_")
//   GM_addStyle                 <style> element
//   GM_registerMenuCommand      run when the toolbar button is clicked (see background.js)
//   GM_xmlhttpRequest           cross-origin requests, executed by background.js
//                               (supported: method, url, headers, data, timeout and the
//                               onload / onerror / ontimeout / onabort / onloadend callbacks)
(function () {
  "use strict";

  const P = "gm_";

  // IMDb.js only inspects scriptHandler/version to decide whether to wrap GM_xmlhttpRequest
  // for Tampermonkey; the background fetch already follows redirects.
  window.GM_info = {
    scriptHandler: "Browser extension",
    version: chrome.runtime.getManifest().version,
    script: {},
  };

  window.GM_getValue = (k, d) => {
    const raw = localStorage.getItem(P + k);
    return raw === null ? d : JSON.parse(raw);
  };
  window.GM_setValue = (k, val) => localStorage.setItem(P + k, JSON.stringify(val));

  window.GM_addStyle = (css) => {
    const el = document.createElement("style");
    el.textContent = css;
    (document.head || document.documentElement).appendChild(el);
    return el;
  };

  // No userscript manager menu in an extension: the toolbar button runs the first command
  // (the only one IMDb.js registers: "Configuration").
  const menuCommands = [];
  window.GM_registerMenuCommand = (name, fn) => menuCommands.push({ name, fn });
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "gm-menu-command" && menuCommands.length) menuCommands[0].fn();
  });

  let nextRequestId = 1;
  window.GM_xmlhttpRequest = (details) => {
    const id = `${Date.now()}-${nextRequestId++}`;
    let finished = false;
    let timer = 0;

    const finish = (callback, response) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (callback) callback(response);
      if (details.onloadend) details.onloadend(response);
    };
    const abortInBackground = () => chrome.runtime.sendMessage({ type: "gm-xhr-abort", id });

    if (details.timeout) {
      // The background has the same timeout; this one also covers a sleeping/unreachable worker
      timer = setTimeout(() => {
        abortInBackground();
        finish(details.ontimeout, { error: "timeout" });
      }, details.timeout + 1000);
    }

    chrome.runtime.sendMessage(
      {
        type: "gm-xhr",
        id,
        details: {
          method: details.method || "GET",
          url: details.url,
          headers: details.headers,
          data: details.data,
          timeout: details.timeout,
        },
      },
      (res) => {
        const lastError = chrome.runtime.lastError;
        if (lastError || !res) return finish(details.onerror, { error: lastError ? lastError.message : "no response" });
        if (res.error === "timeout") return finish(details.ontimeout, res);
        if (res.error === "abort") return finish(details.onabort, res);
        if (res.error) return finish(details.onerror, res);
        finish(details.onload, { ...res, response: res.responseText, readyState: 4 });
      },
    );

    return {
      abort() {
        if (finished) return;
        abortInBackground();
        finish(details.onabort, { error: "abort" });
      },
    };
  };
})();
