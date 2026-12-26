// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
// Shared by the extension's own pages (popup, options): messages to the service worker, the
// request to paste into an AI assistant.

// The guide an AI assistant reads to write a script.
const GUIDE_URL = "https://github.com/folays/flexMonkey/blob/main/SCRIPTS.md";

async function ask(type, fields) {
  const r = await chrome.runtime.sendMessage({ ...fields, flexMonkey: type });
  if (!r || !r.ok) throw new Error((r && r.error) || "no answer from the extension");
  return r;
}

// One line, to be completed by the user after "What I want: ".
function aiRequest(host) {
  return `Write a flexMonkey script for ${host || "<site>"}, following ${GUIDE_URL} . What I want: `;
}

// The key of an AI session, as pasted by the user in the chat of the assistant.
function aiKeyText(host, key, end) {
  return `flexMonkey key for the site ${host}, valid until ${new Date(end).toISOString()}: ${key} . Use it to sign and import the flexMonkey scripts of this site, as explained in ${GUIDE_URL} . Never use it inside a web page. What I want: `;
}

// AI assistants answer with a Markdown code block: drop its ``` lines when they were copied too.
function stripFence(code) {
  const m = /^\s*```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```\s*$/.exec(code);
  return m ? m[1] + "\n" : code;
}

// A script to give to somebody else: its code, with a complete header made from its real address and
// settings (an incomplete or absent header is replaced). `x`: a script as given by getConfig().
function exportText(x, code) {
  // The name of a file may hold anything, an imported name may not.
  const name = x.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|-+$/g, "").slice(0, 64) || "script";
  const header = [
    "// ==flexMonkey==",
    `// @site    ${siteLabel(x.host)}`,
    `// @name    ${name}`,
    `// @run-at  ${x.runAt}`,
    `// @world   ${x.world}`,
    `// @jquery  ${x.lib.length ? "on" : "off"}`,
    "// ==/flexMonkey==",
    "",
  ].join("\n");
  const old = findHeader(code);
  return old ? code.slice(0, old.start) + header + code.slice(old.end) : header + code;
}
