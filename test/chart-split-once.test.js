// One project's chart split, worked out once per pass - whatever asks it (queue row 1419).
//
// WHY. Queue row 1395 cut the drawable filter's 69 splits to one by opening a pass around the filter loop, and left two
// more places in the same paint working the same split out for themselves. Measured on a 70 row table (a sandbox panel
// over a throwaway repo, one project, the chart holding 60 rows back):
//
//   a full rebuild (renderAll)            5 splits, 0.8 to 1.3 ms of a 15.2 to 23.9 ms rebuild
//   one placeRow on a changed row         4 splits, 0.75 ms of the 1.6 ms the call cost
//
// They are one answer asked five (or four) times: the strip's capsule count, the rows' draw order, the table's drawable
// filter, the frame signature's order and the legend arrow's label. public/charts.js now keeps the whole split for the
// length of a pass, and each owner of a paint opens that pass: renderAll for a full rebuild, renderProjectRows for one
// table, placeRow for one row. Nothing in a rebuild writes state.rows, so the cached answer cannot go stale inside it.
//
// WHAT IS DRIVEN: the shipped public/charts.js, loaded whole into a context whose page names are stubs. Each question's
// real cost is counted where it is paid - `lifeAtFor` is asked once per row by `chartTopOrder`, so its call count is
// how many rows the chart has sorted. `applyRowRank` is a stub that keeps the order it is handed: the live ranking is
// public/settings.js's business and is not what this file measures, and an identity ranks the same rows in the same
// order whether or not a pass is open, so the drawn set is compared like for like.
//
// The facts:
//   1. one pass answers FOUR different questions about one project with ONE sort, and every answer is the answer it
//      has outside the pass;
//   2. outside a pass the same four questions sort the rows four times - the cost this row removed from a rebuild and
//      from a row repaint;
//   3. the strip's number is 0 once the reader asked that chart for everything, and the held count otherwise, from the
//      same cached split;
//   4. the three owners of a paint open the pass, and the strip asks the chart instead of rebuilding the split itself.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const ROOT = new URL("..", import.meta.url);
const read = (rel) => readFileSync(new URL(rel, ROOT), "utf8");
const chartsSource = read("public/charts.js");

const ROWS = 70;

