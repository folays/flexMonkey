// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
// Header of a script (documented in SCRIPTS.md):
//   // ==flexMonkey==
//   // @site    www.example.com        (or http://localhost:8080)
//   // @name    my-script
//   // @run-at  document_idle
//   // @world   USER_SCRIPT
//   // @jquery  off
//   // @status  final
//   // ==/flexMonkey==
// Returns null without a header (a misplaced one is an error), else { site, name, opt, errors }: opt only holds the settings that are
// present and valid. The header is a proposal: the page shows it before anything is saved, and the
// service worker validates it again.
const HEADER_START = /^\/\/\s*==flexMonkey==$/;
const HEADER_END = /^\/\/\s*==\/flexMonkey==/;
// Only at the top of the script: after comments, a "#!" line or "use strict" at most. Elsewhere (in a
// string, for example) it is not one. Reads each line once, whatever the script.
// Returns { start, end, body } or null.
globalThis.findHeader = function (code) {
  let start = -1;
  let body = 0;
  let inComment = false;
  for (let pos = 0, end; pos < code.length; pos = end) {
    end = code.indexOf("\n", pos) + 1 || code.length;
    const first = pos === 0 && code[0] === "\uFEFF" ? 1 : pos; // without the byte order mark
    const line = code.slice(first, end).trim();
    if (start >= 0) {
      if (HEADER_END.test(line)) return { start, end, body: code.slice(body, pos) };
      if (line && !line.startsWith("//")) return null;
    } else if (!inComment && HEADER_START.test(line)) {
      start = first;
      body = end;
    } else {
      // What is on this line besides block comments and "use strict"?
      let at = 0;
      for (;;) {
        if (inComment) {
          const close = line.indexOf("*/", at);
          if (close < 0) break;
          inComment = false;
          at = close + 2;
        } else if (/\s/.test(line[at] || "")) at++;
        else if (line.startsWith("/*", at)) {
          inComment = true;
          at += 2;
        } else if (line.startsWith('"use strict"', at) || line.startsWith("'use strict'", at)) {
          at += 12;
          while (/\s/.test(line[at] || "")) at++;
          if (line[at] === ";") at++;
          else if (at < line.length && line[at] !== "/") return null; // part of an expression
        } else break;
      }
      const left = inComment ? "" : line.slice(at);
      if (HEADER_START.test(left)) return null; // it must have its own line
      if (left && !left.startsWith("//") && !(pos === 0 && left.startsWith("#!"))) return null;
    }
  }
  return null;
};
globalThis.parseHeader = function (code) {
  const found = globalThis.findHeader(code);
  if (!found) {
    // Never ignored in silence: its settings would not apply.
    const stray = /\/\/[^\S\n]*==flexMonkey==[^\S\n]*$/m.test(code);
    const why = "the ==flexMonkey== block must be at the top, before any code, on its own lines, and end with // ==/flexMonkey==";
    return stray ? { site: null, name: "", opt: {}, errors: [why] } : null;
  }
  const out = { site: null, name: "", opt: {}, errors: [] };
  const bad = (key, value) => out.errors.push(`@${key}: unexpected value "${value}"`);
  for (const line of found.body.split(/\r?\n/)) {
    const l = /^\/\/\s*@([\w-]+)(.*)$/.exec(line.trim());
    if (!l) continue;
    const key = l[1];
    const value = l[2].trim();
    if (key === "site") out.site = globalThis.siteOf(value);
    else if (key === "name") {
      if (/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value)) out.name = value;
      else bad(key, value);
    } else if (key === "run-at") {
      if (["document_start", "document_end", "document_idle"].includes(value)) out.opt.runAt = value;
      else bad(key, value);
    } else if (key === "world") {
      if (["USER_SCRIPT", "MAIN"].includes(value)) out.opt.world = value;
      else bad(key, value);
    } else if (key === "jquery") {
      if (value === "on" || value === "off") out.opt.lib = value === "on" ? ["lib/jquery.min.js"] : [];
      else bad(key, value);
    } else if (key === "status") {
      if (value === "draft" || value === "final") out.opt.draft = value === "draft";
      else bad(key, value);
    } else out.errors.push(`@${key}: unknown setting`);
  }
  return out;
};

