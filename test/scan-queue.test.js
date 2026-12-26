// The bounded, per-project-coalesced, visibility-prioritised pending scan set.
// These are synthetic jobs: no workers, no git, no store - only the queue's own rules,
// driven by a clock the test controls. The last case drives the REAL Scheduler against this queue over a fleet where
// every project sits inside tierDays, which is the window the scheduler's pass offers are judged in.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ScanQueue, QUEUE_FULL, PROJECT_COALESCED } from "../lib/scan-queue.js";
import { Scheduler } from "../lib/scheduler.js";
import { HEAVY_SCAN_MS } from "../lib/scan-yield.js";
import { Store } from "../lib/store.js";

function job(key, project, priority = 1) {
  return { key, project, priority, task: { key }, resolve: () => {}, reject: () => {} };
}

test("a bounded queue refuses (defers) once it is full, and never drops a queued job", () => {
  const q = new ScanQueue({ maxSize: 2 });
  assert.equal(q.enqueue(job("a", "p1")).ok, true);
  assert.equal(q.enqueue(job("b", "p2")).ok, true);
  const refused = q.enqueue(job("c", "p3"));
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, QUEUE_FULL);
  assert.equal(q.size, 2, "the full queue keeps the two it already accepted");
  assert.deepEqual(q.drain().map((j) => j.key), ["a", "b"]);
  assert.equal(q.stats().refusedFull, 1);
});

test("per-project coalescing keeps at most maxPerProject pending from any one project", () => {
  const q = new ScanQueue({ maxSize: 10, maxPerProject: 2 });
  assert.equal(q.enqueue(job("r1", "alpha")).ok, true);
  assert.equal(q.enqueue(job("r2", "alpha")).ok, true);
  const refused = q.enqueue(job("r3", "alpha"));
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, PROJECT_COALESCED, "the third row of one project is deferred, not lost");
  assert.equal(q.enqueue(job("r4", "beta")).ok, true, "another project still has room");
  assert.equal(q.size, 3);
  assert.equal(q.pendingFor("alpha"), 2);
  assert.equal(q.stats().refusedCoalesced, 1);
});

test("a reserved job (a project's meta) keeps its own slot when the rows have filled the cap", () => {
  const q = new ScanQueue({ maxSize: 10, maxPerProject: 2 });
  assert.equal(q.enqueue(job("r1", "alpha")).ok, true);
  assert.equal(q.enqueue(job("r2", "alpha")).ok, true);
  const meta = { key: "meta::alpha", project: "alpha", priority: 0, reserved: true, task: {}, resolve: () => {}, reject: () => {} };
  assert.equal(q.enqueue(meta).ok, true, "the meta is admitted over the row cap");
  assert.equal(q.size, 3);
  assert.equal(q.enqueue(job("r3", "alpha")).ok, false, "a third ROW is still coalesced");
  assert.equal(q.stats().refusedCoalesced, 1);

  // The global bound is not lifted by the exemption: a full queue still defers, reserved or not.
  const full = new ScanQueue({ maxSize: 2 });
  assert.equal(full.enqueue(job("a", "p1")).ok, true);
  assert.equal(full.enqueue(job("b", "p2")).ok, true);
  assert.equal(full.enqueue({ ...meta, key: "meta::beta", project: "beta" }).reason, QUEUE_FULL);
});

test("visible projects (priority 0) dispatch before hidden ones", () => {
  let t = 0;
  const q = new ScanQueue({ maxSize: 10, maxPerProject: 10, now: () => t });
  q.enqueue(job("hidden", "h", 1));
  q.enqueue(job("visible", "v", 0));
  assert.equal(q.take().key, "visible");
  assert.equal(q.take().key, "hidden");
  assert.equal(q.take(), null);
});

test("an unseen project cannot starve: aging promotes a long-waiting hidden scan", () => {
  let t = 0;
  // visible always available from v; fairnessWindow forces a hidden one through every 3 visible dispatches.
  const q = new ScanQueue({ maxSize: 10, maxPerProject: 10, starvationMs: 1000, fairnessWindow: 2, now: () => t });
  q.enqueue(job("hidden-old", "h", 1));
  t = 2000; // the hidden scan has now waited past starvationMs
  q.enqueue(job("visible-fresh", "v", 0));
  // aged hidden is now effective priority 0 and older, so it wins on the age tiebreak
  assert.equal(q.take().key, "hidden-old", "a starved project is promoted ahead of fresh visible work");
});

