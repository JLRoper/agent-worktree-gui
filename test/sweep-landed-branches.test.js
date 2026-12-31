// The sweep of TREELESS LOCAL branches whose work has landed (queue row 1710): the rule, the real read, the press.
//
// WHAT IS PINNED HERE, each one a way the sweep can look right and be wrong:
//
//   1. PILE 1 IS BYTE-IDENTITY, NOT ANCESTRY. A squash-landed branch reads "1 commit ahead" and answers unmerged to
//      `merge-base --is-ancestor`, and it is still pile 1 because every file it touched is byte-identical to the base.
//      The real fixture asserts BOTH halves: ancestry says no, the sweep says landed.
//   2. NOTHING UNREAD IS DELETABLE. `identical: null` is pile 2, and a ref read that failed refuses the whole fleet:
//      an unread checkout is not an empty one.
//   3. THE READER'S OWN KEEPS COME BEFORE ANY PILE. backup/ goes to awaiting-decision even when its files ARE identical
//      to main (he named it in neither half, and his sentence is binding); salvage/ and keep/ stay in pile 2 as the
//      only copy.
//   4. A --CLEANUP BRANCH IS DELETABLE ONLY ON ITS PROVED CARRIAGE. The target is the line its tip was cut from (the
//      first parent of a merge child); a target that does not carry the work keeps the branch WITH THE REASON, and a
//      sibling cleanup is never accepted as a carrier (two children of one cut hold the same tree).
//   5. A TREE, A LIVE RUN OR A DIRTY TREE KEEPS ITS BRANCH, and the order names the strongest fact: a run beats a
//      dirty tree, a dirty tree beats a tree.
//   6. THE APPLY REMOVES THE PILE-1 ROWS AND NOTHING ELSE, on a real clone: every kept branch still resolves at the
//      same tip, the dirty tree still holds its uncommitted bytes, and both worktrees are still standing.
//   7. THE PRESS RE-MEASURES. A branch whose tip moved between the dry run and the press is refused by name, because a
//      name is not a proof of anything.
//
// The fixture is a CLONE of a real repository, not a hand-written ref table: the sweep's own reads (`diff base...tip`,
// `for-each-ref --contains`, `worktree list`) have to answer on a checkout git made, or the test proves a stub.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  SWEEP_AWAITING,
  SWEEP_KEPT,
  SWEEP_PILE_1,
  SWEEP_PILE_2,
  readSweepFacts,
  sweepCounts,
  sweepFate,
  sweepNamespace,
} from "../lib/turnover-prune.js";
import { GIT_TEST_ENV, ROOT, configureRepo, git, ran } from "../tools/panel-testkit.mjs";
import { RUN_STATE } from "../lib/worktree-prune.js";
import { makeTempDir, removeTempDir } from "./helpers/temp-dir.mjs";

const TOOL = path.join(ROOT, "tools", "sweep-landed-branches.mjs");
const fixture = (facts) => ({ branch: "x", base: "origin/main", ...facts });

/**
 * The tool's end from execFileSync's throw (queue row 1744). A tool that RAN carries `status`, a number: 0 passed,
 * 1 the press refused. A tool that never STARTED carries a STRING code (`ENOENT`) and no status at all, and
 * `Number(err?.status ?? 1)` read that as the press's own exit 1 - a refusal nobody made.
 */
function toolEnd(error, out) {
  const status = typeof error?.status === "number" ? error.status : null;
  return {
    code: status,
    state: status === null ? RUN_STATE.COULD_NOT_RUN : status === 0 ? RUN_STATE.PASSED : RUN_STATE.FAILED,
    spawnError: status === null && typeof error?.code === "string" ? error.code : null,
    out,
  };
}

/** Run the real tool as a child process. Answers `{ state, code, spawnError, out }`; a non-zero exit is the caller's
 *  assertion, not a throw. `command` exists so one case can prove a spawn failure reads could-not-run. */
