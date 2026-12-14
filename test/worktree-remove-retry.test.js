// The retry a Permission-denied removal gets, the failure that is reported when a tree never comes off disk, and the
// boot sweep that tries it again.
//
// The defect these pin: `git worktree remove --force` answered "failed to delete ...: Permission denied" on a landed
// tree, nothing retried, and the tree stayed on disk while its branch was deleted - clean, branchless and useless.
// Three rules come out of that, and each one is a test here:
//
//   1. a PERMISSION-DENIED removal is retried on a bounded clock (five attempts inside about twenty seconds), and the
//      attempt that takes the tree is the answer - a holder is usually a run that is a second away from exiting;
//   2. any OTHER error is one attempt and one sentence: a missing repository is a fact, not a race with a holder;
//   3. a removal that never succeeds NAMES THE PATH AND THE ERROR, leaves the branch intact, and records the tree so
//      the next boot's sweep can try again. Nothing in the answer says "cleaned up".
//
// The fixture is a real repository with a real worktree, and the failure is injected at the ONE seam git runs through
// (`run`), so the retry is proved against the module's own code rather than against a stand-in for it.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { childExec } from "../lib/child-tree.js";
import { applyCleanup, sweepStandingRemovals } from "../lib/cleanup-run.js";
import { deleteWorktreeRow, readLeftovers, removeWithRetry } from "../lib/worktree-remove.js";
import { configureRepo, git, slash } from "../tools/panel-testkit.mjs";

// Three attempts a few milliseconds apart: the SHAPE of the default (five attempts, 0/2/4/6/8s) is what the code
// uses, and the clock is the only thing this file shortens - no test waits twenty seconds for a holder to let go.
const FAST = [0, 1, 1];
const DENIED = "fatal: failed to delete 'work.txt': Permission denied";

const roots = [];
test.after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

/** A repo with one worktree on `feat/landed`, whose work is already on main (so `branch -d` would accept it). */
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "wtgui-retry-"));
  roots.push(root);
  const repo = path.join(root, "proj");
  await mkdir(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  await writeFile(path.join(repo, "README.md"), "# test\n", "utf8");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);
  const wt = path.join(repo, ".worktrees", "wt-landed");
  git(repo, ["worktree", "add", "-q", "-b", "feat/landed", wt]);
  await writeFile(path.join(wt, "work.txt"), "feat/landed\n", "utf8");
  git(wt, ["add", "."]);
  git(wt, ["commit", "-q", "-m", "work on feat/landed"]);
  // The branch's own change is on main: this is the landed tree the cleanup is allowed to drop.
  git(repo, ["merge", "-q", "--ff-only", "feat/landed"]);
  const head = git(repo, ["rev-parse", "feat/landed"]);
  const project = { name: "proj", path: repo, mainBranch: "main" };
  const row = { name: "wt-landed", path: slash(wt), branch: "feat/landed" };
  return { root, repo, wt, head, project, row, ledger: path.join(root, "state", "worktree-removals.json") };
}

const quiet = { list: () => [], check: () => ({ locked: false }) };

/**
 * The git runner a Permission-refused removal arrives through: its first `fails` `git worktree remove` calls answer
 * "Permission denied" and every other call is the real child process. `fails = Infinity` is a folder a process holds
 * for good.
 */
function deniedRun(fails = Infinity) {
  let left = fails;
  const calls = [];
  const run = async (bin, args, opts) => {
    if (bin === "git" && args.includes("worktree") && args.includes("remove")) {
      calls.push(args.join(" "));
      if (left > 0) {
        left -= 1;
        throw new Error(`Command failed: git ${args.join(" ")}\n${DENIED}`);
      }
    }
    return childExec(bin, args, opts);
  };
  run.calls = calls;
  return run;
}

