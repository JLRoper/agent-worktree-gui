// The board header's minimums and the chart's horizontal scroller, pinned without a browser.
//
// The acceptance this file sits under is a measurement (row 980: every header's scrollWidth at or under its
// clientWidth at 1440, the UNMERGED state still whole), and the browser half of it is
// tools/verify-board-header.mjs. This half pins the two decisions a later edit could undo silently:
//
//   1. EVERY FLOOR IS AT LEAST ITS HEADER LABEL plus the cell's 20px of padding. The needs below were measured on the
//      live page at the board header's 10px/.07em uppercase (the harness prints the same pair); a floor lowered under
//      one of them is the "AHEA..." defect back, and nothing in the CSS would show it.
//   2. THE PLAN NEVER GOES BELOW A FLOOR WHEN THE CARD CAN PAY FOR THEM. `fitTarget` reports the floors' sum as the
//      table's total when the card is narrower, and `columnPlan` takes its last room from the SLACK above the floors,
//      never from the floors themselves - the old weighted passes stopped short and the final scale shaved every
//      column, which is how a column at its floor still clipped.
//   3. The header's ? is drawn beside the FIRST label only (the Assistant pane's worktree list has no legend), and the
//      panel it opens carries the same three groups as the strip's popover.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { sliceRegion } from "../tools/panel-testkit.mjs";

const lf = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const charts = lf("../public/charts.js");
const columns = lf("../public/board/columns.js");
const projects = lf("../public/board/project-order.js");

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---- 1/3: the page's own column list and header builder ---------------------------------------------
const columnRegion = sliceRegion(charts, "chart columns");
const page = new Function(
  "state",
  "esc",
  "chartHelpButtonHtml",
  `${columnRegion}; return { CHART_COLUMNS, COL_MIN, chartHeaderHtml, shownColumns };`,
)(
  { settings: {}, rows: new Map(), assistant: null },
  esc,
  // The real button lives in public/board/project-order.js and is pinned by the last test; this stub is enough to
  // prove the header builder puts the ONE control on the FIRST label and only when a project asked for it.
  (name) => `<button type="button" class="chart-help" data-chart-help="${name}">?</button>`,
);

// Measured by tools/verify-board-header.mjs on the 1440 board (label width + the 20px of cell padding). The Verdict
// floor is not its label's: it is the widest real count's chip - "UNMERGED (99 commits)" plus its roll-up marker - at
// a 162px border box against the cell's 22px of insets, so 186 with two pixels of cushion (row 1007). A floor that
// clipped a state label was the audit's finding; a floor that fit the words and cut the marker was the next one.
const HEADER_NEEDS = {
  name: 77,
  reviewedExtra: 119,
  branch: 64,
  assistant: 80,
  initiative: 75,
  tip: 36,
  ahead: 109,
  cherry: 61,
  pr: 34,
  dirty: 51,
  life: 41,
  nextread: 79,
  kind: 47,
  verdict: 186,
  actions: 0,
};

test("every column floor is at least its header label plus the cell's padding", () => {
  for (const [i, col] of page.CHART_COLUMNS.entries()) {
    assert.ok(
      page.COL_MIN[i] >= HEADER_NEEDS[col.id],
      `${col.id} (${JSON.stringify(col.label)}): floor ${page.COL_MIN[i]} is under the measured ${HEADER_NEEDS[col.id]}`,
    );
  }
  // The four the audit named, by name, so a rename cannot quietly drop one from the check above.
  for (const id of ["assistant", "ahead", "nextread", "verdict"]) {
    const at = page.CHART_COLUMNS.findIndex((c) => c.id === id);
    assert.ok(at >= 0, `${id} is still a column`);
    assert.ok(page.COL_MIN[at] >= HEADER_NEEDS[id], `${id} keeps its header's width`);
  }
});

test("the header's ? sits on the first label, only when a legend can be opened", () => {
  const help = (name) => `<button type="button" class="chart-help" data-chart-help="${name}"`;
  const html = page.chartHeaderHtml(false, "kind-repo");
  assert.ok(html.startsWith(`<th data-col-id="name"`), "the first shown column is the table's first header");
  assert.ok(html.includes(help("kind-repo")), "the ? is drawn for the project that asked for it");
  assert.equal((html.match(/data-chart-help=/g) || []).length, 1, "one ? per table");
  assert.ok(html.includes(`data-col-id="ahead"`), "the header still carries every column");
  assert.doesNotMatch(page.chartHeaderHtml(true), /data-chart-help=/, "no legend, no ?: the Assistant pane passes no name");
});

// ---- 2: the fit and the plan, in the page's own bodies ----------------------------------------------
const context = {
  Math,
  Number,
  WeakSet,
  Set,
  JSON,
  document: { createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }) },
  localStorage: { getItem: () => null, setItem() {} },
  requestAnimationFrame: (fn) => fn(),
  CHART_COLUMNS: page.CHART_COLUMNS,
  COL_MIN: page.COL_MIN,
  COL_GIVE: page.CHART_COLUMNS.map((c) => c.give),
  WT_COLS: page.CHART_COLUMNS.length,
  shownColumns: () => page.CHART_COLUMNS.map((_, i) => i),
  $: () => null,
};
vm.createContext(context);
vm.runInContext(columns, context);
const floorSum = page.COL_MIN.reduce((a, b) => a + b, 0);
const allCols = page.CHART_COLUMNS.map((_, i) => i);

