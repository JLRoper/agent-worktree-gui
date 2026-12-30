// EVERY HOLD, NOT ONLY THE WARNED ONES (queue row 1661): the sampler's `onHold` reaches the finder from the hold floor
// up, carries the monotonic instants the gap covers, and leaves the stall count and the one-second warning exactly as
// they were. A clock jump and a system suspend are not holds and must not reach the finder - the loop never ran in one
// and was never held in the other.
import assert from "node:assert/strict";
import test from "node:test";
import { createLoopLag } from "../lib/loop-lag.js";

// A virtual clock with a SEPARATE monotonic reading, so a wall-clock jump can be simulated: `advanceWall` moves the wall
// clock only, `advance` moves both.
function fakeClocks() {
  let wall = 100_000;
  let mono = 0;
  const queue = [];
  return {
    now: () => wall,
    mono: () => mono,
    setTimer: (fn, ms) => {
      const id = { fn, at: wall + ms, cancelled: false };
      queue.push(id);
      return id;
    },
    clearTimer: (id) => {
      id.cancelled = true;
    },
    advance(ms) {
      wall += ms;
      mono += ms;
    },
    advanceWallOnly(ms) {
      wall += ms;
    },
    runDue() {
      let progressed = true;
      while (progressed) {
        progressed = false;
        for (const id of [...queue]) {
          if (!id.cancelled && id.at <= wall) {
            id.cancelled = true;
            id.fn();
            progressed = true;
          }
        }
      }
    },
  };
}

function harness({ warnMs = 1000, holdMs = 500, sampleMs = 250 } = {}) {
  const clocks = fakeClocks();
  const holds = [];
  const stalls = [];
  const pauses = [];
  let cpuUs = 0;
  let processUs = 0;
  const lag = createLoopLag({
    warnMs,
    holdMs,
    sampleMs,
    onHold: (e) => holds.push(e),
    onStall: (s) => stalls.push(s),
    onPause: (p) => pauses.push(p),
    now: clocks.now,
    mono: clocks.mono,
    setTimer: clocks.setTimer,
    clearTimer: clocks.clearTimer,
    cpuUsage: () => ({ user: cpuUs, system: 0 }),
    processCpuUsage: () => ({ user: processUs, system: 0 }),
    uptime: () => clocks.now(),
    getActivity: () => "idle",
  });
  return {
    clocks,
    lag,
    holds,
    stalls,
    pauses,
    burn(ms) {
      cpuUs += ms * 1000;
      processUs += ms * 1000;
    },
  };
}

test("a 500 ms hold reaches onHold below the one-second stall warning, with the monotonic window it covers", () => {
  const { clocks, lag, holds, stalls, burn } = harness({ warnMs: 1000, holdMs: 500 });
  lag.start();
  clocks.advance(250);
  clocks.runDue(); // a tick on time
  burn(500);
  clocks.advance(750); // the tick due at 1250 fires at 1750
  clocks.runDue();
  assert.equal(stalls.length, 0, "500 ms is under the stall warning and is not counted as one");
  assert.equal(holds.length, 1);
  const hold = holds[0];
  assert.equal(hold.ms, 500);
  assert.equal(hold.kind, "loop-pause");
  assert.equal(hold.monoStart, 500, "the instant the tick was due: the loop was not running from here");
  assert.equal(hold.monoEnd, 1_000, "the instant it actually ran");
  assert.ok(hold.cpuMs >= 400, "the CPU evidence rides with the hold");
  assert.equal("holds" in lag.stats(), false, "the sampler's stats say nothing about holds; the finder does");
  assert.equal(lag.stats().stalls, 0);
  lag.stop();
});

test("a hold under the floor reaches nothing at all", () => {
  const { clocks, lag, holds, stalls, burn } = harness({ warnMs: 1000, holdMs: 500 });
  lag.start();
  clocks.advance(250);
  clocks.runDue();
  burn(150);
  clocks.advance(400); // 250 ms late: under the floor
  clocks.runDue();
  assert.equal(holds.length, 0);
  assert.equal(stalls.length, 0);
  lag.stop();
});

test("a warning-level stall still reaches both onStall and onHold, once each", () => {
  const { clocks, lag, holds, stalls, burn } = harness({ warnMs: 1000, holdMs: 500 });
  lag.start();
  clocks.advance(250);
  clocks.runDue();
  burn(2500);
  clocks.advance(2750);
  clocks.runDue();
  assert.equal(stalls.length, 1);
  assert.equal(holds.length, 1);
  assert.equal(holds[0].ms, stalls[0].ms);
  assert.equal(lag.stats().stalls, 1);
  lag.stop();
});

test("a wall-clock jump is not a hold: the wall moved, the monotonic clock did not", () => {
  const { clocks, lag, holds, pauses } = harness({ warnMs: 1000, holdMs: 500 });
  lag.start();
  clocks.advance(250);
  clocks.runDue();
  clocks.advanceWallOnly(5_000); // the wall clock leapt; the monotonic clock did not move
  clocks.runDue();
  assert.equal(holds.length, 0, "a clock adjustment is not the loop being held");
  assert.equal(pauses.length, 1);
  assert.equal(pauses[0].kind, "clock-jump");
  lag.stop();
});

test("a system suspend is not a hold, and is still kept out of the stall count", () => {
  const { clocks, lag, holds, stalls, pauses } = harness({ warnMs: 1000, holdMs: 500 });
  lag.start();
  clocks.advance(250);
  clocks.runDue();
  clocks.advance(20_000); // nothing burned CPU on this thread and nothing else in the process worked
  clocks.runDue();
  assert.equal(pauses.length, 1);
  assert.equal(pauses[0].kind, "system-sleep");
  assert.equal(holds.length, 0, "the machine slept; the loop was never held");
  assert.equal(stalls.length, 0);
  assert.equal(lag.stats().systemSleeps, 1);
  lag.stop();
});