test("fairness window interleaves hidden work even while visible work keeps arriving", () => {
  let t = 0;
  const q = new ScanQueue({ maxSize: 20, maxPerProject: 20, starvationMs: 100000, fairnessWindow: 2, now: () => t });
  const keys = [];
  for (const key of ["h1", "v1", "v2", "v3", "v4", "h2"]) {
    q.enqueue(job(key, key.startsWith("v") ? "v" : "h", key.startsWith("v") ? 0 : 1));
  }
  while (q.size) keys.push(q.take().key);
  // At least one hidden job appears within the first fairnessWindow+1 dispatches.
  assert.ok(keys.indexOf("h1") >= 0, "hidden work is dispatched at all");
  assert.ok(keys.indexOf("h1") <= 3, `hidden work must not starve behind visible work; order was ${keys.join(",")}`);
});

test("drain empties the queue and has() reflects membership", () => {
  const q = new ScanQueue({ maxSize: 5 });
  q.enqueue(job("a", "p1"));
  q.enqueue(job("b", "p2"));
  assert.equal(q.has("a"), true);
  assert.equal(q.has("z"), false);
  const all = q.drain();
  assert.equal(all.length, 2);
  assert.equal(q.size, 0);
  assert.equal(q.take(), null);
});

test("stats report the configuration and refusal counters for diagnostics", () => {
  const q = new ScanQueue({ maxSize: 3, maxPerProject: 1 });
  q.enqueue(job("a", "p1"));
  q.enqueue(job("b", "p1")); // coalesced (p1 already pending)
  q.enqueue(job("c", "p2"));
  q.enqueue(job("d", "p3")); // fills the queue (3 pending)
  q.enqueue(job("e", "p4")); // full
  const s = q.stats();
  assert.equal(s.maxSize, 3);
  assert.equal(s.maxPerProject, 1);
  assert.equal(s.refusedCoalesced, 1);
  assert.equal(s.refusedFull, 1);
  assert.equal(s.size, 3);
});

