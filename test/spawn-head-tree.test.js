// THE HEAD TREE AT THE CUT (queue row 1738): which tree holds the branch a landing is about, and whether it is busy
// AT THE MOMENT THE LINE IS CHECKED rather than when the board last looked.
//
// The defect this file exists for: a cut that refuses on the board's own per-tree record ("live", "liveWhy",
// "lastAliveAt") turns a tree that has been idle for a quarter of an hour into a line the reader is told to wait on
// for a run that already ended. The record is a HINT that buys a re-check; the answer is the job store at the cut and
// the tree's own lock, and a record that CANNOT be re-checked keeps its refusal with its age in the sentence.
//
// What this file pins:
//
//   1. an idle-for-fifteen-minutes tree STARTS: a record that says a run is there, re-checked against a job store that
//      no longer holds it, is a note carrying the record's age - never a refusal;
//   2. a genuinely busy tree is still REFUSED, with the live job's id and thread quoted, and the remedy naming the
//      tree to start in instead;
//   3. a record that cannot be re-checked still refuses, and the sentence says how old the record is;
//   4. the tree's own lock refuses too, because it is a fact about the tree and not a record of one;
//   5. the route answers all of this for the cut: the busy head tree is refused before the line is written, the stale
//      record is allowed with its age, and a branch no tree holds is the answer the route always gave.
//   6. THE BRANCH IS RESOLVED AT THE CUT, NOT HANDED IN (queue row 1806): a hand-written SPAWN that passes no
//      `branch=` is judged on the branch the named tree is checked out on - the worktree list's row first, then one
//      git read in the tree - the tree that holds it is judged even when that is the tree the cut names, every
//      sentence says which source answered, and a tree on no branch is told rather than passed over.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { Jobs } from "../lib/jobs.js";
import {
  HEAD_TREE_CODES,
  ageMinutes,
  agePhrase,
  headTreeBusy,
  recordedBusyOf,
  treeHeadBranch,
  treeLockOf,
  treeRowFor,
} from "../lib/spawn-target.js";
import { SPAWN_CHECK_PATH, createSpawnCheckRoutes } from "../routes/assistant-spawn-check.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const NOW = Date.parse("2026-12-31T18:00:00.000Z");
const HEAD_TREE = { path: "/srv/proj/.worktrees/feature-abc123", branch: "wtgui/feature-abc123", locked: false };

// ---------- the judgement itself ----------

test("a live run in the head tree is refused, and the sentence quotes the job and the thread", () => {
  const check = headTreeBusy({
    branch: "wtgui/feature-abc123",
    tree: HEAD_TREE,
    live: [{ id: "job-ab12cd34", thread: "wtgui-feature-abc123", status: "running", runId: "run_9f" }],
    now: NOW,
  });
  assert.equal(check.check, "head");
  assert.equal(check.code, HEAD_TREE_CODES.busy);
  assert.equal(check.judgedBy, "the job store");
  assert.equal(check.allowed, undefined, "a live run is a refusal, never a note");
  assert.match(check.reason, /the tree that holds the head branch wtgui\/feature-abc123/);
  assert.match(check.reason, /job job-ab12cd34 on thread wtgui-feature-abc123, running/);
  assert.match(check.remedy, /wait for job job-ab12cd34 on thread wtgui-feature-abc123 to end/);
  assert.match(check.remedy, /SPAWN IN \/srv\/proj\/\.worktrees\/feature-abc123/, "the remedy offers the tree to start in");
});

test("a live run outranks a much older record: the judgement is what is true now", () => {
  const check = headTreeBusy({
    branch: "wtgui/feature-abc123",
    tree: HEAD_TREE,
    live: [{ id: "job-new", thread: "t-new", status: "starting" }],
    recorded: { at: "2026-12-31T17:20:00.000Z", why: "panel-agent(1) writing" },
    now: NOW,
  });
  assert.equal(check.code, HEAD_TREE_CODES.busy);
  assert.match(check.reason, /job job-new on thread t-new, starting/);
  assert.doesNotMatch(check.reason, /40 min old/, "the live fact is the sentence, not the record's age");
});

