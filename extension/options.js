// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
// flexMonkey options page: the list of scripts, the editor of "internal" scripts and the scripts
// folder. Every change goes through the service worker (messages), which validates it; this page
// only shows the state. Text coming from the configuration is always written with textContent /
// .value, never as HTML.

const $ = (id) => document.getElementById(id);
const RUN_AT = ["document_start", "document_end", "document_idle"];
const WORLDS = ["USER_SCRIPT", "MAIN"];
const JQUERY = "lib/jquery.min.js";
// Proposed scripts folder: the same on every platform, a plain folder of the home directory. It
// is no platform's official convention, but it is the one place without a special case (see
// ROOT_PITFALLS). Any other absolute path can be typed instead.
const ROOT_EXAMPLES = {
  linux: "/home/<you>/flexMonkey",
  mac: "/Users/<you>/flexMonkey",
  win: "C:\\Users\\<you>\\flexMonkey",
};
// Folders the browser cannot read, per platform (shown under the field).
const ROOT_PITFALLS = {
  linux: [
    "Chromium installed as a snap (the default on Ubuntu) cannot read hidden folders at the top of your home: ~/.config/…, ~/.local/…, ~/.anything/… do not work.",
    "The Chromium snap cannot read outside your home either (/opt, /srv, /etc…), except removable media (/media, /mnt).",
    "Chrome or Chromium installed without snap has no such limit.",
  ],
  mac: [
    "macOS protects ~/Documents, ~/Desktop, ~/Downloads and iCloud Drive: a folder there cannot be read until Chrome is allowed in System Settings > Privacy & Security > Files and Folders.",
  ],
  win: ["No known restriction: any folder your account can read works."],
};

const YOU = "<you>"; // the user name: the one part an extension cannot know
let config = { scripts: [], errors: [], restorable: [], diskRoot: "" };
let editing = null; // the script open in the editor, as given by getConfig()
let savedCode = ""; // editor content as last loaded / saved

function show(text, ok) {
  $("msg").textContent = text;
  $("msg").className = ok ? "ok" : "err";
}

// Syntax error of a script, or null. Compiled (never run) in the sandboxed page check.html.
const checkFrame = el("iframe", { src: "check.html", hidden: true });
const checkReady = new Promise((r) => (checkFrame.onload = r));
document.body.append(checkFrame);
let checkId = 0;
async function syntaxError(code) {
  await checkReady;
  const id = ++checkId;
  return new Promise((resolve) => {
    const onMessage = (e) => {
      if (e.source !== checkFrame.contentWindow || !e.data || e.data.id !== id) return;
      removeEventListener("message", onMessage);
      resolve(e.data.error);
    };
    addEventListener("message", onMessage);
    checkFrame.contentWindow.postMessage({ id, code }, "*");
  });
}

// Runs an action, shows its result, then shows the fresh configuration.
// Returns whether it worked.
async function act(fn, done) {
  let ok = true;
  try {
    await fn();
    show(done || "", true);
  } catch (e) {
    ok = false;
    show(String(e.message || e), false);
  }
  await refresh();
  return ok;
}

function el(tag, props, children) {
  const e = Object.assign(document.createElement(tag), props || {});
  for (const c of children || []) e.append(c);
  return e;
}

function select(values, current, onchange) {
  const s = el("select", {}, values.map((v) => el("option", { value: v, textContent: v })));
  s.value = current;
  s.onchange = () => onchange(s.value);
  return s;
}

const find = (id) => config.scripts.find((x) => x.id === id);
const internalId = (host, name) => "internal:" + host + "/" + (name || "main");
const label = (x) => x.file || x.site + " / " + x.name;

// A text which becomes a field when clicked. Enter: save(new text); Escape or leaving it: nothing.
function editable(text, props, value, save) {
  const span = el("span", { ...props, textContent: text });
  span.classList.add("editable");
  span.onclick = () => {
    const input = el("input", { type: "text", value, spellcheck: false, size: Math.max(12, value.length + 2) });
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      input.replaceWith(span);
      const to = input.value.trim();
      if (keep && to !== value) save(to);
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
    };
    input.onblur = () => finish(false);
    span.replaceWith(input);
    input.select();
  };
  return span;
}
// Runs a change of name or address, unless the script is open with unsaved changes.
function change(x, type, fields, done) {
  const open = editing && editing.id === x.id;
  if (open && dirty()) return show("Save or close the script first.", false);
  if (open) closeEditor(true);
  act(() => ask(type, { id: x.id, ...fields }), done);
}
// The address where a script runs, in full, and its name. Click one to change it.
function nameCell(x) {
  const runs = "Runs on " + siteMatches(x.host).join(" and ");
  const address = x.file
    ? el("span", { className: "site", textContent: siteFull(x.host), title: runs + ". Set by the name of the file and its header (@site)" })
    : editable(siteFull(x.host), { className: "site", title: runs + ". Click to change: scheme, host, port, *. or :*" }, siteFull(x.host).replace("http(s)", "http"), (to) => {
        const site = siteOf(to);
        if (!isSite(site)) return show("Not an address: " + to, false);
        change(x, "setSite", { site }, `${x.name}: now runs on ${siteFull(site)}`);
      });
  const name =
    x.source === "internal"
      ? editable(x.name, { className: "name", title: "Click to rename" }, x.name, (to) => change(x, "renameScript", { name: to }, `${label(x)}: renamed ${to}`))
      : el("span", { className: "name", textContent: x.name, title: "To rename it, rename its file" });
  return [address, "  ", name];
}

