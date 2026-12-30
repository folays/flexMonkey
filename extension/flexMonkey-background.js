// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
// flexMonkey-background.js: the engine (service worker).
//
// flexMonkey runs YOUR scripts on the sites YOU list. Nothing else decides what runs: there is no
// remote code, no update URL, and no entry point for web pages (no externally_connectable, no
// content script, no web accessible resource).
//
// Configuration (chrome.storage.local, edited in the options page):
//   <host> below is a site: an address, in the form given in lib/flexMonkey-header.js.
//   A script is known by WHERE it is, its id:
//     "internal:<host>/<name>"   kept in the extension
//     "disk:<host>.js"           a file of the scripts folder, its name is "main"
//     "disk:<host>/<name>.js"    a file of the folder of the site
//   So two scripts never collide: everything that exists is listed and runs, with its own switch.
//   "config:scripts"   { "<id>": { runAt, world, lib, enabled, draft, site } }
//                        site: where a FILE runs, when it is not what its name says (set in its
//                        header or in the options page).
//                        The files are found by themselves (syncDisk). A file says everything itself:
//                        its name gives the domain, its header the rest. Only its on/off state is
//                        really kept here; the other fields are a copy of what the file says.
//                        site: where a file runs, when its header says more than its name.
//   "config:diskRoot"  the scripts folder, an absolute path typed by the user (an extension
//                      cannot know the user's home directory)
//   "config:dark"      { "<host>": level } dark mode chosen in the toolbar popup
//   "script:<id>"      source code of an internal script
//   "previous:<domain>" { scripts: { "<id>": { opt, code } } } of a site before an AI session
//   "values:<domain>"  values stored by the scripts (flexMonkey.setValue)
//
// When a tab starts loading a URL (webNavigation.onBeforeNavigate, before the request leaves):
// look for the files of that host, rebuild the scripts of that host only (a file is read again
// through file://, which needs "Allow access to file URLs") and give them to Chrome
// (userScripts.update). Chrome then injects them itself at their runAt.
//
// SECURITY RULES of this file:
//   - Every lookup keyed by a host name uses Object.hasOwn(): a host is attacker-chosen (any page
//     can navigate a tab to https://constructor/), and `in` / obj[host] would reach
//     Object.prototype.
//   - A site is always checked with isSite() (lib/flexMonkey-header.js), and a script name against NAME_RE, before it is
//     stored or used in a file path (see parseId).
//   - Page-reachable input is limited to: the URL of a navigation; during an AI session, the signed
//     scripts dropped in that site; and what a user script chooses to store. Messages are
//     accepted from the extension's own pages (onMessage) and from the user scripts
//     (onUserScriptMessage), where the domain comes from Chrome (sender.url), never from the
//     message.
//
// Problems are shown as a red badge on the extension icon (hover for details).

const PACKED_LIBS = ["lib/jquery.min.js"];
const SCRIPTS_KEY = "config:scripts";
const ROOT_KEY = "config:diskRoot";
const DARK_KEY = "config:dark";
const RUN_AT = ["document_start", "document_end", "document_idle"];
// Names of the internal scripts. Files may have any name without "/", "\" or control character.
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const FILE_RE = /^(?!\.)[^/\\\x00-\x1f]{1,120}$/;
const BAD_NAME = "bad script name: lower case letters, digits, - and _ (64 at most)";
const internalId = (host, name) => "internal:" + host + "/" + (name || "main");
// On Windows, a file named after a device (nul.js, con.example.com.js...) is that device.
const DEVICE_RE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const onWindows = /Windows/.test(navigator.userAgent);
const fileHost = (host) => isHostName(host) && !(onWindows && DEVICE_RE.test(host));

// { source, host, name, file } of an id, or null if it is not a valid one.
// file: path in the scripts folder, as a list.
function parseId(id) {
  if (typeof id !== "string") return null;
  let m;
  if ((m = /^internal:([^/]+)\/([^/]+)$/.exec(id))) {
    return isSite(m[1]) && NAME_RE.test(m[2]) ? { source: "internal", host: m[1], name: m[2] } : null;
  }
  if ((m = /^disk:([^/]+)\/([^/]+)\.js$/.exec(id))) {
    return fileHost(m[1]) && FILE_RE.test(m[2]) && !(onWindows && DEVICE_RE.test(m[2])) ? { source: "disk", host: m[1], name: m[2], file: [m[1], m[2] + ".js"] } : null;
  }
  if ((m = /^disk:([^/]+)\.js$/.exec(id))) {
    return fileHost(m[1]) ? { source: "disk", host: m[1], name: "main", file: [m[1] + ".js"] } : null;
  }
  return null;
}

const scriptKey = (id) => "script:" + id;
const valuesKey = (domain) => "values:" + domain;
async function stored(key, def) {
  const v = (await chrome.storage.local.get(key))[key];
  return v === undefined ? def : v;
}

// ---- configuration ----

// A stored script entry, with every field explicit and valid.
function normalize(opt) {
  opt = opt && typeof opt === "object" ? opt : {};
  return {
    runAt: RUN_AT.includes(opt.runAt) ? opt.runAt : "document_idle",
    world: opt.world === "MAIN" ? "MAIN" : "USER_SCRIPT",
    lib: Array.isArray(opt.lib) ? opt.lib.filter((f) => PACKED_LIBS.includes(f)) : [],
    enabled: opt.enabled !== false,
    draft: opt.draft === true, // only a label: saved like any script, but not the final version
    ...(isSite(opt.site) ? { site: opt.site } : {}), // file: where its header says it runs
    ...(opt.broken === true ? { broken: true } : {}), // file which cannot be used (see the error)
    ...(opt.missing === true ? { missing: true } : {}), // file which is not there (now): not shown
  };
}

