// THE PANE'S HALF OF THE LIST'S ORDER (the reader's ask): entry sorts, the paint replays, a move switches the view.
//
// The pure rules live in public/core/initiative-sort.js and are pinned by test/initiative-sort.test.js. This file runs
// the code the PANE runs, cut from public/assistant.js and given stub module state, because the two facts that matter
// most are facts about when the pane calls the module, not about the module:
//
//   1. `initEnter` runs once per entry and `initOrdered` runs on every paint. A paint after a card's stamp moved must
//      replay the held sequence - that is "a task state change never reorders the list" as the pane enforces it.
//   2. A CTRL MOVE SWITCHES THE VIEW TO POSITIONAL. The settings write goes first, the reorder second, and the note
//      says the switch, because a positional edit made in the recency view is undone by the next entry sort.
//   3. THE HEADER SWITCH says which order is in force: two buttons, the mode's own one pressed, both carrying the
//      sentence that explains it.
//   4. THE PANE ACTUALLY USES THEM: the paint composes `activeShown` through `initOrdered`, and the paint consumes
//      `initEntryPending` before it composes - the two source-level facts a rewrite could drop while every function
//      above still passed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sliceBetween } from "../tools/panel-testkit.mjs";

await import("../public/core/initiative-sort.js");
await import("../public/core/initiative-pages.js");
const sort = globalThis.wtInitiativeSort;
const pages = globalThis.wtInitiativePages;

const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const card = (id, at, order = null, extra = {}) => ({ id, title: id.toUpperCase(), lastChangedAt: at, order, ...extra });

// THE TWO EVENTS THE PAINT USES, cut together with their module state supplied by the harness. The `let`s are
// declared HERE rather than in the slice so the functions read and write the same closure the pane's own state is.
const orderSrc = sliceBetween(assistant, "function initEnter()", "\n  // THE READ IS THE ONE AUTHOR", "public/assistant.js");
function orderHarness(mode = "recency") {
  const pane = new Function(
    "wtInitiativeSort",
    `
    let initDoc = null;
    let initHeldOrder = [];
    let initEntryPending = true;
    let initOrderMode = ${JSON.stringify(mode)};
    ${orderSrc}
    return {
      setDoc: (d) => { initDoc = d; },
      enter: () => initEnter(),
      ordered: (rows) => initOrdered(rows),
      pending: () => initEntryPending,
      mode: () => initOrderMode,
    };
  `,
  )(sort);
  return pane;
}

const ids = (list) => list.map((i) => i.id);

test("a paint replays the entry order; only a re-entry sorts again", () => {
  const pane = orderHarness();
  const list = [card("a", "2026-12-01T10:00:00.000Z"), card("b", "2026-12-02T10:00:00.000Z"), card("c", "2026-12-03T10:00:00.000Z")];
  pane.setDoc({ initiatives: list });
  assert.equal(pane.pending(), true, "the first paint with a document is an entry");
  pane.enter();
  assert.equal(pane.pending(), false);
  assert.deepEqual(ids(pane.ordered(list)), ["c", "b", "a"], "newest change first on entry");
  // The store answers a poll with a record whose stamp moved. The paint replays the held sequence: nothing moves.
  const polled = [card("a", "2026-12-01T10:00:00.000Z"), card("b", "2026-12-04T10:00:00.000Z"), card("c", "2026-12-03T10:00:00.000Z")];
  pane.setDoc({ initiatives: polled });
  assert.deepEqual(ids(pane.ordered(polled)), ["c", "b", "a"], "a change on screen never re-sorts the list");
  // A re-entry sorts from the store again.
  pane.enter();
  assert.deepEqual(ids(pane.ordered(polled)), ["b", "c", "a"]);
});

