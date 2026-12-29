// A BOUNCED PANEL ANSWERS THE FIRST JOBS READ WHILE ITS BOOT PASS IS STILL RUNNING (queue row 1588).
//
// The row's evidence is the panel's own log: `event loop stalled 1989ms, activity: full pass (boot)`, with the
// immediate post-boot GET /api/jobs at 2.2-2.9 s while the handler itself measured 7 ms. Nothing inside a request can
// answer faster than a blocked loop, so the pass must share it - and on this host the thing that did NOT share it was
// the boot's tree-name sweep, one `git worktree list` per project on the panel's own thread (250-1894 ms of held loop
// each under the endpoint filter, 32 of the boot window's 46 slow main-thread spawns). It runs while the pass walks
// the fleet, so every stall line the sampler wrote named the pass.
//
// THIS FILE PINS THREE THINGS:
//
//   1. a booting panel answers GET /api/jobs within a stated budget, and the answer is the SEEDED board - the
//      panel's own `cached` flag on the list says no scan of these rows has landed yet, which is what makes this a
//      read DURING the pass rather than a read after it;
//   2. the panel's own loop-lag sampler (`/api/diagnostics`) wrote no stall line for that boot;
//   3. a chunked pass scans exactly what an unchunked one does: the same project count, tree count, row count and
//      row set, and a tree cache holding the same entries - the completeness guarantee, asserted against a control
//      pass that takes no turns at all.
//
// A FIXTURE CANNOT PAY THE HOST'S SPAWN. Nothing here can reproduce a 1.9 s Defender-filtered CreateProcess; the
// host measurement for that is the report beside this row, and the seam it lands on is gated by
// test/tree-seed-list.test.js (the listing goes to the pool). What this file gates is the contract the row states:
// the panel answers during the pass, the pass still does all of its work.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { pidsReadStats, runningPids } from "../lib/activity.js";
import { DEFAULT_SEED_FILE, Hosts } from "../lib/hosts.js";
import { Pool } from "../lib/pool.js";
import { gitRead, remoteReadStats } from "../lib/remote-reads.js";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";
import { TreeCache } from "../lib/tree-cache.js";
import { configureRepo, git, startPanel, waitFor } from "../tools/panel-testkit.mjs";

// THE BUDGET. The same read on this host measured 2.2-2.9 s on the live panel and 11.5 s in a sandbox boot of the
// same fleet before the tree-name sweep left the loop, and 53-816 ms after it. 2000 ms is the ceiling a reader can
// feel and the number the row is about; a fixture is faster than the host, so this gate is the contract, not a perf
// claim - the host numbers live in the report.
const BUDGET_MS = 2000;

