// The heavy-scan admission gate, on a synthetic clock and a fake traffic signal: what defers, what runs, the cap,
// and the aging rule that keeps a busy UI from starving the board. No scheduler, pool or git is involved.
import assert from "node:assert/strict";
import test from "node:test";
import {
  ADMIT_QUIET_MS,
  AGED_CLAIM_ROUNDS,
  AGED_PRIORITY_MAX_MS,
  HEAVY_SCAN_MS,
  MAX_CONCURRENT_HEAVY,
  MAX_DEFERS,
  ScanYieldGate,
} from "../lib/scan-yield.js";
import { createInteractiveTraffic } from "../lib/interactive-traffic.js";

function harness({ quiet = true, heavy = true, roundMs = null } = {}) {
  let now = 1_000_000;
  const traffic = createInteractiveTraffic({ now: () => now });
  const gate = new ScanYieldGate({ traffic, now: () => now, roundMs });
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

test("the hold is a clock: MAX_DEFERS seconds of refusal ages the project, however few offers that took", () => {
  const { gate, project, traffic, advance } = harness({ quiet: true });
  traffic.markRequestStart();
  const first = gate.admit(project, { heavy: true, cycle: 1 });
  assert.equal(first.ok, false);
  assert.equal(first.reason, "traffic");
  assert.equal(gate.stats().deferred, 1, "the first refusal starts the hold");
  assert.equal(gate.stats().agedOut, 0);

  // ONE OFFER PER ROUND, NOT ONE PER SECOND. On a wide fleet the floor offers a project once per round and a round is
  // minutes; the rule must be the elapsed hold, not how many offers fit in it.
  advance(MAX_DEFERS * 1000 - 1);
  const inside = gate.admit(project, { heavy: true, cycle: 2 });
  assert.equal(inside.ok, false, "one millisecond short is still inside the hold");
  assert.equal(gate.stats().deferred, 2);

  advance(1);
  const aged = gate.admit(project, { heavy: true, cycle: 3 });
  assert.equal(aged.ok, true, "the aged project bypasses the traffic hold");
  assert.equal(gate.stats().agedOut, 1);
  assert.equal(gate.stats().heavyRunning, 1);
  gate.finish(aged);
});

test("rows of one batch cannot age a project out: the clock does not move inside one tick", () => {
  const { gate, project, traffic, advance } = harness({ quiet: true });
  traffic.markRequestStart();
  // A 30-row full pass offers every row with the scheduler's one tick as its cycle. Time is what ages now, so however
  // many rows one tick offers, the hold cannot expire inside it.
  for (let row = 0; row < MAX_DEFERS * 3; row += 1) gate.admit(project, { heavy: true, cycle: 1 });
  assert.equal(gate.stats().deferred, MAX_DEFERS * 3, "every attempt is still counted in deferred");
  assert.equal(gate.stats().agedOut, 0, "no row of one tick can age the project");
  assert.equal(gate.admit(project, { heavy: true, cycle: 1 }).ok, false);

  advance(MAX_DEFERS * 1000);
  assert.equal(gate.admit(project, { heavy: true, cycle: 2 }).ok, true, "the next tick past the hold ages it");
  assert.equal(gate.stats().agedOut, 1);
});

test("a quiet UI stamps no hold and ages nothing: the clock never starts without a refusal", () => {
  const { gate, project, advance } = harness({ quiet: true });
  for (let cycle = 1; cycle <= 40; cycle += 1) {
    const admission = gate.admit(project, { heavy: true, cycle });
    assert.equal(admission.ok, true, `cycle ${cycle}: a quiet loop admits the scan`);
    gate.finish(admission);
    advance(1000);
  }
  assert.equal(gate.stats().deferred, 0, "nothing was ever refused");
  assert.equal(gate.stats().agedOut, 0, "aging cannot turn a quiet cadence into a mute");
  assert.equal(gate.holdSince.size, 0, "no project carries a hold");
});

test("an admitted run clears the hold, so the next streak is measured from its own first refusal", () => {
  const { gate, project, traffic, advance } = harness({ quiet: true });
  traffic.markRequestStart();
  gate.admit(project, { heavy: true, cycle: 1 });
  advance(MAX_DEFERS * 1000 - 500);
  assert.equal(gate.admit(project, { heavy: true, cycle: 2 }).ok, false);

  traffic.markRequestEnd();
  advance(200);
  const quietNow = gate.admit(project, { heavy: true, cycle: 3 });
  assert.equal(quietNow.ok, true, "the loop went quiet under the hold");
  gate.finish(quietNow);
  assert.equal(gate.stats().agedOut, 0, "it ran because the UI went quiet, not because it aged");

  traffic.markRequestStart();
  const restarted = gate.admit(project, { heavy: true, cycle: 4 });
  assert.equal(restarted.ok, false);
  advance(MAX_DEFERS * 1000 - 1);
  assert.equal(gate.admit(project, { heavy: true, cycle: 5 }).ok, false, "the hold restarted at the new refusal");
  advance(1);
  assert.equal(gate.admit(project, { heavy: true, cycle: 6 }).ok, true);
  assert.equal(gate.stats().agedOut, 1);
});

test("an aged scan is preferred for the next slot without breaking the cap", () => {
  const { gate, project, traffic, advance } = harness({ quiet: true });
  const a = gate.admit(project, { heavy: true, cycle: 1 });
  const b = gate.admit(project, { heavy: true, cycle: 1 });
  assert.equal(a.ok && b.ok, true);

  traffic.markRequestStart();
  gate.admit("other", { heavy: true, cycle: 1 });
  advance(MAX_DEFERS * 1000);
  gate.admit("other", { heavy: true, cycle: 2 });
  assert.equal(gate.aged.has("other"), true, "the held project is aged on the offer past its hold");

  // The other project is aged and waiting for a slot. A younger heavy scan must defer even though its own traffic
  // hold would also defer it; the aged one goes first when a slot frees.
  const younger = gate.admit("young", { heavy: true, cycle: 1 });
  assert.equal(younger.ok, false);

  gate.finish(a);
  const aged = gate.admit("other", { heavy: true, cycle: 3 });
  assert.equal(aged.ok, true);
  assert.equal(gate.stats().heavyRunning, MAX_CONCURRENT_HEAVY, "the cap is still the hard invariant");
  gate.finish(aged);
  gate.finish(b);
});

test("the claim's lifetime is two rounds of the floor, never less than the base minute", () => {
  // A gate that knows no round keeps the base: a probe, or a scheduler wired by a test.
  assert.equal(new ScanYieldGate({ now: () => 0 }).claimLifetimeMs(), AGED_PRIORITY_MAX_MS);
  assert.equal(new ScanYieldGate({ now: () => 0 }).roundLengthMs(), 0);
  // A small fleet's round is seconds, so two rounds is shorter than the minute and the minute stands.
  assert.equal(new ScanYieldGate({ now: () => 0, roundMs: 5_000 }).claimLifetimeMs(), AGED_PRIORITY_MAX_MS);
  // A wide fleet's round is longer than the minute: the claim gets two of them, and the second is the retry when the
  // heavy cap was full at the first offer.
  assert.equal(new ScanYieldGate({ now: () => 0, roundMs: 66_000 }).claimLifetimeMs(), 66_000 * AGED_CLAIM_ROUNDS);
  assert.equal(AGED_CLAIM_ROUNDS, 2);
  // Read at prune time, so a fleet that grows lengthens a claim already written, and the stats carry the arithmetic.
  let round = 20_000;
  const live = new ScanYieldGate({ now: () => 0, roundMs: () => round });
  assert.equal(live.claimLifetimeMs(), AGED_PRIORITY_MAX_MS, "under a 20 s round the minute still wins");
  round = 45_000;
  assert.equal(live.claimLifetimeMs(), 90_000, "a 45 s round gives 90 s");
  assert.equal(live.stats().roundMs, 45_000);
  assert.equal(live.stats().agedClaimMs, 90_000);
});

test("a wide fleet's claim is not pruned before the round that would collect it, and its own offer collects it", () => {
  // The shape this exists for: 133 projects at 2 offers a tick is a 66 s round, so the next offer for a project whose
  // hold expired is one round away. A minute-long claim is pruned five seconds before that offer, on the offer's own
  // pruneAged call, and the project starts its hold over - it never ages out.
  const ROUND = 66_000;
  const { gate, project, traffic, advance } = harness({ quiet: true, roundMs: ROUND });
  assert.equal(gate.claimLifetimeMs(), ROUND * AGED_CLAIM_ROUNDS);

  // Two heavy slots held by scans that started before the page went busy: the cap is what leaves the claim waiting.
  const a = gate.admit("a", { heavy: true, cycle: 1 });
  const b = gate.admit("b", { heavy: true, cycle: 1 });
  assert.equal(a.ok && b.ok, true);
  traffic.markRequestStart();

  // Its first offer: refused by the cap, which starts the hold clock.
  assert.equal(gate.admit(project, { heavy: true, cycle: 2 }).reason, "cap");
  // Its NEXT offer, one round later: the hold has expired, so the claim is written - and the cap still refuses it.
  advance(ROUND);
  const aged = gate.admit(project, { heavy: true, cycle: 3 });
  assert.equal(aged.ok, false);
  assert.equal(aged.reason, "cap");
  assert.equal(gate.aged.has(project), true, "the claim is written at the offer past its hold");

  // A minute and one second after the claim: past the old fixed minute, and a heavy admit of another project calls
  // pruneAged. Under the constant this deleted the claim; the claim outlives the round now.
  advance(61_000);
  gate.admit("other", { heavy: true, cycle: 4 });
  assert.equal(gate.aged.has(project), true, "an admit one minute on does not prune a claim sized to the round");
  assert.equal(gate.stats().agedOut, 0);

  // Its own collecting offer, one round after the claim, with one slot freed: the claim is honoured, the project is
  // read, and the aged slot is released.
  gate.finish(a);
  advance(ROUND - 61_000);
  const collected = gate.admit(project, { heavy: true, cycle: 5 });
  assert.equal(collected.ok, true, "the aged claim bypasses the traffic hold on its own offer");
  assert.equal(gate.stats().agedOut, 1);
  assert.equal(gate.aged.has(project), false);
  assert.equal(gate.agedWaiting.size, 0);
  gate.finish(collected);
  gate.finish(b);
});

test("a small fleet pays the base minute, so a forgotten claim still expires promptly", () => {
  // The other direction: a fleet whose round is five seconds must NOT be charged a wide fleet's two rounds. Its claim
  // lifetime is the base minute, exactly what the constant was before this relationship existed.
  const { gate, project, traffic, advance } = harness({ quiet: true, roundMs: 5_000 });
  assert.equal(gate.claimLifetimeMs(), AGED_PRIORITY_MAX_MS);

  const a = gate.admit("a", { heavy: true, cycle: 1 });
  const b = gate.admit("b", { heavy: true, cycle: 1 });
  traffic.markRequestStart();
  gate.admit(project, { heavy: true, cycle: 2 });
  advance(10_000);
  assert.equal(gate.admit(project, { heavy: true, cycle: 3 }).reason, "cap", "the claim waits for a slot");
  assert.equal(gate.aged.has(project), true);

  // The project never offers again (dropped, renamed, its repo removed). A minute and a second on, any heavy admit
  // prunes the claim, so it cannot hold the priority lane against the rest of the fleet.
  advance(61_000);
  gate.admit("other", { heavy: true, cycle: 4 });
  assert.equal(gate.aged.has(project), false, "a stale claim dies at the minute on a small fleet");
  assert.equal(gate.agedWaiting.size, 0);
  assert.equal(gate.holdSince.has(project), false, "its hold is cleared with the claim");
  assert.equal(gate.stats().agedOut, 0);
  gate.finish(a);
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
  assert.equal(stats.roundMs, 0, "a gate with no round reports none");
  assert.equal(stats.agedClaimMs, AGED_PRIORITY_MAX_MS, "and the base minute is the whole claim lifetime");
});
