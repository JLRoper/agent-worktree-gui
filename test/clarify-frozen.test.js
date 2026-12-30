// THE OPEN CLARIFY LIST IS FROZEN: the arithmetic, as its own pure module (public/core/clarify-frozen.js).
//
// The popup is drawn from a store that changes under it, and a list that inserted a question, dropped a card or moved
// a row while the reader was reading it moved the row out from under the caret. So while the popup is open its rows
// hold, and the two facts that would have moved them are said where they cannot move anything: a card asked since the
// open is COUNTED ("N new since you opened", and on the header button), and a row whose card settled elsewhere keeps
// its place and wears FROZEN_TAG. This file pins that arithmetic, one claim per test:
//
//   1. A FREEZE HOLDS THE ORDER AND THE MEMBERS, and starts with nothing counted.
//   2. A READ UPDATES FIELDS IN PLACE - same rows, same order, new state and answer.
//   3. A ROW THAT SETTLED ELSEWHERE IS TAGGED, NEVER REMOVED, and keeps its index; the tag survives a later read.
//   4. A ROW THE READ DROPPED STAYS: nothing is ever removed.
//   5. A CARD ASKED SINCE THE OPEN IS COUNTED, NOT INSERTED - once, however many reads carry it.
//   6. A ROW ASKED BEFORE THE OPEN IS RE-BASELINED INTO ITS PLACE (the warm head that was a few seconds stale), and so
//      is every older row Show all asks for; neither is counted as new.
//   7. A QUESTION ASKED AGAIN (the store's own collapse moves the item's seq, its `group` does not) keeps its place.
//   8. THE ROWS THE READER ANSWERED THEMSELVES are named in `except` and are never tagged: the receipt is theirs.
import assert from "node:assert/strict";
import test from "node:test";

await import("../public/core/clarify-history.js");
await import("../public/core/clarify-frozen.js");

const F = globalThis.wtClarifyFrozen;
const TAG = F.FROZEN_TAG;

const T0 = Date.UTC(2026, 11, 30, 5, 0);
const iso = (ms) => new Date(ms).toISOString();

/** One row in the shape `items()` hands the popup: the fields the list draws, and its collapse `group`. */
const row = (n, over = {}) => ({
  seq: n,
  group: `an agent\u0000question ${n}?`,
  key: `clarify:job-${n}:prompt-${n}`,
  requestId: `prompt-${n}`,
  jobId: `job-${n}`,
  thread: `thread-${n}`,
  agent: "an agent",
  tree: "wt-clarify",
  assistantName: "Assistant #3",
  question: `question ${n}?`,
  choices: ["one", "two"],
  state: "open",
  status: "open",
  answer: "",
  askedAt: iso(T0),
  ...over,
});

/** Newest first, the order the popup draws and the freeze is handed. */
const list = (n, over = {}) => Array.from({ length: n }, (_, i) => row(n - i, over));
const seqs = (state) => state.rows.map((r) => Number(r.seq));

// ---- 1. a freeze holds the order and the members --------------------------------------------------------------
test("a freeze holds the rows it was handed, in order, with nothing counted", () => {
  const rows = list(5);
  const state = F.freeze(rows, { openedAt: T0 });

  assert.deepEqual(seqs(state), [5, 4, 3, 2, 1], "the drawn order is the held order");
  assert.equal(state.rows.length, 5, "every row is held");
  assert.equal(F.arrivals(state), 0, "nothing has arrived yet");
  assert.notEqual(state.rows[0], rows[0], "the rows are copied: a store row mutated later cannot move the list");

  // A read that says exactly what is held changes nothing at all.
  const out = F.reconcile(state, list(5));
  assert.equal(out.changed, false, "an unchanged read is not a repaint");
  assert.deepEqual(seqs(out.state), [5, 4, 3, 2, 1], "and it moves nothing");
  assert.equal(F.arrivals(out.state), 0, "no arrival is invented by a read of the same rows");
});