const PROJECTS = 6;
const TREES_EACH = 2;
const roots = [];
test.after(async () => {
  for (const dir of roots) await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

/** N real repositories under the sandbox's scan root, each with M worktrees, and a tree cache naming all of them. */
async function seededBoard() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wag-boot-live-answer-"));
  roots.push(dir);
  const repos = path.join(dir, "repos");
  await mkdir(repos, { recursive: true });
  const trees = [];
  const projects = [];
  for (let p = 0; p < PROJECTS; p += 1) {
    const name = `alpha-${p}`;
    const repo = path.join(repos, name);
    mkdirSync(repo, { recursive: true });
    writeFileSync(path.join(repo, "README.md"), `${name}\n`, "utf8");
    git(repo, ["init", "-q", "-b", "main"]);
    configureRepo(repo);
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-q", "-m", `${name} base`]);
    // `activityAt` is the tier signal (lib/tiers.js `tierOf`): a record without one reads as OLD, and an old project
    // with rows is parked on the hourly gate instead of walked by the boot pass - which is the correct product
    // behaviour and the wrong fixture.
    projects.push({ name, path: repo.replace(/\\/g, "/"), mainBranch: "main", hasRemote: false, activityAt: new Date().toISOString() });
    for (let t = 0; t < TREES_EACH; t += 1) {
      const branch = `fixture/${name}-${t}`;
      const treePath = path.join(repo, ".worktrees", `w-${t}`);
      git(repo, ["worktree", "add", "-q", "-b", branch, treePath, "HEAD"]);
      trees.push({ path: treePath.replace(/\\/g, "/"), branch, project: name, parentBranch: "main", sha: "a".repeat(40), readAt: new Date().toISOString(), name: `w-${t}` });
    }
  }
  const cacheDir = path.join(dir, "logs", "cache");
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(path.join(cacheDir, "tree-cache.json"), JSON.stringify({ version: 1, at: new Date().toISOString(), trees, projects }), "utf8");
  return { dir, trees, projects };
}

test("the first jobs read answers inside the budget, from the seeded board, while the pass is still running", async (t) => {
  const { dir, trees, projects } = await seededBoard();
  // threads 1: this file is about the loop, not about a pool's throughput, and one worker keeps a fixture's spawns
  // from competing with the pass for the machine.
  const panel = await startPanel({ dir, config: { threads: 1 } });
  t.after(() => panel.stop());

  // THE READ THE ROW IS ABOUT, made the moment the port answers: a bounce is exactly when the manager and every
  // assistant wake come back and ask the board.
  const started = Date.now();
  const res = await fetch(`${panel.base}/api/jobs`);
  const text = await res.text();
  const readMs = Date.now() - started;
  assert.equal(res.status, 200);
  assert.ok(readMs < BUDGET_MS, `the first jobs read answered in ${readMs}ms, over the ${BUDGET_MS}ms budget`);

  const body = JSON.parse(text);
  const list = body.treeList;
  assert.ok(list, "the jobs read carries the board's list");
  assert.equal(list.rows.length, list.count, "the rows on the read are the rows the list counts");
  // THE PASS HAS NOT READ THESE ROWS YET. `cached` is the list's own statement that every row on it came from the
  // tree cache the last successful scan wrote - so this read WAS answered while the boot pass was still walking.
  assert.equal(list.cached, true, "the list is still the seeded one: the boot pass has not read these rows");
  assert.ok(list.cachedTrees > 0, "and it carries seeded rows");
  for (const tree of trees) {
    const row = list.rows.find((r) => r.path === tree.path);
    assert.ok(row, `the seeded row ${tree.path} is on the first read`);
    assert.equal(row.project, tree.project);
    assert.equal(row.cached, true);
  }

  // THE PANEL'S OWN SAMPLER AS THE WITNESS. `/api/diagnostics` serves lib/loop-lag.js's stats. The row's evidence is a
  // stall line whose activity names the boot pass, so that is what this gates: this host's boot also writes stalls
  // that belong to OTHER boot reads (a `board pass` reading the process table, a zero-CPU `session attribution` gap) -
  // they are named in the report beside this row as the floor this change does not move, and a gate on "no stall at
  // all" would fail on them for reasons that have nothing to do with the pass.
  const diag = await (await fetch(`${panel.base}/api/diagnostics`)).json();
  assert.ok(diag.loopLag, "the diagnostics read carries the loop sampler");
  const pauses = [diag.loopLag.lastStall, diag.loopLag.lastPause].filter(Boolean);
  for (const entry of pauses) {
    assert.notEqual(entry.activity, "full pass (boot)", `no stall was attributed to the boot pass (${JSON.stringify(entry)})`);
  }

  // THE PASS STILL FINISHES. The count comparison belongs to the control test below, where the fleet's tier is
  // explicit: a store seeded from the tree cache alone carries no `activityAt` (lib/tree-cache.js `normaliseProject`
  // keeps the fields a section draws with, and the tier signal is not one of them), so a fixture's projects read as
  // OLD and the pass rightly parks them on the hourly gate. What this test needs from the line is that the pass
  // REACHED its end while the panel was already answering.
  const line = await waitFor(
    () => {
      const found = panel.log().split(/\r?\n/).find((l) => l.includes("boot timing:"));
      return found || false;
    },
    { timeoutMs: 90_000, stepMs: 250, what: "the boot pass to report its timing line" },
  );
  assert.ok(line, "the panel wrote its boot timing line");
  assert.match(line, /mapped \d+ project\(s\).*slice\(s\)/s, `the line reports the pass: ${line.slice(0, 160)}`);
  const after = await fetch(`${panel.base}/api/jobs`);
  assert.equal(after.status, 200, "and the panel is still answering after it");
});

// ---- the completeness guarantee: a chunked pass is the same pass ------------------------------------------------

// A passport fixture: projects and trees the stub pool answers, with the store seeded so a cached boot maps instead
// of reading rows (the same shape test/boot-chunking.test.js drives, without the turnover hooks).
function fleetFixture() {
  const store = new Store();
  const list = [];
  for (let p = 0; p < 6; p += 1) {
    const name = `p${p}`;
    const base = `fixture/split/${name}`;
    const project = { name, path: base, remote: "origin", mainBranch: "main", tier: "recent" };
    list.push(project);
    store.patchProject(name, { path: base, remote: "origin", mainBranch: "main", metaAt: new Date().toISOString() });
    for (let t = 0; t < 4; t += 1) {
      store.seedCached({ project: name, path: `${base}${t ? `/.worktrees/t${t}` : ""}`, branch: `b${p}-${t}`, sha: "0".repeat(12), readAt: new Date().toISOString() });
    }
  }
  const scheduler = new Scheduler({
    config: { projects: list, scanMode: "all", threads: 2, bootMode: "cached", bootRowsPerProject: 10, bootBacklogSeconds: 120, fetchSeconds: -1 },
    store,
    pool: {
      isBusy: () => false,
      list: async (project) => ({
        trees: [0, 1, 2, 3].map((t) => ({ path: `${project.path}${t ? `/.worktrees/t${t}` : ""}`, branch: `b-${t}` })),
      }),
      meta: async () => ({ meta: { remoteRef: "origin/main", hasRemote: true, remoteTip: "abc1234" }, trees: null }),
      run: async ({ wtPath }) => ({ path: wtPath, name: "t", branch: "b", head: "0".repeat(12), ahead: 0, behind: 0, dirty: 0, untracked: 0 }),
    },
    getProjects: () => list,
    hosts: new Hosts({ file: null, seedFile: DEFAULT_SEED_FILE }),
    traffic: { hasPending: () => false },
  });
  scheduler.sessionRoots = async () => new Map();
  scheduler.claudeRoots = async () => new Map();
  scheduler.onBootSlice = () => {};
  return { scheduler, store, list };
}

const cacheOf = (store, file) => {
  const cache = new TreeCache({ file, log: () => {} });
  cache.writeFrom(store);
  const read = cache.read();
  return (read.trees || [])
    .map((t) => `${t.path}::${t.branch || ""}`)
    .sort();
};

test("a chunked pass scans what an unchunked one scans, and writes the same tree cache", async () => {
  // THE CHUNKED RUN: the real bootPass(), which takes a turn between projects and between a project's phases.
  const chunked = fleetFixture();
  const report = await chunked.scheduler.bootPass();
  assert.ok(report, "the pass returned its report");
  assert.ok(report.slices >= chunked.list.length, `the pass took ${report.slices} slice(s) for ${chunked.list.length} project(s)`);

  // THE CONTROL: the same pass with a budget that never takes a turn. This is what "unchunked" means here - identical
  // work, no yields - so the two reports are comparable number for number.
  const control = fleetFixture();
  const noTurns = { sliceMs: 0, yields: 0, spent: () => false, take: async () => false };
  control.scheduler.slice = noTurns;
  const controlReport = {
    at: new Date().toISOString(),
    totalMs: null,
    projects: 0,
    recentRead: 0,
    rowsScanned: 0,
    trees: 0,
    remoteAnswers: 0,
    remoteAnswerMs: 0,
    remotePending: 0,
    metaMs: 0,
    reconcileMs: 0,
    boardMs: 0,
    rowsMs: 0,
    slices: 0,
    perProject: [],
  };
  control.scheduler.bootReport = controlReport;
  try {
    await control.scheduler.fullPass({ discover: true, fetch: false, rows: true, boot: true });
  } finally {
    control.scheduler.bootReport = null;
  }
  assert.ok(controlReport.projects > 0, "the control pass reported too");
  assert.equal(noTurns.yields, 0, "the control took no turn at all");

  assert.equal(report.projects, controlReport.projects, "the same number of projects was walked");
  assert.equal(report.projects, control.list.length, "and it is every project in the fleet");
  assert.equal(report.trees, controlReport.trees, "the same number of trees was enumerated");
  assert.equal(report.trees, control.list.length * 4, "and it is every tree in the fleet");
  assert.equal(report.rowsScanned, controlReport.rowsScanned, "the same number of rows was read");
  assert.equal(report.rowsDeferred, controlReport.rowsDeferred, "and the same number was deferred to the backlog");

  const rows = (store) => [...store.rows.keys()].sort();
  assert.deepEqual(rows(chunked.store), rows(control.store), "the two passes left the same rows on the board");

  const file = (name) => path.join(mkdtempSync(path.join(os.tmpdir(), `wag-boot-cache-${name}-`)), "tree-cache.json");
  const a = file("chunked");
  const b = file("control");
  assert.deepEqual(cacheOf(chunked.store, a), cacheOf(control.store, b), "the tree cache holds the same entries either way");
});

// ---- the process table, off the panel's thread (queue row 1589) -----------------------------------------------
//
// The pass's row phase and the board pass both want the pids set, and the read that produced it was ONE `tasklist`
// on the panel's own thread: 1252 ms of held loop in the row's measurement, 21-1252 ms per spawn on this host. A
// fixture cannot pay that spawn, so this gates the two things a host cannot be asked to prove twice: the answer is
// still the REAL process table (a child this test started is on it), and the spawn that read it happened on a
// worker thread, not on the loop that serves /api/jobs.
test("the process table is read on a worker thread and still answers the live pids the callers check", async () => {
  // A real live child, so the assertion is about liveness and not about this process happening to be listed.
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore", windowsHide: true });
  try {
    const pids = await runningPids();
    assert.ok(pids instanceof Set, "the read answers a Set, which is what every caller indexes");
    assert.ok(pids.has(process.pid), "this test's own pid is on the table");
    assert.ok(pids.has(child.pid), `the live child ${child.pid} is on the table - a board claim against it would read live`);
    for (const pid of pids) assert.ok(Number.isInteger(pid) && pid >= 0, `a pid is a number (${pid})`);
    const stats = pidsReadStats();
    assert.ok(stats, "the read records what it cost");
    assert.ok(Number(stats.threadId) > 0, `the tasklist spawn ran on a worker thread (threadId ${stats.threadId}), not the panel's own`);
    assert.ok(stats.count >= pids.size, "its count covers the set it answered");
  } finally {
    child.kill();
  }
});


// ---- the boot's network reads, off the panel's thread (queue row 1590) -----------------------------------------
//
// `git ls-remote` (the boot's heads answer) and `git remote` (the base-ref probe every row's context asks) were the
// last two CreateProcess calls the boot paid for on the panel's own loop: 272-526 ms and 265-423 ms per spawn inside
// the boot window, once per project per TTL, while the pass walked the fleet. A fixture cannot pay the host's spawn,
// so this gates what the host cannot be asked to prove: a REAL boot pass - real Scheduler, real Pool, real worker
// threads, real git - over a fleet whose projects have a real `origin`, with both reads answered off the loop.
test("the boot's ls-remote and base-ref probe are answered on worker threads", async () => {
  // Two real repositories, each with a real `origin` bare repository two branches on it, so both network reads have
  // something true to answer.
  const dir = await mkdtemp(path.join(os.tmpdir(), "wag-boot-remote-reads-"));
  roots.push(dir);
  const repos = path.join(dir, "repos");
  await mkdir(repos, { recursive: true });
  const projects = [];
  for (let p = 0; p < 2; p += 1) {
    const name = `remote-${p}`;
    const repo = path.join(repos, name);
    const bare = path.join(dir, "remotes", `${name}.git`);
    mkdirSync(repo, { recursive: true });
    mkdirSync(bare, { recursive: true });
    git(bare, ["init", "-q", "--bare", "-b", "main"]);
    writeFileSync(path.join(repo, "README.md"), `${name}\n`, "utf8");
    git(repo, ["init", "-q", "-b", "main"]);
    configureRepo(repo);
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-q", "-m", `${name} base`]);
    git(repo, ["remote", "add", "origin", bare.replace(/\\/g, "/")]);
    git(repo, ["push", "-q", "origin", "main"]);
    projects.push({ name, path: repo.replace(/\\/g, "/"), remote: "origin", mainBranch: "main", hasRemote: true, tier: "recent" });
  }

  const store = new Store();
  const fleet = [];
  for (const project of projects) {
    fleet.push(project);
    store.patchProject(project.name, {
      path: project.path,
      remote: project.remote,
      mainBranch: project.mainBranch,
      metaAt: new Date().toISOString(),
    });
    // NO SEEDED ROWS, deliberately. A cached boot whose board already holds this project's rows parks the rows and
    // reads no remote answers for it (a boot paints what the cache holds and fills the backlog on the tick), so a
    // seeded fixture would never exercise either read. A project with no rows is the case that reads them: the boot
    // reconciles its trees, scans the row, and asks the heads and the base ref on the way.
  }
  const pool = new Pool(2);
  try {
    const scheduler = new Scheduler({
      config: {
        projects: fleet,
        scanMode: "all",
        threads: 2,
        bootMode: "cached",
        bootRowsPerProject: 10,
        bootBacklogSeconds: 120,
        fetchSeconds: -1,
        remoteCacheSeconds: 0,
      },
      store,
      pool,
      getProjects: () => fleet,
      hosts: new Hosts({ file: null, seedFile: DEFAULT_SEED_FILE }),
      traffic: { hasPending: () => false },
    });
    scheduler.sessionRoots = async () => new Map();
    scheduler.claudeRoots = async () => new Map();
    scheduler.onBootSlice = () => {};
    const report = await scheduler.bootPass();
    assert.ok(report && report.projects >= fleet.length, `the pass walked the fleet (${report?.projects} project(s))`);

    const stats = remoteReadStats();
    assert.ok(stats.last.heads, "the boot asked the remote for its heads");
    assert.match(stats.last.heads.command || "", /^git ls-remote --heads origin$/, `the read is the one the row named: ${stats.last.heads.command}`);
    assert.ok(stats.last.heads.threadId > 0, `the ls-remote ran on a worker thread (threadId ${stats.last.heads.threadId})`);
    assert.ok(stats.last.remotes, "and the base-ref probe read the checkout's remote names");
    assert.match(stats.last.remotes.command || "", /^git remote$/, `the probe is the base-ref one: ${stats.last.remotes.command}`);
    assert.ok(stats.last.remotes.threadId > 0, `the base-ref probe ran on a worker thread (threadId ${stats.last.remotes.threadId})`);
    assert.equal(stats.counts.loop, 0, `no network read was started on the panel's own thread during the pass (${JSON.stringify(stats.counts)})`);

    // AND THE ANSWERS ARE TRUE, read here on this thread from the same checkout: the heads the worker answered are
    // the heads `git ls-remote` gives, so the move did not change what the board reads.
    const here = await gitRead(projects[0], ["ls-remote", "--heads", "origin"], { timeoutMs: 15_000, kind: "heads" });
    assert.equal(here.ok, true);
    assert.match(here.out, /refs\/heads\/main/, "the worker answered the branch that is on the remote");
  } finally {
    await pool.close();
  }
});
