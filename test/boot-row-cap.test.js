// The boot opens the board; it must not read ninety worktrees before the first paint, and it must not pay a meta
// walk for an old repo whose checkout has no linked worktrees at all. These cases drive the real fullPassProject
// against the real Store, with the pool and git stubbed.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { DEFAULT_SEED_FILE, Hosts } from "../lib/hosts.js";
import { buildPrIndex } from "../lib/project.js";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";

const ROOT = mkdtempSync(path.join(tmpdir(), "wag-boot-cap-")).replace(/\\/g, "/");
const PROJECT = {
  name: "agent-worktree-gui",
  path: ROOT,
  remote: "origin",
  mainBranch: "main",
  tier: "recent",
};

function harness({ project = PROJECT, config = {} } = {}) {
  const store = new Store();
  const paths = [];
  const metaCalls = [];
  const scheduler = new Scheduler({
    config: { projects: [project], scanMode: "all", threads: 4, bootRowsPerProject: 10, bootBacklogSeconds: 120, bootMode: "full", ...config },
    store,
    pool: {
      isBusy: () => false,
      meta: async (p) => {
        metaCalls.push(p.name);
        return { meta: { remoteRef: "origin/main", hasRemote: true, remoteTip: "d55e04d" }, trees: [] };
      },
      run: async ({ wtPath, depth }) => {
        paths.push({ path: wtPath, depth });
        const name = path.basename(wtPath);
        return { path: wtPath, name, branch: `b-${name}`, head: "d55e04d", ahead: 1, behind: 0, dirty: 0, untracked: 0 };
      },
    },
    getProjects: () => [project],
    hosts: new Hosts({ file: null, seedFile: DEFAULT_SEED_FILE }),
  });
  scheduler.reconcile = async () => ({ ok: true, listed: 0 });
  scheduler.sessionRoots = async () => new Map();
  scheduler.claudeRoots = async () => new Map();
  scheduler.remoteAnswers = async () => ({ heads: new Set(), prs: buildPrIndex([]), upstreams: new Map(), remoteRefs: null });
  scheduler.onBootSlice = () => {};
  scheduler.bootReport = {
    projects: 0,
    perProject: [],
    metaMs: 0,
    reconcileMs: 0,
    boardMs: 0,
    remoteMs: 0,
    rowsMs: 0,
    trees: 0,
    rowsScanned: 0,
    recentRead: 0,
    remoteAnswers: 0,
    remoteAnswerMs: 0,
  };
  store.patchProject(project.name, { path: project.path, remote: project.remote, mainBranch: project.mainBranch });
  return { scheduler, store, paths, metaCalls };
}

test("a boot caps a recent project's row read and leaves the rest due for the tick", async () => {
  const { scheduler, store, paths } = harness();
  const now = Date.now();
  for (let i = 0; i < 12; i += 1) {
    store.seedCached({
      project: PROJECT.name,
      path: `${ROOT}/t${String(i).padStart(2, "0")}`,
      name: `t${i}`,
      branch: `b-t${String(i).padStart(2, "0")}`,
      sha: "d55e04d",
      readAt: new Date(now - i * 60_000).toISOString(),
    });
  }
  const report = scheduler.bootReport;
  await scheduler.fullPassProject(PROJECT, { boot: true, rows: true, fetch: false });

  assert.equal(paths.length, 10, "only ten rows are read at boot");
  assert.equal(report.rowsDeferred, 2, "the two oldest rows are deferred");
  assert.equal(report.rowsScanned, 10, "the boot report counts only what it read");
  assert.equal(store.rowsFor(PROJECT.name).length, 12, "the deferred rows stay on the board");
  const read = new Set(paths.map((p) => p.path));
  assert.equal(read.has(`${ROOT}/t10`), false);
  assert.equal(read.has(`${ROOT}/t11`), false);

  // The deferred rows are spread over the backlog window, not all due on the first tick.
  const deferred = store.rowsFor(PROJECT.name).filter((row) => !read.has(row.path));
  assert.equal(deferred.length, 2);
  for (const row of deferred) assert.ok(Date.parse(row.nextReadAt) > Date.now() + 30_000, `deferred due later: ${row.nextReadAt}`);
  scheduler.enqueueDue(PROJECT, Date.now() + 1_000);
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const early = new Set(paths.map((p) => p.path));
  assert.equal(early.has(`${ROOT}/t10`), false, "the backlog's first row is not due one second in");
  assert.equal(early.has(`${ROOT}/t11`), false, "the backlog's second row is not due one second in");

  scheduler.enqueueDue(PROJECT, Date.now() + 30 * 60_000);
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const after = new Set(paths.map((p) => p.path));
  assert.ok(after.has(`${ROOT}/t10`), "the tick reads the oldest deferred row");
  assert.ok(after.has(`${ROOT}/t11`), "the tick reads the second deferred row");
});