let SCRIPTS = null; // cache of "config:scripts" (this service worker is the only writer)
async function getScripts() {
  if (SCRIPTS) return SCRIPTS;
  const d = await stored(SCRIPTS_KEY, {});
  SCRIPTS = d && typeof d === "object" && !Array.isArray(d) ? d : {};
  return SCRIPTS;
}
async function saveScripts(d) {
  await chrome.storage.local.set({ [SCRIPTS_KEY]: d });
  SCRIPTS = d;
}
// The entry of the script `id`, or null if there is none.
async function scriptOpt(id) {
  const d = await getScripts();
  return parseId(id) && Object.hasOwn(d, id) ? normalize(d[id]) : null;
}
// Ids of the scripts of `host`, by name. The files which are not there now: only if asked.
async function idsOf(host, withMissing) {
  const all = await getScripts();
  const ids = Object.keys(all).filter((id) => (parseId(id) || {}).host === host && (withMissing || !normalize(all[id]).missing));
  const key = (id) => parseId(id).name + " " + id;
  return ids.sort((a, b) => (key(a) < key(b) ? -1 : 1));
}
// The site where a script runs.
const runsOn = (id, opt) => (opt && opt.site) || (parseId(id) || {}).host;
// Ids of the scripts which run on an address: its own, and those of the patterns which cover it.
async function idsFor(address) {
  const all = await getScripts();
  const ids = Object.keys(all).filter((id) => parseId(id) && siteCovers(runsOn(id, normalize(all[id])), address) && !normalize(all[id]).missing);
  const key = (id) => parseId(id).name + " " + id;
  return ids.sort((a, b) => (key(a) < key(b) ? -1 : 1));
}
// What the pages show of a script.
async function describe(id) {
  const { source, name, file } = parseId(id);
  const opt = await scriptOpt(id);
  const host = runsOn(id, opt);
  return { id, source, name, file: file ? file.join("/") : null, ...opt, host, site: siteLabel(host) };
}

