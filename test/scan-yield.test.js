// The heavy-scan admission gate, on a synthetic clock and a fake traffic signal: what defers, what runs, the cap,
// and the aging rule that keeps a busy UI from starving the board. No scheduler, pool or git is involved.
import assert from "node:assert/strict";
import test from "node:test";
import {
  ADMIT_QUIET_MS,
  HEAVY_SCAN_MS,
  MAX_CONCURRENT_HEAVY,
  MAX_DEFERS,
  ScanYieldGate,
} from "../lib/scan-yield.js";
import { createInteractiveTraffic } from "../lib/interactive-traffic.js";

function harness({ quiet = true, heavy = true } = {}) {
  let now = 1_000_000;
  const traffic = createInteractiveTraffic({ now: () => now });
  const gate = new ScanYieldGate({ traffic, now: () => now });
  const project = "big";
  if (heavy) gate.observe(project, HEAVY_SCAN_MS);
  if (!quiet) {
    traffic.markRequestStart();
  } else {
    traffic.markRequestStart();
    traffic.markRequestEnd();
    now += 200;
  }
  return { gate, traffic, project, now: () => now, advance: (ms) => (now += ms) };
}

test("a heavy scan defers while a request is in flight and runs once the loop is quiet", () => {
  const { gate, traffic, project, advance } = harness({ quiet: true });
  assert.equal(gate.isHeavy(project), true);
  assert.equal(gate.isHeavy("small"), false, "a project with no observed cost is not heavy");

  traffic.markRequestStart();
  const pending = gate.admit(project, { heavy: true, cycle: 1 });
  assert.equal(pending.ok, false);
  assert.equal(pending.reason, "traffic");

  traffic.markRequestEnd();
  advance(ADMIT_QUIET_MS - 1);
  const stillWarm = gate.admit(project, { heavy: true, cycle: 2 });
  assert.equal(stillWarm.ok, false, "the quiet window is measured from the last finish");
  assert.equal(stillWarm.reason, "traffic");

  advance(1);
  const admitted = gate.admit(project, { heavy: true, cycle: 3 });
  assert.equal(admitted.ok, true);
  assert.equal(admitted.heavy, true);
  assert.equal(gate.stats().heavyRunning, 1);
  gate.finish(admitted);
  assert.equal(gate.stats().heavyRunning, 0);
  assert.equal(gate.stats().deferred, 2);
});

test("a cheap scan is never deferred and never takes a heavy slot", () => {
  const { gate, traffic } = harness({ quiet: false });
  traffic.markRequestStart();
  const cheap = gate.admit("small", { heavy: false });
  assert.equal(cheap.ok, true);
  assert.equal(cheap.heavy, false);
  assert.equal(gate.stats().heavyRunning, 0);
});

test("the concurrent-heavy cap is never exceeded, and a freed slot admits the waiting scan", () => {
  const { gate, project } = harness({ quiet: true });
  const one = gate.admit(project, { heavy: true, cycle: 1 });
  const two = gate.admit(project, { heavy: true, cycle: 1 });
  assert.equal(one.ok, true);
  assert.equal(two.ok, true);
  assert.equal(gate.stats().heavyRunning, MAX_CONCURRENT_HEAVY);

  const three = gate.admit(project, { heavy: true, cycle: 1 });
  assert.equal(three.ok, false);
  assert.equal(three.reason, "cap");
  assert.equal(gate.stats().heavyRunning, MAX_CONCURRENT_HEAVY, "a deferred admit never increments the cap");
  gate.finish(three);
  assert.equal(gate.stats().heavyRunning, MAX_CONCURRENT_HEAVY, "finishing a refused admission must not free another scan's slot");

  gate.finish(one);
  assert.equal(gate.stats().heavyRunning, MAX_CONCURRENT_HEAVY - 1);
  const after = gate.admit(project, { heavy: true, cycle: 2 });
  assert.equal(after.ok, true);
  assert.equal(gate.stats().heavyRunning, MAX_CONCURRENT_HEAVY);
  gate.finish(two);
  gate.finish(after);
  assert.equal(gate.stats().heavyRunning, 0);
});

test("after MAX_DEFERS the aging rule runs the scan anyway so a permanently busy UI cannot starve it", () => {
  const { gate, project, traffic } = harness({ quiet: true });
  traffic.markRequestStart();
  for (let cycle = 1; cycle <= MAX_DEFERS; cycle += 1) {
    const admission = gate.admit(project, { heavy: true, cycle });
    assert.equal(admission.ok, false, `deferral ${cycle} is still inside the rule`);
  }
  assert.equal(gate.stats().deferred, MAX_DEFERS);
  assert.equal(gate.stats().agedOut, 0, "nothing has been aged OUT yet");

  const aged = gate.admit(project, { heavy: true, cycle: MAX_DEFERS + 1 });
  assert.equal(aged.ok, true, "the aged project bypasses the traffic hold");
  assert.equal(gate.stats().agedOut, 1);
  assert.equal(gate.stats().heavyRunning, 1);
  gate.finish(aged);
});

test("rows of one batch count as one deferral for aging", () => {
  const { gate, project, traffic } = harness({ quiet: true });
  traffic.markRequestStart();
  // A 30-row full pass offers every row with the scheduler's one tick as its cycle; the aging counter must not
  // reach MAX_DEFERS inside that single batch.
  for (let row = 0; row < MAX_DEFERS * 3; row += 1) gate.admit(project, { heavy: true, cycle: 1 });
  const nextTick = gate.admit(project, { heavy: true, cycle: 2 });
  assert.equal(nextTick.ok, false, "still deferred on the next tick: one batch is one deferral");
  assert.equal(gate.stats().deferred, MAX_DEFERS * 3 + 1, "every attempt is still counted in deferred");
});

test("an aged scan is preferred for the next slot without breaking the cap", () => {
  const { gate, project, traffic } = harness({ quiet: true });
  const a = gate.admit(project, { heavy: true, cycle: 1 });
  const b = gate.admit(project, { heavy: true, cycle: 1 });
  assert.equal(a.ok && b.ok, true);

  traffic.markRequestStart();
  for (let cycle = 1; cycle <= MAX_DEFERS; cycle += 1) gate.admit("other", { heavy: true, cycle });
  // The other project is aged and waiting for a slot. A younger heavy scan must defer even though its own traffic
  // hold would also defer it; the aged one goes first when a slot frees.
  const younger = gate.admit("young", { heavy: true, cycle: 1 });
  assert.equal(younger.ok, false);

  gate.finish(a);
  const aged = gate.admit("other", { heavy: true, cycle: MAX_DEFERS + 1 });
  assert.equal(aged.ok, true);
  assert.equal(gate.stats().heavyRunning, MAX_CONCURRENT_HEAVY, "the cap is still the hard invariant");
  gate.finish(aged);
  gate.finish(b);
});

test("the stats carry the documented names and limits", () => {
  const { gate } = harness();
  const stats = gate.stats();
  assert.equal(typeof stats.deferred, "number");
  assert.equal(typeof stats.agedOut, "number");
  assert.equal(typeof stats.heavyRunning, "number");
  assert.equal(stats.maxConcurrentHeavy, MAX_CONCURRENT_HEAVY);
  assert.equal(stats.heavyScanMs, HEAVY_SCAN_MS);
  assert.equal(stats.admitQuietMs, ADMIT_QUIET_MS);
  assert.equal(stats.maxDefers, MAX_DEFERS);
});
