// A CONTAINER'S BRANCH IS DELETED ONLY WHEN IT IS PROVED SPENT (queue row 1478).
//
// The row that reported the defect said it plainly: a released container's row must carry real actions, and the delete is
// one of them - but a live branch with unlanded commits is REAL WORK, so the delete is refused unless the branch is
// proved spent. This file pins the three proofs, the refusals, and the act itself against a real repository:
//
//   1. THE PURE RULE (`spentProof`). pr-at-tip, zero-ahead and content-on-main each answer spent; an ahead count nobody
//      could read is NOT a proof, and a branch with its own commits and no merged pull request is refused with the
//      sentence that names what was measured.
//   2. THE TIP DECIDES (`mergedPrAtTip`). A merged pull request that names the branch but a DIFFERENT head sha is a
//      different landing under the same name, and proves nothing about this tip. The newest number wins when a name was
//      used twice.
//   3. THE ACT, on a real repository: a worktree standing on the branch refuses before any git read; a live branch is
//      refused and LEFT ALONE (its ref and its branch still exist); a spent branch is deleted locally, and its remote ref
//      - where there is one - is deleted too, with every step reported.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { configureRepo, git, slash } from "../tools/panel-testkit.mjs";
import { deleteTurnoverBranch, measureSpent, mergedPrAtTip, spentProof } from "../lib/turnover-branch-delete.js";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

// ---- 1. the pure rule --------------------------------------------------------------------------------------------
test("each proof answers spent, and its own sentence says what it measured", () => {
  const pr = spentProof({ branch: "b", tip: SHA_A, pr: { number: 12 }, ahead: 5, identical: false });
  assert.equal(pr.spent, true);
  assert.equal(pr.proof, "pr-at-tip", "a merged pull request at the tip is the strongest proof");
  assert.match(pr.why, /merged pull request names this branch at exactly this tip/);

  const ahead = spentProof({ branch: "b", tip: SHA_A, pr: null, ahead: 0, identical: null });
  assert.equal(ahead.spent, true);
  assert.equal(ahead.proof, "zero-ahead");

  const content = spentProof({ branch: "b", tip: SHA_A, pr: null, ahead: 3, identical: true });
  assert.equal(content.spent, true);
  assert.equal(content.proof, "content-on-main", "the content tier is last, and it is still a proof");

  const live = spentProof({ branch: "20261222_2348_ASSISTANT-2_oauth2BranchTriage", tip: SHA_B, pr: null, ahead: 2, identical: false });
  assert.equal(live.spent, false, "two commits of its own and no merged pull request is real work");
  assert.equal(live.proof, "");
  assert.match(live.why, /not proved spent: it is 2 commits ahead of the base/);
  assert.match(live.why, /no merged pull request names it at this tip/);

  // UNREAD IS NOT A PROOF. A count that could not be read and a content that was not measured prove nothing.
  const unread = spentProof({ branch: "b", tip: SHA_A, pr: null, ahead: null, identical: null });
  assert.equal(unread.spent, false);
  assert.match(unread.why, /its ahead count could not be read/);
  assert.match(unread.why, /its content against the base was not measured/);
  assert.equal(spentProof({ branch: "" }).spent, false, "a nameless branch proves nothing");
});

test("a merged pull request proves only the tip it names", () => {
  const prs = [
    { number: 4, state: "MERGED", headRefName: "keep", headRefOid: SHA_A, mergedAt: "2026-12-01T00:00:00Z" },
    { number: 9, state: "MERGED", headRefName: "keep", headRefOid: SHA_A, mergedAt: "2026-12-02T00:00:00Z" },
    { number: 11, state: "MERGED", headRefName: "keep", headRefOid: SHA_B, mergedAt: "2026-12-03T00:00:00Z" },
    { number: 12, state: "OPEN", headRefName: "keep", headRefOid: SHA_A },
  ];
  assert.equal(mergedPrAtTip(prs, "keep", SHA_A).number, 9, "the newest merged number at THIS tip");
  assert.equal(mergedPrAtTip(prs, "keep", SHA_B).number, 11, "and the one that names the other tip");
  assert.equal(mergedPrAtTip(prs, "keep", "c".repeat(40)), null, "a tip no merge names proves nothing");
  // A closed request without a merge instant is not a landing either.
  assert.equal(mergedPrAtTip([{ number: 20, state: "CLOSED", headRefName: "keep", headRefOid: SHA_A }], "keep", SHA_A), null);
});

// ---- 3. the act, against a real repository ------------------------------------------------------------------------
function fixture(t) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "wag-branch-delete-"));
  const origin = path.join(sandbox, "origin.git");
  const repo = path.join(sandbox, "repos", "demo");
  git(sandbox, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(sandbox, "clone", "-q", origin, repo);
  configureRepo(repo);
  const commit = (file, body, message) => {
    writeFileSync(path.join(repo, file), body, "utf8");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", message);
  };
  commit("seed.txt", "one\n", "the first commit");
  git(repo, "push", "-q", "-u", "origin", "main");
  // A branch that is BEHIND main and ahead by nothing: zero-ahead proves it spent.
  git(repo, "branch", "spent-behind", "HEAD");
  // A branch whose own commit is rewritten onto main: content-on-main, and it is ahead by one.
  git(repo, "checkout", "-q", "-b", "spent-content");
  commit("seed.txt", "two\n", "the branch's own change");
  git(repo, "checkout", "-q", "main");
  commit("seed.txt", "two\n", "the same change, landed by a rewrite");
  // A branch with real, unlanded work: ahead by one and its content is not on main.
  git(repo, "checkout", "-q", "-b", "live-work");
  commit("work.txt", "unlanded\n", "work nobody has landed");
  git(repo, "checkout", "-q", "main");
  // A branch that a merged pull request names at its tip, ahead by two, pushed so the remote half is exercised too.
  git(repo, "checkout", "-q", "-b", "spent-pr");
  commit("one.txt", "a\n", "first");
  commit("two.txt", "b\n", "second");
  git(repo, "push", "-q", "origin", "spent-pr");
  git(repo, "fetch", "-q", "origin");
  git(repo, "checkout", "-q", "main");
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  return { sandbox, origin, repo };
}