// ---- the scheduler's own use of this queue, on a fleet where every project sits inside tierDays (queue row 1528) ---
//
// The hottest window in this fleet is the one where NO project is old: the freshness floor then covers every project
// at once, and the tick may start only `fullPassConcurrency` passes a second. The defect these cases pin is a floor
// that re-offered the SAME project on every tick, because a pass the heavy gate refuses resets its stamp to 0, so the
// first project(s) in the list took both slots for ever and the rest of the fleet was never offered at all. The window
// below is six projects with poc-guidelines first and holding the six trees the row measured, and a UI that is busy
// for the whole window, which is the state where every pass is refused at its admission.
const normPath = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// A pool over the REAL ScanQueue: admission is the queue's own rule, a scan settles on the next turn, and every
// enqueue attempt is recorded with the queue's answer. `live: true` makes each read row carry a file edit from five
// seconds ago, which is the signal the scheduler reads as LIVE and the 30 s cadence the row-level duplicate was
// measured in (lib/scheduler-lifecycle.js intervalFor).
function queuePool({ live = false } = {}) {
  return {
    scanQueue: new ScanQueue({ maxSize: 64, maxPerProject: 4 }),
    active: new Map(),
    // THE TICK'S OWN DISPATCHES, which the pool's `active` map does not cover: `enqueueDue` starts each due row with
    // `void this.scanRow(...)`, and that promise outlives its pool leg (the apply, the verdict-stale escalation and the
    // cost observation all run after `pool.active` has emptied). `allRecentFleet` fills this set from `scanRow` so
    // `settled` can wait for the whole dispatch, not only the part the pool can see.
    dispatches: new Set(),
    attempts: [],
    get inFlight() {
      return 0;
    },
    canEnqueue(project = "") {
      return this.scanQueue.size < this.scanQueue.maxSize && this.scanQueue.pendingFor(project) < this.scanQueue.maxPerProject;
    },
    isBusy(wtPath) {
      const key = normPath(wtPath);
      for (const k of this.active.keys()) if (k.startsWith(`${key}::`)) return true;
      return false;
    },
    run(task) {
      const key = `${normPath(task.wtPath)}::${task.depth || "fast"}`;
      if (this.active.has(key)) return this.active.get(key);
      const project = typeof task.project === "string" ? task.project : task.project?.name || "";
      const admission = this.scanQueue.enqueue({ key, project, priority: 1, reserved: Boolean(task.reserved), task });
      this.attempts.push({ project, path: task.wtPath, key, depth: task.depth || "fast", at: Date.now(), ok: admission.ok, reason: admission.reason || "" });
      if (!admission.ok) {
        const err = new Error(`scan deferred (${admission.reason})`);
        err.code = "SCAN_QUEUE_DEFERRED";
        return Promise.reject(err);
      }
      this.scanQueue.take();
      const name = String(task.wtPath).split("/").pop();
      const row = { path: task.wtPath, name, branch: `b-${name}`, head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED" };
      if (live) row.lastEdit = new Date(Date.now() - 5000).toISOString();
      const p = Promise.resolve(row);
      this.active.set(key, p);
      const done = () => this.active.delete(key);
      p.then(done, done);
      return p;
    },
    async meta() {
      return { meta: { remoteRef: "origin/main", hasRemote: true, remoteTip: "abc1234", mainBranch: "main" }, trees: null };
    },
    async locals() {
      return { upstreams: new Map(), remoteRefs: null };
    },
    async rowFacts() {
      return null;
    },
    async list() {
      return [];
    },
  };
}

// ---- the fixture's clock ------------------------------------------------------------------------------------
//
// THE STORE DATES A READ WITH THE HOST CLOCK. `lib/store.js:210` stamps `scannedAt` with `new Date()` on every write,
// so a read this file drives INSIDE a frozen window is still dated by the machine that ran it. Measured on this tree:
// a row seeded for the 2026-12-24T16:00Z window carried `scannedAt` 2026-12-25T18:07:10.219Z, 26.12 hours later, and a
// read the pass made at that window's own second carried the same host date. The scheduler reads that stamp as an AGE
// in two places, and both readings make the host an input to the case:
//   * `dueAfter` (lib/scheduler-lifecycle.js:739) takes `base = read <= from ? read : from`, so a read in the window's
//     past reads as a read in its future and the row's claim is pushed FORWARD instead of pulled back: a row that is
//     four intervals overdue never comes due.
//   * `enqueueDue` (:785) calls a claim PAID when `scannedAt >= claim`, so a claim nothing has read reads as paid, and
//     a parked row waits out its whole cadence instead of the one tick its park asked for.
// Measured both ways on the case at the end of this file, same window and same code, the only difference being where
// the stamp came from: 0 reads, 0 gate refusals and 0 parks on the host's date; 2 reads after the park on the
// fixture's. A test that asserts an age has to own the clock that decides it, and lib/ is not this file's to change,
// so the fixture wraps the one write that rewrites the stamp.
function clockedStore() {
  const store = new Store();
  // The instant a SEEDED read is dated at when the case names one; null means "whatever the clock says at the write",
  // which inside a drive is the tick's own second. `allRecentFleet` sets it around its seed loop and clears it after.
  store.stampAt = null;
  const putRow = store.putRow.bind(store);
  store.putRow = (projectName, row, depth, opts) => {
    const out = putRow(projectName, row, depth, opts);
    if (out) out.scannedAt = new Date(store.stampAt == null ? Date.now() : store.stampAt).toISOString();
    return out;
  };
  // `touch` is NOT wrapped: it keeps what its caller passed, which is how a case overrides the stamp for one row.
  return store;
}

// The fleet: every project recent (that is the window), poc-guidelines first with six trees, the rest with two.
// `liveRows` seeds every row LIVE and has each read report a file edit from five seconds ago, so the row sits on the
// 30 s cadence; `names` and `rowsFor` select the curated eight-project window the row-level duplicate was measured in.
function allRecentFleet({ busy, dormantSeconds = 180, liveRows = false, names = ["poc-guidelines", "agent-worktree-gui", "Menu", "oauth2-multi", "sefl-ruleset", "menu-web"], rowsFor = null, seedAt = null } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "wag-scan-floor-")).replace(/\\/g, "/");
  const projects = names.map((name) => ({ name, path: `${root}/${name}`, remote: "origin", mainBranch: "main", tier: "recent" }));
  const store = clockedStore();
  for (const p of projects) {
    store.ensureProject(p);
    const rows = rowsFor ? rowsFor(p.name) : p.name === "poc-guidelines" ? 6 : 2;
    store.stampAt = seedAt;
    for (let i = 0; i < rows; i += 1) {
      store.putRow(
        p.name,
        { path: `${p.path}/.worktrees/t${i}`, name: `t${i}`, branch: `b${i}`, head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED", ...(liveRows ? { live: true } : {}) },
        "full",
        { force: true },
      );
    }
    store.stampAt = null;
  }
  const pool = queuePool({ live: liveRows });
  const pageBusy = typeof busy === "function" ? busy : () => busy;
  const traffic = { hasPending: () => pageBusy(), quietFor: () => !pageBusy() };
  const scheduler = new Scheduler({
    config: {
      projects,
      scanMode: "all",
      threads: 4,
      worktreeSeconds: 30,
      midSeconds: 90,
      dormantSeconds,
      slowSeconds: 1200,
      projectStaleSeconds: 900,
      tierDays: 7,
      tierBuckets: 60,
      tierCheckSeconds: 60,
      fetchSeconds: 0,
      liveSeconds: 3600,
      registrySeconds: 3600,
      fullPassConcurrency: 2,
    },
    store,
    pool,
    getProjects: () => projects,
    traffic,
  });
  scheduler.stopped = false;
  scheduler.sessionRoots = async () => new Map();
  scheduler.claudeRoots = async () => new Map();
  scheduler.remoteAnswers = async () => ({ heads: new Set(), prs: new Map(), upstreams: new Map(), remoteRefs: null });
  scheduler.ctxFor = async () => ({ remoteRef: "origin/main", mainBranch: "main", remote: "origin", bases: [], liveMinutes: 5, nested: [], parents: [] });
  scheduler.reconcile = async () => ({ ok: true, listed: 0, added: 0, dropped: 0 });
  scheduler.tierSignal = async () => ({});
  // The scheduler's OWN offer of a background pass, recorded without replacing the method under test: the wrapper
  // delegates to whatever `fullPassProject` the tree has, so the floor's own book (lib/scheduler.js) still runs.
  const offers = [];
  const passCall = scheduler.fullPassProject.bind(scheduler);
  scheduler.fullPassProject = (project, opts = {}) => {
    if (opts.background === true) offers.push({ name: project?.name, at: Date.now() });
    return passCall(project, opts);
  };
  // AND THE SAME FOR A ROW DISPATCH (row 1542). `enqueueDue` starts each due row with `void this.scanRow(...)`; the
  // pool can only see the read leg of that promise. When the drive moved its clock on while the rest was still
  // running, `scanOne`'s own cost observation (`scanGate.observe(project, Date.now() - startedAt)`) measured the
  // seconds the HARNESS had advanced instead of the microseconds the synthetic read took - instrumented here at
  // 10 000 ms for one instant read - which classified the project as heavy, filled the two heavy slots and refused
  // every later dispatch with "cap" for the rest of the window: the row answered "never read again" while the due
  // clock was working. The set is what `settled` waits on, so the clock cannot move under a dispatch again.
  const scanRow = scheduler.scanRow.bind(scheduler);
  scheduler.scanRow = (...args) => {
    const running = Promise.resolve(scanRow(...args));
    pool.dispatches.add(running);
    const done = () => pool.dispatches.delete(running);
    running.then(done, done);
    return running;
  };
  return { scheduler, store, pool, projects, offers };
}

