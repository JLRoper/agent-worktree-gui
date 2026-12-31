// The queue row's model (row 858): its six state words, the READY wait, and the three closing rules - a turnover
// row's PR merged and its base moved past the cut point, an implementation child's content in its parent, and the
// children gate that refuses a container's close while a child is not in its own tree. Each refusal to close is pinned
// here beside the close it refuses.
//
// SIX WORDS SINCE ROW 1779: `abandoned` joined the five as a CLOSED state that is not a landing. The row's `abandoned`
// marker (a person's sentence) still exists and is still what a wave gate reads; the state is what makes a dropped
// row read as dropped instead of "open with a note".
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { TASK_OPEN, TASK_READER_STATES, TASK_STATES, addTask, pickTask, setTaskState, settleTasks } from "../lib/assistant/queue.js";
import { childrenOf, decorateTasks, queueCounts, queueDigest, staleVerdict } from "../lib/assistant/queue-read.js";
import { notePathOf } from "../lib/note-path.js";

const THREAD = "T1";
const STARTED = "2026-12-01T10:00:00.000Z";
// An absolute folder that belongs to no one machine: the drive root is resolved at run time, so the fixture never
// names this host's folders in the file (a copied drive path is exactly what the pre-push guard refuses).
const ROOT = path.resolve("/", "wt").replace(/\\/g, "/");
const jobsDone = () => [{ id: "job-1", thread: THREAD, status: "done", startedAt: STARTED }];

