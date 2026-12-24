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
// enqueue attempt is recorded with the queue's answer.
function queuePool() {
  return {
    scanQueue: new ScanQueue({ maxSize: 64, maxPerProject: 4 }),
    active: new Map(),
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
      this.attempts.push({ project, key, depth: task.depth || "fast", ok: admission.ok, reason: admission.reason || "" });
      if (!admission.ok) {
        const err = new Error(`scan deferred (${admission.reason})`);
        err.code = "SCAN_QUEUE_DEFERRED";
        return Promise.reject(err);
      }
      this.scanQueue.take();
      const name = String(task.wtPath).split("/").pop();
      const p = Promise.resolve({ path: task.wtPath, name, branch: `b-${name}`, head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED" });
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

// The fleet: every project recent (that is the window), poc-guidelines first with six trees, the rest with two.
function allRecentFleet({ busy, dormantSeconds = 180 } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "wag-scan-floor-")).replace(/\\/g, "/");
  const names = ["poc-guidelines", "agent-worktree-gui", "Menu", "oauth2-multi", "sefl-ruleset", "menu-web"];
  const projects = names.map((name) => ({ name, path: `${root}/${name}`, remote: "origin", mainBranch: "main", tier: "recent" }));
  const store = new Store();
  for (const p of projects) {
    store.ensureProject(p);
    const rows = p.name === "poc-guidelines" ? 6 : 2;
    for (let i = 0; i < rows; i += 1) {
      store.putRow(
        p.name,
        { path: `${p.path}/.worktrees/t${i}`, name: `t${i}`, branch: `b${i}`, head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED" },
        "full",
        { force: true },
      );
    }
  }
  const pool = queuePool();
  const traffic = { hasPending: () => busy, quietFor: () => !busy };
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
  return { scheduler, store, pool, projects, offers };
}

// Drive the ticker by hand, one simulated second at a time, letting each tick's async work settle.
async function drive(scheduler, { ticks, clockFrom, onTick = null }) {
  const realNow = Date.now;
  let clock = clockFrom;
  Date.now = () => clock;
  try {
    for (let s = 0; s < ticks; s += 1) {
      clock += 1000;
      await scheduler.tick();
      if (onTick) onTick(s, clock);
      for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r));
    }
    return clock;
  } finally {
    Date.now = realNow;
  }
}

test("an all-inside-tierDays window offers each project one pass per interval, and the sweep reaches the last project", async () => {
  const from = Date.UTC(2026, 11, 24, 15, 0, 0);
  const { scheduler, pool, projects, offers } = allRecentFleet({ busy: true });
  const ticks = 60;
  await drive(scheduler, { ticks, clockFrom: from });

  const times = (name) => offers.filter((o) => o.name === name).map((o) => o.at);
  const spread = projects.map((p) => `${p.name}=${times(p.name).length}`).join(", ");
  // ONE OFFER PER PROJECT PER INTERVAL. The gate refuses every pass in this window; a project the floor has just
  // offered must not be offered again on the next tick (the hot loop), so two offers of one project are at least
  // `passRetrySeconds` apart.
  for (const p of projects) {
    const at = times(p.name);
    for (let i = 1; i < at.length; i += 1) {
      assert.ok(at[i] - at[i - 1] >= 5000, `${p.name} was offered twice inside one interval (${(at[i] - at[i - 1]) / 1000}s apart): ${spread}`);
    }
  }
  // AND THE SWEEP REACHES THE TAIL: with two pass slots a second and six projects, every project is offered inside the
  // first ten ticks, not left behind the two that sort first.
  for (const p of projects) {
    const at = times(p.name);
    assert.ok(at.length >= 1, `${p.name} was never offered a pass: ${spread}`);
    assert.ok(at[0] - from <= 10_000, `${p.name} waited ${Math.round((at[0] - from) / 1000)}s for its first offer: ${spread}`);
  }
  // The scan still runs for a project that needs it: the gate ages a repeatedly refused project and lets its pass
  // through, and that pass puts the project's six trees on the queue.
  const scanned = pool.attempts.filter((a) => a.ok && a.project === "poc-guidelines").length;
  assert.ok(scanned >= 6, `poc-guidelines' six trees are scanned once its pass is admitted, got ${scanned}`);
});

test("a quiet all-recent window still scans every project, first to last, and never mutes the row cadence", async () => {
  const { scheduler, pool, projects, offers } = allRecentFleet({ busy: false, dormantSeconds: 5 });
  const ticks = 20;
  await drive(scheduler, { ticks, clockFrom: Date.UTC(2026, 11, 24, 15, 0, 0) });

  const count = (name) => offers.filter((o) => o.name === name).length;
  const spread = projects.map((p) => `${p.name}=${count(p.name)}`).join(", ");
  for (const p of projects) {
    const rows = p.name === "poc-guidelines" ? 6 : 2;
    const scanned = pool.attempts.filter((a) => a.ok && a.project === p.name && a.depth === "full").length;
    assert.equal(scanned, rows, `${p.name}'s rows are read by its pass: ${spread}`);
  }
  // The per-row cadence is untouched: a row whose dormant interval has come round is put on the queue by the tick
  // itself (a fast read), not only by a pass.
  const fast = pool.attempts.filter((a) => a.ok && a.depth === "fast");
  assert.ok(fast.length >= 1, "a due row is still read on its own cadence");
});
