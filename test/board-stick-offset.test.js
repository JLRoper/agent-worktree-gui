// The chart's header pins at a MEASURED offset, and the card's head is what it is measured from.
//
// The defect this file sits under (row 1059): `thead th` carried `top: 57px`, and the card's head above it is
// taller than that at the reader's width, so the header was pushed DOWN into the chart - over the first worktree
// row, the row the reader is about to press. The value is not a number any more: public/board/columns.js
// `applyStickOffset` measures the card's head and the top bar and writes `--thead-stick-top`, in the coordinate
// space of the scrollport the header actually sticks in. This pins the three decisions a later edit could undo:
//
//   1. THE CSS READS THE VARIABLE, and no constant has crept back into the rule.
//   2. THE TWO SCROLLPORTS GET THE TWO RIGHT ANSWERS: while the chart scrolls inside its own card the wrapper's
//      top IS the head's bottom, so the offset is 0; on the page it is the top bar plus the head's real height.
//   3. THE OFFSET NEVER PUSHES THE HEADER BELOW ITS OWN PLACE IN THE LAYOUT (the min()), and the head is what the
//      card carries: `--head1-h` and `--proj-head-h` are the measured heights, not guesses.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const lf = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const columns = lf("../public/board/columns.js");
const css = lf("../public/board-table.css");

function block(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `${selector} has a top-level block in public/board-table.css`);
  return match[1];
}

test("the header's offset is the measured variable, and no 57px constant is left in the rule", () => {
  const th = block("thead th");
  assert.match(th, /top:\s*var\(--thead-stick-top,\s*0px\)/, "thead th reads --thead-stick-top");
  assert.doesNotMatch(th, /top:\s*57px/, "the magic 57px is gone");
  assert.match(th, /position:\s*sticky/, "the header is still sticky");
});

test("the card's head pins under the top bar, and not while the chart scrolls inside its own card", () => {
  assert.match(
    block("#projects section.project > .project-head"),
    /position:\s*sticky/,
    "the board's card head pins (scoped: the assistant rail draws the same card shape in its own scroller)",
  );
  assert.match(
    block("#projects section.project > .project-head:first-child"),
    /top:\s*var\(--board-top/,
    "the title line pins under the measured top bar",
  );
  assert.match(
    block("#projects section.project > .project-head.meta-line"),
    /top:\s*calc\(var\(--board-top[^)]*\)\s*\+\s*var\(--head1-h/,
    "the meta line rides under the title line by its measured height",
  );
  assert.match(
    block("#projects section.project:has(> .wt-scroll.is-scroll) > .project-head"),
    /position:\s*static/,
    "a pinned head would cover the chart's own scroller, so it does not pin there",
  );
});

test("main is not a scroll container: a scrollport that never scrolls makes sticky inert", () => {
  const main = block("main");
  assert.doesNotMatch(main, /overflow/, "main carries no overflow, so the page is the scrollport");
  assert.match(block("#projects section.project > .wt-scroll.is-scroll"), /overflow-x:\s*auto/, "the card scrolls sideways itself");
});

// ---- the measurement itself, driven over a geometry stub ------------------------------------------
const page = {
  CHART_COLUMNS: [{ id: "name", give: 1 }],
  COL_MIN: [77],
};
const root = { style: styleBag(), getBoundingClientRect: () => ({ top: 0 }) };
const bar = { isConnected: true, getBoundingClientRect: () => ({ height: 88, bottom: 88 }) };

function styleBag() {
  const vars = new Map();
  return {
    getPropertyValue: (k) => vars.get(k) || "",
    setProperty: (k, v) => vars.set(k, v),
  };
}

function head(height) {
  return { getBoundingClientRect: () => ({ height }) };
}

function tableFor({ inWrap, tableTop, heads }) {
  const sec = {
    style: styleBag(),
    querySelectorAll: () => heads,
    querySelector: () => null,
  };
  const wrapper = { classList: { contains: () => inWrap }, getBoundingClientRect: () => ({ top: 0 }), style: styleBag() };
  const main = { parentElement: root };
  const table = {
    isConnected: true,
    style: styleBag(),
    parentElement: wrapper,
    closest: () => sec,
    getBoundingClientRect: () => ({ top: tableTop }),
  };
  wrapper.parentElement = main;
  return { table, sec, wrapper };
}

function context() {
  const sandbox = {
    Math,
    Number,
    Set,
    JSON,
    WeakSet,
    parseFloat,
    document: {
      documentElement: root,
      querySelector: (sel) => (sel === ".topbar" ? bar : null),
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
    },
    window: { scrollY: 0, scrollTo() {} },
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: (fn) => fn(),
    getComputedStyle: () => ({ overflowX: "visible", overflowY: "visible", borderTopWidth: "0px" }),
    CHART_COLUMNS: page.CHART_COLUMNS,
    COL_MIN: page.COL_MIN,
    COL_GIVE: [1],
    WT_COLS: 1,
    shownColumns: () => [0],
    $: () => null,
  };
  vm.createContext(sandbox);
  vm.runInContext(columns, sandbox);
  return sandbox;
}

test("inside the card's own scroller the offset is 0, and the card carries its measured head", () => {
  const sandbox = context();
  const { table, sec } = tableFor({ inWrap: true, tableTop: 860, heads: [head(81), head(61)] });
  // The wrapper is the scrollport: its overflow is auto, everything above it is visible.
  const realGet = sandbox.getComputedStyle;
  sandbox.getComputedStyle = (el) => ({ ...realGet(el), overflowX: el === table.parentElement ? "auto" : "visible", overflowY: el === table.parentElement ? "auto" : "visible" });
  sandbox.applyStickOffset(table);
  assert.equal(table.style.getPropertyValue("--thead-stick-top"), "0px", "the wrapper's top is the head's bottom");
  assert.equal(sec.style.getPropertyValue("--proj-head-h"), "142.0px", "the card says how tall its head is");
  assert.equal(sec.style.getPropertyValue("--head1-h"), "81.0px", "the title line's own height is separate");
  assert.equal(sandbox.document.documentElement.style.getPropertyValue("--board-top"), "88px", "the top bar's height is page-wide");
});

test("on the page the offset is the top bar plus the head, capped so it never lands below its own place", () => {
  const sandbox = context();
  const tall = tableFor({ inWrap: false, tableTop: 716, heads: [head(81), head(61)] });
  sandbox.applyStickOffset(tall.table);
  assert.equal(tall.table.style.getPropertyValue("--thead-stick-top"), "230px", "88 + 142, rounded: the header sits under the pinned head");

  const short = tableFor({ inWrap: false, tableTop: 120, heads: [head(81), head(61)] });
  sandbox.applyStickOffset(short.table);
  assert.equal(short.table.style.getPropertyValue("--thead-stick-top"), "120px", "min(): a header is never pushed below its layout place");
});

test("the head and the page's heights are what the CSS is told, never a constant", () => {
  assert.match(columns, /Math\.min\(barH \+ headH, natural\)/, "the offset is the bar plus the head, capped by the layout");
  assert.match(columns, /setProperty\("--head1-h"/, "the title line's height is written");
  assert.match(columns, /setProperty\("--proj-head-h"/, "the whole head's height is written");
  assert.match(columns, /setProperty\("--board-top"/, "the top bar's height is written");
  assert.match(columns, /applyFitMode\(table, fit\);\n[\s\S]{0,400}applyStickOffset\(table, stick\);/, "the fit is where the offset is refreshed, from the numbers its pass read");
  assert.doesNotMatch(columns, /^const stickObs = new ResizeObserver/m, "no observer at load: the page's vm harnesses have none");
});
