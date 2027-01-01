// The Display tab's three panel-wide values, proved the way the reader met them: across a node restart.
//
// WHY THIS FILE EXISTS. Settings > Display kept six of its controls in localStorage alone - the add-agent bar's green
// and its place, and the command card's seven numbers (its side margin, its inside padding, its blank lines and the
// console text's own inset). localStorage is per ORIGIN (0.0.0.0, localhost and 127.0.0.1 are three stores, and a
// browser that keeps no site data has none), so every one of them came back at the compiled default after a restart
// that reopened the board on another address - while the project colours, the console size, the weight and the row
// spacing survived, because those four had already moved into config.json's `looks` record (lib/looks.js). The three
// are panel-wide display values too, so they live there now, beside the four:
//
//   addBarBright  the + bar's green, 0 to 100 in steps of 5 (Settings > Display, "Add-agent bar")
//   addBarTop     where the bar sits: true above the cards, false below them
//   cmdLook       the command card's seven numbers, one object
//
// What is pinned, case by case:
//   1. SURVIVE A RESTART. A value saved through POST /api/settings/looks is still there after the process is stopped
//      and started again on the same folder, and a page with an EMPTY cache paints it from the record.
//   2. A STALE CACHE LOSES. This browser's cache says one thing and the record another; the record is what the page
//      draws, and the cache is corrected to it.
//   3. AN ABSENT NAME ADOPTS ONCE. A config.json written before this row holds the four only; the page offers its own
//      cached green, place and card ONCE, and a second snapshot does not offer them again.
//   4. REFUSED BY NAME. A value the control cannot show is a 400 with the reader's own words for the box, and the
//      file keeps the record it had.
//   5. THE TWO TABLES AGREE. public/app.js owns the sliders and their ranges; lib/looks.js owns what the file may
//      hold. A range widened in one place and not the other is a red test rather than a value that is offered and
//      refused.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { boot, post, readSource } from "../tools/panel-testkit.mjs";
import * as LOOKS from "../lib/looks.js";

// The module's own numbers, with the compiled values written out as the fallback: this file has to LOAD against a
// branch that has not added the fields yet, so each case below fails on its own assertion rather than the whole file
// failing to import - that is what makes "red on main, green on the branch" a number per case.
const ADDBAR_BRIGHT_DEFAULT = LOOKS.ADDBAR_BRIGHT_DEFAULT ?? 40;
const ADDBAR_BRIGHT_MIN = LOOKS.ADDBAR_BRIGHT_MIN ?? 0;
const ADDBAR_BRIGHT_MAX = LOOKS.ADDBAR_BRIGHT_MAX ?? 100;
const ADDBAR_BRIGHT_STEP = LOOKS.ADDBAR_BRIGHT_STEP ?? 5;
const CMD_LOOK_DEFAULTS = LOOKS.CMD_LOOK_DEFAULTS || { rows: 2, side: 0, pad: 8, padTop: 0, padBottom: 0, blank: 0, con: 10 };
const CMD_LOOK_LIMITS = LOOKS.CMD_LOOK_LIMITS || {};

const page = (rel) => readSource(rel).replace(/\r\n/g, "\n");
const source = {
  // The Settings > Display band lives in public/settings-display.js (cut 11, row 1361), which the page loads before
  // app.js: the source is read in the page's order.
  app: [page("public/settings-display.js"), page("public/app.js")].join("\n"),
  settings: page("public/settings.js"),
  looks: page("public/core/looks.js"),
  themeHue: page("public/core/theme-hue.js"),
};

// The three blocks of public/app.js the appliers read: the bar's green and place, the command card's tables and
// applier, and the two appliers themselves out of public/settings.js. Sliced rather than loaded whole so this file
// stays about the three values and not about the page.
function slice(text, from, to, what) {
  const at = text.indexOf(from);
  const end = text.indexOf(to);
  assert.ok(at >= 0 && end > at, `the source still carries ${what}`);
  return text.slice(at, end);
}
const ADDBAR = slice(source.app, "// ---- the add-agent bar's green", "// The grey flash says", "the add-agent bar block");
const CMD_LOOK = slice(source.app, "// ---- the assistant console command card's look", "// public/assistant.js's keydown calls this by name on window.", "the command card look block");
const APPLIERS = slice(source.settings, "function applyAddBarBrightness", "function applyGreyFlash", "the two add-agent bar appliers");

