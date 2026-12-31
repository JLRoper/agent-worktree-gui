// THE PASS THAT NOTHING WROTE (queue row 1713).
//
// A periodic project pass is the fleet's reconciliation: the meta walk, the reconcile, the turnover prune and check,
// the board summary, the remote answers and a full-depth read of every row. For a project nothing has written to since
// the last pass, every one of those answers what the last pass answered - and the live panel paid for it again on
// `slowSeconds` for the life of the process, under the activity label the hold ring prints as `full scan: <project>`.
//
// `passIsUnchanged` decides whether a BACKGROUND pass is served from the last one instead, on the tier gate's own stat
// signal (lib/tiers.js `statSignal`). These cases pin every bound on that decision, because the defect a skip could
// cause is not a slow board - it is a board missing a change:
//
//   * the same signal twice is a skip, and the pass that is skipped reads nothing (no dispatch, no stamp);
//   * one key moved is a read;
//   * the freshness floor wins: a project whose rows are past `projectStaleSeconds` is read whatever the signal says;
//   * `passSkipSeconds` bounds the skip on its own, and 0 turns it off;
//   * a boot, a promotion, a fetch, a map-only pass and a READER'S pass (not background) never skip;
//   * a project with no rows on the board and a signal that fails to read both read;
//   * and - the case that makes the rest safe - every kind of write this panel must notice moves the signal:
//     a commit, an edit, a stage, a branch, a linked worktree cut and a linked worktree removed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Scheduler } from "../lib/scheduler.js";
import { SchedulerPasses } from "../lib/scheduler-passes.js";
import { Store } from "../lib/store.js";
import { createSyncTiming } from "../lib/sync-timing.js";
import { statSignal } from "../lib/tiers.js";

const EMAIL = ["pass", "example.invalid"].join(String.fromCharCode(64));
const SLASH = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");

// A signal with every key `samePassSignal` asks for. The values are arbitrary except that they are NUMBERS, which is
// what the comparison and the JSON round trip a real signal goes through both keep.
const SIGNAL = Object.freeze({ worktree: 1000, index: 1001, head: 1002, logs: 1003, packed: 1004, refs: 1005, adminTrees: 2, adminAt: 1006 });

// A pool that runs the REAL admission shape (one promise per row, settles on the next turn) and records every
// dispatch, so "the pass read nothing" is a count and not an inference.
function recordingPool() {
  const pool = {
    dispatches: [],
    active: new Map(),
    scanQueue: { size: 0, maxSize: 64, pendingFor: () => 0 },
    get inFlight() {
      return 0;
    },
    canEnqueue: () => true,
    isBusy: () => false,
    run(task) {
      pool.dispatches.push({ path: task.wtPath, depth: task.depth });
      const name = String(task.wtPath).split("/").pop();
      const row = { path: task.wtPath, name, branch: `b-${name}`, head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0, verdict: "MERGED" };
      const p = Promise.resolve(row);
      pool.active.set(task.wtPath, p);
      const done = () => pool.active.delete(task.wtPath);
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
  return pool;
}

// ONE PROJECT WITH `rows` ROWS ALREADY ON THE BOARD, the clock the pass stamps against, and every reader the pass would
// otherwise reach for (network, git listing, board files) stubbed to the empty answer.
function boardWindow({ rows = 3, lastScanAgoMs = 60_000, passSkipSeconds = 600 } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "wag-pass-skip-")).replace(/\\/g, "/");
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
  store.patchProject(project.name, { lastScanAt: new Date(Date.now() - lastScanAgoMs).toISOString() });
  const pool = recordingPool();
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
      passSkipSeconds,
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
    // The gate would refuse a heavy pass for want of slots; this pass is not what is under test.
    scanGate: { admit: () => ({ ok: true }), finish: () => {}, isHeavy: () => false, observe: () => {}, claimLifetimeMs: () => 1000 },
  });
  scheduler.stopped = false;
  scheduler.syncTiming = createSyncTiming({ warn: () => {} });
  scheduler.sessionRoots = async () => new Map();
  scheduler.claudeRoots = async () => new Map();
  scheduler.remoteAnswers = async () => ({ heads: new Set(), prs: new Map(), upstreams: new Map(), remoteRefs: null });
  scheduler.ctxFor = async () => ({ remoteRef: "origin/main", mainBranch: "main", remote: "origin", bases: [], liveMinutes: 5, nested: [], parents: [] });
  scheduler.reconcile = async () => ({ ok: true, listed: rows, added: 0, dropped: 0 });
  scheduler.maybeFetch = async () => {};
  scheduler.tierSignal = async () => ({ ...SIGNAL });
  return { scheduler, pool, store, project, root };
}

// One background pass, the way the tick starts it (lib/scheduler-lifecycle.js `startPass`).
const pass = (scheduler, project, opts = {}) => scheduler.fullPassProject(project, { background: true, cycle: 1, ...opts });