test("the position mode draws the store's order, pins first", () => {
  const pane = orderHarness("position");
  const list = [
    card("a", "2026-12-01T10:00:00.000Z", 1),
    card("b", "2026-12-02T10:00:00.000Z", 2, { pinned: true, pinOrder: 1 }),
    card("c", "2026-12-03T10:00:00.000Z", 3),
  ];
  pane.setDoc({ initiatives: list });
  pane.enter();
  assert.deepEqual(ids(pane.ordered(list)), ["b", "a", "c"], "the stored order, with the pin lifted");
});

// THE ARROWS' PINNED ANSWER, cut from the file that draws them.
const arrowSrc = sliceBetween(assistant, "function initArrowHint(", "async function initReorder(", "public/assistant.js");
const { initArrowHint, initArrowPlan } = new Function(`${arrowSrc}; return { initArrowHint, initArrowPlan };`)();

test("a pinned card has no move: both gestures answer with the pin's sentence", () => {
  for (const up of [true, false]) {
    const plan = initArrowPlan({ up, ctrl: true, position: 1, total: 5, pinned: true });
    assert.equal(plan.to, null, "no target");
    assert.match(plan.why, /pinned/, "the sentence names the pin");
    assert.match(plan.why, /never reorders/);
  }
  // The unpinned card keeps row 887's two gestures.
  assert.equal(initArrowPlan({ up: true, ctrl: true, position: 3, total: 5 }).to, 1);
  assert.equal(initArrowPlan({ up: false, ctrl: false, position: 3, total: 5 }).to, 4);
});

// THE CTRL MOVE'S TWO WRITES, with the pane's module state supplied by the harness.
const reorderSrc = sliceBetween(assistant, "async function initReorder(", "\n  // PIN OR UNPIN, one press, one write", "public/assistant.js");
function reorderHarness({ mode = "recency", refuseMode = false, changed = true } = {}) {
  const calls = [];
  const notes = [];
  const pane = new Function(
    "deps",
    `
    let initOrderMode = ${JSON.stringify(mode)};
    let initPage = 1;
    let initPageJump = false;
    const initById = (id) => ({ id, title: id.toUpperCase(), pinned: false });
    const initOrderModeSave = async (want) => { deps.calls.push('mode:' + want); if (deps.refuseMode) return false; initOrderMode = want; return true; };
    const initPost = async (route, body) => { deps.calls.push('post:' + route.replace('/api/initiatives/', '') + ':' + JSON.stringify(body)); return deps.answer; };
    const adoptInitiatives = () => {};
    const initShownOf = () => ({ activeShown: deps.shown });
    const setInitNote = (id, text, bad) => { deps.notes.push({ id, text, bad }); };
    const renderAssistantInitiatives = () => {};
    ${reorderSrc}
    return { reorder: initReorder, page: () => initPage };
  `,
  )({
    calls,
    notes,
    refuseMode,
    shown: [1, 2, 3].map((n) => ({ id: `c${n}` })),
    answer: { changed, to: 3, initiatives: [{ id: "c1" }, { id: "c2" }, { id: "c3" }] },
  });
  return { pane, calls, notes };
}

test("a ctrl move in the recency view saves the positional mode first, then the move, and says so", async () => {
  const { pane, calls, notes } = reorderHarness({ mode: "recency" });
  await pane.reorder("c3", 1, true);
  assert.deepEqual(calls.map((c) => c.split(":")[0]), ["mode", "post"], "the settings write goes first");
  assert.equal(calls[0], "mode:position", "the mode switches to positional");
  assert.match(calls[1], /^post:reorder:\{"id":"c3","to":1,"by":"reader"\}$/, "the move is the ctrl move, actor named");
  assert.match(notes[0].text, /by position now/, "the note says the view switched");
});

