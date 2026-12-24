// T1.3 of the 2.6.3 UI/UX audit: the path, the helper line and the deliverables badge clear 4.5:1.
//
// WHY A SOURCE TEST WHEN tools/measure-contrast.mjs ALREADY MEASURES THE RENDERED PAGE. The script proves what
// Chromium paints today; this file proves the values the sheet declares, and it fails on the exact line a later
// edit would change. The two are different holes: a script run is a moment, and a rule edited next month would
// only be caught the next time somebody remembered to run it. The formula is imported from the script itself
// (contrastRatio, parseColor), so the test cannot drift from the measurement it is standing in for, and the
// audit's own numbers (3.35:1 path, 3.36:1 badge, 3.91:1 helper at v2.6.3) are asserted first, which keeps the
// maths honest against the report the row is measured by.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { ROOT } from "../tools/panel-testkit.mjs";
import { sliceRegion } from "../tools/panel-testkit.mjs";
import { contrastRatio, parseColor, relativeLuminance } from "../tools/measure-contrast.mjs";

const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const base = read("public/base.css");
const board = read("public/board-table.css");
const chrome = read("public/chrome.css");
// The contrast ladder was cut out of public/app.js into public/settings-display.js (cut 11, row 1361), which the page
// loads before app.js: the region is read where the page loads it.
const app = [read("public/settings-display.js"), read("public/app.js")].join("\n");
const settings = read("public/settings.js");

