// The board draws a window of worktree rows, not every row it holds.
//
// WHY. Measured on the live board 2026-12-21 for the Panel responsiveness initiative: one project drew 61 worktree
// rows while 9 of them were on a 1000px screen, and the turnover subtree is never held back by the chart's top N, so
// the count is not capped at 10 either. Every scan rebuild, every row expand and every scroll paid layout for the
// rows nobody could see. The fix is the row window: the tbody carries the rows whose boxes meet the viewport plus a
// small overscan, and a pad row stands in for each run of hidden rows at their measured height.
//
// WHAT IS DRIVEN. The shipped page, not a copy of it: public/charts.js is loaded whole into a vm, and
// public/board/virtual-rows.js with it, over a fake page holding 140 real-shaped rows in one project. The tbody sits
// at the top of a document whose 1000px viewport starts at `scrollY`, so a row's box is exactly where the real page
// would put it. `chartDrawOrder` is the shipped answer to "which rows does this chart draw" and is what the painter
// builds from; `vtPlanFor` is the window it asks for. Nothing here re-implements the arithmetic.
//
// THE RED CASE. On main, `chartDrawOrder` hands back all 140 rows with 9 of them on screen: the first case below
// fails with "the board drew 140 of 140". The window makes it draw 25 at the top and a different 32 after one
// screenful of scrolling, while the pads keep the document exactly as tall as the full list.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = (rel) => {
  try {
    return readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
  } catch {
    return "";
  }
};
const charts = source("public/charts.js");
const virtual = source("public/board/virtual-rows.js");
const rowOrder = source("public/board/row-order.js");

const PROJECT = "p";
const ROW_H = 56;

// One project, `count` rows, a tbody at the top of the page and a viewport starting at `scrollY`. The tbody's box is
// read the way the real one is: its rect top is the page's scroll position negated, so `top + scrollY` is 0.
function harness({ count = 140, scrollY = 0, viewport = 1000, expanded = [], rowH = ROW_H } = {}) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const path = `/demo/.worktrees/r${String(i).padStart(3, "0")}`;
    rows.push({ project: PROJECT, path, name: `r${String(i).padStart(3, "0")}`, branch: `b${i}`, lastAliveAt: "", lastEdit: "" });
  }
  const keyOf = (project, path) => `${project}::${path}`;
  const state = {
    rows: new Map(rows.map((r) => [keyOf(PROJECT, r.path), r])),
    settings: { chartTopCount: 0, worktreeSeconds: 5 },
    showOldProjects: new Set(),
    expanded: new Set(expanded.map((i) => keyOf(PROJECT, rows[i].path))),
    foldedParents: new Set(),
    tbodyEls: new Map([
      [
        PROJECT,
        {
          isConnected: true,
          getBoundingClientRect: () => ({ top: -scrollY, height: count * rowH }),
        },
      ],
    ]),
    rowEls: new Map(),
    detailEls: new Map(),
    confirmEls: new Map(),
    vtOrder: new Map(),
    vtPlans: new Map(),
  };
  const ctx = {
    state,
    keyOf,
    applyRowRank: (list) => list,
    lifeAtFor: (row) => Date.parse(row.lastAliveAt || "") || 0,
    turnoverKeptKeys: () => new Set(),
    rowDrawsOpen: (key) => state.expanded.has(key),
    projectDrawsOpen: () => true,
    focusHidesRow: () => false,
    $: () => null,
    esc: (s) => String(s ?? ""),
    CSS: { escape: (s) => String(s) },
    document: {
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      hidden: false,
    },
    window: { scrollY, innerHeight: viewport, addEventListener() {} },
    console,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(charts, ctx, { filename: "public/charts.js" });
  if (virtual) vm.runInContext(virtual, ctx, { filename: "public/board/virtual-rows.js" });
  return { ctx, state, rows, keyOf };
}

test("the board draws a window of rows, not every row: 140 rows, 1000px on screen", () => {
  const { ctx, rows } = harness();
  const drawn = ctx.chartDrawOrder(PROJECT);
  assert.ok(
    drawn.length < rows.length,
    `the board drew ${drawn.length} of ${rows.length} rows with a ${1000}px viewport: every worktree row is drawn`,
  );
  assert.equal(typeof ctx.vtPlanFor, "function", "public/board/virtual-rows.js is on the page: the window model is what chartDrawOrder asks");
  assert.ok(drawn.length <= 34, `the top window is the visible rows plus the overscan, not ${drawn.length} rows`);
  assert.equal(drawn[0].path, rows[0].path, "the first row on screen is the first row drawn");
  assert.equal(drawn.some((r) => r.path === rows[17].path), true, "the last row the viewport reaches is drawn");
});

test("scrolling one screenful brings a different window in, and the top rows leave it", () => {
  const top = harness({ scrollY: 0 });
  const down = harness({ scrollY: 56 * 50 });
  const first = top.ctx.chartDrawOrder(PROJECT).map((r) => r.path);
  const later = down.ctx.chartDrawOrder(PROJECT).map((r) => r.path);
  assert.notDeepEqual(first, later, "a scroll changes which rows are drawn");
  assert.ok(!later.includes(first[0]), `the first row is still drawn at ${ROW_H * 50}px down: the window did not move`);
  assert.ok(later.length <= 40, `the scrolled window is ${later.length} rows, not the visible rows plus overscan`);
  assert.equal(later.includes(top.rows[50].path), true, "the row under the reading line is drawn");
});

test("the pads keep the document as tall as the whole list, so nothing jumps under the reader", () => {
  const { ctx, state, keyOf, rows } = harness({ scrollY: 56 * 50 });
  const keys = rows.map((r) => keyOf(PROJECT, r.path));
  const plan = ctx.vtPlanFor(PROJECT, keys);
  assert.ok(plan, "140 rows do not fit a 1000px viewport, so a plan exists");
  const drawnH = keys.filter((k) => plan.keys.has(k)).length * ROW_H;
  const pads = plan.pieces.filter((p) => p.pad != null).reduce((sum, p) => sum + p.pad, 0);
  assert.equal(Math.round(pads + drawnH), rows.length * ROW_H, "the pads plus the drawn rows are the full list's height");
  assert.ok(plan.pieces.some((p) => p.pad > 0), "at least one pad stands in for the hidden rows");
});

test("an open row outside the window is still drawn: its detail, its cards and its typing stay on the page", () => {
  const { ctx, rows } = harness({ scrollY: 56 * 4, expanded: [120] });
  const drawn = ctx.chartDrawOrder(PROJECT).map((r) => r.path);
  assert.ok(drawn.includes(rows[120].path), "the row the reader opened is pinned for as long as it is open");
  assert.ok(drawn.length < rows.length, "pinning one row does not draw the hundred between it and the viewport");
});

test("a short list is drawn whole: the window is for lists a screen cannot hold", () => {
  const { ctx } = harness({ count: 12, scrollY: 0 });
  assert.equal(ctx.chartDrawOrder(PROJECT).length, 12, "12 rows are 12 rows");
});

test("the painter builds from the plan: renderProjectRows asks for the window and never walks the full list", () => {
  assert.ok(rowOrder.includes("function renderProjectRows("), "the row painter is public/board/row-order.js");
  assert.match(rowOrder, /vtPlanFor\(name,/, "renderProjectRows asks the window model what to draw");
  assert.match(rowOrder, /plan\.rows/, "the loop over the drawn rows is the plan's own list");
});
