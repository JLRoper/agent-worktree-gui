// The scheduler end of the yield: a background scan is admitted through ScanYieldGate, an interactive one is not,
// the cap is enforced through scanOne, and the apply of a row set hands the loop a turn between items. The pool and
// the scan body are stubbed - this is the scheduler's wiring, not git.
import assert from "node:assert/strict";
import test from "node:test";
import { Scheduler } from "../lib/scheduler.js";
import { ScanYieldGate, HEAVY_SCAN_MS, MAX_CONCURRENT_HEAVY } from "../lib/scan-yield.js";
import { createInteractiveTraffic } from "../lib/interactive-traffic.js";
import { Store } from "../lib/store.js";

const PROJECT = { name: "proj", path: "sandbox/x", mainBranch: "main", remote: "", tier: "recent" };

function harness() {
  const store = new Store();
  store.ensureProject(PROJECT);
  store.putRow(PROJECT.name, { path: "sandbox/x/.worktrees/a", name: "a", verdict: "MERGED" }, "fast", { force: true });
  let now = 1_000_000;
  const traffic = createInteractiveTraffic({ now: () => now });
  const gate = new ScanYieldGate({ traffic, now: () => now });
  const pool = { isBusy: () => false, canEnqueue: () => true, inFlight: 0, size: 1 };
  const scheduler = new Scheduler({
    config: { projects: [PROJECT] },
    store,
    pool,
    getProjects: () => [PROJECT],
    traffic,
    scanGate: gate,
  });
  const reads = [];
  scheduler.readRow = async (project, rowPath, depth) => {
    reads.push({ project: project.name, rowPath, depth });
    return store.putRow(
      project.name,
      { path: rowPath, name: rowPath.split("/").pop(), branch: "b", head: "1234567", ahead: 1, behind: 0, dirty: 0, untracked: 0, verdict: "UNMERGED (1 commit)" },
      depth,
    );
  };
  return {
    scheduler,
    store,
    traffic,
    gate,
    reads,
    advance: (ms) => (now += ms),
  };
}

const quiet = (traffic, advance) => {
  traffic.markRequestStart();
  traffic.markRequestEnd();
  advance(200);
};

test("a background heavy scan is deferred while a request is in flight, and runs when the loop is quiet", async () => {
  const { scheduler, traffic, gate, reads, advance } = harness();
  gate.observe(PROJECT.name, HEAVY_SCAN_MS * 3);

  traffic.markRequestStart();
  await assert.rejects(
    scheduler.scanOne(PROJECT, "sandbox/x/.worktrees/a", "fast", null, null, null, null, { background: true, heavy: true, cycle: 1 }),
    (error) => {
      assert.equal(error.code, "SCAN_QUEUE_DEFERRED");
      assert.equal(error.retryMs, 1000, "a yielded row is retried on the next tick, not after the 5 s queue backoff");
      assert.equal(error.yielded, true);
      return true;
    },
  );
  assert.equal(reads.length, 0, "nothing was read while the page was waiting");
  assert.equal(gate.stats().heavyRunning, 0, "a deferred admit holds no slot");

  traffic.markRequestEnd();
  advance(200);
  const row = await scheduler.scanOne(PROJECT, "sandbox/x/.worktrees/a", "fast", null, null, null, null, { background: true, heavy: false, cycle: 2 });
  assert.equal(row.path, "sandbox/x/.worktrees/a");
  assert.equal(reads.length, 1);
  assert.equal(gate.stats().heavyRunning, 0, "the slot is released after the apply");
});

test("an interactive scan bypasses the gate even while a request is in flight", async () => {
  const { scheduler, traffic, gate, reads } = harness();
  gate.observe(PROJECT.name, HEAVY_SCAN_MS * 3);
  traffic.markRequestStart();
  const row = await scheduler.scanOne(PROJECT, "sandbox/x/.worktrees/a", "full");
  assert.equal(row.path, "sandbox/x/.worktrees/a", "the reader's own read is not deferred behind the reader");
  assert.equal(reads.length, 1);
  assert.equal(gate.stats().deferred, 0);
});

