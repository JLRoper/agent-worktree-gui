// The cleanup plan's rules, each one held still by a test of its own.
//
// The planner is pure (lib/cleanup-plan.js): it is handed the facts a read measured and returns a verdict per tree.
// That is what makes these tests worth having - every rule is pinned without a repository, a lock file or a job, and a
// rule that moves in the code cannot be covered up by the shape of a fixture.
//
// What is pinned here, each one a way this feature looks right and is wrong:
//
//   1. the primary checkout and the panel's own tree are never candidates, whatever their branch holds;
//   2. a locked tree is skipped with the lock's own sentence, and a tree a live job holds is skipped too - both
//      BEFORE any count is read, so no amount of "already merged" can outrank them;
//   3. a turnover branch stays protected while it is still a container - a worktree row was cut from it, or it holds
//      a commit main lacks that is not proved cherry-equivalent - and the branch the project marks as its base is
//      kept outright. A turnover branch with neither is a dead container from a finished feature: it is dropped with
//      an ordinary proof, and its row SAYS it is a turnover container;
//   4. a branch that is an ancestor of main is dropped with an ANCESTOR proof, and a branch main lacks whose commits
//      are all cherry-equivalent is dropped with a CHERRY proof - and a cherry that was never measured is not a proof;
//   5. a clean branch holding work main lacks is MERGED (its tree stays), into a child of the turnover branch when the
//      project has one and of main when it does not;
//   6. a DIRTY branch holding work main lacks is merged too, its working tree is left alone, and the report names it;
//   7. a branch whose work is already in main but whose tree is dirty is kept, with the reason saying why;
//   8. nothing in a plan asks for a force.
import assert from "node:assert/strict";
import test from "node:test";

import { TURNOVER_NAME_RE, branchProtection, isTurnoverName, planCleanup, proofOf } from "../lib/cleanup-plan.js";

const PROJECT = { name: "demo", path: "/repos/demo", mainBranch: "main" };
const OWN = "/repos/demo/.worktrees/panel";
const tree = (over = {}) => ({
  path: "/repos/demo/.worktrees/x",
  branch: "wtgui/x",
  head: "1".repeat(40),
  dirty: false,
  dirtyFiles: [],
  ancestor: false,
  behind: 0,
  cherry: { ahead: 0, unique: 0, equivalent: 0, measured: true },
  main: "main",
  ...over,
});
const plan = (trees, project = PROJECT, extra = {}) =>
  planCleanup({ project, trees, primaryPath: project.path, ownPath: OWN, ...extra });
const rowFor = (rows, p) => rows.find((r) => r.path === p);

test("the primary checkout is skipped, even on a branch that is already landed and clean", () => {
  const r = plan([tree({ path: PROJECT.path, branch: "main", ancestor: true, cherry: { ahead: 0, unique: 0, equivalent: 0, measured: true } })]);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].verdict, "skip");
  assert.match(r.rows[0].reason, /primary checkout/);
  assert.equal(r.droppable, 0);
});

