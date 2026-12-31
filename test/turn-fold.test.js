// The transcript's fold book, and the gesture the pager now makes with it.
//
// Paging used to move the window and nothing else: going up and back down left every turn on the way exactly as it
// was, so a reader who walked a thirty-turn thread with the arrows still had a page of open transcripts at the end.
// This file proves the rule that replaced it, and the one place the rule is written:
//
//   1. a turn has two copies under two keys, and the pinned copy is folded until the reader opens it — even when the
//      turn it was cloned from is the newest one and therefore open;
//   2. a page holds the newest five turns, and the offset counts BACK from there (seven turns -> two pages, "3–7"
//      then "1–2"), with a remembered offset clamped to the pages that still exist;
//   3. paging past a page folds every turn on it, and coming back down folds the page that was only passed through:
//      the arrows end a thread with every turn closed;
//   4. the pinned copy is never folded by that gesture — it sits above the page on EVERY page, so it is not "the page
//      I left" — and the reader's own click still closes it;
//   5. `reveal` unfolds and pages in one turn: the assistant's "open this turn" and the panel's three jump
//      paths all mean that, and none of them may leave the pager on a page the turn is not on;
//   6. Collapse all / Expand all and the Ctrl+[ turns tier move both copies, because that gesture asks for every turn;
//   7. the newest turn opens only when the reader's own send started it, and every turn the panel woke (a watchdog, a
//      wake, a spawn, a message, a row refresh, a held reply, a clarify, a permission re-ask) arrives folded with its
//      peek and opens on his click - asked of public/core/turn-origin.js by name, not decided again here;
//   8. nothing outside public/core/turn-fold.js writes the two books, every file that draws the card goes through it,
//      the module is loaded before app.js, and the page arithmetic is not spelled a second time in app.js. The
//      third book (`turnCompact`, which marked a closed turn as a frozen snippet) is gone with the block it drew:
//      a closed turn is the peek, so there is no second closed form to mark.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { sliceBetween, sliceRegion } from "../tools/panel-testkit.mjs";

await import("../public/core/turn-origin.js");
await import("../public/core/turn-fold.js");
const fold = globalThis.wtTurnFold;