test("an idle-for-fifteen-minutes tree starts: the record is re-checked, found stale, and its age is said", () => {
  const check = headTreeBusy({
    branch: "wtgui/feature-abc123",
    tree: HEAD_TREE,
    live: [],
    recorded: { at: "2026-12-31T17:45:00.000Z", why: "panel-agent(1) editing lib/a.js" },
    now: NOW,
  });
  assert.equal(check.allowed, true, "a record the store has outlived is a NOTE, not a refusal");
  assert.equal(check.code, HEAD_TREE_CODES.free);
  assert.match(check.reason, /is 15 min old and the job store no longer holds it/);
  assert.match(check.reason, /so the tree is free and the cut takes the line/);
  assert.match(check.remedy, /never ends a line/);
});

test("a record that cannot be re-checked still refuses, and the age is in the sentence", () => {
  const check = headTreeBusy({
    branch: "wtgui/feature-abc123",
    tree: HEAD_TREE,
    liveRead: "unreadable",
    recorded: { at: "2026-12-31T17:45:00.000Z", why: "panel-agent(1) editing lib/a.js" },
    now: NOW,
  });
  assert.equal(check.allowed, undefined, "an unreadable re-check is not proof the tree is free");
  assert.equal(check.code, HEAD_TREE_CODES.unreadable);
  assert.equal(check.judgedBy, "the board's record, which the job store could not confirm");
  assert.match(check.reason, /could not be read at the cut/);
  assert.match(check.reason, /is 15 min old/);
  assert.match(check.remedy, /re-run the pre-flight when the job store answers/);
});

test("an unreadable store with no record at all refuses nothing: there is no evidence to act on", () => {
  assert.equal(headTreeBusy({ branch: "b", tree: HEAD_TREE, liveRead: "unreadable", recorded: null, now: NOW }), null);
});

test("the tree's own lock refuses, because it is a fact about the tree and not a record of one", () => {
  const check = headTreeBusy({
    branch: "wtgui/feature-abc123",
    tree: HEAD_TREE,
    lock: { locked: true, why: "hands off, the reader is working in it" },
    now: NOW,
  });
  assert.equal(check.code, HEAD_TREE_CODES.locked);
  assert.equal(check.judgedBy, "the tree's own lock");
  assert.match(check.reason, /is locked \(hands off, the reader is working in it\)/);
  assert.match(check.remedy, /git worktree unlock \/srv\/proj\/\.worktrees\/feature-abc123/);
});

test("no holder, no lock, no record: the judgement answers nothing and leaves the line alone", () => {
  assert.equal(headTreeBusy({ branch: "b", tree: null }), null, "no tree holds the branch");
  assert.equal(headTreeBusy({ branch: "b", tree: HEAD_TREE, live: [], lock: { locked: false }, recorded: null, now: NOW }), null);
  assert.equal(headTreeBusy({}), null, "no arguments is no answer, never a refusal");
});

test("the age is said in minutes, and an unreadable time is said as such", () => {
  assert.equal(ageMinutes("2026-12-31T17:45:00.000Z", NOW), 15);
  assert.equal(ageMinutes("2026-12-31T17:59:40.000Z", NOW), 0);
  assert.equal(ageMinutes(null, NOW), null);
  assert.equal(ageMinutes("not a time", NOW), null);
  assert.equal(agePhrase(15), "15 min old");
  assert.equal(agePhrase(1), "1 min old");
  assert.equal(agePhrase(0), "less than a minute old");
  assert.equal(agePhrase(null), "with no time on it");
});

test("the recorded busy state is read from the board's row, and silence is not busy", () => {
  assert.equal(recordedBusyOf(null), null);
  assert.equal(recordedBusyOf({ live: false, liveWhy: "nothing moving" }), null, "a row that says free records no busy state");
  assert.deepEqual(recordedBusyOf({ live: true, lastAliveAt: "a", scannedAt: "b", liveWhy: "panel-agent(1)" }), {
    at: "a",
    scannedAt: "b",
    why: "panel-agent(1)",
  });
  assert.equal(recordedBusyOf({ live: true, scannedAt: "b" }).at, "b", "with no lastAliveAt the scan time is the stamp");
  assert.equal(recordedBusyOf({ live: true, lastAliveAt: "a" }).at, "a", "the last time it was seen alive outranks the scan");
});

