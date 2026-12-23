// A 0-COMMIT BRANCH A DEAD CUT LEFT IS TAKEN WITH ITS DIRECTORY, AND NOTHING ELSE IS (queue row 1483).
//
// Row 1468 made a cut clean up after itself: `discardHalfCutTree` takes the tree, git's record and the branch while it
// can. Its own words named the hole this file pins: "if the cleanup itself cannot finish, the boot sweep later clears
// the directory but the remover never deletes a branch, so a round with a fixed name could still be refused already
// exists". A cleanup that cannot finish records the tree in the leftovers ledger; the next boot's
// `sweepStandingRemovals` clears the DIRECTORY and left the REF, so the branch outlived every trace of the tree and the
// next cut under the same name died at `fatal: a branch named ... already exists`.
//
// What is pinned here, on real repositories with real git:
//
//   1. the cut's cleanup that cannot finish writes the branch AND the commit it was cut from into the ledger, and the
//      boot sweep's next pass clears BOTH - the directory is gone and the ref is gone, so the name is free again;
//   2. a branch carrying a commit of its own is KEPT by the sweep, and the sweep says how many commits and which;
//   3. a branch a registered worktree still holds is untouched, and the worktree with it;
//   4. a branch a LIVE run holds is untouched, while the same branch held by a run that has ended is deleted - the
//      guard is about liveness, not about the field being set;
//   5. a branch the ledger cannot prove the cut made is never deleted, however empty it looks: "somebody's branch with
//      nothing on it yet" and "a ref a dead cut left" are the same commit, and only the cut's own record tells them
//      apart.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { childExec } from "../lib/child-tree.js";
import { sweepStandingRemovals } from "../lib/cleanup-run.js";
import { deleteWorktreeRow, discardHalfCutTree, readLeftovers } from "../lib/worktree-remove.js";
import { configureRepo, git, slash } from "../tools/panel-testkit.mjs";

const FAST = [0, 1, 1];
const DENIED = "fatal: failed to delete 'index': Permission denied";

const roots = [];
test.after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

/** A real repository with a `main` and a `.worktrees` folder; nothing is cut yet. */
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "wtgui-sweep-branch-"));
  roots.push(root);
  const repo = path.join(root, "proj");
  await mkdir(path.join(repo, ".worktrees"), { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  writeFileSync(path.join(repo, "base.txt"), "base\n", "utf8");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "main: base"]);
  return {
    root,
    repo,
    mainSha: git(repo, ["rev-parse", "main"]).trim(),
    project: { name: "proj", path: repo, mainBranch: "main" },
    ledger: path.join(root, "state", "worktree-removals.json"),
  };
}

const quiet = { list: () => [], check: () => ({ locked: false }) };

/** The git a cleanup arrives through when a handle holds the tree: every `worktree remove` is refused. */
function deniedWorktreeRemove() {
  return async (bin, args, opts) => {
    if (bin === "git" && args.includes("worktree") && args.includes("remove")) {
      throw new Error(`Command failed: git ${args.join(" ")}\n${DENIED}`);
    }
    return childExec(bin, args, opts);
  };
}

/** What a held folder answers the remover: it is still there, whatever was tried. */
const stillHeld = async () => ({ ok: false, error: "the folder is still there" });

/** A plain leftover directory: no `.git`, git does not register it - the shape a held rmdir leaves behind. */
async function leftoverDir(repo, name) {
  const dir = path.join(repo, ".worktrees", name);
  await mkdir(dir, { recursive: true });
  writeFileSync(path.join(dir, "left-behind.txt"), "a half-written checkout\n", "utf8");
  return dir;
}

