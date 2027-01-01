// The panel's four LOOKS on the wire: the project theme colours (Ctrl+click a project's title row), the console's
// text size and weight, and the console's row spacing.
//
// WHY THIS FILE EXISTS. Those four were localStorage-only, so they were per ORIGIN: 0.0.0.0, localhost and
// 127.0.0.1 are three stores, and a browser that keeps no site data has none. Reopening the board lost them. They
// live in config.json under `looks` now, ride every snapshot as `settings.looks`, and are written by
// POST /api/settings/looks (lib/looks.js states the rule, public/core/looks.js its page half).
//
// What is pinned here is the server's half:
//   * the round trip - a save lands in config.json, in /api/state's settings and in the LIVE config, so the next
//     snapshot (and the next boot) describes what the reader set;
//   * a partial save - moving the console size must not clear the colours it did not mention;
//   * a refusal by name - a value the picker cannot show is 400 with a sentence, and the file keeps its last value;
//   * THE ONE-TIME ADOPTION - `adopt: true` writes only while the record is ABSENT, so two browsers opening an
//     empty server end on one record instead of overwriting each other;
//   * the two lists (public/app.js's pickers and lib/looks.js's ranges) agree, so a size cannot be offered in one
//     place and refused in the other.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { startPanel, post, readSource } from "../tools/panel-testkit.mjs";
import {
  TERM_SIZES,
  TERM_WEIGHT_IDS,
  ADDBAR_BRIGHT_DEFAULT,
  CMD_LOOK_DEFAULTS,
  THEME_IDS,
  THEME_DEFAULT,
  themeFrom,
  LOOKS_FIELDS,
  looksFrom,
  looksCopy,
  looksField,
  describeLooks,
} from "../lib/looks.js";

const readConfig = async (panel) => JSON.parse(await readFile(panel.configPath, "utf8"));
const state = async (panel) => (await fetch(`${panel.base}/api/state`)).json();
const config = async (panel) => (await fetch(`${panel.base}/api/config`)).json();
// The four fields a record carries that a request did not name: the compiled defaults (lib/looks.js), which is what
// the page is drawing for them already. Written out here rather than imported so a change to one is a red test.
const UNNAMED = { addBarBright: ADDBAR_BRIGHT_DEFAULT, addBarTop: true, cmdLook: { ...CMD_LOOK_DEFAULTS }, theme: THEME_DEFAULT };

test("a looks save round-trips through config.json, /api/state's settings and the live config", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());

  // BEFORE anyone saves: no record at all. That null is what the page's one-time adoption keys on, so it must be a
  // fact of its own and not an empty object dressed up as one.
  const before = await config(panel);
  assert.equal(before.looks, null, "a panel that has never stored these answers looks: null, not a default record");
  assert.equal((await state(panel)).settings.looks, null, "the snapshot carries the same null");

  // A save of the three console numbers. The colours nobody named arrive as an empty map, not as a refusal: the
  // record the reader now has is a complete one.
  const saved = await post(panel.base, "/api/settings/looks", { body: { termSize: 13, termWeight: "600", conRowSpace: 1.9 } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.json.adopted, false, "a plain save is not an adoption");
  assert.deepEqual(saved.json.looks, { projectHues: {}, termSize: 13, termWeight: "600", conRowSpace: 1.9, ...UNNAMED });

  // The durable half: a restart comes back to these numbers, because they are in the file the boot reads. The file
  // speaks about the four names the request named; the three this row added stay ABSENT until somebody saves them,
  // which is what lets a browser adopt its own cached green once (lib/looks.js looksHeld).
  const file = await readConfig(panel);
  assert.deepEqual(file.looks, { projectHues: {}, termSize: 13, termWeight: "600", conRowSpace: 1.9 }, "the record is one key in config.json, and it holds only the names that were sent");
  assert.equal(file.threads, before.threads, "the write left every other key where it was");
  assert.deepEqual(saved.json.looksHeld, ["projectHues", "termSize", "termWeight", "conRowSpace"], "an absent field is not a field the file holds");

  // The live half: /api/state and /api/config are built from the running config, and the next board frame carries it.
  // The snapshot answers a COMPLETE record (the page always paints one), so the three names nothing has saved yet
  // arrive as their compiled defaults while `looksHeld` says the file itself speaks about the four.
  const viaState = await state(panel);
  assert.deepEqual(viaState.settings.looks, { ...file.looks, ...UNNAMED }, "/api/state's settings carry the complete record");
  assert.deepEqual(viaState.settings.looksHeld, ["projectHues", "termSize", "termWeight", "conRowSpace"], "and name the fields the file holds");
  const viaConfig = await config(panel);
  assert.deepEqual(viaConfig.looks, { ...file.looks, ...UNNAMED }, "/api/config answers the complete record too");
  assert.deepEqual(viaConfig.looksHeld, ["projectHues", "termSize", "termWeight", "conRowSpace"], "with the file's own list of held names");

  // The colours, then a change of only the size: a partial save must not clear what it did not mention.
  const hues = await post(panel.base, "/api/settings/looks", { body: { projectHues: { alpha: 210, beta: 370 } } });
  assert.equal(hues.status, 200, hues.text);
  assert.deepEqual(hues.json.looks.projectHues, { alpha: 210, beta: 10 }, "a hue is wrapped onto the circle (370 is 10)");
  assert.equal(hues.json.looks.termSize, 13, "the size the request did not name is untouched");

  const size = await post(panel.base, "/api/settings/looks", { body: { termSize: 14 } });
  assert.equal(size.status, 200, size.text);
  assert.deepEqual(size.json.looks, { projectHues: { alpha: 210, beta: 10 }, termSize: 14, termWeight: "600", conRowSpace: 1.9, ...UNNAMED }, "the colours survive a size change");
  assert.deepEqual((await readConfig(panel)).looks, { projectHues: { alpha: 210, beta: 10 }, termSize: 14, termWeight: "600", conRowSpace: 1.9 });

  // Clearing every colour is a SAVE, not an absence: the record stays, so the next load does not re-adopt a stale
  // browser cache on top of the reader's deliberate reset.
  const cleared = await post(panel.base, "/api/settings/looks", { body: { projectHues: {} } });
  assert.equal(cleared.status, 200, cleared.text);
  assert.deepEqual(cleared.json.looks.projectHues, {}, "cleared colours are an empty map");
  assert.notEqual((await config(panel)).looks, null, "and the record is still there");
});

