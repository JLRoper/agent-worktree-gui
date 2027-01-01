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
  PARTIAL_CLONE_CHECKOUT_CEILING_MS,
  READS_CEILING_MS,
  SUPERVISOR_GIT_CEILING_MS,
  checkoutCeilingForRepo,
  checkoutCeilingFailure,
  checkoutCeilingMs,
  cutCeilingBudgetMs,
  cutCeilingError,
  msText,
  partialCloneFilter,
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

// A PARTIAL CLONE'S CHECKOUT IS A DIFFERENT COST, SO IT GETS A DIFFERENT NUMBER (queue row 1786). The number is pinned
// against the measurement that chose it, and against the supervisor's clamp that it must stay UNDER - a ceiling above
// that clamp is silently cut back to it, and a reader would get `timed out after 120s` instead of the phase sentence.
test("a partial clone's checkout has its own ceiling, chosen against the measured 44,370 ms and under the supervisor's clamp", () => {
  assert.equal(PARTIAL_CLONE_CHECKOUT_CEILING_MS, 115_000, "the partial clone's checkout ceiling is one stated number");
  assert.ok(PARTIAL_CLONE_CHECKOUT_CEILING_MS > 44_370 * 2, "it must be more than twice the 44,370 ms a checkout with every blob cached took on this host");
  assert.ok(PARTIAL_CLONE_CHECKOUT_CEILING_MS > 46_392, "and above the 46,392 ms the cut that died at 45,000 ms had spent");
  assert.ok(
    PARTIAL_CLONE_CHECKOUT_CEILING_MS < SUPERVISOR_GIT_CEILING_MS,
    "it must stop short of the supervisor's hard cap on a git child, or the panel's own phase sentence never fires",
  );
  assert.equal(SUPERVISOR_GIT_CEILING_MS, 120_000, "the clamp is lib/child-tree.js HELPER_LIMITS.git, restated here");
  assert.equal(checkoutCeilingMs({ partialClone: false }), CHECKOUT_CEILING_MS, "a full clone keeps the 45,000 ms share");
  assert.equal(checkoutCeilingMs({ partialClone: true }), PARTIAL_CLONE_CHECKOUT_CEILING_MS);
  assert.equal(checkoutCeilingMs(), CHECKOUT_CEILING_MS, "the default answer is the full clone's, never the longer one");
  assert.equal(cutCeilingBudgetMs({ partialClone: false }), 90_000, "a full clone's cut is still the 90 s a reader knows");
  assert.equal(cutCeilingBudgetMs({ partialClone: true }), 160_000, "a partial clone's cut is fetch + checkout + reads, stated");
});

