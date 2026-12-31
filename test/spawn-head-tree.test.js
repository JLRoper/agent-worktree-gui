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
import assert from "node:assert/strict";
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
  for (const at of [checkout, asked, headTree]) mkdirSync(at, { recursive: true });
  writeFileSync(path.join(asked, "README.md"), "asked\n");
  writeFileSync(path.join(headTree, "README.md"), "head\n");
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
  return { dir, project, jobs, assistant, rows, checkout, asked, headTree };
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