function scriptRow(x) {
  // A file which is not there now: its switch and settings are remembered, until forgotten here.
  if (x.missing) {
    const forget = el("button", { textContent: "Forget", title: "Forget its settings: a new file of that name will start as a new script" });
    forget.onclick = () => act(() => ask("removeScript", { id: x.id }), x.file + ": forgotten");
    return el("tr", { className: "missing" }, [
      el("td"),
      el("td", { className: "domain", textContent: siteFull(x.host) + "  " + x.name }),
      el("td", { className: "where", colSpan: 4, textContent: `file ${x.file}: not there. If it comes back, it will be ${x.enabled ? "on" : "off"}, as before.` }),
      el("td", {}, [forget]),
    ]);
  }
  const internal = x.source === "internal";
  const set = (opt) => act(() => ask("setOptions", { id: x.id, opt }), label(x) + ": saved");
  // A file says everything itself: only its switch is here.
  const locked = (e) => Object.assign(e, x.file ? { disabled: true, title: "Set in the header of the file" } : {});
  const jq = locked(el("input", { type: "checkbox", checked: x.lib.includes(JQUERY) }));
  jq.onchange = () => set({ lib: jq.checked ? [JQUERY] : [] });
  const edit = el("button", { textContent: internal ? "Edit" : "View" });
  edit.onclick = () => openEditor(x.id);
  const share = el("button", { textContent: "Export", title: "Copy the script, with its address and settings in its header, to give it to somebody. The stored values are not in it." });
  share.onclick = async () => {
    try {
      await navigator.clipboard.writeText(exportText(x, (await ask("getCode", { id: x.id })).code));
      show(label(x) + ": copied, with its address and settings. The other person pastes it in \"Import a script\".", true);
    } catch (e) {
      show(String(e.message || e), false);
    }
  };
  const remove = el("button", { textContent: "Remove", className: "danger", hidden: !internal });
  remove.onclick = () => {
    if (!confirm(`Delete the script ${label(x)}?`)) return;
    if (editing && editing.id === x.id) closeEditor(true);
    act(() => ask("removeScript", { id: x.id }), label(x) + ": removed");
  };
  const draft = locked(el("button", { textContent: "draft ✕", className: "draft", title: "This script is saved and stays after a browser restart. The label only says that it is not the final version: click to remove the label." }));
  draft.onclick = () => set({ draft: false });
  const on = el("input", { type: "checkbox", checked: x.enabled });
  on.onchange = () => act(() => ask("setEnabled", { id: x.id, enabled: on.checked }), label(x) + (on.checked ? ": on" : ": off"));
  return el("tr", { className: (x.enabled ? "" : "off ") + (x.broken ? "broken" : "") }, [
    el("td", {}, [on]),
    el("td", { className: "domain" }, [...nameCell(x), ...(x.draft ? [draft] : [])]),
    el("td", { className: "where", textContent: internal ? "extension" : "file " + x.file, title: internal ? "Kept in the extension" : config.diskRoot + "/" + x.file }),
    el("td", {}, [locked(select(RUN_AT, x.runAt, (v) => set({ runAt: v })))]),
    el("td", {}, [locked(select(WORLDS, x.world, (v) => set({ world: v })))]),
    el("td", {}, [jq]),
    el("td", {}, [el("div", { className: "row" }, [edit, share, remove])]),
  ]);
}

function statusLine(good, text) {
  return el("div", { className: "status " + (good ? "good" : "bad"), textContent: text });
}