// HOW LONG A TICK'S OWN WORK GETS TO FINISH, and why it is a condition rather than a count of turns (row 1542).
//
// This used to be `for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r))` after each tick, and six
// check-phase turns is not a description of the work the tick starts: it is a race against it. Measured on this tree
// with the turn count instrumented (same file, same cases, the pool's own window), 5 of the 160 ticks across these
// cases need MORE than six turns to finish, and the slowest needs 60 - on a quiet box, with nothing else running. The
// work a tick starts is a full project pass: it reads its row block through the pool and stamps each read with
// `Date.now()` (lib/scheduler-passes.js:478) and, when the pass ends, re-anchors every row's claim through
// `dueAfter(project.name, rows)` at whatever the clock says then (lib/scheduler-passes.js:540). Every one of these
// cases freezes `Date.now` to the tick's own second, so a pass still running when the drive moves on stamps its claim
// at the NEXT tick's second, and a pass still running when the drive returns stamps it at the REAL clock - eight hours
// ahead of the virtual window the case then reads. A row claimed there is never due again inside the window, and the
// case answers "was never read again after the pass: dueAfter must not become a no-op" while `dueAfter` is untouched.
// That is the red this file produced in two 21-file batch arms, and it is a harness reading: the wait answered before
// the work it was counting, so a busy box read as a muted cadence.
//
// So a tick is followed by `settled`: the loop is handed back until the work the tick started has finished (no pass
// running, nothing queued, no dispatch in flight), bounded by the MONOTONIC clock - `Date.now` is frozen inside the
// window on purpose - so a pass that genuinely never ends fails this case in seconds with the state named, instead of
// eating the file's 600 s timeout. It cannot hide a pass the guard starves: that pass still runs to its end and still
// leaves its rows unread, so `settled` returns and the count is unchanged. The turns and milliseconds are returned per
// tick and quoted by the cases, so a red says how far the work got rather than only that it did not get there.
const SETTLE_MS = 10_000;

