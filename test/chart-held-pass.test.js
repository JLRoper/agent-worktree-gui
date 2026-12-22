// The chart's drawable answer, worked out once per project per pass (queue row 1395).
//
// WHY. The reconcile's drawable filter asked `tableHidesRow` once per key of a table, and the answer for one row is
// the whole project's chart split - so a 69 row table sorted its project's rows 69 times: 14.4 to 22.9 ms of a 14.8
// to 26.3 ms reconcile (docs/reports/pane-scroll-plan-layout-3.43.36.html, section 5). public/charts.js now keeps the
// held-key set for the length of one pass and public/board/row-window.js opens that pass around its filter loop.
//
// WHAT IS DRIVEN: the shipped public/charts.js, loaded whole into a context whose page names are stubs. The split's
// cost is counted where it is really paid - `lifeAtFor` is asked once per row by `chartTopOrder`, so its call count is
// how many rows the chart has sorted, which is the cost this row exists to cut.
//
// The facts:
//   1. every row's answer inside a pass is the answer outside it (the drawn set cannot move);
//   2. 69 questions inside a pass sort the project's rows ONCE, and 69 questions outside it sort them 69 times;
//   3. the cache is dropped when the pass closes, so a later single call reads a fresh split;
//   4. a pass holding two projects keeps one set per project, and a row of the other project is answered from its own;
//   5. a nested pass does not close the outer one's cache.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const ROOT = new URL("..", import.meta.url);
const read = (rel) => readFileSync(new URL(rel, ROOT), "utf8");
const chartsSource = read("public/charts.js");

const ROWS = 69;