// A scanned turnover container: a pushed branch, a mergeable OPEN pull request, three commits behind main, cut from
// main at 1111111. Every test overrides only the fact it is about.
const rowOf = (over = {}) => ({
  path: ROOT,
  branch: "20261201_2334_ROW-858_queueRowModel",
  head: "abc1234",
  behind: 3,
  remoteBranch: "exists",
  verdict: "OPEN",
  parent: "main",
  parentSha: "1111111",
  branchKind: "turnover",
  pr: { number: 7, state: "OPEN", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", headRefOid: "abc1234" },
  ...over,
});

function runningTask(over = {}) {
  const { tasks } = addTask([], { title: "land the model", thread: THREAD, worktree: ROOT, ...over });
  return setTaskState(tasks, 1, "running").tasks;
}

test("the queue's states are the reader's five plus abandoned, and READY is not a reader's word", () => {
  assert.deepEqual(TASK_STATES, ["queued", "running", "ready", "parked", "done", "abandoned"]);
  assert.ok(!TASK_OPEN.includes("abandoned"), "an abandoned row is closed work, not open work");
  assert.ok(TASK_READER_STATES.includes("abandoned"), "a reader may drop a row for a reason");
  assert.ok(TASK_OPEN.includes("ready"), "a ready row is open work");
  assert.ok(!TASK_READER_STATES.includes("ready"), "ready is the panel's verdict");
  assert.throws(
    () => setTaskState(runningTask(), 1, "ready"),
    (e) => e.code === "queue-state" && /ready is the panel's own verdict/.test(e.message),
  );
});

test("the row schema carries readyAt and drops an unreadable clock instead of inventing zero", () => {
  assert.equal(pickTask({ id: 1, title: "x", readyAt: "2026-12-01T12:00:00.000Z" }).readyAt, "2026-12-01T12:00:00.000Z");
  assert.equal(pickTask({ id: 1, title: "x", readyAt: "yesterday" }).readyAt, null);
  assert.equal(pickTask({ id: 1, title: "x" }).readyAt, null);
});

test("a finished turnover row with a pushed branch and an open, mergeable PR reads READY, with its two numbers", () => {
  const out = settleTasks(runningTask(), { jobs: jobsDone(), rowFor: () => rowOf(), isLive: () => false, at: new Date("2026-12-01T12:00:00Z") });
  assert.equal(out.tasks[0].state, "ready");
  assert.equal(out.tasks[0].readyAt, "2026-12-01T12:00:00.000Z");
  assert.match(out.tasks[0].reason, /^READY: PR #7 is open and mergeable/);
  assert.equal(out.changed[0].to, "ready", "the transition is journalled");
  const [decorated] = decorateTasks(out.tasks, { rowFor: () => rowOf(), isLive: () => false, at: new Date("2026-12-01T14:30:00Z") });
  assert.equal(decorated.state, "ready");
  assert.equal(decorated.ready.behind, 3, "how far behind main the PR sits");
  assert.equal(decorated.ready.forLabel, "2h 30m", "how long the reviewer has held it");
  const counts = queueCounts([decorated]);
  assert.equal(counts.ready, 1);
  const line = queueDigest(out.tasks, { rowFor: () => rowOf(), isLive: () => false }).find((l) => l.includes("#1 ready"));
  assert.match(line, /- ◎ #1 ready/);
  assert.match(line, /PR #7 open and mergeable/);
  assert.match(line, /3 behind main/);
});

test("READY is refused when the branch or the merge answer is not proved, and the row stays running", () => {
  for (const row of [
    rowOf({ remoteBranch: "gone" }),
    rowOf({ remoteBranch: "unknown" }),
    rowOf({ pr: { number: 7, state: "OPEN", mergeable: null, mergeStateStatus: null } }),
    rowOf({ pr: { number: 7, state: "OPEN", mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" } }),
    rowOf({ pr: { number: 7, state: "CLOSED" } }),
  ]) {
    const out = settleTasks(runningTask(), { jobs: jobsDone(), rowFor: () => row, isLive: () => false });
    assert.equal(out.tasks[0].state, "running", `not ready: ${JSON.stringify(row)}`);
    assert.equal(out.changed.length, 0, "a row that is not ready is left for the assistant, not rewritten");
  }
});

test("a READY row closes only when its PR reads MERGED and the base moved past the cut point", () => {
  const ready = settleTasks(runningTask(), { jobs: jobsDone(), rowFor: () => rowOf(), isLive: () => false }).tasks;
  const merged = rowOf({ verdict: "MERGED", pr: { number: 7, state: "MERGED", headRefOid: "abc1234" } });
  const moved = () => ({ moved: true, base: "origin/main", tip: "2222222", cutSha: "1111111", why: "origin/main moved to 2222222, past the cut point 1111111" });
  const closed = settleTasks(ready, { jobs: jobsDone(), rowFor: () => merged, isLive: () => false, baseMovedFor: moved });
  assert.equal(closed.tasks[0].state, "done");
  assert.match(closed.tasks[0].reason, /PR reads MERGED/);
  assert.match(closed.tasks[0].reason, /origin\/main moved to 2222222/);
  // The same MERGED word with the base still at the cut point is NOT a close: that is the stale claim the reader's
  // rule exists to refuse.
  const still = () => ({ moved: false, base: "origin/main", tip: "1111111", cutSha: "1111111", why: "origin/main still stands at the cut point 1111111" });
  const refused = settleTasks(ready, { jobs: jobsDone(), rowFor: () => merged, isLive: () => false, baseMovedFor: still });
  assert.equal(refused.tasks[0].state, "running");
  assert.match(refused.tasks[0].reason, /PR reads MERGED but origin\/main still stands at the cut point/);
});

test("a cached MERGED verdict whose head has moved is re-read, and a re-read that cannot prove MERGED never closes", () => {
  const cached = rowOf({ verdict: "MERGED", verdictHead: "9999999", head: "abc1234", pr: { number: 7, state: "OPEN", mergeable: "MERGEABLE", headRefOid: "9999999" } });
  assert.equal(staleVerdict(cached), true);
  // The re-read answers OPEN: the row may be READY, but it is not done.
  const open = settleTasks(runningTask(), { jobs: jobsDone(), rowFor: () => cached, isLive: () => false, prReadFor: () => ({ number: 7, state: "OPEN", headSha: "abc1234" }) });
  assert.notEqual(open.tasks[0].state, "done");
  // No answer at all: still not done. The PR's own OPEN+MERGEABLE read makes it READY, which is an honest downgrade
  // from a MERGED word nobody could prove.
  const silent = settleTasks(runningTask(), { jobs: jobsDone(), rowFor: () => cached, isLive: () => false });
  assert.notEqual(silent.tasks[0].state, "done");
  assert.equal(silent.tasks[0].state, "ready");
  // With no ready proof either, the stale claim itself is the sentence the row carries.
  const disputed = settleTasks(runningTask(), {
    jobs: jobsDone(),
    rowFor: () => ({ ...cached, pr: { number: 7, state: "OPEN", mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" } }),
    isLive: () => false,
  });
  assert.equal(disputed.tasks[0].state, "running");
  assert.match(disputed.tasks[0].reason, /cached MERGED verdict is stale/);
  // A re-read MERGED at the branch tip, with the base moved, IS the close.
  const fresh = () => ({ number: 7, state: "MERGED", headSha: "abc1234" });
  const done = settleTasks(runningTask(), {
    jobs: jobsDone(),
    rowFor: () => cached,
    isLive: () => false,
    prReadFor: fresh,
    baseMovedFor: () => ({ moved: true, why: "origin/main moved to 2222222, past the cut point 1111111" }),
  });
  assert.equal(done.tasks[0].state, "done");
});

test("a row with a child that is not in its tree cannot close, and the refusal names the child", () => {
  const merged = rowOf({ verdict: "MERGED", pr: { number: 7, state: "MERGED", headRefOid: "abc1234" } });
  const moved = () => ({ moved: true, why: "origin/main moved to 2222222, past the cut point 1111111" });
  const child = { thread: "T-child", tree: `${ROOT}/.worktrees/child`, branch: "wtgui/child-abc123", commit: "def5678", state: "done", landed: false };
  const refused = settleTasks(runningTask(), { jobs: jobsDone(), rowFor: () => merged, isLive: () => false, baseMovedFor: moved, childrenFor: () => [child] });
  assert.equal(refused.tasks[0].state, "running");
  assert.match(refused.tasks[0].reason, /not in its tree/);
  assert.match(refused.tasks[0].reason, /\.worktrees\/child/);
  const closed = settleTasks(runningTask(), {
    jobs: jobsDone(),
    rowFor: () => merged,
    isLive: () => false,
    baseMovedFor: moved,
    childrenFor: () => [{ ...child, landed: true }],
  });
  assert.equal(closed.tasks[0].state, "done");
});

test("an implementation child closes on its commit in the parent, with the parent branch on the remote", () => {
  const impl = rowOf({ branchKind: "implementation", branch: "wtgui/child-abc123", parent: "20261201_2334_ROW-858_queueRowModel", pr: null, verdict: "UNMERGED (1 commit)" });
  const landed = { landed: true, parentOnRemote: true, why: "wtgui/child-abc123 is already in 20261201_2334_ROW-858_queueRowModel" };
  const done = settleTasks(runningTask(), { jobs: jobsDone(), rowFor: () => impl, isLive: () => false, childLandedFor: () => landed });
  assert.equal(done.tasks[0].state, "done");
  assert.match(done.tasks[0].reason, /its commit is in 20261201_2334_ROW-858_queueRowModel by content/);
  // The same content, a parent that is not on the remote: not a close.
  const local = settleTasks(runningTask(), { jobs: jobsDone(), rowFor: () => impl, isLive: () => false, childLandedFor: () => ({ ...landed, landed: false, parentOnRemote: false }) });
  assert.equal(local.tasks[0].state, "running");
  assert.match(local.tasks[0].reason, /not in 20261201_2334_ROW-858_queueRowModel/);
  // IMPLEMENTATION IS UNCHANGED BY THE RESEARCH ROOT RULE: a base recorded as the parent is still read as the parent
  // the commit must be in, and a local commit alone does not close it.
  const atBase = rowOf({ branchKind: "implementation", branch: "wtgui/child-abc123", parent: "main", baseBranch: "main", baseRef: "origin/main", pr: null, verdict: "UNMERGED (1 commit)" });
  const baseParent = settleTasks(runningTask(), {
    jobs: jobsDone(), rowFor: () => atBase, isLive: () => false,
    localCommitFor: () => ({ sha: "abc1234", note: "docs/reports/answer.html" }),
    childLandedFor: () => ({ landed: false, parentOnRemote: true, why: "the patch is absent from main" }),
  });
  assert.equal(baseParent.tasks[0].state, "running");
  assert.match(baseParent.tasks[0].reason, /its commit is not in main/);
});

test("a research child closes in its parent by content, and a local commit alone does not close it", () => {
  const research = rowOf({ branchKind: "research", branch: "research/child-abc123", parent: "20261201_2334_ROW-858_queueRowModel", baseBranch: "main", baseRef: "origin/main", pr: null, verdict: "UNMERGED (1 commit)" });
  const local = { sha: "abc1234", why: "1 commit not in the parent" };
  const refused = settleTasks(runningTask(), {
    jobs: jobsDone(), rowFor: () => research, isLive: () => false, localCommitFor: () => local,
    childLandedFor: () => ({ landed: false, parentOnRemote: true, why: "the patch is absent from its parent" }),
  });
  assert.equal(refused.tasks[0].state, "running");
  assert.match(refused.tasks[0].reason, /its commit is not in 20261201_2334_ROW-858_queueRowModel \(the patch is absent/);
  const closed = settleTasks(runningTask(), {
    jobs: jobsDone(), rowFor: () => research, isLive: () => false, localCommitFor: () => local,
    childLandedFor: () => ({ landed: true, parentOnRemote: true, why: "already in its parent by tree equality" }),
  });
  assert.equal(closed.tasks[0].state, "done");
  assert.match(closed.tasks[0].reason, /its commit is in 20261201_2334_ROW-858_queueRowModel by content/);
  // A parent branch that exists only on this box is not the remote, and the child does not close.
  const onlyLocal = settleTasks(runningTask(), {
    jobs: jobsDone(), rowFor: () => research, isLive: () => false, localCommitFor: () => local,
    childLandedFor: () => ({ landed: false, parentOnRemote: false, why: "the same content, but the parent is local" }),
  });
  assert.equal(onlyLocal.tasks[0].state, "running");
  assert.match(onlyLocal.tasks[0].reason, /parent branch is not on the remote/);
});

test("a research row cut at the root closes on its local commit and names the note that commit wrote", () => {
  // The base recorded as the parent is where the tree STARTED, not where its work lands: the content proof that a
  // research CHILD takes is refused here by construction (a research tree pushes nothing), so it must not be asked.
  const root = rowOf({ branchKind: "research", branch: "research/root", parent: "main", baseBranch: "main", baseRef: "origin/main", pr: null, verdict: "" });
  const out = settleTasks(runningTask({ kind: "research" }), {
    jobs: jobsDone(),
    rowFor: () => root,
    isLive: () => false,
    localCommitFor: () => ({ sha: "abc1234", note: "docs/reports/answer.html", why: "1 commit not in main by patch-id" }),
    childLandedFor: () => ({ landed: false, parentOnRemote: true, why: "a research tree never lands in the base" }),
  });
  assert.equal(out.tasks[0].state, "done");
  assert.equal(out.tasks[0].reason, "local commit only (research) abc1234 - note docs/reports/answer.html");
  assert.equal(out.changed[0].why, out.tasks[0].reason, "the journal line carries the same sentence");
  // The same base said with its remote on it (`origin/main`) is the same non-carrying parent.
  const remoteNamed = { ...root, parent: "origin/main", baseBranch: null, baseRef: null };
  const qualified = settleTasks(runningTask({ kind: "research" }), {
    jobs: jobsDone(), rowFor: () => remoteNamed, isLive: () => false,
    localCommitFor: () => ({ sha: "abc1234" }),
    childLandedFor: () => ({ landed: false, parentOnRemote: true, why: "never asked" }),
  });
  assert.equal(qualified.tasks[0].state, "done");
  assert.equal(qualified.tasks[0].reason, "local commit only (research) abc1234");
  // Another base branch said with the same remote is still the base, even when the row measured against origin/main.
  const otherBase = { ...root, parent: "origin/master", baseBranch: "main", baseRef: "origin/main" };
  const master = settleTasks(runningTask({ kind: "research" }), {
    jobs: jobsDone(), rowFor: () => otherBase, isLive: () => false,
    localCommitFor: () => ({ sha: "abc1234" }),
  });
  assert.equal(master.tasks[0].state, "done");
  // A feature branch that merely ENDS in `/main` is not the base, and the content proof is still demanded for it.
  const feature = { ...root, parent: "feature/main" };
  const notBase = settleTasks(runningTask({ kind: "research" }), {
    jobs: jobsDone(), rowFor: () => feature, isLive: () => false,
    localCommitFor: () => ({ sha: "abc1234" }),
    childLandedFor: () => ({ landed: false, parentOnRemote: true, why: "the patch is absent from feature/main" }),
  });
  assert.equal(notBase.tasks[0].state, "running");
  assert.match(notBase.tasks[0].reason, /its commit is not in feature\/main/);
});

test("a research row cut at the root with no commit closes on the note the row names, for main and master alike", () => {
  for (const base of ["main", "master"]) {
    const root = rowOf({ branchKind: "research", branch: "research/root", parent: base, baseBranch: base, baseRef: `origin/${base}`, pr: null, verdict: "" });
    const out = settleTasks(runningTask({ kind: "research", files: ["docs/research/answer.md", "docs/reports/answer.html"] }), {
      jobs: jobsDone(),
      rowFor: () => root,
      isLive: () => false,
      localCommitFor: () => ({ sha: null, why: `its branch holds no commit ${base} lacks by patch-id` }),
    });
    assert.equal(out.tasks[0].state, "done", `the ${base} root closes on its note`);
    assert.equal(out.tasks[0].reason, "local note only (research) docs/reports/answer.html - the tree holds no commit, so the note is the proof");
  }
});

test("a research row cut at the root with neither a commit nor a note is refused, with the reason", () => {
  const root = rowOf({ branchKind: "research", branch: "research/root", parent: "main", baseBranch: "main", baseRef: "origin/main", pr: null, verdict: "" });
  const out = settleTasks(runningTask({ kind: "research" }), {
    jobs: jobsDone(),
    rowFor: () => root,
    isLive: () => false,
    localCommitFor: () => ({ sha: null, why: "its branch holds no commit origin/main lacks by patch-id" }),
  });
  assert.equal(out.tasks[0].state, "running");
  assert.equal(out.changed[0].code, "close-refused");
  assert.equal(
    out.tasks[0].reason,
    "nothing to close on: its tree holds no commit (its branch holds no commit origin/main lacks by patch-id), and the row names no note",
  );
  // A row whose only claim is a directory, a code file or an absolute path names no note either.
  const claimed = settleTasks(runningTask({ kind: "research", files: ["docs/reports", "lib/queue-read.js", `${ROOT}/answer.md`] }), {
    jobs: jobsDone(),
    rowFor: () => root,
    isLive: () => false,
    localCommitFor: () => ({ sha: null }),
  });
  assert.equal(claimed.tasks[0].state, "running");
  assert.match(claimed.tasks[0].reason, /names no note/);
});

test("the note-path picker names prose, prefers the report, and never a code file, a directory or an absolute path", () => {
  assert.equal(notePathOf(["docs/research/answer.md", "docs/reports/answer.html"]), "docs/reports/answer.html");
  assert.equal(notePathOf(["lib/queue-read.js", "docs/research/answer.md"]), "docs/research/answer.md");
  assert.equal(notePathOf(["docs/research", "lib/queue-read.js"]), null);
  assert.equal(notePathOf([`${ROOT}/answer.md`, "../answer.md", "docs/*.md"]), null);
  assert.equal(notePathOf([]), null);
});

test("childrenOf derives each child's thread, tree, branch, commit and state from the three records that know them", () => {
  const parent = rowOf();
  const rows = [
    parent,
    { path: `${ROOT}/.worktrees/child`, branch: "wtgui/child-abc123", head: "def5678", parent: parent.branch, remoteBranch: "exists" },
  ];
  const tasks = [{ id: 2, title: "the child", state: "queued", thread: "T-child", worktree: `${ROOT}/.worktrees/child` }];
  const kids = childrenOf({ id: 1, worktree: ROOT }, parent, { rows, jobs: [], tasks });
  assert.equal(kids.length, 1);
  assert.deepEqual(
    { thread: kids[0].thread, tree: kids[0].tree, branch: kids[0].branch, commit: kids[0].commit, state: kids[0].state, landed: kids[0].landed },
    { thread: "T-child", tree: `${ROOT}/.worktrees/child`, branch: "wtgui/child-abc123", commit: "def5678", state: "queued", landed: null },
  );
  // A child row that reads done WITHOUT the content proof is drawn as running: its own row is not the proof.
  const contradicted = childrenOf({ id: 1, worktree: ROOT }, parent, { rows, jobs: [], tasks: [{ ...tasks[0], state: "done" }], landedFor: () => ({ landed: false, why: "absent from its parent" }) });
  assert.equal(contradicted[0].state, "running");
  assert.equal(contradicted[0].landed, false);
});

test("a child tree whose content is in the parent is done and carries the proof beside its state", () => {
  const parent = rowOf();
  const rows = [parent, { path: `${ROOT}/.worktrees/child`, branch: "wtgui/child-abc123", head: "def5678", parent: parent.branch, remoteBranch: "exists" }];
  const kids = childrenOf({ id: 1, worktree: ROOT }, parent, {
    rows,
    tasks: [{ id: 2, title: "the child", state: "running", thread: "T-child", worktree: `${ROOT}/.worktrees/child` }],
    landedFor: () => ({ landed: true, why: "already in its parent by patch-id" }),
  });
  assert.equal(kids[0].state, "done");
  assert.equal(kids[0].landed, true);
  assert.match(kids[0].why, /patch-id/);
});
