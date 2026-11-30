// The Unattached agents card starts MINIMIZED (row 416).
//
// The two fixed cards keep their fold in `wm.collapsedFixed`, and that store only ever records COLLAPSED ids. An
// absent "agents" entry therefore used to mean EXPANDED, so a hard refresh opened the unattached panel for every
// reader who had never folded it - the reader's complaint. The default now comes from the page's own state: an
// untouched card takes FIXED_DEFAULT_COLLAPSED ("agents"), a card the reader has folded or unfolded keeps their
// choice in `wm.fixedChosen` (written on a click of that card's head only), and a stored collapse is honored.
//
// These tests drive the shipped code: the region around the default and its store is sliced out of public/app.js,
// and `toggleFixed` with it. Five facts:
//
//   1. an untouched store starts #agents collapsed and #newagent open;
//   2. the default is written into the fold state the painter reads, and persisted;
//   3. a stored collapse still applies - the default never reopens a folded card;
//   4. an explicit expand (the head click) survives a reload, and a second click collapses it again;
//   5. only the card's own head writes the choice: no global gesture does, and the shipped markup paints #agents
//      folded before any script runs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { sliceBetween, sliceRegion } from "../tools/panel-testkit.mjs";

const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const region = sliceRegion(source, "the fixed cards' default fold", "the fixed cards' default fold");
const toggleSource = sliceBetween(source, "function toggleFixed(name) {", "// Opening a project is the reader's own promotion signal");
const everythingSource = sliceBetween(source, "function setEverythingOpen(open) {", "function toggleEverything()");
const revealSource = sliceBetween(source, "function revealCard(id) {", "// Aiming the spawn card must also SHOW it");

const FIXED_CARDS = ["newagent", "agents"];

// One page load: the stores are read into `state` exactly as app.js does at boot, and the painted-region code is
// loaded into a context whose only page services are the two stubs the region needs.
function load({ collapsed = [], chosen = [] } = {}) {
  const stored = {};
  if (collapsed) stored["wm.collapsedFixed"] = JSON.stringify(collapsed);
  if (chosen) stored["wm.fixedChosen"] = JSON.stringify(chosen);
  const localStorage = {
    getItem: (key) => (key in stored ? stored[key] : null),
    setItem: (key, value) => {
      stored[key] = String(value);
    },
  };
  const state = {
    collapsedFixed: new Set(JSON.parse(stored["wm.collapsedFixed"] || "[]")),
    fixedChosen: new Set(JSON.parse(stored["wm.fixedChosen"] || "[]")),
  };
  const context = vm.createContext({
    state,
    localStorage,
    FIXED_CARDS,
    // The real writers from app.js, kept in step with the state the region reads.
    saveCollapsedFixed: () => localStorage.setItem("wm.collapsedFixed", JSON.stringify([...state.collapsedFixed])),
    scheduleCollapseCascade: () => null,
    applyFixedCollapse: () => {},
  });
  vm.runInContext(region, context);
  vm.runInContext(toggleSource, context);
  vm.runInContext(revealSource, context);
  const run = (code) => vm.runInContext(code, context);
  return { state, stored, run, html };
}

test("an untouched store starts the unattached card minimized and leaves the new-agent card open", () => {
  const { state, run } = load();
  assert.equal(run("fixedCardStartsCollapsed('agents', state.collapsedFixed, state.fixedChosen)"), true);
  assert.equal(run("fixedCardStartsCollapsed('newagent', state.collapsedFixed, state.fixedChosen)"), false);
  const changed = run("defaultFixedCollapse()");
  assert.equal(changed, true);
  assert.deepEqual([...state.collapsedFixed].sort(), ["agents"]);
  assert.deepEqual([...state.fixedChosen], []);
});

test("the default is written into the fold state the painter reads, and persisted", () => {
  const { stored, run, state } = load();
  run("defaultFixedCollapse()");
  assert.deepEqual(JSON.parse(stored["wm.collapsedFixed"]), ["agents"]);
  // The painter's own read of the state sees the card closed, and a second boot has nothing left to change.
  assert.equal(state.collapsedFixed.has("agents"), true);
  assert.equal(run("defaultFixedCollapse()"), false);
});