test("the card pays for the floors: total is the card, and the plan never dips under a floor", () => {
  const box = floorSum + 300;
  const fit = context.fitTarget({ clientWidth: box, parentElement: { classList: { contains: (c) => c === "wt-scroll" }, clientWidth: box } }, allCols);
  assert.deepEqual({ box: fit.box, total: fit.total, scroll: fit.scroll }, { box, total: box, scroll: false });
  // Naturals far above every floor: the plan must still end at the card's width with every column at or above its floor.
  const plan = context.columnPlan(page.COL_MIN.map((n) => n + 400), fit.total, allCols);
  assert.equal(Math.round(plan.reduce((a, b) => a + b, 0)), box, "the columns add up to the card");
  plan.forEach((w, p) => assert.ok(w >= page.COL_MIN[p] - 1, `${page.CHART_COLUMNS[p].id}: ${w} < floor ${page.COL_MIN[p]}`));
});

test("the card cannot pay: the table is the floors' sum and the wrapper scrolls", () => {
  const box = 1324;
  const fit = context.fitTarget({ clientWidth: box, parentElement: { classList: { contains: (c) => c === "wt-scroll" }, clientWidth: box } }, allCols);
  assert.equal(fit.scroll, true);
  assert.equal(fit.total, floorSum, "the table is laid out at exactly the sum of the floors");
  assert.ok(floorSum > box, "which is wider than the card, so there is a scrollbar to reach the rest");
  // The live path bypasses columnPlan in the scroller and writes the floors themselves (fitColumns); this holds the
  // same promise for the plan: with the total at the floors' sum, nothing may end under its own floor.
  const plan = context.columnPlan(page.COL_MIN.map((n) => n + 400), fit.total, allCols);
  assert.ok(Math.abs(plan.reduce((a, b) => a + b, 0) - fit.total) <= 1, "the plan lands on the table's width");
  plan.forEach((w, p) => assert.ok(w >= page.COL_MIN[p] - 0.5, `${page.CHART_COLUMNS[p].id}: ${w} < floor ${page.COL_MIN[p]}`));
});

// ---- 3: the ? panel carries the same three groups as the strip --------------------------------------
const legendRegion = sliceRegion(projects, "the legend");
const helpRegion = sliceRegion(projects, "the header's ?");
const helpApi = new Function(
  "esc",
  "document",
  `${legendRegion}\n${helpRegion}; return { legendGroupsHtml, chartHelpHtml, chartHelpButtonHtml };`,
)(esc, { addEventListener() {} });

test("the header's panel carries the strip's three groups, and a button that says what it opens", () => {
  const pop = helpApi.chartHelpHtml("kind-repo");
  assert.equal((pop.match(/<div class="legend-group">/g) || []).length, 3, "three topic headings");
  for (const heading of ["liveness evidence", "the kind column", "folding"]) assert.ok(pop.includes(heading), `keeps ${heading}`);
  assert.match(pop, /data-chart-help-pop="kind-repo"/);
  assert.match(pop, /data-chart-help-close="kind-repo"/);
  const btn = helpApi.chartHelpButtonHtml("kind-repo");
  assert.match(btn, /aria-expanded="false"/);
  assert.match(btn, /aria-label="what the chart's marks mean"/);
  assert.equal((btn.match(/<button/g) || []).length, 1);
});

// ---- 4: the verdict chip's marker is a fixed item, never the part the ellipsis takes -----------------
// The browser half is tools/verify-board-header.mjs and docs/reports/verdict-floor-2026-12-06/verify.mjs (the chip
// at 1, 2, 5, 12 and 99 commits). What can be pinned without a browser is the LAYOUT DECISION: the words are the one
// flex item that may shrink and ellipsize, and the marker is `flex 0 0 auto`, so no count can push it out of the
// chip. A later edit that puts the chip back to one inline-block line re-creates the defect silently - the words
// would still fit and only the marker would vanish - which is why this reads the sheet and the markup rather than
// trusting the numbers.
const mergeJs = lf("../public/board/merge.js");
const sheet = lf("../public/board-table.css");

test("the UNMERGED chip wraps its words and keeps the roll-up marker as a fixed sibling", () => {
  const region = sliceRegion(mergeJs, "merge control");
  assert.match(region, /function wordsHtml\(html\) \{\s*return `<span class="badge-words">\$\{html\}<\/span>`;/, "the chip's words are the badge-words span");
  assert.match(region, /\$\{wordsHtml\(text\)\}<span class="merge-glyph"/, "the words span is followed by the marker, never the other way round");
  assert.match(sheet, /td\.verdict \.badge\.merge-start \{[^}]*display: inline-flex;/, "the pressable chip is a flex row");
  assert.match(sheet, /\.badge\.merge-start \.badge-words \{[^}]*min-width: 0;[^}]*overflow: hidden;/, "the words are the item that shrinks");
  assert.match(sheet, /\.merge-glyph \{[^}]*flex: 0 0 auto;/, "the marker never shrinks");
});
