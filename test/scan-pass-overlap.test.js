// ONE ROW, TWO READERS, ONE SECOND (KEY-741984).
//
// Two readers read rows: the due clock (lib/scheduler-lifecycle.js `enqueueDue` -> `scanRow`) and a project pass
// (lib/scheduler-passes.js `fullPassProject`). The pair's only claim is `lastFast`, and the pass used to walk its whole
// row block without asking: a row the tick had just claimed - a read in flight, or one that landed in the same second -
// was read a second time, at another depth, for the same answer. That is a duplicate git read on the path whose whole
// cost is the processes it starts.
//
// These cases drive the REAL Scheduler, Store, ScanQueue and scan gate over a window where both readers have work, one
// simulated second per tick with `Date.now` frozen inside the tick, and count the reads per (project,row) per second.
// The pool is the fake: it admits through the real queue and records every dispatch it is asked for, with its depth
// (a pass reads "full", the due clock reads "fast") and the tick's clock.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";
import { ScanQueue } from "../lib/scan-queue.js";

const normPath = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// A pool over the REAL ScanQueue. `scanQueue` admission is the queue's own rule, a scan settles on the next turn, and
// every dispatch attempt is recorded with its depth and the moment it was made.
function windowPool() {
  return {
    scanQueue: new ScanQueue({ maxSize: 64, maxPerProject: 4 }),
    active: new Map(),
    attempts: [],
    // Set by a case that needs the due clock to be refused: the scheduler asks `canEnqueue` before it claims a row, so
    // a false answer leaves the row due and untouched by the tick.
    refuseClock: false,
    get inFlight() {
      return 0;
    },
    canEnqueue(project = "") {
      if (this.refuseClock) return false;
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
      this.attempts.push({ project, path: task.wtPath, depth: task.depth || "fast", at: Date.now(), ok: admission.ok, reason: admission.reason || "" });
      if (!admission.ok) {
        const err = new Error(`scan deferred (${admission.reason})`);
        err.code = "SCAN_QUEUE_DEFERRED";
        return Promise.reject(err);
      }
      this.scanQueue.take();
      const name = String(task.wtPath).split("/").pop();
      // A row that reports what the store already holds: nothing moves, so no fast read is marked stale and no
      // escalation to a full read is mixed into the count.
      const row = { path: task.wtPath, name, branch: `b-${name}`, head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED" };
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

// ONE PROJECT, `rows` LIVE TREES on the 30 s cadence, every row already in the store. `claimedAgo` is how long before the
// window each pair's claim is set: a value past the cadence makes every row genuinely due on the first tick;
// `projectStaleSeconds` past makes the project's own pass due on the same tick.
function oneProjectWindow({ rows = 3, claimedAgo = 60_000, projectStaleMs = 3_600_000 } = {}) {
  const from = Date.UTC(2026, 11, 24, 19, 0, 0);
  const root = mkdtempSync(path.join(tmpdir(), "wag-pass-overlap-")).replace(/\\/g, "/");
  const project = { name: "alpha", path: `${root}/alpha`, remote: "origin", mainBranch: "main", tier: "recent" };
  const store = new Store();
  store.ensureProject(project);
  for (let i = 0; i < rows; i += 1) {
    store.putRow(
      project.name,
      { path: `${project.path}/.worktrees/t${i}`, name: `t${i}`, branch: `b${i}`, head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED", live: true },
      "full",
      { force: true },
    );
  }
  store.patchProject(project.name, { lastScanAt: new Date(from - projectStaleMs).toISOString() });
  const pool = windowPool();
  const scheduler = new Scheduler({
    config: {
      projects: [project],
      scanMode: "all",
      threads: 4,
      worktreeSeconds: 30,
      midSeconds: 90,
      dormantSeconds: 180,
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
    getProjects: () => [project],
    traffic: { hasPending: () => false, quietFor: () => true },
  });
  scheduler.stopped = false;
  scheduler.sessionRoots = async () => new Map();
  scheduler.claudeRoots = async () => new Map();
  scheduler.remoteAnswers = async () => ({ heads: new Set(), prs: new Map(), upstreams: new Map(), remoteRefs: null });
  scheduler.ctxFor = async () => ({ remoteRef: "origin/main", mainBranch: "main", remote: "origin", bases: [], liveMinutes: 5, nested: [], parents: [] });
  scheduler.reconcile = async () => ({ ok: true, listed: 0, added: 0, dropped: 0 });
  scheduler.tierSignal = async () => ({});
  // Every pair's claim, `claimedAgo` before the window opened: the state the due clock's own dispatch leaves behind.
  for (const row of store.rowsFor(project.name)) scheduler.lastFast.set(`${project.name}::${row.path}`, from - claimedAgo);
  scheduler.lastLive = from;
  return { scheduler, pool, store, project, from };
}

// HOW LONG A TICK'S OWN WORK GETS TO FINISH, and why it is a condition rather than a count of turns (row 1541).
//
// This used to be `for (let i = 0; i < 24; i += 1) await new Promise((r) => setImmediate(r))` after each tick, and 24
// check-phase turns is not a description of the pass's work: it is a race against it. Measured on this tree, the tick's
// pass reaches its row block at check-phase turn 5 to 7 on a quiet host, at turn 16 with another batch's test files
// running beside it, and at turn 24 of 24 with four extra workers doing git spawns and disk writes on the same box -
// one hop more and the case answered "the pass read 0 of 3 rows" while the pass was still inside its own first turns.
// That is the red row 1540 measured in the 21-file arm, and the A/B cleared the scheduler of it: the same case alone is
// 3 of 3, eight concurrent copies are 8 of 8, and the same batch with origin/main's own scheduler-passes file in the
// tree fails the same case. A fixed turn count answers before the work it is counting, so a busy box reads as a starved
// pass - a harness defect that looks exactly like a production one.
//
// So a tick is followed by `settled`: the loop is handed back until the work the tick started has finished (no pass
// running, nothing queued, no dispatch in flight), bounded by the MONOTONIC clock - `Date.now` is frozen inside the
// window on purpose - so a pass that genuinely never ends fails this case in seconds with the state named, instead of
// eating the file's 600 s timeout. It cannot hide a starved pass: a pass the guard skips still finishes, unread, so
// `settled` returns and the count is still 0. The turns and milliseconds it took are returned, and the cases quote them
// in their messages, so a red says how far the work got rather than only that it did not get there.
const SETTLE_MS = 10_000;

async function settled(scheduler, pool) {
  const started = process.hrtime.bigint();
  const elapsed = () => Number(process.hrtime.bigint() - started) / 1e6;
  const idle = () => scheduler.projectRunning.size === 0 && pool.scanQueue.size === 0 && pool.active.size === 0;
  let turns = 0;
  while (!idle()) {
    if (elapsed() > SETTLE_MS) {
      throw new Error(
        `the window did not settle in ${SETTLE_MS} ms after ${turns} turns: ` +
          `${scheduler.projectRunning.size} pass(es) running, ${pool.scanQueue.size} queued, ${pool.active.size} in flight`,
      );
    }
    turns += 1;
    await new Promise((r) => setImmediate(r));
  }
  return { turns, ms: elapsed() };
}

const settledText = (list) => list.map((s) => `${s.turns} turns/${s.ms.toFixed(1)} ms`).join(", ");

// The ticker by hand, one simulated second at a time. `Date.now` is frozen inside a tick, so every read a tick's work
// makes - the due clock's dispatch and the pass it starts - is stamped with that tick's clock, which is what makes
// "inside the same second" a thing this window can state. Each tick is followed by `settled`, which waits for that
// tick's own work rather than for a turn count: see above.
async function drive(scheduler, pool, { ticks, clockFrom }) {
  const realNow = Date.now;
  let clock = clockFrom;
  Date.now = () => clock;
  const settles = [];
  try {
    for (let s = 0; s < ticks; s += 1) {
      clock += 1000;
      await scheduler.tick();
      settles.push(await settled(scheduler, pool));
    }
    return { clock, settles };
  } finally {
    Date.now = realNow;
  }
}

// The reads the two readers made, grouped per (project,row) and per second, keeping only the cells both readers read.
function overlaps(pool, { clockFrom }) {
  const cells = new Map();
  for (const a of pool.attempts.filter((x) => x.ok)) {
    const pair = `${a.project}::${a.path}`;
    const second = Math.round((a.at - clockFrom) / 1000);
    const key = `${pair}#${second}`;
    if (!cells.has(key)) cells.set(key, { pair, second, clock: 0, pass: 0 });
    const cell = cells.get(key);
    if (a.depth === "full") cell.pass += 1;
    else cell.clock += 1;
  }
  return [...cells.values()].filter((c) => c.clock > 0 && c.pass > 0).sort((a, b) => a.second - b.second || a.pair.localeCompare(b.pair));
}

const pairsText = (list) => list.map((c) => `${c.pair.split("::").slice(-1)[0]} at +${c.second}s (due clock ${c.clock}, pass ${c.pass})`).join("; ");

test("a project pass reads no row the due clock read inside the same second", async () => {
  // THE DEFECT. Every row is genuinely due (claimed a minute before the window, on a 30 s cadence) and the project is
  // past its freshness floor, so the first tick does both: it puts the three rows on the queue and it starts the pass
  // that reads them.
  const { scheduler, pool, store, project, from } = oneProjectWindow({ rows: 3, claimedAgo: 60_000 });
  const { settles } = await drive(scheduler, pool, { ticks: 2, clockFrom: from });

  const both = overlaps(pool, { clockFrom: from });
  const fast = pool.attempts.filter((a) => a.ok && a.depth === "fast").length;
  const full = pool.attempts.filter((a) => a.ok && a.depth === "full").length;
  assert.equal(fast, 3, `the due clock read every due row, got ${fast} (the window settled in ${settledText(settles)})`);
  assert.deepEqual(
    both.map((c) => `${c.pair}@+${c.second}s`),
    [],
    `a (project,row) pair was read by a pass and by the due clock inside the same second: ${pairsText(both)} (the window settled in ${settledText(settles)})`,
  );
  // AND THE PASS OWED NOTHING ELSE IN THIS WINDOW: every row it passed over was one the tick had just read.
  assert.equal(full, 0, `the pass read ${full} row(s) the due clock had already claimed in that second (the window settled in ${settledText(settles)})`);
  assert.equal(store.rowsFor(project.name).length, 3, "the window still boards its three trees");
});

test("a quiet window: the pass still reads every row it should, so the guard did not starve it", async () => {
  // CLAIMS FIVE SECONDS OLD: nothing is due on the cadence (30 s) and nothing is inside the pass's one-second window, so
  // the tick offers the due clock nothing and the pass is the only reader this window has.
  const quiet = oneProjectWindow({ rows: 3, claimedAgo: 5_000 });
  const quietRun = await drive(quiet.scheduler, quiet.pool, { ticks: 2, clockFrom: quiet.from });
  const quietFast = quiet.pool.attempts.filter((a) => a.ok && a.depth === "fast").length;
  const quietFull = quiet.pool.attempts.filter((a) => a.ok && a.depth === "full").length;
  assert.equal(quietFast, 0, `a quiet window put ${quietFast} row(s) on the due clock (it settled in ${settledText(quietRun.settles)})`);
  assert.equal(quietFull, 3, `the pass read ${quietFull} of the window's three rows, so the guard starved it (it settled in ${settledText(quietRun.settles)})`);

  // AND A ROW THE DUE CLOCK NEVER GOT TO READ IS STILL THE PASS'S. Every row is a minute overdue here, but the queue has
  // no room for this project, so `enqueueDue` leaves each one due and claims nothing: the pass must read them all.
  const blocked = oneProjectWindow({ rows: 3, claimedAgo: 60_000 });
  blocked.pool.refuseClock = true;
  const blockedRun = await drive(blocked.scheduler, blocked.pool, { ticks: 2, clockFrom: blocked.from });
  const blockedFast = blocked.pool.attempts.filter((a) => a.ok && a.depth === "fast").length;
  const blockedFull = blocked.pool.attempts.filter((a) => a.ok && a.depth === "full").length;
  assert.equal(blockedFast, 0, `the refused due clock still dispatched ${blockedFast} row(s) (it settled in ${settledText(blockedRun.settles)})`);
  assert.equal(blockedFull, 3, `a row the due clock could not claim was skipped by the pass too: ${blockedFull} of 3 read (it settled in ${settledText(blockedRun.settles)})`);
});