function setStatus(err) {
  chrome.action.setBadgeText({ text: err ? "ERR" : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#c00" });
  chrome.action.setTitle({ title: "flexMonkey" + (err ? "\n" + err : "") });
  if (err) console.error("[flexMonkey]", err);
}

async function readUrl(url) {
  let r;
  try {
    r = await fetch(url, { cache: "no-store" });
  } catch (e) {
    throw new Error("cannot read " + decodeURI(url));
  }
  if (!r.ok && r.status !== 0) throw new Error(`cannot read ${decodeURI(url)}: HTTP ${r.status}`);
  return r.text();
}

// file:// URL of a file in the scripts folder ("" as last part: a folder). Accepts "/home/me/dir", "/Users/me/My Dir" and
// "C:\Users\me\dir".
function diskUrl(root, ...file) {
  let p = String(root || "").trim().replace(/\\/g, "/");
  if (!p) throw new Error("the scripts folder is not set (flexMonkey options)");
  if (/^[A-Za-z]:\//.test(p)) p = "/" + p;
  if (!p.startsWith("/")) throw new Error("the scripts folder must be an absolute path");
  const parts = p.split("/").filter((s) => s !== "");
  if (parts.includes("..") || parts.includes(".")) throw new Error("the scripts folder must not contain . or ..");
  const enc = parts.map((s) => (/^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s)));
  return "file:///" + enc.join("/") + "/" + file.map(encodeURIComponent).join("/");
}
async function readFile(id) {
  const p = parseId(id);
  if (!p || !p.file) throw new Error("not a file: " + id);
  return readUrl(diskUrl(await stored(ROOT_KEY, ""), ...p.file));
}

// ---- files of the scripts folder ----
// Chrome answers file:///some/folder/ with a page listing it. Only the scripts folder and its
// <host> sub-folders are ever listed.

// { name, dir } entries of a folder, or null if it cannot be listed.
async function listDir(...path) {
  let text;
  try {
    text = await readUrl(diskUrl(await stored(ROOT_KEY, ""), ...path, ""));
  } catch (e) {
    return null;
  }
  const out = [];
  for (const m of text.matchAll(/addRow\(("(?:[^"\\]|\\.)*"),"(?:[^"\\]|\\.)*",(\d)/g)) {
    try {
      out.push({ name: JSON.parse(m[1]), dir: m[2] === "1" });
    } catch (e) {}
  }
  return out;
}
// Makes the entries of `host` match its files. Returns { errors, code: { id: text } }.
async function syncDisk(host) {
  const result = { errors: [], code: {} };
  if (!fileHost(host) || !(await stored(ROOT_KEY, ""))) return result;
  const known = await getScripts();
  const before = (await idsOf(host)).filter((id) => parseId(id).source === "disk"); // seen last time
  const direct = "disk:" + host + ".js";
  const [folder, directCode] = await Promise.all([listDir(host), readFile(direct).catch(() => null)]);
  const ids = (folder || [])
    .filter((f) => !f.dir && f.name.endsWith(".js"))
    .map((f) => "disk:" + host + "/" + f.name)
    .filter(parseId);
  if (directCode !== null) ids.push(direct);
  let gone = before.filter((id) => !ids.includes(id));
  if (gone.length) {
    const root = await listDir();
    if (!root) throw new Error("cannot read the scripts folder"); // not "the files were removed"
    if (gone.includes(direct) && root.some((f) => f.name === host + ".js")) ids.push(direct); // unreadable
    gone = before.filter((id) => !ids.includes(id));
  }
  const next = { ...known };
  // Files which disappeared: first, so that they do not run in the page being loaded. Their entry
  // stays: an editor or a sync tool may put the file back, and what was off must stay off.
  for (const id of gone) next[id] = { ...normalize(known[id]), missing: true };
  if (gone.length && chrome.userScripts) await unregister(...gone);
  await Promise.all(
    ids.map(async (id) => {
      const old = Object.hasOwn(known, id) ? normalize(known[id]) : normalize({});
      try {
        const code = id === direct && directCode !== null ? directCode : await readFile(id);
        const h = parseHeader(code);
        if (h && h.errors.length) throw new Error("header: " + h.errors.join("; "));
        if (h && h.site && !isSite(h.site)) throw new Error(`header: @site is not an address: ${h.site}`);
        // The name fixes the domain; the header may only be more precise.
        if (h && h.site && !siteWithin(h.site, host)) {
          throw new Error(`header: @site ${siteLabel(h.site)} is outside of ${siteLabel(host)}, the name of the file or folder`);
        }
        next[id] = normalize({ ...(h ? h.opt : {}), site: h && h.site !== host ? h.site : undefined, enabled: old.enabled });
        result.code[id] = code;
      } catch (e) {
        result.errors.push(parseId(id).file.join("/") + ": " + (e.message || e));
        next[id] = { ...old, broken: true, missing: false };
      }
    })
  );
  if (JSON.stringify(next) !== JSON.stringify(known)) await saveScripts(next);
  // What changed is applied at once, wherever the script runs or ran: the options page must never
  // show an address (or a setting) which is not the real one.
  const changed = ids.filter((id) => JSON.stringify(next[id]) !== JSON.stringify(known[id]));
  if (changed.length && chrome.userScripts) result.errors.push(...(await registerScripts(changed, result.code)));
  return result;
}
// Hosts named by the files and folders of a listing of the scripts folder.
const listedHosts = (root) =>
  root.map((f) => (f.dir ? f.name : f.name.endsWith(".js") ? f.name.slice(0, -3) : "")).filter(fileHost);
// What looks like a script but whose name is not an address: said in the options page.
const ignoredFiles = (root) =>
  root.filter((f) => f.name[0] !== "." && (f.dir ? /[.+]/.test(f.name) && !fileHost(f.name) : f.name.endsWith(".js") && !fileHost(f.name.slice(0, -3)))).map((f) => f.name + (f.dir ? "/" : ""));
// syncDisk() for all the names which may hold a script for an address: its host and the domains above.
async function syncFor(address) {
  const result = { errors: [], code: {} };
  if (!(await stored(ROOT_KEY, ""))) return result;
  const root = await listDir();
  const all = await getScripts();
  const known = Object.keys(all).filter((id) => id.startsWith("disk:") && parseId(id) && !normalize(all[id]).missing).map((id) => parseId(id).host);
  const names = (list) => [...new Set(list)].filter((name) => siteWithin(address, name));
  if (!root) {
    if (names(known).length) throw new Error("cannot read the scripts folder");
    return result;
  }
  for (const name of names([...known, ...listedHosts(root)])) {
    const r = await syncDisk(name);
    result.errors.push(...r.errors);
    Object.assign(result.code, r.code);
  }
  return result;
}
// No scripts folder (never set, or disabled): its scripts do not run. Like files which disappeared:
// their switches are kept, in case the folder comes back.
async function forgetFolder() {
  const all = await getScripts();
  const gone = Object.keys(all).filter((id) => (parseId(id) || {}).source === "disk" && !normalize(all[id]).missing);
  if (!gone.length) return;
  // First out of Chrome, then said to be gone: if it stops midway, the next call does it again.
  if (chrome.userScripts) await unregister(...gone);
  await saveScripts({ ...all, ...Object.fromEntries(gone.map((id) => [id, { ...normalize(all[id]), missing: true }])) });
}
// The same for every site which has a file or a folder, or had one.
async function syncAllDisk() {
  const hosts = new Set();
  if (!(await stored(ROOT_KEY, ""))) {
    await forgetFolder();
    return [];
  }
  const root = await listDir();
  if (!root) {
    // The options page always says it (folderUnreadable in getConfig). The badge of the toolbar icon
    // only if scripts are expected in the folder.
    const all = Object.entries(await getScripts());
    const used = all.some(([id, opt]) => id.startsWith("disk:") && normalize(opt).enabled && !normalize(opt).missing);
    return used ? ["cannot read the scripts folder: the scripts which are files may not run"] : [];
  }
  for (const site of listedHosts(root)) hosts.add(site);
  for (const id of Object.keys(await getScripts())) {
    const p = parseId(id);
    if (p && p.source === "disk") hosts.add(p.host);
  }
  const errors = [];
  for (const host of hosts) {
    try {
      errors.push(...(await syncDisk(host)).errors);
    } catch (e) {
      errors.push(host + ": " + (e.message || e));
    }
  }
  return errors;
}

// Packed lib files never change while the extension runs: read them once.
const libCache = new Map();
async function readLib(f) {
  if (!libCache.has(f)) libCache.set(f, await readUrl(chrome.runtime.getURL(f)));
  return libCache.get(f);
}

async function readValues(domain) {
  const v = await stored(valuesKey(domain), {});
  return v && typeof v === "object" ? v : {};
}

// ---- site scripts ----

// Builds the registration of one script: the current values of its site, the flexMonkey API, packed
// libs, then the script itself (from the extension storage or fresh from disk).
async function buildScript(id, diskCode) {
  const opt = await scriptOpt(id);
  if (!opt) throw new Error("unknown script: " + id);
  const { source, name, file } = parseId(id);
  const domain = runsOn(id, opt);
  // Values belong to the address of the page: for a pattern, or a site in http
  // seen in https, they are only known in the page (ready).
  // JSON.parse of a string literal: stored keys such as "__proto__" stay plain data.
  const values = {
    code: `globalThis.__flexMonkeyValues = location.protocol === "${domain.startsWith("http+") ? "http" : "https"}:" ? JSON.parse(${JSON.stringify(
      JSON.stringify(isAddress(domain) ? await readValues(domain) : {})
    )}) : {};`,
  };
  const api = { code: (await readLib("lib/flexMonkey-dark.js")) + "\n" + (await readLib("lib/flexMonkey-api.js")) };
  const libs = await Promise.all(opt.lib.map(async (f) => ({ code: await readLib(f) })));
  const code = source === "internal" ? await stored(scriptKey(id), "") : diskCode ?? (await readFile(id));
  const site = { code: String(code) + "\n//# sourceURL=flexMonkey/" + encodeURI(file ? file.join("/") : `${domain}/${name}.internal.js`) };
  return {
    id,
    matches: siteMatches(domain),
    runAt: opt.runAt,
    world: opt.world,
    // The flexMonkey API (values) needs the extension messaging, which only exists in the
    // USER_SCRIPT world: MAIN-world scripts get the libs and the site script only.
    js: opt.world === "MAIN" ? [...libs, site] : [values, api, ...libs, site],
  };
}

function requireUserScripts() {
  if (!chrome.userScripts) {
    throw new Error("userScripts unavailable: enable 'Allow User Scripts' in the extension details");
  }
}

async function unregister(...ids) {
  const found = (await chrome.userScripts.getScripts({ ids })).map((s) => s.id);
  if (found.length) await chrome.userScripts.unregister({ ids: found });
}
// Lets the scripts send messages (flexMonkey.setValue) to this service worker. Needed before the
// first registration; once per service worker life is enough.
let worldReady = false;
async function prepareWorld() {
  if (!worldReady) await chrome.userScripts.configureWorld({ messaging: true });
  worldReady = true;
}
// (Re)builds and registers scripts, all in one go: on a navigation, the page is already loading.
// The disabled or broken ones are only unregistered. Returns the errors, one text per script.
async function registerScripts(ids, diskCode = {}) {
  requireUserScripts();
  const errors = [];
  const built = await Promise.all(
    ids.map(async (id) => {
      const opt = await scriptOpt(id);
      if (!opt || !opt.enabled || opt.broken || opt.missing) return null;
      try {
        return await buildScript(id, diskCode[id]);
      } catch (e) {
        errors.push(e.message || String(e));
        return null;
      }
    })
  );
  const scripts = built.filter(Boolean);
  const wanted = new Set(scripts.map((s) => s.id));
  const present = ids.length ? (await chrome.userScripts.getScripts({ ids })).map((s) => s.id) : [];
  const off = present.filter((id) => !wanted.has(id));
  const update = scripts.filter((s) => present.includes(s.id));
  const add = scripts.filter((s) => !present.includes(s.id));
  if (scripts.length) await prepareWorld();
  if (off.length) await chrome.userScripts.unregister({ ids: off });
  if (add.length) await chrome.userScripts.register(add);
  if (update.length) await chrome.userScripts.update(update);
  return errors;
}
async function registerScript(id) {
  const errors = await registerScripts([id]);
  if (errors.length) throw new Error(errors[0]);
}

// Registers everything from the stored configuration. A script which cannot be built (missing
// file, folder not set) does not prevent the others: its error is reported at the end.
async function registerAll() {
  requireUserScripts();
  await prepareWorld();
  const errors = await syncAllDisk();
  const old = await chrome.userScripts.getScripts();
  if (old.length) await chrome.userScripts.unregister({ ids: old.map((s) => s.id) });
  const scripts = [];
  for (const id of Object.keys(await getScripts()).filter(parseId).sort()) {
    const opt = await scriptOpt(id);
    if (!opt.enabled || opt.broken || opt.missing) continue;
    try {
      scripts.push(await buildScript(id));
    } catch (e) {
      errors.push(e.message || String(e));
    }
  }
  scripts.push(...(await buildDarkScripts()));
  await configureAiWorld();
  for (const host of Object.keys(await aiSessions())) scripts.push(await buildAiScript(host));
  if (scripts.length) await chrome.userScripts.register(scripts);
  if (errors.length) throw new Error(errors.join("\n"));
}

// A tab starts loading `url`: rebuild the scripts of its host only (fresh values, fresh files).
async function onNavigation(url) {
  const host = siteOfUrl(url);
  if (!host) return;
  const { errors, code } = await syncFor(host);
  const ids = await idsFor(host);
  if (ids.length) errors.push(...(await registerScripts(ids, code)));
  if (chrome.userScripts && !(await aiUntil(host))) await unregister(aiId(host));
  if (errors.length) throw new Error(errors.join("\n"));
}

// ---- dark mode from the popup menu (any site) ----
// The implementation is lib/flexMonkey-dark.js (also used by site scripts via flexMonkey.dark()):
// imported here only for its list of levels, and injected as text into pages.
// The menu choice per host is kept in "config:dark" until switched off, and injected as its own
// user script ("dark:<host>", document_start: no white flash).
import "./lib/flexMonkey-dark.js";
const DARK_LEVELS = globalThis.flexMonkeyDarkLevels;
const isDarkLevel = (level) => typeof level === "string" && Object.hasOwn(DARK_LEVELS, level);

async function darkCode(level) {
  return (await readLib("lib/flexMonkey-dark.js")) + `\nflexMonkeyDark(${JSON.stringify(level)});`;
}
async function darkChoices() {
  const c = await stored(DARK_KEY, {});
  return c && typeof c === "object" ? c : {};
}
async function darkLevel(host) {
  const c = await darkChoices();
  return Object.hasOwn(c, host) && isDarkLevel(c[host]) ? c[host] : "off";
}
const darkId = (host) => "dark:" + host;
async function buildDarkScript(host, level) {
  return {
    id: darkId(host),
    matches: addressMatches(host),
    runAt: "document_start",
    world: "USER_SCRIPT",
    js: [{ code: await darkCode(level) }],
  };
}
async function buildDarkScripts() {
  const out = [];
  for (const [host, level] of Object.entries(await darkChoices())) {
    if (isAddress(host) && isDarkLevel(level)) out.push(await buildDarkScript(host, level));
  }
  return out;
}

// Popup choice for `host`: remember it, update the registration, apply it to the open tab now.
async function setDark(host, level, tabId) {
  if (!isAddress(host) || !(level === "off" || isDarkLevel(level))) {
    throw new Error("setDark: bad host or level");
  }
  requireUserScripts();
  const choices = await darkChoices();
  if (level === "off") delete choices[host];
  else choices[host] = level;
  await chrome.storage.local.set({ [DARK_KEY]: choices });
  await unregister(darkId(host));
  if (level !== "off") await chrome.userScripts.register([await buildDarkScript(host, level)]);
  if (typeof tabId === "number") {
    await chrome.userScripts.execute({ target: { tabId }, js: [{ code: await darkCode(level) }] });
  }
}

// ---- AI sessions ----
// The user allows, for ONE site and ONE hour, an AI assistant driving the browser to import
// scripts by itself (popup). A random key is created for that session and given to the user, who
// pastes it in the chat of the assistant. The assistant signs each script OUTSIDE of any web page
// and drops script + signature in the page of the site, where lib/flexMonkey-ai.js (injected in
// that site only, during that hour only) picks them up.
// The page is hostile ground: it, or any third-party code in it, sees and can block the drop, or
// fake the answer. It cannot make a valid signature: it never sees the key. Nor can it replay an
// older signed version: the number n must grow.
//   signature = HMAC-SHA256(key as text, "flexMonkey-import-v1\n<site>\n<n>\n<script>"), in hex
//   (script: line ends as \n, no white space around)
// Kept in chrome.storage.session: { "<host>": { end, key, n } }, forgotten when the browser closes,
// out of reach of the user scripts.
import "./lib/flexMonkey-header.js";
const AI_KEY = "ai:sessions";
const AI_DURATION = 60 * 60 * 1000;
// The listener has its own JavaScript world, the only one allowed to compile text (to report syntax
// errors). Chrome does not tell which world sent a message: aiImport() relies on the site and on
// the open session only.
const AI_WORLD = "flexMonkeyAi";
const configureAiWorld = () =>
  chrome.userScripts.configureWorld({ worldId: AI_WORLD, messaging: true, csp: "script-src 'unsafe-eval'" });
const aiId = (host) => "ai:" + host;
const previousKey = (domain) => "previous:" + domain;
// Open sessions only.
async function aiSessions() {
  const s = (await chrome.storage.session.get(AI_KEY))[AI_KEY] || {};
  return Object.fromEntries(Object.entries(s).filter(([h, x]) => isAddress(h) && x && x.end > Date.now()));
}
// End time of the session of `host`, or 0.
async function aiUntil(host) {
  const s = await aiSessions();
  return Object.hasOwn(s, host) ? s[host].end : 0;
}
async function buildAiScript(host) {
  return {
    id: aiId(host),
    matches: addressMatches(host),
    runAt: "document_start",
    world: "USER_SCRIPT",
    worldId: AI_WORLD,
    js: [{ code: await readLib("lib/flexMonkey-ai.js") }],
  };
}
// { "<id>": { opt, code } }: the internal scripts of a site. An AI session never touches the files.
async function siteScripts(host) {
  const out = {};
  for (const id of await idsOf(host)) {
    if (parseId(id).source === "internal") out[id] = { opt: await scriptOpt(id), code: String(await stored(scriptKey(id), "")) };
  }
  return out;
}
// The same before the last AI session, or null if there was none.
async function previousScripts(host) {
  const p = await stored(previousKey(host));
  return p ? p.scripts : null;
}
// Sites with something to go back to: a script which existed before the last AI session was changed
// or removed since. (A script which was only added can simply be removed.)
async function restorableSites() {
  const out = [];
  for (const key of Object.keys(await chrome.storage.local.get(null))) {
    const host = key.startsWith("previous:") ? key.slice(9) : "";
    if (!isSite(host)) continue;
    const now = await siteScripts(host);
    const changed = ([id, x]) => !Object.hasOwn(now, id) || now[id].code !== x.code;
    if (Object.entries((await previousScripts(host)) || {}).some(changed)) out.push(host);
  }
  return out;
}
async function startAi(host, tabId) {
  if (!isAddress(host)) throw new Error("bad host");
  requireUserScripts();
  // What to go back to. A new session keeps the oldest version while a script is not finished.
  const now = await siteScripts(host);
  if (!(await previousScripts(host)) || !Object.values(now).some((x) => x.opt.draft)) {
    await chrome.storage.local.set({ [previousKey(host)]: { scripts: now } });
  }
  const key = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const session = { end: Date.now() + AI_DURATION, key, n: 0 };
  await chrome.storage.session.set({ [AI_KEY]: { ...(await aiSessions()), [host]: session } });
  await configureAiWorld();
  await unregister(aiId(host));
  const script = await buildAiScript(host);
  await chrome.userScripts.register([script]);
  if (typeof tabId === "number") await chrome.userScripts.execute({ target: { tabId }, js: script.js, worldId: AI_WORLD });
}
async function stopAi(host) {
  const s = await aiSessions();
  delete s[host];
  await chrome.storage.session.set({ [AI_KEY]: s });
  await unregister(aiId(host));
}
async function validSignature(key, sig, text) {
  if (typeof sig !== "string" || !/^[0-9a-f]{64}$/.test(sig)) return false;
  const utf8 = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", utf8.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = Uint8Array.from(sig.match(/../g), (x) => parseInt(x, 16));
  return crypto.subtle.verify("HMAC", k, bytes, utf8.encode(text));
}
// A script received during a session. Returns the answer for the AI, in one line.
async function aiImport(domain, { n, sig, code: received }) {
  const sessions = await aiSessions();
  if (!Object.hasOwn(sessions, domain)) return "error: no open AI session for " + siteLabel(domain) + ": ask the user to open one in the flexMonkey menu";
  const session = sessions[domain];
  if (typeof received !== "string" || !Number.isSafeInteger(n)) return "error: expected { n: integer, sig: string, code: string }";
  const code = received.replace(/\r\n?/g, "\n").trim();
  if (!(await validSignature(session.key, sig, ["flexMonkey-import-v1", siteLabel(domain), n, code].join("\n")))) {
    return "error: bad signature (wrong key, site or n, or the script is not exactly the signed one)";
  }
  // One by one: the page cannot skip a version and keep an older one.
  if (n !== session.n + 1) return `error: n must be ${session.n + 1}`;
  await chrome.storage.session.set({ [AI_KEY]: { ...sessions, [domain]: { ...session, n } } });
  const h = parseHeader(code);
  if (!h) return "error: the script has no flexMonkey header (see SCRIPTS.md)";
  if (h.errors.length) return "error: header: " + h.errors.join("; ");
  if (h.site !== domain) return `error: @site is "${siteLabel(h.site)}", but this session is for ${siteLabel(domain)} only`;
  if (!h.name) return "error: @name is missing in the header";
  const id = internalId(domain, h.name);
  const old = await scriptOpt(id);
  const enabled = !old || old.enabled; // what the user switched off stays off
  const what = (old ? "replaced the existing one" : "added") + (enabled ? "" : ", which the user has switched off");
  try {
    // For a way back: what this session added, and what the user made since it began.
    const p = await stored(previousKey(domain), { scripts: {} });
    const added = p.added || [];
    if (!old) p.added = [...added, id];
    else if (!added.includes(id) && !Object.hasOwn(p.scripts, id)) p.scripts[id] = { opt: old, code: String(await stored(scriptKey(id), "")) };
    await chrome.storage.local.set({ [previousKey(domain)]: p });
    await pageHandlers.importScript({ domain, name: h.name, opt: { ...h.opt, enabled }, code });
  } catch (e) {
    return "error: " + (e.message || e);
  }
  if (h.opt.draft) return `ok: draft of ${h.name} saved (${what}), reload the page to run it`;
  await stopAi(domain);
  return `ok: final version of ${h.name} saved (${what}) and AI session closed, reload the page to run it`;
}

// ---- messages from the user scripts ----
// getAll (fresh values at page start), setValue, deleteValue, batch, compareAndSet. The domain comes
// from Chrome (sender.url), not from the message, so a script can only touch its own domain's values.
// Returns the values for getAll, { ok: true, ... } for a write once it is saved.
// A write is atomic: messages are handled one at a time (queue), and all the values of a domain are
// one entry of the storage, replaced in one go.
const sameJson = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a); // in any order: the storage does not keep the order of the keys
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]));
};
async function onScriptMessage(msg, sender) {
  const domain = siteOfUrl(sender.url);
  if (!domain) return;
  if (!msg || typeof msg !== "object") return;
  if (msg.flexMonkey === "aiImport") return await aiImport(domain, msg);
  if (!(await idsFor(domain)).length) return;
  if (msg.flexMonkey === "getAll") return await readValues(domain);
  const { key } = msg;
  const isBatch = msg.flexMonkey === "batch";
  if (!isBatch && typeof key !== "string") return;
  // Rebuilt as a null-prototype map: a key such as "__proto__" is stored as plain data.
  const values = Object.assign(Object.create(null), await readValues(domain));
  const answer = { ok: true };
  if (msg.flexMonkey === "setValue") values[key] = msg.value;
  else if (msg.flexMonkey === "deleteValue") delete values[key];
  else if (isBatch) {
    if (!Array.isArray(msg.set) || !Array.isArray(msg.delete)) return;
    if (!msg.set.every((e) => Array.isArray(e) && e.length === 2 && typeof e[0] === "string")) return;
    if (!msg.delete.every((k) => typeof k === "string")) return;
    for (const [k, v] of msg.set) values[k] = v;
    for (const k of msg.delete) delete values[k];
  } else if (msg.flexMonkey === "compareAndSet") {
    // Lists of 0 or 1 value: [] = no value.
    if (!Array.isArray(msg.expected) || !Array.isArray(msg.value)) return;
    const now = Object.hasOwn(values, key) ? [values[key]] : [];
    if (!sameJson(now, msg.expected)) return { ok: true, done: false, now };
    if (msg.value.length) values[key] = msg.value[0];
    else delete values[key];
    Object.assign(answer, { done: true, now: msg.value });
  } else return;
  await chrome.storage.local.set({ [valuesKey(domain)]: { ...values } });
  return answer;
}

