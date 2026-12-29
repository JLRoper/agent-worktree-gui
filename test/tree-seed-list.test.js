// THE BOOT'S TREE-NAME SWEEP ASKS THE POOL, AND STILL NAMES EVERY TREE IT NAMED (queue row 1588).
//
// The sweep seeds one `git worktree list` per project so a tree that predates the naming ledger is written down
// before any job event is judged. On this host ONE CreateProcess is the block - `git worktree list` measured
// 250-1894 ms of held loop - and the sweep ran it on the panel's own thread, four lanes wide, while the boot pass
// was walking the fleet. The panel's sampler then wrote `event loop stalled 1396ms ... activity: full pass (boot)`:
// the pass was what happened to be running, not what held the loop. A yield between projects cannot split a
// CreateProcess, so lib/tree-seed-list.js is the seam that lets the listing run in a worker.
//
// What is pinned here:
//
//   1. a pool is asked, and the in-process read is NOT made (the whole point: the spawn is in a worker thread);
//   2. a pool that refuses does not leave a project unnamed - the read falls back to this thread;
//   3. a caller with no pool (a probe, a bench) still gets its listing;
//   4. the worker really answers the SAME listing the in-process call does - a real Pool, a real worker thread, real
//      git, the same comparison test/meta-off-loop.test.js makes for the meta job.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Pool } from "../lib/pool.js";
import { treeListForSeed } from "../lib/tree-seed-list.js";
import { worktreeList } from "../lib/project.js";

const slash = (p) => String(p).replace(/\\/g, "/").toLowerCase();
const root = mkdtempSync(path.join(tmpdir(), "wag-tree-seed-list-"));
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    /* Windows keeps a handle on a directory a git process just used */
  }
});

const repo = path.join(root, "repo");
mkdirSync(repo, { recursive: true });
const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base");
// Two trees cut from main: with the checkout itself that is three entries in `git worktree list`, and only the two
// worktrees are trees a seed would name (the checkout is refused by name, not by the listing).
for (const branch of ["seed/one", "seed/two"]) {
  git("worktree", "add", "-q", "-b", branch, path.join(repo, ".worktrees", branch.replace("/", "-")), "main");
}
const project = { name: "repo", path: repo.replace(/\\/g, "/"), mainBranch: "main" };

test("a pool is asked and the in-process read is not made", async () => {
  const asked = [];
  const pool = {
    list: async (p) => {
      asked.push(p.name);
      return { trees: [{ path: `${project.path}/.worktrees/seed-one`, branch: "seed/one" }] };
    },
  };
  let readHere = 0;
  const trees = await treeListForSeed(project, {
    pool,
    listWorktrees: async () => {
      readHere += 1;
      return [];
    },
  });
  assert.deepEqual(asked, ["repo"], "the pool was asked for this project's listing");
  assert.equal(readHere, 0, "and no `git worktree list` was started on this thread");
  assert.equal(trees.length, 1);
  assert.equal(trees[0].branch, "seed/one");
});

test("a pool that answers a bare array is read the same way", async () => {
  const trees = await treeListForSeed(project, {
    pool: { list: async () => [{ path: `${project.path}/.worktrees/seed-two`, branch: "seed/two" }] },
    listWorktrees: async () => [],
  });
  assert.equal(trees.length, 1);
  assert.equal(trees[0].branch, "seed/two");
});

test("a refused job falls back to this thread rather than leaving the project unnamed", async () => {
  let readHere = 0;
  const trees = await treeListForSeed(project, {
    pool: {
      list: async () => {
        throw new Error("SCAN_QUEUE_DEFERRED: the queue is full");
      },
    },
    listWorktrees: async (p) => {
      readHere += 1;
      assert.equal(p, project.path, "the fallback is handed the project's path");
      return [{ path: `${project.path}/.worktrees/seed-one`, branch: "seed/one" }];
    },
  });
  assert.equal(readHere, 1, "the fallback read the listing");
  assert.equal(trees.length, 1, "and the tree was still named");
});

test("a caller with no pool reads it itself, exactly as before", async () => {
  let readHere = 0;
  const trees = await treeListForSeed(project, {
    listWorktrees: async () => {
      readHere += 1;
      return [];
    },
  });
  assert.equal(readHere, 1);
  assert.deepEqual(trees, []);
});

// The worker branch itself, not a stub: a real Pool, a real worker thread, a real git inside it. If the pool's
// `worktrees` job ever answered a different shape, the boot's sweep would still seed nothing and no unit test above
// would notice.
test("the pool answers the same listing the in-process read does", async () => {
  const direct = await worktreeList(project.path);
  const pool = new Pool(1);
  try {
    const got = await treeListForSeed(project, { pool, listWorktrees: () => assert.fail("the worker answered, so nothing was read here") });
    const mine = got.map((t) => slash(t.path)).sort();
    const theirs = direct.map((t) => slash(t.path)).sort();
    assert.deepEqual(mine, theirs, "the worker's listing is the loop's listing");
    assert.ok(
      mine.includes(slash(path.join(repo, ".worktrees", "seed-one"))),
      `the worktree is listed: ${mine.join(", ")}`,
    );
  } finally {
    pool.close();
  }
});
