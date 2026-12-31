// THE COMPOSER'S GROWTH PATH NEVER WRITES THE PAGE (queue row 1752).
//
// THE SYMPTOM. With the assistant panel docked right and a thread open, the reader's board crept one step per
// keystroke while the docked panel stood still. Rows 1732 and 1736 chased it through `growReplyBox` and through the
// docked rail, and the reader's report survived both. Row 1752 measured the three things that were left - a
// per-keystroke state write that repaints the board, the anchor's keep-the-reader's-place pass, and a
// scroll-into-view - and none of them fires while typing: the board's lists take 0 childList records per key, the
// six containers the anchor observes take 0 resize entries, and no element on the page moves.
//
// WHAT IS PINNED HERE, and why it is a rule and not a case. `growReplyBox` used to end with
// `window.scrollBy(0, r.bottom - room)` for a composer the PAGE carries: one page scroll per growth key, forever,
// for a box that had already been allowed to sit past the room. The write is gone, and the box is now capped at the
// room under its own top - allowed to SHRINK to it - so its foot is inside `innerHeight - 14` at every key and
// nothing, neither the app nor the browser's own caret reveal, has a reason to scroll the page for it. A composer is
// brought into view when it takes focus, which is a gesture the reader made once; typing is not a reason to move the
// board.
//
// The page's own functions are run over a context small enough to see (the pattern console-input-path.test.js uses):
// `window.scrollBy` throws if anything in the growth path calls it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").split(String.fromCharCode(13)).join("");
const app = page("public/app.js");

// One top-level function from a classic script, by name.
function grab(src, name) {
  const m = new RegExp(`(?:^|\\n)function ${name}\\(`).exec(src);
  assert.ok(m, `the page carries ${name}()`);
  const start = m.index + (m[0].startsWith("\n") ? 1 : 0);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return src.slice(start, end + 3);
}

const GROW = grab(app, "growReplyBox");

// 1. THE SOURCE RULE. No page writer of any kind may live in the growth path. A guard that makes a write "rare" is
// what row 1732 shipped and what the reader still felt; this is the absence of the write, so it cannot come back by
// a new condition being right.
test("(1) growReplyBox carries no page writer: no scrollBy, scrollTo, scrollIntoView or programmaticScroll", () => {
  for (const call of ["window.scrollBy", "window.scrollTo", "scrollIntoView", "programmaticScroll", "scrollTop"]) {
    assert.ok(!GROW.includes(call), `growReplyBox must not carry ${call}() - the page is not the composer's to move`);
  }
});

// 2. THE HEIGHT RULE, measured on the one number the function hands the autosize: the room under the box's OWN top.
//    `window.innerHeight - 14 - top`. A box low in the window gets a small room - even smaller than the height it
//    already draws, which is the deliberate shrink: a foot inside the room is what keeps the page still.
function growRun({ innerHeight = 864, top = 700, height = 79, pageCarries = true } = {}) {
  const calls = [];
  const box = {
    tagName: "TEXTAREA",
    id: "",
    dataset: {},
    getBoundingClientRect: () => ({ top, bottom: top + height, height }),
  };
  const ctx = {
    window: {
      innerHeight,
      scrollBy: (...a) => {
        throw new Error(`the growth path wrote the page: window.scrollBy(${JSON.stringify(a)})`);
      },
      scrollTo: (...a) => {
        throw new Error(`the growth path wrote the page: window.scrollTo(${JSON.stringify(a)})`);
      },
    },
    document: { activeElement: box },
    pageScrollRevealsBox: () => pageCarries,
    growBoxToDraft: (b, maxLines, len, room) => calls.push({ box: b, maxLines, len, room }),
    cardBodyOf: () => null,
    followTailEvent: () => {},
    REPLY_MAX_LINES: 8,
    SPAWN_MAX_LINES: 5,
  };
  vm.createContext(ctx);
  vm.runInContext(`${GROW}\n`, ctx);
  ctx.growReplyBox(box);
  return { calls, box };
}

test("(2) the autosize is capped at the room under the box's own top, and the page is never written", () => {
  const { calls } = growRun({ innerHeight: 864, top: 700, height: 79 });
  assert.equal(calls.length, 1, "the autosize ran once");
  assert.equal(calls[0].room, 150, "the room is innerHeight - 14 - top: 864 - 14 - 700");
});

