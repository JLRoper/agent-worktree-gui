// The Unattached agents card starts MINIMIZED (row 416), and only the reader's own click on its head opens it
// (row 993).
//
// The two fixed cards keep their fold in `wm.collapsedFixed`, and that store only ever records COLLAPSED ids. An
// absent "agents" entry therefore used to mean EXPANDED, so a hard refresh opened the unattached panel for every
// reader who had never folded it - the reader's complaint. The default now comes from the page's own state: an
// untouched card takes FIXED_DEFAULT_COLLAPSED ("agents"), a card the reader has folded or unfolded keeps their
// choice in `wm.fixedChosen` (written on a click of that card's head only), and a stored collapse is honored.
//
// Row 993 narrows that for the agents card alone: its open is a VISIT, never a remembered choice. A click on its
// head opens it for the session, no store records an open, and the next load is folded whatever the stores say. A
// link that would have opened it (revealCard) points at the folded card instead.
//
// These tests drive the shipped code: the region around the default and its store is sliced out of public/app.js,
// and `toggleFixed` and `revealCard` with it. Six facts:
//
//   1. an untouched store starts #agents collapsed and #newagent open;
//   2. the default is written into the fold state the painter reads, and persisted;
//   3. a stored collapse still applies - the default never reopens a folded card;
//   4. a stored CHOSEN OPEN never opens #agents either, and the stale marker is dropped at boot (row 993);
//   5. a head click opens it for the visit, records no chosen open, and the reload comes back folded (row 993);
//   6. only the card's own head writes the choice, the global gesture re-folds the agents card, and the shipped
//      markup paints #agents folded before any script runs.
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
  const saves = { fixed: 0, chosen: 0 };
  const pointed = [];
  const state = {
    collapsedFixed: new Set(JSON.parse(stored["wm.collapsedFixed"] || "[]")),
    fixedChosen: new Set(JSON.parse(stored["wm.fixedChosen"] || "[]")),
  };
  const context = vm.createContext({
    state,
    localStorage,
    FIXED_CARDS,
    pointed,
    // The real writers from app.js, kept in step with the state the region reads.
    saveCollapsedFixed: () => {
      saves.fixed += 1;
      localStorage.setItem("wm.collapsedFixed", JSON.stringify([...state.collapsedFixed]));
    },
    saveFixedChosen: () => {
      saves.chosen += 1;
      localStorage.setItem("wm.fixedChosen", JSON.stringify([...state.fixedChosen]));
    },
    scheduleCollapseCascade: () => null,
    applyFixedCollapse: () => {},
    // The one page path a reveal takes for a click-only card: it points at the card and opens nothing (row 993).
    pointAtCard: (id) => pointed.push(id),
  });
  vm.runInContext(region, context);
  vm.runInContext(toggleSource, context);
  vm.runInContext(revealSource, context);
  const run = (code) => vm.runInContext(code, context);
  return { state, stored, saves, pointed, run, html };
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

// Row 993: a chosen open written by an older build is not a reason to open the card. The boot drops the marker
// rather than leaving a decision alive that nothing honours.
test("a stored chosen open never starts #agents open, and boot drops the stale marker", () => {
  const { state, stored, run } = load({ chosen: ["agents"] });
  assert.equal(run("fixedCardStartsCollapsed('agents', state.collapsedFixed, state.fixedChosen)"), true);
  assert.equal(run("defaultFixedCollapse()"), true);
  assert.equal(state.collapsedFixed.has("agents"), true, "a fresh load is folded");
  assert.deepEqual([...state.fixedChosen], [], "the chosen open is forgotten");
  assert.deepEqual(JSON.parse(stored["wm.fixedChosen"]), []);
  assert.deepEqual(JSON.parse(stored["wm.collapsedFixed"]), ["agents"]);

  // The New agent card keeps its own remembered choice: only the click-only card is stripped.
  const other = load({ chosen: ["newagent"] });
  other.run("defaultFixedCollapse()");
  assert.equal(other.run("fixedCardStartsCollapsed('newagent', state.collapsedFixed, state.fixedChosen)"), false);
  assert.deepEqual([...other.state.fixedChosen], ["newagent"]);
});