function sweep(args, env = GIT_TEST_ENV, command = process.execPath) {
  try {
    const out = execFileSync(command, [TOOL, ...args], { encoding: "utf8", env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, state: RUN_STATE.PASSED, spawnError: null, out: String(out || "") };
  } catch (err) {
    return toolEnd(err, `${String(err?.stdout || "")}${String(err?.stderr || "")}`);
  }
}

/** The exit a case measured, with the state that says the tool RAN: a broken spawn can never satisfy one of these. */
function exited(r, code, message = "") {
  assert.notEqual(r.state, RUN_STATE.COULD_NOT_RUN, `the tool's own process never started (${r.spawnError || "spawn error"})`);
  assert.equal(r.state, code === 0 ? RUN_STATE.PASSED : RUN_STATE.FAILED, `the state for exit ${code}`);
  assert.equal(r.code, code, message);
}

test("a tool that never started is could-not-run, not the press's own exit 1", () => {
  const gone = sweep([], GIT_TEST_ENV, "wtgui-no-such-tool-1744");
  assert.equal(gone.state, RUN_STATE.COULD_NOT_RUN);
  assert.equal(gone.code, null, "a tool that never started has no exit code");
  assert.equal(gone.spawnError, "ENOENT");
  assert.equal(gone.out, "");
});

// ---- the rule, without a repository ------------------------------------------------------------------------------

test("pile 1 is the byte-identity verdict, and only a measured `true` makes a branch deletable", () => {
  assert.equal(sweepFate(fixture({ identical: true, ahead: 1, files: 2, differing: 0, lastSubject: "work" })).pile, SWEEP_PILE_1);
  assert.equal(sweepFate(fixture({ identical: true })).deletable, "sweep");
  // `false` and `null` are both NOT landed, and the null case says nobody measured it.
  const differs = sweepFate(fixture({ identical: false, ahead: 2, files: 5, differing: 3 }));
  assert.equal(differs.pile, SWEEP_PILE_2);
  assert.equal(differs.deletable, null);
  assert.match(differs.why, /3 of the 5 files it touched differ/);
  const unread = sweepFate(fixture({ identical: null, ahead: null }));
  assert.equal(unread.pile, SWEEP_PILE_2);
  assert.equal(unread.reason, "unread");
  assert.match(unread.why, /not compared|ahead count was not read/);
});

test("the reader's keeps are asked before any pile: backup/ awaits him even when its work is on main", () => {
  const backup = sweepFate(fixture({ branch: "backup/row9-pre-rebase", identical: true, ahead: 3, files: 1, differing: 0, lastSubject: "wip" }));
  assert.equal(backup.pile, SWEEP_AWAITING);
  assert.equal(backup.deletable, null);
  assert.match(backup.why, /named in neither half/);
  // A FLAT `backup-...` name is NOT the namespace he named, so it stays an ordinary pile-2 keep, never awaiting and
  // never pile 1.
  const flat = sweepFate(fixture({ branch: "backup-row888-before-rebase", identical: true }));
  assert.equal(sweepNamespace("backup-row888-before-rebase"), "");
  assert.equal(flat.pile, SWEEP_PILE_1);
  for (const name of ["salvage/run_1", "keep/row1287-pre-rebase"]) {
    const fate = sweepFate(fixture({ branch: name, identical: false, ahead: 3, files: 8, differing: 2 }));
    assert.equal(fate.pile, SWEEP_PILE_2, name);
    assert.equal(fate.reason, "reader-keep");
    assert.equal(fate.deletable, null);
  }
});

test("a cleanup/ branch is deletable only on a proved carriage, and a sibling is never a carrier", () => {
  const carried = sweepFate(fixture({ branch: "cleanup/x-20261204-2012-abcd", identical: false, target: "origin/main", targetCarries: true, targetWhy: "every file it touched (4 files) is byte-identical on origin/main", ahead: 6, files: 4, differing: 4 }));
  assert.equal(carried.pile, SWEEP_PILE_2);
  assert.equal(carried.reason, "cleanup-proved");
  assert.equal(carried.deletable, "cleanup");
  assert.match(carried.why, /merge target origin\/main carries its work/);
  const lost = sweepFate(fixture({ branch: "cleanup/y-20261204-2012-abcd", identical: false, target: "origin/main", targetCarries: false, targetWhy: "3 of the 3 files it touched differ on origin/main", ahead: 6, files: 3, differing: 3 }));
  assert.equal(lost.pile, SWEEP_PILE_2);
  assert.equal(lost.reason, "cleanup-unproved");
  assert.equal(lost.deletable, null);
  assert.match(lost.why, /does not carry its work: 3 of the 3 files/);
  const unresolved = sweepFate(fixture({ branch: "cleanup/z-20261204-2012-abcd", identical: false, targetCarries: false, targetWhy: "the line it was cut from (ca7ff0cd1234) resolves on no ref now" }));
  assert.equal(unresolved.reason, "cleanup-unproved");
  assert.match(unresolved.why, /resolves on no ref/);
});

test("a tree, a run or a dirty tree keeps the branch, and the reason names the strongest fact", () => {
  const all = sweepFate(fixture({ branch: "keepme", tree: true, trees: ["<the tree>"], run: true, dirty: true, identical: true }));
  assert.equal(all.pile, SWEEP_KEPT);
  assert.equal(all.reason, "run");
  assert.equal(sweepFate(fixture({ tree: true, dirty: true })).reason, "dirty");
  assert.equal(sweepFate(fixture({ tree: true })).reason, "tree");
  assert.equal(sweepFate(fixture({ trees: ["<the tree>"] })).reason, "tree");
  // A kept branch is never deletable, whatever its files say.
  for (const reason of ["run", "dirty", "tree"]) assert.equal(sweepFate(fixture({ [reason]: true, identical: true })).deletable, null);
});

test("the counts add up, and the four piles plus the two deletable kinds are answered from the same rows", () => {
  const rows = [
    fixture({ branch: "p1", identical: true }),
    fixture({ branch: "p2", identical: false, files: 1, differing: 1 }),
    fixture({ branch: "tree-one", tree: true }),
    fixture({ branch: "backup/b", identical: false }),
    fixture({ branch: "cleanup/c", identical: false, targetCarries: true, target: "main" }),
    fixture({ branch: "salvage/s", identical: false }),
  ];
  const counts = sweepCounts(rows);
  assert.equal(counts.total, 6);
  assert.equal(counts.pile1, 1);
  assert.equal(counts.pile2, 3);
  assert.equal(counts.kept, 1);
  assert.equal(counts.awaiting, 1);
  assert.equal(counts.pile1 + counts.pile2 + counts.kept + counts.awaiting, counts.total);
  assert.equal(counts.deletable, 1);
  assert.equal(counts.cleanupProved, 1);
  assert.equal(counts.treeless, 5);
});

test("an unread fleet is not an empty one: a failed base or worktree read answers ok:false", async () => {
  const project = { name: "alpha", path: "/fixtures/alpha", remote: "origin" };
  const refuses = async () => ({ ok: false, out: "", err: "boom" });
  const noBase = await readSweepFacts({ project, git: refuses, base: "origin/main" });
  assert.equal(noBase.ok, false);
  assert.match(noBase.why, /does not resolve/);
  const noGit = await readSweepFacts({ project, git: null });
  assert.equal(noGit.ok, false);
  assert.match(noGit.why, /no git reader/);
});

// ---- the real fixture: a clone with a squash landing, a cleanup child, a dirty tree and a live run ------------------

const BRANCHES = {
  squash: "squash/topic",
  landed: "landed/clean",
  unique: "only/work",
  carriedSrc: "carried/src",
  cleanupCarried: "cleanup/carried-20260101-1200-abcd",
  cleanupLost: "cleanup/lost-20260101-1300-efgh",
  container: "container/base",
  backup: "backup/b-one",
  salvage: "salvage/s-one",
  dirty: "dirty/branch",
  live: "live/branch",
};

function writer(dir) {
  return (name, text) => writeFileSync(path.join(dir, name), text);
}

/** A real origin + clone. The clone's own refs are the fleet: local-only branches and one origin/main. */
function buildClone(dir) {
  const origin = path.join(dir, "origin");
  const work = path.join(dir, "work");
  // A BARE ORIGIN, because the fixture pushes to main: a non-bare one refuses an update to the branch it has checked
  // out, which is the checkout the sweep is measuring.
  mkdirSync(origin, { recursive: true });
  git(origin, ["init", "-q", "--bare", "-b", "main"]);
  git(dir, ["clone", "-q", origin, work]);
  configureRepo(work);
  const write = writer(work);
  write("a.txt", "one\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "first"]);
  git(work, ["push", "-q", "-u", "origin", "main"]);
  return { origin, work };
}

function buildFleet(work) {
  const write = writer(work);
  const commit = (message) => {
    git(work, ["add", "-A"]);
    git(work, ["commit", "-q", "-m", message]);
  };
  const cut = (branch, from = "main") => git(work, ["checkout", "-q", "-b", branch, from]);
  const land = (message) => {
    commit(message);
    git(work, ["push", "-q", "origin", "main"]);
  };
  // 1. A SQUASH LANDING: the branch's commit is not an ancestor of main, its bytes are.
  cut(BRANCHES.squash);
  write("a.txt", "two\n");
  commit("feat: the squash topic");
  git(work, ["checkout", "-q", "main"]);
  write("a.txt", "two\n");
  land("feat: the squash topic (rewritten on main)");
  // 2. ANOTHER: a new file, landed with the same bytes.
  cut(BRANCHES.landed);
  write("b.txt", "b1\n");
  commit("feat: b");
  git(work, ["checkout", "-q", "main"]);
  write("b.txt", "b1\n");
  land("feat: b (rewritten on main)");
  // 3. WORK NOBODY LANDED: the only copy.
  cut(BRANCHES.unique);
  write("c.txt", "unique\n");
  commit("wip: c, never landed");
  // 4. A PRESERVED BRANCH AND A CLEANUP CHILD OF IT WHOSE OWN LINE LATER TAKES THE WORK. The line is a container
  // branch, not main: main never gets d.txt, so the cleanup's files still differ from the base and only the merge
  // target's own bytes can prove the carriage.
  cut(BRANCHES.container);
  write("x.txt", "container\n");
  commit("chore: the container line");
  cut(BRANCHES.carriedSrc, BRANCHES.container);
  write("d.txt", "d-work\n");
  commit("wip: d");
  cut(BRANCHES.cleanupCarried, BRANCHES.container);
  git(work, ["merge", "-q", "--no-ff", "-m", `cleanup: merge ${BRANCHES.carriedSrc} into ${BRANCHES.cleanupCarried}`, BRANCHES.carriedSrc]);
  git(work, ["checkout", "-q", BRANCHES.container]);
  write("d.txt", "d-work\n");
  commit("feat: the container takes d");
  git(work, ["checkout", "-q", "main"]);
  // 5. A cleanup child whose line NEVER takes the work: its merge target does not carry it.
  cut(BRANCHES.cleanupLost);
  git(work, ["merge", "-q", "--no-ff", "-m", `cleanup: merge ${BRANCHES.unique} into ${BRANCHES.cleanupLost}`, BRANCHES.unique]);
  git(work, ["checkout", "-q", "main"]);
  // 6. THE READER'S KEEPS.
  for (const [branch, name, text] of [
    [BRANCHES.backup, "e.txt", "backup\n"],
    [BRANCHES.salvage, "f.txt", "salvage\n"],
  ]) {
    cut(branch);
    write(name, text);
    commit(`wip: ${branch}`);
    git(work, ["checkout", "-q", "main"]);
  }
}

test("a real clone: pile 1 lands, the keeps stay byte-identical, and the dirty tree and live run are untouched", async (t) => {
  const dir = await makeTempDir("wtgui-sweep-");
  const { work } = buildClone(dir);
  const dirtyTree = path.join(dir, "dirty-tree");
  const liveTree = path.join(dir, "live-tree");
  t.after(async () => {
    for (const tree of [dirtyTree, liveTree]) {
      try {
        git(work, ["worktree", "remove", "--force", tree]);
      } catch {
        // the tree may already be gone; the folder removal below is the real cleanup
      }
    }
    await removeTempDir(dir);
  });
  buildFleet(work);
  // 7. A DIRTY TREE AND A LIVE RUN: both are work in progress, and both must survive the press.
  git(work, ["worktree", "add", "-q", "-b", BRANCHES.dirty, dirtyTree, "main"]);
  writeFileSync(path.join(dirtyTree, "a.txt"), "one dirty\n");
  git(work, ["worktree", "add", "-q", "-b", BRANCHES.live, liveTree, "main"]);

  // THE SQUASH CASE, measured before the sweep says a word: git cannot see it as merged.
  assert.equal(ran(work, ["merge-base", "--is-ancestor", BRANCHES.squash, "origin/main"]), false, "ancestry says unmerged");
  assert.equal(ran(work, ["merge-base", "--is-ancestor", BRANCHES.landed, "origin/main"]), false, "ancestry says unmerged");

  const planPath = path.join(dir, "plan.json");
  const dry = sweep(["--repo", work, "--base", "origin/main", "--json", planPath, "--live", liveTree]);
  exited(dry, 0, dry.out);
  assert.match(dry.out, /nothing was removed/);
  const plan = JSON.parse(readFileSync(planPath, "utf8"));
  const row = (name) => plan.rows.find((r) => r.branch === name) || null;

  // 1. THE SQUASH LANDING IS PILE 1, which is the case ancestry gets wrong.
  for (const name of [BRANCHES.squash, BRANCHES.landed]) {
    const one = row(name);
    assert.ok(one, `${name} was not measured`);
    assert.equal(one.pile, SWEEP_PILE_1, one.why);
    assert.equal(one.reason, "content-on-main");
    assert.equal(one.deletable, "sweep");
  }
  // The preserved branch and its container hold work main does not have: pile 2, kept.
  assert.equal(row(BRANCHES.carriedSrc).pile, SWEEP_PILE_2, row(BRANCHES.carriedSrc).why);
  assert.equal(row(BRANCHES.container).pile, SWEEP_PILE_2, row(BRANCHES.container).why);
  // 2. THE ONLY COPY IS PILE 2, and the reader's keeps are where he put them.
  assert.equal(row(BRANCHES.unique).pile, SWEEP_PILE_2);
  assert.equal(row(BRANCHES.unique).reason, "only-copy");
  assert.equal(row(BRANCHES.unique).deletable, null);
  assert.equal(row(BRANCHES.salvage).reason, "reader-keep");
  assert.equal(row(BRANCHES.backup).pile, SWEEP_AWAITING);
  // 4. THE CLEANUP PAIR: one carried by its line, one refused with the reason.
  const carried = row(BRANCHES.cleanupCarried);
  assert.equal(carried.reason, "cleanup-proved", carried.why);
  assert.equal(carried.deletable, "cleanup");
  assert.match(carried.why, /merge target container\/base carries its work/);
  const lost = row(BRANCHES.cleanupLost);
  assert.equal(lost.reason, "cleanup-unproved");
  assert.equal(lost.deletable, null);
  assert.match(lost.why, /differ on (origin\/)?main/);
  // 5. A TREE, A DIRTY TREE AND A LIVE RUN ARE KEPT, WITH THE FACT NAMED.
  assert.equal(row("main").reason, "tree");
  assert.equal(row(BRANCHES.dirty).reason, "dirty");
  assert.equal(row(BRANCHES.live).reason, "run");
  // THE COUNTS ADD UP over the whole fleet.
  assert.equal(plan.counts.total, plan.rows.length);
  assert.equal(plan.counts.pile1 + plan.counts.pile2 + plan.counts.kept + plan.counts.awaiting, plan.counts.total);
  assert.equal(plan.counts.deletable, plan.counts.pile1);

  // BEFORE THE PRESS: every kept branch's tip, the dirty bytes, the trees.
  const kept = plan.rows.filter((r) => r.deletable !== "sweep").map((r) => r.branch);
  const before = new Map(kept.map((name) => [name, git(work, ["rev-parse", `refs/heads/${name}`])]));
  const dirtyBytes = readFileSync(path.join(dirtyTree, "a.txt"), "utf8");

  const pressed = sweep(["--repo", work, "--apply", "--plan", planPath, "--base", "origin/main"]);
  exited(pressed, 0, pressed.out);
  assert.match(pressed.out, /removed 2, refused 0/);

  // 6. THE PILE-1 ROWS ARE GONE...
  for (const name of [BRANCHES.squash, BRANCHES.landed]) {
    assert.equal(ran(work, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]), false, `${name} should be removed`);
  }
  // ...AND EVERY KEPT BRANCH IS BYTE-IDENTICAL, at the same tip it had before the press.
  for (const [name, tip] of before) {
    assert.equal(git(work, ["rev-parse", `refs/heads/${name}`]), tip, `${name} moved`);
  }
  // The cleanup row was proved, but the press did not name it: it is still there, and the worktree branch still holds
  // the bytes nobody committed.
  assert.ok(row(BRANCHES.cleanupCarried));
  assert.equal(ran(work, ["rev-parse", "--verify", "--quiet", `refs/heads/${BRANCHES.cleanupCarried}`]), true);
  assert.equal(readFileSync(path.join(dirtyTree, "a.txt"), "utf8"), dirtyBytes);
  assert.equal(git(dirtyTree, ["status", "--porcelain"]).includes("a.txt"), true);
  assert.equal(existsSync(path.join(liveTree, "a.txt")), true);
  assert.equal(git(work, ["show", `${BRANCHES.unique}:c.txt`]), "unique");
});

test("the press re-measures: a branch whose tip moved after the dry run is refused by name", async (t) => {
  const dir = await makeTempDir("wtgui-sweep-moved-");
  const { work } = buildClone(dir);
  t.after(() => removeTempDir(dir));
  git(work, ["checkout", "-q", "-b", BRANCHES.squash, "main"]);
  writeFileSync(path.join(work, "a.txt"), "two\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "feat: the squash topic"]);
  git(work, ["checkout", "-q", "main"]);
  writeFileSync(path.join(work, "a.txt"), "two\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "feat: the squash topic (rewritten on main)"]);
  git(work, ["push", "-q", "origin", "main"]);

  const planPath = path.join(dir, "plan.json");
  const dry = sweep(["--repo", work, "--base", "origin/main", "--json", planPath]);
  exited(dry, 0, dry.out);
  const plan = JSON.parse(readFileSync(planPath, "utf8"));
  assert.equal(plan.rows.find((r) => r.branch === BRANCHES.squash).pile, SWEEP_PILE_1);

  // SOMEBODY COMMITS TO IT between the dry run and the press.
  git(work, ["checkout", "-q", BRANCHES.squash]);
  writeFileSync(path.join(work, "g.txt"), "late\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "wip: late work on the same name"]);
  git(work, ["checkout", "-q", "main"]);

  const pressed = sweep(["--repo", work, "--apply", "--plan", planPath, "--base", "origin/main"]);
  exited(pressed, 1, pressed.out);
  assert.match(pressed.out, /moved since the dry run/);
  assert.match(pressed.out, /removed 0, refused 1/);
  assert.equal(ran(work, ["rev-parse", "--verify", "--quiet", `refs/heads/${BRANCHES.squash}`]), true, "the moved branch is still there");
});