// A page small enough to drive: storage, `:root`'s style, the body's classes, the three controls, and a recorder for
// the route. No console, no board: the paint this file is about is five CSS variables and one body class.
function makePage({ stored = {}, answer = null } = {}) {
  const vars = new Map();
  const store = { ...stored };
  const classes = new Set();
  const posts = [];
  const els = {
    "addbar-bright": { value: "" },
    "addbar-pct": { textContent: "" },
    "addbar-top": { checked: true },
  };
  const ctx = vm.createContext({
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? String(store[k]) : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
    },
    document: {
      documentElement: { style: { setProperty: (k, v) => vars.set(String(k), String(v)) } },
      body: {
        classList: {
          contains: (c) => classes.has(c),
          toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
        },
      },
      activeElement: null,
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
    },
    requestAnimationFrame: (fn) => {
      if (typeof fn === "function") fn();
    },
    CSS: { escape: (s) => String(s) },
    $: (id) => els[id] || null,
    updateColorsRow: () => {},
    apiFetch: async (url, opts) => {
      posts.push({ url, body: JSON.parse(opts.body) });
      const body = typeof answer === "function" ? answer(posts.length) : answer;
      return { ok: true, status: 200, json: async () => body };
    },
    showBanner: (msg) => posts.push({ banner: msg }),
    console,
  });
  vm.runInContext(source.themeHue, ctx);
  ctx.state = { projectHues: ctx.wtThemeHue.load("wm.projectHues") };
  vm.runInContext(source.looks, ctx);
  vm.runInContext(ADDBAR, ctx);
  vm.runInContext(CMD_LOOK, ctx);
  vm.runInContext(APPLIERS, ctx);
  const rec = { ctx: ctx.wtLooks, vars, store, classes, els };
  // The route calls are read live: an adoption is posted from a promise chain after applySettings has returned.
  Object.defineProperty(rec, "posts", { get: () => posts.filter((p) => p.url) });
  Object.defineProperty(rec, "banners", { get: () => posts.filter((p) => p.banner) });
  return rec;
}

const settle = () => new Promise((r) => setTimeout(r, 5));
const CARD = { ...CMD_LOOK_DEFAULTS, side: 30, con: 22 };