test("the cap holds through scanOne and a third heavy background scan is refused, not queued on a promise", async () => {
  const { scheduler, gate, traffic, advance } = harness();
  gate.observe(PROJECT.name, HEAVY_SCAN_MS * 3);
  quiet(traffic, advance);
  const releases = [];
  scheduler.readRow = () => new Promise((resolve) => releases.push(resolve));

  const first = scheduler.scanOne(PROJECT, "sandbox/x/.worktrees/a", "fast", null, null, null, null, { background: true, heavy: true, cycle: 1 });
  const second = scheduler.scanOne(PROJECT, "sandbox/x/.worktrees/a", "fast", null, null, null, null, { background: true, heavy: true, cycle: 1 });
  assert.equal(gate.stats().heavyRunning, MAX_CONCURRENT_HEAVY);

  await assert.rejects(
    scheduler.scanOne(PROJECT, "sandbox/x/.worktrees/a", "fast", null, null, null, null, { background: true, heavy: true, cycle: 1 }),
    (error) => error.code === "SCAN_QUEUE_DEFERRED",
  );
  assert.equal(gate.stats().heavyRunning, MAX_CONCURRENT_HEAVY, "the refused scan never exceeded the cap");
  assert.equal(releases.length, 2, "only the two admitted scans reached the read body");

  for (const release of releases) release({ path: "sandbox/x/.worktrees/a" });
  await Promise.all([first, second]);
  assert.equal(gate.stats().heavyRunning, 0);
});

test("the apply loop yields between rows (a setImmediate tick lands between two applies)", async () => {
  const { scheduler, store, traffic } = harness();
  store.putRow(PROJECT.name, { path: "sandbox/x/.worktrees/b", name: "b", verdict: "MERGED" }, "fast", { force: true });
  traffic.markRequestStart();

  const seen = [];
  let tick = false;
  scheduler.decorate = async () => {};
  store.redecorate = (project, row) => seen.push([row.path, tick]);

  setImmediate(() => {
    tick = true;
  });
  await scheduler.decorateReadRows(PROJECT, [{ path: "sandbox/x/.worktrees/a" }, { path: "sandbox/x/.worktrees/b" }], {});

  assert.deepEqual(seen, [
    ["sandbox/x/.worktrees/a", false],
    ["sandbox/x/.worktrees/b", true],
  ]);
});

test("runApply applies one item at a time and gives a waiting request the turn between items", async () => {
  const { scheduler, traffic } = harness();
  traffic.markRequestStart();
  const order = [];
  let tick = false;
  const first = scheduler.runApply(async () => {
    order.push("a");
    setImmediate(() => {
      tick = true;
    });
  });
  const second = scheduler.runApply(async () => {
    order.push(["b", tick]);
  });
  await Promise.all([first, second]);
  assert.deepEqual(order, ["a", ["b", true]], "the second apply ran after a macrotask turn, not beside the first");
});