async function settled(scheduler, pool) {
  const started = process.hrtime.bigint();
  const elapsed = () => Number(process.hrtime.bigint() - started) / 1e6;
  const idle = () =>
    scheduler.projectRunning.size === 0 &&
    pool.scanQueue.size === 0 &&
    pool.active.size === 0 &&
    (pool.dispatches?.size || 0) === 0;
  let turns = 0;
  while (!idle()) {
    if (elapsed() > SETTLE_MS) {
      throw new Error(
        `the window did not settle in ${SETTLE_MS} ms after ${turns} turns: ` +
          `${scheduler.projectRunning.size} pass(es) running, ${pool.scanQueue.size} queued, ${pool.active.size} in flight, ` +
          `${pool.dispatches?.size || 0} row dispatch(es) still applying`,
      );
    }
    turns += 1;
    await new Promise((r) => setImmediate(r));
  }
  return { turns, ms: elapsed() };
}

// One line for the assertions: every tick's turns and milliseconds, summed, plus the slowest single tick.
const settledText = (list) => {
  const turns = list.reduce((n, s) => n + s.turns, 0);
  const ms = list.reduce((n, s) => n + s.ms, 0);
  const slowest = list.reduce((a, s) => (s.ms > a.ms ? s : a), list[0] || { turns: 0, ms: 0 });
  return `settled ${list.length} tick(s) in ${turns} turns/${ms.toFixed(1)} ms, the slowest one ${slowest.turns} turns/${slowest.ms.toFixed(1)} ms`;
};

// Drive the ticker by hand, one simulated second at a time, letting each tick's own work finish before the clock
// moves: a tick's reads must be stamped with that tick's second, which is what every case here states.
async function drive(scheduler, { ticks, clockFrom, onTick = null, pool }) {
  const realNow = Date.now;
  let clock = clockFrom;
  Date.now = () => clock;
  const settles = [];
  try {
    for (let s = 0; s < ticks; s += 1) {
      clock += 1000;
      await scheduler.tick();
      if (onTick) onTick(s, clock);
      settles.push(await settled(scheduler, pool));
    }
    return { clock, settles };
  } finally {
    Date.now = realNow;
  }
}

test("an all-inside-tierDays window offers each project one pass per interval, and the sweep reaches the last project", async () => {
  const from = Date.UTC(2026, 11, 24, 15, 0, 0);
  const { scheduler, pool, projects, offers } = allRecentFleet({ busy: true });
  const ticks = 60;
  const run = await drive(scheduler, { ticks, clockFrom: from, pool });

  const times = (name) => offers.filter((o) => o.name === name).map((o) => o.at);
  const spread = projects.map((p) => `${p.name}=${times(p.name).length}`).join(", ");
  // ONE OFFER PER PROJECT PER INTERVAL. The gate refuses every pass in this window; a project the floor has just
  // offered must not be offered again on the next tick (the hot loop), so two offers of one project are at least
  // `passRetrySeconds` apart.
  for (const p of projects) {
    const at = times(p.name);
    for (let i = 1; i < at.length; i += 1) {
      assert.ok(at[i] - at[i - 1] >= 5000, `${p.name} was offered twice inside one interval (${(at[i] - at[i - 1]) / 1000}s apart): ${spread} (the window ${settledText(run.settles)})`);
    }
  }
  // AND THE SWEEP REACHES THE TAIL: with two pass slots a second and six projects, every project is offered inside the
  // first ten ticks, not left behind the two that sort first.
  for (const p of projects) {
    const at = times(p.name);
    assert.ok(at.length >= 1, `${p.name} was never offered a pass: ${spread} (the window ${settledText(run.settles)})`);
    assert.ok(at[0] - from <= 10_000, `${p.name} waited ${Math.round((at[0] - from) / 1000)}s for its first offer: ${spread} (the window ${settledText(run.settles)})`);
  }
  // The scan still runs for a project that needs it: the gate ages a repeatedly refused project and lets its pass
  // through, and that pass puts the project's six trees on the queue.
  const scanned = pool.attempts.filter((a) => a.ok && a.project === "poc-guidelines").length;
  assert.ok(scanned >= 6, `poc-guidelines' six trees are scanned once its pass is admitted, got ${scanned} (the window ${settledText(run.settles)})`);
});