// ---- 1. a restart ----------------------------------------------------------------------------------------------
test("the margin and the add-agent bar's place survive a node restart", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-looks-persist-"));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  });
  const bootOptions = { dir, keep: true, config: { threads: 1, worktreeSeconds: 60 } };

  const first = await boot(bootOptions);
  const saved = await post(first.base, "/api/settings/looks", { body: { addBarBright: 85, addBarTop: false, cmdLook: CARD, theme: "nordic-frost" } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.json.looks.addBarBright, 85);
  assert.equal(saved.json.looks.addBarTop, false);
  assert.deepEqual(saved.json.looks.cmdLook, CARD);
  assert.equal(saved.json.looks.theme, "nordic-frost");
  // The four the record already had are completed from the defaults, because a record is whole (lib/looks.js).
  assert.equal(saved.json.looks.termSize, 11.5);
  assert.deepEqual(saved.json.looksHeld, ["projectHues", "termSize", "termWeight", "conRowSpace", "addBarBright", "addBarTop", "cmdLook", "theme"]);
  await first.stop();

  // THE RESTART. Same folder, new process: the record is read from config.json, not from the process that wrote it.
  const second = await boot({ ...bootOptions, reuseConfig: true });
  try {
    const file = JSON.parse(await readFile(second.configPath, "utf8"));
    assert.equal(file.looks.addBarBright, 85, "config.json holds the green");
    assert.equal(file.looks.addBarTop, false, "and the bar's place");
    assert.deepEqual(file.looks.cmdLook, CARD, "and the card's seven numbers, both margins included");
    assert.equal(file.looks.theme, "nordic-frost", "and the panel theme");

    const settings = (await (await fetch(`${second.base}/api/state`)).json()).settings;
    assert.equal(settings.looks.addBarBright, 85, "/api/state carries it after the restart");
    assert.equal(settings.looks.addBarTop, false);
    assert.deepEqual(settings.looks.cmdLook, CARD);
    assert.equal(settings.looks.theme, "nordic-frost");
    assert.equal(settings.looksHeld.length, 8, "and the file is known to hold all eight now");

    // A page with an EMPTY cache - another origin, another browser - paints the record it is handed.
    const page = makePage({ stored: {} });
    assert.equal(page.ctx.applySettings(settings), "painted");
    assert.equal(page.classes.has("addbar-top"), false, "the bar is drawn BELOW the cards, as the reader left it");
    assert.equal(page.vars.get("--cmd-side"), "30px", "the card's side margin is the saved one");
    assert.equal(page.vars.get("--con-side"), "22px", "and the console text's inset");
    // The green is five hsl() variables off one number; 85 is the value the slider shows, so the variable must be the
    // 85% stop, not the 40% default.
    assert.equal(page.vars.get("--addbar"), "hsl(140 57% 36%)", "the green is the 85% stop");
    assert.equal(page.store["wtgui.addbar"], "85", "and this frame's cache now holds what the server said");
  } finally {
    await second.stop();
  }
});

// ---- 2. a stale cache -------------------------------------------------------------------------------------------
test("a stale local cache loses to the server record, for the bar and the card alike", () => {
  const page = makePage({
    stored: {
      "wtgui.addbar": "85",
      "wtgui.addbarTop": "0",
      "wtgui.cmdLook": JSON.stringify(CARD),
    },
  });
  // This is the state after a reload: the cache has been painted and the socket's first frame arrives.
  const outcome = page.ctx.applySettings({
    looks: { projectHues: {}, termSize: 11.5, termWeight: "400", conRowSpace: 1.5, addBarBright: 55, addBarTop: true, cmdLook: { ...CMD_LOOK_DEFAULTS, side: 12, con: 4 } },
    looksHeld: ["projectHues", "termSize", "termWeight", "conRowSpace", "addBarBright", "addBarTop", "cmdLook"],
  });
  assert.equal(outcome, "painted");
  assert.equal(page.classes.has("addbar-top"), true, "the record puts the bar back above the cards");
  assert.equal(page.vars.get("--cmd-side"), "12px", "the record's margin, not the cached 30");
  assert.equal(page.vars.get("--con-side"), "4px");
  assert.equal(page.vars.get("--addbar"), "hsl(140 52% 29%)", "the record's green, not the cached 85");
  assert.equal(page.store["wtgui.addbarTop"], "1", "the cache is corrected to the record, not merged with it");
  assert.equal(page.store["wtgui.addbar"], "55");
  assert.deepEqual(JSON.parse(page.store["wtgui.cmdLook"]), { ...CMD_LOOK_DEFAULTS, side: 12, con: 4 });

  // The same record again is one paint: a reconnect cannot move what the first frame already drew.
  assert.equal(page.ctx.applySettings({
    looks: { projectHues: {}, termSize: 11.5, termWeight: "400", conRowSpace: 1.5, addBarBright: 55, addBarTop: true, cmdLook: { ...CMD_LOOK_DEFAULTS, side: 12, con: 4 } },
    looksHeld: ["projectHues", "termSize", "termWeight", "conRowSpace", "addBarBright", "addBarTop", "cmdLook"],
  }), "same");
});

