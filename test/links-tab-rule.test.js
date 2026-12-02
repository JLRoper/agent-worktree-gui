// THE LINKS TAB'S TWO SMALL RULES: public/core/links-tab.js.
//
//   1. THE CHIP PRESS IS TWO STEPS. The first press filters the tab to that initiative and opens nothing. A second
//      press, while the tab is already filtered to that chip, OPENS that initiative's own pane. A press on a
//      DIFFERENT chip is the first press again.
//   2. THE COUNT IS A RESULT COUNT. At rest it is the list's total; while the search box or the chip narrows it, it
//      says "N of M"; zero rows at rest is "0 links", never "0 of 0".
//   3. A FILTER NAMES AN INITIATIVE THE READ KNOWS. An id the read no longer carries reads as no title, which the
//      sentence then handles rather than drawing a chip nobody can explain.
import assert from "node:assert/strict";
import test from "node:test";

await import("../public/core/links-tab.js");
const rule = globalThis.wtLinksTab;

const INITIATIVES = [
  { id: "init_a", title: "A piece of work" },
  { id: "init_b", title: "A later piece" },
];

test("the module publishes the three rules", () => {
  assert.ok(rule, "public/core/links-tab.js publishes globalThis.wtLinksTab");
  assert.equal(typeof rule.chipPress, "function");
  assert.equal(typeof rule.countLine, "function");
  assert.equal(typeof rule.filterTitle, "function");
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