/** One ledger entry, written the way a cleanup and the remover write them. */
async function writeLedger(file, entry) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify([entry], null, 2)}\n`, "utf8");
}

const sweep = (f, { jobs = quiet } = {}) =>
  sweepStandingRemovals({
    projects: [f.project],
    jobs,
    locks: quiet,
    file: f.ledger,
    platform: "linux",
    retryDelays: FAST,
    removeTree: (args) => deleteWorktreeRow({ ...args, platform: "linux", retryDelays: FAST }),
  });

test("a cut whose own cleanup could not finish leaves its branch recorded, and the next boot clears directory AND ref", async () => {
  const f = await fixture();
  const tree = path.join(f.repo, ".worktrees", "half-cut-retry");
  const branch = "wtgui/half-cut-retry";
  // The shape a killed `git worktree add -b` leaves: git made both, the checkout finished, the record is registered.
  git(f.repo, ["worktree", "add", "-q", "-b", branch, tree, "main"]);
  assert.equal(git(f.repo, ["rev-list", "--count", `main..${branch}`]).trim(), "0", "the fixture must be a 0-commit branch");

  // THE CUT'S OWN CLEANUP RUNS AND CANNOT FINISH: a handle holds the tree, so the folder and its record stay standing.
  const cleanup = await discardHalfCutTree({
    projectPath: f.repo,
    target: tree,
    branch,
    startSha: f.mainSha,
    createdBranch: true,
    run: deniedWorktreeRemove(),
    removeDir: stillHeld,
    leftoversFile: f.ledger,
  });
  assert.equal(cleanup.ok, false, "a cleanup that could not finish must not claim it did");
  assert.equal(cleanup.removedBranch, false);

  // WHAT IT LEFT THE NEXT BOOT IS THE POINT: the branch, and the commit the cut started from.
  const recorded = readLeftovers(f.ledger);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].branch, branch);
  assert.equal(recorded[0].cutMadeBranch, true, "the ledger must carry the cut's own record that it made the branch");
  assert.equal(recorded[0].startSha, f.mainSha.toLowerCase(), "and the commit it was cut from");

  // THE NEXT BOOT. The holder is gone, so the directory goes - and with this row, the ref as well.
  const out = await sweep(f);
  assert.equal(out.ok, true, JSON.stringify(out.failed));
  assert.deepEqual(out.removed.map((p) => p.toLowerCase()), [slash(tree).toLowerCase()]);
  assert.equal(out.branches.length, 1);
  assert.equal(out.branches[0].deleted, true, `the branch must go with the directory: ${out.branches[0].kept}`);
  assert.match(out.branches[0].proof, /still at the commit the cut started from/);

  assert.equal(existsSync(tree), false, "the leftover directory is gone");
  assert.equal(git(f.repo, ["branch", "--list", branch]).trim(), "", "and the ref the cut made is gone, so the name is free for a retry");
  assert.deepEqual(readLeftovers(f.ledger), [], "the tree is no longer a leftover");
});

test("the sweep deletes the recorded ref by the cut's own start commit, and says so", async () => {
  const f = await fixture();
  const tree = await leftoverDir(f.repo, "leftover-start");
  const branch = "wtgui/leftover-start";
  git(f.repo, ["branch", branch, "main"]);
  await writeLedger(f.ledger, {
    path: slash(tree),
    project: "proj",
    projectPath: slash(f.repo),
    branch,
    cutMadeBranch: true,
    startSha: f.mainSha,
    error: DENIED,
    attempts: 5,
  });

  const out = await sweep(f);
  assert.equal(out.branches[0].deleted, true);
  assert.match(out.branches[0].kept, /^$/, "a deleted branch carries no kept reason");
  assert.equal(git(f.repo, ["branch", "--list", branch]).trim(), "");
  assert.equal(existsSync(tree), false);
});

test("a branch that carries a commit of its own is KEPT, and the sweep names the commit and the count", async () => {
  const f = await fixture();
  const branch = "feature/one-commit";
  // A branch with one real commit, made the way a worker makes one.
  const made = path.join(f.repo, ".worktrees", "made-one");
  git(f.repo, ["worktree", "add", "-q", "-b", branch, made, "main"]);
  writeFileSync(path.join(made, "one.txt"), "one\n", "utf8");
  git(made, ["add", "."]);
  git(made, ["commit", "-q", "-m", "one commit of its own"]);
  git(f.repo, ["worktree", "remove", "--force", made]);
  const tip = git(f.repo, ["rev-parse", branch]).trim();
  assert.equal(git(f.repo, ["rev-list", "--count", `main..${branch}`]).trim(), "1");

  const tree = await leftoverDir(f.repo, "leftover-one");
  await writeLedger(f.ledger, {
    path: slash(tree),
    project: "proj",
    projectPath: slash(f.repo),
    branch,
    cutMadeBranch: true,
    // No start commit recorded: the base it is measured against is the project's own, which is the row's second
    // proof - "0 commits ahead of the base" - read on a branch that is 1 ahead.
    startSha: null,
    error: DENIED,
    attempts: 5,
  });

  const out = await sweep(f);
  assert.equal(out.branches[0].deleted, false, "a branch with a commit of its own is somebody's work");
  assert.match(out.branches[0].kept, /carries 1 commit of its own/);
  assert.ok(out.branches[0].kept.includes(tip.slice(0, 8)), `the reason names the commit: ${out.branches[0].kept}`);
  assert.match(out.branches[0].kept, /ahead of main/);
  assert.equal(existsSync(tree), false, "the directory still goes - the branch is what is kept");
  assert.equal(git(f.repo, ["rev-parse", branch]).trim(), tip, "and the branch is exactly where it was");
});

test("a branch a registered worktree still holds is untouched, and so is the worktree", async () => {
  const f = await fixture();
  const branch = "feature/held";
  const held = path.join(f.repo, ".worktrees", "live-tree");
  git(f.repo, ["worktree", "add", "-q", "-b", branch, held, "main"]);
  assert.equal(git(f.repo, ["rev-list", "--count", `main..${branch}`]).trim(), "0", "the held branch is empty, so only the holder keeps it");

  const tree = await leftoverDir(f.repo, "leftover-held");
  await writeLedger(f.ledger, {
    path: slash(tree),
    project: "proj",
    projectPath: slash(f.repo),
    branch,
    cutMadeBranch: true,
    startSha: f.mainSha,
    error: DENIED,
    attempts: 5,
  });

  const out = await sweep(f);
  assert.equal(out.branches[0].deleted, false);
  assert.match(out.branches[0].kept, /registered worktree still holds it/);
  assert.equal(existsSync(tree), false, "the leftover directory went");
  assert.equal(existsSync(held), true, "the worktree holding the branch was never touched");
  assert.match(git(f.repo, ["worktree", "list", "--porcelain"]), /live-tree/, "and git still registers it");
  assert.equal(git(f.repo, ["rev-parse", branch]).trim().length, 40, "the branch survives");
});

test("a branch a LIVE run holds is untouched, while the same branch held by a run that ended is deleted", async () => {
  const f = await fixture();
  const liveBranch = "wtgui/live";
  const doneBranch = "wtgui/done";
  git(f.repo, ["branch", liveBranch, "main"]);
  git(f.repo, ["branch", doneBranch, "main"]);
  const liveTree = await leftoverDir(f.repo, "leftover-live");
  const doneTree = await leftoverDir(f.repo, "leftover-done");
  mkdirSync(path.dirname(f.ledger), { recursive: true });
  writeFileSync(
    f.ledger,
    `${JSON.stringify(
      [
        { path: slash(liveTree), project: "proj", projectPath: slash(f.repo), branch: liveBranch, cutMadeBranch: true, startSha: f.mainSha, error: DENIED, attempts: 5 },
        { path: slash(doneTree), project: "proj", projectPath: slash(f.repo), branch: doneBranch, cutMadeBranch: true, startSha: f.mainSha, error: DENIED, attempts: 5 },
      ],
      null,
      2,
    )}\n`,
    "utf8",
  );
  const jobs = {
    list: () => [
      { id: "job-live-1", status: "running", branch: liveBranch },
      { id: "job-done-1", status: "done", branch: doneBranch },
    ],
    check: () => ({ locked: false }),
  };

  const out = await sweep(f, { jobs });
  const byBranch = Object.fromEntries(out.branches.map((b) => [b.branch, b]));
  assert.equal(byBranch[liveBranch].deleted, false, "a live run's branch is never deleted");
  assert.match(byBranch[liveBranch].kept, /a live run holds it \(job-live-1\)/);
  assert.equal(git(f.repo, ["rev-parse", liveBranch]).trim().length, 40);
  assert.equal(byBranch[doneBranch].deleted, true, "a run that has ended is not a holder");
  assert.equal(git(f.repo, ["branch", "--list", doneBranch]).trim(), "");
  assert.equal(existsSync(liveTree), false, "both directories went; only the held REF was kept");
  assert.equal(existsSync(doneTree), false);
});

test("a branch the ledger cannot prove the cut made is never deleted, however empty it looks", async () => {
  const f = await fixture();
  const tree = await leftoverDir(f.repo, "leftover-stranger");
  const branch = "somebody/staged";
  git(f.repo, ["branch", branch, "main"]);
  // A record written before the cut's own fields existed (or by a caller that never made the branch): branch named,
  // nothing saying a cut made it.
  await writeLedger(f.ledger, {
    path: slash(tree),
    project: "proj",
    projectPath: slash(f.repo),
    branch,
    error: DENIED,
    attempts: 5,
  });

  const out = await sweep(f);
  assert.equal(out.branches[0].deleted, false, "no record, no delete");
  assert.match(out.branches[0].kept, /no record says this cut made the branch/);
  assert.equal(git(f.repo, ["rev-parse", branch]).trim().length, 40, "the branch survives untouched");
  assert.equal(existsSync(tree), false);
});
