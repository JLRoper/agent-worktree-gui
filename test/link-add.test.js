// The Links Add form's open state and the minimized card's link count: public/core/link-add.js, pinned.
//
// WHY THIS FILE EXISTS. The form is a disclosure with four promises a repaint must keep - closed until Add, the title
// focused when it opens, closed on a second press, closed after a save - and the folded card gains one count beside
// the projects, the worktrees and the assistants. Each promise is one case here, so a rewrite of the transition has to
// keep all four true, and a count that reads NaN or drops a zero is caught before it reaches a card.
//
// The module is a classic script published on globalThis (`wtLinkAdd`), loaded by public/index.html before
// assistant.js; this file imports it directly, the same load contract test/link-kind.test.js uses.
import assert from "node:assert/strict";
import test from "node:test";

await import("../public/core/link-add.js");
const linkAdd = globalThis.wtLinkAdd;

const INIT = "init_sso";
const OTHER = "init_kafka";

test("the module publishes the open book and the count", () => {
  assert.ok(linkAdd, "public/core/link-add.js publishes globalThis.wtLinkAdd");
  for (const fn of ["isOpen", "press", "close", "linkCount", "cardChip"]) {
    assert.equal(typeof linkAdd[fn], "function", `${fn} is a function`);
  }
});

test("the form is closed until Add is pressed, and the press asks for the title", () => {
  assert.equal(linkAdd.isOpen([], INIT), false, "a fresh card draws no Add form");
  const opened = linkAdd.press([], INIT);
  assert.equal(opened.focus, INIT, "opening asks the caller to focus this initiative's title");
  assert.deepEqual(opened.ids, [INIT]);
  assert.equal(linkAdd.isOpen(opened.ids, INIT), true);
});

test("a second press closes it and focuses nothing", () => {
  const opened = linkAdd.press([], INIT);
  const closed = linkAdd.press(opened.ids, INIT);
  assert.deepEqual(closed.ids, [], "the second press takes the initiative out of the book");
  assert.equal(closed.focus, "", "closing moves no caret");
  assert.equal(linkAdd.isOpen(closed.ids, INIT), false);
});

test("a save closes the form, and closing is idempotent", () => {
  const opened = linkAdd.press([], INIT);
  assert.deepEqual(linkAdd.close(opened.ids, INIT), [], "a saved link leaves no Add form behind");
  assert.deepEqual(linkAdd.close([], INIT), [], "closing a closed form is not an error");
});

test("two initiatives keep two books, and an id answers as a string", () => {
  const first = linkAdd.press([], INIT);
  const second = linkAdd.press(first.ids, OTHER);
  assert.deepEqual(second.ids, [INIT, OTHER]);
  const closed = linkAdd.press(second.ids, OTHER);
  assert.deepEqual(closed.ids, [INIT], "closing one leaves the other open");
  assert.equal(linkAdd.isOpen(closed.ids, 42), false);
  assert.equal(linkAdd.isOpen(linkAdd.press([], 42).ids, "42"), true, "a numeric id and its string are one id");
});

test("press never rewrites the array it was given", () => {
  const before = [INIT];
  const after = linkAdd.press(before, OTHER);
  assert.deepEqual(before, [INIT], "the old book is untouched");
  assert.notEqual(after.ids, before, "the answer is a new book");
});

test("the count is linkCount, else the links it can see, and never NaN", () => {
  assert.equal(linkAdd.linkCount({ linkCount: 3, links: [{}, {}] }), 3, "the route's own count wins");
  assert.equal(linkAdd.linkCount({ links: [{}, {}] }), 2, "a record without a count counts its list");
  assert.equal(linkAdd.linkCount({}), 0, "no count and no list is zero");
  assert.equal(linkAdd.linkCount({ linkCount: "4" }), 4, "a numeric string is a number");
  assert.equal(linkAdd.linkCount({ linkCount: -2 }), 0, "a negative count is floored at zero");
  assert.equal(linkAdd.linkCount({ linkCount: "many", links: [{}] }), 1, "a word is not a count");
});

test("the minimized card's chip says the number, the plural and the way in", () => {
  const zero = linkAdd.cardChip({ linkCount: 0 });
  assert.equal(zero.text, "0 links");
  assert.equal(zero.zero, true);
  assert.match(zero.title, /press Add in its Links head/);
  assert.equal(linkAdd.cardChip({ linkCount: 1 }).text, "1 link");
  assert.equal(linkAdd.cardChip({ linkCount: 1 }).zero, false);
  const three = linkAdd.cardChip({ linkCount: 3 });
  assert.equal(three.text, "3 links");
  assert.match(three.title, /unfold the card/);
});

test("the chip is drawn for a fixture with links but no count", () => {
  assert.equal(linkAdd.cardChip({ links: [{}, {}, {}] }).text, "3 links");
});
