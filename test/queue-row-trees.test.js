// A ROW RECORDS EVERY TREE IT PASSED THROUGH (queue row 956).
//
// `worktree` is the row's CURRENT tree and stays exactly what it was, so every reader written before this field existed
// reads unchanged. `trees` is the walk beside it - `{path, branch, kind, reason, at}`, newest last - written at the two
// moments the panel knows a tree changed hands:
//
//   1. the CUT and every re-link (`linkTaskRun`): an entry is appended when the row's worktree MOVES to a path it does
//      not already record as current, and a re-link in the same tree appends nothing;
//   2. the LANDING (the settle's close): the current tree is marked with the sha the close was measured at, so the
//      reason reads `landed at <sha>` and a second run of the same close appends nothing.
//
// A row written before the field reads with no `trees` array at all, and the reuse decision still asks its `worktree` -
// absent is "nobody recorded a walk", never "no tree".
import assert from "node:assert/strict";
import test from "node:test";
import { linkTaskRun, pickTask, settleTasks } from "../lib/assistant/queue.js";
import { TASK_TREES_MAX, normTrees, noteLanding, rowRanWithoutTree, rowTreeOf } from "../lib/row-trees.js";
import { reuseDecision, REUSE_RULES } from "../lib/spawn-reuse.js";

const A = "wtgui-first-cut-aaaaaa";
const B = "wtgui-stage-two-bbbbbb";
const TREE_A = "agent-worktree-gui/.worktrees/first-cut-aaaaaa";
const TREE_B = "poc-guidelines/.worktrees/stage-two-bbbbbb";
const AT = "2026-12-04T10:00:00.000Z";

const row = (extra = {}) => ({ id: 7, title: "a row that walks", state: "running", thread: A, threads: [A], files: [], ...extra });

// A completed cut's receipt, the one shape lib/cut-receipt.js accepts: all four facts present.
const receipt = (tree, branch, runId, thread) => ({ tree, branch, runId, thread, at: AT });

test("a cut appends one walk entry, with the branch, the kind and the reason that names it", () => {
  const linked = linkTaskRun([row()], 7, {
    thread: A,
    worktree: TREE_A,
    project: "agent-worktree-gui",
    runId: "run_1",
    cut: receipt(TREE_A, "wtgui/first-cut-aaaaaa", "run_1", A),
    kind: "implementation",
    at: new Date(AT),
  });
  assert.deepEqual(linked.task.trees, [
    { path: TREE_A, branch: "wtgui/first-cut-aaaaaa", kind: "implementation", reason: "the cut into wtgui/first-cut-aaaaaa", at: AT },
  ]);
  assert.equal(linked.task.worktree, TREE_A, "worktree stays the CURRENT tree");
});

test("a re-link in the tree the row is already in appends nothing", () => {
  const first = linkTaskRun([row()], 7, {
    thread: A,
    worktree: TREE_A,
    project: "agent-worktree-gui",
    runId: "run_1",
    cut: receipt(TREE_A, "wtgui/first-cut-aaaaaa", "run_1", A),
    at: new Date(AT),
  }).tasks;
  const again = linkTaskRun(first, 7, { thread: A, worktree: TREE_A, runId: "run_2", at: new Date("2026-12-04T11:00:00.000Z") });
  assert.deepEqual(again.tasks[0].trees, first[0].trees, "the same tree is not a passage");
  assert.equal(again.tasks[0].runId, "run_2", "the run still moves: only the walk is left alone");
});

test("a second cut appends a second entry, newest last, and leaves the first alone", () => {
  const first = linkTaskRun([row()], 7, {
    thread: A,
    worktree: TREE_A,
    project: "agent-worktree-gui",
    runId: "run_1",
    cut: receipt(TREE_A, "wtgui/first-cut-aaaaaa", "run_1", A),
    at: new Date(AT),
  }).tasks;
  const second = linkTaskRun(first, 7, {
    thread: B,
    worktree: TREE_B,
    project: "poc-guidelines",
    runId: "run_2",
    cut: receipt(TREE_B, "wtgui/stage-two-bbbbbb", "run_2", B),
    kind: "turnover",
    at: new Date("2026-12-04T11:00:00.000Z"),
  }).tasks[0];
  assert.equal(second.trees.length, 2);
  assert.equal(second.trees[0].path, TREE_A, "the tree it left keeps its entry");
  assert.deepEqual(second.trees[1], {
    path: TREE_B,
    branch: "wtgui/stage-two-bbbbbb",
    kind: "turnover",
    reason: "the cut into wtgui/stage-two-bbbbbb",
    at: "2026-12-04T11:00:00.000Z",
  });
  assert.equal(second.worktree, TREE_B);
});