// A pass that must READ. The pair's claim (`lastFast`, written by the pass that just read the rows) deliberately keeps a
// pass from re-reading a row inside the same second (KEY-741984), and these cases drive several passes inside one
// second - so the claim is cleared, which is the state a pass one second later finds.
const hardPass = (scheduler, project, opts = {}) => {
  scheduler.lastFast.clear();
  return pass(scheduler, project, opts);
};

test("a pass over a project nothing wrote to is served from the last pass, and reads nothing at all", async (t) => {
  const { scheduler, pool, store, project, root } = boardWindow();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  await pass(scheduler, project);
  const read = pool.dispatches.length;
  assert.equal(read, store.rowsFor(project.name).length, "the first pass reads every row: there is no earlier signal to serve");
  assert.equal(scheduler.stats.fullPasses, 1, "the first pass is a real pass");
  assert.ok(scheduler.lastPassRead.get(project.name)?.signal, "the pass records the signal it read at");
  const stampedAt = store.projects.get(project.name).lastScanAt;

  await pass(scheduler, project);
  assert.equal(pool.dispatches.length, read, "the second pass dispatches nothing: a skip is not a cheap pass");
  assert.equal(scheduler.stats.passSkipped, 1, "and it is counted as skipped, not as a pass");
  assert.equal(scheduler.stats.fullPasses, 1, "the pass count does not move: fullPasses means passes that read");
  assert.equal(store.projects.get(project.name).lastScanAt, stampedAt, "a skip does not stamp lastScanAt: the row set was not re-read");

  await pass(scheduler, project);
  assert.equal(pool.dispatches.length, read, "and it stays skipped while the signal stands");
  assert.equal(scheduler.stats.passSkipped, 2);
});

test("one key moved is a read: the signal is the only evidence a skip rests on", async (t) => {
  const { scheduler, pool, project, root } = boardWindow();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  await hardPass(scheduler, project);
  const read = pool.dispatches.length;
  await pass(scheduler, project);
  assert.equal(scheduler.stats.passSkipped, 1, "unchanged: skipped");

  // ONE key of the eight, moved by one millisecond - an edit, a stage or a commit all arrive exactly this way.
  scheduler.tierSignal = async () => ({ ...SIGNAL, worktree: SIGNAL.worktree + 1 });
  await hardPass(scheduler, project);
  assert.equal(scheduler.stats.passSkipped, 1, "a moved key is not a skip");
  assert.equal(pool.dispatches.length, read * 2, "the pass reads every row again");
  assert.equal(scheduler.lastPassRead.get(project.name).signal.worktree, SIGNAL.worktree + 1, "and the record follows the read");
});

test("the freshness floor wins: a project past projectStaleSeconds is read whatever the signal says", async (t) => {
  const { scheduler, pool, store, project, root } = boardWindow();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  await hardPass(scheduler, project);
  const read = pool.dispatches.length;
  // The floor is the promise that the board is not stale: these rows have not been READ for longer than it allows.
  store.patchProject(project.name, { lastScanAt: new Date(Date.now() - 901_000).toISOString() });
  await hardPass(scheduler, project);
  assert.equal(scheduler.stats.passSkipped, 0, "the floor's own pass is never skipped");
  assert.equal(pool.dispatches.length, read * 2, "it reads every row");
});

test("passSkipSeconds bounds the skip, and 0 turns it off", async (t) => {
  const { scheduler, pool, project, root } = boardWindow({ passSkipSeconds: 1 });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  await pass(scheduler, project);
  const read = pool.dispatches.length;
  await pass(scheduler, project);
  assert.equal(scheduler.stats.passSkipped, 1, "inside the bound: skipped");
  // Two seconds later the bound has passed, though the signal still stands and the floor is quiet.
  await new Promise((r) => setTimeout(r, 1100));
  await pass(scheduler, project);
  assert.equal(pool.dispatches.length, read * 2, "past the bound the pass reads, whatever the signal says");
  assert.equal(scheduler.stats.passSkipped, 1);

  const off = boardWindow({ passSkipSeconds: 0 });
  t.after(() => rmSync(off.root, { recursive: true, force: true }));
  await pass(off.scheduler, off.project);
  await pass(off.scheduler, off.project);
  assert.equal(off.scheduler.stats.passSkipped, 0, "0 is off, not an unbounded skip");
});