const projectOf = (repo) => ({ name: "demo", path: slash(repo), mainBranch: "main", remote: "origin" });
const branchExists = (repo, name) => git(repo, "branch", "--list", name).trim() !== "";
const remoteExists = (repo, name) => git(repo, "ls-remote", "--heads", "origin", name).trim() !== "";

test("a live branch is refused and left alone; a spent one is deleted locally and on its remote", async (t) => {
  const fx = fixture(t);
  const project = projectOf(fx.repo);
  const gitIn = async (dir, args, timeout = 20000) => {
    try {
      return { ok: true, out: git(dir, ...args) };
    } catch (e) {
      return { ok: false, out: String(e.stdout || ""), err: String(e.stderr || e.message || e) };
    }
  };

  // THE REAL CASE, in miniature: two commits of its own and no merged pull request.
  const live = await deleteTurnoverBranch({ project, branch: "live-work", git: gitIn });
  assert.equal(live.ok, false);
  assert.equal(live.gate, "proof");
  assert.match(live.error, /not proved spent/);
  assert.match(live.error, /1 commit ahead of the base/);
  assert.equal(branchExists(fx.repo, "live-work"), true, "a refused delete leaves the branch exactly where it was");
  assert.equal(live.facts.ahead, 1, "and its answer carries the fact the reader has to see");

  // A WORKTREE STANDING ON IT refuses before any read, and says so.
  const tree = path.join(fx.repo, ".worktrees", "live-tree");
  git(fx.repo, "worktree", "add", "-q", tree, "live-work");
  const standing = await deleteTurnoverBranch({ project, branch: "live-work", git: gitIn });
  assert.equal(standing.ok, false);
  assert.equal(standing.gate, "worktree");
  assert.match(standing.error, /has a worktree standing on it/);
  assert.equal(branchExists(fx.repo, "live-work"), true);
  git(fx.repo, "worktree", "remove", "--force", tree);

  // ZERO-AHEAD: an ancestor of main carries nothing main lacks.
  const behind = await deleteTurnoverBranch({ project, branch: "spent-behind", git: gitIn });
  assert.equal(behind.ok, true, behind.error);
  assert.equal(behind.proof.proof, "zero-ahead");
  assert.equal(branchExists(fx.repo, "spent-behind"), false, "the ref is gone");

  // CONTENT-ON-MAIN: its own commit is on main's bytes under another sha.
  const content = await deleteTurnoverBranch({ project, branch: "spent-content", git: gitIn });
  assert.equal(content.ok, true, content.error);
  assert.equal(content.proof.proof, "content-on-main");
  assert.equal(branchExists(fx.repo, "spent-content"), false);

  // PR-AT-TIP: a merged pull request names this branch at exactly this tip, and the LOCAL and REMOTE refs both go.
  const tip = git(fx.repo, "rev-parse", "spent-pr").trim();
  const prs = [{ number: 21, state: "MERGED", headRefName: "spent-pr", headRefOid: tip, mergedAt: "2026-12-22T10:00:00Z" }];
  assert.equal(remoteExists(fx.repo, "spent-pr"), true, "the branch is on the remote before the delete");
  const merged = await deleteTurnoverBranch({ project, branch: "spent-pr", git: gitIn, prs });
  assert.equal(merged.ok, true, merged.error);
  assert.equal(merged.proof.proof, "pr-at-tip");
  assert.equal(branchExists(fx.repo, "spent-pr"), false, "the local head is gone");
  assert.equal(remoteExists(fx.repo, "spent-pr"), false, "and so is the remote ref");
  assert.deepEqual(merged.steps.map((s) => s.step), ["worktree", "proof", "branch", "remote"]);
  assert.match(merged.detail, /deleted spent-pr on origin/);

  // A BRANCH THAT IS NOT THERE AT ALL is not this module's case: it proves nothing and is refused by name.
  const gone = await deleteTurnoverBranch({ project, branch: "no-such-branch", git: gitIn });
  assert.equal(gone.ok, false);
  assert.equal(gone.gate, "proof");
});

test("measureSpent reads the tip, the count, the last commit and the content in one pass", async (t) => {
  const fx = fixture(t);
  const project = projectOf(fx.repo);
  const gitIn = async (dir, args, timeout = 20000) => {
    try {
      return { ok: true, out: git(dir, ...args) };
    } catch (e) {
      return { ok: false, out: String(e.stdout || ""), err: String(e.stderr || e.message || e) };
    }
  };
  const live = await measureSpent({ project, branch: "live-work", git: gitIn });
  assert.equal(live.tip, git(fx.repo, "rev-parse", "live-work").trim());
  assert.equal(live.ahead, 1);
  assert.equal(live.identical, false, "its touched file differs from main");
  assert.equal(live.lastSubject, "work nobody has landed");
  assert.equal(live.pr, null);

  const content = await measureSpent({ project, branch: "spent-content", git: gitIn });
  assert.equal(content.ahead, 1);
  assert.equal(content.identical, true, "the one file it touched is byte-identical on main");

  const unknown = await measureSpent({ project, branch: "no-such-branch", git: gitIn });
  assert.equal(unknown.tip, "", "nothing resolves, nothing is read");
  assert.equal(unknown.ahead, null, "and no field is a zero that would look spent");
});
