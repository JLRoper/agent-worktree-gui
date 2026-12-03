// THE INITIATIVES LIST'S ORDER (the reader's ask): entry sorts, a held sequence draws, pins keep their own place.
//
// The seven behaviours this file pins, each one a place the naive version breaks:
//
//   1. ENTRY SORTS NEWEST CHANGE FIRST, and it is the only call that sorts. `hold` replays the ids recorded at entry,
//      so a card whose `lastChangedAt` moves while the tab is open does not move on screen.
//   2. A PINNED CARD STAYS ABOVE and keeps the order the pins were made in (`pinOrder`), whatever the recency order
//      says and whichever mode is in force.
//   3. UNPINNING RESTORES ITS POSITION: the entry sequence still names the card, so `hold` puts it back exactly where
//      it was, not on top and not at the foot.
//   4. A TASK STATE CHANGE DOES NOT REORDER, because the stamp is the record's own and nothing here derives it from a
//      queue row. A row whose task went running->done is a card with the same `lastChangedAt`, and `enter` is stable.
//   5. THE FILTER PAGES ITS OWN RESULT WITH PINS FIRST: the pane hands over the narrowed list, `compose` lifts the
//      pinned cards, and the pager's first page (public/core/initiative-pages.js) carries them.
//   6. THE TWO MODES ARE THE TWO THE SETTING VALIDATES, and an unknown value reads as the default rather than as a
//      third order.
//   7. IT COMPOSES WITH THE FILTER: a pinned card the filter hides is not drawn and does not hold a page open.
import test from "node:test";
import assert from "node:assert/strict";

await import("../public/core/initiative-sort.js");
await import("../public/core/initiative-pages.js");
const sort = globalThis.wtInitiativeSort;
const pages = globalThis.wtInitiativePages;

// A card as the read carries it. `at` here is `lastChangedAt` - the stored stamp - and `order` is the stored position.
const card = (id, at, order = null, extra = {}) => ({ id, title: id.toUpperCase(), lastChangedAt: at, order, ...extra });
const ids = (list) => list.map((i) => i.id);

test("entry sorts the unpinned cards newest change first, and a tie falls to the stored position", () => {
  const list = [card("a", "2026-12-01T10:00:00.000Z", 1), card("b", "2026-12-03T10:00:00.000Z", 2), card("c", "2026-12-02T10:00:00.000Z", 3)];
  assert.deepEqual(ids(sort.enter(list)), ["b", "c", "a"], "newest change first");
  // A store imported in one write has one timestamp on every record: the stored position decides, so two reads of the
  // same file cannot disagree.
  const same = [card("x", "2026-12-03T10:00:00.000Z", 3), card("y", "2026-12-03T10:00:00.000Z", 1), card("z", "2026-12-03T10:00:00.000Z", 2)];
  assert.deepEqual(ids(sort.enter(same)), ["y", "z", "x"], "a tie is the positional order");
});

test("a held sequence is replayed, so a change on screen never re-sorts the list", () => {
  const list = [card("a", "2026-12-01T10:00:00.000Z"), card("b", "2026-12-02T10:00:00.000Z"), card("c", "2026-12-03T10:00:00.000Z")];
  const held = sort.entryIds(list);
  assert.deepEqual(held, ["c", "b", "a"]);
  // The middle card is edited (its stored stamp moves to the newest of all) while the tab is open. A sort would put it
  // first; the held sequence must not move a single card.
  const after = [card("a", "2026-12-01T10:00:00.000Z"), card("b", "2026-12-04T10:00:00.000Z"), card("c", "2026-12-03T10:00:00.000Z")];
  assert.deepEqual(ids(sort.compose({ list: after, mode: "recency", ids: held })), ["c", "b", "a"], "never sorts live");
  // Re-entering sorts again from the store - the same list, a fresh `enter`.
  assert.deepEqual(ids(sort.enter(after)), ["b", "c", "a"], "re-entry sorts again");
});

test("a card created since entry goes to the top of the unpinned run without moving the held cards", () => {
  const list = [card("a", "2026-12-01T10:00:00.000Z"), card("b", "2026-12-02T10:00:00.000Z")];
  const held = sort.entryIds(list);
  assert.deepEqual(held, ["b", "a"]);
  const after = [...list, card("new", "2026-12-05T10:00:00.000Z")];
  assert.deepEqual(ids(sort.compose({ list: after, mode: "recency", ids: held })), ["new", "b", "a"]);
});

test("a pinned card stays above and keeps the order the pins were made in", () => {
  const list = [
    card("a", "2026-12-03T10:00:00.000Z", 1),
    card("b", "2026-12-02T10:00:00.000Z", 2, { pinned: true, pinOrder: 2 }),
    card("c", "2026-12-01T10:00:00.000Z", 3, { pinned: true, pinOrder: 1 }),
    card("d", "2026-11-30T10:00:00.000Z", 4),
  ];
  assert.deepEqual(ids(sort.enter(list)), ["c", "b", "a", "d"], "pins first, in pinOrder, then recency");
  // The same block in the position mode, with the rest in the stored order.
  assert.deepEqual(ids(sort.compose({ list, mode: "position", ids: sort.entryIds(list) })), ["c", "b", "a", "d"]);
  // A pinned card with no stored place (a hand edit) is not dropped from the block.
  const handEdited = [card("a", "2026-12-03T10:00:00.000Z"), card("b", "2026-12-02T10:00:00.000Z", 2, { pinned: true })];
  assert.deepEqual(ids(sort.enter(handEdited)), ["b", "a"]);
});