test("a boot, a promotion, a fetch, a map-only pass and a reader's pass never skip", async (t) => {
  const { scheduler, pool, store, project, root } = boardWindow();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  await hardPass(scheduler, project);
  const read = pool.dispatches.length;
  for (const [label, opts] of [
    ["boot", { boot: true, background: false }],
    ["promote", { promote: true, background: false }],
    ["fetch", { fetch: true, background: false }],
    ["map only", { rows: false, background: true }],
    ["a reader's pass", { background: false }],
  ]) {
    const before = scheduler.stats.passSkipped;
    scheduler.lastFast.clear();
    const dispatches = pool.dispatches.length;
    await scheduler.fullPassProject(project, opts);
    assert.equal(scheduler.stats.passSkipped, before, `${label}: never skipped`);
    // The boot and the map-only pass read no rows by their own rules; the rest read every row.
    if (label !== "boot" && label !== "map only") assert.equal(pool.dispatches.length, dispatches + store.rowsFor(project.name).length, `${label}: every row read`);
  }
  assert.ok(scheduler.stats.fullPasses > 1, "and each of them counted as a pass that read");
  assert.ok(pool.dispatches.length > read, "the board's reads moved");
});

test("a project with no rows, and a signal that fails, both read", async (t) => {
  const empty = boardWindow({ rows: 0 });
  t.after(() => rmSync(empty.root, { recursive: true, force: true }));
  await hardPass(empty.scheduler, empty.project);
  assert.equal(empty.scheduler.stats.passSkipped, 0, "no rows on the board: nothing a skip could serve");

  const failed = boardWindow();
  t.after(() => rmSync(failed.root, { recursive: true, force: true }));
  await hardPass(failed.scheduler, failed.project);
  const read = failed.pool.dispatches.length;
  failed.scheduler.tierSignal = async () => {
    throw new Error("tier signal timed out");
  };
  await hardPass(failed.scheduler, failed.project);
  assert.equal(failed.scheduler.stats.passSkipped, 0, "a signal that cannot be read is not evidence of no change");
  assert.equal(failed.pool.dispatches.length, read * 2, "the pass reads exactly as it did before the skip existed");
});

// -------------------------------------------------------------------------------------------------------------------
// THE EVIDENCE, against a real repository: every write the board must notice moves the signal the skip rests on. Each
// case takes the signal, makes ONE change, and takes it again; the changed key is named in the message so a failure
// says which kind of write the skip would have missed.
function repoFixture(t) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "wag-pass-signal-"));
  const dir = path.join(sandbox, "repo");
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=Signal Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  execFileSync("git", ["init", "-q", "-b", "main", dir], { stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(path.join(dir, "seed.txt"), "the trunk\n");
  git("add", "-A");
  git("commit", "-qm", "the trunk");
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  return { dir, git };
}

const changedKeys = (before, after) => Object.keys({ ...before, ...after }).filter((k) => Number(before[k]) !== Number(after[k]));

test("every write the board must notice moves the signal: a commit, an edit, a stage, a branch, a tree cut, a tree removed", async (t) => {
  const { dir, git } = repoFixture(t);
  // THE PRODUCTION READER, not a re-enactment: `passSignal` is what a pass asks, so the composed value (the tier
  // signal plus the linked-worktree pair) is what the assertion compares.
  const composed = (repoPath) => SchedulerPasses.prototype.passSignal.call({ tierSignal: statSignal }, { name: "fixture", path: repoPath });
  const started = await composed(dir);
  assert.ok(started, "the composed signal reads");
  const moved = (after, why) => {
    const keys = changedKeys(started, after);
    assert.ok(keys.length > 0, `${why} must move the signal; it did not (every key equal)`);
    return keys;
  };

  writeFileSync(path.join(dir, "edit.txt"), "an edit\n");
  moved(await composed(dir), "an edit");
  git("add", "edit.txt");
  moved(await composed(dir), "a stage");
  git("commit", "-qm", "a commit");
  moved(await composed(dir), "a commit");
  git("checkout", "-q", "-b", "feature");
  moved(await composed(dir), "a branch created and checked out");

  // A linked worktree cut and removed, which is the pair the worktree walk alone cannot see: the admin directory's
  // count and mtime are read beside it (lib/scheduler-passes.js `linkedWorktreeSignal`).
  const treePath = path.join(path.dirname(dir), "cut");
  git("worktree", "add", "-q", "-b", "cut-branch", treePath, "main");
  const cut = await composed(dir);
  moved(cut, "a linked worktree cut");
  git("worktree", "remove", "--force", treePath);
  const removed = await composed(dir);
  moved(removed, "a linked worktree removed");
  assert.equal(Number(cut.adminTrees), 1, "the tree that was cut is counted in the admin directory");
  assert.equal(Number(removed.adminTrees), 0, "and the tree that was removed is gone from it");
  assert.notEqual(Number(cut.adminAt), Number(removed.adminAt), "the admin directory's own mtime moves with the removal");
});

test("a quiet repository reads the same signal twice, so the skip's own premise holds", async (t) => {
  const { dir } = repoFixture(t);
  const composed = (repoPath) => SchedulerPasses.prototype.passSignal.call({ tierSignal: statSignal }, { name: "fixture", path: repoPath });
  const first = await composed(dir);
  await new Promise((r) => setTimeout(r, 20));
  const second = await composed(dir);
  assert.deepEqual(changedKeys(first, second), [], "nothing was written, so no key moves");
});