async function refresh() {
  try {
    config = await ask("getConfig");
  } catch (e) {
    show(String(e.message || e), false);
    return;
  }
  // Without a scripts folder, its files are not "not there": they are not used at all.
  $("domains").replaceChildren(...config.scripts.filter((x) => config.diskRoot || !x.missing).map(scriptRow));
  $("restorable").replaceChildren(
    ...config.restorable.map((host) => {
      const back = el("button", { textContent: "Go back to the version before the AI" });
      back.onclick = () => {
        if (!confirm(`Put the scripts of ${siteLabel(host)} back as they were before the AI? What it added there is deleted.`)) return;
        act(() => ask("restorePrevious", { host }), siteLabel(host) + ": back to the version before the AI");
      };
      return el("p", { className: "hint" }, [`${siteLabel(host)}: an existing script was changed since your AI worked there. `, back]);
    })
  );
  if (document.activeElement !== $("diskRoot")) $("diskRoot").value = config.diskRoot; // not set: the example, in gray
  $("disableRoot").hidden = !config.diskRoot;
  // The script open in the editor was removed: close it.
  if (editing && !find(editing.id)) closeEditor(true);

  // What Chrome must allow for flexMonkey to work.
  const checks = [];
  if (!chrome.userScripts) {
    checks.push(statusLine(false, 'User scripts are not allowed: open chrome://extensions, flexMonkey "Details", enable "Allow User Scripts".'));
  }
  // A folder which is set must be readable. Said at the top and next to its field. Not set: nothing to say.
  const orDisable = ' If you do not want to use a folder, click "Disable" next to its path.';
  const folderProblem = !config.diskRoot
    ? ""
    : !(await chrome.extension.isAllowedFileSchemeAccess())
      ? 'The scripts folder needs file access: open chrome://extensions, flexMonkey "Details", enable "Allow access to file URLs".' + orDisable
      : config.folderUnreadable
        ? `The scripts folder does not exist or cannot be read: ${config.diskRoot}` + "." + orDisable
        : "";
  if (folderProblem) checks.push(statusLine(false, folderProblem));
  $("rootNote").textContent = folderProblem;
  $("rootNote").hidden = !folderProblem;
  // The engine says it too, in other words: once is enough.
  checks.push(...config.errors.filter((t) => !(folderProblem && t.startsWith("cannot read the scripts folder"))).map((t) => statusLine(false, t)));
  $("ignored").textContent = config.ignored.length
    ? `Not run, the name is not an address (lower case, like www.example.com): ${config.ignored.join(", ")}`
    : "";
  $("checks").replaceChildren(...checks);
}

// ---- editor ----
const dirty = () => editing !== null && $("code").value !== savedCode;

async function openEditor(id) {
  if (dirty() && !confirm(`Discard the unsaved changes of ${label(editing)}?`)) return;
  const x = find(id);
  if (!x) return;
  let code;
  try {
    code = (await ask("getCode", { id })).code;
  } catch (e) {
    show(String(e.message || e), false);
    return;
  }
  savedCode = code;
  editing = x;
  const file = x.source === "disk";
  $("editDomain").textContent = label(x) + (file ? " (file: change it with your own editor)" : "");
  $("code").value = code;
  $("code").readOnly = file;
  $("saveCode").hidden = file;
  $("editor").classList.add("open");
  $("code").focus();
}

function closeEditor(force) {
  if (!force && dirty() && !confirm(`Discard the unsaved changes of ${label(editing)}?`)) return;
  editing = null;
  savedCode = "";
  $("code").value = "";
  $("editor").classList.remove("open");
}

async function saveCode() {
  if (editing === null || editing.source !== "internal") return;
  const { id, host, name } = editing;
  const old = find(id) || editing;
  const code = stripFence($("code").value);
  try {
    const error = await syntaxError(code);
    if (error) throw new Error("Not saved, the script is broken: " + error);
    // A header in the script sets its settings, as in an import.
    const h = parseHeader(code) || { opt: {}, errors: [] };
    if (h.errors.length) throw new Error("Not saved, header of the script: " + h.errors.join("; "));
    if (h.site && h.site !== host) throw new Error(`Not saved: this script is for ${siteLabel(h.site)}, not ${siteLabel(host)}.`);
    if (h.name && h.name !== name) throw new Error(`Not saved: its header says @name ${h.name}, but this one is ${name}. Click its name in the list to rename it, or use the import to add a new script.`);
    const { runAt, world, lib, enabled, draft } = old;
    await ask("importScript", { domain: host, name, code, opt: { runAt, world, lib, enabled, draft, ...h.opt } });
    $("code").value = savedCode = code;
    show(label(old) + ": saved (reload the page of the site to run it)", true);
  } catch (e) {
    show(String(e.message || e), false);
  }
  await refresh();
}

