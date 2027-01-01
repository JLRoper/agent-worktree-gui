// THE SWEEP'S PER-BRANCH FACT CACHE, AND THE ONE THING IT EXISTS TO REFUSE (queue row 1849).
//
// The cache keys a treeless branch's content fact on (branch tip, base tip, the ref listing's digest). Every field
// `sweepFate` decides on is a function of two commit ids, so an entry needs no TTL - and the read the route already
// performs (`for-each-ref`) is the validator. What can go wrong is not staleness in the clock's sense: it is a row
// SERVED AFTER ITS BASE MOVED, which is a branch offered for deletion on a measurement that is no longer true.
//
// WHAT IS PINNED HERE, each one a way the cache can look right and be wrong:
//
//   1. A WARM READ IS THE SAME ANSWER, not a cheaper one. The facts, the piles and the reasons are deep-equal to the
//      cold read's, and the per-branch spawns (`rev-list`, `diff`) are GONE - not fewer, zero.
//   2. A MOVED BASE TIP MISSES. This is the headline: main advances, the cached "byte-identical" fact is now false,
//      and the branch must leave pile 1. A cache that served it would delete work whose landing was undone upstream.
//   3. A CUT AND A PUSH MISS. A new head and a moved tip both change the ref listing the key carries, so the next
//      read measures again instead of answering from the entry it made a second earlier.
//   4. AN UNREAD BRANCH IS NOT STORED. A `diff` that refused is `identical: null` - never a fact - and the next sweep
//      pays for the read again rather than pinning a branch as unread until some sha moves.
//   5. THE TREE FACTS ARE NOT CACHED. A dirty working tree moves no sha, so the dirty flag has to be read every time,
//      even on a read where every branch's content was served from the cache.
//
// The fixture is a real bare origin and a real clone: the reads under test are `rev-list`, `diff` and `for-each-ref`
// against a checkout git made, so a stub cannot satisfy any assertion here.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { SWEEP_PILE_1, SWEEP_PILE_2, readSweepFacts, resetSweepFactCache } from "../lib/turnover-prune.js";
import { sweepGit } from "../lib/sweep-landed-branches.js";
import { configureRepo, git } from "../tools/panel-testkit.mjs";
import { makeTempDir, removeTempDir } from "./helpers/temp-dir.mjs";

const B = { squash: "landed/squash", unique: "only/work", cut: "cut/one" };

/** The project record the read takes: a checkout on this machine, with the remote every fixture clone has. */
const projectOf = (dir) => ({ name: path.basename(dir), path: dir, remote: "origin" });

/** A git reader that counts what it asked for, so a claim about spawns is measured instead of assumed. */
function counted(inner = sweepGit) {
  const state = { n: 0, by: {} };
  const gitReader = async (dir, args, timeout) => {
    state.n += 1;
    const key = String(args[0] || "?");
    state.by[key] = (state.by[key] || 0) + 1;
    return inner(dir, args, timeout);
  };
  return { git: gitReader, state };
}

/** The fields a row is made of, in a shape two reads can be compared on: the content half and the verdict it fed. */
const factsOf = (read) =>
  read.facts
    .map((f) => ({
      branch: f.branch,
      tip: f.tip,
      ahead: f.ahead,
      files: f.files,
      differing: f.differing,
      identical: f.identical,
      lastSubject: f.lastSubject,
      lastDate: f.lastDate,
      target: f.target || "",
      targetCarries: f.targetCarries === true,
      pile: f.fate.pile,
      reason: f.fate.reason,
      why: f.fate.why,
      deletable: f.fate.deletable,
    }))
    .sort((a, b) => a.branch.localeCompare(b.branch));

const rowOf = (read, branch) => read.facts.find((f) => f.branch === branch) || null;