test("a tree that CONTAINS the panel's cwd is skipped even when the cwd is below its root", () => {
  const r = plan([tree({ path: OWN, branch: "wtgui/panel", ancestor: true })], PROJECT, { ownPath: `${OWN}/sub/deeper` });
  assert.equal(r.rows[0].verdict, "skip");
  assert.match(r.rows[0].reason, /panel's own tree/);
});

test("a sibling worktree is NOT the panel's own tree: only the tree the cwd sits in is", () => {
  // The old guard asked `tree.startsWith(own + "/")`, so a worktree under the same folder as the own tree was swept
  // in too. The own tree is a containment question, asked one way only.
  const r = plan([tree({ path: "/repos/demo/.worktrees/x", branch: "wtgui/x", ancestor: true })]);
  assert.equal(r.rows[0].verdict, "remove");
  assert.equal(r.droppable, 1);
});

test("a plan whose ownPath IS the primary path still drops an ancestor-clean tree", () => {
  // The live bug: routes/project-cleanup.js passes process.cwd(), and a panel started from the primary checkout has
  // its cwd at the project root. Reading that as "every tree under here is the panel's own" made all 31 rows skip.
  const r = planCleanup({
    project: PROJECT,
    trees: [
      tree({ path: PROJECT.path, branch: "main", ancestor: true }),
      tree({ path: `${PROJECT.path}/.worktrees/landed`, branch: "wtgui/landed", ancestor: true }),
      tree({ path: `${PROJECT.path}/.worktrees/dirty`, branch: "wtgui/dirty", ancestor: true, dirty: true, dirtyFiles: ["lib/x.js"] }),
    ],
    primaryPath: PROJECT.path,
    ownPath: PROJECT.path,
  });
  const primary = rowFor(r.rows, PROJECT.path);
  const landed = rowFor(r.rows, `${PROJECT.path}/.worktrees/landed`);
  const dirty = rowFor(r.rows, `${PROJECT.path}/.worktrees/dirty`);
  assert.match(primary.reason, /primary checkout/);
  assert.equal(landed.verdict, "remove");
  assert.equal(landed.call, "drop");
  assert.equal(dirty.verdict, "keep");
  assert.equal(r.droppable, 1);
});

test("the own-tree skip holds even when the own tree's branch is fully merged: the guard is the path, not the git state", () => {
  const r = plan([tree({ path: OWN, branch: "wtgui/panel", ancestor: true, dirty: false })]);
  assert.equal(r.rows[0].call, "keep");
  assert.equal(r.droppable, 0);
});

test("a locked worktree is skipped with the lock's own sentence, before any count is read", () => {
  const r = plan([tree({ ancestor: true, locked: true, lockReason: "locked by the reader (do not touch: pairing with Sam)" })]);
  assert.equal(r.rows[0].verdict, "skip");
  assert.equal(r.rows[0].reason, "locked by the reader (do not touch: pairing with Sam)");
  assert.equal(r.droppable, 0);
});

test("a worktree a live job holds is skipped and the job is named", () => {
  const r = plan([tree({ ancestor: true, liveJob: "job-42" })]);
  assert.equal(r.rows[0].verdict, "skip");
  assert.match(r.rows[0].reason, /live job holds it \(job-42\)/);
});

test("a turnover branch with a worktree row cut from it is kept even though its work is in main", () => {
  const r = plan([
    tree({ path: "/repos/demo/.worktrees/container", branch: "20260710_1338_DMR-39015-forecast", ancestor: true }),
    tree({ path: "/repos/demo/.worktrees/child", branch: "wtgui/child", parent: "20260710_1338_DMR-39015-forecast", ancestor: true }),
  ]);
  const container = rowFor(r.rows, "/repos/demo/.worktrees/container");
  assert.equal(container.verdict, "keep");
  assert.equal(container.turnoverContainer, true);
  assert.match(container.reason, /turnover branch/);
  assert.match(container.reason, /1 worktree row was cut from it/);
  assert.equal(rowFor(r.rows, "/repos/demo/.worktrees/child").verdict, "remove");
  assert.equal(r.droppable, 1, "only the child is droppable: the container still owns it");
});

test("a turnover branch holding a commit main lacks that is not cherry-equivalent is kept, before the merge rule", () => {
  const r = plan([tree({ branch: "20260101_AB12_FOO-add-thing", cherry: { ahead: 2, unique: 1, equivalent: 1, measured: true } })]);
  assert.equal(r.rows[0].verdict, "keep");
  assert.equal(r.rows[0].turnoverContainer, true);
  assert.match(r.rows[0].reason, /turnover branch/);
  assert.match(r.rows[0].reason, /2 commits main lacks that are not proved cherry-equivalent/);
  assert.equal(r.droppable, 0);
});

test("a turnover branch whose cherry could not be measured is kept: an unproved commit is not a landed one", () => {
  const r = plan([tree({ branch: "20260101_AB12_FOO-add-thing", cherry: { ahead: 2, unique: 0, equivalent: 0, measured: false } })]);
  assert.equal(r.rows[0].verdict, "keep");
  assert.match(r.rows[0].reason, /turnover branch/);
  assert.match(r.rows[0].reason, /not proved cherry-equivalent/);
  assert.equal(r.droppable, 0);
});

test("a turnover branch the project marks as its base is kept, and the reason says both", () => {
  const project = { ...PROJECT, turnoverBranch: "20260710_1338_DMR-1-turnover" };
  const r = planCleanup({
    project,
    trees: [tree({ branch: "20260710_1338_DMR-1-turnover", ancestor: true })],
    primaryPath: "/repos/other",
    ownPath: "",
  });
  assert.equal(r.rows[0].verdict, "keep");
  assert.match(r.rows[0].reason, /base branch/);
  assert.match(r.rows[0].reason, /turnover branch/);
  assert.equal(r.droppable, 0);
});

test("a turnover container with no child row and every commit cherry-equivalent in main is a drop, and says so", () => {
  // The 2026-11-29 containers: a feature fortnight's dead roll-up refs. Nothing is cut from them and main already
  // carries every commit by content, so the branch's own proof is complete and its ref loses nothing.
  const r = plan([tree({ branch: "20261129_1426_TASK-768_guard-the-full-suite", cherry: { ahead: 3, unique: 0, equivalent: 3, measured: true } })]);
  assert.equal(r.rows[0].verdict, "remove");
  assert.equal(r.rows[0].call, "drop");
  assert.equal(r.rows[0].turnoverContainer, true);
  assert.match(r.rows[0].reason, /turnover container/);
  assert.match(r.rows[0].reason, /no worktree row cut from it/);
  assert.match(r.rows[0].reason, /cherry-equivalent/);
  assert.equal(r.droppable, 1);
});

test("a dead turnover container main already contains by history is a drop too, announced the same way", () => {
  const r = plan([tree({ branch: "20261129_1426_TASK-768_guard-the-full-suite", ancestor: true })]);
  assert.equal(r.rows[0].verdict, "remove");
  assert.equal(r.rows[0].turnoverContainer, true);
  assert.match(r.rows[0].reason, /turnover container/);
  assert.match(r.rows[0].reason, /already in main by history/);
});

test("a dead turnover container whose cherry is EQUIVALENT but whose tree is dirty is kept, as any ordinary row is", () => {
  const r = plan([tree({ branch: "20261129_1426_TASK-768_guard-the-full-suite", dirty: true, dirtyFiles: ["a.txt"], cherry: { ahead: 1, unique: 0, equivalent: 1, measured: true } })]);
  assert.equal(r.rows[0].verdict, "keep");
  assert.match(r.rows[0].reason, /uncommitted work/);
});

test("the project's base branch is kept when it is some other name than main", () => {
  const project = { ...PROJECT, turnoverBranch: "release/2026" };
  const r = planCleanup({
    project,
    trees: [tree({ branch: "main", ancestor: true }), tree({ branch: "release/2026", ancestor: true })],
    primaryPath: "/repos/other",
    ownPath: "",
  });
  const mainRow = r.rows.find((x) => x.branch === "main");
  const releaseRow = r.rows.find((x) => x.branch === "release/2026");
  assert.equal(mainRow.verdict, "keep");
  assert.match(mainRow.reason, /base branch/);
  assert.equal(releaseRow.verdict, "keep");
  assert.match(releaseRow.reason, /base branch/);
});

test("the turnover name pattern covers the brief's shape and the fleet's real YYYYMMDD_HHMM_TICKET_desc", () => {
  assert.match("20260101_AB_add", TURNOVER_NAME_RE);
  assert.match("20260710_1338_DMR-39015-forecast", TURNOVER_NAME_RE);
  assert.equal(isTurnoverName("wtgui/add-the-chip"), false);
  assert.equal(isTurnoverName("feature/menu-oauth2"), false);
  assert.equal(isTurnoverName("refs/heads/20260710_1338_DMR-1-x"), true);
  assert.equal(isTurnoverName(""), false);
  assert.equal(branchProtection("wtgui/x", PROJECT), "");
});

test("a clean branch that is an ancestor of main is dropped, with an ancestor proof", () => {
  const r = plan([tree({ ancestor: true })]);
  assert.equal(r.rows[0].verdict, "remove");
  assert.equal(r.rows[0].call, "drop");
  assert.equal(r.rows[0].proof.kind, "ancestor");
  assert.match(r.rows[0].proof.detail, /ancestor of main/);
  assert.equal(r.droppable, 1);
});

test("a clean branch whose commits main lacks are all cherry-equivalent is dropped, with a cherry proof", () => {
  const r = plan([tree({ cherry: { ahead: 2, unique: 0, equivalent: 2, measured: true } })]);
  assert.equal(r.rows[0].verdict, "remove");
  assert.equal(r.rows[0].proof.kind, "cherry");
  assert.match(r.rows[0].proof.detail, /cherry-equivalent/);
});

test("a cherry that could not be measured is not a proof: the branch is merged, never dropped", () => {
  const r = plan([tree({ cherry: { ahead: 2, unique: 0, equivalent: 0, measured: false } })]);
  assert.equal(r.rows[0].verdict, "merge");
  assert.equal(r.rows[0].proof.kind, "none");
});

test("a cherry that judged FEWER commits than main lacks is not a proof either: the unjudged commit keeps the branch", () => {
  // `git cherry` prints no mark for a merge commit, so a branch with 3 commits ahead and a merge in it yields 2 marks.
  // unique === 0 would be true there and the drop would rest on a commit nobody judged; equivalent === ahead is the
  // proof, and two-of-three is not it.
  const r = plan([tree({ cherry: { ahead: 3, unique: 0, equivalent: 2, measured: true } })]);
  assert.equal(r.rows[0].verdict, "merge", "a partial content proof must not delete a branch");
  assert.equal(r.rows[0].proof.kind, "none");
  assert.match(r.rows[0].proof.detail, /marked only 2 of 3 commits main lacks/);
  assert.match(r.rows[0].proof.detail, /1 commit is unproved/);
});

test("a branch holding exactly one commit main lacks keeps it: no content delete, no unmeasured drop", () => {
  const r = plan([tree({ cherry: { ahead: 1, unique: 1, equivalent: 0, measured: true } })]);
  assert.equal(r.rows[0].verdict, "merge");
  assert.equal(r.rows[0].proof.kind, "none");
  assert.match(r.rows[0].proof.detail, /1 of 1 commit main lacks is not in main by content/);
});

test("a clean branch with work main lacks is merged into a child of main when the project has no turnover branch", () => {
  const r = plan([tree({ cherry: { ahead: 3, unique: 3, equivalent: 0, measured: true } })]);
  assert.equal(r.rows[0].verdict, "merge");
  assert.equal(r.rows[0].call, "keep");
  assert.equal(r.rows[0].merge.base, "main");
  assert.equal(r.rows[0].merge.treeKept, false);
  assert.match(r.rows[0].reason, /merge the branch --no-ff into a child of main/);
});

test("the child is cut from the project's turnover branch when it has one", () => {
  const project = { ...PROJECT, turnoverBranch: "20260710_1338_DMR-1-x" };
  const r = plan([tree({ cherry: { ahead: 1, unique: 1, equivalent: 0, measured: true } })], project);
  assert.equal(r.rows[0].merge.base, "20260710_1338_DMR-1-x");
});

test("a DIRTY tree with commits main lacks is merged, its working tree is left alone, and the report says so", () => {
  const r = plan([tree({ dirty: true, dirtyFiles: ["lib/a.js", "docs/b.md"], cherry: { ahead: 2, unique: 2, equivalent: 0, measured: true } })]);
  assert.equal(r.rows[0].verdict, "merge");
  assert.equal(r.rows[0].merge.treeKept, true);
  assert.match(r.rows[0].reason, /leave the tree, and never the working tree, alone/);
  assert.deepEqual(r.rows[0].dirtyFiles, ["lib/a.js", "docs/b.md"]);
});

test("a dirty tree whose commits are already in main is kept, and the reason names the uncommitted work", () => {
  const r = plan([tree({ ancestor: true, dirty: true, dirtyFiles: ["lib/a.js"] })]);
  assert.equal(r.rows[0].verdict, "keep");
  assert.match(r.rows[0].reason, /uncommitted work \(1 file\)/);
  assert.equal(r.droppable, 0);
});

test("a dirty tree whose commits are cherry-equivalent in main is kept for the same reason", () => {
  const r = plan([tree({ dirty: true, dirtyFiles: ["a", "b"], cherry: { ahead: 1, unique: 0, equivalent: 1, measured: true } })]);
  assert.equal(r.rows[0].verdict, "keep");
  assert.match(r.rows[0].reason, /cherry-equivalent in main but its tree holds uncommitted work/);
});

test("a detached tree has no branch for the proof to be about, so it is kept", () => {
  const r = plan([tree({ branch: null, ancestor: true })]);
  assert.equal(r.rows[0].verdict, "keep");
  assert.match(r.rows[0].reason, /detached HEAD/);
});

test("a tree whose counts were never read is kept, with no proof claimed either way", () => {
  // The last rule: `rev-list` could not answer (a broken tree, a missing main), so ahead is 0 and ancestor is false.
  // Neither a drop nor a merge is justified by a read that did not happen.
  const r = plan([tree({ ancestor: false, cherry: { ahead: 0, unique: 0, equivalent: 0, measured: false } })]);
  assert.equal(r.rows[0].verdict, "keep");
  assert.equal(r.rows[0].call, "keep");
  assert.match(r.rows[0].reason, /no proof it is safe to drop/);
  assert.equal(r.droppable, 0);
});

test("a directory that is not a tree of its own is skipped with its reason", () => {
  const r = plan([tree({ ancestor: true, notOwnTree: "not a git worktree root: no .git entry at /repos/demo/.worktrees/x" })]);
  assert.equal(r.rows[0].verdict, "skip");
  assert.match(r.rows[0].reason, /not a git worktree root/);
});

test("a worktree of this repository that sits outside the project folder is skipped, however landed it is", () => {
  // `git worktree list` answers for the repository, so a lander's comparison tree elsewhere on disk is in it. The board
  // never draws such a tree as a row, so the cleanup must not act on it: its controls would be guards the row's own x
  // does not have. Ancestor-and-clean is the shape that would otherwise be dropped.
  const r = plan([tree({ path: "/scratch/land-check/demo", branch: "land/demo-check", ancestor: true, outside: true })]);
  assert.equal(r.rows[0].verdict, "skip");
  assert.match(r.rows[0].reason, /sits outside \/repos\/demo/);
  assert.equal(r.droppable, 0);
});

test("the counts add up, one per row, and droppable is the drop count", () => {
  const r = plan([
    tree({ path: "/repos/demo/.worktrees/a", branch: "wtgui/a", ancestor: true }),
    tree({ path: "/repos/demo/.worktrees/b", branch: "wtgui/b", cherry: { ahead: 2, unique: 0, equivalent: 2, measured: true } }),
    tree({ path: "/repos/demo/.worktrees/c", branch: "wtgui/c", cherry: { ahead: 1, unique: 1, equivalent: 0, measured: true } }),
    tree({ path: "/repos/demo/.worktrees/d", branch: "wtgui/d", ancestor: true, dirty: true, dirtyFiles: ["x"] }),
    tree({ path: "/repos/demo/.worktrees/e", branch: "wtgui/e", ancestor: true, locked: true, lockReason: "locked" }),
  ]);
  assert.equal(r.rows.length, 5);
  assert.deepEqual(r.counts, { remove: 2, merge: 1, keep: 1, skip: 1 });
  assert.equal(r.droppable, 2);
  assert.equal(rowFor(r.rows, "/repos/demo/.worktrees/a").call, "drop");
  assert.equal(rowFor(r.rows, "/repos/demo/.worktrees/c").call, "keep");
});

test("no plan asks for a force: the word does not exist anywhere in a row", () => {
  const r = plan([
    tree({ path: "/repos/demo/.worktrees/a", branch: "wtgui/a", ancestor: true }),
    tree({ path: "/repos/demo/.worktrees/c", branch: "wtgui/c", cherry: { ahead: 1, unique: 1, equivalent: 0, measured: true }, dirty: true, dirtyFiles: ["y"] }),
  ]);
  // The merge row is where a "force it through" flag would appear if the planner ever grew one.
  assert.equal(r.rows.some((row) => "force" in row || "force" in (row.merge || {})), false);
  assert.equal(JSON.stringify(r).toLowerCase().includes("force"), false);
});

test("proofOf names the branch and the main branch it was measured against", () => {
  const p = proofOf({ branch: "wtgui/x", main: "trunk", ancestor: true });
  assert.match(p.detail, /wtgui\/x is an ancestor of trunk/);
});

// ---- the age floor ----------------------------------------------------------------------------------------------
// Age is a NARROWING gate, never a proof. It can take a row the rules above would have acted on and keep it; it can
// never make an unlanded branch deletable, and an age that was never measured is not gated (which is why every pure
// fixture above, with no ageHours, keeps the behavior it always had).

test("the age floor keeps a landed tree younger than the floor, and the reason names its age", () => {
  const r = plan([tree({ path: "/repos/demo/.worktrees/young", branch: "wtgui/young", ancestor: true, ageHours: 2 })], PROJECT, { olderThanHours: 24 });
  assert.equal(r.rows[0].verdict, "keep");
  assert.equal(r.rows[0].call, "keep");
  assert.match(r.rows[0].reason, /its branch tip is 2\.0 h old/);
  assert.match(r.rows[0].reason, /younger than the 24 h age floor/);
  assert.equal(r.droppable, 0);
  assert.equal(r.olderThanHours, 24);
});

test("the age floor only narrows: the same young tree is dropped with the floor off, and old enough past it", () => {
  const young = () => tree({ path: "/repos/demo/.worktrees/young", branch: "wtgui/young", ancestor: true, ageHours: 2 });
  const open = plan([young()], PROJECT, { olderThanHours: 0 });
  assert.equal(open.rows[0].verdict, "remove", "no floor means the rule above decides, as it always did");
  assert.equal(open.droppable, 1);
  const old = plan([tree({ path: "/repos/demo/.worktrees/young", branch: "wtgui/young", ancestor: true, ageHours: 72 })], PROJECT, { olderThanHours: 24 });
  assert.equal(old.rows[0].verdict, "remove");
  assert.match(old.rows[0].reason, /its branch tip is 72 h old/);
  assert.equal(old.droppable, 1);
});

test("an unlanded branch stays a keep call however old it is: age never makes unlanded work removable", () => {
  const r = plan([tree({ cherry: { ahead: 3, unique: 3, equivalent: 0, measured: true }, ageHours: 100 })]);
  assert.equal(r.rows[0].verdict, "merge", "the unlanded rule decides, not the clock");
  assert.equal(r.rows[0].call, "keep", "its tree stays");
  assert.match(r.rows[0].reason, /3 commits main lacks/);
  assert.match(r.rows[0].reason, /its branch tip is 100 h old/);
  assert.equal(r.droppable, 0);
});

test("an age that was never measured is not gated: the floor narrows a read, it is not one", () => {
  const r = plan([tree({ ancestor: true })]);
  assert.equal(r.rows[0].verdict, "remove");
  assert.equal(r.olderThanHours, 24, "the default is still named on the plan");
});

// ---- the third proof: the repository's own landing record -------------------------------------------------------
// This repo lands by SQUASH under required_linear_history, so a landed branch is never an ancestor of main and its
// patch-ids never equal the squashed commit's: the two git proofs read every landed tree as "keep". The pull request
// is the record that says a branch landed, so `mergedPrs` (lib/merged-prs.js, read once per plan) is the third proof.
// These pin the four reads the brief names - ancestor, cherry, pr, and none - plus the tip rule that keeps a reused
// branch name from deleting work the record never proved.

const MERGED_HEAD = "d".repeat(40);

test("the four reads are pinned side by side: ancestor, cherry, pr, and none", () => {
  const mergedPrs = new Map([["wtgui/squashed", { number: 1297, head: MERGED_HEAD }]]);
  const r = planCleanup({
    project: PROJECT,
    trees: [
      tree({ path: "/repos/demo/.worktrees/ancestor", branch: "wtgui/ancestor", head: "b".repeat(40), ancestor: true }),
      tree({ path: "/repos/demo/.worktrees/cherry", branch: "wtgui/cherry", head: "c".repeat(40), cherry: { ahead: 2, unique: 0, equivalent: 2, measured: true } }),
      tree({ path: "/repos/demo/.worktrees/squashed", branch: "wtgui/squashed", head: MERGED_HEAD, cherry: { ahead: 3, unique: 3, equivalent: 0, measured: true } }),
      tree({ path: "/repos/demo/.worktrees/abandoned", branch: "wtgui/abandoned", head: "e".repeat(40), cherry: { ahead: 1, unique: 1, equivalent: 0, measured: true } }),
    ],
    primaryPath: PROJECT.path,
    ownPath: OWN,
    mergedPrs,
  });
  const by = (branch) => r.rows.find((row) => row.branch === branch);
  assert.equal(by("wtgui/ancestor").proof.kind, "ancestor");
  assert.equal(by("wtgui/ancestor").verdict, "remove");
  assert.equal(by("wtgui/cherry").proof.kind, "cherry");
  assert.equal(by("wtgui/cherry").verdict, "remove");
  assert.equal(by("wtgui/squashed").proof.kind, "pr");
  assert.equal(by("wtgui/squashed").verdict, "remove");
  assert.equal(by("wtgui/squashed").proof.pr, 1297);
  assert.equal(by("wtgui/abandoned").proof.kind, "none");
  assert.match(by("wtgui/abandoned").proof.detail, /no landedness proof/);
  assert.match(by("wtgui/abandoned").proof.detail, /not any merged PR's head/);
  assert.deepEqual(r.counts, { remove: 3, merge: 1, keep: 0, skip: 0 });
  assert.equal(r.droppable, 3);
});

test("a pr proof carries its PR number in the detail, and the row's reason cites it", () => {
  const r = planCleanup({
    project: PROJECT,
    trees: [tree({ path: "/repos/demo/.worktrees/squashed", branch: "wtgui/squashed", head: MERGED_HEAD, cherry: { ahead: 4, unique: 4, equivalent: 0, measured: true } })],
    primaryPath: PROJECT.path,
    ownPath: OWN,
    mergedPrs: { "wtgui/squashed": { number: 1297, head: MERGED_HEAD } },
  });
  assert.equal(r.rows[0].verdict, "remove");
  assert.equal(r.rows[0].call, "drop");
  assert.equal(r.rows[0].proof.kind, "pr");
  assert.match(r.rows[0].proof.detail, /merged pull request #1297/);
  assert.match(r.rows[0].reason, /merged pull request #1297/);
  assert.match(r.rows[0].reason, /landing record says merged/);
});

test("a pr proof on a DIRTY tree keeps the tree and names the PR", () => {
  const r = planCleanup({
    project: PROJECT,
    trees: [tree({ branch: "wtgui/squashed", head: MERGED_HEAD, dirty: true, dirtyFiles: ["lib/x.js"], cherry: { ahead: 2, unique: 2, equivalent: 0, measured: true } })],
    primaryPath: PROJECT.path,
    ownPath: OWN,
    mergedPrs: new Map([["wtgui/squashed", { number: 1297, head: MERGED_HEAD }]]),
  });
  assert.equal(r.rows[0].verdict, "keep");
  assert.match(r.rows[0].reason, /merged pull request #1297/);
  assert.match(r.rows[0].reason, /uncommitted work/);
  assert.equal(r.droppable, 0);
});

test("a reused branch name is not a proof: a merged PR head whose TIP moved proves nothing, and says why", () => {
  // The measured shape (2026-12-18): 5 branches carried the name of the pull request that first landed them and had
  // taken later merges since. The name matches; the commit does not. (Those five are turnover containers, which rule
  // 5 keeps anyway; this pins what proofOf itself answers for the shape.)
  const r = planCleanup({
    project: PROJECT,
    trees: [tree({ branch: "wtgui/reused", head: "a".repeat(40), cherry: { ahead: 5, unique: 5, equivalent: 0, measured: true } })],
    primaryPath: PROJECT.path,
    ownPath: OWN,
    mergedPrs: new Map([["wtgui/reused", { number: 937, head: "f".repeat(40) }]]),
  });
  const row = r.rows[0];
  assert.equal(row.proof.kind, "none", "a name is not a commit");
  assert.match(row.proof.detail, /merged pull request #937/);
  assert.match(row.proof.detail, /is not the commit that pull request merged/);
  assert.equal(row.verdict, "merge", "unlanded work is merged, never dropped");
  assert.equal(r.droppable, 0);
});

test("an unread landing record says so, and never claims the branch is not a PR head", () => {
  const r = planCleanup({
    project: PROJECT,
    trees: [tree({ branch: "wtgui/unknown", cherry: { ahead: 1, unique: 1, equivalent: 0, measured: true } })],
    primaryPath: PROJECT.path,
    ownPath: OWN,
    prRead: { ok: false, answered: false, repo: "demo/demo", byBranch: new Map(), prs: 0, error: "the GitHub CLI (gh) is not on PATH" },
  });
  const row = r.rows[0];
  assert.equal(row.proof.kind, "none");
  assert.match(row.proof.detail, /could not be read/);
  assert.match(row.proof.detail, /gh\) is not on PATH/);
  assert.equal(r.landingRecord.answered, false);
  assert.match(r.landingRecord.error, /not on PATH/);
});

test("a turnover container whose tip is a merged PR's head is a dead container, dropped with the pr proof", () => {
  const r = planCleanup({
    project: PROJECT,
    trees: [tree({ branch: "20261129_1426_TASK-768_guard-the-full-suite", head: MERGED_HEAD, cherry: { ahead: 3, unique: 3, equivalent: 0, measured: true } })],
    primaryPath: PROJECT.path,
    ownPath: OWN,
    mergedPrs: new Map([["20261129_1426_TASK-768_guard-the-full-suite", { number: 1201, head: MERGED_HEAD }]]),
  });
  assert.equal(r.rows[0].verdict, "remove");
  assert.equal(r.rows[0].turnoverContainer, true);
  assert.match(r.rows[0].reason, /turnover container/);
  assert.match(r.rows[0].reason, /merged pull request #1201/);
});