test("a background full pass defers as ONE heavy unit, and the floor offers it once per interval, not every tick", async () => {
  const { scheduler, traffic, gate, reads, advance } = harness();
  scheduler.pool.meta = async () => ({ meta: {}, trees: null });
  scheduler.reconcile = async () => ({ ok: true, listed: 0 });
  scheduler.remoteAnswers = async () => ({ heads: new Set(), prs: new Map(), upstreams: new Map(), remoteRefs: null });
  gate.observe(PROJECT.name, HEAVY_SCAN_MS * 3);

  traffic.markRequestStart();
  await scheduler.fullPassProject(PROJECT, { background: true, cycle: 1 });
  assert.equal(reads.length, 0, "the whole pass stood aside, not just its rows");
  assert.equal(gate.stats().heavyRunning, 0, "a deferred pass holds no slot");
  // ONE OFFER PER INTERVAL (lib/scheduler.js floorDue). The refused pass is stamped at the moment it was offered, not
  // reset to 0, so the freshness floor does not put the same project back on the next tick: it is offered again once
  // `passRetrySeconds` has passed. Re-offering it every second is the hot loop that starved the sweep on an
  // all-recent fleet.
  const offered = scheduler.passOfferAt.get(PROJECT.name);
  assert.ok(offered > 0, "the refused pass is stamped at the moment it was offered");
  assert.equal(scheduler.lastProjectPass.get(PROJECT.name), offered, "the pass clock is the offer, not 0");
  assert.equal(scheduler.projectScanDue(PROJECT, offered + 1_000), false, "the floor does not re-offer it on the next tick");
  assert.equal(scheduler.projectScanDue(PROJECT, offered + 6_000), true, "it is offered again once the interval has passed");

  traffic.markRequestEnd();
  advance(200);
  await scheduler.fullPassProject(PROJECT, { background: true, cycle: 2 });
  assert.ok(reads.length > 0, "the quiet tick runs the pass");
  assert.equal(gate.stats().heavyRunning, 0, "the pass releases its slot when it returns");
});

test("the scheduler hands the gate the floor's round, so a wide fleet's claim outlives it and a small fleet's does not", () => {
  // No injected gate: this is the one the Scheduler constructor builds, wired with `roundMs: () => this.floorRoundMs()`.
  const fleetOf = (n) =>
    Array.from({ length: n }, (_, i) => ({ name: `p${i}`, path: `sandbox/p${i}`, mainBranch: "main", remote: "", tier: "recent" }));
  const build = (n) => {
    const projects = fleetOf(n);
    const store = new Store();
    for (const project of projects) store.ensureProject(project);
    const pool = { isBusy: () => false, canEnqueue: () => true, inFlight: 0, size: 1 };
    const scheduler = new Scheduler({ config: { projects, fullPassConcurrency: 2 }, store, pool, getProjects: () => projects });
    scheduler.countTiers(projects); // the tick's own split (scheduler-lifecycle.js), which floorRoundMs reads
    return scheduler;
  };

  // 133 recent projects at 2 offers a tick is 67 ticks, and the measured sweep of floorDue is 66 s - past the base
  // minute, so the claim gets two rounds: 134 s.
  const wide = build(133);
  assert.equal(wide.stats.tierRecent, 133);
  assert.equal(wide.stats.floorSweep, 133, "countTiers hands the tick the list the floor sweeps");
  assert.equal(wide.floorRoundMs(), 67_000);
  assert.equal(wide.scanGate.roundLengthMs(), 67_000, "the gate the constructor built asks the scheduler");
  assert.equal(wide.scanGate.claimLifetimeMs(), 134_000);

  // Six projects at 2 an offer is 3 ticks, and the floor's own 5 s offer interval makes the real sweep 5 s. Two rounds
  // is 10 s, shorter than the base, so a small fleet pays exactly the minute it always paid.
  const small = build(6);
  assert.equal(small.floorRoundMs(), 5_000);
  assert.equal(small.scanGate.claimLifetimeMs(), 60_000);
});

test("a due heavy row stands aside for one tick and is parked for the next one, not stamped as read", async () => {
  const { scheduler, store, traffic, gate, reads } = harness();
  gate.observe(PROJECT.name, HEAVY_SCAN_MS * 3);
  traffic.markRequestStart();
  const key = `${PROJECT.name}::sandbox/x/.worktrees/a`;
  scheduler.lastFast.set(key, 0);

  scheduler.enqueueDue(PROJECT, Date.now());
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(reads.length, 0, "the traffic hold kept the read off the queue");
  const parked = scheduler.deferUntil.get(key);
  assert.ok(parked, "the row is parked so the 1 s tick does not hammer the gate");
  assert.ok(parked >= Date.now() && parked <= Date.now() + 2500, `the park is one tick, got ${parked - Date.now()} ms`);
  assert.equal(scheduler.stats.deferred, 1);
  assert.equal(gate.stats().deferred, 1);
});
