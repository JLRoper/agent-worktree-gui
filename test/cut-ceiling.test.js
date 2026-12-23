// A CUT THAT DIES HAS A CEILING WITH A NUMBER IN IT, AND LEAVES NOTHING BEHIND (queue row 1468).
//
// Row 1455 measured where a cut's 90 s goes (docs/reports/slow-cut-90s-2026-12-23.html, tools/measure-cut-phases.mjs):
// the checkout inside `git worktree add` owns 3.2 to 4.3 s of a healthy 8.1 to 8.9 s cut, 11.3 s of file writes with
// 32 scans beside it, and the whole 90 s when the box stops scheduling. The three cuts that died had spent 25 s on a
// fresh-base fetch that timed out and then the whole 90 s on the checkout, and their error named the COMMAND
// (`git -C ... timed out after 90s`), not the phase. What they left behind was a 0-commit tree that the spawn check
// then read as FINISHED and refused the row for as "already finished (NO COMMITS, ...)".
//
// What is pinned here:
//
//   1. the ceilings are ONE decision: three named shares that add up to the cut's 90 s, with the checkout's number
//      well above the heaviest checkout the instrument reproduces and half of what it used to be;
//   2. a starved checkout says which phase gave up, with the numbers, and a real `fatal:` from git is never dressed
//      as a ceiling;
//   3. a half-cut tree - the shape a killed add leaves, registered, `locked initializing`, 0 commits - is taken back
//      off the disk by the panel, directory, git's record AND the branch this cut made;
//   4. a branch that carries a commit of its own is never deleted by that cleanup;
//   5. the child cut and the SPAWN cut both use the stated ceiling and both run the cleanup, driven through their
//      real code with a real repository.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { panelChildren } from "../lib/child-tree.js";
import { cutChildWorktree } from "../lib/child-worktree.js";
import { gitIn } from "../lib/scan.js";
import { landedTreeCut } from "../lib/reuse-policy.js";
import { discardHalfCutTree } from "../lib/worktree-remove.js";
import {
  CHECKOUT_CEILING_MS,
  CUT_CEILING_MS,
  FETCH_CEILING_MS,
  READS_CEILING_MS,
  checkoutCeilingFailure,
  cutCeilingError,
  msText,
  timedOut,
} from "../lib/cut-ceiling.js";
import { configureRepo, git, slash } from "../tools/panel-testkit.mjs";

const TURNOVER = "20261201_0140_TASK-853_parentWork";
const TIMEOUT = "git -C … worktree add timed out after 45s - its process tree was killed";

const roots = [];
test.after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

function commit(repo, file, text, message) {
  writeFileSync(path.join(repo, file), text);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", message);
}

// One repository with a main, and (when `withParent`) a turnover branch standing in its own worktree - the parent a
// child cut is allowed to have.
function fixture({ withParent = false } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-ceiling-"));
  roots.push(root);
  const repo = path.join(root, "proj");
  mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  configureRepo(repo);
  commit(repo, "base.txt", "base\n", "main: base");
  if (!withParent) return { root, repo, mainSha: git(repo, "rev-parse", "main").trim() };
  const parentTree = path.join(repo, ".worktrees", "the-turnover");
  git(repo, "worktree", "add", "-q", "-b", TURNOVER, parentTree);
  commit(parentTree, "parent.txt", "the parent's work\n", "parent: its own commit");
  return { root, repo, parentTree, parentSha: git(parentTree, "rev-parse", "HEAD").trim() };
}

