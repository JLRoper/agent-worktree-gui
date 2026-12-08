// "Previous turn on send": the two answers, and the rule each one writes.
//
// Sending a reply used to have one behaviour: the turn you were reading folded itself into a compact snippet.
// It became a setting (Settings > Agent cards) with three answers, and is now two: leave the turn exactly as it
// was, or minimize it before the new turn's output is drawn. The third answer (freeze a snippet, a six-line block
// of the answer) went with the block: a closed turn is the one-line peek, so a snippet was a second shape for the
// state the peek already draws. The plan is the page's own function, so this slices it out of public/app.js and
// drives it with a stub localStorage, the way settings-groups.test.js and chart-columns.test.js drive their
// regions. Five facts:
//
//   1. the default closes the turn the reader was reading, which is what the old default did (the peek replaced
//      the snippet as the form of a closed turn);
//   2. "leave as is" pins an open turn open and writes NOTHING about a folded one - re-opening a turn the reader
//      folded by hand is not "leave it";
//   3. "minimize" closes every earlier turn, so each falls to its one-line peek;
//   4. an unknown, missing or retired stored value falls back to a mode the page can draw - the old "snippet"
//      answer reads as minimize, because it closed the turn too;
//   5. the row exists once, in the Agent cards group, as a select over exactly those two values, and the page
//      paints it at boot and writes it on change.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceRegion } from "../tools/panel-testkit.mjs";

// The plan writes through the transcript renderer's fold book (public/core/turn-fold.js), so the sliced region is
// given the real module rather than a stub — the same object the page loads.
await import("../public/core/turn-fold.js");
const wtTurnFold = globalThis.wtTurnFold;