test("a plain move switches too, and a refused switch makes no move", async () => {
  const plain = reorderHarness({ mode: "recency" });
  await plain.pane.reorder("c2", 2, false);
  assert.equal(plain.calls[0], "mode:position");
  assert.match(plain.calls[1], /^post:reorder:\{"id":"c2","to":2\}$/, "a plain press keeps its body");

  // The mode write is refused: the reorder is not attempted, so a card cannot move in an order the tab is not drawing.
  const refused = reorderHarness({ mode: "recency", refuseMode: true });
  await refused.pane.reorder("c2", 2, false);
  assert.deepEqual(refused.calls, ["mode:position"], "no reorder after a refused switch");

  // Already in the position view: no settings write at all.
  const positional = reorderHarness({ mode: "position" });
  await positional.pane.reorder("c2", 2, false);
  assert.deepEqual(positional.calls.map((c) => c.split(":")[0]), ["post"], "the position view needs no switch");
});

// THE HEADER SWITCH, cut from the paint.
const switchSrc = sliceBetween(assistant, "function initOrderSwitchHtml()", "\n  // SAVING THE MODE", "public/assistant.js");
function switchHtml(mode, doc = {}) {
  return new Function(
    "esc",
    "wtInitiativeSort",
    `
    let initOrderMode = ${JSON.stringify(mode)};
    let initDoc = ${JSON.stringify(doc)};
    ${switchSrc}
    return initOrderSwitchHtml();
  `,
  )(esc, sort);
}

test("the header switch names the mode in force and offers the other one", () => {
  const recency = switchHtml("recency");
  assert.equal((recency.match(/data-init-ordermode="/g) || []).length, 2, "two modes, two buttons");
  assert.match(recency, /data-init-ordermode="recency" aria-pressed="true"/);
  assert.match(recency, /data-init-ordermode="position" aria-pressed="false"/);
  assert.match(recency, /by last change/);
  assert.match(recency, /by position/);
  const position = switchHtml("position");
  assert.match(position, /data-init-ordermode="recency" aria-pressed="false"/);
  assert.match(position, /data-init-ordermode="position" aria-pressed="true"/);
  // The vocabulary is the READ's when it carries one, so the header cannot invent a third mode.
  const custom = switchHtml("recency", { orderMode: { modes: [{ id: "recency", label: "newest" }, { id: "position", label: "as arranged" }] } });
  assert.match(custom, /newest/);
  assert.match(custom, /as arranged/);
  assert.equal((custom.match(/data-init-ordermode="/g) || []).length, 2);
});

test("the paint composes through the held order, and only an entry consumes the flag", () => {
  // The two lines that make the rules above the pane's behaviour and not just the module's: the composition the paint
  // uses, and the entry flag consumed BEFORE it composes.
  assert.match(assistant, /const activeShown = initOrdered\(list\.filter\(tagMatch\)\.filter\(findMatch\)\);/, "the paint composes the filtered list through the held order");
  const paint = sliceBetween(assistant, "function renderAssistantInitiatives(", "\n  // A worktree LINK:", "public/assistant.js");
  const adopts = paint.indexOf("initOrderAdopt(initDoc);");
  const enters = paint.indexOf("if (initEntryPending) initEnter();");
  const composes = paint.indexOf("initShownOf();");
  assert.ok(adopts > 0 && enters > adopts && composes > enters, "adopt the mode, enter if pending, then compose");
  // And the entry points: a tab switch, a refresh and the return to the active list.
  assert.match(assistant, /if \(next\.assistant === "initiatives" && state\.assistantView\.assistant !== "initiatives"\) initEntryPending = true;/);
  assert.match(assistant, /initEntryPending = true;\r?\n\s*void loadInitiatives\(\{ force: true \}\);/);
  assert.match(assistant, /if \(wasArchived && initView === "active"\) initEntryPending = true;/);
  // The pager still counts the narrowed list, so a filtered set pages its own result.
  const shown = paint.indexOf("const pageItems = wtInitiativePages.pageSlice(shown, initPage);");
  assert.ok(shown > composes, "the pager slices the composed list");
  assert.equal(pages.PAGE_SIZE, 10);
});