test("a value the picker cannot show is refused by name, and the file keeps its last value", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());

  const first = await post(panel.base, "/api/settings/looks", { body: { termSize: 12, termWeight: "500", conRowSpace: 1.6 } });
  assert.equal(first.status, 200, first.text);

  const bad = [
    [{ termSize: 13.7 }, /console size must be one of/],
    [{ termSize: "big" }, /console size must be one of/],
    [{ termWeight: "450" }, /console weight must be one of/],
    [{ conRowSpace: 0.5 }, /console row spacing must be a number from 1.2 to 2.4/],
    [{ conRowSpace: 4 }, /console row spacing must be a number from 1.2 to 2.4/],
    [{ projectHues: "red" }, /project hues must be an object/],
    [{ projectHues: { alpha: "warm" } }, /project hues: "alpha" is not a number of degrees/],
    [{ theme: "neon" }, new RegExp(`the panel theme must be one of ${THEME_IDS.join(", ")}`)],
    [{ theme: "" }, new RegExp(`the panel theme must be one of ${THEME_IDS.join(", ")}`)],
    [{ theme: 123 }, new RegExp(`the panel theme must be one of ${THEME_IDS.join(", ")}`)],
    [{ theme: null }, new RegExp(`the panel theme must be one of ${THEME_IDS.join(", ")}`)],
  ];
  for (const [body, needle] of bad) {
    const refused = await post(panel.base, "/api/settings/looks", { body });
    assert.equal(refused.status, 400, `${JSON.stringify(body)}: ${refused.text}`);
    assert.match(refused.json.error, needle, "the refusal names the control the reader used");
  }
  const empty = await post(panel.base, "/api/settings/looks", { body: {} });
  assert.equal(empty.status, 400, empty.text);
  assert.match(empty.json.error, /projectHues/);

  const file = await readConfig(panel);
  assert.deepEqual(file.looks, { projectHues: {}, termSize: 12, termWeight: "500", conRowSpace: 1.6 }, "a refused write leaves the last good record");
});

