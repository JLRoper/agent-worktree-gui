// The band a search mark has to sit in, and the one fold it has to open: public/core/search-reveal.js.
//
// WHY THIS FILE EXISTS. The walk used to mark the hit and leave the transcript alone, so a match below the card's
// visible area was marked where nobody could read it, and a match inside a folded tool group was marked inside a
// `hidden` body. The rules that fix it are arithmetic over measured rectangles and a decision over a chain of fold
// states - exactly what a unit test can pin without a browser:
//
//   * the mark's CENTRE goes to the centre of the band below the popover, not against an edge;
//   * the scroller's own reach still wins, so a mark near either end is brought into view rather than scrolled past
//     the content the scroller has;
//   * the same mark always asks for the same offset, so a walk down and the same walk back land in the same places;
//   * only the SHUT folds on the path to the match open - never a sibling group, never a second turn.
import assert from "node:assert/strict";
import test from "node:test";
import "../public/core/search-reveal.js";

const { band, target, place, shows, foldsToOpen, enterAction } = globalThis.wtSearchReveal;

// The assistant float at 1440x900: the card's chat body is the scroller, and the fixed popover sits over the top of
// it. These are the numbers the browser gate measures (tools/verify-assistant-search-keys.mjs), kept here so the
// arithmetic is the same shape in both places.
const BOX = { top: 214, bottom: 875, left: 983, right: 1418 };
const POP = { top: 83, bottom: 268, left: 1184, right: 1432 };
const BOX_HEIGHT = BOX.bottom - BOX.top;

const centreOf = (r) => r.top + (r.bottom - r.top) / 2;
const markAt = (centre, height = 14) => ({ top: centre - height / 2, bottom: centre + height / 2, left: 1000, right: 1030 });

test("the band is the scroller, minus the part a fixed popover covers", () => {
  const whole = band({ scroller: BOX });
  assert.equal(whole.top, BOX.top, "with no list on screen the band starts at the scroller's own top");
  assert.equal(whole.bottom, BOX.bottom);
  assert.equal(whole.centre, centreOf(BOX));
  assert.equal(whole.underPopover, false);

  const under = band({ scroller: BOX, popover: POP });
  assert.equal(under.top, POP.bottom, "the popover's bottom edge is the band's top: nothing is placed under the list");
  assert.equal(under.bottom, BOX.bottom);
  assert.equal(under.centre, POP.bottom + (BOX.bottom - POP.bottom) / 2);
  assert.ok(under.height < whole.height, "the listed band is shorter than the whole card");
  assert.equal(under.underPopover, true);
});

test("a popover beside the card, or one that covers it entirely, does not create an impossible band", () => {
  // Another pane's list: same rows, a different column. The card's band is untouched.
  const aside = band({ scroller: BOX, popover: { top: 83, bottom: 268, left: 40, right: 300 } });
  assert.equal(aside.top, BOX.top, "a list that does not overlap the card narrows nothing");
  assert.equal(aside.underPopover, false);
  // A list dragged over the whole card: there is no band BELOW it, so the whole scroller is the honest answer - the
  // mark still comes into view, and the reader who put the list there can move it.
  const covered = band({ scroller: BOX, popover: { top: 100, bottom: 900, left: 900, right: 1432 } });
  assert.equal(covered.top, BOX.top);
  assert.equal(covered.bottom, BOX.bottom, "a fully covered scroller keeps its band rather than collapsing to nothing");
  // A list that ends above the card at all (a closed bar's leftover rect) is not a band either.
  const above = band({ scroller: BOX, popover: { top: 40, bottom: 120, left: 1184, right: 1432 } });
  assert.equal(above.top, BOX.top);
});

