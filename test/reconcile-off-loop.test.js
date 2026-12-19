// THE RECONCILE'S LISTING DOES NOT SPAWN ON THE LOOP (queue row 1278).
//
// The row measured a boot that spent 122163 ms inside `reconcile` for one project's 80 trees - about 1.5 s per tree -
// on a pass that read no rows at all. Nothing in the reconcile is git-bound per tree: it boards rows, seeds their
// naming records and tests the listing for drops. What it DOES own is the listing itself, `git worktree list`, and
// every turn it takes between two trees can land behind whatever else holds the loop - including that spawn, which a
// `CreateProcess` under this machine's endpoint filter blocks for 0.6-4.7 s (lib/project.js).
//
// So this file pins the three things the change is:
//
//   1. the pool runs a project's listing in a worker (`pool.list`), admitted over the per-project row cap the way the
//      meta and the locals reads are;
//   2. `reconcile` with no prelist asks the pool, and the injected main-thread reader is NOT called - the fallback is
//      only for a pool that refused or retired;
//   3. a reconcile takes ONE turn per tree, not two, so the exposure that turned each turn into 1.5 s of waiting is
//      a quarter of what it was for a project whose rows all already exist.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { DEFAULT_SEED_FILE, Hosts } from "../lib/hosts.js";
import { Pool } from "../lib/pool.js";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";

const root = mkdtempSync(path.join(tmpdir(), "wag-reconcile-off-loop-"));
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    /* the OS sweeps its own temp */
  }
});

const repo = path.join(root, "repo").replace(/\\/g, "/");
mkdirSync(repo, { recursive: true });
const run = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
run("init", "-q", "-b", "main");
writeFileSync(path.join(repo, "README.md"), "# r\n");
run("add", "-A");
execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"]);
const tree = path.join(repo, ".worktrees", "one").replace(/\\/g, "/");
run("worktree", "add", "-q", "-b", "one", tree);

const project = { name: "repo", path: repo, remote: "origin", mainBranch: "main", tier: "recent" };

function schedulerWith({ pool, listWorktrees, rows = [] }) {
  const store = new Store();
  store.patchProject(project.name, { path: project.path, remote: project.remote, mainBranch: project.mainBranch });
  for (const p of rows) store.putRow(project.name, { path: p, name: p.split("/").pop(), branch: "b", verdict: "…" }, "fast", { force: true });
  const config = { projects: [project], scanMode: "all", threads: 1, fetchSeconds: -1 };
  const scheduler = new Scheduler({
    config,
    store,
    pool,
    registry: { getConfig: () => config, projects: [], tiers: null },
    getProjects: () => [project],
    hosts: new Hosts({ file: null, seedFile: DEFAULT_SEED_FILE }),
    listWorktrees,
    traffic: { hasPending: () => false },
  });
  return { scheduler, store };
}

test("the pool runs a project's worktree listing in a worker thread", async () => {
  const pool = new Pool(1);
  try {
    const out = await pool.list(project);
    const trees = (out.trees || []).map((t) => String(t.path).replace(/\\/g, "/").toLowerCase());
    assert.ok(trees.includes(repo.toLowerCase()), `the checkout is listed: ${trees.join(", ")}`);
    assert.ok(trees.includes(tree.toLowerCase()), `the linked worktree is listed: ${trees.join(", ")}`);
  } finally {
    pool.close();
  }
});

test("the pool asks the queue to reserve the listing's slot, one per project", async () => {
  const pool = new Pool(1);
  try {
    let seen = null;
    pool.scanQueue.enqueue = (args) => {
      seen = args;
      return { ok: false, reason: "queue-full" };
    };
    await assert.rejects(pool.list(project), /deferred/);
    assert.equal(seen.reserved, true, "the listing is admitted over the per-project row cap");
    assert.equal(seen.priority, 0);
    assert.equal(seen.key, "list::repo", "the key is per project, so two callers coalesce onto one job");
  } finally {
    pool.close();
  }
});

test("a reconcile with no list takes it from the pool and never calls the reader on this thread", async () => {
  let readerCalls = 0;
  let poolCalls = 0;
  const pool = {
    size: 1,
    inFlight: 0,
    isBusy: () => false,
    list: async () => {
      poolCalls += 1;
      return { trees: [{ path: repo, branch: "main" }, { path: tree, branch: "one" }] };
    },
  };
  const { scheduler, store } = schedulerWith({
    pool,
    listWorktrees: async () => {
      readerCalls += 1;
      return [];
    },
  });
  const out = await scheduler.reconcile(project);
  assert.equal(poolCalls, 1, "the listing came from a worker");
  assert.equal(readerCalls, 0, "the main-thread reader was not needed");
  assert.equal(out.listed, 2, "both trees were boarded");
  assert.equal(store.rowsFor(project.name).length, 2, "and both have a row");
});

test("a pool that refuses the listing falls back to the injected reader", async () => {
  let readerCalls = 0;
  const pool = {
    size: 1,
    inFlight: 0,
    isBusy: () => false,
    list: async () => {
      const e = new Error("scan deferred (queue-full)");
      e.code = "SCAN_QUEUE_DEFERRED";
      throw e;
    },
  };
  const { scheduler, store } = schedulerWith({
    pool,
    listWorktrees: async () => {
      readerCalls += 1;
      return [{ path: tree, branch: "one" }];
    },
  });
  const out = await scheduler.reconcile(project);
  assert.equal(readerCalls, 1, "the fallback is the reader, and it is used once");
  assert.equal(out.listed, 1);
  assert.equal(store.rowsFor(project.name).length, 1);
});

test("a reconcile takes one turn per tree, not one per tree per loop", async () => {
  const TREES = 40;
  const rows = [];
  for (let i = 0; i < TREES; i += 1) rows.push(i === 0 ? repo : `${repo}/.worktrees/t${i}`);
  const pool = {
    size: 1,
    inFlight: 0,
    isBusy: () => false,
    list: async () => rows.map((p, i) => ({ path: p, branch: `b${i}` })),
  };
  const { scheduler } = schedulerWith({ pool, listWorktrees: async () => [] });
  let takes = 0;
  scheduler.passBudget = () => ({ take: async () => { takes += 1; return true; }, yields: 0 });
  const out = await scheduler.reconcile(project);
  assert.equal(out.listed, TREES);
  // One turn for each tree the listing carried (the naming record and the row share it), plus one per
  // RECONCILE_ROWS_PER_TURN live rows on the drop pass. The shape this replaced took two turns per tree here.
  assert.ok(takes <= TREES + Math.ceil(TREES / 25), `took ${takes} turn(s) for ${TREES} tree(s)`);
  assert.ok(takes < TREES * 2, `the second turn per tree is gone (took ${takes})`);
});
