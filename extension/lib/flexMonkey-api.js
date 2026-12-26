// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
// flexMonkey API for site scripts. Injected before every site script, in the isolated
// USER_SCRIPT world: the site's own JS cannot see `flexMonkey` nor the values.
//
// Values are persistent, per domain, private to the extension (chrome.storage.local): the site
// has no access to them.
//
//   await flexMonkey.ready              -> resolves once the values are FRESH (asked to the
//                                          extension at start; see below)
//   flexMonkey.getValue(key, default)   -> stored value (a copy), or default
//   flexMonkey.setValue(key, value)     -> value must be JSON-serializable; visible at once to
//                                          this page, saved by the extension for next loads
//   flexMonkey.deleteValue(key)
//   flexMonkey.dark(level, { background })
//                                       -> generic dark mode (lib/flexMonkey-dark.js, the same one
//                                          as the popup menu): "black" | "dark-gray" | "gray" | "off"
//
// Freshness: the values injected with the script (globalThis.__flexMonkeyValues) come from the
// registration, which may lag behind by one page load (Chrome cannot make the page wait for the
// registration update; with runAt document_start the margin is tiny). So at start we also ask
// the extension for the current values; its queue guarantees our previous writes are applied
// first. Read values after `await flexMonkey.ready` when they must be up to date.
(() => {
  // Several scripts of the site share this world: they share one API, hence the same values.
  // (hasOwn: an element of the page with id="flexMonkey" also answers to globalThis.flexMonkey.)
  if (Object.hasOwn(globalThis, "flexMonkey")) {
    if (globalThis.__flexMonkeyAdd) globalThis.__flexMonkeyAdd(globalThis.__flexMonkeyValues || {});
    delete globalThis.__flexMonkeyValues;
    return;
  }
  // A map without prototype: any key (even "__proto__") is plain data.
  const values = Object.assign(Object.create(null), globalThis.__flexMonkeyValues || {});
  delete globalThis.__flexMonkeyValues;
  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const touched = new Set(); // keys written by this page before the fresh values arrived

  // Values injected with another script of the page: a script for a pattern (*.example.com) comes
  // without any, and may be the first one.
  let isFresh = false;
  globalThis.__flexMonkeyAdd = (more) => {
    for (const [k, v] of Object.entries(more)) if (!isFresh && !touched.has(k) && !(k in values)) values[k] = v;
  };

  const ready = chrome.runtime
    .sendMessage({ flexMonkey: "getAll" })
    .then((fresh) => {
      if (!fresh || typeof fresh !== "object") return;
      isFresh = true;
      for (const k of Object.keys(values)) if (!touched.has(k)) delete values[k];
      for (const [k, v] of Object.entries(fresh)) if (!touched.has(k)) values[k] = v;
    })
    .catch((e) => console.error("[flexMonkey] cannot get fresh values:", e));

  globalThis.flexMonkey = {
    ready,
    dark(level, opt) {
      globalThis.flexMonkeyDark(level, opt);
    },
    getValue(key, def) {
      return Object.prototype.hasOwnProperty.call(values, key) ? copy(values[key]) : def;
    },
    setValue(key, value) {
      touched.add(key);
      values[key] = copy(value);
      chrome.runtime.sendMessage({ flexMonkey: "setValue", key, value: values[key] });
    },
    deleteValue(key) {
      touched.add(key);
      delete values[key];
      chrome.runtime.sendMessage({ flexMonkey: "deleteValue", key });
    },
  };
})();
