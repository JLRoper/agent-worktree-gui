// A submitted turn's own page is put in front of the reader - the book and the arithmetic, with no page under it.
//
// The browser half is tools/verify-turn-submit-reveal.mjs (a real panel, a real press, both scrollers measured). This
// is its seam-free half: the two rules that decide WHERE the scroller goes and WHETHER a pin is still armed are pure
// functions in public/turns.js, so they are read out of the shipped file and driven here with rectangles.
//
//   turnViewNext   the pin's book: arm on a press, stand on the reader's wheel or pointer, a line for another thread
//                  changes nothing, and a pin that outlived its run is dropped (the fence, not the rule).
//   turnViewDelta  how far the scroller moves for the turn to be inside it: 0 when it already is (a reader looking at
//                  the card is not jolted), the foot to the bottom edge when the turn is below, the head to the top
//                  edge when it is above, and - in `tail` mode, one streamed line at a time - the foot kept in view.
//
// Why it matters: the shipped reveal (public/core/turn-fold.js) writes the card's PAGE and the shipped console pin
// writes the console's own box, and neither of them moves the scroller the group of five turns stands in. A write of
// two pixels too many is a page that jumps under a reader who was already looking at it; a write missing is the
// reported defect - the answer streaming above or below the fold.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const turnsSrc = page("public/turns.js");
const appSrc = page("public/app.js");