$("saveCode").onclick = saveCode;
$("closeEditor").onclick = () => closeEditor(false);
$("code").addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "s") {
    e.preventDefault();
    saveCode();
  } else if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey && !$("code").readOnly) {
    e.preventDefault();
    $("code").setRangeText("  ", $("code").selectionStart, $("code").selectionEnd, "end");
  }
});
window.addEventListener("beforeunload", (e) => {
  if (dirty()) e.preventDefault();
});

// ---- import of a script ----
$("impRunAt").append(...RUN_AT.map((v) => el("option", { textContent: v })));
$("impWorld").append(...WORLDS.map((v) => el("option", { textContent: v })));

let askedSite = ""; // the site the import was opened for, or typed by the user (not read in a header)
// The address in the fields: a site, "" without a domain, or a text which is not a site.
function importSite() {
  const host = $("impSite").value.trim();
  if (!host || host.includes("://")) return host && siteOf(host);
  const port = $("impPort").value.trim();
  return siteOf(`${$("impScheme").value}://${host}${/:(\d+|\*)$/.test(host) || !port ? "" : ":" + port}`);
}
function setImportSite(site) {
  const f = siteFields(site) || { scheme: "https", host: "", port: "443" };
  $("impScheme").value = f.scheme;
  $("impSite").value = f.host;
  $("impPort").value = f.port;
}
const importId = () => internalId(importSite(), $("impName").value.trim());
// Shows what is about to be imported. fromHeader: also fill the settings from the header.
async function previewImport(fromHeader) {
  const code = stripFence($("impCode").value);
  $("impPanel").hidden = !code.trim();
  if (!code.trim()) return false;
  const notes = [];
  const h = parseHeader(code);
  if (fromHeader) {
    const opt = (h && h.opt) || {};
    if (h && isSite(h.site)) setImportSite(h.site);
    else if (h && h.site) notes.push(`The address in the header is not valid: ${h.site}`);
    if (h) $("impName").value = h.name || "main";
    $("impRunAt").value = opt.runAt || "document_idle";
    $("impWorld").value = opt.world || "USER_SCRIPT";
    $("impJquery").checked = !!(opt.lib && opt.lib.length);
  }
  if (!h) notes.push("No flexMonkey header in this script: choose the settings yourself.");
  else notes.push(...h.errors);
  const site = importSite();
  const valid = isSite(site);
  $("impSite").classList.toggle("missing", !valid);
  $("impRuns").textContent = "Runs on: " + (valid ? siteMatches(site).join("  and  ") : "nothing yet");
  if (!site) notes.push("Domain missing: which site is this script for?");
  else if (!valid) notes.push("This is not a valid address.");
  if (askedSite && site !== askedSite) notes.push(`WARNING: this script is not for ${siteLabel(askedSite)}, its header says ${siteLabel(site)}.`);
  const same = config.scripts.filter((x) => !x.missing && x.host === site && x.name === ($("impName").value.trim() || "main"));
  for (const x of same) {
    if (x.source === "internal") notes.push(`${label(x)} already exists: it will be replaced. Change the name above to keep both.`);
    else notes.push(`The file ${x.file} has the same name: both will run, switch one off if they do the same thing.`);
  }
  if (isSite(site) && !isAddress(site)) notes.push(`${siteLabel(site)} covers several sites: the script will run on all of them, those run by other people included.`);
  if (site.startsWith("http+")) notes.push("The script will run in http and in https. http is not encrypted: on a network you do not trust, someone may change the page, hence what the script reads. Fine on your own machines.");
  if ($("impWorld").value === "MAIN") notes.push("World MAIN: the page can see and alter this script.");
  const error = await syntaxError(code);
  if (error) notes.push("The script is broken, it cannot be imported: " + error);
  $("impNotes").replaceChildren(...notes.map((t) => el("li", { textContent: t })));
  $("impSave").disabled = !!error || !valid;
  return !error && valid;
}
function clearImport() {
  $("impCode").value = askedSite = "";
  $("impName").value = "main";
  setImportSite("");
  $("impSite").classList.remove("missing");
  previewImport(false);
}
$("impCode").addEventListener("input", () => previewImport(true));
const asked = () => (askedSite = isSite(importSite()) ? importSite() : "");
for (const id of ["impSite", "impPort"]) $(id).addEventListener("input", asked);
$("impScheme").addEventListener("input", () => {
  // The normal port follows the scheme.
  if ($("impPort").value === ($("impScheme").value === "http" ? "443" : "80")) $("impPort").value = $("impScheme").value === "http" ? "80" : "443";
  asked();
});
// A whole address typed or pasted as the domain goes to its fields.
$("impSite").addEventListener("change", () => {
  if (/[/:]/.test($("impSite").value) && isSite(importSite())) setImportSite(importSite());
});
for (const id of ["impScheme", "impSite", "impPort", "impName", "impWorld"]) $(id).addEventListener("input", () => previewImport(false));
$("impCancel").onclick = clearImport;
$("impCopy").onclick = async () => {
  await navigator.clipboard.writeText(aiRequest(isSite(importSite()) && siteLabel(importSite())));
  show("Copied: paste it to your AI and complete it with what you want.", true);
};
$("impSave").onclick = async () => {
  if (!(await previewImport(false))) return;
  const id = importId();
  if (editing && editing.id === id && dirty() && !confirm(`Discard the unsaved changes of ${label(editing)}?`)) return;
  const opt = { enabled: true, runAt: $("impRunAt").value, world: $("impWorld").value, lib: $("impJquery").checked ? [JQUERY] : [] };
  const h = parseHeader($("impCode").value);
  opt.draft = !!(h && h.opt.draft);
  await act(async () => {
    await ask("importScript", { domain: importSite(), name: $("impName").value.trim(), opt, code: stripFence($("impCode").value) });
    if (editing && editing.id === id) closeEditor(true);
    clearImport();
  }, siteLabel(id.slice(9).split("/")[0]) + " / " + id.split("/")[1] + ": imported (reload the page of the site to run it)");
};

