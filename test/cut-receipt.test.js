// THE CUT RECEIPT, THE ROW'S OWN RUN, AND THE LANE A CUT WOULD OPEN.
//
// Three defects measured on 2026-12-01, each pinned by a test that is RED on the code it was written on:
//
//   1. A HALF CUT. One SPAWN produced a tree with no job; another produced nothing with no refusal. The cut is one
//      transaction: validate, branch, worktree, job and row link, the receipt {tree, branch, runId, thread, at} on
//      the row when all four exist, {refused, reason, at} when they do not, and the branch and tree rolled back when
//      the job cannot start.
//   2. BIND BY ID, NEVER BY TEXT. A row is live when its own runId resolves (or a thread it has carried is live),
//      never because some running job's PROMPT mentions its number: an assistant's own sweep turn named #862 and
//      blocked a real cut.
//   3. THE LANE AT THE CUT. The files a cut will touch are computed from its brief and its row's claim, and a live
//      tree already holding any of them REFUSES the cut, naming the existing tree as the remedy. Tonight's three
//      collision cards were the after-the-fact version of this check.
//
// Every repository here is real and under the OS temp dir. The spawner stub performs a REAL `git worktree add`, so
// "no tree behind" and "no branch behind" are git's own answers, never the stub's claim.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const slash = (p) => String(p).replace(/\\/g, "/");
const T0 = Date.parse("2026-12-01T03:10:00.000Z");

function makeRepo(root) {
  const repo = slash(path.join(root, "demo"));
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  configureRepo(repo);
  writeFileSync(path.join(repo, "README.md"), "seed\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "seed");
  mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
  return repo;
}

// git's own view of the trees and branches, which is the only view a "nothing was left behind" claim may rest on.
function trees(repo) {
  return git(repo, "worktree", "list", "--porcelain")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => slash(line.slice("worktree ".length).trim()));
}
const branchExists = (repo, branch) => git(repo, "branch", "--list", branch).trim() !== "";

function fixture(t, { run = "ok" } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-cut-receipt-"));
  const repo = makeRepo(dir);
  const project = { name: "demo", path: repo, mainBranch: "main" };
  const board = [];
  const rows = [];
  const jobs = {
    list: () => board,
    firstOfThread: (thread) => board.find((j) => j.thread === thread) || null,
    busyFor: () => ({ held: false, where: null, by: [] }),
    modelFor: () => null,
    create: async (opts) => ({ id: "job-created", ...opts }),
    answerQuestion: async () => ({ ok: true }),
    stop: async () => ({ ok: true }),
    get: () => null,
    clarify: { state: () => null },
  };
  const made = [];
  // The cut itself: a REAL branch and a REAL worktree, exactly as lib/jobs.js makeWorktree performs it. `run` is what
  // happens after the cut - the gateway accepting the run, or refusing it, which is the half cut this file is about.
  const spawner = async (spec) => {
    const slug = made.length ? `cut-${made.length + 1}` : "cut-1";
    const branch = `wtgui/${slug}-aaaa11`;
    const tree = slash(path.join(repo, ".worktrees", `${slug}-aaaa11`));
    git(repo, "worktree", "add", "-q", "-b", branch, tree, "main");
    made.push({ tree, branch, spec });
    const common = { id: `job-${made.length}`, thread: `t-${made.length}`, cwd: tree, worktreePath: tree, branch, lines: [] };
    if (run === "fail") {
      return {
        ...common,
        status: "failed",
        error: "gateway refused the run (HTTP 500): the runs route answered nothing",
        runId: null,
      };
    }
    return { ...common, runId: `run_${made.length}`, status: "running" };
  };
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir },
    jobs,
    getProjects: () => [project],
    getRows: () => rows,
    spawner,
    now: () => T0,
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* a tree the OS still holds open is the OS's problem, not the suite's */
    }
  });
  const task = (input = {}) => assistant.queueMutate("assistant-1", "add", { title: "a row", ...input }).task;
  const row = (id) => assistant.queueView("assistant-1").tasks.find((x) => x.id === id) || null;
  return { dir, repo, project, assistant, jobs, board, rows, made, task, row };
}

