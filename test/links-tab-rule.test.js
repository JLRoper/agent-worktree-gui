// THE LINKS TAB'S SMALL RULES: public/core/links-tab.js.
//
//   1. THE CHIP PRESS IS TWO STEPS. The first press filters the tab to that initiative and opens nothing. A second
//      press, while the tab is already filtered to that chip, OPENS that initiative's own pane. A press on a
//      DIFFERENT chip is the first press again.
//   2. THE COUNT IS A RESULT COUNT. At rest it is the list's total; while the search box or the chip narrows it, it
//      says "N of M"; zero rows at rest is "0 links", never "0 of 0".
//   3. A FILTER NAMES AN INITIATIVE THE READ KNOWS. An id the read no longer carries reads as no title, which the
//      sentence then handles rather than drawing a chip nobody can explain.
//   4. THE ORDER IS THE MODE'S (row 1610). `edited` reads updatedAt, `created` reads createdAt, both newest first. The
//      default is edited; a stamp a row lacks falls back to the other; ties fall to the name then the id; a mode the
//      module does not know reads as the default rather than emptying the list.
import assert from "node:assert/strict";
import test from "node:test";

await import("../public/core/links-tab.js");
const rule = globalThis.wtLinksTab;

const INITIATIVES = [
  { id: "init_a", title: "A piece of work" },
  { id: "init_b", title: "A later piece" },
];

test("the module publishes its four rules", () => {
  assert.ok(rule, "public/core/links-tab.js publishes globalThis.wtLinksTab");
  assert.equal(typeof rule.chipPress, "function");
  assert.equal(typeof rule.countLine, "function");
  assert.equal(typeof rule.filterTitle, "function");
  assert.equal(typeof rule.sortLinks, "function", "the order is a rule of its own (row 1610)");
  assert.equal(typeof rule.sortModeOf, "function");
  assert.deepEqual(rule.SORT_MODES, ["edited", "created"], "the control's two states, and no third");
  assert.deepEqual(rule.SORT_INFO.map((row) => row.id), rule.SORT_MODES, "the rows the control draws are those two");
});

test("a chip's first press filters, a second press on the same chip opens the pane", () => {
  const first = rule.chipPress({ filter: "" }, "init_a");
  assert.deepEqual(first, { filter: "init_a", open: "" }, "the first press narrows the tab and opens nothing");

  const second = rule.chipPress({ filter: "init_a" }, "init_a");
  assert.deepEqual(second, { filter: "init_a", open: "init_a" }, "the second press opens that initiative's pane");

  const third = rule.chipPress({ filter: "init_a" }, "init_a");
  assert.equal(third.open, "init_a", "every press after the second is the second again");

  const other = rule.chipPress({ filter: "init_a" }, "init_b");
  assert.deepEqual(other, { filter: "init_b", open: "" }, "a different chip is a first press for that chip");

  const blank = rule.chipPress({ filter: "init_a" }, "");
  assert.deepEqual(blank, { filter: "init_a", open: "" }, "a press that names no initiative changes nothing");

  // Clearing the filter is not a press: the state the painter holds is what it writes, and "" is the unfiltered tab.
  assert.equal(rule.chipPress({ filter: "" }, "init_b").filter, "init_b");
});

test("the count says the result and the total only while something narrows the list", () => {
  assert.equal(rule.countLine({ shown: 40, total: 40, narrowed: false }), "40 links");
  assert.equal(rule.countLine({ shown: 1, total: 1, narrowed: false }), "1 link");
  assert.equal(rule.countLine({ shown: 0, total: 0, narrowed: false }), "0 links");
  assert.equal(rule.countLine({ shown: 3, total: 40, narrowed: true }), "3 of 40 links");
  assert.equal(rule.countLine({ shown: 0, total: 1, narrowed: true }), "0 of 1 link");
});

test("a filter title resolves against the read's initiatives, and an unknown id reads as no title", () => {
  assert.equal(rule.filterTitle(INITIATIVES, "init_b"), "A later piece");
  assert.equal(rule.filterTitle(INITIATIVES, "init_gone"), "");
  assert.equal(rule.filterTitle(INITIATIVES, ""), "");
  assert.equal(rule.filterTitle(null, "init_a"), "");
});