// ---- sites ----
// A site is an address, scheme://host:port, or a pattern: "*." for the sub-domains (and the domain
// itself, as in Chrome's own patterns), ":*" for any port. Without a scheme: https. Without a port:
// the default one. A site in http also covers the same address in https (Chrome often switches to it by
// itself); a site in https never covers http, which anybody on the network can alter. In ids, keys and file names, where ":", "/" and "*" are not possible, "+" is used
// (it cannot be in a host name):
//   https://www.example.com       www.example.com
//   https://www.example.com:8443  www.example.com+8443
//   http://localhost:8080         http+localhost+8080
//   https://*.example.com         +.example.com
//   http://nas.example.com:*      http+nas.example.com+any
//   http://[fe80::1]:8080         http+[fe80--1]+8080
const HOST_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
// IPv6 addresses, with "-" for ":" (there is no other "-" in them), in the browser's own short form.
const shownHost = (host) => (host[0] === "[" ? host.replace(/-/g, ":") : host);
function isHost(host) {
  if (host[0] !== "[") return HOST_RE.test(host);
  try {
    return /^\[[0-9a-f-]+\]$/.test(host) && new URL(`http://${shownHost(host)}/`).hostname === shownHost(host);
  } catch (e) {
    return false;
  }
}
// { scheme, wild, host, port } of a site (port: "" = default, "any" or a number), or null.
function siteParts(site) {
  const m = typeof site === "string" ? /^(http\+)?(\+\.)?([^+]+)(?:\+(any|[1-9]\d{0,4}))?$/.exec(site) : null;
  if (!m || !isHost(m[3])) return null;
  const p = { scheme: m[1] ? "http" : "https", wild: !!m[2], host: m[3], port: m[4] || "" };
  // "*." needs a domain below: not a whole top-level domain, not an IP address.
  if (p.wild && !/\.(?=[^.]*[a-z])[^.]+$/.test(p.host)) return null;
  if (p.port !== "any" && +p.port > 65535) return null;
  if (p.port === (p.scheme === "http" ? "80" : "443")) return null; // one single form per address
  return p;
}
const siteFrom = (p) => (p.scheme === "http" ? "http+" : "") + (p.wild ? "+." : "") + p.host + (p.port ? "+" + p.port : "");
globalThis.isSite = (site) => !!siteParts(site);
// A plain host name (or IP address): the name of a file or folder of the scripts folder.
globalThis.isHostName = (site) => !!siteParts(site) && siteParts(site).host === site;
// Is this site the host `name`, or below it? Whatever the scheme and the port. A name without a dot
// (localhost, nas, but also com) only stands for itself.
globalThis.siteWithin = function (site, name) {
  const p = siteParts(site);
  return !!p && (p.host === name || (name.includes(".") && p.host.endsWith("." + name)));
};
// One precise address, not a pattern.
globalThis.isAddress = function (site) {
  const p = siteParts(site);
  return !!p && !p.wild && p.port !== "any";
};
// Address of a URL, or null (other schemes, IPv6 addresses...).
globalThis.siteOfUrl = function (url) {
  let u;
  try {
    u = new URL(url);
  } catch (e) {
    return null;
  }
  // "example.com." is example.com, for Chrome's patterns too.
  const host = u.hostname[0] === "[" ? u.hostname.replace(/:/g, "-") : u.hostname.replace(/\.$/, "");
  // A "+" in a host name must not be taken for ours (https://http+x/ is not http://x/).
  if ((u.protocol !== "https:" && u.protocol !== "http:") || !isHost(host)) return null;
  const site = siteFrom({ scheme: u.protocol.slice(0, -1), wild: false, host, port: u.port });
  const p = siteParts(site);
  return p && p.host === host ? site : null; // (a host named "http" with a port would read otherwise)
};
// Site of a typed address or pattern, or of a pasted URL. Not one: the text itself.
globalThis.siteOf = function (text) {
  const t = text.trim().toLowerCase();
  const m = /^(?:(https?):\/\/)?(\*\.)?(\[[0-9a-f:.]+\]|[^/?#:*]+)(:\*|:\d+)?(?:[/?#].*)?$/.exec(t);
  if (!m) return t;
  const base = siteParts(globalThis.siteOfUrl(`${m[1] || "https"}://${m[3]}${m[4] && m[4] !== ":*" ? m[4] : ""}/`));
  if (!base) return t;
  const site = siteFrom({ ...base, wild: !!m[2], port: m[4] === ":*" ? "any" : base.port });
  return (siteParts(site) || {}).host === base.host ? site : t;
};
// As shown to the user: https is not written.
globalThis.siteLabel = function (site) {
  const p = siteParts(site);
  if (!p) return String(site);
  return (p.scheme === "http" ? "http://" : "") + (p.wild ? "*." : "") + shownHost(p.host) + (p.port ? ":" + (p.port === "any" ? "*" : p.port) : "");
};
// The same in full, for the list of scripts: http covers https too.
globalThis.siteFull = (site) =>
  (site.startsWith("http+") ? "http(s)://" : "https://") + globalThis.siteLabel(site).replace("http://", "");
const defaultPort = (scheme) => (scheme === "http" ? "80" : "443");
// The same in separate fields, the port always written.
globalThis.siteFields = function (site) {
  const p = siteParts(site);
  return p && { scheme: p.scheme, host: (p.wild ? "*." : "") + shownHost(p.host), port: p.port === "any" ? "*" : p.port || defaultPort(p.scheme) };
};
// Chrome's match patterns. Without a port, Chrome accepts any: so the default one is written.
const patternOf = (p, scheme) =>
  `${scheme}://${p.wild ? "*." : ""}${shownHost(p.host)}${p.port === "any" ? "" : ":" + (p.port || defaultPort(scheme))}/*`;
globalThis.siteMatches = function (site) {
  const p = siteParts(site);
  return (p.scheme === "http" ? ["http", "https"] : ["https"]).map((scheme) => patternOf(p, scheme));
};
// For one precise address only: http is http.
globalThis.addressMatches = function (address) {
  const p = siteParts(address);
  return [patternOf(p, p.scheme)];
};
// Does the site (address or pattern) cover this address? Same answer as siteMatches().
globalThis.siteCovers = function (site, address) {
  const p = siteParts(site);
  const a = siteParts(address);
  if (!p || !a || (p.scheme === "https" && a.scheme === "http")) return false;
  const port = a.port || defaultPort(a.scheme);
  return (p.port === "any" || (p.port || defaultPort(a.scheme)) === port) && (p.host === a.host || (p.wild && a.host.endsWith("." + p.host)));
};