test("a row is found by its path, however the slash and the case were written", () => {
  const rows = [{ path: "C:/Proj/.worktrees/x", branch: "b" }];
  assert.equal(treeRowFor(rows, "c:\\proj\\.worktrees\\x\\").branch, "b");
  assert.equal(treeRowFor(rows, "C:/Proj/.worktrees/other"), null);
  assert.equal(treeRowFor(rows, null), null);
  assert.equal(treeRowFor(null, "C:/x"), null);
});

test("the tree's own lock is read from the tree's gitdir, not from a list somebody wrote", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-head-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const gitdir = path.join(dir, "repo", ".git", "worktrees", "feature-abc123");
  mkdirSync(gitdir, { recursive: true });
  const tree = path.join(dir, "feature-abc123");
  mkdirSync(tree, { recursive: true });
  writeFileSync(path.join(tree, ".git"), `gitdir: ${slash(gitdir)}\n`);

  const free = await treeLockOf(tree);
  assert.equal(free.locked, false, "an unlocked worktree is free");

  writeFileSync(path.join(gitdir, "locked"), "hands off\n");
  const locked = await treeLockOf(tree);
  assert.equal(locked.locked, true);
  assert.equal(locked.why, "hands off", "the lock's own words are the reason");
  assert.equal(slash(locked.at), slash(path.join(gitdir, "locked")), "the lock file that was read is named");

  assert.equal(await treeLockOf(path.join(dir, "no-such-tree")), null, "a tree that is not there cannot be judged");
});

// ---------- the route: refused at the cut, not fifteen minutes in ----------

function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-head-tree-"));
  const checkout = slash(path.join(dir, "checkout"));
  const asked = slash(path.join(dir, "checkout", ".worktrees", "20261231_1223_ASSISTANT-3_headTreeCut"));
  const headTree = slash(path.join(dir, "checkout", ".worktrees", "20261231_1042_ASSISTANT-3_feature"));
  // Two more trees the row-1806 tests need: one whose branch a landing would re-align in place, and one on no branch
  // at all (a directory git cannot name a branch for, which is what a detached checkout answers).
  const lockedTree = slash(path.join(dir, "checkout", ".worktrees", "20270101_0900_ASSISTANT-3_lockedLanding"));
  const bareTree = slash(path.join(dir, "checkout", ".worktrees", "20270101_0910_ASSISTANT-3_noBranch"));
  for (const at of [checkout, asked, headTree, lockedTree, bareTree]) mkdirSync(at, { recursive: true });
  writeFileSync(path.join(asked, "README.md"), "asked\n");
  writeFileSync(path.join(headTree, "README.md"), "head\n");
  writeFileSync(path.join(lockedTree, "README.md"), "locked\n");
  writeFileSync(path.join(bareTree, "README.md"), "bare\n");
  const project = { name: "proj", path: checkout, mainBranch: "main" };
  const config = { jobsFile: path.join(dir, "jobs.json"), defaultCwd: dir };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const rows = [];
  const assistant = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "assistant.json") },
    jobs,
    getProjects: () => [project],
    getRows: () => rows,
    getChildren: () => ({}),
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { dir, project, jobs, assistant, rows, checkout, asked, headTree, lockedTree, bareTree };
}

async function ask(p, { task = "", tree = "", project = "proj", branch = "", reads = null } = {}) {
  const out = { status: null, body: null };
  const send = (res, status, body) => {
    out.status = status;
    out.body = body;
  };
  const handler = createSpawnCheckRoutes({
    assistant: p.assistant,
    getProjects: () => [p.project],
    config: { token: "tok-test-alpha" },
    sendJson: send,
    authorised: (req, token) => req.headers["x-panel-token"] === token,
    headTreeReads: reads,
  });
  const query = new URLSearchParams();
  if (task) query.set("task", String(task));
  if (tree) query.set("tree", tree);
  if (project) query.set("project", project);
  if (branch) query.set("branch", branch);
  const url = new URL(`http://localhost${SPAWN_CHECK_PATH}${query.toString() ? `?${query}` : ""}`);
  await handler({ method: "GET", headers: { "x-panel-token": "tok-test-alpha" } }, {}, SPAWN_CHECK_PATH, url);
  return out;
}

// The worktree list the route would read: the cut's tree on its own branch, and the head tree on the branch the
// landing is about. Injected so the test is about the judgement and not about a git child.
const listRows = (p) => async () => [
  { path: p.checkout, branch: "main" },
  { path: p.asked, branch: "20261231_1223_ASSISTANT-3_headTreeCut" },
  { path: p.headTree, branch: "wtgui/feature-abc123" },
];