test("a quiet all-recent window still scans every project, first to last, and never mutes the row cadence", async () => {
  const { scheduler, pool, projects, offers } = allRecentFleet({ busy: false, dormantSeconds: 5 });
  const ticks = 20;
  const run = await drive(scheduler, { ticks, clockFrom: Date.UTC(2026, 11, 24, 15, 0, 0), pool });

  const count = (name) => offers.filter((o) => o.name === name).length;
  const spread = projects.map((p) => `${p.name}=${count(p.name)}`).join(", ");
  for (const p of projects) {
    const rows = p.name === "poc-guidelines" ? 6 : 2;
    // EVERY ROW IS STILL READ, BY ONE READER OR THE OTHER. The pass leaves alone a row the due clock claimed inside the
    // same second (lib/scheduler-passes.js claimedThisSecond, KEY-741984): that row is read - by the tick - so it is
    // counted here rather than required of the pass, and a row neither reader touched is still a failure.
    const read = pool.attempts.filter((a) => a.ok && a.project === p.name).length;
    const byPass = pool.attempts.filter((a) => a.ok && a.project === p.name && a.depth === "full").length;
    assert.ok(read >= rows, `${p.name}'s rows were not read by either reader (${read} of ${rows}, ${byPass} by its pass): ${spread} (the window ${settledText(run.settles)})`);
  }
  // The per-row cadence is untouched: a row whose dormant interval has come round is put on the queue by the tick
  // itself (a fast read), not only by a pass.
  const fast = pool.attempts.filter((a) => a.ok && a.depth === "fast");
  assert.ok(fast.length >= 1, `a due row is still read on its own cadence (the window ${settledText(run.settles)})`);
});

// ---- the ROW-level duplicate: a (project,row) pair put on the queue twice inside its own interval -----------------
//
// The floor fix above took the hot loop to zero at the PROJECT level. The row level kept one: a project pass reads its
// whole row block inside a second, and `dueAfter` re-anchored every row's claim BACKWARDS by the row's stagger slot
// (`base - slot`), so the due clock put most of those rows on the queue again inside the interval the pass had just
// read them in. Measured on the curated eight-project window with every row live (the 30 s cadence): poc-guidelines'
// sixth tree was read by its pass at +0s and put back on the queue at +5s, five seconds into a thirty-second cadence,
// and five of its six trees followed. The invariant is one enqueue per pair per interval, for a pair the pass read as
// much as for one the tick read; the second case below proves the fix did not turn `dueAfter` into a no-op.
const CURATED = ["poc-guidelines", "agent-worktree-gui", "Menu", "oauth2-multi", "sefl-ruleset", "menu-web", "optym-transmission-multi", "sales-territory-poc"];
const LIVE_MS = 30_000;

function curatedWindow() {
  return allRecentFleet({ busy: false, liveRows: true, names: CURATED, rowsFor: (name) => (name === "poc-guidelines" ? 6 : 3) });
}

// One background pass per project, awaited under the virtual clock, so every row's claim is the one its pass left
// before the first tick - the shape a boot's per-project pass leaves behind.
async function passEveryProject(scheduler, projects, from) {
  const realNow = Date.now;
  Date.now = () => from;
  try {
    for (const project of projects) await scheduler.fullPassProject(project, { background: true, cycle: 1 });
  } finally {
    Date.now = realNow;
  }
}

// Every admitted enqueue of one (project,row) pair, in clock order.
function enqueuesByPair(pool) {
  const byPair = new Map();
  for (const a of pool.attempts.filter((x) => x.ok)) {
    const key = `${a.project}::${a.path}`;
    if (!byPair.has(key)) byPair.set(key, []);
    byPair.get(key).push(a);
  }
  for (const list of byPair.values()) list.sort((x, y) => x.at - y.at);
  return byPair;
}

