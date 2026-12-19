// THE RE-ASK LANDS IN THE FLOAT, NOT ON THE BOARD.
//
// The defect this pins (queue row 1245): pressing Re-ask on an expired clarify card whose thread is an ASSISTANT's
// opens the assistant rail - and, in the same press, walked the project list towards the end of the page. Measured on
// the reader's own board at 1440x900: 13 `Element.scrollIntoView` calls, page 4582 -> 7104 px in 3.6 s, the document
// never shrinking (the rebuild's clamp to the new maximum never fired). The calls came from the re-ask landing's
// watchdog: `clarifyHistoryReaskLand`'s tick found the turn inside the rail, and `scrollIntoView({block:"center"})`
// moved EVERY scrollable ancestor - including the page, because `#assistant` is `position: sticky` in the document.
// Each 150 ms pass re-issued the call from wherever the page had just landed, so one press travelled the board.
//
// The rail's own chat pane is the only thing a landing inside it may move. When that pane has no scroll room (its
// content exactly fits - measured: scrollHeight 537, clientHeight 536), the browser reaches past it and scrolls the
// page instead, which is the walk. So the page must never be an ancestor the landing can reach.
//
// Everything below runs the SHIPPED code: `clarifyLandInto` is sliced out of public/clarify-history.js and driven
// against a small model of the two surfaces (a pane that scrolls, a pane that does not, and a board card with no pane).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const PAGE = await readFile(new URL("../public/clarify-history.js", import.meta.url), "utf8");
const SOURCE = PAGE.replace(/\r\n/g, "\n");
const LAND = sliceBetween(
  SOURCE,
  "function clarifyLandInto(target, thread) {",
  "// Where the question itself lives now.",
);

// The model: a target with a box, an ancestor walk to the rail, and a recorder on the one call that must never happen.
function box({ top, height }) {
  return { top, height };
}

function makeTarget({ rect, pane = null, ancestors = [], insideRail = true }) {
  const calls = [];
  const target = {
    _rect: rect,
    _pane: pane,
    _ancestors: ancestors,
    scrollIntoView: (opts) => calls.push(opts),
    getBoundingClientRect() {
      return { top: this._rect.top, height: this._rect.height, bottom: this._rect.top + this._rect.height };
    },
    closest(sel) {
      return insideRail && sel === "#assistant" ? { id: "assistant" } : null;
    },
    parentElement: ancestors.length ? ancestors[0] : null,
  };
  for (let i = 0; i < ancestors.length - 1; i += 1) ancestors[i].parentElement = ancestors[i + 1];
  return { target, calls };
}

function makePane({ top = 100, height = 600, scrollTop = 0, scrollHeight = 2000, clientHeight = 600 }) {
  const pane = {
    scrollTop,
    scrollHeight,
    clientHeight,
    _rect: { top, height },
    getBoundingClientRect() {
      return { top: this._rect.top, height: this._rect.height, bottom: this._rect.top + this._rect.height };
    },
  };
  return pane;
}

// The slice, wired to the two globals it asks by name. `setScroll` is the panel's own writer (board/console-rows.js),
// and `followTailBodyFor` is board/conversation.js's "the card's own scrollport for this thread" - it answers null on
// the board, which is what keeps a board landing exactly as it was.
function load({ pane = null, setScroll }) {
  const written = [];
  const set = setScroll || ((el, top) => written.push({ el, top }));
  const fn = new Function("followTailBodyFor", "setScroll", `${LAND}\nreturn clarifyLandInto;`)(() => pane, set);
  return { fn, written };
}

test("an assistant's turn is landed by writing the rail's own pane, never the page", () => {
  const pane = makePane({ top: 339, height: 536, scrollTop: 100, scrollHeight: 2000, clientHeight: 536 });
  const { target, calls } = makeTarget({ rect: box({ top: 900, height: 84 }), pane });
  const { fn, written } = load({ pane });
  assert.equal(fn(target, "panel-assistant-2-r5"), true);
  assert.equal(calls.length, 0, "scrollIntoView must not run for a target inside the rail");
  assert.equal(written.length, 1, "the pane is written once");
  const want = Math.round(100 + (942 - (339 + 268))); // the turn's centre, less the pane's centre
  assert.equal(written[0].top, want, `the pane moves by the least scroll that centres the turn (${want})`);
  assert.equal(written[0].el, pane);
});

