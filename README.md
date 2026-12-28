# <img src="icon/flexMonkey.svg" alt="" width="48" height="48" align="top"> flexMonkey

A small Chrome extension that runs **your own scripts** on **the sites you choose**.

- As many scripts per site as you want, each with its own switch.
- A script is either kept **in the extension** (edited in the options page) or read from a
  **folder on your disk** (`<host>/<name>.js`, read again at every page load, so you can use your own
  editor).
- A generic dark mode for any site, from the toolbar menu.
- No remote code, no account, no telemetry, no third-party script repository.

Chrome 138 or later (Manifest V3, `chrome.userScripts`). Works on Linux, macOS and Windows.

## Install

1. Install it from the
   **[Chrome Web Store](https://chromewebstore.google.com/detail/flexmonkey/mppanlmakfdoeojnckjddlgcoppjjaoh)**.
2. Open `chrome://extensions`. On the flexMonkey card, open **Details** and enable:
   - **Allow User Scripts** (required);
   - **Allow access to file URLs** (only if you use scripts from disk).
3. Open the options page (toolbar icon, **Options…**).

Chrome updates it by itself. A new version is reviewed by Google first, so the store may be behind the
[releases](https://github.com/folays/flexMonkey/releases) of this page.

### Without the store

You choose when to install a new version: nothing updates by itself.

- **Zip** (Linux, macOS, Windows): get `flexMonkey-<version>_unsigned.zip` from a release and unzip it (or clone this
  repository). Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the
  `extension/` folder. To update, replace the content of the same folder and reload the extension: your
  sites, scripts and values are attached to that folder's path.
- **`.crx`** (Linux only): drag `flexMonkey-<version>_signed-github.crx` from a release onto the `chrome://extensions` page, with
  **Developer mode** enabled. On macOS, Chrome installs such a file but keeps it disabled, with no way to
  enable it, because it does not come from the store; its documentation says the same for Windows.

Then steps 2 and 3 above.

### From one to the other

For Chrome, the store version, the zip and the `.crx` are different extensions: each has its own scripts and
values. To move: **Backup** and export in the options page of the old one, import in the new one, check that
everything is there, then remove the old one. Do not leave both on: your scripts would run twice.

## Use

The usual way is to let an AI write the script:

1. On the site, click the flexMonkey icon, **+ Add a script…**, then **Copy request for an AI**. Paste it to your AI
   assistant and complete it: "What I want: hide the promo banner". The request points the AI to
   [SCRIPTS.md](SCRIPTS.md); if your AI cannot open links, give it the content of that page.
2. Paste the answer in the same page, check the settings
   (read from the header of the script), **Import**.
3. Reload the page of the site.

If your AI can drive your browser, it can do the whole loop itself: click the icon, switch on **Let my
AI work here (1 hour)**, paste the copied key in the chat of your AI, and tell it what you want. It adds
the script, reloads the page, looks at the result and improves it with you. Every version is saved;
only its permission is temporary (one hour, or until the browser closes). It can only act on the scripts
of that one site, and the options page can bring back the version before the last AI session.

Read a script before importing it, or have it reviewed: it acts on the site with your session.

The icon's menu lists the scripts of the current site, each with its own switch.

In the options page:

- **Export** copies a script with its address and settings in its header, to give it to somebody, who only
  has to paste it in **Import a script**. The stored values are not in it.
- **Backup**: export everything (sites, scripts, settings, stored values) to a file, and import it
  back. Internal scripts only exist in the browser: removing the extension deletes them.
- **Script**: for a script kept in the extension, click its address to change where it runs, or its name
  to rename it. A file is changed on the disk.
- **A file that disappears** is remembered with its switch and settings, in case it comes back. **Forget**
  removes that memory.
- **Scripts folder**: **Disable** stops using it. Its scripts no longer run, your files are not touched, and
  the switches are kept in case you set the folder again.
- **On**: untick to stop a script without deleting it.
- **Add an empty script**: type an address (`www.example.com`, `http://localhost:8080`), a pattern
  (`*.example.com`) or paste a URL, and a name.
- **Where**: kept in the extension, or a file of the scripts folder. A file is shown read-only: an
  extension cannot write to your disk.
- **Run at**: `document_start`, `document_end` or `document_idle`.
- **World**
  - `USER_SCRIPT` (default): isolated from the page's JavaScript; the `flexMonkey` API is available.
  - `MAIN`: the page's own JavaScript world, for scripts that must patch the page's functions. The
    page can see such a script, and the `flexMonkey` API is not available there.
- **jQuery**: prepend the bundled jQuery 3.7.1 to the script.

### Scripts folder

```
flexMonkey/
  www.example.com/
    green-banner.js     drop a file: it runs at the next page load
    hide-promo.js       its settings are read from its header
  www.example.org.js    or directly a file with the name of the site
```

An extension cannot know your home directory: type the absolute path once in the options page.
The options page proposes the same place on every platform, the `flexMonkey` folder of your home
directory:

| OS | Proposed folder |
|---|---|
| Linux | `/home/<you>/flexMonkey` |
| macOS | `/Users/<you>/flexMonkey` |
| Windows | `C:\Users\<you>\flexMonkey` |

Any other absolute path works too, **except** the folders the browser cannot read:

| OS | Does not work |
|---|---|
| Linux, Chromium **snap** (the default on Ubuntu) | Hidden folders at the top of your home (`~/.config/…`, `~/.local/…`, `~/.anything/…`), and anything outside your home (`/opt`, `/srv`, `/etc`…) except removable media (`/media`, `/mnt`). Chrome or Chromium installed without snap has no such limit. |
| macOS | `~/Documents`, `~/Desktop`, `~/Downloads` and iCloud Drive are protected: a folder there cannot be read until Chrome is allowed in System Settings > Privacy & Security > Files and Folders. |
| Windows | No known restriction. |

The Linux restrictions were read in the snap's AppArmor profile and tested; the macOS and Windows
lines have not been tested on a machine yet.

### Good to know

- **A file you just added, changed or deleted may need a second F5.** flexMonkey reads the files when
  the page starts to load, which takes about 50 ms. Chrome cannot make the page wait: one that
  loads faster than that (from the cache, for example) still runs the previous version, once. Files
  that did not change, and scripts kept in the extension, are not concerned.
- **A site is `scheme://host:port`.** `https` and the default port are not written. `example.com`,
  `www.example.com` and `www.example.com:8443` are three sites, each with its own scripts and values.
- **`http` includes `https`, not the other way round**: a script for `http://nas.example.com` also runs on
  `https://nas.example.com`, a script for `nas.example.com` only runs in `https`. The stored values of the
  two stay separate.
- **Patterns**: `*.example.com` covers `example.com` and all its sub-domains, `nas.example.com:*` all the
  ports. The stored values stay separate for each address. A pattern also covers the sub-domains and ports
  run by other people (`*.github.io`): a `MAIN` world script can be read and altered there.
- **Files**: the name of the file (`example.com.js`) or folder (`example.com/`) gives the domain, in
  `https`. The header of the file may be more precise inside that domain, never outside:
  `// @site http://nas.example.com:8080`, `// @site *.example.com`. All the settings of a file are in its
  header; the options page shows them and only switches the file on or off.
- **`http` pages** work, but they are not encrypted: on a network you do not trust, someone may change
  the page, hence what your script reads and stores. Fine on your own machines.
  Chrome itself often turns `http://host` into `https://host` when the server answers in https.
- **IP addresses** work, IPv6 included (`http://[fe80::1]:8080`; as the name of a file, with `-` for
  `:`, `[fe80--1].js`),
  but not a range of them: Chrome has no pattern for `192.168.1.*`.
- **The dark mode of the menu** is for the exact address of the page, without pattern.
- **Not in iframes**: a script runs in the page of the address bar, not in a site embedded in it.
- **Several scripts on one site** run in no guaranteed order, and share their stored values.
- **An error while a script runs** is only shown in the console of the page (F12). flexMonkey itself
  only reports broken syntax, a wrong header or an unreadable file.
- **Removing the extension deletes** the scripts kept in it and all stored values: export a backup
  first. Your files are never touched.

### Writing a script

**[SCRIPTS.md](SCRIPTS.md) is the complete guide**, written for AI assistants and valid for humans:
the header, the API, the traps of pages that change without reloading, safety rules, examples.

In short, the API available to scripts (USER_SCRIPT world):

```js
flexMonkey.ready.then(() => { /* stored values are up to date */ });
flexMonkey.getValue(key, defaultValue); // per-site persistent values, private to the extension
flexMonkey.setValue(key, value);        // value must be JSON-serializable
flexMonkey.deleteValue(key);
flexMonkey.range(from, to);             // sorted [[key, value], ...]; also range({ prefix })
flexMonkey.batch({ set: { key: value }, delete: [key] }); // all or nothing
flexMonkey.compareAndSet(key, expected, value); // false if another tab changed it
flexMonkey.dark("black");               // "black" | "dark-gray" | "gray" | "off"
flexMonkey.dark("gray", { background: "#ddd" });
```

Example (`www.example.com`):

```js
const visits = flexMonkey.getValue("visits", 0) + 1;
flexMonkey.setValue("visits", visits);
document.title = `[${visits}] ` + document.title;
```

## Security model

flexMonkey holds broad permissions (`<all_urls>`, user scripts, optionally `file://`). The design
goal is that **only you** decide what it does:

- **Web pages have no way in.** The manifest declares no `externally_connectable`, no content
  script and no web accessible resource: a page can neither send a message to the extension nor
  load one of its files. On a site without a script, nothing is injected at all.
- **What a page controls**: the URL of a navigation, and whatever your own scripts read from the page
  and store. Host names are looked up with
  `Object.hasOwn()` and validated by a strict pattern before being used as a key or a file name.
- **Scripts only reach the values of the address of the page.** The site is taken from the sender URL given by
  Chrome, never from the message.
- **An AI session is the one exception**, opened by you for one site and one hour: a small listener
  is injected in that site and accepts a script for it, **only if it is signed** with the random key
  of that session. The key goes from flexMonkey to the chat of your AI, never through a page: the
  site, or an ad in it, can block an import but cannot forge, change or replay one. What it can do is
  talk to your AI, by text placed in the page: an AI that obeys such a text would sign what the page
  wants. **Read the final version of a script written this way**, on a sensitive site above all. Whoever reads your
  chat with the AI (its provider included) could use the key, for that site and that hour only.
- **Disk reads are limited** to your scripts folder: the files `<host>.js` and `<host>/*.js`, and the list of
  its files, read at each navigation. Opening a site
  reads those of that site; the browser start, **Reload scripts** and the options page read them all.
- **No remote code**: flexMonkey fetches nothing from the network. The version of the store is updated by
  Chrome; the zip and the `.crx` of a release have no update URL.

What you should know:

- A site with a script (or with the dark mode) can detect it: the script changes the page.
- A `MAIN` world script shares the page's JavaScript world: the page can read and tamper with it.
  It has no extension API, so there is nothing to steal, but do not put secrets in it.
- Whoever can write in the scripts folder runs code on your sites. Keep it writable by you only.
- Your scripts are your responsibility: a script that inserts page content as HTML or evaluates
  it can be abused by that page.

Found a problem? Please open an issue.

## Build

`./build.sh` writes `dist/flexMonkey-<version>_unsigned.zip` (same sources and same zlib version, same
bytes). With a private
key in `_keys/flexMonkey.pem` it also packs `dist/flexMonkey-<version>_signed-<your user name>.crx`.

`./pack-crx.py extension <key.pem> <output.crx>` packs a signed `.crx` without a browser, with an RSA
or P-256 private key.

Release files are built by GitHub Actions with a build provenance attestation. To check that a
downloaded file was built from this repository:

```sh
gh attestation verify flexMonkey-<version>_unsigned.zip --repo <owner>/flexMonkey \
  --signer-workflow <owner>/flexMonkey/.github/workflows/release.yml \
  --source-ref refs/tags/v<version>
```

(The same for the `.crx`.) It proves that the file was built by that workflow from the commit of
that tag, not that someone reviewed this commit.

The file distributed by the Chrome Web Store is signed again by Google, so it is not the same file as the
`.crx` of the release. In the first version published there, compared file by file, the code was identical, with
two differences: an `update_url` line added to `manifest.json`, and an added
`_metadata/verified_contents.json`.

## License

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)

Copyright (c) 2026 folays. `LicenseRef-MITNC-1.1`, see [LICENSE](LICENSE).

## Third party

- [jQuery](https://jquery.com/) 3.7.1 (`extension/lib/jquery.min.js`,
  [MIT license](extension/lib/jquery-LICENSE.txt)), the unmodified
  file from `code.jquery.com`
  (sha256 `fc9a93dd241f6b045cbff0481cf4e1901becd0e12fb45166a8f17f95823f0b1a`).