// ---- messages from the extension's own pages (popup, options) ----
// Each handler returns the fields of the answer; the answer is { ok: true, ...fields } or
// { ok: false, error }.
const pageHandlers = {
  async getDark({ host }) {
    return { level: typeof host === "string" ? await darkLevel(host) : "off" };
  },
  async setDark({ host, level, tabId }) {
    await setDark(host, level, tabId);
  },
  async reload() {
    await registerAll();
  },
  async getConfig() {
    const errors = await syncAllDisk();
    const scripts = [];
    const hosts = new Set(Object.keys(await getScripts()).map((id) => (parseId(id) || {}).host).filter(Boolean));
    for (const host of [...hosts].sort()) for (const id of await idsOf(host, true)) scripts.push(await describe(id));
    const root = (await stored(ROOT_KEY, "")) ? await listDir() : [];
    const folderUnreadable = !root;
    const ignored = ignoredFiles(root || []);
    return { scripts, errors, folderUnreadable, ignored, restorable: await restorableSites(), diskRoot: await stored(ROOT_KEY, ""), libs: PACKED_LIBS, levels: Object.keys(DARK_LEVELS) };
  },
  async setDiskRoot({ path }) {
    if (typeof path !== "string") throw new Error("bad path");
    if (path.trim()) diskUrl(path, "x.js"); // throws if the path is not acceptable
    await chrome.storage.local.set({ [ROOT_KEY]: path.trim() });
    await registerAll();
  },
  // Adds an empty internal script.
  async addScript({ host, name }) {
    if (!isSite(host)) throw new Error("bad site name");
    const id = internalId(host, name);
    if (!parseId(id)) throw new Error(BAD_NAME);
    if (await scriptOpt(id)) throw new Error("there is already an internal script of that name");
    await saveScripts({ ...(await getScripts()), [id]: normalize({}) });
    await registerScript(id);
  },
  // Changes the settings of an internal script.
  async setOptions({ id, opt }) {
    const old = await scriptOpt(id);
    if (!old) throw new Error("unknown script");
    if (parseId(id).source === "disk") throw new Error("the settings of a file are in its header");
    await saveScripts({ ...(await getScripts()), [id]: normalize({ ...old, ...opt }) });
    await registerScript(id);
  },
  // Removes an internal script, or forgets a file which is not there any more. The values stored by
  // the scripts of the site are kept.
  async removeScript({ id }) {
    const opt = await scriptOpt(id);
    if (!opt) throw new Error("unknown script");
    if (parseId(id).source === "disk" && !opt.missing) throw new Error("delete its file instead");
    // Removed, then made again by the user: not the AI's any more.
    const p = await stored(previousKey(parseId(id).host));
    if (p && p.added) await chrome.storage.local.set({ [previousKey(parseId(id).host)]: { ...p, added: p.added.filter((x) => x !== id) } });
    const d = { ...(await getScripts()) };
    delete d[id];
    await saveScripts(d);
    await chrome.storage.local.remove(scriptKey(id));
    if (chrome.userScripts) await unregister(id);
  },
  // Moves an internal script to another site.
  async setSite({ id, site }) {
    if (!(await scriptOpt(id))) throw new Error("unknown script");
    if (parseId(id).source === "disk") throw new Error("the address of a file is in its name and its header");
    if (!isSite(site)) throw new Error("not an address: " + site);
    return pageHandlers.renameScript({ id, name: parseId(id).name, site });
  },
  // Gives another name, and maybe another site, to an internal script.
  async renameScript({ id, name, site }) {
    const opt = await scriptOpt(id);
    if (!opt) throw new Error("unknown script");
    const { source, host } = parseId(id);
    if (source === "disk") throw new Error("rename its file instead");
    const to = internalId(site || host, name);
    if (!name || !parseId(to)) throw new Error(BAD_NAME);
    if (to === id) return;
    if (await scriptOpt(to)) throw new Error(`${siteLabel(site || host)} already has an internal script named ${name}`);
    // The header follows, if it holds a name or a site.
    const inHeader = (text, key, value) => {
      const h = findHeader(text);
      if (!h) return text;
      const line = new RegExp(`^([^\\S\\n]*//[^\\S\\n]*@${key}[^\\S\\n]+)[^\\r\\n]*`, "m");
      return text.slice(0, h.start) + text.slice(h.start, h.end).replace(line, (all, start) => start + value) + text.slice(h.end);
    };
    const code = inHeader(inHeader(String(await stored(scriptKey(id), "")), "name", name), "site", siteLabel(site || host));
    const d = { ...(await getScripts()), [to]: opt };
    delete d[id];
    await chrome.storage.local.set({ [scriptKey(to)]: code });
    await saveScripts(d);
    await chrome.storage.local.remove(scriptKey(id));
    const errors = await registerScripts([id, to]);
    if (errors.length) throw new Error(errors[0]);
  },
  // Source code of a script, from the extension or fresh from its file.
  async getCode({ id }) {
    if (!(await scriptOpt(id))) throw new Error("unknown script");
    return { code: parseId(id).source === "disk" ? await readFile(id) : String(await stored(scriptKey(id), "")) };
  },
  // State of one host, for the popup.
  async getSite({ host }) {
    if (!isAddress(host)) throw new Error("bad host");
    const { errors } = await syncFor(host);
    const scripts = [];
    for (const id of await idsFor(host)) scripts.push(await describe(id));
    return { scripts, errors, aiUntil: await aiUntil(host) };
  },
  async startAi({ host, tabId }) {
    await startAi(host, tabId);
  },
  // The key of an open session, for the user's clipboard.
  async getAiKey({ host }) {
    const s = await aiSessions();
    if (typeof host !== "string" || !Object.hasOwn(s, host)) throw new Error("no open AI session for this site");
    return { key: s[host].key, end: s[host].end };
  },
  async stopAi({ host }) {
    if (typeof host === "string") await stopAi(host);
  },
  // Back to the scripts of the site before the last AI session.
  async restorePrevious({ host }) {
    const known = isSite(host) ? await stored(previousKey(host)) : null;
    const previous = known && known.scripts;
    if (!previous) throw new Error("no previous version");
    await stopAi(host);
    // Only what the AI added: the user may have added others since.
    for (const id of known.added || []) {
      if (!Object.hasOwn(previous, id) && (await scriptOpt(id))) await pageHandlers.removeScript({ id });
    }
    for (const [id, { opt, code }] of Object.entries(previous)) {
      const p = parseId(id);
      if (!p || p.source !== "internal" || p.host !== host) continue;
      await chrome.storage.local.set({ [scriptKey(id)]: String(code) });
      await saveScripts({ ...(await getScripts()), [id]: normalize(opt) });
      await registerScript(id);
    }
    await chrome.storage.local.remove(previousKey(host));
  },
  async setEnabled({ id, enabled }) {
    const opt = await scriptOpt(id);
    if (!opt) throw new Error("unknown script");
    await saveScripts({ ...(await getScripts()), [id]: { ...opt, enabled: enabled === true } });
    await registerScript(id);
  },
  // Adds or replaces an internal script together with its settings.
  async importScript({ domain, name, opt, code }) {
    if (!isSite(domain)) throw new Error("bad site name");
    const id = internalId(domain, name);
    if (!parseId(id)) throw new Error(BAD_NAME);
    if (typeof code !== "string" || !code.trim()) throw new Error("the script is empty");
    await chrome.storage.local.set({ [scriptKey(id)]: code });
    await saveScripts({ ...(await getScripts()), [id]: normalize(opt) });
    await registerScript(id);
  },
  // Everything flexMonkey stores, for a backup file.
  async exportAll() {
    return { backup: { flexMonkey: "backup", format: 1, data: await chrome.storage.local.get(null) } };
  },
  // Merges a backup file: what it contains replaces the same entries, nothing else is removed
  // (stored values are merged key by key).
  async importBackup({ backup }) {
    const isMap = (o) => o !== null && typeof o === "object" && !Array.isArray(o);
    if (!isMap(backup) || backup.flexMonkey !== "backup" || backup.format !== 1 || !isMap(backup.data)) {
      throw new Error("not a flexMonkey backup file");
    }
    const data = backup.data;
    const own = (key) => (Object.hasOwn(data, key) && isMap(data[key]) ? data[key] : {});
    const scripts = { ...(await getScripts()) };
    const dark = await darkChoices();
    const write = {};
    let count = 0;
    const skipped = []; // names which are not valid: said, but the rest of the backup is still good
    for (const [id, opt] of Object.entries(own(SCRIPTS_KEY))) {
      const p = parseId(id);
      if (!p) {
        skipped.push(id);
        continue;
      }
      scripts[id] = normalize(opt); // of a file: only its switch, kept in case the file is or comes here
      if (p.source !== "internal") continue;
      count++;
      // Without its code in the file, the code already here is kept.
      if (Object.hasOwn(data, scriptKey(id))) write[scriptKey(id)] = String(data[scriptKey(id)]);
    }
    for (const key of Object.keys(backup.data)) {
      const d = key.startsWith("values:") ? key.slice(7) : "";
      if (!isSite(d)) continue;
      const values = Object.assign(Object.create(null), await readValues(d));
      for (const [k, v] of Object.entries(own(key))) values[k] = v;
      write[key] = { ...values };
    }
    for (const [h, level] of Object.entries(own(DARK_KEY))) {
      if (isAddress(h) && isDarkLevel(level)) dark[h] = level;
    }
    write[DARK_KEY] = dark;
    // Not the scripts folder: a file must not choose where code is read from.
    await chrome.storage.local.set(write);
    await saveScripts(scripts);
    const warnings = skipped.length ? ["not imported, bad script name: " + skipped.join(", ")] : [];
    try {
      await registerAll();
    } catch (e) {
      warnings.push(String((e && e.message) || e));
    }
    return { count, warning: warnings.join("\n") };
  },
};

