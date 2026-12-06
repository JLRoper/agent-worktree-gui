#!/usr/bin/env node
// tools/measure-contrast.mjs - the computed-colour check T1.3 of the 2.6.3 audit is judged by.
//
// WHAT IT IS. T1.3 moves the board's path and helper inks to #8a94a6 at 12.5px or 13px and darkens the
// deliverables badge, so the three pairs the audit measured below the floor clear 4.5:1. The acceptance is a
// reported ratio, not an eyeball: this script opens the real page in Chromium, reads each element's COMPUTED
// colour and font size, reads the panel's own background tokens from the same page, and prints the ratios those
// numbers give. The formula is WCAG 2.1 relative luminance, the one the audit used, and the same function the
// audit's harness (tools/measure-uiux.mjs) uses.
//
// WHERE THE BACKGROUNDS COME FROM. "The darkest and lightest panel backgrounds" are the extremes of the panel's
// own background scale as this page paints it: --bg, --console, --surface, --card, --panel, --panel-2, --band and
// --hover are read from :root's computed style and sorted by relative luminance. They are REPORTED beside every
// row, not folded into its verdict: an element cannot sit on a token no ancestor paints, so the row gates on the
// surface actually painted under the text (its nearest opaque ancestor, with a gradient's lightest stop taken as
// the worst case), and a palette extreme gates only when it IS that surface. That is the rule the T1.3 paired
// review (row 983, docs/reports/contrast-t1-3-verify-2.11.6.html section 2.2) settled: the footer sits on --bg,
// not on the lightest token, and a verdict that folded the token in failed a correct page.
// A reader-set panel contrast moves all of those tokens together; the script measures the page as a fresh browser
// opens it, which is the condition the audit measured, and --contrast adds the reader stops the review asked for.
//
// THE FOUR ROWS. The audit's three pairs (path, helper line, badge) plus a themed project's path: a project can
// carry a hue (Ctrl+click its title row) and its path is tinted by that hue, so the worst hue is measured on
// purpose (THEMED_HUE below) instead of being the one case nobody looked at.
//
// THE SIZES. The path and the helper line must also read at 12.5px or above; the badge is a count pill and keeps
// its 10.5px, so only its colour is judged.
//
// HOW IT RUNS. A scratch panel on a free port, never the live one at 7331: its own sandbox under os.tmpdir(), a
// throwaway git repo as its only project, and a deliverables record with one unseen row so the badge is painted.
// The live panel's state is never read or written.
//
//   node tools/measure-contrast.mjs                 measure and print the table
//   node tools/measure-contrast.mjs --json <file>   also write the run record
//   node tools/measure-contrast.mjs --root <dir>    measure a different checkout (a git archive)
//   node tools/measure-contrast.mjs --keep          keep the scratch sandbox for inspection
//   node tools/measure-contrast.mjs --contrast 0,50,100   also measure each Settings > Panel contrast stop,
//                                                   applied through the page's own slider and read back from
//                                                   computed style before a row is measured
//   node tools/measure-contrast.mjs --shots <dir>   also write one tight crop per target per stop
//
// Exit codes: 0 every row clears the floor, 1 a row does not, 2 the browser half could not run.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { configureRepo, git, startPanel } from "./panel-testkit.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const FLOOR = 4.5;
// The one size the path and the helper line may not go under. T1.3 allows 12.5px or 13px; this is the smaller of
// the two, so a landing that picks either passes.
export const MIN_PATH_PX = 12.5;
// The hue a light ink is worst against at 25% saturation: the blue band of the circle. The themed row pins it so
// the measurement repeats; the rule under test reads its hue from the section, so any stored hue would exercise the
// same declaration, and this one is the least favourable of them.
export const THEMED_HUE = 242;
// The panel's own background scale, the tokens Settings > Panel contrast rewrites together.
export const PANEL_TOKENS = ["--bg", "--console", "--surface", "--card", "--panel", "--panel-2", "--band", "--hover"];
// The three inks the audit measured below the floor, plus the themed path.
export const TARGETS = [
  { key: "path", label: "project path", selector: "section.project[data-project] .project-head .path", minSize: MIN_PATH_PX },
  { key: "helper", label: "helper line (footer)", selector: "footer.foot", minSize: MIN_PATH_PX },
  { key: "badge", label: "deliverables badge", selector: "#deliver-badge", minSize: 0 },
];
export const THEMED_TARGET = { key: "path-themed", label: "project path, themed", selector: "section.project[data-project] .project-head .path", minSize: MIN_PATH_PX };
// What each crop shows. The path is cropped as its whole head row, because the ink can only be judged against the
// surface the crop has to include; the helper line and the badge are cropped as themselves.
export const SHOT_SELECTORS = {
  path: "section.project[data-project] .project-head[data-toggle-project]",
  helper: "footer.foot",
  badge: "#deliver-badge",
  "path-themed": "section.project.has-hue .project-head[data-toggle-project]",
};