test("a link with no receipt still records the passage, naming the run", () => {
  const linked = linkTaskRun([row()], 7, { thread: A, worktree: TREE_A, runId: "run_9", at: new Date(AT) });
  assert.deepEqual(linked.task.trees, [{ path: TREE_A, branch: null, kind: null, reason: "the run run_9", at: AT }]);
});

test("a row with no trees array reads, and the reuse decision still asks its worktree", () => {
  const bare = pickTask({ id: 7, title: "a row written before the field", worktree: TREE_A });
  assert.equal(bare.worktree, TREE_A);
  assert.equal(bare.trees, undefined, "absent is a row nobody recorded a walk for, not an empty history");
  assert.equal(JSON.stringify(bare).includes('"trees"'), false, "and the write leaves the field out of the file");
  const tree = { path: TREE_A, branch: "wtgui/first-cut-aaaaaa", verdict: "UNMERGED (2 commits)", ahead: 2, dirty: 0, untracked: 0, project: "agent-worktree-gui" };
  const decision = reuseDecision({
    row: { id: 7, worktree: TREE_A },
    rows: [tree],
    project: { name: "agent-worktree-gui", path: "agent-worktree-gui", mainBranch: "main" },
    mainBranch: "main",
  });
  assert.equal(decision.rule, REUSE_RULES.ROW);
  assert.equal(decision.reuse?.path, TREE_A, "the current tree is still reused with no history beside it");
});

test("the schema keeps the walk: entries with no path are dropped and the newest are kept", () => {
  const walk = [{ path: TREE_A, branch: "one", kind: "implementation", reason: "the cut", at: AT }, { branch: "no path" }];
  assert.deepEqual(normTrees(walk), [{ path: TREE_A, branch: "one", kind: "implementation", reason: "the cut", at: AT }]);
  const many = Array.from({ length: TASK_TREES_MAX + 3 }, (_, i) => ({ path: `${TREE_A}-${i}`, at: AT }));
  const kept = normTrees(many);
  assert.equal(kept.length, TASK_TREES_MAX);
  assert.equal(kept.at(-1).path, `${TREE_A}-${TASK_TREES_MAX + 2}`, "the newest entry survives the cap");
  assert.equal(pickTask({ id: 7, title: "round trip", trees: walk }).trees.length, 1, "pickTask is the one schema, on read and write");
});

test("the landing appends the current tree with the sha as its reason", () => {
  const walk = linkTaskRun([{ id: 7, title: "land it", state: "queued", files: [] }], 7, {
    thread: A,
    worktree: TREE_A,
    project: "agent-worktree-gui",
    runId: "run_1",
    cut: receipt(TREE_A, "wtgui/first-cut-aaaaaa", "run_1", A),
    kind: "turnover",
    at: new Date(AT),
  }).tasks;
  const scanned = { path: TREE_A, branch: "wtgui/first-cut-aaaaaa", head: "abc1234", remoteBranch: "exists", verdict: "MERGED", parent: "main", parentSha: "1111111", branchKind: "turnover", pr: { number: 7, state: "MERGED", headRefOid: "abc1234" } };
  const jobs = [{ id: "job-1", thread: A, status: "done", startedAt: AT }];
  const out = settleTasks(walk, {
    jobs,
    rowFor: () => scanned,
    isLive: () => false,
    baseMovedFor: () => ({ moved: true, base: "origin/main", tip: "2222222", cutSha: "1111111", why: "origin/main moved to 2222222, past the cut point 1111111" }),
    at: new Date("2026-12-04T12:00:00.000Z"),
  });
  assert.equal(out.tasks[0].state, "done");
  const landing = out.tasks[0].trees.at(-1);
  assert.equal(landing.path, TREE_A);
  assert.equal(landing.reason, "landed at 2222222", "the merge sha is the reason the landing was proved at");
  assert.equal(landing.branch, "wtgui/first-cut-aaaaaa", "the cut's branch is carried, not lost");
  assert.equal(landing.kind, "turnover");
  assert.equal(out.tasks[0].trees.length, 2, "the cut entry stays and the landing joins it");
});