test("unpinning restores the card to the place it held", () => {
  const list = [card("a", "2026-12-03T10:00:00.000Z", 1), card("b", "2026-12-02T10:00:00.000Z", 2), card("c", "2026-12-01T10:00:00.000Z", 3)];
  const held = sort.entryIds(list);
  assert.deepEqual(held, ["a", "b", "c"]);
  // b is pinned: the block lifts it, and the rest keep their entry places.
  const pinned = list.map((i) => (i.id === "b" ? { ...i, pinned: true, pinOrder: 1 } : i));
  assert.deepEqual(ids(sort.compose({ list: pinned, mode: "recency", ids: held })), ["b", "a", "c"]);
  // Unpinned again, with the SAME held sequence: b is back between a and c, not on top.
  const unpinned = pinned.map((i) => (i.id === "b" ? { ...i, pinned: false, pinOrder: null } : i));
  assert.deepEqual(ids(sort.compose({ list: unpinned, mode: "recency", ids: held })), ["a", "b", "c"], "its own place, not the top");
});

test("a task state change does not reorder the list", () => {
  // The read's card may carry task activity, but the sort reads `lastChangedAt` and the fallbacks only. A card whose
  // task went running -> done is the same stamp, so `enter` answers the same sequence - and this is the exact case the
  // naive derivation (the newest task `at` per initiative) would reshuffle all day.
  const before = [card("a", "2026-12-02T10:00:00.000Z", 1), card("b", "2026-12-01T10:00:00.000Z", 2)];
  const after = [
    { ...before[0], tasks: [{ state: "done", at: "2026-12-03T11:00:00.000Z" }], assistants: [{ lastAt: "2026-12-03T11:00:00.000Z" }] },
    { ...before[1], tasks: [{ state: "running", at: "2026-12-03T12:00:00.000Z" }], assistants: [{ lastAt: "2026-12-03T12:00:00.000Z" }] },
  ];
  assert.deepEqual(ids(sort.enter(after)), ids(sort.enter(before)), "a task's state is not a modification of the card");
  // And the field the sort reads is the record's own, never a task's clock.
  assert.equal(sort.stampOf(after[1]), "2026-12-01T10:00:00.000Z");
  // A store written before the field existed falls back to the edit time, then the create time, in that order.
  assert.equal(sort.stampOf({ updatedAt: "2026-11-01T00:00:00.000Z", createdAt: "2026-10-01T00:00:00.000Z" }), "2026-11-01T00:00:00.000Z");
  assert.equal(sort.stampOf({ createdAt: "2026-10-01T00:00:00.000Z" }), "2026-10-01T00:00:00.000Z");
  assert.equal(sort.stampOf({}), "");
});

test("a filtered set keeps its pins first and pages its own result from page one", () => {
  // Twelve cards; the pinned one is the OLDEST, and the filter matches six of them. The pinned card must be first on
  // page one of the six, not on page two of the twelve.
  const list = Array.from({ length: 12 }, (_, n) => card(`c${n + 1}`, `2026-12-${String(12 - n).padStart(2, "0")}T10:00:00.000Z`, n + 1));
  list[11] = { ...list[11], pinned: true, pinOrder: 1 }; // c12, the oldest
  const filtered = list.filter((i) => ["c1", "c2", "c3", "c4", "c5", "c12"].includes(i.id));
  const shown = sort.compose({ list: filtered, mode: "recency", ids: sort.entryIds(list) });
  assert.deepEqual(ids(shown), ["c12", "c1", "c2", "c3", "c4", "c5"], "pins first inside the filtered set, then the order in force");
  const firstPage = pages.pageSlice(shown, 1);
  assert.ok(firstPage.some((i) => i.id === "c12"), "the pinned card is on page one of its own result");
  assert.equal(pages.pageCount(shown.length), 1, "six cards are one page, not two of twelve");
});

test("the two modes are the two the setting validates, and an unknown value is the default", () => {
  assert.deepEqual(sort.MODE_IDS, ["recency", "position"]);
  assert.equal(sort.DEFAULT_MODE, "recency", "the tab enters on last change");
  assert.equal(sort.modeOf("position"), "position");
  assert.equal(sort.modeOf("recency"), "recency");
  assert.equal(sort.modeOf("POSITION"), "position", "case is not a third mode");
  assert.equal(sort.modeOf("alphabetical"), "recency", "an unknown value reads as the default");
  assert.equal(sort.modeOf(undefined), "recency");
  assert.equal(sort.modeInfo("position").label, "by position");
  assert.equal(sort.modeInfo("recency").label, "by last change");
});