/** A bare origin and a clone of it: the clone's refs are the fleet, `origin/main` is the base. */
function buildClone(dir) {
  const origin = path.join(dir, "origin");
  const work = path.join(dir, "work");
  mkdirSync(origin, { recursive: true });
  git(origin, ["init", "-q", "--bare", "-b", "main"]);
  git(dir, ["clone", "-q", origin, work]);
  configureRepo(work);
  writeFileSync(path.join(work, "a.txt"), "one\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "first"]);
  git(work, ["push", "-q", "-u", "origin", "main"]);
  return { origin, work };
}

const commit = (work, message) => {
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", message]);
};

/** Two treeless branches: one squash-landed (pile 1), one the only copy of its work (pile 2). */
function buildFleet(work) {
  git(work, ["checkout", "-q", "-b", B.squash, "main"]);
  writeFileSync(path.join(work, "b.txt"), "b1\n");
  commit(work, "feat: the squash topic");
  git(work, ["checkout", "-q", "main"]);
  writeFileSync(path.join(work, "b.txt"), "b1\n");
  commit(work, "feat: the squash topic (rewritten on main)");
  git(work, ["push", "-q", "origin", "main"]);
  git(work, ["checkout", "-q", "-b", B.unique, "main"]);
  writeFileSync(path.join(work, "c.txt"), "unique\n");
  commit(work, "wip: never landed");
  git(work, ["checkout", "-q", "main"]);
}

test("a warm read is the same answer: identical facts, identical piles, and no per-branch spawn", async (t) => {
  resetSweepFactCache();
  const dir = await makeTempDir("wtgui-sweep-cache-");
  t.after(() => removeTempDir(dir));
  const { work } = buildClone(dir);
  buildFleet(work);

  const cold = counted();
  const first = await readSweepFacts({ project: projectOf(work), git: cold.git, base: "origin/main", dirty: true });
  assert.equal(first.ok, true, first.why);
  assert.deepEqual(first.cache, { hit: 0, miss: 2 }, "a cold read misses every treeless branch");
  assert.ok(cold.state.by.diff > 0, "a cold read measures the content");

  const warm = counted();
  const second = await readSweepFacts({ project: projectOf(work), git: warm.git, base: "origin/main", dirty: true });
  assert.equal(second.ok, true, second.why);
  assert.deepEqual(second.cache, { hit: 2, miss: 0 }, "a warm read serves both treeless branches");
  // THE SPAWNS THAT ARE GONE, named: no branch's content was measured again on this read.
  assert.equal(warm.state.by.diff, undefined, "no diff was spawned for a served branch");
  assert.equal(warm.state.by["rev-list"], undefined, "no rev-list was spawned for a served branch");
  // What remains is the fixed half (the base probe, the ref read, the worktree list, the head listing).
  assert.ok(warm.state.n < cold.state.n / 2, `warm ${warm.state.n} spawns against cold ${cold.state.n}`);

  // THE ANSWER, NOT A CHEAPER ONE: every fact and every verdict, branch by branch.
  assert.deepEqual(factsOf(second), factsOf(first));
  assert.equal(rowOf(second, B.squash).fate.pile, SWEEP_PILE_1);
  assert.equal(rowOf(second, B.squash).fate.deletable, "sweep");
  assert.equal(rowOf(second, B.unique).fate.pile, SWEEP_PILE_2);
  assert.equal(rowOf(second, B.unique).fate.reason, "only-copy");
});

test("the tree facts are not cached: a dirty working tree is read again on a warm sweep", async (t) => {
  resetSweepFactCache();
  const dir = await makeTempDir("wtgui-sweep-cache-dirty-");
  t.after(() => removeTempDir(dir));
  const { work } = buildClone(dir);
  buildFleet(work);

  const first = await readSweepFacts({ project: projectOf(work), git: counted().git, base: "origin/main", dirty: true });
  assert.equal(rowOf(first, "main").dirty, false);
  assert.equal(rowOf(first, "main").fate.reason, "tree");

  // NO SHA MOVES - only an uncommitted file appears in the checkout's own tree.
  writeFileSync(path.join(work, "uncommitted.txt"), "not staged\n");
  const second = await readSweepFacts({ project: projectOf(work), git: counted().git, base: "origin/main", dirty: true });
  t.after(() => rmSync(path.join(work, "uncommitted.txt"), { force: true }));
  assert.deepEqual(second.cache, { hit: 2, miss: 0 }, "the treeless branches are still served");
  assert.equal(rowOf(second, "main").dirty, true, "the dirty flag is a read, never an entry");
  assert.equal(rowOf(second, "main").fate.reason, "dirty");
});

test("a moved base tip misses: the served fact would have deleted a branch its base no longer carries", async (t) => {
  resetSweepFactCache();
  const dir = await makeTempDir("wtgui-sweep-cache-base-");
  t.after(() => removeTempDir(dir));
  const { work } = buildClone(dir);
  buildFleet(work);

  const first = await readSweepFacts({ project: projectOf(work), git: counted().git, base: "origin/main", dirty: true });
  const before = rowOf(first, B.squash);
  assert.equal(before.identical, true, before.why);
  assert.equal(before.fate.pile, SWEEP_PILE_1);
  assert.equal(before.fate.deletable, "sweep");

  // THE BASE MOVES: main takes b.txt = b2 and is pushed. The branch's tip has not moved, and the branch's own files
  // are no longer what the base carries - exactly the shape a stale entry would answer as \"landed\".
  const baseBefore = git(work, ["rev-parse", "origin/main"]);
  git(work, ["checkout", "-q", "main"]);
  writeFileSync(path.join(work, "b.txt"), "b2\n");
  commit(work, "feat: the base moves under the branch");
  git(work, ["push", "-q", "origin", "main"]);
  git(work, ["fetch", "-q", "origin"]);
  const baseAfter = git(work, ["rev-parse", "origin/main"]);
  assert.notEqual(baseAfter, baseBefore, "the fixture moved the base tip");

  const counted2 = counted();
  const second = await readSweepFacts({ project: projectOf(work), git: counted2.git, base: "origin/main", dirty: true });
  const after = rowOf(second, B.squash);
  assert.deepEqual(second.cache, { hit: 0, miss: 2 }, "a moved base tip serves nothing");
  assert.ok(counted2.state.by.diff > 0, "the base's move forced a real measurement");
  assert.equal(after.identical, false, "the branch's files no longer match the base");
  assert.equal(after.equivalent, true, "its own patch is still on the base by patch (a rewritten landing)");
  assert.equal(after.fate.reason, "cherry-on-main", "the moved base re-measured, and the patch proof still lands the work");
  assert.equal(after.fate.deletable, "sweep", "a branch whose patches are all on the base is safe to delete; only its file versions drifted");
  assert.match(after.fate.why, /differ/);
});

test("a cut and a pushed tip miss: the ref listing the key carries is the validator", async (t) => {
  resetSweepFactCache();
  const dir = await makeTempDir("wtgui-sweep-cache-cut-");
  t.after(() => removeTempDir(dir));
  const { work } = buildClone(dir);
  buildFleet(work);

  const first = await readSweepFacts({ project: projectOf(work), git: counted().git, base: "origin/main", dirty: true });
  assert.deepEqual(first.cache, { hit: 0, miss: 2 });

  // A CUT: a new head appears and nothing else moves.
  git(work, ["branch", B.cut, "main"]);
  const afterCut = await readSweepFacts({ project: projectOf(work), git: counted().git, base: "origin/main", dirty: true });
  assert.deepEqual(afterCut.cache, { hit: 0, miss: 3 }, "a cut is a ref that moved");
  assert.equal(rowOf(afterCut, B.cut).identical, true, "the cut branch touches no file of its own");
  assert.equal(rowOf(afterCut, B.cut).fate.pile, SWEEP_PILE_1);

  // A PUSH: one treeless branch's tip moves by a commit; the sweep measures again rather than answering.
  const warm = await readSweepFacts({ project: projectOf(work), git: counted().git, base: "origin/main", dirty: true });
  assert.deepEqual(warm.cache, { hit: 3, miss: 0 }, "nothing moved since the cut, so the next read is warm");
  git(work, ["checkout", "-q", B.unique]);
  writeFileSync(path.join(work, "d.txt"), "late\n");
  commit(work, "wip: a commit on the only copy");
  git(work, ["checkout", "-q", "main"]);
  const pushed = await readSweepFacts({ project: projectOf(work), git: counted().git, base: "origin/main", dirty: true });
  assert.deepEqual(pushed.cache, { hit: 0, miss: 3 }, "a pushed tip serves nothing");
  assert.equal(rowOf(pushed, B.unique).files, 2, "the pushed branch's file set is measured again");
  assert.equal(rowOf(pushed, B.unique).ahead, 2);
});

test("an unread branch is never stored: a refused diff is measured again, not pinned", async (t) => {
  resetSweepFactCache();
  const dir = await makeTempDir("wtgui-sweep-cache-unread-");
  t.after(() => removeTempDir(dir));
  const { work } = buildClone(dir);
  buildFleet(work);

  // THE FIRST READ'S CONTENT MEASUREMENT REFUSES: `diff` answers nothing, so `files` and `identical` stay null.
  let refuse = true;
  const refusing = async (gitDir, args, timeout) => {
    if (refuse && String(args[0] || "") === "diff") return { ok: false, out: "", err: "the diff was refused" };
    return sweepGit(gitDir, args, timeout);
  };
  const first = await readSweepFacts({ project: projectOf(work), git: counted(refusing).git, base: "origin/main", dirty: true });
  const unread = rowOf(first, B.squash);
  assert.equal(unread.files, null, "the refused read answered no file set");
  assert.equal(unread.identical, null, "and no identity verdict");
  assert.equal(unread.fate.pile, SWEEP_PILE_2, "nothing unread is deletable");

  // THE REFUSAL LIFTS: the same refs, no sha moved, and the branch must be measured - not served from the broken read.
  refuse = false;
  const counted2 = counted(refusing);
  const second = await readSweepFacts({ project: projectOf(work), git: counted2.git, base: "origin/main", dirty: true });
  assert.deepEqual(second.cache, { hit: 0, miss: 2 }, "an unread answer was not stored");
  assert.ok(counted2.state.by.diff > 0, "the second read measured the content again");
  assert.equal(rowOf(second, B.squash).identical, true);
  assert.equal(rowOf(second, B.squash).fate.pile, SWEEP_PILE_1);

  // ...and now that a complete answer exists, the next read is served.
  const third = await readSweepFacts({ project: projectOf(work), git: counted().git, base: "origin/main", dirty: true });
  assert.deepEqual(third.cache, { hit: 2, miss: 0 });
  assert.deepEqual(factsOf(third), factsOf(second));
});