test("a second run of the same landing appends nothing", () => {
  const once = noteLanding([], { path: TREE_A, sha: "2222222", reason: "PR reads MERGED", at: new Date(AT) });
  const twice = noteLanding(once, { path: TREE_A, sha: "2222222", reason: "PR reads MERGED", at: new Date(AT) });
  assert.equal(once.length, 1);
  assert.equal(twice.length, 1, "one write per new fact");
  const moved = noteLanding(twice, { path: TREE_A, sha: "3333333", reason: "PR reads MERGED", at: new Date(AT) });
  assert.equal(moved.length, 2, "a landing at a new sha is a new fact");
});

// WHICH TREE A ROW RAN IN, when the CURRENT binding no longer answers (queue row 1789). Eight landed rows had their
// `worktree` cleared by the prune the moment their directories were removed, and every reader that asked only that
// field read them as rows that named no tree: the wave holding them could never name its lanes again, and every wave
// behind it waited on a wave that could not close. The record names the tree four other ways, so the answer is a read
// of the record, in a stated order, and never a guess.
test("the tree a row names is read from its binding, or from the history its record keeps", () => {
  const at = (iso) => ({ at: iso });
  // 1. the current binding wins while it is there, and carries the cut's branch
  assert.deepEqual(rowTreeOf({ worktree: TREE_A, cut: { tree: TREE_B, branch: "b" } }), { path: TREE_A, branch: "b", from: "worktree" });
  // 2. the cut, when the binding is gone
  assert.deepEqual(rowTreeOf({ worktree: null, cut: { tree: TREE_B, branch: "b-cut" } }), { path: TREE_B, branch: "b-cut", from: "cut" });
  // 3. the newest attempt, by its own clock - the same answer for a raw row (oldest first) and a decorated one (newest
  //    first, lib/row-attempts.js presentAttempts), which is why the order in the list is never trusted
  const raw = [
    { thread: A, tree: TREE_A, ...at("2026-12-30T01:00:00.000Z") },
    { thread: B, tree: TREE_B, ...at("2026-12-31T05:00:00.000Z") },
  ];
  const decorated = [...raw].reverse();
  assert.equal(rowTreeOf({ runAttempts: raw }).path, TREE_B);
  assert.deepEqual(rowTreeOf({ runAttempts: raw }), rowTreeOf({ runAttempts: decorated }), "one answer, two presentation orders");
  assert.equal(rowTreeOf({ runAttempts: raw }).from, "runAttempts");
  // 4. the walk, when no attempt names one
  assert.equal(rowTreeOf({ trees: [{ path: TREE_A, at: AT }, { path: TREE_B, at: "2026-12-05T00:00:00.000Z" }] }).path, TREE_B);
  assert.equal(rowTreeOf({ trees: [{ path: TREE_A, at: AT }] }).from, "trees");
  // 5. the older per-agent map, asked about the row's OWN thread first
  const threadTrees = { [A]: { path: TREE_A }, [B]: { path: TREE_B } };
  assert.equal(rowTreeOf({ threads: [B], thread: B, threadTrees }).path, TREE_B);
  assert.equal(rowTreeOf({ threads: [A], thread: B, threadTrees }).path, TREE_A, "the row's own agent is asked first");
  assert.equal(rowTreeOf({ threadTrees }).from, "threadTrees");
  // 6. a row that names nothing answers null, never a path built from something else
  assert.equal(rowTreeOf({}), null);
  assert.equal(rowTreeOf({ worktree: "   ", cut: null, trees: [] }), null);
  // and the question the card asks is this one: a row that RAN and names nothing is a gap; one that never started is not
  assert.equal(rowRanWithoutTree({ state: "done", trees: [{ path: TREE_A }] }), false);
  assert.equal(rowRanWithoutTree({ state: "done" }), true);
  assert.equal(rowRanWithoutTree({ state: "queued" }), false);
});
