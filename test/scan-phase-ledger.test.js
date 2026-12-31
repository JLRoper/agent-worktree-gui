// THE SCAN NAMES ITSELF IN THE PHASE LEDGER (queue row 1713).
//
// A hold's `activity` breadcrumb is the coarse label a pass sets for its whole life, and a project pass is open for
// seconds - so on the live panel a hold that begins while one is open is printed as
// `loop hold 884ms ...: no synchronous phase (loop-pause, activity full scan: poc-guidelines, cpu 46%)`. The label is
// real; the conclusion beside it is not: nothing had MEASURED the scan, so "no synchronous phase" was a statement
// nobody could check, and the scan was the biggest unnamed thing in the ring (126 such holds in one hour, 2026-12-31).
//
// The scan's one synchronous stretch is the apply: the store write, its change detection, the snapshot invalidation
// and the SSE frame (lib/scheduler-lifecycle.js readRow). These cases pin that it is now MEASURED, under a static name
// that follows the depth of the read, and that the hold finder credits it - and only it - when a hold begins inside it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";

import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";
import { createHoldFinder } from "../lib/hold-finder.js";
import { createSyncTiming } from "../lib/sync-timing.js";

function benchPool() {
  return {
    active: new Map(),
    scanQueue: { size: 0, maxSize: 64, pendingFor: () => 0 },
    get inFlight() {
      return 0;
    },
    canEnqueue: () => true,
    isBusy: () => false,
    run(task) {
      const name = String(task.wtPath).split("/").pop();
      return Promise.resolve({ path: task.wtPath, name, branch: `b-${name}`, head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED" });
    },
    async meta() {
      return { meta: { remoteRef: "origin/main", hasRemote: true, remoteTip: "abc1234", mainBranch: "main" }, trees: null };
    },
    async rowFacts() {
      return null;
    },
    async locals() {
      return { upstreams: new Map(), remoteRefs: null };
    },
    async list() {
      return [];
    },
  };
}

// A board with `rows` rows, a scheduler whose ledger is the test's own, and a store whose apply is made SLOW and
// TIMED: `spans` records the monotonic instants each apply ran between, which is the stretch a hold has to be named
// from. The busy wait is a real synchronous block, so a measured interval is the only way to see it - exactly the
// shape the panel's own store write has on a live board.
function boardWindow({ rows = 2, applyMs = 6 } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "wag-scan-phase-")).replace(/\\/g, "/");
  const project = { name: "alpha", path: `${root}/alpha`, remote: "origin", mainBranch: "main", tier: "recent" };
  const store = new Store();
  store.ensureProject(project);
  for (let i = 0; i < rows; i += 1) {
    store.putRow(
      project.name,
      { path: `${project.path}/.worktrees/t${i}`, name: `t${i}`, branch: `b${i}`, head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED" },
      "full",
      { force: true },
    );
  }
  store.patchProject(project.name, { lastScanAt: new Date().toISOString() });
  const spans = [];
  const putRow = store.putRow.bind(store);
  store.putRow = (...args) => {
    const from = performance.now();
    try {
      return putRow(...args);
    } finally {
      // A real synchronous block, then the span the ledger saw: the hold is inside the apply, which is the shape the
      // live board's store write and its emit have when they run long.
      const until = performance.now() + applyMs;
      while (performance.now() < until) {
        /* the loop is held */
      }
      spans.push({ from, to: performance.now() });
    }
  };
  const ledger = createSyncTiming({ warn: () => {} });
  const pool = benchPool();
  const scheduler = new Scheduler({
    config: {
      projects: [project],
      scanMode: "all",
      threads: 2,
      worktreeSeconds: 30,
      midSeconds: 90,
      dormantSeconds: 180,
      slowSeconds: 1200,
      projectStaleSeconds: 900,
      passSkipSeconds: 0, // the skip is row 1713's other half and its own file: every pass here reads
      tierDays: 7,
      tierBuckets: 60,
      tierCheckSeconds: 60,
      fetchSeconds: 0,
      liveSeconds: 3600,
      registrySeconds: 3600,
    },
    store,
    pool,
    getProjects: () => [project],
    traffic: { hasPending: () => false, quietFor: () => true },
    scanGate: { admit: () => ({ ok: true }), finish: () => {}, isHeavy: () => false, observe: () => {}, claimLifetimeMs: () => 1000 },
  });
  scheduler.stopped = false;
  scheduler.syncTiming = ledger;
  scheduler.sessionRoots = async () => new Map();
  scheduler.claudeRoots = async () => new Map();
  scheduler.remoteAnswers = async () => ({ heads: new Set(), prs: new Map(), upstreams: new Map(), remoteRefs: null });
  scheduler.ctxFor = async () => ({ remoteRef: "origin/main", mainBranch: "main", remote: "origin", bases: [], liveMinutes: 5, nested: [], parents: [] });
  scheduler.reconcile = async () => ({ ok: true, listed: rows, added: 0, dropped: 0 });
  scheduler.maybeFetch = async () => {};
  scheduler.tierSignal = async () => ({ worktree: 1, index: 2, head: 3, logs: 4, packed: 5, refs: 6, adminTrees: 0, adminAt: 7 });
  return { scheduler, store, pool, project, ledger, spans, root };
}

test("a full pass names its apply in the ledger, per row, under a static phase name", async (t) => {
  const { scheduler, store, project, ledger, spans, root } = boardWindow();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  await scheduler.fullPassProject(project, { background: true, cycle: 1 });

  const byPhase = ledger.stats().byPhase;
  const full = byPhase["activity full scan"];
  assert.ok(full, `the scan has a phase of its own: ${JSON.stringify(Object.keys(byPhase))}`);
  assert.equal(full.count, store.rowsFor(project.name).length, "one sample per row applied");
  assert.ok(full.maxMs >= 5, `the phase measures the apply's real milliseconds (max ${full.maxMs} ms)`);
  assert.equal(spans.length, full.count, "every timed apply is one recorded sample");

  // AND THE PROJECT NAME IS NOT IN IT: the ledger keeps a bounded set of static phase names, and the hold line already
  // carries the project in its activity label.
  assert.deepEqual(Object.keys(byPhase).filter((k) => k.includes("alpha")), [], "no project name reaches the phase set");
});

test("the pass itself is noted once, so diagnostics carries how long a pass takes without a probe", async (t) => {
  const { scheduler, project, ledger, root } = boardWindow();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await scheduler.fullPassProject(project, { background: true, cycle: 1 });
  await scheduler.fullPassProject(project, { background: true, cycle: 1 });
  const pass = ledger.stats().byPhase["activity full scan (pass)"];
  assert.ok(pass, "the whole pass has its own entry");
  assert.equal(pass.count, 2, "one note per pass that ran");
  assert.ok(pass.maxMs >= 0 && pass.maxMs < 60_000, `the duration is the pass's own (max ${pass.maxMs} ms)`);
});

test("a fast read names itself separately, so the gate can tell a pass from the due clock", async (t) => {
  const { scheduler, store, project, ledger, root } = boardWindow({ rows: 1 });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const row = store.rowsFor(project.name)[0];
  await scheduler.readRow(project, row.path, "fast", null, null, null, null, {});
  const byPhase = ledger.stats().byPhase;
  assert.equal(byPhase["activity row scan"]?.count, 1, "the fast read is `activity row scan`");
  assert.ok(!byPhase["activity full scan"], "and it is not counted as a full scan");
});

test("a hold that begins inside the apply is NAMED by it, and one that begins outside is not", async (t) => {
  const { scheduler, project, ledger, spans, root } = boardWindow({ rows: 2, applyMs: 8 });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await scheduler.fullPassProject(project, { background: true, cycle: 1 });
  assert.ok(spans.length >= 2, "the pass applied its rows");

  const finder = createHoldFinder({ thresholdMs: 1, findingMs: 1, phases: ledger, marks: ledger, warn: () => {} });
  const inside = spans[spans.length - 1];
  const held = inside.to - inside.from + 2;
  // The hold begins at the apply's own first instant: `measure` opened its interval just before `putRow` was called,
  // so an interval that begins before this instant and ends after it is the scan's own.
  const named = finder.observe({
    ms: held,
    at: Date.now(),
    monoStart: inside.from,
    monoEnd: inside.from + held,
    activity: "full scan: alpha",
    kind: "loop-pause",
    cpuPct: 90,
  });
  assert.equal(named.phase, "activity full scan", "the innermost phase open at the hold's start is the scan");
  assert.equal(named.named, true, "and it covered the hold, so the hold is attributed rather than unexplained");
  assert.equal(named.finding, false, "a named hold is not a FINDING");

  // THE COUNTERFACTUAL, and the reason naming is not relabelling: the same length of gap in a stretch where no phase
  // was open is still a FINDING. The name did not launder it.
  const beforeFirst = spans[0].from - 40;
  const bare = finder.observe({
    ms: 20,
    at: Date.now(),
    monoStart: beforeFirst,
    monoEnd: beforeFirst + 20,
    activity: "pitfall probe",
    kind: "loop-pause",
    cpuPct: 50,
  });
  assert.equal(bare.named, false, "a gap the scan did not cover is not named by it");
  assert.equal(bare.finding, true, "and it stays a FINDING");
});