// Serialized: navigations, value writes and configuration changes run one at a time, in arrival
// order (a setValue sent before an F5 is saved before that navigation reads the values).
let queue = Promise.resolve();
function enqueue(fn) {
  queue = queue
    .then(fn)
    .then(() => setStatus(null))
    .catch((e) => setStatus(String((e && e.message) || e)));
  return queue;
}

// Listeners at top level: they wake this service worker when needed.
chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (details.frameId === 0) enqueue(() => onNavigation(details.url));
});
chrome.runtime.onUserScriptMessage.addListener((msg, sender, sendResponse) => {
  // In the queue: a getAll sees every write sent before it. Always answer.
  let result;
  enqueue(async () => {
    try {
      result = await onScriptMessage(msg, sender);
    } catch (e) {
      const error = String((e && e.message) || e);
      if (msg && msg.flexMonkey === "aiImport") result = "error: " + error; // this one is answered with a text
      else if (msg && msg.flexMonkey !== "getAll") result = { ok: false, error };
      throw e; // also shown as the red ERR badge
    }
  }).then(() => sendResponse(result));
  return true; // the answer is asynchronous
});
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only the extension's own pages. (Web pages cannot reach this listener at all: the manifest
  // has no externally_connectable and no content script; user scripts use onUserScriptMessage.)
  const own = sender.id === chrome.runtime.id && typeof sender.url === "string" && sender.url.startsWith(chrome.runtime.getURL(""));
  if (!own || !msg || typeof msg !== "object" || typeof msg.flexMonkey !== "string") return;
  if (!Object.hasOwn(pageHandlers, msg.flexMonkey)) return;
  let result = { ok: false, error: "not done" };
  enqueue(async () => {
    try {
      result = { ok: true, ...((await pageHandlers[msg.flexMonkey](msg)) || {}) };
    } catch (e) {
      result = { ok: false, error: String((e && e.message) || e) };
      throw e; // also shown as the red ERR badge
    }
  }).then(() => sendResponse(result));
  return true; // the answer is asynchronous
});

chrome.runtime.onInstalled.addListener((details) =>
  enqueue(async () => {
    // Show the options page when there is something to set up: at first install, or when sites
    // use a disk script while the scripts folder is not set.
    // Not for a folder which the user disabled: its scripts are marked as missing.
    const usesDisk = Object.entries(await getScripts()).some(([id, opt]) => id.startsWith("disk:") && !normalize(opt).missing);
    if (details.reason === "install" || (usesDisk && !(await stored(ROOT_KEY, "")))) chrome.runtime.openOptionsPage();
    await registerAll();
  })
);
chrome.runtime.onStartup.addListener(() => enqueue(registerAll));

// Self-heal at every service worker start: if nothing is registered while something should be
// (e.g. the extension was installed BEFORE "Allow User Scripts" was enabled: onInstalled then
// failed), register now.
async function ensureRegistered() {
  requireUserScripts();
  const enabled = Object.values(await getScripts()).map(normalize).filter((o) => o.enabled && !o.broken && !o.missing);
  const wanted = enabled.length + Object.keys(await darkChoices()).length;
  if (wanted && (await chrome.userScripts.getScripts()).length === 0) await registerAll();
}
enqueue(ensureRegistered);