function grab(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `public/turns.js still carries ${name}()`);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is still a top-level function`);
  return src.slice(start, end + 3);
}

const code = [
  "const TURN_VIEW_MARGIN = 8;",
  "const TURN_VIEW_MAX_MS = 120000;",
  grab(turnsSrc, "turnViewNext"),
  grab(turnsSrc, "turnViewDelta"),
].join("\n");
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(`${code}\nthis.next = turnViewNext; this.delta = turnViewDelta; this.MARGIN = TURN_VIEW_MARGIN; this.MAX = TURN_VIEW_MAX_MS;`, sandbox);
const { next, delta, MARGIN, MAX } = sandbox;

const VIEW = { top: 0, bottom: 900 };
const rect = (top, bottom) => ({ top, bottom });

test("the pin is armed on a press, on its own thread and turn", () => {
  const pin = next({ on: false, thread: null, turnId: "", at: 0 }, "arm", { thread: "t1", turnId: "turn9", now: 1000 });
  assert.equal(pin.on, true);
  assert.equal(pin.thread, "t1");
  assert.equal(pin.turnId, "turn9");
  assert.equal(pin.at, 1000);
});

test("the reader's own wheel or pointer stands it down, and the thread is kept for the record", () => {
  const armed = next({ on: false }, "arm", { thread: "t1", turnId: "turn9", now: 1000 });
  const stood = next(armed, "stand", { now: 1500 });
  assert.equal(stood.on, false);
  assert.equal(stood.turnId, "");
  assert.equal(stood.thread, "t1");
  // Standing down a pin that was never armed is not an error and arms nothing.
  const idle = next({ on: false, thread: null, turnId: "", at: 0 }, "stand", { now: 2000 });
  assert.equal(idle.on, false);
});

test("a line for another thread never moves this pin", () => {
  const armed = next({ on: false }, "arm", { thread: "t1", turnId: "turn9", now: 1000 });
  const other = next(armed, "line", { thread: "t2", now: 1200 });
  assert.equal(other.on, true);
  assert.equal(other.thread, "t1");
  assert.equal(other.turnId, "turn9");
  assert.equal(other.at, 1000);
});

test("a pin that outlived its run is dropped, so an abandoned card cannot be pinned for ever", () => {
  const armed = next({ on: false }, "arm", { thread: "t1", turnId: "turn9", now: 1000 });
  const inside = next(armed, "line", { thread: "t1", now: 1000 + MAX - 1 });
  assert.equal(inside.on, true);
  const expired = next(armed, "line", { thread: "t1", now: 1000 + MAX + 1 });
  assert.equal(expired.on, false);
  assert.equal(expired.turnId, "");
});

test("a turn already inside the scroller is not written to", () => {
  assert.equal(delta(VIEW, rect(300, 420)), 0);
  // …and the margin counts as inside: a turn exactly on both edges is in front of the reader.
  assert.equal(delta(VIEW, rect(MARGIN, VIEW.bottom - MARGIN)), 0);
});

test("a turn below the scroller comes up by the least that shows all of it", () => {
  // 120px turn, 200px below the bottom edge: its foot to the bottom margin.
  assert.equal(delta(VIEW, rect(1000, 1120)), 1120 - (900 - MARGIN));
  // A turn taller than the scroller cannot fit; its head is the end that says WHICH turn.
  assert.equal(delta(VIEW, rect(1000, 2200)), 1000 - MARGIN);
});

test("a turn above the scroller comes down by its head", () => {
  assert.equal(delta(VIEW, rect(-300, -180)), -300 - MARGIN);
  // One that is only just clipped above the margin moves by the margin, not by its whole height.
  assert.equal(delta(VIEW, rect(4, 120)), 4 - MARGIN);
});

test("tail mode keeps the streaming foot in view and never fights a turn already streaming on screen", () => {
  // The foot past the bottom edge: exactly the px it hangs over.
  assert.equal(delta(VIEW, rect(600, 960), { tail: true }), 960 - (900 - MARGIN));
  // Inside: nothing.
  assert.equal(delta(VIEW, rect(600, 880), { tail: true }), 0);
  // A tall turn whose head is above and whose foot is on screen is NOT pulled back: the reader is watching the output.
  assert.equal(delta(VIEW, rect(-400, 880), { tail: true }), 0);
  // Wholly above the scroller, with the pin still armed (only a panel write gets there): the head comes back.
  assert.equal(delta(VIEW, rect(-300, -180), { tail: true }), -300 - MARGIN);
});

test("the margin is honoured in both directions", () => {
  assert.equal(MARGIN, 8);
  assert.equal(delta(VIEW, rect(0, 120)), -MARGIN);
  assert.equal(delta(VIEW, rect(780, 900)), 900 - (900 - MARGIN));
});

test("the submit wires the module's one reveal and arms its pin, and both names are page globals", () => {
  // `focusNewTurn` is the landing every reply takes (public/board/replies.js calls it with the new turn's id): one
  // reveal of the page, one write on the outer scroller, one pin armed for the lines that follow.
  //
  // ROW 968: the reader's own send passes keepDocument, and BOTH of those are page writers, so neither runs on it -
  // that is asserted here so a later edit cannot quietly put the page back under the reader's press.
  const start = appSrc.indexOf("function focusNewTurn(");
  assert.ok(start >= 0, "public/app.js still carries focusNewTurn()");
  const end = appSrc.indexOf("\n}\n", start);
  const body = appSrc.slice(start, end);
  assert.match(body, /wtTurnFold\.reveal\(state, thread, conv\.turns, turnId\)/, "the page is the fold book's reveal");
  assert.match(body, /if \(landedCard && !keepDocument\) \{/, "a reader's own send stands the page reveal down");
  assert.match(body, /revealTurnInView\(turnId, \{ card: landedCard \}\)/, "the outer scroller is moved by the one reveal");
  assert.match(body, /armTurnView\(thread, turnId\)/, "the pin is armed for the turn's streaming output");
  assert.match(body, /const pane = keepDocument \? followTailBodyFor\(thread\) : null;/, "the composer correction is scoped to a pane body");
  // Both are top-level `function`s: the page is one global scope, and app.js calls them by bare name.
  for (const name of ["revealTurnInView", "armTurnView", "turnScrollerOf", "followPinnedTurn"]) {
    assert.ok(turnsSrc.includes(`function ${name}(`), `public/turns.js declares ${name}() at the top level`);
  }
  // The pin is asked on every recorded line, from the one function recordJobLine calls for a turn.
  const peek = grab(turnsSrc, "refreshTurnPeek");
  assert.match(peek, /followPinnedTurn\(turn\)/, "a line re-seats the pin");
});