test("a pane with no scroll room (content exactly fits) writes nothing - and does not fall through to the page", () => {
  // The measured shape of the defect: scrollHeight 537, clientHeight 536, so the browser has nowhere to go inside the
  // rail and scrolled the PAGE instead, once per 150 ms tick.
  const pane = makePane({ top: 339, height: 536, scrollTop: 0, scrollHeight: 537, clientHeight: 536 });
  const { target, calls } = makeTarget({ rect: box({ top: 619, height: 84 }), pane });
  const { fn, written } = load({ pane });
  assert.equal(fn(target, "panel-assistant-2-r5"), true);
  assert.equal(written.length, 0, "a pane that cannot scroll is left alone");
  assert.equal(calls.length, 0, "and the page is still never touched");
});

test("a clamped landing stops at the pane's own maximum, never past it", () => {
  const pane = makePane({ top: 0, height: 200, scrollTop: 0, scrollHeight: 400, clientHeight: 200 });
  const { target } = makeTarget({ rect: box({ top: 5000, height: 84 }), pane });
  const { fn, written } = load({ pane });
  fn(target, "panel-assistant-3");
  assert.equal(written[0].top, 200, "the write is the pane's max (scrollHeight - clientHeight)");
});

test("a target already inside the pane's box is left where it is", () => {
  const pane = makePane({ top: 100, height: 600, scrollTop: 40, scrollHeight: 900, clientHeight: 600 });
  const { target, calls } = makeTarget({ rect: box({ top: 380, height: 40 }), pane }); // centre 400 == pane centre
  const { fn, written } = load({ pane });
  assert.equal(fn(target, "panel-assistant-5"), true);
  assert.equal(written.length, 0);
  assert.equal(calls.length, 0);
});

test("a BOARD card keeps the landing it had: scrollIntoView, centred and smooth", () => {
  const { target, calls } = makeTarget({ rect: box({ top: 700, height: 120 }), pane: null, insideRail: false });
  const { fn } = load({ pane: null });
  assert.equal(fn(target, "wtgui-some-worker-thread"), false);
  assert.deepEqual(calls, [{ block: "center", behavior: "smooth" }]);
});

test("when the card carries no scrollport, a scrollable ancestor inside the rail is the pane", () => {
  // `followTailBodyFor` answers only for a card body the panel drew as a scrollport. A landing inside the rail with no
  // such body must still move something inside the rail rather than reach for the page.
  const scroller = makePane({ top: 200, height: 400, scrollTop: 20, scrollHeight: 1200, clientHeight: 400 });
  const { target, calls } = makeTarget({ rect: box({ top: 800, height: 60 }), pane: null, ancestors: [{ scrollHeight: 10, clientHeight: 400 }, scroller] });
  const { fn, written } = load({ pane: null });
  assert.equal(fn(target, "panel-assistant-2-r5"), true);
  assert.equal(written.length, 1);
  assert.equal(written[0].el, scroller);
  assert.equal(calls.length, 0, "the page never answers for a rail target");
});

// ---- the source guard: the landings have no path of their own to the browser's scroll ----------------------------
test("neither landing calls scrollIntoView directly - only the helper does, and only for the board", () => {
  const land = sliceBetween(SOURCE, "function clarifyHistoryLand(entry, thread) {", "// The card is painted by the panel a frame or two");
  const reaskLand = sliceBetween(SOURCE, "function clarifyHistoryReaskLand(thread, job = null) {", "// ---- place and size, remembered");
  for (const [name, body] of [
    ["clarifyHistoryLand", land],
    ["clarifyHistoryReaskLand", reaskLand],
  ]) {
    assert.equal(/\bscrollIntoView\s*\(/.test(body), false, `${name} must route its scroll through clarifyLandInto`);
    assert.match(body, /clarifyLandInto\(/, `${name} lands through the one helper`);
  }
  // The helper itself reaches the page exactly once, in the branch that is NOT inside the rail.
  assert.equal((LAND.match(/scrollIntoView\s*\(/g) || []).length, 1);
  assert.match(LAND, /if \(!rail\) \{[\s\S]*?scrollIntoView\(\{ block: "center", behavior: "smooth" \}\);/);
});