test("the mark's centre goes to the band's centre, in the scroller's own coordinates", () => {
  const box = { ...BOX, left: BOX.left, right: BOX.right };
  const scroller = { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
  const b = band({ scroller, popover: POP });
  // A mark low in the card has to travel UP the screen, which is the scroller moving DOWN...
  const low = markAt(700);
  const up = target({ scroller, popover: POP, mark: low, scrollTop: 300, maxScroll: 2000 });
  assert.equal(up.delta, Math.round(centreOf(low) - b.centre), "the travel is the distance between the two centres");
  assert.ok(up.scrollTop > 300, "a mark below the band scrolls the card down until the mark meets the band");
  // ...and the mark's centre is the band's centre once the scroller has moved, to the pixel the offset rounds to.
  const moved = markAt(700 - up.delta);
  assert.ok(Math.abs(centreOf(moved) - b.centre) <= 1, `the mark sits at the band's centre: ${centreOf(moved)} vs ${b.centre}`);
  // A mark above the band's centre moves the card the other way.
  const high = markAt(300);
  const down = target({ scroller, popover: POP, mark: high, scrollTop: 300, maxScroll: 2000 });
  assert.ok(down.scrollTop < 300, "a mark above the band scrolls the card up to it");
  // Idempotent: placing the mark it just placed asks for nothing.
  assert.equal(target({ scroller, popover: POP, mark: moved, scrollTop: up.scrollTop, maxScroll: 2000 }).delta, 0);
});

test("a mark near either end is brought into view, and the scroller's reach still wins", () => {
  const scroller = BOX;
  // The very top of the card: centring it would ask for a negative offset, and 0 is where the content starts.
  const top = target({ scroller, popover: POP, mark: markAt(BOX.top + 4), scrollTop: 120, maxScroll: 2000 });
  assert.equal(top.scrollTop, 0, "a scroller cannot scroll above its content");
  assert.equal(top.clamped, true, "and the answer says it clamped rather than pretending it centred");
  // The very bottom: centring asks past the last line, and maxScroll is the ceiling.
  const bottom = target({ scroller, popover: POP, mark: markAt(BOX.bottom - 4), scrollTop: 0, maxScroll: 90 });
  assert.equal(bottom.scrollTop, 90);
  assert.equal(bottom.clamped, true);
  // No popover: the same mark is centred in the whole card instead, which is Enter's case (the list closes).
  const enter = target({ scroller, popover: null, mark: markAt(700), scrollTop: 0, maxScroll: 2000 });
  assert.equal(enter.band.top, BOX.top, "Enter's band is the card's own top edge");
  assert.equal(enter.delta, Math.round(700 - centreOf(BOX)));
});

test("the same mark asks for the same offset from either direction, so the walk retraces itself", () => {
  const scroller = BOX;
  const centres = [260, 330, 420, 500, 610, 700, 780];
  const offsets = centres.map((c) => target({ scroller, popover: POP, mark: markAt(c), scrollTop: 0, maxScroll: 4000 }).scrollTop);
  const back = [...centres].reverse().map((c) => target({ scroller, popover: POP, mark: markAt(c), scrollTop: 0, maxScroll: 4000 }).scrollTop);
  assert.deepEqual(back, [...offsets].reverse(), "the reverse walk visits the down walk's offsets in reverse order");
  // And the walk is monotone: a mark further down the card never asks for a smaller offset.
  for (let i = 1; i < offsets.length; i += 1) assert.ok(offsets[i] >= offsets[i - 1], `step ${i} went backwards`);
});

test("place() reads a scroller, a popover and a mark, and writes the offset it computed", () => {
  const state = { scrollTop: 120 };
  const scroller = {
    get scrollTop() {
      return state.scrollTop;
    },
    set scrollTop(value) {
      state.scrollTop = value;
    },
    clientHeight: BOX_HEIGHT,
    get scrollHeight() {
      return BOX_HEIGHT + 1200;
    },
    getBoundingClientRect: () => ({ ...BOX }),
  };
  const popover = { hidden: false, getBoundingClientRect: () => ({ ...POP }) };
  const mark = { getBoundingClientRect: () => markAt(700) };
  const out = place(scroller, popover, mark);
  assert.ok(out, "the three nodes were measurable");
  assert.equal(out.band.top, POP.bottom, "the listed band starts under the popover");
  assert.equal(scroller.scrollTop, out.scrollTop, "and the scroller is actually moved");
  // A hidden popover is no popover: the band is the whole card.
  const again = place(scroller, { hidden: true, getBoundingClientRect: () => ({ ...POP }) }, mark);
  assert.equal(again.band.top, BOX.top, "a hidden list does not narrow the band");
  // Stubs that cannot measure are refused rather than thrown at.
  assert.equal(place(null, popover, mark), null);
  assert.equal(place(scroller, popover, null), null);
  assert.equal(place({}, popover, mark), null, "a scroller with no geometry is not a measurement");
});

test("shows() is the reader's question: is the mark's centre inside the band?", () => {
  const state = { scrollTop: 0 };
  const scroller = {
    get scrollTop() {
      return state.scrollTop;
    },
    set scrollTop(value) {
      state.scrollTop = value;
    },
    clientHeight: BOX_HEIGHT,
    get scrollHeight() {
      return BOX_HEIGHT + 2000;
    },
    getBoundingClientRect: () => ({ ...BOX }),
  };
  const popover = { hidden: false, getBoundingClientRect: () => ({ ...POP }) };
  // A mark that follows the scroller the way a real row does.
  const rowAt = (centre) => ({ getBoundingClientRect: () => markAt(centre - state.scrollTop) });
  assert.equal(shows(scroller, popover, rowAt(200)), false, "under the popover is not in the band");
  assert.equal(shows(scroller, popover, rowAt(600)), true, "the middle of the listed band is");
  const mark = rowAt(890);
  assert.equal(shows(scroller, popover, mark), false, "hanging over the card's bottom edge is not in the band");
  place(scroller, popover, mark);
  assert.equal(shows(scroller, popover, mark), true, "and after place() the same mark is inside it");
});

test("only the shut folds on the path to the match open - never a sibling", () => {
  // The path from the turn to a match inside a folded call row whose code box is folded too: two shut folds, in the
  // order the page presses them (the outer row's head first, which opens the box inside it in the same press).
  const nested = foldsToOpen([
    { kind: "group", key: "turn|g1", open: false },
    { kind: "box", key: "turn|g1|0", open: false },
  ]);
  assert.deepEqual(
    nested.map((f) => f.key),
    ["turn|g1", "turn|g1|0"],
    "both shut folds on the path are named, outermost first",
  );
  // One shut fold: only it. An already open group above it is not a press.
  const one = foldsToOpen([
    { kind: "group", key: "turn|g2", open: true },
    { kind: "call", key: "turn|g2|3", open: false },
  ]);
  assert.equal(one.length, 1);
  assert.equal(one[0].key, "turn|g2|3");
  assert.equal(one[0].kind, "call");
  // Nothing shut on the path: no press at all, which is what keeps a step through open rows from touching them.
  assert.deepEqual(foldsToOpen([{ kind: "group", key: "a", open: true }]), []);
  // The chain is the PATH, so no sibling can be in the answer whatever it holds: the answer can only name keys the
  // walk handed in.
  const path = new Set(["turn|g1", "turn|g1|0"]);
  for (const fold of nested) assert.ok(path.has(fold.key), `${fold.key} came from outside the path`);
  // Nothing at all, and a chain with a hole in it, are both empty rather than a throw.
  assert.deepEqual(foldsToOpen(null), []);
  assert.deepEqual(foldsToOpen([null, { open: false }]), [{ kind: "", key: "" }]);
});

test("Enter steps before the walk has moved, and lands after it", () => {
  assert.equal(enterAction({ stepped: false }), "step-forward", "a fresh filter: Enter is the walk's first press");
  assert.equal(enterAction({ stepped: true }), "land", "a walk that has moved: Enter lands on the current row");
  assert.equal(enterAction({}), "step-forward", "the default is the walk's own first press");
});