test("a project pass reads its row block once per interval, not twice: the due clock cannot re-read a pair inside its own interval", async () => {
  const from = Date.UTC(2026, 11, 24, 16, 0, 0);
  const { scheduler, pool, projects, store } = curatedWindow();
  await passEveryProject(scheduler, projects, from);
  const passReads = pool.attempts.filter((a) => a.ok);
  assert.equal(passReads.length, 27, "the eight passes read all 27 rows of the window");
  for (const row of passReads) assert.equal(row.depth, "full", "the pass is the only reader so far");

  // TWENTY SECONDS OF TICKS: not one pair may be put on the queue a second time inside its interval.
  const first = await drive(scheduler, { ticks: 20, clockFrom: from, pool });
  const byPair = enqueuesByPair(pool);
  const twice = [];
  for (const [key, list] of byPair) {
    for (let i = 1; i < list.length; i += 1) {
      const gap = list[i].at - list[i - 1].at;
      if (gap < LIVE_MS) twice.push(key.split("/").slice(-2).join("/") + " (" + (gap / 1000).toFixed(1) + "s apart, " + list[i - 1].depth + " then " + list[i].depth + ")");
    }
  }
  assert.deepEqual(twice, [], `a (project,row) pair was enqueued twice inside one ${LIVE_MS / 1000}s interval: ${twice.join("; ")} (the window ${settledText(first.settles)})`);
  assert.equal(byPair.size, 27, `every row of every project reached the queue (the window ${settledText(first.settles)})`);
  for (const [key, list] of byPair) assert.equal(list.length, 1, `${key} was enqueued ${list.length} times inside its interval (the window ${settledText(first.settles)})`);

  // AND THE ROW STILL COMES DUE AGAIN: one interval later the due clock reads every pair, on its own slot, so the fix
  // has not muted the cadence it re-anchored.
  //
  // A BOUNDED WAIT, NOT A FIXED WINDOW (row 1542, the same reading as the wait above, one level up). `dueAfter`
  // re-anchors a row this pass read at `scannedAt + slot`, and a row's slot is up to one whole interval
  // (lib/scheduler-lifecycle.js tierSlots), so a row read in the first drive's last second is due as late as 80 s in;
  // ninety ticks from 20 s ends at 110 s and covers that. But the last tick of ANY fixed window can be the second a
  // pair comes due, and a dispatch on that second can be yielded by the scan gate or refused at the queue: the red
  // then says "never read again" while the due clock was working. Measured here: 8 red in 60 runs alone with a 60 s
  // window, and 6 in 60 with a 90 s one - a boundary, not a width. The slip used to cost a whole interval on top of
  // that, because the fixture dated its rows with the host clock and the park's "a read landed at or after the claim"
  // test then read every unpaid claim as paid; the fixture owns that clock now (clockedStore, above), so a yielded
  // dispatch comes back on its park as production does. The window is extended in 30 s steps while any pair is still
  // waiting for its second read, and two steps are enough for the worst legitimate schedule (a scan at the first
  // window's last second, plus one yielded dispatch, plus the cadence); a `dueAfter` that pushed a claim a third
  // interval past its slot still runs out and reds. The case reports how many steps it needed.
  const second = await drive(scheduler, { ticks: 90, clockFrom: from + 20_000, pool });
  const settles = second.settles.slice();
  let clock = second.clock;
  let extension = 0;
  const waiting = () => [...enqueuesByPair(pool).values()].filter((list) => list.length < 2).length;
  while (waiting() > 0 && extension < 2) {
    const more = await drive(scheduler, { ticks: 30, clockFrom: clock, pool });
    clock = more.clock;
    settles.push(...more.settles);
    extension += 1;
  }
  const leftWaiting = waiting();
  const windowText = `${settledText(settles)}, ${extension} x 30 s extension(s) for ${leftWaiting} pair(s) still waiting`;
  for (const [key, list] of enqueuesByPair(pool)) {
    assert.ok(list.length >= 2, `${key} was never read again after the pass: dueAfter must not become a no-op (the window ${windowText})`);
    for (let i = 1; i < list.length; i += 1) {
      const gap = list[i].at - list[i - 1].at;
      assert.ok(gap >= LIVE_MS, `${key} was read ${(gap / 1000).toFixed(1)}s after its previous read, inside its ${LIVE_MS / 1000}s interval (the window ${windowText})`);
    }
  }
  // The rows are genuinely live, so this is the 30 s cadence and not the dormant one.
  assert.equal(store.rowsFor("poc-guidelines").length, 6, "the window holds six trees in its first project");
  assert.equal(scheduler.intervalFor(store.rowsFor("poc-guidelines")[0]) * 1000, LIVE_MS, "the window sits on the 30 s cadence");
});

test("a row whose cadence has elapsed is still pulled forward and enqueued, so dueAfter keeps its meaning", async () => {
  const from = Date.UTC(2026, 11, 24, 17, 0, 0);
  const { scheduler, pool, store } = allRecentFleet({ busy: false, liveRows: true, names: ["poc-guidelines"], rowsFor: () => 2 });
  const project = scheduler.getProjects()[0];
  // TWO ROWS, BOTH LAST READ FOUR INTERVALS AGO: genuinely due, whatever the stagger says. `touch` ignores a write
  // whose only change is `scannedAt` (it is not a read), so the row's commit date moves with it.
  const old = new Date(from - 4 * LIVE_MS).toISOString();
  for (const row of store.rowsFor(project.name)) store.touch(project.name, row.path, { scannedAt: old, lastCommit: old });

  const realNow = Date.now;
  Date.now = () => from;
  let settle = { turns: 0, ms: 0 };
  try {
    scheduler.dueAfter(project.name, store.rowsFor(project.name), from);
    // The backward move is KEPT for a genuinely due row: the claim goes back by the row's slot, so its due time is in
    // the past and the next tick reads it.
    const claims = store.rowsFor(project.name).map((row) => scheduler.lastFast.get(project.name + "::" + row.path));
    const claimsText = claims.map((at) => Math.round((at - from) / 1000)).join(", ");
    assert.ok(claims.every((at) => at <= from - LIVE_MS), "the claim of a due row is pulled back, got these offsets from now: " + claimsText);
    for (const row of store.rowsFor(project.name)) {
      assert.ok(Date.parse(row.nextReadAt) <= from, row.name + " is due now, not one interval from now: " + row.nextReadAt);
    }
    scheduler.enqueueDue(project, from);
    // THE SAME WAIT A TICK GETS, because `enqueueDue` is the other place this file dispatches work. One turn was a
    // count of turns for work that must be finished before the frozen clock is handed back.
    settle = await settled(scheduler, pool);
  } finally {
    Date.now = realNow;
  }
  const reads = pool.attempts.filter((a) => a.ok);
  assert.equal(reads.length, 2, `both due rows are put on the queue on the next tick, got ${reads.length} (it ${settledText([settle])})`);
  assert.deepEqual(reads.map((a) => a.path).sort(), store.rowsFor(project.name).map((r) => r.path).sort());
});