test("a cached boot reads no rows and spreads them behind the page, live first", async () => {
  const { scheduler, store, paths } = harness({ config: { bootMode: "cached", projectStaleSeconds: 300 } });
  const now = Date.now();
  for (let i = 0; i < 12; i += 1) {
    store.seedCached({
      project: PROJECT.name,
      path: `${ROOT}/t${String(i).padStart(2, "0")}`,
      name: `t${i}`,
      branch: `b-t${String(i).padStart(2, "0")}`,
      sha: "d55e04d",
      readAt: new Date(now - i * 60_000).toISOString(),
    });
  }
  store.putRow(PROJECT.name, { path: `${ROOT}/t00`, live: true, dirty: 0, untracked: 0 }, "fast");
  const report = scheduler.bootReport;
  await scheduler.fullPassProject(PROJECT, { boot: true, rows: true, fetch: false });

  assert.equal(paths.length, 0, "the cached boot read no rows");
  assert.equal(report.rowsScanned, 0);
  assert.equal(report.rowsDeferred, 12, "every row is deferred to the tick");
  const stamp = Date.parse(store.projects.get(PROJECT.name).lastScanAt);
  assert.ok(stamp >= now, "cached boot starts the freshness-floor clock");
  assert.equal(scheduler.projectScanDue(PROJECT, stamp + 299_999), false, "the floor stays quiet during its window");
  assert.equal(scheduler.projectScanDue(PROJECT, stamp + 300_000), true, "the floor becomes due after its window");
  const rows = store.rowsFor(PROJECT.name);
  const live = rows.find((row) => row.path === `${ROOT}/t00`);
  const others = rows.filter((row) => row.path !== live.path);
  const earliestOther = Math.min(...others.map((row) => Date.parse(row.nextReadAt)));
  assert.ok(Date.parse(live.nextReadAt) < earliestOther, "the live row gets the first backlog slot");

  scheduler.ctxFor = async () => ({
    remoteRef: "origin/main",
    mainBranch: "main",
    remote: null,
    bases: [],
    liveMinutes: 5,
    nested: [],
    parents: [],
  });
  scheduler.enqueueDue(PROJECT, Date.now() + 30 * 60_000);
  for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(paths.length > 0, "the tick drains the cached rows");
});

test("an old project with no linked worktrees is skipped before its meta walk", async () => {
  const oldRoot = mkdtempSync(path.join(tmpdir(), "wag-old-empty-")).replace(/\\/g, "/");
  mkdirSync(path.join(oldRoot, ".git", "worktrees"), { recursive: true });
  const old = { ...PROJECT, name: "old-empty", path: oldRoot, tier: "old" };
  const { scheduler, metaCalls } = harness({ project: old });

  await scheduler.fullPassProject(old, { boot: true, rows: true, fetch: false });

  assert.equal(metaCalls.length, 0, "no meta read for an old checkout with no worktrees");
  assert.equal(scheduler.stats.tierParked, 1);
});

test("an old project with a linked worktree is still mapped once", async () => {
  const oldRoot = mkdtempSync(path.join(tmpdir(), "wag-old-tree-")).replace(/\\/g, "/");
  mkdirSync(path.join(oldRoot, ".git", "worktrees", "wt-1"), { recursive: true });
  const old = { ...PROJECT, name: "old-tree", path: oldRoot, tier: "old" };
  const { scheduler, metaCalls } = harness({ project: old });

  await scheduler.fullPassProject(old, { boot: true, rows: true, fetch: false });

  assert.equal(metaCalls.length, 1, "the one-time map still runs");
});

test("a cached boot skips the meta walk and refreshes the header one tick at a time", async () => {
  const { scheduler, store, metaCalls } = harness();
  store.patchProject(PROJECT.name, {
    remoteRef: "origin/main",
    hasRemote: true,
    remoteTip: "abc1234",
    remoteTipSubject: "the old tip",
    remoteTipDate: "2026-12-02T10:00:00+00:00",
    localMain: "abc1234",
    mainAhead: 0,
    mainBehind: 0,
    metaAt: new Date().toISOString(),
  });
  store.seedCached({
    project: PROJECT.name,
    path: `${ROOT}/cached`,
    name: "cached",
    branch: "b-cached",
    sha: "d55e04d",
    readAt: new Date().toISOString(),
  });

  await scheduler.fullPassProject(PROJECT, { boot: true, rows: true, fetch: false });

  assert.equal(metaCalls.length, 0, "the boot took the cached meta, not the pool");
  assert.equal(scheduler.metaStale.has(PROJECT.name), true, "the project is queued for a background refresh");

  let flushes = 0;
  scheduler.onProjectMeta = () => {
    flushes += 1;
  };
  await scheduler.refreshBootMeta();
  assert.equal(metaCalls.length, 1, "one tick refreshed exactly one project");
  assert.equal(scheduler.metaStale.size, 0);
  assert.equal(store.projects.get(PROJECT.name).remoteTip, "d55e04d", "the fresh tip is patched");
  assert.equal(flushes, 1, "the refreshed meta asks the tree cache to persist");

  // An aged cached meta is not trusted: the next boot walks it in full instead of serving a week-old tip.
  store.patchProject(PROJECT.name, { metaAt: new Date(Date.now() - 2 * 86_400_000).toISOString() });
  metaCalls.length = 0;
  await scheduler.fullPassProject(PROJECT, { boot: true, rows: true, fetch: false });
  assert.equal(metaCalls.length, 1, "an aged meta falls back to the full walk");
  assert.equal(scheduler.metaStale.has(PROJECT.name), false, "a full walk is not queued for refresh");
});