test("(3) a box hugging the bottom SHRINKS to the room instead of keeping its height and moving the page", () => {
  // The old floor was `Math.max(height, room - top)`, so a 120px box at top 800 got 120 and its foot sat 105px past
  // the room for as long as the reader typed. It gets 50 now: the box comes to the room.
  const { calls } = growRun({ innerHeight: 864, top: 800, height: 120 });
  assert.equal(calls[0].room, 50, "864 - 14 - 800");
  assert.ok(calls[0].room < 120, "the room is under the drawn height: the box shrinks rather than the page moving");
});

test("(4) a box the page does not carry, and that is inside the room, is left to its own scroller: no room cap", () => {
  const { calls } = growRun({ pageCarries: false, top: 700, height: 79 });
  assert.equal(calls[0].room, null, "a pane, a float or a fixed card keeps the growth its own body has room for");
});

test("(4b) a box whose foot is ALREADY past the room is capped even when its ancestor scroller owns it", () => {
  // The exhausted-scroller hole: `.job-body` at its max cannot reveal the caret, so the engine scrolls the page. The
  // box comes to the room instead - a box the page does not carry, foot 60px past the room, gets 19px of room.
  const { calls } = growRun({ pageCarries: false, top: 831, height: 79, innerHeight: 864 });
  assert.equal(calls[0].room, 19, "864 - 14 - 831: the room under its own top, under its own rows floor");
});

test("(5) a box that is not the focused one is still sized, and still writes nothing", () => {
  const { calls } = growRun({ top: 700 });
  assert.equal(calls.length, 1);
  // and the page's own writer is absent from the schedule path too
  const schedule = grab(app, "scheduleGrowBox");
  assert.ok(!schedule.includes("window.scrollBy"), "the frame scheduler carries no page write either");
});

// 6. THE ROOM WINS OVER THE BOX'S OWN `rows` FLOOR. This is the hole that survived row 1732's guard: a composer with
//    19px of room left and a two-row minimum drew at its minimum, so its foot sat 31px past `innerHeight - 14` and the
//    ENGINE scrolled the page to reveal the caret - one step per growth key, with no JS write to catch it. The drawn
//    height is the room now, sliver or not.
const BOX_TO_DRAFT = grab(app, "growBoxToDraft");
const METRICS = grab(app, "growMetrics");

function draftRun({ room }) {
  const box = {
    tagName: "TEXTAREA",
    dataset: {},
    style: { height: "", overflowY: "", minHeight: "" },
    clientHeight: 79,
    scrollHeight: 220,
    getAttribute: (n) => (n === "rows" ? "2" : null),
  };
  const ctx = {
    window: { innerHeight: 864 },
    getComputedStyle: () => ({
      lineHeight: "18px",
      borderTopWidth: "1px",
      borderBottomWidth: "1px",
      paddingTop: "8px",
      paddingBottom: "8px",
    }),
    readBox: () => "the reader types",
    document: { activeElement: null },
    __box: box,
  };
  vm.createContext(ctx);
  vm.runInContext(`let boxGrowMetrics = new WeakMap();\n${METRICS}\n${BOX_TO_DRAFT}\n`, ctx);
  ctx.growBoxToDraft(box, 8, 15, room);
  return box;
}

test("(6) a room smaller than the box's own rows floor is drawn, not overruled: the box cannot push the page", () => {
  const sliver = draftRun({ room: 19 });
  assert.equal(sliver.style.height, "19px", "the drawn height is the room, under the two-row floor (2*18 + 18 chrome = 54)");
  assert.equal(sliver.style.minHeight, "19px", "the sheet's own min-height: 79px is written over, or the height is ignored");
  assert.equal(sliver.style.overflowY, "auto", "its text scrolls inside it, so the caret is revealed without moving the page");
});

test("(7) a room larger than the floor still respects the minimum and the growth", () => {
  const roomy = draftRun({ room: 150 });
  assert.equal(roomy.style.height, "150px", "220px of content in 150px of room: the room, not the content");
  assert.equal(roomy.style.minHeight, "", "the sheet's own floor is back when the room can hold it");
  const fitting = draftRun({ room: 40 });
  assert.equal(fitting.style.height, "40px", "40 is under the 54px floor: the room still wins");
  assert.equal(fitting.style.minHeight, "40px", "and so does the floor write");
});