// CASE ONE (the row's own ask): two rows whose updatedAt differ are drawn edited-first, in the DEFAULT mode, whatever
// order the read handed them over. Nothing here passes a mode: the default is the promise.
test("two links whose updatedAt differ draw edited-first, newest change at the top", () => {
  const older = { id: "old", name: "touched yesterday", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-03-01T00:00:00.000Z" };
  const newer = { id: "new", name: "touched today", createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-03-09T00:00:00.000Z" };
  assert.deepEqual(rule.sortLinks([older, newer], undefined).map((l) => l.id), ["new", "old"], "the default is edited");
  assert.deepEqual(rule.sortLinks([newer, older], "edited").map((l) => l.id), ["new", "old"], "and the order the read handed over is irrelevant");
  assert.deepEqual(rule.sortLinks([older, newer], "EDITED").map((l) => l.id), ["new", "old"], "a stored value is read case-insensitively");
});

// CASE TWO (the toggle's own ask): a pair whose clocks disagree must REORDER when the mode flips. `touched-last` was
// filed in January and touched in March; `filed-later` was filed in March and touched a day after. Edited puts the
// newest change on top, created puts the newest filing on top - the two answers are opposites, which is the whole
// reason the control exists.
test("a pair whose createdAt and updatedAt disagree reorders when the toggle flips", () => {
  const touchedLast = { id: "touched-last", name: "filed Jan 1, touched Mar 9", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-03-09T00:00:00.000Z" };
  const filedLater = { id: "filed-later", name: "filed Mar 1, touched Mar 2", createdAt: "2026-03-01T00:00:00.000Z", updatedAt: "2026-03-02T00:00:00.000Z" };
  const disagreeing = [touchedLast, filedLater];
  assert.deepEqual(rule.sortLinks(disagreeing, "edited").map((l) => l.id), ["touched-last", "filed-later"], "edited: the newest change leads");
  assert.deepEqual(rule.sortLinks(disagreeing, "created").map((l) => l.id), ["filed-later", "touched-last"], "created: the newest filing leads");
  assert.deepEqual(rule.sortLinks(rule.sortLinks(disagreeing, "created"), "edited").map((l) => l.id), ["touched-last", "filed-later"], "and flipping back restores the order");
  const reversed = [filedLater, touchedLast];
  assert.deepEqual(rule.sortLinks(reversed, "edited").map((l) => l.id), ["touched-last", "filed-later"], "the read's own order never decides");
});

test("the order is total: a missing stamp falls back, ties fall to the name then the id, and a copy comes back", () => {
  const noUpdated = { id: "no-updated", name: "folded from a legacy file", createdAt: "2026-02-01T00:00:00.000Z" };
  const both = { id: "both", name: "a normal row", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-02-02T00:00:00.000Z" };
  assert.deepEqual(rule.sortLinks([both, noUpdated], "edited").map((l) => l.id), ["both", "no-updated"], "a row with no updatedAt is ordered by its createdAt");
  const twinA = { id: "twin-a", name: "Zed", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-02-02T00:00:00.000Z" };
  const twinB = { id: "twin-b", name: "Alpha", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-02-02T00:00:00.000Z" };
  assert.deepEqual(rule.sortLinks([twinA, twinB], "edited").map((l) => l.id), ["twin-b", "twin-a"], "the same instant falls to the name");
  const list = [twinA, twinB];
  const out = rule.sortLinks(list, "created");
  assert.notEqual(out, list, "the read's own array is memo, not scratch");
  assert.deepEqual(list.map((l) => l.id), ["twin-a", "twin-b"], "and it is left in the order the read answered");
  assert.deepEqual(rule.sortLinks(null, "edited"), [], "no list is no rows, never a throw");
  assert.equal(rule.sortModeOf("alphabetical"), "edited", "a mode this build does not know reads as the default");
  assert.equal(rule.sortModeOf(null), "edited");
  assert.equal(rule.sortModeOf(" Created "), "created");
});