// WHAT MAKES A REPO A PARTIAL CLONE IS ONE LOCAL CONFIG READ. The parse is pinned on git's own two lines, and the
// probe answers the FULL clone's ceiling whenever that read does not answer - a cut is never handed a longer ceiling
// on the strength of a read that failed.
test("the clone's shape is read from git config, and a read that fails answers the full clone's ceiling", async () => {
  assert.equal(
    partialCloneFilter("remote.origin.promisor true\nremote.origin.partialclonefilter blob:none"),
    "blob:none",
    "git's own two lines name the filter",
  );
  assert.equal(partialCloneFilter("remote.origin.promisor true"), "promisor", "a promisor with no filter named still means network per blob");
  assert.equal(partialCloneFilter("remote.origin.promisor false"), null, "a promisor switched off is a full clone");
  assert.equal(partialCloneFilter(""), null);
  assert.equal(partialCloneFilter(null), null);

  const asked = [];
  const partial = await checkoutCeilingForRepo("/repo/partial", async (repo, args) => {
    asked.push({ repo, args });
    return "remote.origin.promisor true\nremote.origin.partialclonefilter blob:none";
  });
  assert.equal(partial.partialClone, true);
  assert.equal(partial.ceilingMs, PARTIAL_CLONE_CHECKOUT_CEILING_MS);
  assert.equal(partial.budgetMs, 160_000);
  assert.equal(partial.filter, "blob:none");
  assert.equal(asked.length, 1, "one config read decides it");
  assert.deepEqual(asked[0].args.slice(0, 2), ["config", "--get-regexp"], "the read is a config read, nothing else");

  const full = await checkoutCeilingForRepo("/repo/full", async () => null);
  assert.equal(full.partialClone, false);
  assert.equal(full.ceilingMs, CHECKOUT_CEILING_MS);

  const failed = await checkoutCeilingForRepo("/repo/late", async () => {
    throw new Error("git config timed out");
  });
  assert.equal(failed.partialClone, false, "a read that threw is not evidence of a partial clone");
  assert.equal(failed.ceilingMs, CHECKOUT_CEILING_MS);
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

  // A PARTIAL CLONE IS NOT CALLED A STARVED BOX (queue row 1786): the sentence names the shape, the fuller ceiling and
  // the fuller budget, and it quotes the measurement that chose the number.
  const partial = checkoutCeilingFailure({
    elapsed: 115_032,
    partialClone: true,
    cleanup: { ok: true, anything: false, sentence: "nothing had been made yet, so nothing was left behind" },
  });
  assert.match(partial.message, /115,000 ms/, "the ceiling it hit is the partial clone's own");
  assert.match(partial.message, /PARTIAL CLONE/, "the shape must be named");
  assert.match(partial.message, /44,370 ms/, "the measurement the number was chosen against is quoted");
  assert.doesNotMatch(partial.message, /stopped scheduling/, "a partial clone's slow checkout is not a starved box");
  assert.equal(partial.facts.partialClone, true);
  assert.equal(partial.facts.budgetMs, 160_000);
  assert.equal(partial.facts.ceilingMs, PARTIAL_CLONE_CHECKOUT_CEILING_MS);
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
  // AND IT IS EXACTLY THE TREE THE SPAWN CHECK REFUSES BY NAME: 0 commits of its own, nothing dirty - the shape
  // queue row 1817 reads as a tree that HOLDS NOTHING.
  assert.equal(git(repo, "rev-list", "--count", `main..${branch}`).trim(), "0");
  assert.equal(git(tree, "status", "--porcelain").trim(), "");
  const refused = landedTreeCut({ row: { path: slash(tree), branch, verdict: "NO COMMITS", ahead: 0, dirty: 0 }, taskId: 1468, mainBranch: "main" });
  assert.equal(refused.refusal.code, "tree_landed");
  assert.match(refused.refusal.reason, /holds nothing \(NO COMMITS, branch wtgui\/half-cut-abc123, 0 commits ahead of main, and nothing uncommitted\)/);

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

// THE SAME CUT IN A PARTIAL CLONE ASKS FOR THE FULLER CEILING (queue row 1786), and its sentence names the shape.
test("the SPAWN cut asks for the partial clone's ceiling when the repo's remote carries a blob filter", async () => {
  const { repo, mainSha } = fixture();
  git(repo, "config", "remote.origin.promisor", "true");
  git(repo, "config", "remote.origin.partialclonefilter", "blob:none");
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
      () => jobs.makeWorktree(repo, "probe the partial clone's ceiling", { project: "demo", title: "probe the partial ceiling", from: "main" }),
      (e) => {
        assert.equal(e.code, "cut-checkout-ceiling");
        assert.equal(e.phase, "checkout");
        assert.match(e.message, /115,000 ms/, "the partial clone's ceiling is the one it hit");
        assert.match(e.message, /PARTIAL CLONE/);
        return true;
      },
    );
  } finally {
    panelChildren.exec = realExec;
  }
  assert.deepEqual(seen.timeouts, [PARTIAL_CLONE_CHECKOUT_CEILING_MS], "a partial clone is cut under the fuller ceiling, not the full clone's 45,000 ms");
  assert.equal(seen.discard.length, 1);
  assert.equal(seen.discard[0].startSha, mainSha);
});

// THE CHILD CUT READS THE SAME FACT through its own seam, and cuts for real under the fuller ceiling.
test("the child cut asks for the partial clone's ceiling when the repo's remote carries a blob filter", async () => {
  const { repo } = fixture({ withParent: true });
  git(repo, "config", "remote.origin.promisor", "true");
  git(repo, "config", "remote.origin.partialclonefilter", "blob:none");
  const adds = [];
  const run = async (dir, args, ms) => {
    if (args[0] === "worktree" && args[1] === "add") adds.push(ms);
    return gitIn(dir, args, ms);
  };
  const cut = await cutChildWorktree({ repoDir: repo, parentBranch: TURNOVER, tag: "e5f6a7", run, onLog: () => {} });
  assert.equal(cut.ok, true, cut.error);
  assert.deepEqual(adds, [PARTIAL_CLONE_CHECKOUT_CEILING_MS], "the child cut asks its seam for the partial clone's ceiling");
});