// ---- backup ----
$("exportAll").onclick = async () => {
  try {
    const { backup } = await ask("exportAll");
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 1)], { type: "application/json" }));
    el("a", { href: url, download: "flexMonkey-backup-" + new Date().toISOString().slice(0, 10) + ".json" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (e) {
    show(String(e.message || e), false);
  }
};
$("importAll").onclick = () => $("importFile").click();
$("importFile").onchange = async () => {
  const file = $("importFile").files[0];
  $("importFile").value = "";
  if (!file) return;
  try {
    const backup = JSON.parse(await file.text());
    if (!confirm("Import this backup? Its scripts will run on their sites. The scripts and the stored values which have the same names here are replaced.")) return;
    const { count, warning } = await ask("importBackup", { backup });
    show(`Backup imported: ${count} script(s).` + (warning ? "\n" + warning : ""), !warning);
  } catch (e) {
    show("Backup not imported: " + String(e.message || e), false);
  }
  await refresh();
};

// ---- sites and folder ----
$("addDomain").onclick = () => {
  const host = $("newDomain").value.trim() && siteOf($("newDomain").value); // a pasted URL is accepted too
  if (!host) return;
  const name = $("newName").value.trim() || "main";
  act(async () => {
    await ask("addScript", { host, name });
    $("newDomain").value = "";
    $("newName").value = "main";
  }, `${siteLabel(host)} / ${name}: added`);
};
$("newDomain").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("addDomain").click();
});
const disableFolder = () => act(() => ask("setDiskRoot", { path: "" }), "Scripts folder disabled");
$("disableRoot").onclick = () => {
  $("diskRoot").blur(); // so that the field is emptied too
  disableFolder();
};
$("saveRoot").onclick = async () => {
  const path = $("diskRoot").value.trim();
  if (!path && config.diskRoot) return disableFolder();
  if (!path || path.includes(YOU)) {
    $("diskRoot").focus();
    return show(path ? `Replace ${YOU} with your user name first.` : "Type the path of the folder first.", false);
  }
  // Saved but unusable: the red message says why, "saved" would sound like all is well.
  if ((await act(() => ask("setDiskRoot", { path }))) && $("rootNote").hidden) show("Scripts folder saved", true);
};
$("diskRoot").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("saveRoot").click();
});

(async () => {
  const { os } = await chrome.runtime.getPlatformInfo();
  const example = ROOT_EXAMPLES[os] || ROOT_EXAMPLES.linux;
  $("diskRoot").placeholder = example;
  $("rootHint").textContent = "Proposed: " + example + " (replace <you> with your user name). Any other absolute path works too, except:";
  $("rootPitfalls").replaceChildren(...(ROOT_PITFALLS[os] || ROOT_PITFALLS.linux).map((t) => el("li", { textContent: t })));
  await refresh();
  // Opened by the popup: options.html#import=<host> or #edit=<id>.
  const [what, value] = location.hash.slice(1).split("=").map(decodeURIComponent);
  if (what === "edit") openEditor(value);
  else if (what === "import" && value) {
    askedSite = value;
    setImportSite(value);
    $("impCode").focus();
  }
})();