test("a stored collapse still applies - the default never reopens a folded card", () => {
  const { state, run } = load({ collapsed: ["agents", "newagent"] });
  run("defaultFixedCollapse()");
  assert.equal(state.collapsedFixed.has("agents"), true);
  assert.equal(state.collapsedFixed.has("newagent"), true);
});

test("an explicit expand survives a reload, and a second head click collapses it again", () => {
  // The reader clicks the minimized head: it opens, and the choice is written beside the fold.
  const first = load();
  first.run("defaultFixedCollapse()");
  first.run("toggleFixed('agents')");
  assert.equal(first.state.collapsedFixed.has("agents"), false);
  assert.deepEqual([...first.state.fixedChosen], ["agents"]);
  assert.deepEqual(JSON.parse(first.stored["wm.collapsedFixed"]), []);
  assert.deepEqual(JSON.parse(first.stored["wm.fixedChosen"]), ["agents"]);

  // A reload reads those two stores: the chosen expand is not overridden by the default.
  const again = load({
    collapsed: JSON.parse(first.stored["wm.collapsedFixed"]),
    chosen: JSON.parse(first.stored["wm.fixedChosen"]),
  });
  again.run("defaultFixedCollapse()");
  assert.equal(again.state.collapsedFixed.has("agents"), false);
  assert.equal(again.run("fixedCardStartsCollapsed('agents', state.collapsedFixed, state.fixedChosen)"), false);

  // The next click on the head folds it again, and that too survives a reload.
  again.run("toggleFixed('agents')");
  assert.equal(again.state.collapsedFixed.has("agents"), true);
  const third = load({
    collapsed: JSON.parse(again.stored["wm.collapsedFixed"]),
    chosen: JSON.parse(again.stored["wm.fixedChosen"]),
  });
  third.run("defaultFixedCollapse()");
  assert.equal(third.state.collapsedFixed.has("agents"), true);
});