// ---- 2. a read updates fields in place -----------------------------------------------------------------------
test("a read updates a held row in place: same position, same count, new state and answer", () => {
  const state = F.freeze(list(3), { openedAt: T0 });
  const read = list(3);
  read[1] = row(2, { state: "answered", status: "answered", answer: "two", answeredBy: "reader", answeredAt: iso(T0 + 60_000) });

  const out = F.reconcile(state, read);
  assert.deepEqual(seqs(out.state), [3, 2, 1], "the order is the frozen order");
  assert.equal(out.state.rows.length, 3, "nothing was added or dropped");
  assert.equal(out.state.rows[1].state, "answered", "the row's own fields came from the read");
  assert.equal(out.state.rows[1].answer, "two", "including what the answer was");
  assert.equal(out.changed, true, "an answered row is a repaint");
  assert.deepEqual(out.tagged, [2], "and it is named as the row that settled while the list was open");
});

// ---- 3. a row that settled elsewhere is tagged, never removed -------------------------------------------------
test("a row resolved elsewhere keeps its place and is tagged 'answered since you opened'", () => {
  const state = F.freeze(list(4), { openedAt: T0 });
  const read = list(4);
  read[2] = row(2, { state: "closed", status: "closed", closedWhy: "cancelled", closedAt: iso(T0 + 30_000) });

  const out = F.reconcile(state, read);
  assert.deepEqual(seqs(out.state), [4, 3, 2, 1], "a cancelled card does not leave the list");
  assert.equal(out.state.rows[2].sinceOpened, TAG, "it wears the tag instead");
  assert.equal(F.tagOf(out.state.rows[2]), TAG, "which is what the row builder draws");
  assert.equal(out.state.rows[2].closedWhy, "cancelled", "and the row's own state lines still say what happened");
  assert.equal(out.state.rows[0].sinceOpened, undefined, "no other row is tagged");

  // THE TAG IS A FACT ABOUT THIS POPUP, not about the store's row: a later read that carries the same settled row
  // keeps it, and re-tagging is not a second change.
  const again = F.reconcile(out.state, read);
  assert.equal(again.state.rows[2].sinceOpened, TAG, "the tag survives every later read");
  assert.equal(again.changed, false, "and re-tagging is not a second change");
});

// ---- 4. a row the read dropped stays -----------------------------------------------------------------------
test("a row the read did not carry stays where it was: nothing is removed", () => {
  const state = F.freeze(list(5), { openedAt: T0 });
  const read = list(5).filter((r) => Number(r.seq) !== 3);

  const out = F.reconcile(state, read);
  assert.deepEqual(seqs(out.state), [5, 4, 3, 2, 1], "the missing row is still there, in its place");
  assert.equal(out.state.rows.length, 5, "the list never shrinks while it is open");
});

// ---- 5. a card asked since the open is counted, not inserted ------------------------------------------------
test("a card asked since the open is counted, not inserted, once however many reads carry it", () => {
  const state = F.freeze(list(3), { openedAt: T0 });
  const read = [row(4, { askedAt: iso(T0 + 5_000) }), ...list(3)];

  const out = F.reconcile(state, read);
  assert.deepEqual(seqs(out.state), [3, 2, 1], "the new card does not join the list");
  assert.equal(out.state.rows.length, 3, "and nothing else moved");
  assert.equal(F.arrivals(out.state), 1, "it is counted once");
  assert.deepEqual(out.arrived, [4], "named by its seq, for a log or a test");

  const again = F.reconcile(out.state, read);
  assert.equal(F.arrivals(again.state), 1, "a second read of the same card counts it once, not twice");
  assert.deepEqual(seqs(again.state), [3, 2, 1], "and still does not insert it");
});