// A real second worktree, dirtied on `file`, with the scanned row the panel would have for it AND the live run that
// row records. Both halves are required: since queue row 899 the lane at the cut counts a tree only while a RUN in it
// is live (`lib/spawn-check.js` liveRunInTree), because a board row's `live` hint outlives the run it was set from.
// A fixture with the card and no run is a tree nobody is in, so it holds nothing and the refusal is unreachable.
function liveTreeWith(fx, { branch = "wtgui/live-aaaa11", file = "lib/report.js" } = {}) {
  const tree = slash(path.join(fx.repo, ".worktrees", branch.slice("wtgui/".length)));
  git(fx.repo, "worktree", "add", "-q", "-b", branch, tree, "main");
  mkdirSync(path.join(tree, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(tree, file), "the live tree's uncommitted work\n");
  fx.board.push({
    id: "job-live",
    runId: "run_live",
    thread: "t-live",
    status: "running",
    cwd: tree,
    worktreePath: tree,
    prompt: "the live tree's own run, which is what makes the tree a holder",
    lines: [],
  });
  fx.rows.push({
    path: tree,
    branch,
    live: true,
    runId: "run_live",
    parent: "main",
    dirty: 1,
    dirtyFiles: [{ code: " M", path: file }],
    untrackedFiles: [],
    commitFiles: [],
    ahead: 0,
  });
  return tree;
}

// ---- 1: one cut, one receipt ----------------------------------------------------------------

test("item 1: a job that cannot start leaves a refusal on the row and no branch or tree behind", async (t) => {
  const fx = fixture(t, { run: "fail" });
  const added = fx.task({ title: "cut a tree and start a run" });
  const before = trees(fx.repo).length;

  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: "cut the tree for the receipt", taskId: added.id }, { source: "assistant" }),
    /refused the run|HTTP 500/,
    "a cut whose job cannot start is a refusal, not a quiet half cut",
  );

  const after = fx.row(added.id);
  assert.equal(trees(fx.repo).length, before, "git lists no new worktree: the tree was rolled back");
  assert.equal(branchExists(fx.repo, "wtgui/cut-1-aaaa11"), false, "the branch the cut made was rolled back too");
  assert.ok(after.cut, "the row carries a cut receipt");
  assert.equal(after.cut.refused, true, "the receipt is a refusal");
  assert.match(after.cut.reason, /refused the run/, "it says why the cut did not finish");
  assert.ok(after.cut.at, "and when");
  assert.equal(after.state, "queued", "the row was not moved to running");
  assert.equal(after.thread, null, "no thread was linked");
  assert.equal(after.runId, null, "no run was linked");
});

test("item 1: a spawner that starts nothing writes a refusal, never a silence", async (t) => {
  const fx = fixture(t);
  const added = fx.task({ title: "a cut that resolves nothing" });
  fx.assistant.spawner = async () => null;

  await assert.rejects(() => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: "a brief nobody started", taskId: added.id }, { source: "assistant" }), /nothing was started|no run/i);
  const after = fx.row(added.id);
  assert.equal(after.cut?.refused, true, "the row says the cut was refused");
  assert.ok(String(after.cut?.reason || "").length > 0, "with the reason");
  assert.equal(after.state, "queued");
});

test("item 1: a cut that starts writes {tree, branch, runId, thread, at} on the row", async (t) => {
  const fx = fixture(t);
  const added = fx.task({ title: "cut a tree and start a run" });
  const job = await fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: "cut the tree for the receipt", taskId: added.id }, { source: "assistant" });
  const after = fx.row(added.id);

  assert.ok(job?.id, "the run started");
  assert.equal(after.state, "running");
  assert.equal(after.cut.tree, fx.made[0].tree, "the receipt names the tree");
  assert.equal(after.cut.branch, fx.made[0].branch, "and the branch the cut made");
  assert.equal(after.cut.runId, "run_1", "and the run");
  assert.equal(after.cut.thread, "t-1", "and the thread");
  assert.equal(after.cut.at, new Date(T0).toISOString(), "stamped with the cut's own clock");
  assert.equal(after.cut.refused, undefined, "a completed cut is not a refusal");
  // The receipt is the row's own record, not a reply the caller has to remember: it survives the file.
  assert.deepEqual(fx.row(added.id).cut, after.cut, "the queue file carries it back on the next read");
});