test("a Permission-denied removal is retried, and the third attempt takes the tree", async () => {
  const f = await fixture();
  const run = deniedRun(2);

  const out = await deleteWorktreeRow({
    project: f.project,
    row: f.row,
    target: f.wt,
    jobs: quiet,
    locks: quiet,
    platform: "linux",
    run,
    retryDelays: FAST,
    leftoversFile: f.ledger,
  });

  assert.equal(out.ok, true, `the removal must succeed once the holder lets go: ${out.error || ""}`);
  assert.equal(out.attempts, 3, "two refusals, then the third attempt took it");
  assert.equal(run.calls.length, 3, "all three attempts reached git, and only the first two were refused");
  assert.equal(existsSync(f.wt), false, "the folder is gone");
  assert.doesNotMatch(git(f.repo, ["worktree", "list", "--porcelain"]), /wt-landed/, "and git no longer lists it");
  assert.deepEqual(readLeftovers(f.ledger), [], "a removal that succeeded leaves nothing standing");
});

test("a removal refused every time names the path and the error, keeps the branch, and records the tree", async () => {
  const f = await fixture();

  const out = await deleteWorktreeRow({
    project: f.project,
    row: f.row,
    target: f.wt,
    jobs: quiet,
    locks: quiet,
    platform: "linux",
    run: deniedRun(Infinity),
    retryDelays: FAST,
    leftoversFile: f.ledger,
  });

  assert.equal(out.ok, false, "a tree that is still there is a failure, not a cleanup");
  assert.equal(out.attempts, FAST.length, "the retry ran to its bound and then stopped");
  assert.equal(out.path, slash(f.wt), "the answer names the path");
  assert.match(out.error, /Permission denied/i, "and carries the filesystem's own words");
  assert.ok(out.error.includes(slash(f.wt)), `the sentence names the path too: ${out.error}`);
  assert.doesNotMatch(out.error, /cleaned up/i, "a failure never claims the tree was cleaned up");

  assert.equal(existsSync(f.wt), true, "the folder is still standing");
  assert.match(git(f.repo, ["branch", "--list", "feat/landed"]), /feat\/landed/, "and the branch is intact");

  const ledger = readLeftovers(f.ledger);
  assert.equal(ledger.length, 1, "the tree is recorded for the boot sweep");
  assert.equal(ledger[0].path.toLowerCase(), slash(f.wt).toLowerCase());
  assert.match(ledger[0].error, /Permission denied/i);
  assert.equal(ledger[0].attempts, FAST.length);
});

test("only a Permission-denied answer is retried; any other error is one attempt and one sentence", async () => {
  let calls = 0;
  const out = await removeWithRetry({
    path: "/r/.worktrees/x",
    attempt: () => {
      calls += 1;
      return { ok: false, error: "fatal: not a git repository (or any of the parent directories)" };
    },
    delays: FAST,
    sleep: async () => {},
  });

  assert.equal(calls, 1, "a fact about the tree is not a race with a holder");
  assert.equal(out.attempts, 1);
  assert.equal(out.ok, false);
  assert.equal(out.retried, false);
  assert.match(out.error, /not a git repository/);
});

test("a cleanup remove row that never gets the tree names the path and the error, and the branch survives", async () => {
  const f = await fixture();
  const plan = {
    main: "main",
    rows: [
      {
        path: slash(f.wt),
        branch: "feat/landed",
        head: f.head,
        dirty: false,
        dirtyFiles: [],
        ahead: 0,
        ageHours: 4,
        proof: { kind: "ancestor", detail: "feat/landed is an ancestor of main" },
        verdict: "remove",
        call: "remove",
        reason: "landed and past the age floor",
      },
    ],
  };

  const res = await applyCleanup({
    project: f.project,
    plan,
    jobs: quiet,
    locks: quiet,
    platform: "linux",
    removeTree: (args) => deleteWorktreeRow({ ...args, run: deniedRun(Infinity), retryDelays: FAST, leftoversFile: f.ledger }),
  });

  const result = res.rows[0].result;
  assert.equal(result.ok, false);
  assert.equal(res.counts.failed, 1);
  assert.equal(result.path, slash(f.wt), "the row's failure carries the path the reader has to look at");
  assert.ok(result.why.includes(slash(f.wt)), `the sentence names the path: ${result.why}`);
  assert.match(result.why, /Permission denied/i, "and the error");
  assert.equal(result.branchKept, true);
  assert.match(result.why, /the branch feat\/landed was kept/);
  assert.doesNotMatch(result.why, /cleaned up/i);

  assert.equal(existsSync(f.wt), true, "the tree is still there");
  assert.match(git(f.repo, ["branch", "--list", "feat/landed"]), /feat\/landed/, "the branch was NOT deleted");
});

