// The sweep's patch-equivalence proof (cherry-on-main): a branch whose every commit is already on the base by
// patch (rebased or cherry-picked) is landed even when the base moved the touched files on afterwards, which the
// byte-identity test alone reads as "the only copy of that work".
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { SWEEP_PILE_1, SWEEP_PILE_2, readBranchContent, sweepFate } from "../lib/turnover-prune.js";
import { sweepGit } from "../lib/sweep-landed-branches.js";
import { archiveAndDeleteBranch } from "../lib/cleanup-run.js";
import { configureRepo, git, ran } from "../tools/panel-testkit.mjs";

test("a branch whose commits are all on the base by patch is pile 1 and deletable by the sweep", () => {
  const fate = sweepFate({
    branch: "20261222_1404_KEY-741984_queueCardWarmup",
    base: "origin/main",
    ahead: 4,
    identical: false,
    equivalent: true,
    files: 6,
    differing: 3,
    lastSubject: "docs: render the changelog",
    lastDate: "2026-12-22T15:02:42-05:00",
  });
  assert.equal(fate.pile, SWEEP_PILE_1);
  assert.equal(fate.reason, "cherry-on-main");
  assert.equal(fate.deletable, "sweep");
  assert.match(fate.why, /every commit it adds is already on origin\/main by patch/);
});

test("a branch with unlanded patches stays in pile 2 when its files differ", () => {
  const fate = sweepFate({
    branch: "wtgui/unique",
    base: "origin/main",
    ahead: 2,
    identical: false,
    equivalent: false,
    files: 2,
    differing: 2,
    lastSubject: "wip",
    lastDate: "2026-12-22T15:02:42-05:00",
  });
  assert.equal(fate.pile, SWEEP_PILE_2);
  assert.equal(fate.reason, "only-copy");
  assert.equal(fate.deletable, null);
});

test("readBranchContent proves a cherry-picked branch equivalent even after the base changes the touched file", async () => {
  const base = mkdtempSync(path.join(os.tmpdir(), "sweep-cherry-"));
  const repo = path.join(base, "repo");
  try {
    git(base, "init", "-q", "-b", "main", "repo");
    configureRepo(repo);
    writeFileSync(path.join(repo, "a.txt"), "base\n", "utf8");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "root");

    git(repo, "checkout", "-q", "-b", "wtgui/landed");
    writeFileSync(path.join(repo, "a.txt"), "branch-a\n", "utf8");
    writeFileSync(path.join(repo, "c.txt"), "new file\n", "utf8");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "branch work");
    const pickSha = git(repo, "rev-parse", "HEAD").trim();

    git(repo, "checkout", "-q", "main");
    git(repo, "cherry-pick", "--no-commit", pickSha);
    git(repo, "commit", "-qm", "landed branch work");
    writeFileSync(path.join(repo, "a.txt"), "main-later\n", "utf8");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "main moved a.txt on");

    const facts = await readBranchContent({ dir: repo, git: sweepGit, base: "main", branch: "wtgui/landed" });
    assert.equal(facts.identical, false, "a.txt differs: main changed it after the cherry-pick");
    assert.equal(facts.differing, 1);
    assert.equal(facts.equivalent, true, "every branch commit is on main by patch");
    const fate = sweepFate({ ...facts, base: "main" });
    assert.equal(fate.pile, SWEEP_PILE_1);
    assert.equal(fate.reason, "cherry-on-main");
    assert.equal(fate.deletable, "sweep");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("readBranchContent does not call an unlanded branch equivalent", async () => {
  const base = mkdtempSync(path.join(os.tmpdir(), "sweep-cherry-unlanded-"));
  const repo = path.join(base, "repo");
  try {
    git(base, "init", "-q", "-b", "main", "repo");
    configureRepo(repo);
    writeFileSync(path.join(repo, "a.txt"), "base\n", "utf8");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "root");
    git(repo, "checkout", "-q", "-b", "wtgui/unlanded");
    writeFileSync(path.join(repo, "a.txt"), "unique\n", "utf8");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "unique work");
    git(repo, "checkout", "-q", "main");

    const facts = await readBranchContent({ dir: repo, git: sweepGit, base: "main", branch: "wtgui/unlanded" });
    assert.equal(facts.identical, false);
    assert.equal(facts.equivalent, false, "its patch is not on main");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("archiveAndDeleteBranch archives the tip and deletes the branch; a second call is a clean no-op", async () => {
  const base = mkdtempSync(path.join(os.tmpdir(), "cleanup-drop-branch-"));
  const repo = path.join(base, "repo");
  try {
    git(base, "init", "-q", "-b", "main", "repo");
    configureRepo(repo);
    writeFileSync(path.join(repo, "a.txt"), "base\n", "utf8");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "root");
    git(repo, "checkout", "-q", "-b", "20261222_1404_KEY-741984_queueCardWarmup");
    writeFileSync(path.join(repo, "a.txt"), "branch\n", "utf8");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "branch work");
    const tip = git(repo, "rev-parse", "HEAD").trim();
    git(repo, "checkout", "-q", "main");

    const at = new Date(2027, 0, 1, 21, 0);
    const out = await archiveAndDeleteBranch({ repo, branch: "20261222_1404_KEY-741984_queueCardWarmup", at });
    assert.equal(out.ok, true, out.error);
    assert.equal(out.deleted, true);
    assert.match(out.ref, /^refs\/archive\/20270101-2100\//);
    const archived = git(repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/archive/").trim();
    assert.match(archived, new RegExp(tip));
    assert.equal(ran(repo, "show-ref", "--verify", "--quiet", "refs/heads/20261222_1404_KEY-741984_queueCardWarmup"), false, "the branch ref is gone");

    const again = await archiveAndDeleteBranch({ repo, branch: "20261222_1404_KEY-741984_queueCardWarmup", at });
    assert.equal(again.ok, true);
    assert.equal(again.deleted, false, "an already-gone branch is a no-op");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
