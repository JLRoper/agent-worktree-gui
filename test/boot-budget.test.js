// THE BOOT'S SPAWN BUDGET, where it is spent: a project's row block reads the facts its rows share ONCE (one
// `for-each-ref` per base ref + one `log --no-walk`) so each row pays only its own `status`, and every row still
// RETURNS the same row - the property queue row 1283 bought (a row draws before its remote answer) has to survive a
// change to how many processes answered it. Queue row 1288.
//
// The process counts here are exact, not timing: a fixture tree tracker records every `git` a scan starts, so a test
// says "one process" and means it.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { forgetScanCaches, projectRowFacts, scanWorktree, setChildTracker } from "../lib/scan.js";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";
import { git } from "../tools/panel-testkit.mjs";

const pexec = promisify(execFile);
const root = mkdtempSync(path.join(tmpdir(), "wag-boot-budget-"));
after(() => {
  // Windows keeps a handle on a directory a just-finished git process used; the fixture is disposable.
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    /* the OS sweeps its own temp */
  }
});
const p = (...s) => path.join(root, ...s).replace(/\\/g, "/");
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "echo" };

// A tracker that records every git a scan starts and then runs the real thing, in the shape lib/scan.js asks for.
const SPAWN = /^(status|log|rev-list|for-each-ref|worktree|remote|cherry|merge-base|reflog|rev-parse)$/;
const kinds = (calls) => calls.map((c) => c.split(" ").find((t) => SPAWN.test(t)) || c.split(" ")[0]);

function recordingTracker() {
  const calls = [];
  const tree = {
    calls,
    exec: async (_scope, bin, args) => {
      calls.push(args.slice(2).join(" "));
      const { stdout } = await pexec(bin, args, { timeout: 60000, maxBuffer: 32 * 1024 * 1024, env: GIT_ENV, windowsHide: true });
      return { stdout, stderr: "", pid: null };
    },
    killScope: async () => {},
    has: () => false,
    release: () => {},
    adopt: () => null,
  };
  setChildTracker(tree);
  return tree;
}

let n = 0;
function commit(dir, file) {
  writeFileSync(path.join(dir, file), `${file} ${++n}\n`);
  git(dir, "add", file);
  git(dir, "commit", "-q", "-m", file);
}

// origin (bare) <- project checkout `main`, and two worktree branches cut from it, each one commit ahead.
git(root, "init", "-q", "--bare", "-b", "main", p("origin.git"));
git(root, "clone", "-q", p("origin.git"), p("project"));
git(p("project"), "switch", "-q", "-C", "main");
commit(p("project"), "base.txt");
git(p("project"), "push", "-q", "-u", "origin", "main");
const branches = ["alpha", "beta"];
for (const branch of branches) {
  git(p("project"), "worktree", "add", "-q", "-b", branch, p("wt-" + branch), "main");
  commit(p("wt-" + branch), `${branch}.txt`);
  git(p("project"), "push", "-q", "-u", "origin", branch);
}
const PROJECT = { name: "fixture", path: p("project"), remote: "origin", mainBranch: "main" };
const CTX = { remoteRef: "origin/main", mainBranch: "main", remote: "origin", bases: [], parents: [] };
const tipOf = (branch) => git(p("project"), "rev-parse", `refs/heads/${branch}`);

test("the project's row facts answer every row's count and date in two git processes", async () => {
  const tree = recordingTracker();
  const facts = await projectRowFacts(PROJECT.path, { refs: ["origin/main"], branches, heads: [] });
  assert.deepEqual(
    kinds(tree.calls),
    ["for-each-ref", "log"],
    "one read of the refs and one read of the dates, whatever the row count",
  );
  for (const branch of branches) {
    const hit = facts.counts[`origin/main::${branch}`];
    assert.ok(hit, `${branch} has a batched count`);
    assert.equal(hit.sha, tipOf(branch), "keyed by the tip the count was computed for");
    assert.equal(hit.ahead, 1, "one commit ahead of main");
    assert.equal(hit.behind, 0);
    assert.equal(facts.dates[hit.sha], git(PROJECT.path, "log", "-1", "--format=%cI", hit.sha).trim(), "the commit's own date");
  }
});

test("a row read with the project's facts starts ONE process and returns the same row", async () => {
  const facts = await projectRowFacts(PROJECT.path, { refs: ["origin/main"], branches, heads: [] });
  const wt = p("wt-alpha");

  forgetScanCaches({ all: true });
  const tree = recordingTracker();
  const batched = await scanWorktree(wt, { ...CTX, batch: facts }, "fast");
  assert.deepEqual(kinds(tree.calls), ["status"], "the count and the date came from the project read");

  forgetScanCaches({ all: true });
  const unbatchedTree = recordingTracker();
  const plain = await scanWorktree(wt, { ...CTX }, "fast");
  assert.deepEqual(kinds(unbatchedTree.calls), ["status", "log", "rev-list"], "the old path, for contrast");

  assert.deepEqual(batched, plain, "the row a batched read returns is the row the per-row read returned");
  assert.equal(batched.ahead, 1);
  assert.equal(batched.lastCommit, plain.lastCommit);
  assert.ok("dirty" in batched && "untracked" in batched, "the working-tree fields are still read, from status");

  // THE WORKING TREE IS THE HALF A BATCH MUST NOT TOUCH: an uncommitted edit and an untracked file are the row's own
  // `status`, and they must read the same whether the count and the date came from the project or from the row.
  writeFileSync(path.join(wt, "base.txt"), "edited, not committed\n");
  writeFileSync(path.join(wt, "untracked.txt"), "new file\n");
  forgetScanCaches({ all: true });
  recordingTracker();
  const batchedDirty = await scanWorktree(wt, { ...CTX, batch: facts }, "fast");
  forgetScanCaches({ all: true });
  recordingTracker();
  const plainDirty = await scanWorktree(wt, { ...CTX }, "fast");
  assert.deepEqual(batchedDirty, plainDirty, "a dirty row is the same row either way");
  assert.equal(batchedDirty.dirty, 1, "the modified file is counted");
  assert.equal(batchedDirty.untracked, 1, "the untracked file is counted");
});