test("only the card's own head writes the choice, and the shipped markup paints #agents folded", () => {
  // `state.fixedChosen.add` is the writer; if a global gesture gained one, Expand all would become a persisted
  // reader choice and a later hard refresh would open the card the reader never folded.
  const writers = source.match(/state\.fixedChosen\.add\(/g) || [];
  assert.equal(writers.length, 1, "exactly one writer: toggleFixed");
  assert.match(toggleSource, /state\.fixedChosen\.add\(name\)/);

  const agents = html.indexOf('<section class="project fixed-collapsed" id="agents">');
  const newagent = html.indexOf('id="newagent"');
  assert.ok(agents > 0, "#agents ships with the fixed-collapsed class");
  assert.ok(newagent > 0 && !/class="project fixed-collapsed" id="newagent"/.test(html), "#newagent keeps its shipped open default");
  assert.match(html, /data-toggle-fixed="agents" title="expand this card"/);
});

// Row 828: the Unattached agents card reopened on a hard reload (and on a panel restart, which reloads the page).
// The cause was the global Expand all: it emptied `wm.collapsedFixed` for the two fixed cards, but a chosen open
// written by an earlier click on the card's head survived, and the load pass honours a choice - so that one card came
// back open on every reload while the rest of the board returned to its folds. The gesture now forgets the choice.
test("the global Expand all forgets a chosen open, so the next load takes the shipped default", () => {
  // 1. The reader clicked the card's head open once: the choice is stored beside the fold.
  const first = load();
  first.run("defaultFixedCollapse()");
  first.run("toggleFixed('agents')");
  assert.deepEqual(JSON.parse(first.stored["wm.fixedChosen"]), ["agents"]);

  // 2. A later Expand all empties the fold store for the fixed cards and then forgets the choice, exactly as
  //    setEverythingOpen does (the slice of it below is asserted to carry the call).
  const gesture = load({
    collapsed: JSON.parse(first.stored["wm.collapsedFixed"]),
    chosen: JSON.parse(first.stored["wm.fixedChosen"]),
  });
  gesture.run("defaultFixedCollapse()");
  gesture.run("for (const id of FIXED_CARDS) state.collapsedFixed.delete(id)");
  gesture.run("saveCollapsedFixed()");
  assert.equal(gesture.run("forgetFixedChosen()"), true);
  assert.deepEqual(JSON.parse(gesture.stored["wm.collapsedFixed"] || "[]"), []);
  assert.deepEqual(JSON.parse(gesture.stored["wm.fixedChosen"] || "[]"), []);

  // 3. The next load - a hard reload, or the reload a restarted panel makes - is the shipped default again.
  const again = load({
    collapsed: JSON.parse(gesture.stored["wm.collapsedFixed"] || "[]"),
    chosen: JSON.parse(gesture.stored["wm.fixedChosen"] || "[]"),
  });
  again.run("defaultFixedCollapse()");
  assert.equal(again.state.collapsedFixed.has("agents"), true, "#agents is minimized again");
  assert.equal(again.run("fixedCardStartsCollapsed('agents', state.collapsedFixed, state.fixedChosen)"), true);

  // The two fixed cards are the whole of the gesture's write: a project's fold is untouched by this pass.
  assert.equal(gesture.run("forgetFixedChosen()"), false, "nothing left to forget");
  assert.equal(gesture.stored["wm.fixedChosen"] === undefined || gesture.stored["wm.fixedChosen"] === "[]", true);
});

test("setEverythingOpen calls the pass that forgets the fixed cards' choice", () => {
  assert.match(everythingSource, /forgetFixedChosen\(\)/, "Expand all / Collapse all both forget the choice");
  // One call covers both directions: it sits after the if/else that writes the two fixed cards' fold.
  const call = everythingSource.indexOf("forgetFixedChosen()");
  assert.ok(call > everythingSource.indexOf("state.collapsedFixed.delete(id)"), "after the expand branch");
  assert.ok(call > everythingSource.indexOf("state.collapsedFixed.add(id)"), "after the collapse branch");
});

// The second trigger is the agent link (row 828): the reader folded the card, then followed one link into it, and
// that visit's open outvoted the fold on every reload after it. A visit forgets the card's own marker, so the fold
// (or the shipped default) is what the next load takes.
test("the agent link opens the card for the visit and forgets that card's choice", () => {
  const { state, stored, run } = load({ collapsed: ["agents"], chosen: ["agents"] });
  run("revealCard('agents')");
  assert.equal(state.collapsedFixed.has("agents"), false, "the visit opened it");
  assert.deepEqual([...state.fixedChosen], [], "and left no chosen open behind");
  assert.deepEqual(JSON.parse(stored["wm.fixedChosen"]), []);

  // A reload now takes the shipped default, not the older choice.
  const again = load({
    collapsed: JSON.parse(stored["wm.collapsedFixed"] || "[]"),
    chosen: JSON.parse(stored["wm.fixedChosen"] || "[]"),
  });
  again.run("defaultFixedCollapse()");
  assert.equal(again.state.collapsedFixed.has("agents"), true);

  // The card is the only one touched: the other fixed card's record is left alone.
  const other = load({ collapsed: ["agents", "newagent"], chosen: ["newagent"] });
  other.run("revealCard('agents')");
  assert.deepEqual([...other.state.fixedChosen], ["newagent"]);

  // The wiring: the call sits after the fold write, so a link cannot forget the marker and then have the old fold
  // re-saved over it.
  assert.ok(revealSource.indexOf("forgetFixedChosen(id)") > revealSource.indexOf("saveCollapsedFixed()"));
});

test("forgetFixedChosen takes one card or the whole pair", () => {
  const one = load({ chosen: ["agents", "newagent"] });
  assert.equal(one.run("forgetFixedChosen('agents')"), true);
  assert.deepEqual([...one.state.fixedChosen], ["newagent"]);

  const both = load({ chosen: ["agents", "newagent"] });
  assert.equal(both.run("forgetFixedChosen()"), true);
  assert.deepEqual([...both.state.fixedChosen], []);

  const none = load({ chosen: [] });
  assert.equal(none.run("forgetFixedChosen()"), false);
  assert.equal(none.stored["wm.fixedChosen"] === undefined || none.stored["wm.fixedChosen"] === "[]", true, "nothing written when nothing was recorded");
});