test("the one-time adoption writes only while the record is absent, and hands the loser the winner's values", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());

  // A browser that still has the old keys posts them once. `adopted: true` says the write happened.
  const first = await post(panel.base, "/api/settings/looks", {
    body: { projectHues: { alpha: 120 }, termSize: 13, termWeight: "600", conRowSpace: 1.8, adopt: true },
  });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.adopted, true, "the first adoption writes the record");
  assert.deepEqual(first.json.looks, { projectHues: { alpha: 120 }, termSize: 13, termWeight: "600", conRowSpace: 1.8, ...UNNAMED });

  // A second browser's stale cache arrives a moment later, also asking to adopt. It must NOT overwrite: the answer
  // carries the record that exists, and the page paints that instead of its own.
  const second = await post(panel.base, "/api/settings/looks", {
    body: { projectHues: { beta: 300 }, termSize: 10, termWeight: "300", conRowSpace: 2.2, adopt: true },
  });
  assert.equal(second.status, 200, second.text);
  assert.equal(second.json.adopted, false, "a record that exists is never overwritten by an adoption");
  assert.deepEqual(second.json.adoptedFields, [], "and it names no field as adopted");
  assert.deepEqual(second.json.looks, first.json.looks, "the loser is handed the winner's record");
  assert.deepEqual(
    (await readConfig(panel)).looks,
    { projectHues: { alpha: 120 }, termSize: 13, termWeight: "600", conRowSpace: 1.8 },
    "and the file is untouched by the loser - it holds the four names the adoption sent, not a default for the three",
  );

  // A name the record does NOT hold yet is adopted on its own, while the four the file carries keep their values: the
  // upgrade path - a config.json written before the add-agent bar's green and the card's numbers existed.
  const partly = await post(panel.base, "/api/settings/looks", {
    body: { addBarBright: 85, addBarTop: false, cmdLook: { side: 30, con: 22 }, adopt: true },
  });
  assert.equal(partly.status, 200, partly.text);
  assert.equal(partly.json.adopted, true, "the names the file lacks are adopted");
  assert.deepEqual(partly.json.adoptedFields, ["addBarBright", "addBarTop", "cmdLook"]);
  assert.deepEqual(partly.json.looksHeld, ["projectHues", "termSize", "termWeight", "conRowSpace", "addBarBright", "addBarTop", "cmdLook"]);
  assert.equal(partly.json.looks.addBarBright, 85, "the green this browser had is stored");
  assert.equal(partly.json.looks.addBarTop, false, "and its place");
  assert.deepEqual(partly.json.looks.cmdLook, { ...CMD_LOOK_DEFAULTS, side: 30, con: 22 }, "the card's two named rows, the other five from the record's own defaults");
  assert.equal(partly.json.looks.theme, THEME_DEFAULT, "and the unheld theme still answers its default");
  assert.deepEqual(partly.json.looks.projectHues, { alpha: 120 }, "the colours the file already held are untouched by the adoption");
  assert.equal(partly.json.looks.termSize, 13, "and so is the console size");

  // ...and theme is independently adoptable on its own without overwriting any of the seven existing fields.
  const themeAdopted = await post(panel.base, "/api/settings/looks", {
    body: { theme: "espresso-amber", adopt: true },
  });
  assert.equal(themeAdopted.status, 200, themeAdopted.text);
  assert.equal(themeAdopted.json.adopted, true, "the absent theme is adopted independently");
  assert.deepEqual(themeAdopted.json.adoptedFields, ["theme"]);
  assert.deepEqual(themeAdopted.json.looksHeld, ["projectHues", "termSize", "termWeight", "conRowSpace", "addBarBright", "addBarTop", "cmdLook", "theme"]);
  assert.equal(themeAdopted.json.looks.theme, "espresso-amber");
  assert.deepEqual(themeAdopted.json.looks.projectHues, { alpha: 120 });
  assert.equal(themeAdopted.json.looks.termSize, 13);
  assert.equal(themeAdopted.json.looks.addBarBright, 85);
  assert.equal(themeAdopted.json.looks.addBarTop, false);
  assert.deepEqual(themeAdopted.json.looks.cmdLook, { ...CMD_LOOK_DEFAULTS, side: 30, con: 22 });

  // ...and a second adopt of theme is refused: it is held now.
  const themeAgain = await post(panel.base, "/api/settings/looks", {
    body: { theme: "paper-daylight", adopt: true },
  });
  assert.equal(themeAgain.status, 200, themeAgain.text);
  assert.equal(themeAgain.json.adopted, false, "a held theme is never overwritten by an adoption");
  assert.deepEqual(themeAgain.json.adoptedFields, []);
  assert.equal(themeAgain.json.looks.theme, "espresso-amber", "the adopted theme stands");

  // ...and a second adopt of the same names is refused: they are held now.
  const again = await post(panel.base, "/api/settings/looks", {
    body: { addBarBright: 5, addBarTop: true, adopt: true },
  });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.adopted, false, "a field that is held is never overwritten by an adoption");
  assert.equal(again.json.looks.addBarBright, 85, "the adopted green stands");
  assert.equal(again.json.looks.addBarTop, false);

  // After the record exists, a plain save is still the reader's to make: the refusal above is about ADOPTION only.
  const themePatched = await post(panel.base, "/api/settings/looks", { body: { theme: "catppuccin-mocha" } });
  assert.equal(themePatched.status, 200, themePatched.text);
  assert.equal(themePatched.json.adopted, false);
  assert.equal(themePatched.json.looks.theme, "catppuccin-mocha", "a deliberate save patches theme independently");
  assert.deepEqual(themePatched.json.looks.projectHues, { alpha: 120 }, "and leaves the other fields untouched");
  assert.equal(themePatched.json.looks.addBarBright, 85);
  assert.equal((await readConfig(panel)).looks.theme, "catppuccin-mocha", "and lands in config.json");
  assert.equal((await state(panel)).settings.looks.theme, "catppuccin-mocha", "and in /api/state");

  const edited = await post(panel.base, "/api/settings/looks", { body: { termSize: 12 } });
  assert.equal(edited.status, 200, edited.text);
  assert.equal(edited.json.adopted, false);
  assert.equal(edited.json.looks.termSize, 12, "a deliberate save moves the record after an adoption");
  assert.deepEqual(edited.json.looks.projectHues, { alpha: 120 }, "and leaves the adopted colours alone");
  assert.equal(edited.json.looks.theme, "catppuccin-mocha", "and leaves the theme alone");
});