test("the ceilings are one decision: three shares of the 90 s, with the checkout's share lowered and stated", () => {
  assert.equal(FETCH_CEILING_MS + CHECKOUT_CEILING_MS + READS_CEILING_MS, CUT_CEILING_MS, "the shares must add up to the cut's own ceiling");
  assert.equal(CUT_CEILING_MS, 90_000, "a cut's worst case is the number the reader already knew");
  // A RAISE HAS TO CHANGE THIS LINE AND SAY WHY, with a number the instrument reproduces: the report's load-32 arm
  // measured a 11.3 s checkout, so 45 s is four times the heaviest one there is, and half of the old 90 s.
  assert.equal(CHECKOUT_CEILING_MS, 45_000);
  assert.ok(CHECKOUT_CEILING_MS > 11_300 * 3, "the ceiling must stay well above the heaviest checkout the instrument reproduces (11.3 s at 32 scans)");
  assert.ok(CHECKOUT_CEILING_MS < 90_000, "the checkout may not keep the whole cut's 90 s to itself");
  assert.equal(FETCH_CEILING_MS, 25_000, "the fetch keeps the bound lib/fresh-base.js already runs under");
  assert.equal(msText(45_000), "45,000 ms");
});

test("a starved checkout is named by phase, with its numbers and what was cleaned", () => {
  const failure = checkoutCeilingFailure({
    elapsed: 45_032,
    spent: { fetchMs: 25_000 },
    cleanup: { ok: true, anything: true, sentence: "the half-cut tree .worktrees/a was removed (its directory and git's worktree record)" },
  });
  assert.match(failure.message, /CHECKOUT phase/, "the phase must be named");
  assert.match(failure.message, /45,032 ms/, "how long it ran");
  assert.match(failure.message, /45,000 ms/, "the ceiling it hit");
  assert.match(failure.message, /the fetch before it spent 25,000 ms of its 25,000 ms ceiling/, "what the fetch before it spent");
  assert.match(failure.message, /was removed/, "what happened to the half-cut tree");
  assert.equal(failure.facts.phase, "checkout");
  assert.equal(failure.facts.budgetMs, CUT_CEILING_MS);

  // A directory that was never made says so, rather than claiming a removal.
  const nothing = checkoutCeilingFailure({ elapsed: 45_000, cleanup: { ok: true, anything: false, sentence: "nothing had been made yet, so nothing was left behind" } });
  assert.match(nothing.message, /nothing was left behind/);

  // GIT'S OWN REFUSAL IS NOT A CEILING: a branch that already exists keeps git's words.
  const fatal = new Error("fatal: a branch named wtgui/x already exists");
  assert.equal(cutCeilingError(fatal, { elapsed: 1 }), fatal, "a refusal must not be rewritten as a claim about the machine");
  assert.equal(timedOut(fatal), false);

  // A supervisor deadline IS one, and the error carries the code a caller can branch on.
  const starved = cutCeilingError(new Error(TIMEOUT), { elapsed: 45_000, cleanup: null });
  assert.equal(starved.code, "cut-checkout-ceiling");
  assert.equal(starved.phase, "checkout");
  assert.match(starved.message, /CHECKOUT phase/);
  assert.match(starved.message, /what it left behind could not be checked/i);
});

