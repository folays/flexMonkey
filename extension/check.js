// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
// Runs in check.html, a sandboxed page: the extension's pages may not compile code from text.
// new Function() only COMPILES the script (syntax errors are thrown here); it is never called.
addEventListener("message", (e) => {
  if (e.source !== parent) return;
  let error = null;
  try {
    new Function(String(e.data.code));
  } catch (x) {
    error = String(x);
  }
  parent.postMessage({ id: e.data.id, error }, "*");
});
