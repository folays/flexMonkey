// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
// flexMonkey toolbar popup, for the site of the current tab: its scripts (switch, open, add), the
// AI session, the dark mode. All the work is done by the service worker; this page only shows it.

const $ = (id) => document.getElementById(id);
const LABELS = { off: "Off", black: "Black", "dark-gray": "Dark gray", gray: "Gray" };

function show(text, ok) {
  $("msg").textContent = text;
  $("msg").className = "msg " + (ok ? "ok" : "err");
}
const fail = (e) => show(String(e.message || e), false);

const openOptions = (what, value) =>
  chrome.tabs.create({ url: chrome.runtime.getURL("options.html") + "#" + what + "=" + encodeURIComponent(value) });

function markLevel(level) {
  for (const el of document.querySelectorAll("#darkSub .item")) {
    el.classList.toggle("cur", el.dataset.level === level);
  }
  $("darkCur").textContent = LABELS[level] || level;
}

// One script: click its name to open it, its switch to turn it on or off.
function scriptRow(script, change, host) {
  const name = document.createElement("span");
  name.textContent = script.name;
  name.title = (script.file ? "file " + script.file : "kept in the extension") + (script.draft ? ": draft (saved, but not the final version)" : "") + (script.broken ? ": unusable, see the error" : "");
  name.className = "name" + (script.draft ? " draft" : "") + (script.broken ? " broken" : "");
  name.onclick = () => openOptions("edit", script.id);
  const box = Object.assign(document.createElement("input"), { type: "checkbox", className: "switch", checked: script.enabled });
  box.setAttribute("aria-label", "Run " + (script.name));
  box.onchange = () =>
    change("setEnabled", { id: script.id, enabled: box.checked }, script.name + (box.checked ? ": on" : ": off") + ". Reload the page.");
  const row = document.createElement("div");
  row.className = "item";
  // Two scripts may have the same name: one here, one in a file.
  const where = document.createElement("span");
  where.className = "where";
  // A script for several sites says which ones.
  where.textContent = [script.host === host ? "" : script.site, script.file ? (script.file.includes("/") ? "folder" : "file") : ""].filter(Boolean).join(" ");
  row.append(name, where, box);
  return row;
}

async function showSite(host, tabId) {
  const { scripts, errors, aiUntil } = await ask("getSite", { host });
  // Runs an action, then shows the new state and the result.
  const change = async (type, fields, done) => {
    try {
      await ask(type, fields);
      await showSite(host, tabId);
      if (done) show(done, true);
    } catch (e) {
      await showSite(host, tabId).catch(() => {});
      fail(e);
    }
  };
  $("scripts").replaceChildren(...scripts.map((s) => scriptRow(s, change, host)));
  $("add").onclick = () => openOptions("import", host);

  const copyKey = async () => {
    try {
      const { key, end } = await ask("getAiKey", { host });
      await navigator.clipboard.writeText(aiKeyText(siteLabel(host), key, end));
      show("Key copied. Paste it in the CHAT of your AI, never in a web page. It works for this site only, for 1 hour. The scripts it adds are saved.", true);
    } catch (e) {
      fail(e);
    }
  };
  const end = new Date(aiUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  $("aiText").textContent = aiUntil ? `My AI may work here until ${end}` : "Let my AI work here (1 hour)";
  $("ai").checked = !!aiUntil;
  $("ai").onchange = async () => {
    if (!$("ai").checked) return change("stopAi", { host }, "The AI can no longer change anything, its key is dead.");
    await change("startAi", { host, tabId }, "");
    if ($("ai").checked) await copyKey();
  };
  $("aiKey").hidden = !aiUntil;
  $("aiKey").onclick = copyKey;
  if (errors.length) show(errors.join("\n"), false);
}

async function showDark(host, tabId) {
  markLevel((await ask("getDark", { host })).level);
  $("darkItem").onclick = () => $("dark").classList.toggle("open");
  for (const el of document.querySelectorAll("#darkSub .item")) {
    el.onclick = async () => {
      try {
        await ask("setDark", { host, level: el.dataset.level, tabId });
        markLevel(el.dataset.level);
        $("dark").classList.remove("open");
      } catch (e) {
        fail(e);
      }
    };
  }
}

(async () => {
  $("options").onclick = () => chrome.runtime.openOptionsPage();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const host = siteOfUrl(tab.url || "");
  $("reload").onclick = async () => {
    try {
      await ask("reload");
      if (host) await showSite(host, tab.id);
      show("Scripts reloaded", true);
    } catch (e) {
      fail(e);
    }
  };
  $("site").hidden = !host;
  $("notHere").hidden = !!host;
  if (!host) return;
  try {
    await showDark(host, tab.id);
    await showSite(host, tab.id);
  } catch (e) {
    fail(e);
  }
})();