test("the boot sweep retries a recorded tree, removes it, and clears the record", async () => {
  const f = await fixture();
  await deleteWorktreeRow({
    project: f.project,
    row: f.row,
    target: f.wt,
    jobs: quiet,
    locks: quiet,
    platform: "linux",
    run: deniedRun(Infinity),
    retryDelays: FAST,
    leftoversFile: f.ledger,
  });
  assert.equal(readLeftovers(f.ledger).length, 1, "the failed removal left the tree recorded");

  const out = await sweepStandingRemovals({
    projects: [f.project],
    jobs: quiet,
    locks: quiet,
    file: f.ledger,
    platform: "linux",
    retryDelays: FAST,
    removeTree: (args) => deleteWorktreeRow(args),
  });

  assert.equal(out.tried, 1);
  assert.deepEqual(out.removed.map((p) => p.toLowerCase()), [slash(f.wt).toLowerCase()]);
  assert.equal(out.failed.length, 0);
  assert.equal(out.standing, 0, "nothing is left standing");
  assert.equal(existsSync(f.wt), false, "the folder went on the second attempt");
  assert.deepEqual(readLeftovers(f.ledger), [], "and the record went with it");
});

test("a boot sweep that is refused again keeps the tree recorded, with the newest error", async () => {
  const f = await fixture();
  await deleteWorktreeRow({
    project: f.project,
    row: f.row,
    target: f.wt,
    jobs: quiet,
    locks: quiet,
    platform: "linux",
    run: deniedRun(Infinity),
    retryDelays: FAST,
    leftoversFile: f.ledger,
  });

  const out = await sweepStandingRemovals({
    projects: [f.project],
    jobs: quiet,
    locks: quiet,
    file: f.ledger,
    platform: "linux",
    retryDelays: FAST,
    removeTree: (args) => deleteWorktreeRow({ ...args, run: deniedRun(Infinity) }),
  });

  assert.equal(out.ok, false);
  assert.equal(out.tried, 1);
  assert.equal(out.failed.length, 1);
  assert.equal(out.failed[0].path.toLowerCase(), slash(f.wt).toLowerCase(), "the failure names the path");
  assert.match(out.failed[0].error, /Permission denied/i, "and the error");
  assert.equal(out.standing, 1, "the next boot still has work to do");
  assert.equal(existsSync(f.wt), true);
  assert.match(git(f.repo, ["branch", "--list", "feat/landed"]), /feat\/landed/, "and no branch was touched");
});

test("a recorded tree no project owns is dropped with its reason, never removed", async () => {
  const f = await fixture();
  await mkdir(path.dirname(f.ledger), { recursive: true });
  writeFileSync(
    f.ledger,
    `${JSON.stringify([{ path: slash(f.wt), project: "ghost", projectPath: "/nowhere/ghost", branch: null, error: "Permission denied", attempts: 5 }], null, 2)}\n`,
    "utf8",
  );

  const out = await sweepStandingRemovals({
    projects: [f.project],
    jobs: quiet,
    locks: quiet,
    file: f.ledger,
    platform: "linux",
    retryDelays: FAST,
    removeTree: (args) => deleteWorktreeRow(args),
  });

  assert.equal(out.tried, 1);
  assert.equal(out.dropped.length, 1, "the sweep says which record it could not act on");
  assert.match(out.dropped[0].why, /no project ghost/);
  assert.equal(out.removed.length, 0);
  assert.equal(existsSync(f.wt), true, "a record nothing owns never deletes a directory");
  assert.deepEqual(readLeftovers(f.ledger), [], "and it is not kept forever either");
});