// ---- the colour maths, exported so a unit test can hold the audit's own numbers to it --------------
const toChannel = (v) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};

// One CSS colour as {r, g, b, a} in 0..255 / 0..1, or null when the text is not one. Accepts #rgb, #rrggbb,
// rgb() and rgba() in both the comma and the space separated spellings Chromium returns.
export function parseColor(text) {
  const s = String(text || "").trim();
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1];
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16), a: 1 };
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i);
  if (!rgb) return null;
  const a = rgb[4] === undefined ? 1 : Number(rgb[4]);
  return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: Number.isFinite(a) ? a : 1 };
}

export function hexOf(colour) {
  if (!colour) return null;
  const two = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${two(colour.r)}${two(colour.g)}${two(colour.b)}`;
}

export function relativeLuminance(colour) {
  return 0.2126 * toChannel(colour.r) + 0.7152 * toChannel(colour.g) + 0.0722 * toChannel(colour.b);
}

// WCAG 2.1 contrast ratio: (L1 + 0.05) / (L2 + 0.05), lighter over darker. Two raw numbers, not a percentage.
export function contrastRatio(a, b) {
  const one = relativeLuminance(typeof a === "string" ? parseColor(a) : a);
  const two = relativeLuminance(typeof b === "string" ? parseColor(b) : b);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}

// Every rgb() stop a computed gradient carries, in source order.
export function stopsOf(image) {
  const out = [];
  for (const match of String(image || "").matchAll(/rgba?\([^)]*\)/g)) {
    const colour = parseColor(match[0]);
    if (colour) out.push(colour);
  }
  return out;
}

// The background an element paints on: the first layer up its own chain that carries an opaque colour, or a
// gradient, whose LIGHTEST stop is taken as the worst case for a light ink. `self` says the element paints its own
// fill, which makes the pair independent of the panel behind it.
export function paintedBackground(chain) {
  const layers = chain || [];
  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i];
    const self = i === 0;
    const image = String(layer.backgroundImage || "none");
    if (image !== "none") {
      const stops = stopsOf(image).filter((c) => c.a >= 1);
      if (stops.length) {
        const lightest = stops.reduce((a, b) => (relativeLuminance(a) >= relativeLuminance(b) ? a : b));
        return { kind: "gradient", colour: lightest, from: layer.node, self };
      }
      continue;
    }
    const colour = parseColor(layer.backgroundColor);
    if (colour && colour.a >= 1) return { kind: "colour", colour, from: layer.node, self };
  }
  return null;
}

// The darkest and the lightest of the panel's own background tokens, from the map read off :root.
export function paletteExtremes(palette) {
  const rows = [];
  for (const [name, value] of Object.entries(palette || {})) {
    const colour = parseColor(value);
    if (!colour) continue;
    rows.push({ name, hex: hexOf(colour), colour, lum: relativeLuminance(colour) });
  }
  rows.sort((a, b) => a.lum - b.lum);
  return { darkest: rows[0] || null, lightest: rows[rows.length - 1] || null, rows };
}

// One target's row: its ink against the surface it paints on, and the palette's darkest and lightest backgrounds
// reported beside it. The verdict gates on the pair under the text: a palette extreme gates only when it is that
// surface, because an element cannot sit on a token no ancestor paints.
export function judgeTarget(target, extremes) {
  if (!target.found) return { key: target.key, label: target.label, found: false };
  const ink = parseColor(target.color);
  if (!ink) return { key: target.key, label: target.label, found: true, unreadable: true };
  const own = paintedBackground(target.chain);
  // An element that paints its own opaque fill keeps the same pair whatever the panel behind it is: the panel's
  // darkest and lightest backgrounds cannot show through it, so all three columns report that fill.
  const over = (extreme) => (own && own.self ? own.colour : extreme && extreme.colour);
  const ownHex = own && own.colour ? hexOf(own.colour) : null;
  const pairs = [
    { key: "own", label: own ? (own.kind === "gradient" ? `gradient stop of ${own.from}` : own.from) : "no opaque surface", colour: own && own.colour },
    { key: "darkest", label: extremes.darkest ? extremes.darkest.name : "darkest", colour: over(extremes.darkest) },
    { key: "lightest", label: extremes.lightest ? extremes.lightest.name : "lightest", colour: over(extremes.lightest) },
  ].map((pair) => {
    const hex = pair.colour ? hexOf(pair.colour) : null;
    return {
      ...pair,
      hex,
      ratio: pair.colour ? round2(contrastRatio(ink, pair.colour)) : null,
      // `under` is the one flag the verdict reads: the own pair always gates, a palette column only when its hex is
      // the surface actually painted under the text.
      under: pair.key === "own" ? Boolean(own) : Boolean(own && hex && hex === ownHex),
    };
  });
  const gating = pairs.filter((p) => p.under && p.ratio !== null);
  const worst = gating.length ? Math.min(...gating.map((p) => p.ratio)) : null;
  return {
    key: target.key,
    label: target.label,
    found: true,
    ink: hexOf(ink),
    size: target.fontSize,
    weight: target.fontWeight,
    text: target.text,
    selfPainted: Boolean(own && own.self),
    pairs,
    worst,
    passesColour: worst !== null && worst >= FLOOR,
    passesSize: !target.minSize || target.fontSize >= target.minSize,
  };
}

// ---- the page side --------------------------------------------------------------------------------
function pageProbe({ tokens, targets }) {
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const nameOf = (el) => {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : "";
    const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
    return `${tag}${id}${cls}`;
  };
  const chainOf = (el) => {
    const out = [];
    let node = el;
    while (node && node.nodeType === 1) {
      const cs = getComputedStyle(node);
      out.push({ node: nameOf(node), backgroundColor: cs.backgroundColor, backgroundImage: cs.backgroundImage });
      node = node.parentElement;
    }
    return out;
  };
  const root = getComputedStyle(document.documentElement);
  const palette = {};
  for (const name of tokens) palette[name] = root.getPropertyValue(name).trim();
  const out = { palette, targets: [] };
  for (const t of targets) {
    const el = Array.from(document.querySelectorAll(t.selector)).find(visible) || null;
    if (!el) {
      out.targets.push({ key: t.key, label: t.label, found: false });
      continue;
    }
    const cs = getComputedStyle(el);
    out.targets.push({
      key: t.key,
      label: t.label,
      found: true,
      color: cs.color,
      fontSize: Number.parseFloat(cs.fontSize),
      fontWeight: cs.fontWeight,
      text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60),
      chain: chainOf(el),
    });
  }
  return out;
}

// ---- the sandbox ----------------------------------------------------------------------------------
async function seedProject(dir) {
  const repo = path.join(dir, "repos", "ContrastDemo");
  await mkdir(repo, { recursive: true });
  git(repo, "init", "-q");
  configureRepo(repo);
  await writeFile(path.join(repo, "README.md"), "# Contrast demo\n", "utf8");
  git(repo, "add", "README.md");
  git(repo, "commit", "-q", "-m", "seed the contrast project");
  return repo;
}

async function seedDeliverable(dir) {
  const file = path.join(dir, "state", "deliverables.json");
  await mkdir(path.dirname(file), { recursive: true });
  const at = new Date(Date.now() - 60_000).toISOString();
  const record = {
    version: 1,
    nextSeq: 2,
    seenSeq: 0,
    seenAt: null,
    scopes: {},
    entries: [{ seq: 1, kind: "link", target: "https://example.invalid/contrast-demo", title: "contrast demo", at, project: "ContrastDemo" }],
  };
  await writeFile(file, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  return file;
}

// ---- the run --------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const flag = (name) => argv.includes(name);

function say(line = "") {
  console.log(line);
}

function pad(text, width) {
  const s = String(text === null || text === undefined ? "" : text);
  return s.length >= width ? s : s + " ".repeat(width - s.length);
}

function printRows(rows) {
  say(`${pad("target", 30)} ${pad("size", 8)} ${pad("ink", 9)} ${pad("surface", 34)} ${pad("ratio", 6)} ${pad("darkest", 9)} ${pad("ratio", 6)} ${pad("lightest", 9)} ${pad("ratio", 6)} verdict`);
  for (const row of rows) {
    if (!row.found) {
      say(`${pad(row.label, 30)} NOT FOUND: no visible element matched`);
      continue;
    }
    if (row.unreadable) {
      say(`${pad(row.label, 30)} UNREADABLE: the computed colour did not parse`);
      continue;
    }
    const own = row.pairs.find((p) => p.key === "own");
    const darkest = row.pairs.find((p) => p.key === "darkest");
    const lightest = row.pairs.find((p) => p.key === "lightest");
    const mark = (pair) => (pair && pair.under ? "*" : "");
    const verdict = row.passesColour && row.passesSize ? "PASS" : `FAIL${row.passesColour ? "" : " colour"}${row.passesSize ? "" : " size"}`;
    say(
      `${pad(row.label, 30)} ${pad(`${row.size}px`, 8)} ${pad(row.ink, 9)} ${pad(own ? `${own.label}${mark(own)}` : "-", 34)} ${pad(own ? own.ratio : "-", 6)} ` +
        `${pad(darkest ? `${darkest.hex}${mark(darkest)}` : "-", 9)} ${pad(darkest ? darkest.ratio : "-", 6)} ${pad(lightest ? `${lightest.hex}${mark(lightest)}` : "-", 9)} ${pad(lightest ? `${lightest.ratio}${mark(lightest)}` : "-", 6)} ${verdict}`,
    );
  }
  say("* the pair under the text: it decides the verdict. An unstarred hex is a palette extreme the element cannot sit on, reported for reading and not folded into the row.");
}

// One Settings > Panel contrast stop, applied the way the reader applies it: the slider's own input event, which
// calls applyContrast and saves the value. The read-back is the proof the state applied: the slider, the label, the
// stored key and the computed tokens the row will be judged against.
async function applyContrastStop(page, pct) {
  return page.evaluate((asked) => {
    const input = document.getElementById("contrast");
    if (!input) return { applied: false, asked, reason: "the page has no #contrast control" };
    input.value = String(asked);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const root = getComputedStyle(document.documentElement);
    const label = document.getElementById("contrast-pct");
    let stored = null;
    try {
      stored = localStorage.getItem("wtgui.contrast");
    } catch {
      /* private mode */
    }
    const tokens = {};
    for (const name of ["--panel-2", "--bg", "--path-ink", "--dimmer", "--dim"]) tokens[name] = root.getPropertyValue(name).trim();
    return { applied: true, asked, slider: Number(input.value), label: label ? label.textContent.trim() : null, stored, tokens };
  }, pct);
}

// One tight crop per target at the current state: the element's box plus 10px of padding, at the page's device
// scale factor of 1 so a CSS pixel is a raster pixel. The rect is read AFTER the scroll, because a box measured
// before it is stale.
async function captureTargets(page, dir, stop, keys) {
  const shots = [];
  for (const key of keys) {
    const selector = SHOT_SELECTORS[key];
    const box = await page.evaluate((sel) => {
      const el = Array.from(document.querySelectorAll(sel)).find((node) => node.getClientRects().length > 0);
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "nearest" });
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    }, selector);
    if (!box) continue;
    const clip = {
      x: Math.max(0, Math.round(box.x) - 10),
      y: Math.max(0, Math.round(box.y) - 10),
      width: Math.round(box.width) + 20,
      height: Math.round(box.height) + 20,
    };
    const file = path.join(dir, `${stop === null ? "default" : `c${stop}`}-${key}.png`);
    writeFileSync(file, await page.screenshot({ clip }));
    shots.push(file.replace(/\\/g, "/"));
  }
  return shots;
}

async function main() {
  const playwright = loadPlaywright();
  if (!playwright) {
    say(notRun("measure-contrast", "no playwright module on this machine"));
    return 2;
  }
  const rootOverride = opt("--root", null);
  const serveRoot = rootOverride ? path.resolve(rootOverride) : ROOT;
  const jsonOut = opt("--json", null);
  const shotsOpt = opt("--shots", null);
  const shotsDir = shotsOpt ? path.resolve(shotsOpt) : null;
  const stopList = String(opt("--contrast", "") || "")
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((v) => Number.isFinite(v) && v >= 0 && v <= 100);
  const keep = flag("--keep");
  let head = "no git";
  try {
    head = execFileSync("git", ["-C", serveRoot, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    /* a git archive has no .git, and the run is still a measurement of that tree */
  }
  if (shotsDir) await mkdir(shotsDir, { recursive: true });
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "wag-contrast-"));
  await seedProject(sandbox);
  const deliverablesFile = await seedDeliverable(sandbox);
  const panel = await startPanel({
    dir: sandbox,
    keep,
    freeze: false,
    root: serveRoot,
    config: { deliverablesFile },
  });
  say(`measure-contrast  ${path.basename(serveRoot)}  ${head}  scratch panel ${panel.base}`);
  say();
  try {
    const measured = await withBrowser(
      async ({ page }) => {
        const openBoard = async () => {
          await openPage(page, panel.base, { selector: "section.project[data-project]" });
          await page.waitForSelector("section.project[data-project] .project-head .path", { timeout: 15_000 });
          await page.waitForSelector("#deliver-badge", { timeout: 15_000 });
        };
        const setHue = async (on) => {
          await page.evaluate(
            ([key, hue]) => (hue === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify({ ContrastDemo: hue }))),
            ["wm.projectHues", on ? THEMED_HUE : null],
          );
          await page.reload({ waitUntil: "domcontentloaded" });
          await page.waitForSelector(on ? "section.project.has-hue" : "section.project[data-project]", { timeout: 15_000 });
          await page.waitForSelector(".project-head .path", { timeout: 15_000 });
        };
        await openBoard();
        const plain = await page.evaluate(pageProbe, { tokens: PANEL_TOKENS, targets: TARGETS });
        const defaultShots = shotsDir ? await captureTargets(page, shotsDir, null, ["path", "helper", "badge"]) : [];
        await setHue(true);
        const themed = await page.evaluate(pageProbe, { tokens: PANEL_TOKENS, targets: [THEMED_TARGET] });
        const themedShots = shotsDir ? await captureTargets(page, shotsDir, "themed", ["path-themed"]) : [];
        // The stops are measured on the plain board, so the hue set for the themed row is cleared first. Each stop
        // is applied through the slider and read back; the themed row follows at the same stop, as a boundary.
        const stops = [];
        if (stopList.length) {
          await setHue(false);
          for (const pct of stopList) {
            const state = await applyContrastStop(page, pct);
            const probe = await page.evaluate(pageProbe, { tokens: PANEL_TOKENS, targets: TARGETS });
            const shots = shotsDir ? await captureTargets(page, shotsDir, pct, ["path", "helper", "badge"]) : [];
            stops.push({ ...state, palette: probe.palette, targets: probe.targets, shots });
          }
          await setHue(true);
          for (const stop of stops) {
            const state = await applyContrastStop(page, stop.asked);
            const probe = await page.evaluate(pageProbe, { tokens: PANEL_TOKENS, targets: [THEMED_TARGET] });
            const shots = shotsDir ? await captureTargets(page, shotsDir, stop.asked, ["path-themed"]) : [];
            stop.themed = { ...state, targets: probe.targets, shots };
          }
        }
        return { plain, themed, defaultShots, themedShots, stops };
      },
      { playwright, viewport: { width: 1440, height: 950 } },
    );

    const extremes = paletteExtremes(measured.plain.palette);
    if (!extremes.darkest || !extremes.lightest) {
      say("could not read a background token from :root; the panel's palette did not resolve");
      return 1;
    }
    const rows = measured.plain.targets.map((t) => judgeTarget(t, extremes));
    rows.push(judgeTarget({ ...measured.themed.targets[0], minSize: THEMED_TARGET.minSize }, extremes));

    say(`palette  ${extremes.rows.map((r) => `${r.name} ${r.hex}`).join(", ")}`);
    say(`darkest  ${extremes.darkest.name} ${extremes.darkest.hex}    lightest  ${extremes.lightest.name} ${extremes.lightest.hex}    floor  ${FLOOR}:1`);
    say();
    printRows(rows);
    const selfPainted = rows.filter((r) => r.found && !r.unreadable && r.selfPainted);
    if (selfPainted.length) {
      say(`* ${selfPainted.map((r) => r.label).join(", ")}: the element paints its own opaque fill, so the panel behind it cannot change the pair; its own ink on its own fill is reported in every column.`);
    }
    say();

    const failed = rows.filter((r) => !r.found || r.unreadable || !r.passesColour || !r.passesSize);
    const passed = rows.length - failed.length;
    if (failed.length) {
      say(`${passed} of ${rows.length} rows clear ${FLOOR}:1 at or above their size floor. FAILED: ${failed.map((r) => r.label).join(", ")}`);
    } else {
      say(`${passed} of ${rows.length} rows clear ${FLOOR}:1 at or above their size floor.`);
    }

    // The stops: one table per Settings > Panel contrast value, judged against the palette that value paints.
    const stopRecords = [];
    const stopFailed = [];
    for (const stop of measured.stops || []) {
      const stopExtremes = paletteExtremes(stop.palette);
      const stopRows = stop.targets.map((t) => judgeTarget(t, stopExtremes));
      const themedRows = stop.themed && stop.themed.targets[0] ? [judgeTarget({ ...stop.themed.targets[0], minSize: THEMED_TARGET.minSize }, stopExtremes)] : [];
      say();
      say(
        `contrast ${stop.asked}%   slider ${stop.slider}   label ${stop.label}   stored ${stop.stored}   ` +
          `--panel-2 ${stop.tokens["--panel-2"]}   --path-ink ${stop.tokens["--path-ink"] || "(unset)"}`,
      );
      if (!stop.applied) say(`NOT APPLIED: ${stop.reason || "the slider did not take the value"}`);
      printRows([...stopRows, ...themedRows]);
      const bad = [...stopRows, ...themedRows].filter((r) => !r.found || r.unreadable || !r.passesColour || !r.passesSize);
      const ok = stopRows.length + themedRows.length - bad.length;
      if (bad.length) {
        say(`${ok} of ${stopRows.length + themedRows.length} rows clear ${FLOOR}:1 at this stop. FAILED: ${bad.map((r) => r.label).join(", ")}`);
        stopFailed.push(...bad.map((r) => `${stop.asked}% ${r.label}`));
      } else {
        say(`${ok} of ${stopRows.length + themedRows.length} rows clear ${FLOOR}:1 at this stop.`);
      }
      stopRecords.push({
        asked: stop.asked,
        applied: stop.applied,
        slider: stop.slider,
        label: stop.label,
        stored: stop.stored,
        tokens: stop.tokens,
        palette: stopExtremes.rows.map(({ name, hex }) => ({ name, hex })),
        darkest: stopExtremes.darkest ? stopExtremes.darkest.name : null,
        lightest: stopExtremes.lightest ? stopExtremes.lightest.name : null,
        rows: stopRows,
        themedRows,
        shots: stop.shots,
        failed: bad.map((r) => r.label),
      });
    }
    if (stopRecords.length) {
      say();
      const total = stopRecords.reduce((n, s) => n + s.rows.length, 0);
      const badStops = stopRecords.filter((s) => s.failed.length);
      say(
        badStops.length
          ? `${badStops.length} of ${stopRecords.length} stops carry a row under ${FLOOR}:1: ${badStops.map((s) => `${s.asked}%`).join(", ")} (${total} plain rows judged).`
          : `every one of ${stopRecords.length} stops clears ${FLOOR}:1 on its plain rows (${total} rows judged).`,
      );
    }

    if (jsonOut) {
      const record = {
        what: "T1.3 computed-colour check: path, helper line and deliverables badge",
        root: path.basename(serveRoot),
        head,
        at: new Date().toISOString(),
        floor: FLOOR,
        minPathPx: MIN_PATH_PX,
        themedHue: THEMED_HUE,
        palette: extremes.rows.map(({ name, hex }) => ({ name, hex })),
        darkest: extremes.darkest.name,
        lightest: extremes.lightest.name,
        rows,
        passed,
        failed: failed.map((r) => r.label),
        shots: [...(measured.defaultShots || []), ...(measured.themedShots || [])],
        stops: stopRecords,
      };
      await mkdir(path.dirname(path.resolve(jsonOut)), { recursive: true });
      await writeFile(path.resolve(jsonOut), `${JSON.stringify(record, null, 2)}\n`, "utf8");
      say(`record: ${path.resolve(jsonOut).replace(/\\/g, "/")}`);
    }
    return failed.length || stopFailed.length ? 1 : 0;
  } finally {
    await panel.stop().catch(() => {});
    if (!keep) await rm(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  let code = 0;
  try {
    code = await main();
  } catch (error) {
    console.error(error && error.stack ? error.stack : String(error));
    code = 2;
  }
  process.exit(code);
}