const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const settings = readFileSync(new URL("../public/settings.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

// The two appliers were cut out of app.js into settings.js (step 6 of the module map), so the region
// and the writers it declares come from the two files together.
function declaredIn(source, name) {
  const at = source.indexOf(`function ${name}(`);
  assert.ok(at > 0, `${name} is in public/settings.js`);
  return source.slice(at, source.indexOf("\nfunction ", at + 10));
}

const region = `${sliceRegion(src, "previous turn on send")}
${declaredIn(settings, "applyPreviousTurnPlan")}
${declaredIn(settings, "applyPrevTurnMode")}`;

function page({ stored = null, select = null } = {}) {
  const store = new Map();
  if (stored !== null) store.set("wtgui.prevTurn", stored);
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => void store.set(k, String(v)),
  };
  const state = { turnOpen: new Map() };
  const $ = (id) => (id === "prev-turn-mode" ? select : null);
  const api = new Function(
    "localStorage",
    "state",
    "$",
    "wtTurnFold",
    `${region}; return { PREV_TURN_MODES, previousTurnPlan, applyPreviousTurnPlan, prevTurnMode, applyPrevTurnMode };`,
  )(localStorage, state, $, wtTurnFold);
  return { ...api, store, state };
}

// The turns a conversation hands over: the one just finished, one the reader folded, one still running.
const turns = [
  { id: "turn-3", open: true },
  { id: "turn-2", open: false },
  { id: "turn-1", open: true },
];

test("the default closes the turn the reader was reading", () => {
  const p = page();
  assert.equal(p.prevTurnMode(), "minimize", "nothing stored means the default answer");
  const plan = p.previousTurnPlan("minimize", turns);
  assert.deepEqual(plan, [
    { id: "turn-3", open: false },
    { id: "turn-2", open: false },
    { id: "turn-1", open: false },
  ]);

  p.applyPreviousTurnPlan(plan);
  assert.equal([...p.state.turnOpen.values()].some(Boolean), false, "no older turn is left explicitly open");
  assert.deepEqual([...p.state.turnOpen.keys()].sort(), ["turn-1", "turn-2", "turn-3"], "every earlier turn is closed");
});

test("leave as is keeps an open turn open and says nothing about a folded one", () => {
  const p = page({ stored: "keep" });
  assert.equal(p.prevTurnMode(), "keep");
  const plan = p.previousTurnPlan("keep", turns);
  assert.deepEqual(plan, [
    { id: "turn-3", open: true },
    { id: "turn-2", open: undefined },
    { id: "turn-1", open: true },
  ]);

  p.applyPreviousTurnPlan(plan);
  assert.equal(p.state.turnOpen.get("turn-3"), true, "the turn the reader was reading stays open");
  assert.equal(p.state.turnOpen.get("turn-2"), undefined, "a turn the reader had folded is not reopened");
});

test("minimize folds every earlier turn to its one-line peek", () => {
  const p = page({ stored: "minimize" });
  assert.equal(p.prevTurnMode(), "minimize");
  p.state.turnOpen.set("turn-2", true);
  const plan = p.previousTurnPlan("minimize", turns);
  assert.deepEqual(plan, [
    { id: "turn-3", open: false },
    { id: "turn-2", open: false },
    { id: "turn-1", open: false },
  ]);
  p.applyPreviousTurnPlan(plan);
  assert.equal([...p.state.turnOpen.values()].some(Boolean), false, "nothing stays open");
});

test("an unknown or retired mode falls back to the default, and the plan never mutates its input", () => {
  const p = page({ stored: "shrink" });
  assert.equal(p.prevTurnMode(), "minimize", "a hand-edited store cannot invent a third mode");
  assert.deepEqual(p.previousTurnPlan("nonsense", turns), p.previousTurnPlan("minimize", turns));
  assert.deepEqual(turns, [
    { id: "turn-3", open: true },
    { id: "turn-2", open: false },
    { id: "turn-1", open: true },
  ]);
  assert.deepEqual(p.PREV_TURN_MODES, ["keep", "minimize"]);

  // The answer this build retired: a reader who chose it had his turn closed, which is the default's own answer.
  const retired = page({ stored: "snippet" });
  assert.equal(retired.prevTurnMode(), "minimize", "the old snippet answer is not a mode the page draws any more");
});

test("the row writes its answer, and the page paints it at boot", () => {
  const select = { value: "minimize" };
  const p = page({ select });
  p.applyPrevTurnMode("keep");
  assert.equal(select.value, "keep", "the select shows the stored answer");
  assert.equal(p.store.get("wtgui.prevTurn"), "keep");
  p.applyPrevTurnMode("nope");
  assert.equal(select.value, "minimize", "an unknown answer is written back as the default");
  assert.equal(p.store.get("wtgui.prevTurn"), "minimize");

  assert.match(src, /if \(\$\("prev-turn-mode"\)\) \$\("prev-turn-mode"\)\.value = prevTurnMode\(\);/, "the row is painted from the store at boot");
  assert.match(src, /\$\("prev-turn-mode"\)\?\.addEventListener\("change", \(e\) => applyPrevTurnMode\(e\.target\.value\)\)/, "a change is written");
  assert.match(src, /previousTurnPlan\(\s*prevTurnMode\(\)/, "the send reads the setting, not a constant");
});

test("the row is one select in the Agent cards group, with exactly the two answers", () => {
  const settingsStart = html.indexOf('<div id="settings"');
  const settings = html.slice(settingsStart, html.indexOf("<main", settingsStart));
  assert.equal(settings.split('id="prev-turn-mode"').length - 1, 1, "the select appears once in Settings");
  assert.equal(html.split('id="prev-turn-mode"').length - 1, 1, "and once in the page");

  const cardsStart = settings.indexOf('data-settings-group="cards"');
  const cards = settings.slice(cardsStart, settings.indexOf('<div class="settings-group', cardsStart + 10));
  assert.ok(cards.includes('id="prev-turn-mode"'), "the row lives in the Agent cards group");

  const row = cards.match(/<label class="settings-row[^"]*" for="prev-turn-mode" title="([^"]+)">([\s\S]*?)<\/label>/);
  assert.ok(row, "the row is a labelled settings row");
  assert.match(row[1], /leave as is/, "the tooltip names the first answer");
  assert.match(row[1], /minimize it/, "and the second");
  assert.match(row[2], /<select id="prev-turn-mode">/, "the control is a select, because there are two answers");
  const values = [...row[2].matchAll(/<option value="([^"]+)"/g)].map(([, v]) => v);
  assert.deepEqual(values, ["minimize", "keep"], "exactly the two modes, the default first");
});