// ---- 6. a row asked before the open is re-baselined --------------------------------------------------------
test("a row asked before the open joins in its place, and an older page Show all asks for is not 'new'", () => {
  // The sticky case the rule exists for: the warm head the popup painted was a few seconds stale, so the card that
  // arrived just before the reader pressed the button is missing from it.
  const state = F.freeze(list(3), { openedAt: T0 + 10_000 });
  const stale = [row(4, { askedAt: iso(T0 + 8_000) }), ...list(3)];

  const out = F.reconcile(state, stale);
  assert.deepEqual(seqs(out.state), [4, 3, 2, 1], "the row existed before the open, so it is in the list, in seq order");
  assert.equal(F.arrivals(out.state), 0, "and it is not counted as new");
  assert.deepEqual(out.inserted, [4], "the re-baseline is named");

  // SHOW ALL: the older rows a reader deliberately asks for are older than the newest row held, so they are neither
  // new nor refused - they join in their place.
  const held = F.freeze(list(3), { openedAt: T0 });
  const whole = [...list(6)];
  const all = F.reconcile(held, whole);
  assert.deepEqual(seqs(all.state), [6, 5, 4, 3, 2, 1], "the older page fills in below the held rows");
  assert.equal(F.arrivals(all.state), 0, "nothing was asked since the open, so nothing is counted");
});

// ---- 7. a question asked again keeps its place -------------------------------------------------------------
test("a question asked again keeps its row's place: the group is the identity, the seq only follows it", () => {
  const state = F.freeze(list(3), { openedAt: T0 });
  // The store collapses a re-ask into the same item and the item takes the NEWEST attempt's seq; its group does not move.
  const read = list(3);
  read[0] = row(9, { group: state.rows[0].group, askedAt: iso(T0), state: "open", status: "open" });

  const out = F.reconcile(state, read);
  assert.deepEqual(seqs(out.state), [9, 2, 1], "the item is still first, wearing its newest seq");
  assert.equal(out.state.rows.length, 3, "and it is one row, never two for one question");
  assert.equal(F.arrivals(out.state), 0, "a re-ask of a held question is not a new card");
});

// ---- 8. the rows the reader answered themselves are never tagged --------------------------------------------
test("a row the reader answered from this popup is not tagged 'answered since you opened'", () => {
  const state = F.freeze(list(2), { openedAt: T0 });
  const read = [row(2, { state: "answered", status: "answered", answer: "one" }), row(1)];
  const except = new Set([F.keyOf(row(2))]);

  const out = F.reconcile(state, read, { except });
  assert.equal(out.state.rows[0].state, "answered", "the answer is the row's");
  assert.equal(out.state.rows[0].sinceOpened, undefined, "and the row does not wear a tag for the reader's own press");
  assert.deepEqual(out.tagged, [], "nothing was tagged");
});

// ---- 9. the words on a held row are part of what is drawn ---------------------------------------------------------
// A re-ask can rewrite a card's question or offer different labels while its seq, state and answer stay put. The row is
// updated in place by every read, but the popup only repaints when the signature moves - and the signature covered the
// state and the answer, not the words (queue row 1667). So the reader kept the old question until they closed and
// reopened the list.
test("a held row whose question or choices change is a repaint, not a silent no-op", () => {
  const rows = list(3);
  const state = F.freeze(rows, { openedAt: T0 });

  // THE QUESTION, with nothing else moved.
  const reworded = rows.map((r) => (Number(r.seq) === 2 ? { ...r, question: "a different question?" } : r));
  const q = F.reconcile(state, reworded, { now: T0 });
  assert.equal(q.changed, true, "a changed question is a change on screen");
  assert.equal(q.state.rows.find((r) => Number(r.seq) === 2).question, "a different question?", "and the held row carries the new words");
  assert.deepEqual(seqs(q.state), [3, 2, 1], "in the same place, with the same members");

  // THE CHOICES, on a different row, with the question untouched.
  const relabelled = rows.map((r) => (Number(r.seq) === 3 ? { ...r, choices: ["one", "two", "three"] } : r));
  const c = F.reconcile(q.state, relabelled, { now: T0 });
  assert.equal(c.changed, true, "changed labels are a change on screen too");
  assert.deepEqual(c.state.rows.find((r) => Number(r.seq) === 3).choices, ["one", "two", "three"], "and the row offers them");

  // AND A READ THAT CHANGES NOTHING IS STILL NOT A REPAINT: the signature is the gate, not the read's arrival.
  const still = F.reconcile(c.state, relabelled, { now: T0 });
  assert.equal(still.changed, false, "the same picture is not redrawn");
});