// The turn pager's two arrow presses are public/board/click-router.js's since step 2.1, which the page loads
// immediately before app.js; the slices below still read app.js for everything else.
const app = [readFileSync(new URL("../public/board/click-router.js", import.meta.url), "utf8"), readFileSync(new URL("../public/app.js", import.meta.url), "utf8")].join("\n");
// The Ctrl+[ turns tier is sliced out of app.js below, so the two sources it reads are read here too, line endings
// normalised the way the slice markers expect.
const appSource = app.replaceAll("\r\n", "\n");
const turnsSource = readFileSync(new URL("../public/turns.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const foldSource = readFileSync(new URL("../public/core/turn-fold.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
// The card itself moved out of app.js with step 7 of docs/reports/module-map-2026-11-07.html: renderJobs,
// conversationHtml and turnBlock live in public/render-jobs.js now, and they are card renderers too.
// The card and the body are two scripts since the render-jobs.js cut; each is named in the list below.
const body = readFileSync(new URL("../public/board/stream-body.js", import.meta.url), "utf8");
const card = readFileSync(new URL("../public/board/conversation.js", import.meta.url), "utf8");
const parent = readFileSync(new URL("../public/render-jobs.js", import.meta.url), "utf8");
const jobs = [body, card, parent].join("\n");
const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

// A page-shaped state: exactly the two books the module owns, plus the set the card reads beside them.
function page(turns = [], { pinned = [], page: at = 0 } = {}) {
  const state = { turnOpen: new Map(), turnPage: new Map(), pinnedTurns: new Set(pinned) };
  if (at) state.turnPage.set("t", at);
  return { state, turns };
}

// Seven settled turns, oldest first: the smallest thread that has two pages, so paging has somewhere to go.
const turns = Array.from({ length: 7 }, (_, i) => ({ id: `turn-${i + 1}` }));
const idsOf = (state) => [...state.turnOpen].map(([k, v]) => `${k}:${v ? "open" : "closed"}`).sort();

// ---- 1. two copies, one identity ------------------------------------------------------------------------------
test("a turn's two copies have two keys, and the pinned one is folded until the reader opens it", () => {
  assert.equal(fold.key("t1"), "t1", "the turn in its page is keyed by its id");
  assert.equal(fold.key("t1", fold.PIN), "pin:t1", "the pinned copy is the same id behind the pin marker");
  assert.equal(fold.idOf("pin:t1"), "t1", "a pin key names the turn it was cloned from — that is how a prune finds it");
  assert.equal(fold.idOf("pin:t1"), fold.idOf("t1"), "both copies agree on the turn");
  assert.equal(fold.isPinCopy("pin:t1"), true);
  assert.equal(fold.isPinCopy("t1"), false);

  const { state } = page(turns);
  assert.equal(fold.isOpen(state, turns[6], turns[6].id), true, "with nothing written, a card opens on its newest turn");
  assert.equal(fold.isOpen(state, turns[0], turns[6].id), false, "and lists every older one as a line");
  assert.equal(fold.isOpen(state, turns[6], turns[6].id, fold.PIN), false, "the pinned copy of the newest starts folded");
  assert.equal(fold.isOpen(state, turns[0], turns[6].id, fold.PIN), false, "and so does every other pin");

  // The reader's click is the only thing that opens a pin, and it opens THAT copy alone.
  assert.equal(fold.toggle(state, turns[6], turns[6].id, fold.PIN), true, "a click opens the pinned copy");
  assert.equal(fold.isOpen(state, turns[6], turns[6].id, fold.PIN), true);
  assert.equal(fold.isOpen(state, turns[6], turns[6].id), true, "the copy in the page is still the newest and still open");
  assert.deepEqual(idsOf(state), ["pin:turn-7:open"]);

  // …and the copy in the page can be closed under the pin without closing it.
  fold.toggle(state, turns[6], turns[6].id);
  assert.deepEqual(idsOf(state), ["pin:turn-7:open", "turn-7:closed"], "one click closes one copy");
});

test("a turn has one closed form, so there is no freeze mark to write", () => {
  const { state } = page(turns);
  // The closed turn used to have a second form (a compact block) behind a `turnCompact` book. It is gone: the book,
  // its two writers and the block they fed left together, and a module that can no longer mark a turn as frozen is
  // what keeps a second shape from growing back.
  assert.equal(fold.freeze, undefined, "no freeze writer");
  assert.equal(fold.unfreeze, undefined, "and no un-freeze writer");
  assert.equal(state.turnCompact, undefined, "the page has no third book");
  assert.equal(fold.toggle(state, turns[0], turns[6].id), true, "a click opens a closed turn, and that is all it does");
  assert.equal(fold.toggle(state, turns[0], turns[6].id), false, "a second click closes it");
  assert.deepEqual(idsOf(state), ["turn-1:closed"], "one entry per turn, and no other state to carry");
});

// ---- 2. the arithmetic ----------------------------------------------------------------------------------------
test("a page is the newest five turns, and the offset counts back from there", () => {
  assert.equal(fold.PER_PAGE, 5, "the card's own number, and the only place it is written");
  assert.equal(fold.pages(0), 1, "a card is never zero pages wide");
  assert.equal(fold.pages(1), 1);
  assert.equal(fold.pages(5), 1);
  assert.equal(fold.pages(6), 2);
  assert.equal(fold.pages(7), 2, "seven turns is two pages");

  assert.deepEqual(fold.range(7, 0), { offset: 0, pages: 2, start: 2, end: 7 }, "page one is turns 3–7: \"3–7 / 7\"");
  assert.deepEqual(fold.range(7, 1), { offset: 1, pages: 2, start: 0, end: 2 }, "page two is turns 1–2: \"1–2 / 7\"");
  assert.deepEqual(fold.range(7, 9), fold.range(7, 1), "an offset past the oldest page is the oldest page");
  assert.deepEqual(fold.range(7, -3), fold.range(7, 0), "and a negative one is the newest");
  assert.deepEqual(fold.range(0, 0), { offset: 0, pages: 1, start: 0, end: 0 }, "an empty thread has an empty page");

  // The remembered offset is clamped to the pages that exist now: the store trims old turns, and a page index from
  // before the trim would show nothing at all.
  const { state } = page(turns, { page: 4 });
  assert.equal(fold.offset(state, "t", 7), 1, "clamped to the oldest page a seven-turn thread has");
  assert.equal(fold.offset(state, "t", 40), 4, "and a longer thread has no reason to clamp it");
});

test("one arrow press names the page it left and the page it lands on", () => {
  const { state } = page(turns);
  const older = fold.stepPage(state, "t", turns.length, "older");
  assert.deepEqual(older, { from: 0, to: 1, left: { offset: 0, pages: 2, start: 2, end: 7 } }, "up lands on turns 1–2");
  assert.equal(state.turnPage.get("t"), 1, "and the card remembers it");

  const newer = fold.stepPage(state, "t", turns.length, "newer");
  assert.deepEqual(newer, { from: 1, to: 0, left: { offset: 1, pages: 2, start: 0, end: 2 } }, "down lands back on turns 3–7");
  assert.equal(state.turnPage.has("t"), false, "the newest page is the absence of a page, not a stored 0");

  assert.equal(fold.stepPage(state, "t", turns.length, "newer"), null, "an arrow at its own end moved nothing");
  assert.equal(fold.stepPage(state, "t", 3, "older"), null, "a thread with one page has nowhere to go");
});

test("pageForIndex is the inverse of the range: the page that SHOWS a turn", () => {
  assert.equal(fold.pageForIndex(7, 6), 0, "the newest turn is on page 0");
  assert.equal(fold.pageForIndex(7, 2), 0, "so is the third turn, because page 0 is turns 3–7: this thread does not divide evenly");
  assert.equal(fold.pageForIndex(7, 1), 1, "the turn before it is on page 1");
  assert.equal(fold.pageForIndex(7, 0), 1, "…and so is the oldest");
  assert.equal(fold.pageForIndex(12, 0), 2, "twelve turns put the oldest on page 2");
  assert.equal(fold.pageForIndex(12, 11), 0);
  assert.equal(fold.pageForIndex(0, 0), 0, "an empty thread answers the only page there is");
  for (const total of [1, 5, 6, 7, 11, 12]) {
    for (let index = 0; index < total; index += 1) {
      const pageAt = fold.pageForIndex(total, index);
      const r = fold.range(total, pageAt);
      assert.ok(index >= r.start && index < r.end, `${total} turns: turn ${index} is inside the page its own offset names`);
    }
  }
});

// ---- 3. the gesture -------------------------------------------------------------------------------------------
test("paging past a page folds every turn on it, and up then down closes the whole thread", () => {
  const { state } = page(turns);
  assert.deepEqual(idsOf(state), [], "nothing written yet: the newest turn is open by default");

  // Up: the page being read (turns 3–7, with turn 7 open) is left, so all five fold.
  const older = fold.stepPage(state, "t", turns.length, "older");
  fold.foldPage(state, turns, older.left.offset);
  assert.deepEqual(
    idsOf(state),
    ["turn-3:closed", "turn-4:closed", "turn-5:closed", "turn-6:closed", "turn-7:closed"],
    "every turn on the page just left is closed, including the one the card opened on",
  );
  assert.equal(fold.isOpen(state, turns[6], turns[6].id), false, "and the newest turn does not re-open itself: the entry says closed");
  assert.equal(fold.isOpen(state, turns[0], turns[6].id), false, "turns 1–2 were folded all along");

  // Down: the page that was only passed through (turns 1–2) folds too.
  const newer = fold.stepPage(state, "t", turns.length, "newer");
  fold.foldPage(state, turns, newer.left.offset);
  assert.equal(
    [...state.turnOpen.values()].every((open) => open === false),
    true,
    "after up and back down there is no open turn left: that is the collapse gesture",
  );
  assert.equal(state.turnOpen.size, 7, "an entry per turn, and no pin entries invented on the way");
});

test("the pinned copy survives the gesture; only the reader's click closes it", () => {
  const { state } = page(turns, { pinned: ["turn-7", "turn-4"] });
  fold.toggle(state, turns[6], turns[6].id, fold.PIN); // the reader opens the pin of turn 7
  fold.toggle(state, turns[3], turns[3].id, fold.PIN); // …and of turn 4

  const older = fold.stepPage(state, "t", turns.length, "older");
  fold.foldPage(state, turns, older.left.offset);
  assert.equal(fold.isOpen(state, turns[6], turns[6].id, fold.PIN), true, "turn 7's pinned copy is still open");
  assert.equal(fold.isOpen(state, turns[3], turns[3].id, fold.PIN), true, "so is turn 4's, though neither is on the page");
  assert.equal(fold.isOpen(state, turns[6], turns[6].id), false, "the copies IN the page folded with it");
  assert.equal(fold.isOpen(state, turns[3], turns[3].id), false);

  const newer = fold.stepPage(state, "t", turns.length, "newer");
  fold.foldPage(state, turns, newer.left.offset);
  assert.equal(fold.isOpen(state, turns[6], turns[6].id, fold.PIN), true, "coming back down did not close them either");

  // The pin is still an accordion with a reader's handle on it.
  fold.toggle(state, turns[6], turns[6].id, fold.PIN);
  assert.equal(fold.isOpen(state, turns[6], turns[6].id, fold.PIN), false, "the reader's click closes it");
});

// ---- 5. reveal ------------------------------------------------------------------------------------------------
test("reveal puts one turn in front of the reader: open, on its own page", () => {
  const { state } = page(turns, { page: 1 }); // the reader has walked back to turns 1–2
  assert.equal(fold.offset(state, "t", 7), 1);

  const shown = fold.reveal(state, "t", turns, "turn-6");
  assert.deepEqual(shown, { found: true, changed: true, page: 0 }, "turn 6 lives on the newest page");
  assert.equal(fold.isOpen(state, turns[5], turns[6].id), true, "it is unfolded");
  assert.equal(fold.offset(state, "t", 7), 0, "and the pager is moved to the page that shows it — the console exists there");

  assert.equal(fold.reveal(state, "t", turns, "turn-6").changed, false, "a second call changed nothing, so no repaint");
  assert.equal(fold.reveal(state, "t", turns, "gone").found, false, "an id the thread no longer has is answered, not guessed");
  assert.equal(fold.reveal(state, "t", turns, "gone").changed, false);
  assert.equal(state.turnPage.has("t"), false, "…and the page it was already on is untouched");

  // A closed turn is revealed as itself: `reveal` writes the fold and nothing else, because there is nothing else.
  fold.setOpen(state, "turn-3", false);
  assert.deepEqual(fold.reveal(state, "t", turns, "turn-3"), { found: true, changed: true, page: 0 }, "turn 3 is on the newest page");
  assert.equal(fold.isOpen(state, turns[2], turns[6].id), true);
});

// ---- 6. every turn, both copies -------------------------------------------------------------------------------
test("Collapse all and the Ctrl+[ turns tier move both copies", () => {
  const { state } = page(turns, { pinned: ["turn-2"] });
  fold.foldAll(state, turns, state.pinnedTurns, true);
  assert.deepEqual(idsOf(state), [...turns.map((t) => `${t.id}:open`), "pin:turn-2:open"].sort(), "expand all opens both");

  fold.foldAll(state, turns, state.pinnedTurns, false);
  assert.deepEqual(idsOf(state), [...turns.map((t) => `${t.id}:closed`), "pin:turn-2:closed"].sort(), "collapse all closes both");

  const nothingPinned = page(turns);
  fold.foldAll(nothingPinned.state, turns, nothingPinned.state.pinnedTurns, false);
  assert.equal(nothingPinned.state.turnOpen.size, 7, "an unstarred turn has no pin entry to invent");
});

test("a cleared job takes its fold entries, and a cleared thread its page", () => {
  const { state } = page(turns, { pinned: ["turn-1"] });
  fold.setOpen(state, "turn-1", true);
  fold.setOpen(state, "turn-1", true, fold.PIN);
  fold.setOpen(state, "turn-2", false);

  const forgotten = fold.prune(state, { turnIds: new Set(["turn-2"]), threads: new Set() });
  assert.equal(forgotten, 2, "the turn and its pinned copy both go — the pin is pruned on the turn it belongs to");
  assert.deepEqual(idsOf(state), ["turn-2:closed"], "the live turn keeps the entry the reader made");
  assert.equal(state.turnPage.has("t"), false, "a thread the board no longer draws keeps no page");

  fold.setOffset(state, "kept", 2);
  fold.prune(state, { turnIds: new Set(["turn-2"]), threads: new Set(["kept"]) });
  assert.equal(state.turnPage.get("kept"), 2, "a live thread's page is untouched");
});

// ---- 7. a turn the panel woke stays folded -------------------------------------------------------------------
// The default used to be "the newest turn is open", whoever woke it: a watchdog or a wake landing a turn took the
// card and pushed the reader's own request up the page. The newest turn opens only when the reader's own send
// started it - the turn with no origin, the one that draws no source chip - and every woke turn arrives folded with
// its one-line peek, until he clicks it.
const fresh = () => ({ turnOpen: new Map(), turnPage: new Map(), pinnedTurns: new Set() });
const woke = (id, kind, extra = {}) => ({ id, origin: { kind, ...extra } });

test("the newest turn opens only when the reader's own send started it", () => {
  // Every automated writer records a kind, and every one of them arrives shut even as the newest turn.
  for (const kind of [
    "watchdog",
    "assistant-wake",
    "assistant-spawn",
    "assistant-message",
    "row-refresh",
    "held-reply",
    "clarify-fresh",
    "clarify-reask",
    "permissions-reask",
  ]) {
    const turn = woke(`t-${kind}`, kind);
    const state = fresh();
    assert.equal(fold.isOpen(state, turn, turn.id), false, `a ${kind} turn lands folded`);
    assert.equal(state.turnOpen.size, 0, "and the default writes no entry: it is a rule, not a book");
    assert.equal(fold.isOpen(state, turn, turn.id, fold.PIN), false, `the pinned copy of a ${kind} turn is folded too`);
  }

  // The reader's own newest turn - no origin, no source chip - is the one a card opens on.
  const mine = { id: "mine" };
  assert.equal(fold.isOpen(fresh(), mine, mine.id), true, "a turn the reader sent opens");
  assert.equal(fold.isOpen(fresh(), mine, "another"), false, "…and an older one is folded as it always was");

  // An explicit entry wins over both halves of the default.
  const state = fresh();
  const wake = woke("wake", "assistant-wake", { reason: "[watch] a run worth reporting" });
  assert.equal(fold.toggle(state, wake, wake.id), true, "a click on the woke turn's head opens it");
  assert.equal(fold.isOpen(state, wake, wake.id), true);
  fold.toggle(state, mine, mine.id);
  assert.equal(fold.isOpen(state, mine, mine.id), false, "a click closes the reader's own newest turn again");

  // The pager's fold is unchanged by any of this: the page just left folds every turn on it, the woke newest
  // turn included (it was folded already, and now it is folded by the gesture).
  const gesture = fresh();
  fold.foldPage(gesture, [mine, wake], 0);
  assert.deepEqual(idsOf(gesture), ["mine:closed", "wake:closed"], "the page's fold writes both turns shut");
});

test("the default asks the ONE origin fact, never a copy of the vocabulary", () => {
  // THE ONE FACT (queue row 1816). This module used to answer the question from public/turns.js `turnSource`'s chip, i.e.
  // from the ABSENCE of a record - which a Continue press, posting with no origin at all, made into a lie. It asks
  // public/core/turn-origin.js by name now, so a press the send path records arrives folded and a reply a door marks
  // `by: "reader"` opens, without this file knowing either word.
  const reply = { id: "reply", origin: { kind: "assistant-reply", by: "reader" } };
  assert.equal(fold.ownTurn(reply), true, "a reply the console's own answer door sent is the reader's hand");
  assert.equal(fold.isOpen(fresh(), reply, reply.id), true, "so it opens as the newest turn");

  for (const kind of ["continue-press", "retry-press", "panel-press"]) {
    const press = { id: kind, origin: { kind, via: "not-running pill" } };
    assert.equal(fold.ownTurn(press), false, `a ${kind} turn is nobody's own hand`);
    assert.equal(fold.isOpen(fresh(), press, press.id), false, `a ${kind} newest turn arrives folded`);
  }

  // A record this page has never seen is a machine start, not the reader's: the fact answers "who wrote it", and an
  // unknown writer does not get the reader's open turn by default.
  assert.equal(fold.ownTurn({ id: "later", origin: { kind: "a-writer-added-later" } }), false);
  assert.equal(fold.ownTurn({ id: "empty", origin: {} }), false, "an empty record is still a record and names nobody");
  assert.equal(fold.ownTurn({ id: "none" }), true, "no record at all is the console's own box, and that is his");

  // Asked BY NAME at call time, so a page whose fact says otherwise is obeyed rather than second-guessed here: this is
  // what keeps a new writer's kind to one edit in turn-origin.js.
  const real = globalThis.wtTurnOrigin;
  globalThis.wtTurnOrigin = { ...real, readerWrote: () => false };
  try {
    assert.equal(fold.ownTurn({ id: "none" }), false, "the fold book asks the page's fact, it does not decide for it");
    assert.equal(fold.isOpen(fresh(), { id: "none" }, "none"), false, "and the newest turn is folded on that answer");
  } finally {
    globalThis.wtTurnOrigin = real;
  }
  assert.equal(fold.ownTurn({ id: "none" }), true, "back to the shipped fact, the reader's own turn is his again");
});

// ---- 7b. the Ctrl+[ turns tier asks the same question -----------------------------------------------------------
// The tier used to answer "the newest turn has no entry, so the card is painting it open", which was the default
// BEFORE the fold book learned about origins: a board whose only body was a card's WOKEN newest turn read as a tier
// still open, so a press wrote a fold over a tier that was already shut and left the card under it drawing the peek.
// The tier is sliced out of public/app.js and driven here beside the fold book it has to agree with, so the two
// answers cannot drift again: a woke newest turn is shut on both surfaces, the reader's own send is open on both.
function tierContext() {
  // The same slices test/tiered-collapse.test.js builds: the fold module, the path helpers, the fixed-card names,
  // the turn order and the fold key, the assistant test, and the region under test - all out of the shipped files.
  const context = vm.createContext({});
  for (const code of [
    foldSource,
    sliceBetween(appSource, "const normPath = (p) =>", "// ---- the collapse cascade"),
    sliceBetween(appSource, "const FIXED_CARDS =", "// Keep the row you clicked"),
    sliceBetween(turnsSource, "const turnOrder = (a, b) =>", "function turnSeqOf("),
    sliceBetween(turnsSource, 'function turnKey(turn, copy = "") {', "function turnIsOpen("),
    sliceBetween(appSource, "function assistantSessionFor(thread, board = state) {", "// ---------------- agents ----------------"),
    sliceRegion(appSource, "collapse one tier", "collapse one tier"),
  ]) {
    vm.runInContext(code, context);
  }
  return context;
}

// One board card, two turns: the older one, and the newest carrying the origin under test. Every other tier is shut,
// so the ONLY open body a press could find is that card's newest turn - the question this case is about.
const tierBoard = (origin) => `
  const state = {
    projects: new Map([["app", { name: "app", path: "/tree-under-test/app" }]]),
    scanRoots: ["/tree-under-test"],
    jobs: new Map([
      ["older", { id: "older", thread: "t-one", turn: 1, startedAt: "2026-01-01T11:00:00Z" }],
      ["newest", { id: "newest", thread: "t-one", turn: 2, startedAt: "2026-01-01T12:00:00Z", origin: ${origin} }],
    ]),
    turnOpen: new Map(), turnPage: new Map(), pinnedTurns: new Set(),
    collapsedJobs: new Set(), expanded: new Set(), expandedProjects: new Set(),
    collapsedRoots: new Set(["/tree-under-test"]), collapsedFixed: new Set(["newagent", "agents"]),
    assistant: null, assistantThread: "assistant-1",
  };
  ({ tier: nextCollapseTier(state), open: wtTurnFold.isOpen(state, state.jobs.get("newest"), "newest") })`;

test("the Ctrl+[ turns tier and the fold book give the same answer for both origins", () => {
  const answer = (origin) => vm.runInContext(tierBoard(origin), tierContext());

  // A turn the panel woke: the card draws it folded, so the tier must read shut and the press moves up to the cards.
  const wokeTurn = answer('{ kind: "assistant-wake", reason: "[watch] a run worth reporting" }');
  assert.equal(wokeTurn.open, false, "the card draws a woke newest turn folded, with its peek");
  assert.equal(wokeTurn.tier, "cards", "so the turns tier is shut, and the press moves up to the cards");
  assert.equal(wokeTurn.tier === "turns", wokeTurn.open, "the tier and the fold answer the same question the same way");

  // The reader's own send - no origin, no source chip - is the one body a card opens on.
  const mine = answer("null");
  assert.equal(mine.open, true, "the reader's own send is the turn the card opens on");
  assert.equal(mine.tier, "turns", "so the turns tier is the one Ctrl+[ folds first");
  assert.equal(mine.tier === "turns", mine.open, "both origins, one answer");

  // The drift this replaces, kept out of the file: the tier asks the fold book, it does not re-derive the default
  // from the absence of an entry.
  assert.doesNotMatch(
    app,
    /state\.turnOpen\.get\(turnKey\(latest\)\) !== false/,
    "the tiers read the fold book through its predicate, not with a second spelling of the default",
  );
  assert.match(app, /wtTurnFold\.isOpen\(state, latest, latest\.id\)/, "…and that predicate is the module's own");
});
// ---- 8. one owner ---------------------------------------------------------------------------------------------
test("the books are written only in the module, and both card renderers go through it", () => {
  // No file outside the module writes `turnOpen` / `turnPage`: every gesture above has an API here.
  // public/render-jobs.js is header only since the cut and declares nothing, so there is nothing there to check.
  for (const [name, src] of [
    ["public/app.js", app],
    ["public/board/conversation.js", card],
    ["public/assistant.js", assistant],
  ]) {
    for (const book of ["turnOpen", "turnPage"]) {
      assert.doesNotMatch(
        src,
        new RegExp(`state\\.${book}\\.(?:set|delete|add|clear)\\(`),
        `${name} writes state.${book} directly — that write belongs in public/core/turn-fold.js`,
      );
    }
    assert.match(src, /wtTurnFold\./, `${name} draws a card, so it must go through the fold module`);
  }

  // The assistant used to read the fold book itself (a second owner, and one that could not page). It no longer reads
  // it at all: its one path into a turn is `reveal`.
  assert.doesNotMatch(assistant, /state\.turn(?:Open|Page)\.(?:get|set|has|delete|add|clear)\(/);
  assert.match(assistant, /wtTurnFold\.reveal\(/, "the queue row's 'open this turn' is the module's reveal");

  // The page arithmetic has one spelling too: the module slices, counts and steps. renderJobs draws the page and
  // moved to public/render-jobs.js with step 7 of the module map; the arrow press stayed in app.js.
  assert.doesNotMatch(app, /TURNS_PER_PAGE/, "the page size is the module's constant, not a second local one");
  assert.doesNotMatch(app, /turnPageOffset/, "the offset is asked for, not recomputed beside the renderer");
  assert.doesNotMatch(jobs, /TURNS_PER_PAGE/, "the page size is the module's constant, not a second local one");
  assert.match(jobs, /wtTurnFold\.range\(/, "the page's slice is the module's range");
  assert.match(app, /wtTurnFold\.stepPage\(/, "an arrow press is the module's step");
  assert.match(app, /wtTurnFold\.foldPage\(/, "and the page it left is folded by the module");

  // The newest-turn default is asked, never re-derived: the card renderers call the wrapper, and the assistant's
  // thread-open reveal is gated on the same predicate the fold book asks. These two are shape-matched on purpose - the
  // driven cases above prove the behaviour, and these keep a second copy from growing into a file that draws cards.
  assert.doesNotMatch(jobs, /wtTurnFold\.isOpen\(/, "a card renderer asks turnIsOpen, not the fold book directly");
  assert.match(assistant, /wtTurnFold\.ownTurn\(latest\)/, "the assistant reveals the newest turn only when it is the reader's");

  // Loaded before app.js, which reads it at render time; assistant.js is the second caller, never a second owner.
  const foldAt = html.indexOf('src="/core/turn-fold.js"');
  const appAt = html.indexOf('src="/app.js"');
  const assistantAt = html.indexOf('src="/assistant.js"');
  assert.ok(foldAt > 0, "the page loads the module");
  assert.ok(foldAt < appAt, "before app.js");
  assert.ok(assistantAt > appAt, "and assistant.js still loads after app.js, where its card renderer lives");
});