// The page's chart module over a board it does not own: `lifeAtFor` is the counted cost, `keyOf` is the page's own
// key shape, and the two things the file touches while it loads (a settings row and a document listener) are absent.
function board({ rows = ROWS, top = 2, projects = ["demo"] } = {}) {
  const state = {
    settings: { chartTopCount: top },
    showOldProjects: new Set(),
    rows: new Map(),
  };
  for (const project of projects) {
    for (let i = 0; i < rows; i += 1) {
      const path = `/trees/${project}-${String(i).padStart(3, "0")}`;
      // Activities are distinct except where a test wants a tie (every 10th pair): the order must not depend on the
      // order the map happens to hand them over in.
      const activityAt = i % 10 === 9 ? 1000 - (i - 1) : 1000 - i;
      state.rows.set(`${project}::${path}`, { project, path, name: `tree ${i}`, branch: `wt-${i}`, activityAt });
    }
  }
  const counted = { lifeAtCalls: 0 };
  const ctx = {
    state,
    keyOf: (project, path) => `${project}::${path}`,
    lifeAtFor: (row) => {
      counted.lifeAtCalls += 1;
      return Number(row.activityAt) || 0;
    },
    $: () => null,
    document: { addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, getElementById: () => null },
    console,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(chartsSource, ctx);
  return { ctx, state, counted, keysOf: (project) => [...state.rows.keys()].filter((k) => k.startsWith(`${project}::`)) };
}

// The same answer the filter asked for before the pass existed, computed the old way - one chartTopSplit per row.
function expectedHidden(b, project = "demo") {
  const mine = [...b.state.rows.values()].filter((r) => r.project === project);
  return new Set(b.ctx.chartTopSplit(mine).held.map((r) => b.ctx.keyOf(r.project, r.path)));
}

test("69 questions inside one pass sort the project's rows once, and answer exactly what 69 splits answer", () => {
  const b = board();
  const keys = b.keysOf("demo");
  assert.equal(keys.length, ROWS, "the fixture is a 69 row table");
  const want = expectedHidden(b);

  // OUTSIDE a pass: one split per question. That is the shape the reconcile paid for, and it is still the answer.
  b.counted.lifeAtCalls = 0;
  const outside = new Map();
  for (const k of keys) outside.set(k, b.ctx.rowTopHidden(b.state.rows.get(k)));
  assert.equal(b.counted.lifeAtCalls, ROWS * ROWS, "69 questions, 69 sorts of 69 rows");
  const hiddenOutside = keys.filter((k) => outside.get(k));
  assert.deepEqual(new Set(hiddenOutside), want, "the rows the chart holds back are chartTopSplit's held set");

  // INSIDE one pass: the same 69 questions, one sort.
  b.counted.lifeAtCalls = 0;
  b.ctx.beginChartHeldPass();
  const inside = new Map();
  for (const k of keys) inside.set(k, b.ctx.rowTopHidden(b.state.rows.get(k)));
  b.ctx.endChartHeldPass();
  assert.equal(b.counted.lifeAtCalls, ROWS, "69 questions, ONE sort of 69 rows");
  assert.deepEqual(inside, outside, "every row's answer is the answer it had outside the pass");
});

test("the cache ends with the pass: the next single question sorts the rows again", () => {
  const b = board();
  const keys = b.keysOf("demo");
  b.ctx.beginChartHeldPass();
  for (const k of keys) b.ctx.rowTopHidden(b.state.rows.get(k));
  b.ctx.endChartHeldPass();
  b.counted.lifeAtCalls = 0;
  const one = b.ctx.rowTopHidden(b.state.rows.get(keys[0]));
  assert.equal(b.counted.lifeAtCalls, ROWS, "a question outside a pass works the split out for itself");
  assert.equal(one, expectedHidden(b).has(keys[0]), "and answers the same row the same way");
});

test("a pass with two projects keeps one set per project", () => {
  const b = board({ projects: ["demo", "other"] });
  const demo = b.keysOf("demo");
  const other = b.keysOf("other");
  const wantDemo = expectedHidden(b, "demo");
  const wantOther = expectedHidden(b, "other");
  b.counted.lifeAtCalls = 0;
  b.ctx.beginChartHeldPass();
  for (const k of demo) b.ctx.rowTopHidden(b.state.rows.get(k));
  const afterDemo = b.counted.lifeAtCalls;
  for (const k of other) b.ctx.rowTopHidden(b.state.rows.get(k));
  const all = b.counted.lifeAtCalls;
  b.ctx.endChartHeldPass();
  assert.equal(afterDemo, ROWS, "one project's table sorted once");
  assert.equal(all, ROWS * 2, "and the second table's rows, once for that table - never its neighbour's set");
  assert.equal(b.ctx.rowTopHidden(b.state.rows.get(demo[0])), wantDemo.has(demo[0]), "demo's answer is demo's");
  assert.equal(b.ctx.rowTopHidden(b.state.rows.get(other[0])), wantOther.has(other[0]), "and other's is other's");
});

test("a nested pass does not close the outer pass's cache", () => {
  const b = board();
  const keys = b.keysOf("demo");
  b.ctx.beginChartHeldPass();
  b.ctx.rowTopHidden(b.state.rows.get(keys[0]));
  b.ctx.beginChartHeldPass();
  b.ctx.rowTopHidden(b.state.rows.get(keys[1]));
  b.ctx.endChartHeldPass();
  b.counted.lifeAtCalls = 0;
  b.ctx.rowTopHidden(b.state.rows.get(keys[2]));
  assert.equal(b.counted.lifeAtCalls, 0, "the outer pass still holds the set the inner pass opened");
  b.ctx.endChartHeldPass();
  b.counted.lifeAtCalls = 0;
  b.ctx.rowTopHidden(b.state.rows.get(keys[3]));
  assert.equal(b.counted.lifeAtCalls, ROWS, "and the outer end is what drops it");
});

test("a reader who asked for every row is not asked about at all, pass or no pass", () => {
  const b = board();
  const keys = b.keysOf("demo");
  b.state.showOldProjects.add("demo");
  b.counted.lifeAtCalls = 0;
  b.ctx.beginChartHeldPass();
  for (const k of keys) assert.equal(b.ctx.rowTopHidden(b.state.rows.get(k)), false);
  b.ctx.endChartHeldPass();
  assert.equal(b.counted.lifeAtCalls, 0, "no split is worked out for a chart showing everything");
});