test("a half-cut tree the panel's own cut left is taken back off the disk: directory, record and the branch it made", async () => {
  const { repo, mainSha } = fixture();
  const tree = path.join(repo, ".worktrees", "half-cut-abc123");
  const branch = "wtgui/half-cut-abc123";
  // THE SHAPE A KILLED ADD LEAVES, made deterministically: git has made the branch and the worktree, the checkout
  // finished, and the record still carries the `locked initializing` a kill leaves behind (git sets that lock with
  // this reason while it initialises a worktree).
  git(repo, "worktree", "add", "-q", "-b", branch, tree, "main");
  git(repo, "worktree", "lock", "--reason", "initializing", tree);
  assert.match(git(repo, "worktree", "list", "--porcelain"), /locked initializing/, "the fixture must carry the lock a killed add leaves");
  // AND IT IS EXACTLY THE TREE THE SPAWN CHECK CALLS FINISHED: 0 commits of its own, nothing dirty.
  assert.equal(git(repo, "rev-list", "--count", `main..${branch}`).trim(), "0");
  assert.equal(git(tree, "status", "--porcelain").trim(), "");
  const refused = landedTreeCut({ row: { path: slash(tree), branch, verdict: "NO COMMITS", ahead: 0, dirty: 0 }, taskId: 1468, mainBranch: "main" });
  assert.equal(refused.refusal.code, "tree_landed");
  assert.match(refused.refusal.reason, /already finished \(NO COMMITS, branch wtgui\/half-cut-abc123, 0 commits ahead of main\)/);

  const out = await discardHalfCutTree({ projectPath: repo, target: tree, branch, startSha: mainSha, createdBranch: true });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.removedDirectory, true);
  assert.equal(out.removedRegistration, true);
  assert.equal(out.removedBranch, true);
  assert.match(out.sentence, /was removed \(its directory and git's worktree record, and the branch wtgui\/half-cut-abc123 this cut made\)/);
  assert.equal(existsSync(tree), false, "the directory is gone");
  assert.doesNotMatch(git(repo, "worktree", "list", "--porcelain"), /half-cut-abc123/, "git no longer registers it");
  assert.equal(git(repo, "branch", "--list", branch).trim(), "", "the branch this cut made is gone too, so the next attempt can cut it again");
});

test("a branch that carries a commit of its own is never deleted by the cleanup", async () => {
  const { repo, mainSha } = fixture();
  const tree = path.join(repo, ".worktrees", "kept");
  const branch = "feature/kept";
  git(repo, "worktree", "add", "-q", "-b", branch, tree, "main");
  commit(tree, "work.txt", "somebody's work\n", "the branch's own commit");
  git(repo, "worktree", "lock", "--reason", "initializing", tree);

  const out = await discardHalfCutTree({ projectPath: repo, target: tree, branch, startSha: mainSha, createdBranch: true });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.removedDirectory, true, "the half-written directory still goes");
  assert.equal(out.removedBranch, false, "a branch with a commit of its own is somebody's work");
  assert.match(out.branchKept, /carries a commit of its own/);
  assert.equal(existsSync(tree), false);
  assert.match(git(repo, "branch", "--list", branch), /feature\/kept/, "the branch survives");
  assert.equal(git(repo, "rev-parse", branch).trim().length, 40);

  // And a branch that STOOD before the cut is kept even when it has no commit of its own: `createdBranch: false`.
  const stood = path.join(repo, ".worktrees", "stood");
  git(repo, "worktree", "add", "-q", "-b", "feature/stood", stood, "main");
  const kept = await discardHalfCutTree({ projectPath: repo, target: stood, branch: "feature/stood", startSha: mainSha, createdBranch: false });
  assert.equal(kept.ok, true, kept.error);
  assert.equal(kept.removedBranch, false);
  assert.match(kept.branchKept, /stood before this cut/);
  assert.match(git(repo, "branch", "--list", "feature/stood"), /feature\/stood/);
});