test("a batch computed for another sha is not used: the row reads its own count", async () => {
  const facts = await projectRowFacts(PROJECT.path, { refs: ["origin/main"], branches, heads: [] });
  // The branch moves after the batch was read.
  commit(p("wt-alpha"), "moved.txt");
  const moved = tipOf("alpha");
  assert.notEqual(facts.counts["origin/main::alpha"].sha, moved, "the fixture moved the tip the batch knows");

  forgetScanCaches({ all: true });
  const tree = recordingTracker();
  const row = await scanWorktree(p("wt-alpha"), { ...CTX, batch: facts }, "fast");
  assert.equal(row.headFull, moved);
  assert.equal(row.ahead, 2, "the row's own count for its own head, not the batch's 1");
  assert.ok(tree.calls.some((c) => c.startsWith("rev-list")), "a stale count falls back to the row's own rev-list");
});

// ---- the project block: one facts job per project, a row still reads when the facts job fails -------------------

function bootScheduler({ rows = 3, facts, failFacts = false } = {}) {
  const store = new Store();
  const project = { name: "fixture", path: PROJECT.path, remote: "origin", mainBranch: "main", tier: "recent" };
  const calls = { rowFacts: [], run: [] };
  const pool = {
    isBusy: () => false,
    meta: async () => ({ meta: { remoteRef: "origin/main", hasRemote: true, remoteTip: "abc1234" }, trees: null }),
    rowFacts: async (proj, arg) => {
      calls.rowFacts.push({ project: proj.name, ...arg });
      if (failFacts) throw new Error("the queue refused");
      return facts || { counts: {}, dates: {} };
    },
    run: async (task) => {
      calls.run.push(task);
      return { path: task.wtPath, name: path.basename(task.wtPath), branch: `b${calls.run.length}`, head: "abc1234", ahead: 0, behind: 0, dirty: 0, untracked: 0 };
    },
  };
  const scheduler = new Scheduler({ config: { projects: [project], scanMode: "all" }, store, pool, getProjects: () => [project] });
  scheduler.reconcile = async () => ({ ok: true, listed: 0 });
  scheduler.sessionRoots = async () => new Map();
  scheduler.claudeRoots = async () => new Map();
  scheduler.stopped = false;
  store.patchProject(project.name, { path: project.path, remote: "origin", mainBranch: "main" });
  for (let i = 0; i < rows; i += 1) {
    store.seedCached({ project: project.name, path: p(`row-${i}`), name: `row-${i}`, branch: `row-${i}`, sha: "abc1234" });
  }
  return { scheduler, project, calls, store };
}

test("a boot's row block reads the project's facts ONCE and hands them to every row", async () => {
  const facts = { counts: { "origin/main::row-0": { sha: "abc1234", ahead: 0, behind: 0 } }, dates: {} };
  const { scheduler, project, calls } = bootScheduler({ rows: 3, facts });

  await scheduler.fullPassProject(project, { boot: true, rows: true, fetch: false });

  assert.equal(calls.rowFacts.length, 1, "one facts job for the project, not one per row");
  assert.equal(calls.rowFacts[0].project, "fixture");
  assert.ok(calls.rowFacts[0].branches.length >= 1, "the rows' branches are what it asks for");
  assert.equal(calls.run.length, 3, "the three rows are read");
  for (const task of calls.run) assert.deepEqual(task.ctx.batch, facts, "every row's scan carries the project's facts");
});

test("a refused facts job leaves the rows unbatched rather than unread", async () => {
  const { scheduler, project, calls } = bootScheduler({ rows: 2, failFacts: true });

  await scheduler.fullPassProject(project, { boot: true, rows: true, fetch: false });

  assert.equal(calls.rowFacts.length, 1);
  assert.equal(calls.run.length, 2, "both rows were still read");
  for (const task of calls.run) assert.equal(task.ctx.batch, null, "no facts means each row asks git itself");
});

test("a project with one row pays no facts job", async () => {
  const { scheduler, project, calls } = bootScheduler({ rows: 1 });

  await scheduler.fullPassProject(project, { boot: true, rows: true, fetch: false });

  assert.equal(calls.rowFacts.length, 0, "one row cannot be batched into a saving");
  assert.equal(calls.run.length, 1);
  assert.equal(calls.run[0].ctx.batch, null);
});