test("a busy head tree is refused AT THE CUT, with the live job and thread and the tree to start in", async (t) => {
  const p = fixture(t);
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "land the feature" }).task;
  // A live run stands in the tree that holds the branch the cut is about. The cut names a DIFFERENT, free tree:
  // this is the landing that would otherwise discover the busy head tree fifteen minutes in.
  p.jobs.jobs.set("job-live-head", {
    id: "job-live-head",
    thread: "wtgui-feature-writer-ab12cd",
    status: "running",
    cwd: p.headTree,
    prompt: "write the feature",
    lines: [],
    origin: { kind: "assistant-spawn" },
  });
  const out = await ask(p, {
    task: row.id,
    tree: p.asked,
    branch: "wtgui/feature-abc123",
    reads: { worktreeRows: listRows(p), lock: async () => ({ locked: false }), rows: () => [] },
  });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, false, "the cut answers the lander's question before the line is written");
  assert.equal(out.body.checks.at(-1).check, "head");
  assert.equal(out.body.checks.at(-1).code, "head_tree_busy");
  assert.match(out.body.reason, /job job-live-head on thread wtgui-feature-writer-ab12cd, running/);
  assert.match(out.body.remedy, new RegExp(`SPAWN IN ${p.headTree.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.equal(out.body.headTree.path, p.headTree);
  assert.equal(out.body.headTree.code, "head_tree_busy");
  assert.equal(out.body.headTree.live.id, "job-live-head", "the answer carries the live job's id, not a sentence to parse");
});

test("an idle-for-fifteen-minutes head tree now starts, and the answer says how old the record was", async (t) => {
  const p = fixture(t);
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "land the feature" }).task;
  // The board's record still says a run is in that tree; the job store holds nothing, because the run ended a quarter
  // of an hour ago. This is the line that used to be refused "busy" for a tree that is idle.
  const scannedAt = new Date(Date.now() - 15 * 60_000).toISOString();
  const out = await ask(p, {
    task: row.id,
    tree: p.asked,
    branch: "wtgui/feature-abc123",
    reads: {
      worktreeRows: listRows(p),
      lock: async () => ({ locked: false }),
      rows: () => [{ path: p.headTree, live: true, lastAliveAt: scannedAt, scannedAt, liveWhy: "panel-agent(1) editing lib/a.js" }],
    },
  });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true, "a record the store has outlived does not stop the line");
  const note = out.body.checks.at(-1);
  assert.equal(note.code, "head_tree_free");
  assert.equal(note.allowed, true);
  assert.match(out.body.reason, /is 15 min old and the job store no longer holds it/);
  assert.match(out.body.reason, /the tree is free and the cut takes the line/);
  assert.equal(out.body.headTree.recorded.minutes, 15, "the age travels as a number too");
});

test("a head tree whose record cannot be re-checked still refuses, with the age in the sentence", async (t) => {
  const p = fixture(t);
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "land the feature" }).task;
  const out = await ask(p, {
    task: row.id,
    tree: p.asked,
    branch: "wtgui/feature-abc123",
    reads: {
      worktreeRows: listRows(p),
      lock: async () => ({ locked: false }),
      liveJobs: () => {
        throw new Error("the store is being rewritten");
      },
      rows: () => [{ path: p.headTree, live: true, lastAliveAt: new Date(Date.now() - 15 * 60_000).toISOString(), liveWhy: "panel-agent(1)" }],
    },
  });
  assert.equal(out.body.ok, false);
  assert.equal(out.body.checks.at(-1).code, "head_tree_unreadable");
  assert.match(out.body.reason, /could not be read at the cut/);
  assert.match(out.body.reason, /is 15 min old/);
});

test("a branch no tree holds leaves the answer exactly as it was", async (t) => {
  const p = fixture(t);
  const out = await ask(p, {
    tree: p.asked,
    reads: { worktreeRows: listRows(p), lock: async () => ({ locked: false }), rows: () => [] },
  });
  assert.equal(out.body.ok, true, "the asked tree's own branch has no second holder, so nothing is added");
  assert.equal(out.body.headTree, undefined, "no head tree was found, and none is invented");
  assert.equal(out.body.checks.length, 0);
});

test("an unreadable worktree list is not an answer: the route adds nothing rather than guessing", async (t) => {
  const p = fixture(t);
  const out = await ask(p, {
    tree: p.asked,
    reads: {
      worktreeRows: () => {
        throw new Error("git worktree list failed");
      },
      lock: async () => ({ locked: false }),
      rows: () => [],
    },
  });
  assert.equal(out.body.ok, true);
  assert.equal(out.body.headTree, undefined, "nobody could tell which tree holds the branch, and nobody says so as a fact");
});

// ---------- row 1806: the branch is resolved AT THE CUT, not handed in ----------
//
// The defect: with no `branch=` the check asked about the named tree's own branch and then excluded that same tree as
// the holder, so the answer was "nobody" every time - git never checks one branch out twice. The check ran only when
// a caller remembered `branch=`, and the common hand-written line checked nothing. These pin the line that does not
// pass it.

// One comparable path, the way the route compares them.
const same = (a, b) => String(a).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === String(b).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

test("a hand-written SPAWN with NO branch= into a locked tree that holds its head branch is refused, and the branch and its source are named", async (t) => {
  const p = fixture(t);
  const out = await ask(p, {
    tree: p.lockedTree,
    reads: {
      // The tree IS the one on the branch. Before row 1806 the route excluded it and answered nothing.
      worktreeRows: async () => [
        { path: p.checkout, branch: "main" },
        { path: p.lockedTree, branch: "featureLanding" },
        { path: p.headTree, branch: "wtgui/feature-abc123" },
      ],
      lock: async (at) => ({ locked: same(at, p.lockedTree), why: "the reader holds it" }),
      rows: () => [],
    },
  });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, false, "no branch= is not a reason to skip the check");
  const check = out.body.checks.at(-1);
  assert.equal(check.check, "head");
  assert.equal(check.code, "head_tree_locked");
  assert.equal(check.branchSource, "list", "the worktree list's row answered, and the answer says so");
  assert.match(check.reason, /the tree that holds the head branch featureLanding/);
  assert.match(check.reason, /the head branch of that tree reads featureLanding from the worktree list/);
  assert.match(check.remedy, /unlock .*lockedLanding/);
  assert.doesNotMatch(check.remedy, /start the cut in that tree instead/, "the tree it names is the tree the cut is in");
  assert.equal(out.body.headTree.same, true, "the holder is the tree the cut names, and the answer says so");
  assert.equal(out.body.headTree.code, "head_tree_locked");
});

test("a live run in the tree the cut names is the cut's OWN rule's question: no head check is added, so a dead-run re-issue stays allowed", async (t) => {
  const p = fixture(t);
  p.jobs.jobs.set("job-holding-it", {
    id: "job-holding-it",
    thread: "wtgui-holding-it",
    status: "running",
    cwd: p.lockedTree,
    prompt: "land the feature",
    lines: [],
    origin: { kind: "assistant-spawn" },
  });
  const out = await ask(p, {
    tree: p.lockedTree,
    reads: {
      worktreeRows: async () => [
        { path: p.checkout, branch: "main" },
        { path: p.lockedTree, branch: "lockedLanding" },
        { path: p.headTree, branch: "wtgui/feature-abc123" },
      ],
      lock: async () => ({ locked: false }),
      rows: () => [],
    },
  });
  // Row 1806 measured this against test/reuse-policy.test.js: the cut lets a NEW agent into the SAME tree once the
  // runs API calls the old run DEAD, and `headTreeBusy`'s job-store read cannot see that verdict. So the asking tree is
  // judged on its lock only - the cut's own disposal of a live run keeps the sentence it always had.
  assert.equal((out.body.checks || []).filter((c) => c.check === "head").length, 0, "the cut's reuse rule owns this tree's live run");
  const hold = (out.body.checks || []).find((c) => c.check === "hold");
  assert.ok(hold, "the held-tree answer is still the one the line gets");
  assert.match(out.body.reason, /already has a live run/);
});

test("with no row for the tree in the worktree list, the branch comes from one git read in the tree and the sentence says so", async (t) => {
  const p = fixture(t);
  const out = await ask(p, {
    tree: p.asked,
    reads: {
      // The list is readable and knows the other tree, but carries no branch for the one the cut names: the case the
      // list cannot answer and git can.
      worktreeRows: async () => [{ path: p.checkout, branch: "main" }, { path: p.asked, branch: null }],
      headBranch: async (at) => ({ ok: true, branch: same(at, p.asked) ? "20261231_1223_ASSISTANT-3_headTreeCut" : null, why: null }),
      lock: async () => ({ locked: true, why: "hands off" }),
      rows: () => [],
    },
  });
  const check = out.body.checks.at(-1);
  assert.equal(check.code, "head_tree_locked");
  assert.equal(check.branchSource, "tree");
  assert.match(check.reason, /the head branch of that tree reads 20261231_1223_ASSISTANT-3_headTreeCut from the tree's own HEAD/);
});

test("a tree with no branch to read is told, not passed over: the line is taken and the answer says the check had nothing to ask", async (t) => {
  const p = fixture(t);
  const out = await ask(p, {
    tree: p.bareTree,
    reads: {
      worktreeRows: async () => [{ path: p.checkout, branch: "main" }, { path: p.bareTree, branch: null }],
      headBranch: async () => ({ ok: true, branch: null, why: "its HEAD is detached, so it is on no branch" }),
      lock: async () => ({ locked: false }),
      rows: () => [],
    },
  });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true, "a tree on no branch is not a refusal");
  const note = out.body.checks.at(-1);
  assert.equal(note.code, "head_tree_no_branch");
  assert.equal(note.allowed, true);
  assert.match(note.reason, /could not read a head branch for .*noBranch \(its HEAD is detached, so it is on no branch\)/);
  assert.match(note.reason, /has nothing to ask/);
  assert.equal(out.body.headTree.code, "head_tree_no_branch");
});

test("a free tree with no branch= still cuts normally, and nothing is added to the answer", async (t) => {
  const p = fixture(t);
  const out = await ask(p, {
    tree: p.asked,
    reads: { worktreeRows: listRows(p), lock: async () => ({ locked: false }), rows: () => [] },
  });
  assert.equal(out.body.ok, true, "a free tree holding its own branch is a line the cut takes");
  assert.equal(out.body.headTree, undefined, "nothing to say about a free tree, so nothing is said");
  assert.equal((out.body.checks || []).filter((c) => c.check === "head").length, 0);
});

test("a caller's branch= stays authoritative: it is judged as the caller's word, not second-guessed by the tree", async (t) => {
  const p = fixture(t);
  const out = await ask(p, {
    tree: p.lockedTree,
    branch: "wtgui/feature-abc123",
    reads: {
      worktreeRows: listRows(p),
      // The tree the cut names is on featureLanding, and the caller says the landing is about wtgui/feature-abc123:
      // the tree the caller's branch names is the one judged, and the sentence credits the caller.
      lock: async () => ({ locked: true, why: "hands off" }),
      rows: () => [],
    },
  });
  const check = out.body.checks.at(-1);
  assert.equal(check.code, "head_tree_locked");
  assert.equal(check.branchSource, "caller");
  assert.match(check.reason, /the tree that holds the head branch wtgui\/feature-abc123/);
  assert.match(check.reason, /the caller named wtgui\/feature-abc123/);
  assert.equal(out.body.headTree.same, false, "the tree the caller named is not the one the cut is in");
});

test("the branch is read from the tree itself by git, and a detached checkout answers no branch", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-head-branch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "test@example.test"]);
  git(dir, ["config", "user.name", "test"]);
  writeFileSync(path.join(dir, "README.md"), "x\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "one"]);

  const onBranch = await treeHeadBranch(dir);
  assert.equal(onBranch.ok, true);
  assert.equal(onBranch.branch, "main", "git's own word for the branch the tree is checked out on");

  git(dir, ["checkout", "-q", "--detach"]);
  const detached = await treeHeadBranch(dir);
  assert.equal(detached.ok, true);
  assert.equal(detached.branch, null, "a detached checkout is on no branch, and null is not a branch name");
  assert.match(detached.why, /detached/);

  const plain = path.join(dir, "no-such-tree");
  const refused = await treeHeadBranch(plain);
  assert.equal(refused.ok, false, "a tree that is not there is not a branch");
  assert.equal(refused.branch, null);
  assert.ok(refused.why, "and the reason is git's own line, never an invented branch");
  assert.equal((await treeHeadBranch("")).ok, false, "no tree named is not a branch either");
});
