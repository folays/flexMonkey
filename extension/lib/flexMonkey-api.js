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
//   flexMonkey.range(from, to, { reverse, limit })
//                                       -> sorted [[key, value], ...], from <= key < to; null = no bound
//   flexMonkey.range({ prefix, ... })   -> the keys which start with prefix
//   flexMonkey.batch({ set: { key: value }, delete: [key] })
//                                       -> all of it is saved, or nothing
//   flexMonkey.compareAndSet(key, expected, value)
//                                       -> true, or false (nothing written) if the saved value is
//                                          not `expected`; undefined = no value, on both sides
// The four functions which write return a promise: fulfilled once saved, rejected if it was not.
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
  const touched = new Map(); // key -> number of writes by this page (they win over the values received)
  const touch = (key) => touched.set(key, (touched.get(key) || 0) + 1);
  const has = (key) => Object.prototype.hasOwnProperty.call(values, key);
  const checkKey = (key) => {
    if (typeof key !== "string") throw new TypeError("flexMonkey: a key must be a string");
  };
  // Every write goes through here, after touch() on its `keys`. `set`: [[key, value]], so that any key
  // is plain data.
  async function write(keys, msg) {
    const mine = keys.map((k) => [k, touched.get(k)]);
    try {
      const r = await chrome.runtime.sendMessage(msg);
      if (!r || !r.ok) throw new Error("flexMonkey: not saved" + (r && r.error ? ": " + r.error : ""));
      return r;
    } catch (e) {
      await reread(mine);
      throw e;
    }
  }
  // After a failed write: the page takes the saved values again, except for a key written since.
  async function reread(mine) {
    let saved;
    try {
      saved = await chrome.runtime.sendMessage({ flexMonkey: "getAll" });
    } catch (e) {} // extension updated or removed: nothing to compare with
    if (!saved || typeof saved !== "object") return;
    for (const [k, n] of mine) {
      if (touched.get(k) !== n) continue;
      if (Object.hasOwn(saved, k)) values[k] = saved[k];
      else delete values[k];
    }
  }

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
      return has(key) ? copy(values[key]) : def;
    },
    // (Up to its first await, an async function runs at once: getValue sees the new value right after.)
    async setValue(key, value) {
      checkKey(key);
      const v = copy(value);
      touch(key);
      if (v === undefined) {
        // No value, as in compareAndSet.
        delete values[key];
        await write([key], { flexMonkey: "deleteValue", key });
        return;
      }
      values[key] = v;
      await write([key], { flexMonkey: "setValue", key, value: v });
    },
    async deleteValue(key) {
      checkKey(key);
      touch(key);
      delete values[key];
      await write([key], { flexMonkey: "deleteValue", key });
    },
    // Like getValue: what this page knows (the values at its load, then its own writes).
    range(from, to, opt) {
      const o = from !== null && typeof from === "object" ? from : { ...opt, from, to };
      for (const k of ["from", "to", "prefix"]) if (o[k] !== undefined && o[k] !== null) checkKey(o[k]);
      if (o.limit !== undefined && !(Number.isInteger(o.limit) && o.limit >= 0)) throw new TypeError("flexMonkey: limit must be a whole number");
      const keys = Object.keys(values)
        .filter((k) => (o.from ?? "") <= k && (o.to == null || k < o.to) && k.startsWith(o.prefix ?? ""))
        .sort(); // by UTF-16 code units, as < does
      if (o.reverse) keys.reverse();
      return keys.slice(0, o.limit).map((k) => [k, copy(values[k])]);
    },
    async batch({ set = {}, delete: del = [] }) {
      // Everything is checked before anything is changed.
      const put = Object.entries(set).map(([k, v]) => {
        const c = copy(v);
        if (c === undefined) throw new TypeError("flexMonkey: no value for " + k);
        return [k, c];
      });
      del = [...del];
      del.forEach(checkKey);
      const both = put.find(([k]) => del.includes(k));
      if (both) throw new TypeError("flexMonkey: set and deleted in the same batch: " + both[0]);
      for (const [k, v] of put) touch(k), (values[k] = v);
      for (const k of del) touch(k), delete values[k];
      await write([...put.map(([k]) => k), ...del], { flexMonkey: "batch", set: put, delete: del });
    },
    async compareAndSet(key, expected, value) {
      checkKey(key);
      const opt = (v) => (v === undefined ? [] : [copy(v)]); // [] = no value: a message cannot hold undefined
      touch(key);
      const mine = touched.get(key);
      const r = await write([key], { flexMonkey: "compareAndSet", key, expected: opt(expected), value: opt(value) });
      // This page now knows the saved value, whatever the result (unless it wrote again meanwhile).
      if (touched.get(key) === mine) {
        if (r.now.length) values[key] = r.now[0];
        else delete values[key];
      }
      return r.done;
    },
  };
})();