// ---- the fixture's clock, read both ways: an aged row is due at once, and a heavy dispatch is still refused --------
//
// A ROW THE FIXTURE DATED FOUR INTERVALS AGO IS OVERDUE, and the only thing that makes it so is the instant the
// fixture gave its read: `dueAfter` is the pass's own re-anchor (lib/scheduler-lifecycle.js:732), so the scheduler
// puts the row on the next tick and the case only reads that back. The project is made HEAVY the way a slow read makes
// it - `scanGate.observe` with a cost over `HEAVY_SCAN_MS`, the call `scanOne` makes from its own clock (:1004) - so
// the dispatch that follows meets the gate's real rule. The gate's own facts (a heavy unit deferred while the page is
// busy, a third one refused at the cap) are pinned in test/scheduler-yield.test.js:54 and :89; this case is about the
// AGE the fixture dates, and it reads the refusal back rather than restating those.
//
// MEASURED BOTH WAYS on this tree, same window and same code, differing only in where the stamp came from: with the
// store's host clock the seeded read was dated 2026-12-25T18:16:21Z against the 2026-12-24T18:58:00Z the case asked
// for, nothing was refused, nothing was parked and neither row was ever read; with the fixture's clock the two rows
// are refused on both busy ticks (4 refusals, 2 parks) and read at +3s, on the park's expiry.
const AGED_AT = Date.UTC(2026, 11, 24, 19, 0, 0);

test("a row the fixture aged four intervals is due at once, refused while the page is busy, and read on its park when quiet", async () => {
  let busy = true;
  const { scheduler, pool, store, projects } = allRecentFleet({
    busy: () => busy,
    liveRows: true,
    names: ["poc-guidelines"],
    rowsFor: () => 2,
    seedAt: AGED_AT - 4 * LIVE_MS,
  });
  const project = projects[0];
  const agedIso = new Date(AGED_AT - 4 * LIVE_MS).toISOString();
  assert.deepEqual(
    store.rowsFor(project.name).map((row) => row.scannedAt),
    [agedIso, agedIso],
    "the fixture dates the read it seeds at the instant the case names, not at this host's clock",
  );
  scheduler.scanGate.observe(project.name, HEAVY_SCAN_MS + 500);
  assert.equal(scheduler.scanGate.isHeavy(project.name), true, "the project is heavy before the tick that follows");

  // THE PASS'S OWN RE-ANCHOR, on the window's clock: an aged row's claim goes back behind now, so the next tick reads
  // it. Nothing here re-stamps `scannedAt`; the age came from the fixture.
  const realNow = Date.now;
  Date.now = () => AGED_AT;
  try {
    scheduler.dueAfter(project.name, store.rowsFor(project.name), AGED_AT);
  } finally {
    Date.now = realNow;
  }

  const busyRun = await drive(scheduler, { ticks: 2, clockFrom: AGED_AT, pool });
  assert.equal(pool.attempts.filter((a) => a.ok).length, 0, `nothing is read while the page is busy and the project is heavy (the window ${settledText(busyRun.settles)})`);
  assert.ok((scheduler.scanGate.stats().deferred || 0) > 0, "the gate refused the dispatch while the page was busy");
  assert.ok(scheduler.deferUntil.size > 0, "the refused row is parked for its own retry, not left to the cadence");

  busy = false;
  const quietRun = await drive(scheduler, { ticks: 3, clockFrom: busyRun.clock, pool });
  const read = pool.attempts.filter((a) => a.ok);
  assert.deepEqual(
    read.map((a) => a.path).sort(),
    store.rowsFor(project.name).map((row) => row.path).sort(),
    `both rows aged four intervals are read once the page is quiet (the window ${settledText(quietRun.settles)})`,
  );
  assert.ok(
    read.every((a) => a.at - AGED_AT >= 3 * 1000),
    `the read landed on the park's expiry, not on the tick that was refused: ${read.map((a) => Math.round((a.at - AGED_AT) / 1000) + "s").join(", ")}`,
  );
});