// ---- 3. the one-time adoption, per name -------------------------------------------------------------------------
test("a name the record does not hold is adopted from the cache ONCE, and the four the file holds are untouched", async () => {
  const page = makePage({
    stored: { "wtgui.addbar": "85", "wtgui.addbarTop": "0", "wtgui.cmdLook": JSON.stringify(CARD) },
    answer: {
      ok: true,
      adopted: true,
      adoptedFields: ["addBarBright", "addBarTop", "cmdLook"],
      looks: { projectHues: { alpha: 210 }, termSize: 13, termWeight: "600", conRowSpace: 1.9, addBarBright: 85, addBarTop: false, cmdLook: CARD },
      looksHeld: ["projectHues", "termSize", "termWeight", "conRowSpace", "addBarBright", "addBarTop", "cmdLook"],
    },
  });
  const record = { projectHues: { alpha: 210 }, termSize: 13, termWeight: "600", conRowSpace: 1.9, addBarBright: 40, addBarTop: true, cmdLook: { ...CMD_LOOK_DEFAULTS } };
  assert.equal(page.ctx.applySettings({ looks: record, looksHeld: ["projectHues", "termSize", "termWeight", "conRowSpace"] }), "adopting");
  await settle();
  assert.equal(page.posts.length, 1, "one post, not one per snapshot");
  assert.deepEqual(
    page.posts[0].body,
    { addBarBright: 85, addBarTop: false, cmdLook: CARD, adopt: true },
    "only the names this browser has a cache for, and only those the file does not hold",
  );
  // The defaults the record answered for the three were NOT painted over the cache while the adoption was in flight:
  // the bar this page draws is still the reader's, at 85 and below the cards.
  assert.equal(page.classes.has("addbar-top"), false);
  // The answer's record is the page's now.
  assert.equal(page.store["wtgui.addbarTop"], "0");
  assert.equal(page.store["wtgui.cmdLook"], JSON.stringify(CARD));

  // The snapshot the server sends after the adoption: all seven held, the three at the values this browser had. The
  // page has already painted this answer, so the frame costs nothing - a reconnect cannot move it.
  const after = { projectHues: { alpha: 210 }, termSize: 13, termWeight: "600", conRowSpace: 1.9, addBarBright: 85, addBarTop: false, cmdLook: CARD };
  assert.equal(page.ctx.applySettings({ looks: after, looksHeld: ["projectHues", "termSize", "termWeight", "conRowSpace", "addBarBright", "addBarTop", "cmdLook"] }), "same");
  assert.equal(page.store["wtgui.addbarTop"], "0", "the adopted place is what the page draws and what it caches");
  await settle();
  assert.equal(page.posts.length, 1, "a later snapshot does not ask again, and paints nothing back");

  // A browser with NOTHING cached offers nothing: the record it would create is a set of defaults.
  const empty = makePage({ stored: {}, answer: { ok: true, adopted: true, looks: record, looksHeld: [] } });
  assert.equal(empty.ctx.applySettings({ looks: record, looksHeld: ["projectHues"] }), "painted");
  await settle();
  assert.equal(empty.posts.length, 0, "nothing is adopted from an empty cache");
});

