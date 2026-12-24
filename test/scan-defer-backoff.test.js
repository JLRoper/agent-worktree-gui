import assert from "node:assert/strict";
import test from "node:test";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";

// A scheduler with just the seams enqueueDue / deferRow / noteVisible touch. The
// clock is passed in explicitly so the backoff is measured in milliseconds, not
// wall time, and no worker, store or git is started.
function harness(retryMs = 5000) {
  const s = Object.create(Scheduler.prototype);
  s.cfg = { scanDeferRetryMs: retryMs };
  s.lastFast = new Map();
  s.deferUntil = new Map();
  s.stats = {};
  s.visible = new Set();
  s.visibleAt = 0;
  s.visibleSeenAt = new Map();
  s.lastProjectPass = new Map();
  s.store = { rowsFor: () => [{ path: "/w/one" }] };
  s.pool = { isBusy: () => false, canEnqueue: () => true };
  s.projectTier = () => "recent";
  s.intervalFor = () => 30;
  let claims = 0;
  s.scanRow = async () => { claims += 1; };
  const project = { name: "p" };
  s.lastFast.set("p::/w/one", -1000000);
  return { s, project, claims: () => claims };
}

test("a deferred row is parked for the backoff instead of being re-requested every tick", () => {
  const { s, project, claims } = harness();
  s.deferRow("p", "/w/one", 1000);
  assert.equal(s.deferUntil.get("p::/w/one"), 6000);
  assert.equal(s.stats.deferred, 1);

  s.enqueueDue(project, 1001);
  assert.equal(claims(), 0, "the next 1s tick must not re-request the row");
  s.enqueueDue(project, 5999);
  assert.equal(claims(), 0, "still parked just before the deadline");

  s.enqueueDue(project, 6000);
  assert.equal(claims(), 1, "the row is due again once the backoff has elapsed");
  assert.equal(s.deferUntil.has("p::/w/one"), false, "a claimed row is no longer parked");
});

test("the backoff is configurable, and a zero/negative config still enforces a floor", () => {
  const { s, project, claims } = harness(50);
  s.deferRow("p", "/w/one", 1000);
  assert.equal(s.deferUntil.get("p::/w/one"), 1050);
  s.enqueueDue(project, 1049);
  assert.equal(claims(), 0);
  s.enqueueDue(project, 1050);
  assert.equal(claims(), 1);

  const floored = harness(0).s;
  floored.deferRow("p", "/w/one", 1000);
  assert.equal(floored.deferUntil.get("p::/w/one"), 1000 + 5000, "0 cannot restore the 1s storm");
});

test("a project coming on screen clears the backoff so it is read at once", () => {
  const { s, project, claims } = harness();
  s.deferRow("p", "/w/one", 1000);
  s.noteVisible(["p"]);
  assert.equal(s.deferUntil.has("p::/w/one"), false, "visibility must override a pending backoff");
  s.enqueueDue(project, 31000);
  assert.equal(claims(), 1);
});