// Row 993: the click opens the card for this visit. It is not a fold decision the next load inherits.
test("a head click opens it for the visit, records no chosen open, and the reload is folded", () => {
  const first = load();
  first.run("defaultFixedCollapse()");
  first.run("toggleFixed('agents')");
  assert.equal(first.state.collapsedFixed.has("agents"), false, "the click opened it");
  assert.deepEqual([...first.state.fixedChosen], [], "and recorded no chosen open");
  assert.deepEqual(JSON.parse(first.stored["wm.collapsedFixed"]), [], "the painter's fold store says open");
  assert.deepEqual(JSON.parse(first.stored["wm.fixedChosen"]), []);

  // A reload reads those two stores: the default pass folds the card again, whatever the visit did.
  const again = load({
    collapsed: JSON.parse(first.stored["wm.collapsedFixed"]),
    chosen: JSON.parse(first.stored["wm.fixedChosen"]),
  });
  again.run("defaultFixedCollapse()");
  assert.equal(again.state.collapsedFixed.has("agents"), true, "a fresh load starts folded");
  assert.equal(again.run("fixedCardStartsCollapsed('agents', state.collapsedFixed, state.fixedChosen)"), true);

  // A click on the folded card opens it again for the session: still no chosen marker.
  again.run("toggleFixed('agents')");
  assert.equal(again.state.collapsedFixed.has("agents"), false, "the next click opens it for this visit");
  assert.deepEqual([...again.state.fixedChosen], []);
  // ...and the click after that folds it, with nothing recorded either way.
  again.run("toggleFixed('agents')");
  assert.equal(again.state.collapsedFixed.has("agents"), true);
  assert.deepEqual([...again.state.fixedChosen], []);

  // The New agent card's head click IS a remembered choice, exactly as before.
  const newest = load();
  newest.run("toggleFixed('newagent')");
  assert.equal(newest.state.collapsedFixed.has("newagent"), true);
  assert.deepEqual([...newest.state.fixedChosen], ["newagent"]);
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
// back open on every reload while the rest of the board returned to its folds. The gesture now forgets the choice,
// and row 993 keeps this one card folded through the gesture itself.
test("the global Expand all leaves the agents card folded, and the next load takes the shipped default", () => {
  // 1. The reader clicked the card's head open once. The visit is not stored as a chosen open any more.
  const first = load();
  first.run("defaultFixedCollapse()");
  first.run("toggleFixed('agents')");
  assert.deepEqual([...first.state.fixedChosen], [], "the click-only card stores no open");

  // 2. Expand all runs the shipped branch: every fixed card but the click-only one is unfolded (this card's fold is
  //    left as the reader left it), and the folded card is pointed at. The test drives the statement the source
  //    carries.
  const gesture = load({
    collapsed: JSON.parse(first.stored["wm.collapsedFixed"] || "[]"),
    chosen: JSON.parse(first.stored["wm.fixedChosen"] || "[]"),
  });
  gesture.run("defaultFixedCollapse()");
  gesture.run("for (const id of FIXED_CARDS) if (!fixedOpensOnlyByClick(id)) state.collapsedFixed.delete(id)");
  gesture.run("saveCollapsedFixed()");
  assert.equal(gesture.run("forgetFixedChosen()"), false, "nothing left to forget");
  assert.deepEqual(JSON.parse(gesture.stored["wm.collapsedFixed"]), ["agents"], "only the click-only card stays shut");
  assert.deepEqual([...gesture.state.collapsedFixed], ["agents"]);

  // 3. The next load - a hard reload, or the reload a restarted panel makes - is the shipped default again.
  const again = load({
    collapsed: JSON.parse(gesture.stored["wm.collapsedFixed"] || "[]"),
    chosen: JSON.parse(gesture.stored["wm.fixedChosen"] || "[]"),
  });
  again.run("defaultFixedCollapse()");
  assert.equal(again.state.collapsedFixed.has("agents"), true, "#agents is minimized again");
  assert.equal(again.run("fixedCardStartsCollapsed('agents', state.collapsedFixed, state.fixedChosen)"), true);
});

test("setEverythingOpen leaves the click-only card's fold alone and points at it when folded", () => {
  // The expand branch skips the click-only card, so a folded card stays folded and a hand-opened one is not snapped
  // shut by a gesture whose job is to open.
  assert.match(everythingSource, /for \(const id of FIXED_CARDS\) if \(!fixedOpensOnlyByClick\(id\)\) state\.collapsedFixed\.delete\(id\)/, "the gesture never unfolds it");
  assert.doesNotMatch(everythingSource, /for \(const id of FIXED_CLICK_ONLY\) state\.collapsedFixed\.add\(id\)/, "and never folds it either");
  // The point comes AFTER applyFixedCollapse and the list's rebuild, so the flash lands on the card the reader sees,
  // only on the expanding direction, and only while the card is folded.
  const point = everythingSource.indexOf("if (open) for (const id of FIXED_CLICK_ONLY) if (state.collapsedFixed.has(id)) pointAtCard(id)");
  assert.ok(point > everythingSource.indexOf("for (const id of FIXED_CARDS) applyFixedCollapse(id)"), "after the paint");
  assert.ok(point > everythingSource.indexOf("renderJobs()"), "after the list is rebuilt");
  // One call covers both directions: it sits after the if/else that writes the two fixed cards' fold.
  const call = everythingSource.indexOf("forgetFixedChosen()");
  assert.ok(call > everythingSource.indexOf("state.collapsedFixed.delete(id)"), "after the expand branch");
  assert.ok(call > everythingSource.indexOf("state.collapsedFixed.add(id)"), "after the collapse branch");
});

// Row 993: the second trigger is the agent link. It used to open the card for the visit (row 828's fix kept that
// visit out of the stores). Now a link opens nothing at all: the card stays folded, is pointed at, and is flashed.
test("the agent link points at the folded card and opens nothing", () => {
  const { state, stored, saves, pointed, run } = load({ collapsed: ["agents"], chosen: ["agents"] });
  run("revealCard('agents')");
  assert.equal(state.collapsedFixed.has("agents"), true, "the card stays folded");
  assert.deepEqual(pointed, ["agents"], "the link pointed at it");
  assert.deepEqual([...state.fixedChosen], ["agents"], "and wrote nothing about it");
  assert.equal(stored["wm.fixedChosen"], '["agents"]', "the store is untouched by a reveal");
  assert.equal(saves.fixed, 0, "a reveal writes no fold");
  assert.equal(saves.chosen, 0, "a reveal writes no choice");

  // A reload is folded, whatever the link did.
  const again = load({
    collapsed: JSON.parse(stored["wm.collapsedFixed"] || "[]"),
    chosen: JSON.parse(stored["wm.fixedChosen"] || "[]"),
  });
  again.run("defaultFixedCollapse()");
  assert.equal(again.state.collapsedFixed.has("agents"), true);

  // The New agent card is not click-only: aiming it still unfolds it.
  const newest = load({ collapsed: ["newagent"] });
  newest.run("revealCard('newagent')");
  assert.equal(newest.state.collapsedFixed.has("newagent"), false, "the spawn card still opens");
  assert.deepEqual(newest.pointed, [], "and is not pointed at");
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