// ---- 4. the refusals, by name ------------------------------------------------------------------------------------
test("the route refuses a value it cannot store, naming the box the reader moved", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-looks-refuse-"));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  });
  const panel = await boot({ dir, keep: false, config: { threads: 1, worktreeSeconds: 60 } });
  try {
    const good = await post(panel.base, "/api/settings/looks", { body: { addBarBright: 60, addBarTop: true, cmdLook: { side: 20 }, theme: "espresso-amber" } });
    assert.equal(good.status, 200, good.text);

    const bad = [
      [{ addBarBright: 37 }, /add-agent bar's green must be a whole number from 0 to 100 in steps of 5/],
      [{ addBarBright: 110 }, /add-agent bar's green must be a whole number from 0 to 100 in steps of 5/],
      [{ addBarBright: "bright" }, /add-agent bar's green must be a whole number from 0 to 100 in steps of 5/],
      [{ addBarTop: "yes" }, /add-agent bar's place must be true \(above the cards\) or false \(below them\)/],
      [{ cmdLook: { side: 999 } }, /the command card's box side margin must be a whole number from 0 to 60/],
      [{ cmdLook: { con: 61 } }, /the command card's console text side margin must be a whole number from 0 to 60/],
      [{ cmdLook: { pad: 2.5 } }, /the command card's box padding must be a whole number from 0 to 32/],
      [{ cmdLook: { rows: 9 } }, /the command card's preview rows must be a whole number from 1 to 8/],
      [{ cmdLook: { margin: 4 } }, /the command card's look has no field "margin"/],
      [{ cmdLook: 30 }, /the command card's look must be an object/],
      [{ theme: "neon-disco" }, /the panel theme must be one of slate, nordic-frost, espresso-amber, catppuccin-mocha, linear-oled, paper-daylight/],
      [{ theme: 42 }, /the panel theme must be one of slate, nordic-frost, espresso-amber, catppuccin-mocha, linear-oled, paper-daylight/],
    ];
    for (const [body, needle] of bad) {
      const refused = await post(panel.base, "/api/settings/looks", { body });
      assert.equal(refused.status, 400, `${JSON.stringify(body)}: ${refused.text}`);
      assert.match(refused.json.error, needle, "the refusal names the control the reader used");
    }
    const file = JSON.parse(await readFile(panel.configPath, "utf8"));
    assert.equal(file.looks.addBarBright, 60, "a refused write leaves the last good value");
    assert.equal(file.looks.theme, "espresso-amber", "and the last good theme");
    assert.deepEqual(file.looks.cmdLook, { ...CMD_LOOK_DEFAULTS, side: 20 }, "and the half-saved card keeps its other six");
  } finally {
    await panel.stop();
  }
});

// ---- 5. the two tables -------------------------------------------------------------------------------------------
test("public/app.js's slider and lib/looks.js's range are the same range", () => {
  // The green's ladder, read out of the markup the reader moves and the formula app.js owns.
  const html = page("public/index.html");
  const slider = /<input id="addbar-bright" type="range" min="(\d+)" max="(\d+)" step="(\d+)"/.exec(html);
  assert.ok(slider, "the add-agent bar's slider is in the markup");
  assert.deepEqual([Number(slider[1]), Number(slider[2]), Number(slider[3])], [ADDBAR_BRIGHT_MIN, ADDBAR_BRIGHT_MAX, ADDBAR_BRIGHT_STEP], "the slider offers the range the file holds");
  assert.match(source.app, /const ADDBAR_DEFAULT = 40;/, "app.js's default is the file's");
  assert.equal(ADDBAR_BRIGHT_DEFAULT, 40);

  // The command card's seven numbers: one table each, and every range and default equal.
  const limits = /const CMD_LOOK_LIMITS = Object\.freeze\(\{([\s\S]*?)\n\}\);/.exec(source.app);
  assert.ok(limits, "app.js still declares CMD_LOOK_LIMITS");
  for (const [, key, lo, hi] of limits[1].matchAll(/(\w+): \[(\d+), (\d+)\]/g)) {
    assert.deepEqual([Number(lo), Number(hi)], [...CMD_LOOK_LIMITS[key]], `${key} is the same range in both files`);
  }
  const defaults = /const CMD_LOOK_DEFAULTS = Object\.freeze\(\{([^}]*)\}\);/.exec(source.app);
  assert.ok(defaults, "app.js still declares CMD_LOOK_DEFAULTS");
  for (const [, key, value] of defaults[1].matchAll(/(\w+): (\d+)/g)) {
    assert.equal(Number(value), CMD_LOOK_DEFAULTS[key], `${key} has the same default in both files`);
  }
  // Every input the card's table names is a row on the Display tab, so the route's ranges are the reader's controls.
  for (const id of ["cmd-rows", "cmd-side", "cmd-pad", "cmd-pad-top", "cmd-pad-bottom", "cmd-blank", "cmd-con"]) {
    assert.ok(html.includes(`id="${id}"`), `${id} is still a row`);
  }
});