// ---- 2: bind by id, never by text ------------------------------------------------------------

test("item 2: a sweep prompt naming the row does not make it unstartable", async (t) => {
  const fx = fixture(t);
  const added = fx.task({ title: "the row a sweep mentions" });
  // A live turn that mentions the row the way a digest sweep does - and is not that row's run by id or by thread.
  fx.board.push({
    id: "job-sweep",
    runId: "run_sweep",
    thread: "t-sweep",
    status: "running",
    cwd: fx.repo,
    prompt: `wake sweep: #${added.id} queued, row #${added.id} is waiting, task ${added.id} needs a cut`,
    lines: [],
    origin: { kind: "assistant-wake" },
  });

  assert.equal(fx.assistant.spawnTaskRefusal("assistant-1", added.id), null, "text is not an identity: the row has no live run of its own");
  const job = await fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: "do the thing the sweep listed", taskId: added.id }, { source: "assistant" });
  assert.ok(job?.id, "the cut reached the spawner");
  assert.equal(fx.row(added.id).state, "running", "and the row was linked to its own run");
});

test("item 2: the row's OWN runId still refuses a second worker", async (t) => {
  const fx = fixture(t);
  const added = fx.task({ title: "already being worked" });
  fx.assistant.queueMutate("assistant-1", "edit", { id: added.id, runId: "run_own" });
  fx.board.push({ id: "job-own", runId: "run_own", thread: "t-own", status: "running", cwd: fx.repo, prompt: "unrelated words", lines: [] });
  assert.match(String(fx.assistant.spawnTaskRefusal("assistant-1", added.id)), /already has a live run/);
});

// ---- 3: the lane at the cut ------------------------------------------------------------------

test("item 3: an overlapping second cut is refused before any tree exists, naming the existing tree", async (t) => {
  const fx = fixture(t);
  const live = liveTreeWith(fx, { branch: "wtgui/live-aaaa11", file: "lib/report.js" });
  const added = fx.task({ title: "the second cut" });
  const before = trees(fx.repo).length;

  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: "rewrite lib/report.js so the totals agree", taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.match(err.message, /lib\/report\.js/, "the shared file is named");
      assert.ok(err.message.includes(live), "the live tree that already holds it is offered as the remedy");
      return true;
    },
  );

  assert.equal(trees(fx.repo).length, before, "no second tree was cut");
  assert.equal(fx.made.length, 0, "the spawner was never asked");
  const after = fx.row(added.id);
  assert.equal(after.cut?.refused, true, "the row records the refusal");
  assert.match(String(after.cut?.reason || ""), /lib\/report\.js/);
});

test("item 3: a brief that names no held file still cuts", async (t) => {
  const fx = fixture(t);
  liveTreeWith(fx, { branch: "wtgui/live-aaaa11", file: "lib/report.js" });
  const added = fx.task({ title: "a cut elsewhere" });

  const job = await fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: "add a note to docs/notes.md", taskId: added.id }, { source: "assistant" });
  assert.ok(job?.id, "a disjoint brief is not in the lane");
  assert.equal(fx.made.length, 1);
  assert.equal(fx.row(added.id).cut?.refused, undefined);
});

// The control for the two above: the SAME card, the same file, and a run that has settled. The lane is a run fact, so
// this cut takes the file - which is what makes the refusal in item 3 the live run's answer and not the card's. Delete
// the job from `liveTreeWith` and this case stays green while item 3 goes red: the pair is what holds the fixture.
test("item 3: a live card whose run has settled holds nothing", async (t) => {
  const fx = fixture(t);
  liveTreeWith(fx, { branch: "wtgui/live-aaaa11", file: "lib/report.js" });
  fx.board[0].status = "interrupted";
  const added = fx.task({ title: "the same file, after the run settled" });

  const job = await fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: "rewrite lib/report.js so the totals agree", taskId: added.id }, { source: "assistant" });
  assert.ok(job?.id, "a tree nobody is in holds nothing");
  assert.equal(fx.made.length, 1, "and the cut was performed");
  assert.equal(fx.row(added.id).cut?.refused, undefined);
});