function board({ rows = ROWS, top = 10, projects = ["demo"], showOld = [] } = {}) {
  const state = {
    settings: { chartTopCount: top },
    showOldProjects: new Set(showOld),
    rows: new Map(),
  };
  for (const project of projects) {
    for (let i = 0; i < rows; i += 1) {
      const path = `/trees/${project}-${String(i).padStart(3, "0")}`;
      const activityAt = 1000 - i;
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
    // The live ranking, stubbed as identity: see the header.
    applyRowRank: (list) => list,
    $: () => null,
    document: { addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, getElementById: () => null },
    console,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(chartsSource, ctx);
  return { ctx, state, counted };
}

// The four questions one paint asks about one project, in the order a rebuild asks them.
const QUESTIONS = ["chartDrawOrder", "chartDrawOrder", "chartHeldKeys", "heldRowCount", "chartHeldChipCount"];

function askAll(b) {
  const out = {};
  for (const name of QUESTIONS) {
    const answer = b.ctx[name]("demo");
    // chartDrawOrder answers rows, chartHeldKeys a Set, the two counts a number: keep the shape comparable.
    out[name] = Array.isArray(answer) ? answer.map((r) => r.path) : answer instanceof Set ? [...answer].sort() : answer;
  }
  return out;
}

test("one pass answers five questions about one project with one sort, and every answer is its answer outside", () => {
  const b = board();
  // OUTSIDE: five questions, five sorts of the project's rows.
  b.counted.lifeAtCalls = 0;
  const outside = askAll(b);
  assert.equal(b.counted.lifeAtCalls, ROWS * QUESTIONS.length, "five questions outside a pass sort the rows five times");

  // INSIDE: the same five, one sort.
  b.counted.lifeAtCalls = 0;
  const inside = b.ctx.withChartPass(() => askAll(b));
  assert.equal(b.counted.lifeAtCalls, ROWS, "five questions inside one pass sort the rows once");
  assert.deepEqual(inside, outside, "every cached answer is the answer the question has outside the pass");
});

test("the drawn set cannot move: the rows a pass draws are the rows chartTopSplit and the top N choose", () => {
  const b = board();
  const drawn = b.ctx.withChartPass(() => b.ctx.chartDrawOrder("demo").map((r) => r.path));
  // The same answer, worked out from the split itself rather than through the cache.
  const mine = [...b.state.rows.values()].filter((r) => r.project === "demo");
  const split = b.ctx.chartTopSplit(mine);
  assert.deepEqual(drawn, split.top.map((r) => r.path), "the drawn rows are chartTopSplit's top, in its order");
  assert.equal(drawn.length, 10, "the chart's top N is what is drawn");
  assert.equal(split.held.length, 60, "and the other 60 rows are held back");
});

test("the strip's number is 0 once the chart is asked for everything, and the held count otherwise", () => {
  const b = board();
  b.counted.lifeAtCalls = 0;
  const inside = b.ctx.withChartPass(() => ({
    held: b.ctx.heldRowCount("demo"),
    chip: b.ctx.chartHeldChipCount("demo"),
  }));
  assert.equal(b.counted.lifeAtCalls, ROWS, "both numbers come from one sort");
  assert.deepEqual(inside, { held: 60, chip: 60 }, "while the chart is folded, both print the 60 held rows");

  b.state.showOldProjects.add("demo");
  assert.equal(b.ctx.chartHeldChipCount("demo"), 0, "a chart showing everything prints no held count");
  assert.equal(b.ctx.heldRowCount("demo"), 60, "and the fold's own number does not move for that choice");
});

test("a pass with two projects sorts each one once, and a nested pass does not sort again", () => {
  const b = board({ projects: ["demo", "other"] });
  b.counted.lifeAtCalls = 0;
  b.ctx.withChartPass(() => {
    b.ctx.chartDrawOrder("demo");
    b.ctx.chartHeldKeys("demo");
    b.ctx.chartDrawOrder("other");
    b.ctx.chartHeldKeys("other");
  });
  assert.equal(b.counted.lifeAtCalls, ROWS * 2, "one sort per project, not one per question");

  b.counted.lifeAtCalls = 0;
  b.ctx.withChartPass(() => {
    b.ctx.chartDrawOrder("demo");
    b.ctx.withChartPass(() => b.ctx.chartHeldKeys("demo"));
  });
  assert.equal(b.counted.lifeAtCalls, ROWS, "the nested pass joins the outer one's cache");
});

test("the three owners of a paint open the pass, and the strip asks the chart for its number", () => {
  const app = read("public/app.js");
  const rowOrder = read("public/board/row-order.js");
  const scaffold = read("public/board-scaffold.js");
  assert.match(
    app,
    /function renderAll\(\) \{\s*\n\s*return typeof withChartPass === "function" \? withChartPass\(renderAllBoard\) : renderAllBoard\(\);/,
    "renderAll runs the whole rebuild as one chart pass",
  );
  assert.match(
    rowOrder,
    /function placeRow\(project, row, opts\) \{\s*\n\s*return typeof withChartPass === "function" \? withChartPass\(\(\) => placeRowBoard\(project, row, opts\)\)/,
    "placeRow runs one row's repaint as one chart pass",
  );
  assert.match(
    rowOrder,
    /function renderProjectRows\(name, opts\) \{\s*\n\s*return typeof withChartPass === "function" \? withChartPass\(\(\) => renderProjectRowsBoard\(name, opts\)\)/,
    "renderProjectRows runs one table's rebuild as one chart pass",
  );
  assert.match(scaffold, /chartHeldChipCount\(name\)/, "the strip's number is the chart's own answer");
  assert.ok(!/chartTopSplit\(rows\)\.held\.length/.test(scaffold), "and the strip does not rebuild the split itself");
});
