// THE CLOSED-INTERVAL BOOK (queue row 1661): what a hold asks of lib/sync-timing.js. A hold is detected by a timer that
// fires after the blocking work has returned, so the phase that held the loop has already CLOSED by then - the answer
// has to come from the intervals, never from what is open now. These tests pin the four things the finder depends on:
// a phase leaves an interval whatever its duration, the window names the phase open at the start, the coverage is a
// UNION (a nested phase is not counted twice), and a mark is a point with no span.
import assert from "node:assert/strict";
import test from "node:test";
import { createSyncTiming } from "../lib/sync-timing.js";

function clocked() {
  let t = 0;
  return {
    now: () => t,
    advance(ms) {
      t += ms;
    },
    at: () => t,
  };
}

test("a phase leaves a closed interval even under the slow-phase threshold, so a later hold can find it", () => {
  const clock = clocked();
  const timing = createSyncTiming({ thresholdMs: 250, now: clock.now, wallNow: () => 0 });
  clock.advance(1_000);
  timing.measure("snapshot construction", () => clock.advance(40));
  assert.equal(timing.stats().count, 0, "forty milliseconds is not a slow phase and is not in the log");
  const w = timing.window(1_000, 1_100);
  assert.equal(w.openAtStart, "snapshot construction");
  assert.equal(w.covered, true);
  assert.equal(w.coverageMs, 40);
  assert.deepEqual(w.overlapping.map((o) => o.phase), ["snapshot construction"]);
});

test("a hold that BEGAN inside a phase and ran on after it ended is named at its start and partly covered", () => {
  const clock = clocked();
  const timing = createSyncTiming({ thresholdMs: 250, now: clock.now, wallNow: () => 0 });
  clock.advance(1_000);
  timing.measure("snapshot serialization", () => clock.advance(100));
  // The hold starts 20 ms into the phase and lasts 600 ms; the phase covered only the first 80 ms of it.
  const w = timing.window(1_020, 1_620);
  assert.equal(w.openAtStart, "snapshot serialization");
  assert.equal(w.coverageMs, 80);
  assert.equal(w.covered, true);
});

test("a hold that began BEFORE any phase opened has no open phase, and the phase that ran inside it is reported", () => {
  const clock = clocked();
  const timing = createSyncTiming({ thresholdMs: 250, now: clock.now, wallNow: () => 0 });
  clock.advance(1_000);
  timing.measure("response JSON.stringify", () => clock.advance(40));
  const w = timing.window(900, 1_100);
  assert.equal(w.openAtStart, null);
  assert.equal(w.covered, true);
  assert.deepEqual(w.overlapping.map((o) => o.phase), ["response JSON.stringify"]);
  assert.equal(w.overlapping[0].overlapMs, 40);
});

test("nested phases cover a window ONCE, not once per phase", () => {
  const clock = clocked();
  const timing = createSyncTiming({ thresholdMs: 250, now: clock.now, wallNow: () => 0 });
  clock.advance(1_000);
  timing.measure("outer", () => {
    clock.advance(50);
    timing.measure("inner", () => clock.advance(100));
    clock.advance(50);
  });
  // outer spans 1000..1200, inner 1050..1150. The union inside 1000..1200 is 200 ms, not 300.
  const w = timing.window(1_000, 1_200);
  assert.equal(w.coverageMs, 200);
  assert.equal(w.openAtStart, "outer");
  assert.deepEqual(w.overlapping.map((o) => o.phase).sort(), ["inner", "outer"]);
});

test("the interval book is bounded, and the newest interval survives the bound", () => {
  const clock = clocked();
  const timing = createSyncTiming({ thresholdMs: 1_000, now: clock.now, wallNow: () => 0, intervalsKept: 3 });
  for (let i = 0; i < 10; i += 1) {
    clock.advance(100);
    timing.measure(`phase-${i}`, () => clock.advance(1));
  }
  assert.equal(timing.stats().intervals, 3);
  const w = timing.window(clock.at() - 50, clock.at());
  assert.deepEqual(w.overlapping.map((o) => o.phase), ["phase-9"]);
});

test("a phase measured by note() has milliseconds but NO interval: nobody said when it began", () => {
  const clock = clocked();
  const timing = createSyncTiming({ thresholdMs: 100, now: clock.now, wallNow: () => 0 });
  clock.advance(500);
  timing.note("snapshot core", 900);
  assert.equal(timing.stats().byPhase["snapshot core"].maxMs, 900);
  const w = timing.window(0, 10_000);
  assert.equal(w.covered, false);
  assert.equal(w.openAtStart, null);
});

test("marks are points: newest first, bounded, and only the ones at or before the instant", () => {
  const clock = clocked();
  const timing = createSyncTiming({ now: clock.now, wallNow: () => 0, marksKept: 4 });
  clock.advance(100);
  timing.mark("collision sweep");
  clock.advance(100);
  timing.mark("route GET /api/state");
  clock.advance(100);
  timing.mark("route POST /api/queue");
  const marks = timing.marksBefore(clock.at(), 2);
  assert.deepEqual(marks.map((m) => m.label), ["route POST /api/queue", "route GET /api/state"]);
  assert.equal(marks[0].beforeMs, 0);
  assert.equal(marks[1].beforeMs, 100);
  // An instant between two marks sees only the earlier one.
  const earlier = timing.marksBefore(150, 5);
  assert.deepEqual(earlier.map((m) => m.label), ["collision sweep"]);
  // The ring is bounded.
  timing.mark("a");
  timing.mark("b");
  timing.mark("c");
  assert.equal(timing.marksBefore(clock.at(), 99).length, 4);
});
