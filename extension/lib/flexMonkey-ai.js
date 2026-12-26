// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
// Injected ONLY into the site for which the user opened an AI session (popup, one hour), and only
// while it is open. Receives a script from an AI assistant that drives the browser, and hands it
// to the service worker, which checks everything again (session, site, header).
//
//   window event "flexMonkey:import", detail = JSON text of { n, sig, code }
//   window event "flexMonkey:result", detail = "ok: ..." or "error: ..."
//
// Injected before the page's own code and listening on window (capture): it gets the event first
// and hides it from the page. The page can still send, block or fake these events, but it cannot
// sign a script: see "AI sessions" in flexMonkey-background.js.
(() => {
  if (Object.hasOwn(globalThis, "__flexMonkeyAi")) return;
  globalThis.__flexMonkeyAi = true;
  const answer = (text) => window.dispatchEvent(new CustomEvent("flexMonkey:result", { detail: text }));
  const receive = async (e) => {
    e.stopImmediatePropagation();
    try {
      let msg;
      try {
        msg = JSON.parse(e.detail);
      } catch (x) {}
      if (!msg || typeof msg.code !== "string") return answer("error: detail must be the JSON text of { n, sig, code }");
      try {
        new Function(msg.code); // compiled only, never called
      } catch (x) {
        if (x instanceof SyntaxError) return answer("error: " + x);
      }
      const { n, sig, code } = msg;
      answer((await chrome.runtime.sendMessage({ flexMonkey: "aiImport", n, sig, code })) || "error: no answer from the extension");
    } catch (x) {
      answer("error: " + x);
    }
  };
  window.addEventListener("flexMonkey:import", receive, true);
})();