test("the picker's lists and the file's ranges are the same lists", () => {
  // public/app.js owns the two pickers; lib/looks.js owns what the route will store. A size added to one and not the
  // other is a control that offers a value the route refuses (or a file value no picker can show), and it looks like
  // nothing at all in a screenshot. This is where that drift is caught.
  // The two pickers live in public/settings-display.js now (cut 11, row 1361), which the page loads before app.js.
  const app = [readSource("public/settings-display.js"), readSource("public/app.js")].join("\n").replace(/\r\n/g, "\n");
  const sizes = /const TERM_SIZES = \[([^\]]+)\];/.exec(app);
  const weights = /const TERM_WEIGHTS = \[([\s\S]*?)\n\];/.exec(app);
  assert.ok(sizes && weights, "public/app.js still declares TERM_SIZES and TERM_WEIGHTS");
  assert.deepEqual(sizes[1].split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n)), [...TERM_SIZES], "TERM_SIZES agrees with lib/looks.js");
  const ids = [...weights[1].matchAll(/id:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, [...TERM_WEIGHT_IDS], "TERM_WEIGHTS agrees with lib/looks.js");

  // The row-spacing range is stated three times on the page (the slider's min/max, app.js's clamp and the file's
  // limits) and the three have to be one range.
  const html = readSource("public/index.html").replace(/\r\n/g, "\n");
  const row = html.slice(html.indexOf('id="con-row-space"') - 400, html.indexOf('id="con-row-space"') + 400);
  assert.match(row, /min="1\.2"/, "the slider's minimum is the file's minimum");
  assert.match(row, /max="2\.4"/, "and its maximum is the file's maximum");
});

test("lib/looks.js exports theme helpers, validates strictly, and describes theme", () => {
  assert.deepEqual(THEME_IDS, ["slate", "nordic-frost", "espresso-amber", "catppuccin-mocha", "linear-oled", "paper-daylight"]);
  assert.equal(THEME_DEFAULT, "slate");
  assert.equal(LOOKS_FIELDS[LOOKS_FIELDS.length - 1], "theme");
  assert.equal(LOOKS_FIELDS.length, 8);
  assert.equal(themeFrom("paper-daylight"), "paper-daylight");
  assert.equal(themeFrom("unknown"), "slate");
  assert.equal(themeFrom(undefined), "slate");
  assert.equal(looksFrom({ theme: "linear-oled" }).theme, "linear-oled");
  assert.equal(looksFrom({ theme: "bogus" }).theme, "slate");
  assert.equal(looksCopy(looksFrom({ theme: "nordic-frost" })).theme, "nordic-frost");
  assert.deepEqual(looksField("theme", "catppuccin-mocha"), { ok: true, value: "catppuccin-mocha" });
  const bad = looksField("theme", "solarized");
  assert.equal(bad.ok, false);
  for (const id of THEME_IDS) assert.ok(bad.error.includes(id), `error lists allowed theme ${id}`);
  assert.match(describeLooks(looksFrom({ theme: "espresso-amber" })), /theme espresso-amber$/);
});