test("nothing was made is not a removal: the cleanup says so, and the project's checkout is refused", async () => {
  const { repo } = fixture();
  const out = await discardHalfCutTree({ projectPath: repo, target: path.join(repo, ".worktrees", "never-made"), branch: "wtgui/never", startSha: "0".repeat(40), createdBranch: true });
  assert.equal(out.ok, true);
  assert.equal(out.anything, false);
  assert.equal(out.removedBranch, false);
  assert.match(out.sentence, /nothing was made|nothing had been made/);

  const checkout = await discardHalfCutTree({ projectPath: repo, target: repo });
  assert.equal(checkout.ok, false);
  assert.match(checkout.error, /project's own checkout/);
});

test("the child cut reports the CHECKOUT phase and leaves no directory, record or branch", async () => {
  const { repo, parentSha } = fixture({ withParent: true });
  const captured = {};
  // The seam does the REAL add (so the tree, the branch and git's record are real) and then answers the supervisor's
  // deadline - which is the one shape where the checkout finished and the cut still died: a clean 0-commit tree.
  const run = async (dir, args, ms) => {
    if (args[0] === "worktree" && args[1] === "add") {
      const real = await gitIn(dir, args, 60_000);
      if (!real.ok) return real;
      captured.branch = args[3];
      captured.path = args[4];
      captured.tip = (await gitIn(dir, ["rev-parse", captured.branch], 15_000)).out.trim();
      captured.ahead = (await gitIn(dir, ["rev-list", "--count", `${args[5]}..${captured.branch}`], 15_000)).out.trim();
      return { ok: false, out: "", err: TIMEOUT };
    }
    return gitIn(dir, args, ms);
  };

  const cut = await cutChildWorktree({ repoDir: repo, parentBranch: TURNOVER, tag: "b2c3d4", run, onLog: () => {} });
  assert.equal(cut.ok, false, "the cut must fail when its checkout hits the ceiling");
  assert.equal(cut.phase, "checkout");
  assert.match(cut.error, /CHECKOUT phase/);
  assert.match(cut.error, /45,000 ms/);
  assert.match(cut.error, /was removed/);
  // The tree the cut died on WAS a 0-commit tree at the parent's tip - the shape the spawn check refuses.
  assert.equal(captured.tip, parentSha);
  assert.equal(captured.ahead, "0");
  // And it is gone: no directory, no record, no branch.
  assert.equal(existsSync(cut.path), false);
  assert.doesNotMatch(git(repo, "worktree", "list", "--porcelain"), /parent-work-b2c3d4/);
  assert.equal(git(repo, "branch", "--list", cut.branch).trim(), "");
  // The parent's own tree and commit are untouched.
  assert.equal(git(repo, "rev-parse", TURNOVER).trim(), parentSha);
  assert.equal(existsSync(path.join(repo, ".worktrees", "the-turnover", "parent.txt")), true);
});

test("the SPAWN cut runs the stated ceiling, and hands the cleanup the branch and the commit it started from", async () => {
  const { repo, mainSha } = fixture();
  const jobs = new Jobs({
    config: { apiServer: { url: "http://127.0.0.1:1" }, jobsFile: path.join(repo, "logs", "jobs.json"), branchParentsFile: path.join(repo, "logs", "parents.json"), jobMaxRuntimeSeconds: 60 },
    onEvent: () => {},
    onLog: () => {},
  });
  const seen = { timeouts: [], discard: [] };
  const realExec = panelChildren.exec.bind(panelChildren);
  panelChildren.exec = async (scope, bin, args = [], opts = {}) => {
    if (bin === "git" && args[2] === "worktree" && args[3] === "add") {
      seen.timeouts.push(opts.timeout);
      throw new Error(TIMEOUT);
    }
    return realExec(scope, bin, args, opts);
  };
  jobs.discardHalfCut = async (args = {}) => {
    seen.discard.push(args);
    return { ok: true, anything: true, removedBranch: true, sentence: "the half-cut tree .worktrees/probe was removed (its directory and git's worktree record, and the branch it made)" };
  };
  try {
    await assert.rejects(
      () => jobs.makeWorktree(repo, "probe the cut's ceiling", { project: "demo", title: "probe the ceiling", from: "main" }),
      (e) => {
        assert.equal(e.code, "cut-checkout-ceiling");
        assert.equal(e.phase, "checkout");
        assert.match(e.message, /CHECKOUT phase/);
        assert.match(e.message, /was removed/);
        return true;
      },
    );
  } finally {
    panelChildren.exec = realExec;
  }
  assert.deepEqual(seen.timeouts, [CHECKOUT_CEILING_MS], "the cut asks the supervisor for the stated ceiling, not a private 90 s");
  assert.equal(seen.discard.length, 1, "a failed cut hands its half-cut directory to the panel's cleanup");
  assert.equal(slash(seen.discard[0].target).includes("/.worktrees/"), true);
  assert.equal(seen.discard[0].createdBranch, true);
  assert.equal(seen.discard[0].startSha, mainSha);
});