// The :root block's palette, as declared.
function rootTokens(css) {
  const block = css.match(/:root\s*\{([\s\S]*?)\n\}/);
  assert.ok(block, "public/base.css holds a :root block");
  const out = new Map();
  for (const match of block[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) out.set(match[1], match[2].trim());
  return out;
}

// One rule's declarations, by exact selector text.
function declarations(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rule = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(rule, `the sheet declares ${selector}`);
  // A comment inside the block belongs to the reader, not to the declaration before it: strip it before the split,
  // or the next declaration's key is the comment's own text.
  const body = rule[1].replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Map();
  for (const part of body.split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    out.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return out;
}

const px = (value) => Number.parseFloat(String(value));
const tokens = rootTokens(base);
const FACES = ["--bg", "--console", "--surface", "--card", "--panel", "--panel-2", "--band", "--hover"];

test("the audit's own v2.6.3 ratios reproduce from this file's formula", () => {
  assert.equal(Math.round(contrastRatio("#6b7482", "#1d232b") * 100) / 100, 3.35, "path at v2.6.3");
  assert.equal(Math.round(contrastRatio("#ffffff", "#3f9d6b") * 100) / 100, 3.36, "badge at v2.6.3");
  assert.equal(Math.round(contrastRatio("#6b7482", "#10141a") * 100) / 100, 3.91, "helper line at v2.6.3");
});

test("the path ink clears 4.5:1 on every resting panel surface", () => {
  const dimmer = tokens.get("--dimmer");
  const pathInk = tokens.get("--path-ink");
  assert.equal(String(dimmer).toLowerCase(), "#8a94a6", "--dimmer is the T1.3 helper ink");
  assert.equal(String(pathInk).toLowerCase(), "#8a94a6", "--path-ink rests at the T1.3 ink");
  assert.match(declarations(board, ".project-head .path").get("color"), /var\(--path-ink\)/, "the path reads the scale-driven ink");
  for (const ink of [dimmer, pathInk]) {
    for (const face of FACES) {
      const bg = tokens.get(face);
      assert.ok(bg, `the palette declares ${face}`);
      const ratio = contrastRatio(ink, bg);
      assert.ok(ratio >= 4.5, `${ink} on ${face} ${bg} reads ${ratio.toFixed(2)}:1, under 4.5:1`);
    }
  }
});

test("the path ink holds 4.5:1 at every panel contrast stop", () => {
  // The head row is painted with --panel-2, which the slider lightens under the path; the ink is computed from the
  // same k, so the pair is measured at every step of the slider, not only at the three the report quotes.
  const region = sliceRegion(app, "panel contrast");
  const api = new Function("localStorage", `${region}\nreturn { contrastPathInk, contrastRgb, CONTRAST_MAX };`)({
    getItem: () => null,
  });
  assert.equal(api.contrastPathInk(0.15), "rgb(138 148 166)", "the 15% ink is the T1.3 #8a94a6 the audit measured");
  let worst = { ratio: Number.POSITIVE_INFINITY };
  for (let pct = 0; pct <= 100; pct += 1) {
    const k = pct / 100;
    const ink = api.contrastPathInk(k);
    const surface = api.contrastRgb(api.CONTRAST_MAX["--panel-2"], k);
    const ratio = contrastRatio(ink, `rgb(${surface.join(" ")})`);
    if (ratio < worst.ratio) worst = { ratio, pct, ink, surface };
    assert.ok(ratio >= 4.5, `at ${pct}% ${ink} on rgb(${surface.join(" ")}) reads ${ratio.toFixed(2)}:1, under 4.5:1`);
  }
  assert.ok(worst.ratio >= 4.5, `the worst stop ${worst.pct}% reads ${worst.ratio.toFixed(2)}:1`);
  // It holds the floor instead of racing to white: the 50% pair is barely above the floor, which is what keeps the
  // path looking secondary wherever the scale allows it.
  const halfSurface = api.contrastRgb(api.CONTRAST_MAX["--panel-2"], 0.5);
  const half = contrastRatio(api.contrastPathInk(0.5), `rgb(${halfSurface.join(" ")})`);
  assert.ok(half >= 4.5 && half <= 5, `the 50% pair reads ${half.toFixed(2)}:1, outside the floor-holding band 4.5 to 5.0`);
  assert.match(settings, /root\.setProperty\("--path-ink", contrastPathInk\(k\)\)/, "applyContrast writes the computed ink");
});

test("the project path and the footer helper line read at 12.5px or above", () => {
  const pathSize = px(declarations(board, ".project-head .path").get("font-size"));
  assert.ok(pathSize >= 12.5 && pathSize <= 13, `.project-head .path is ${pathSize}px, T1.3 allows 12.5px or 13px`);
  const foot = declarations(chrome, ".foot");
  const footSize = px(foot.get("font-size"));
  assert.ok(footSize >= 12.5 && footSize <= 13, `.foot is ${footSize}px, T1.3 allows 12.5px or 13px`);
  assert.match(foot.get("color"), /var\(--dimmer\)/, "the helper line reads --dimmer, not a second colour");
});

test("the deliverables badge clears 4.5:1, whichever route the fill takes", () => {
  const badge = declarations(chrome, "#deliver-badge");
  const fill = badge.get("background");
  const ink = badge.get("color");
  assert.ok(parseColor(fill), `the badge fill is one opaque colour: ${fill}`);
  const ratio = contrastRatio(ink, fill);
  assert.ok(ratio >= 4.5, `the badge reads ${ratio.toFixed(2)}:1 (${ink} on ${fill}), under 4.5:1`);
  // The audit allowed the darker green or dark ink on the old green; the darker green is the route this row took.
  assert.equal(String(fill).toLowerCase(), "#2f7d54", "the badge fill is the darker green T1.3 named");
});

test("a themed project's path clears 4.5:1 for every hue", () => {
  const rule = board.match(/section\.project\.has-hue > \.project-head\[data-toggle-project\] \.path\s*\{([^}]*)\}/);
  assert.ok(rule, "the themed path rule is declared");
  const colour = rule[1].match(/color:\s*hsl\(var\(--proj-hue\)\s+([\d.]+)%\s+([\d.]+)%\)/);
  assert.ok(colour, "the themed path keeps the project's hue");
  const saturation = Number(colour[1]);
  const lightness = Number(colour[2]);
  const hslToRgb = (h, s, l) => {
    const c = (1 - Math.abs((2 * l) / 100 - 1)) * (s / 100);
    const hp = (((h % 360) + 360) % 360) / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
    const m = l / 100 - c / 2;
    return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
  };
  // The head paints a gradient of hsl(h 34% 17%) over hsl(h 30% 13%); the lighter stop is the worse one for a light
  // ink, and the worst hue of the circle is where the two luminances come closest.
  let worst = { ratio: Number.POSITIVE_INFINITY };
  for (let hue = 0; hue < 360; hue += 1) {
    const ink = hslToRgb(hue, saturation, lightness);
    for (const [stopS, stopL] of [[34, 17], [30, 13]]) {
      const bg = hslToRgb(hue, stopS, stopL);
      const ratio = contrastRatio(ink, bg);
      if (ratio < worst.ratio) worst = { ratio, hue, bg };
    }
  }
  assert.ok(
    worst.ratio >= 4.5,
    `the themed path reads ${worst.ratio.toFixed(2)}:1 at hue ${worst.hue} (${relativeLuminance(worst.bg).toFixed(3)} background), under 4.5:1`,
  );
});
