// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
// flexMonkey generic dark mode: THE single implementation, used by
//   - the toolbar popup menu (the background injects this file + a flexMonkeyDark(level) call),
//   - site scripts, through the API: flexMonkey.dark(level, { background }).
// It contains no site: sites decide in their own script.
//
// Technique: invert the whole page and rotate hues by 180° (white -> black, hues roughly kept),
// then invert media back so photos keep their real colors. Gray levels lower the contrast after
// the inversion so black becomes a dark gray (media get the opposite contrast back).
//
// flexMonkeyDark(level, opt)
//   level: "black" | "dark-gray" | "gray" | "off" (removes it)
//   opt.background: color of <html> BEFORE inversion (default "#fff"); a lighter gray there
//                   renders as a lighter dark gray.
// One <style id="flexMonkey-dark"> per page: calling it again replaces the previous level.

globalThis.flexMonkeyDarkLevels = { black: 1, "dark-gray": 0.85, gray: 0.72 };

globalThis.flexMonkeyDark = function (level, opt = {}) {
  const levels = globalThis.flexMonkeyDarkLevels;
  const c = typeof level === "string" && Object.hasOwn(levels, level) ? levels[level] : 0;
  let s = document.getElementById("flexMonkey-dark");
  if (!c) {
    if (s) s.remove();
    return;
  }
  const page = "invert(1) hue-rotate(180deg)" + (c < 1 ? ` contrast(${c})` : "");
  const media = (c < 1 ? `contrast(${(1 / c).toFixed(3)}) ` : "") + "invert(1) hue-rotate(180deg)";
  const bg = opt.background || "#fff";
  if (!s) {
    s = document.createElement("style");
    s.id = "flexMonkey-dark";
    (document.head || document.documentElement).appendChild(s);
  }
  s.textContent =
    `html { filter: ${page} !important; background: ${bg} !important; } ` +
    `img, video, picture, canvas, iframe, svg image { filter: ${media} !important; }`;
};