// ---- the refused FULL read: the park the pass writes must hold the pair, not become a per-tick re-offer ------
//
// The measured shape (queue row 1529): a fast read lands, its verdict is stale, the full read that escalates
// from it is refused at the gate with `retryMs = 1000` and `yielded` (lib/scheduler-lifecycle.js, scanOne), and
// `fullScan`'s catch parks the pair for one second (lib/scheduler-passes.js). `enqueueDue` read that park as
// "released by an expired backoff, due NOW" and skipped the cadence entirely, so the pair that had just been
// read was offered again on EVERY tick - one real read per second - for as long as the gate held the escalation.
//
// The park is a HOLD on a claim. While it is ahead it holds the pair, and when it lapses it releases a claim
// nothing paid (the boot refusal the rule exists for). A claim a read already paid - the fast read that then
// escalated - is held by its own cadence, which is the retry that refusal really asked for.
//
// These cases drive the real Scheduler, the real Store, the real gate refusal and the real due clock, one
// simulated second per tick, with Date.now frozen inside the tick exactly as the panel's own harnesses drive it.
async function at(time, fn) {
  const real = Date.now;
  Date.now = () => time;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

// One row, read at `readAt`, claimed at `readAt`; a permanently busy UI so the gate refuses every heavy read.
function refusedReadHarness(readAt) {
  const project = { name: "alpha", path: "sandbox/alpha", mainBranch: "main", remote: "", tier: "recent" };
  const store = new Store();
  store.ensureProject(project);
  const rowPath = "sandbox/alpha/.worktrees/t0";
  return at(readAt, () => {
    store.putRow(
      project.name,
      { path: rowPath, name: "t0", branch: "b0", head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED", live: true },
      "full",
      { force: true },
    );
    // The row's own read stamp is the second the fast read that escalated was applied. `putRow` stamps it from
    // `new Date()`, which reads the system clock and not the frozen `Date.now` above, so the read's second is
    // written here explicitly. `touch` drops a write whose ONLY change is `scannedAt` (it is not a row change),
    // so the commit date moves with it - the same way test/scan-queue.test.js seeds a row's read second.
    const readIso = new Date(readAt).toISOString();
    store.touch(project.name, rowPath, { scannedAt: readIso, lastCommit: readIso });
    const pool = { isBusy: () => false, canEnqueue: () => true, run: async () => null };
    const s = new Scheduler({
      config: { projects: [project], scanMode: "all", worktreeSeconds: 30, midSeconds: 90, dormantSeconds: 180, fullPassConcurrency: 1 },
      store,
      pool,
      getProjects: () => [project],
      // A request is always waiting, so the gate's quiet window never opens and every heavy read is refused.
      traffic: { hasPending: () => true, quietFor: () => false },
    });
    s.remoteAnswers = async () => ({ heads: new Set(), prs: new Map(), upstreams: new Map(), remoteRefs: null });
    // The dispatch the due clock makes, refused at the gate and parked for the refusal's own retryMs: the one
    // line scanRow's catch runs (lib/scheduler-lifecycle.js:828-831).
    const offers = [];
    s.scanRow = async (proj, row) => {
      offers.push({ key: `${proj.name}::${row.path}`, at: Date.now() });
      s.deferRow(proj.name, row.path, Date.now(), 1000, { touch: false });
    };
    return { s, project, store, offers, rowPath, key: `${project.name}::${rowPath}` };
  });
}

async function ticksFrom(s, project, from, count) {
  for (let i = 1; i <= count; i += 1) {
    const now = from + i * 1000;
    await at(now, async () => {
      s.enqueueDue(project, now);
      await new Promise((resolve) => setImmediate(resolve));
    });
  }
}

test("a refused full read parks the pair for its backoff, not a re-offer on every tick", async () => {
  const t0 = Date.UTC(2026, 11, 24, 20, 0, 0);
  const { s, project, store, offers, rowPath, key } = await refusedReadHarness(t0);
  // The fast read that escalated landed at t0 and claimed the pair: the row's own stamp is that read.
  s.lastFast.set(key, t0);
  assert.equal(Date.parse(store.rowsFor(project.name)[0].scannedAt), t0, "the row's read stamp is the claim's own second");
  // The pass parks the pair: the real fullScan, the real scanOne, the real gate, refusing the escalation.
  await at(t0, () => s.fullScan(project, rowPath, { background: true, heavy: true }));
  assert.equal(offers.length, 0, "nothing was read - the escalation was refused");
  assert.equal(s.deferUntil.get(key), t0 + 1000, "the gate's 1 s retry is the park the pair sits out");

  // TWENTY-NINE TICKS INSIDE ITS 30 s CADENCE: not one offer. At the base the expired 1 s park was read as
  // "due now" and the pair was dispatched on every one of them.
  await ticksFrom(s, project, t0, 29);
  const early = offers.map((o) => `+${((o.at - t0) / 1000).toFixed(1)}s`).join(" ");
  assert.deepEqual(
    offers.map((o) => o.key),
    [],
    `alpha/.worktrees/t0 was offered ${offers.length} more time(s) inside its 30s cadence, at ${early || "n/a"}: the 1s park the refused full read wrote was read as due-now, so the second of quiet it bought was never sat out`,
  );

  // AND THE CADENCE STILL COMES ROUND: one interval after the read, the pair is offered again.
  await ticksFrom(s, project, t0 + 29_000, 1);
  assert.equal(offers.length, 1, "the pair must still be offered when its own cadence elapses: the park is not a mute");
  assert.equal(offers[0].at, t0 + 30_000, "offered exactly one interval after the read it claimed");
});

test("a genuinely due row is still offered, and a parked claim nothing paid is retried on its backoff", async () => {
  const t0 = Date.UTC(2026, 11, 24, 21, 0, 0);
  const { s, project, store, offers } = await refusedReadHarness(t0);
  // A second row the boot refused: claimed at t0, nothing ever read (its own stamp is an hour old).
  const duePath = "sandbox/alpha/.worktrees/due";
  const parkedPath = "sandbox/alpha/.worktrees/parked";
  await at(t0, () => {
    store.putRow(project.name, { path: duePath, name: "due", branch: "b-due", head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED", live: true }, "full", { force: true });
    store.putRow(project.name, { path: parkedPath, name: "parked", branch: "b-parked", head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "…", live: false }, "full", { force: true });
    // The read stamps a read leaves: the due row was read four intervals ago, the parked one an hour ago.
    store.touch(project.name, duePath, { scannedAt: new Date(t0 - 40_000).toISOString(), lastCommit: new Date(t0 - 40_000).toISOString() });
    store.touch(project.name, parkedPath, { scannedAt: new Date(t0 - 3_600_000).toISOString(), lastCommit: new Date(t0 - 3_600_000).toISOString() });
  });

  const first = Date.parse(store.rowsFor(project.name).find((r) => r.path === duePath).scannedAt);
  // A: no park, its cadence long spent - it is due on the first tick, untouched.
  s.lastFast.set(`${project.name}::${duePath}`, first);
  // B: the queue refusal's own 5 s park, with a claim no read ever paid (the boot refusal this rule exists for).
  s.lastFast.set(`${project.name}::${parkedPath}`, t0);
  s.deferRow(project.name, parkedPath, t0);

  await ticksFrom(s, project, t0, 5);
  const timesOf = (suffix) => offers.filter((o) => o.key === `${project.name}::${suffix}`).map((o) => (o.at - t0) / 1000);
  const dueOffers = timesOf(duePath);
  const parkedOffers = timesOf(parkedPath);
  assert.equal(dueOffers[0], 1, `a row whose cadence elapsed is offered on its own tick, got ${dueOffers.join(", ") || "nothing"}`);
  assert.deepEqual(parkedOffers, [5], `the parked row is retried when its own 5s backoff lapses, not before and not never: got ${parkedOffers.join(", ") || "nothing"}`);
});
