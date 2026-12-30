// A RUN THAT HITS ITS TOOL-CALL CAP READS CAPPED, AND ONE PRESS CONTINUES IT IN ITS OWN TREE (queue row 1625).
//
// Measured on 2026-12-30 after row 1618 stopped at 187 of 200 calls with six dirty files: at the cap the run ends
// CLEAN (exit 0, status done, no error), its work stays in the tree, and the panel said STALE - the word it uses for a
// run whose thread died - with a Requeue repair that starts NOTHING. Nothing continued the work: a new session in that
// tree only happened because a manager wrote `SPAWN IN` by hand. And the dead row kept the head of its lane, so a
// dependant row read "after #1618" and waited behind a run that had already finished (row 1624 sat 20 minutes on it).
//
// What this file pins, in the order the row lists it:
//
//   1. the cap's own reading - 200 calls is capped, 199 is not, and a failed or cancelled run at 200 is never relabelled
//      as a cap (the word describes a clean end at a budget, not a count);
//   2. a capped row reads CAPPED with the count it spent and the count of unfinished TODOs, and is NOT stale;
//   3. a run that ended normally mid-task keeps the old STALE shape, with Requeue and no capped block;
//   4. the lane: a capped (or stale) row does not head its lane and does not make a queued peer wait;
//   5. continue in this tree cuts a NEW session in the SAME tree, and its brief is the facts - row, tree, branch, last
//      commit, dirty files, the cap and the leftover TODO list - with no prose;
//   6. the lane re-taken: after the continue, a queued peer on those files reads SKIP again (the new run holds it);
//   7. a continue refused because a live peer took the lane meanwhile names that peer and cuts nothing;
//   8. the route: POST /api/assistant/queue {action:"continue"} answers 200 with the brief, and a refusal answers 409
//      with the sentence.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { TodoLists } from "../lib/todos.js";
import { capHit, capOf, capSpent } from "../lib/run-cap.js";
import { TOOL_CALL_CAP } from "../lib/tool-call-cap.js";
import { continueBrief, CONTINUE_LABEL } from "../lib/continue-brief.js";
import { outcomeFrom } from "../lib/completion.js";
import { addTask, decorateTasks, queueCounts, readQueueFile, setTaskState, writeQueueFile, queuePathOf } from "../lib/assistant/queue.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
// A path spelled like the board spells one, and synthetic on purpose: no drive letter, so nothing here points at a
// folder on the machine that wrote it.
const TREE = "/worktrees/row-1625-abc123";
const T1 = "wtgui-row-1625-capped-abc123";
const T2 = "wtgui-row-1625-peer-def456";

// One job of one thread, in the shape the store hands over: the fields the queue reads and nothing else.
const jobOf = (thread, status, { id = "aa11bb22", runId = "run_aa11", cwd = TREE, toolCallCount = 0, cap = null, outcome = null, endedAt = "2024-05-01T09:30:00.000Z" } = {}) => ({
  id,
  thread,
  runId,
  status,
  cwd,
  worktreePath: cwd,
  startedAt: "2024-05-01T09:00:00.000Z",
  endedAt: status === "running" ? null : endedAt,
  toolCallCount,
  toolCallCap: TOOL_CALL_CAP,
  cap,
  outcome,
  lines: [],
  artifacts: [],
  attachments: [],
  toolTimings: [],
});
const liveIn = (list) => (thread) => list.some((j) => String(j.thread || "") === String(thread || "") && j.status === "running");
const cappedJob = (over = {}) =>
  jobOf(T1, "done", { toolCallCount: 200, cap: { hit: true, calls: 200, cap: 200 }, outcome: { word: "capped", exitCode: 0, reason: "stopped at its tool-call cap" }, ...over });

// ---- 1. the cap's own reading ------------------------------------------------------------------------------

test("the cap is read from the run's counter: 200 is capped, 199 is not, and a failure is never relabelled", () => {
  assert.equal(TOOL_CALL_CAP, 200, "the cap itself is not moved by this row");
  assert.equal(capHit({ toolCallCount: 200 })?.calls, 200);
  assert.equal(capHit({ toolCallCount: 201 })?.calls, 201, "a turn past the cap still reads its own count");
  assert.equal(capHit({ toolCallCount: 199 }), null, "one call short of the cap is not a cap");
  assert.equal(capHit({}), null);

  const clean = outcomeFrom({ runStatus: "completed", run: { exit_code: 0 }, cap: capHit({ toolCallCount: 200 }) });
  assert.deepEqual([clean.word, clean.exitCode], ["capped", 0], "a clean end at the cap is its own word");
  assert.match(clean.reason, /200 of 200 calls/);
  const below = outcomeFrom({ runStatus: "completed", run: { exit_code: 0 }, cap: capHit({ toolCallCount: 190 }) });
  assert.equal(below.word, "normal", "a run below the cap that ended cleanly keeps the word it had");
  const failed = outcomeFrom({ runStatus: "failed", run: { exit_code: 2 }, cap: capHit({ toolCallCount: 200 }) });
  assert.equal(failed.word, "failed", "a failure at 200 calls is a failure, not a cap: the word describes a CLEAN end");
  const stopped = outcomeFrom({ runStatus: "cancelled", run: {}, termination: { by: "reader" }, cap: capHit({ toolCallCount: 200 }) });
  assert.equal(stopped.word, "interrupted", "the reader's stop outranks the count");

  // The summary read: the stored record first, the outcome word for a card recorded before the field existed.
  assert.deepEqual(capOf({ cap: { hit: true, calls: 200, cap: 200 } }), { hit: true, calls: 200, cap: 200 });
  assert.deepEqual(capOf({ outcome: { word: "capped" }, toolCallCount: 205, toolCallCap: 200 }), { hit: true, calls: 205, cap: 200 });
  assert.equal(capOf({ outcome: { word: "normal" }, toolCallCount: 205 }), null);
  assert.equal(capSpent({ calls: 200, cap: 200 }), "200 of 200 tool calls");
});

// ---- 2 and 3. the row: CAPPED with its counts, and the old STALE shape left alone -----------------------------

test("a capped row reads CAPPED with its counts, holds no lane, and offers the continue", () => {
  let q = addTask([], { title: "the capped one", thread: T1, files: ["lib/x.js"], project: "p" }).tasks;
  q = setTaskState(q, 1, "running").tasks;
  q[0].worktree = TREE;
  q[0].runId = "aa11bb22";
  const jobs = [cappedJob()];
  const todos = { open: 3, total: 5, doing: 1, done: 2, dropped: 0 };
  const [row] = decorateTasks(q, { jobs, isLive: liveIn(jobs), todoCountsOf: () => todos });

  assert.equal(row.state, "running", "the row is still the work in flight: nothing is closed by the cap");
  assert.equal(row.stale, undefined, "a capped row is NOT stale - that word is for a run whose thread died");
  assert.equal(row.staleRepair, undefined, "and it does not offer Requeue, which starts nothing");
  assert.equal(row.capped.word, "CAPPED");
  assert.deepEqual([row.capped.calls, row.capped.cap], [200, 200], "the count spent and the cap it was spent against");
  assert.deepEqual(row.capped.todos, { open: 3, total: 5, doing: 1 }, "the count of unfinished TODOs, from the tree's own list");
  assert.match(row.capped.why, /200 of 200 tool calls/);
  assert.match(row.capped.why, /3 TODO items unfinished/);
  assert.equal(row.capRepair.action, "continue");
  assert.equal(row.capRepair.label, CONTINUE_LABEL);
  assert.match(row.capRepair.route, /"action":"continue"/);
  assert.match(row.capRepair.does, /NEW session in this row's own tree/);
  assert.equal(queueCounts([row]).capped, 1);
  assert.equal(queueCounts([row]).stale, 0, "the two findings are counted apart");
});

test("a run that ended normally mid-task keeps the old STALE shape and offers Requeue", () => {
  let q = addTask([], { title: "ended normally, unfinished", thread: T1, files: ["lib/x.js"], project: "p" }).tasks;
  q = setTaskState(q, 1, "running").tasks;
  q[0].worktree = TREE;
  q[0].runId = "aa11bb22";
  const jobs = [jobOf(T1, "done", { toolCallCount: 190, outcome: { word: "normal", exitCode: 0 } })];
  const [row] = decorateTasks(q, { jobs, isLive: liveIn(jobs), todoCountsOf: () => ({ open: 4, total: 4 }) });
  assert.equal(row.stale, true, "no cap was hit, so the row reads exactly as it did before this existed");
  assert.equal(row.capped, undefined);
  assert.equal(row.staleRepair.action, "requeue");
  assert.equal(queueCounts([row]).capped, 0);
});

// ---- 4. the lane is released at the cap ---------------------------------------------------------------------

test("a capped row does not head its lane, so the dependant row can start", () => {
  let q = addTask([], { title: "capped first", thread: T1, files: ["lib/x.js"], project: "p" }).tasks;
  q = setTaskState(q, 1, "running").tasks;
  q[0].worktree = TREE;
  q = addTask(q, { title: "waits on the same file", files: ["lib/x.js"], project: "p" }, { nextId: 2 }).tasks;
  q = addTask(q, { title: "finished long ago, same file", thread: T2, files: ["lib/x.js"], project: "p" }, { nextId: 3 }).tasks;
  q = setTaskState(q, 3, "running").tasks;
  q[2].worktree = "/worktrees/old-def456";
  const jobs = [cappedJob(), jobOf(T2, "interrupted", { id: "cc33dd44", runId: "run_cc33", cwd: q[2].worktree, toolCallCount: 12, outcome: { word: "interrupted" } })];
  const rows = decorateTasks(q, { jobs, isLive: liveIn(jobs), todoCountsOf: () => ({ open: 0, total: 0 }) });
  const [cappedRow, dependant, staleRow] = rows;
  assert.equal(cappedRow.lane, "lib/x.js");
  assert.equal(dependant.laneHead, true, "the head is the row that can go next, not the dead one with the lower id");
  assert.equal(dependant.waitingOn, undefined, "nothing live holds the file, so the dependant is not waiting on anyone");
  assert.equal(dependant.conflict, undefined, "and it is not SKIPPED by a run that has ended");
  assert.equal(cappedRow.laneHead, false);
  assert.equal(staleRow.laneHead, false, "a stale row is behind a queued one for the same reason");
});

// ---- 5. the brief is facts and no prose ----------------------------------------------------------------------

test("the continue brief carries row, tree, branch, SHA, dirty files, the cap and the leftover TODOs - and nothing else", () => {
  const brief = continueBrief({
    row: { id: 1625 },
    tree: `${TREE}/`,
    branch: "20261230_0443_ASSISTANT-3_cappedRunContinue",
    head: "cacab83be071d1c8f1ec805a9f0e1de15e8bbef6",
    dirty: ["lib/a.js", "lib/b.js"],
    cap: { calls: 200, cap: 200 },
    todos: [
      { id: 1, text: "wire the row", status: "done" },
      { id: 2, text: "prove the lane is released", status: "todo" },
      { id: 3, text: "run the page gate", status: "doing" },
    ],
  });
  const lines = brief.split("\n");
  assert.equal(lines[0], `CONTINUE #1625 in ${TREE}`, "the tree is normalised: one form, no trailing slash");
  assert.deepEqual(
    lines.slice(1, 6),
    [
      "row: 1625",
      `tree: ${TREE}`,
      "branch: 20261230_0443_ASSISTANT-3_cappedRunContinue",
      "head: cacab83be071d1c8f1ec805a9f0e1de15e8bbef6",
      "dirty: lib/a.js, lib/b.js",
    ],
    "one fact per line, in a stable order",
  );
  assert.match(brief, /^capped: 200 of 200 tool calls$/m);
  assert.match(brief, /^todo: 1\/3 done, 2 unfinished$/m);
  assert.match(brief, /^ {2}2\. \[todo\] prove the lane is released$/m);
  assert.match(brief, /^ {2}3\. \[doing\] run the page gate$/m);
  // NO PROSE: every line is `label: value`, the head, or a numbered item. A sentence would be a line with a verb and no
  // label, which is the manager prose this row removes.
  for (const line of lines) {
    assert.ok(/^CONTINUE #?\d* in |^[a-z]+: |^ {2}\d+\. \[/.test(line), `a line that is not a fact or an item: ${JSON.stringify(line)}`);
  }

  const bare = continueBrief({ row: { id: 7 }, tree: TREE, branch: null, head: null, dirty: [], todos: [] });
  assert.match(bare, /^branch: \(detached\)$/m);
  assert.match(bare, /^head: \(no commit\)$/m);
  assert.match(bare, /^dirty: none$/m);
  assert.match(bare, /^todo: \(empty\)$/m);
  assert.doesNotMatch(bare, /^capped:/m, "a brief for a row with no cap record claims no cap");
});

// ---- 6 to 8. the cut, against the real Jobs/Assistant over a stub gateway ------------------------------------

async function stubGateway() {
  const runs = new Map();
  const inputs = new Map();
  let seq = 0;
  const server = createServer((req, res) => {
    const url = String(req.url || "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") : {};
      if (req.method === "GET" && url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ version: "stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } }));
        return;
      }
      if (req.method === "POST" && url === "/v1/runs") {
        const id = `run_${++seq}`;
        const thread = String(body.session_id || "");
        runs.set(id, { thread, input: String(body.input || "") });
        inputs.set(thread || id, String(body.input || ""));
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ run_id: id, session_id: thread }));
        return;
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ status: "completed", output: "" }));
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "no such route" } }));
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    runs,
    inputs,
    close: () =>
      new Promise((done) => {
        try {
          server.closeAllConnections?.();
        } catch {
          /* an older Node still gets the plain close */
        }
        server.close(done);
      }),
  };
}

const scratch = mkdtempSync(path.join(os.tmpdir(), "wtgui-cap-continue-"));
after(() => {
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 60 });
  } catch {
    /* a tree a late write put back is not a failed case */
  }
});

// A real repository, because the brief's branch and SHA are read by git and a fake directory would let a broken read
// pass. Committed, then one file dirty and one untracked: the two shapes a capped run leaves behind.
function makeTree(name) {
  const dir = slash(path.join(scratch, name));
  mkdirSync(dir, { recursive: true });
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "core.excludesFile=" + slash(path.join(scratch, "empty-excludes")), "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  writeFileSync(path.join(scratch, "empty-excludes"), "");
  git("init", "-q", "-b", "20261230_row-1625");
  writeFileSync(path.join(dir, "README.md"), "seed\n");
  git("add", "-A");
  git("commit", "-q", "-m", "seed");
  writeFileSync(path.join(dir, "dirty-one.js"), "// half written\n");
  writeFileSync(path.join(dir, "untracked-two.js"), "// not added yet\n");
  const head = git("rev-parse", "HEAD").trim();
  const branch = git("rev-parse", "--abbrev-ref", "HEAD").trim();
  return { dir, head, branch, git };
}

async function harness() {
  const gw = await stubGateway();
  const dir = path.join(scratch, "panel-" + Math.random().toString(36).slice(2, 8));
  mkdirSync(dir, { recursive: true });
  const config = { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), apiServer: { url: gw.url, key: "stub" }, defaultCwd: dir };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const assistant = new Assistant({ config, jobs, getProjects: () => [], getRows: () => [], getChildren: () => ({}), onEvent: () => {}, onLog: () => {} });
  // THE TWO STORES THE PANEL WIRES AFTER CONSTRUCTION (server.js): the TODO list is one instance, read by the queue's
  // count and by the continue's brief, and `trees`/`jobs` are what let it key a list on a path.
  const todos = new TodoLists({ file: path.join(dir, "todos.json"), log: () => {}, trees: () => [], jobs });
  assistant.todos = todos;
  jobs.todos = todos;
  const rec = assistant.assistantRecord();
  const queueFile = queuePathOf(path.dirname(config.assistantFile), rec.id);
  return { gw, dir, config, jobs, assistant, todos, rec, queueFile };
}

// A capped run, as the settle records one: created through the real `jobs.create` (which posts the run and writes the
// record), then settled AT THE CAP. The stub gateway answers no event stream, so nothing here has to wait for a turn to
// finish: the run stays live until this helper closes it, which is the shape a capped turn leaves - ended, clean.
async function settledCappedJob(h, tree, { calls = 200 } = {}) {
  const job = await h.jobs.create({ prompt: "seed run", existing: true, resumeDir: tree.dir, cwd: tree.dir, model: null });
  const j = h.jobs.jobs.get(job.id);
  for (const key of ["timer", "textTimer", "poller", "statsTimer"]) {
    if (j[key]) clearTimeout(j[key]), clearInterval(j[key]);
    j[key] = null;
  }
  try {
    j.ctrl?.abort?.();
  } catch {
    /* nothing to abort */
  }
  j.status = "done";
  j.toolCallCount = calls;
  j.endedAt = new Date().toISOString();
  h.jobs.finalise(j, { runStatus: "completed", run: { exit_code: 0 } });
  return j;
}

function seedQueue(file, tasks) {
  const out = readQueueFile(file);
  writeQueueFile(file, tasks, out.nextId);
}

test("continue in this tree cuts a NEW session in the SAME tree, links the row, and re-takes the lane", async () => {
  const h = await harness();
  try {
    const tree = makeTree("continue-tree");
    const capped = await settledCappedJob(h, tree);
    assert.equal(capped.outcome?.word, "capped", "the settle recorded the cap, not a normal finish");
    assert.deepEqual(capped.cap, { hit: true, calls: 200, cap: 200 });

    // The tree's own TODO list, seeded through the store the panel serves: two items the run never reached.
    const listKey = h.todos.keyFor({ project: "p", path: tree.dir });
    h.todos.seed({ project: "p", path: tree.dir, texts: ["first item, closed", "second item, not reached", "third item, claimed"], by: "worker", from: "test" });
    h.todos.setStatus({ key: listKey, op: "done", id: 1, by: "worker" });
    h.todos.setStatus({ key: listKey, op: "doing", id: 3, by: "worker" });

    let tasks = addTask([], { title: "capped row", thread: capped.thread, files: ["lib/x.js"], project: "p" }).tasks;
    tasks = setTaskState(tasks, 1, "running").tasks;
    tasks[0].worktree = tree.dir;
    tasks[0].runId = capped.id;
    tasks = addTask(tasks, { title: "wants the same file", files: ["lib/x.js"], project: "p" }, { nextId: 2 }).tasks;
    seedQueue(h.queueFile, tasks);

    // BEFORE the continue: the dependant row is free, because the capped row's run has ended.
    const before = decorateTasks(readQueueFile(h.queueFile).tasks, { jobs: h.jobs.list(), isLive: (t) => false, todoCountsOf: (p) => h.assistant.todoCountsAt(p) });
    assert.equal(before[1].conflict, undefined, "the lane was released at the cap: the dependant is not skipped");

    const out = await h.assistant.continueCappedRow(h.rec.id, 1);
    assert.equal(out.ok, true, out.error);
    assert.equal(out.tree, tree.dir);
    assert.equal(out.branch, tree.branch, "the branch comes from the tree, not from the row's memory");
    assert.equal(out.head, tree.head, "the last commit SHA on it is read now, not remembered");
    assert.deepEqual(out.dirty.sort(), ["dirty-one.js", "untracked-two.js"], "the dirty files, both shapes");
    assert.equal(out.cap.calls, 200);

    // THE BRIEF: the facts, and the panel's own standing blocks are the only thing appended to the RUN's input.
    assert.equal(out.brief.split("\n")[0], `CONTINUE #1 in ${tree.dir}`);
    for (const line of [`row: 1`, `tree: ${tree.dir}`, `branch: ${tree.branch}`, `head: ${tree.head}`, "dirty: dirty-one.js, untracked-two.js", "capped: 200 of 200 tool calls", "todo: 1/3 done, 2 unfinished"]) {
      assert.ok(out.brief.includes(line), `the brief carries ${line}`);
    }
    assert.match(out.brief, /^ {2}2\. \[todo\] second item, not reached$/m);
    assert.match(out.brief, /^ {2}3\. \[doing\] third item, claimed$/m);

    // A NEW SESSION IN THE SAME TREE.
    const next = h.jobs.jobs.get(out.jobId);
    assert.ok(next, "the continue cut a job");
    assert.equal(slash(next.cwd), tree.dir, "in the SAME tree");
    assert.notEqual(next.thread, capped.thread, "a NEW session, not a reply into the one that stopped");
    assert.equal(next.prompt, out.brief, "the run's own brief is the facts, byte for byte - no prose was added");
    // THE RUN'S INPUT carries the brief verbatim. It is not the whole input: the panel appends the standing blocks
    // every tree run gets (the working directory, the TODO protocol, DELIVER, the test line), and none of those is
    // prose written for THIS continuation.
    const posted = [...h.gw.runs.values()].find((r) => String(r.input || "").includes(out.brief));
    assert.ok(posted, "the facts are what the gateway was asked to run");
    assert.doesNotMatch(next.prompt, /\bplease\b|\byou should\b|\bthe previous agent\b/i, "no manager prose");

    // THE ROW, linked in the same act.
    const after = readQueueFile(h.queueFile).tasks;
    const row = after.find((t) => Number(t.id) === 1);
    assert.equal(row.state, "running");
    assert.equal(row.runId, out.jobId, "the row names the run that continues it");
    assert.equal(row.thread, next.thread);
    assert.ok((row.threads || []).includes(next.thread), "the attempt list carries the new session");
    assert.match(row.reason, /continued in its own tree/);
    assert.match(row.reason, /200 calls/);

    // THE LANE IS RE-TAKEN by the continuing session: the queued peer is skipped by it now.
    const decorated = decorateTasks(after, { jobs: h.jobs.list(), isLive: (t) => false, todoCountsOf: (p) => h.assistant.todoCountsAt(p) });
    const peer = decorated.find((t) => Number(t.id) === 2);
    assert.ok(peer.conflict, "the new run holds the file, so the peer waits behind #1 again");
    assert.equal(peer.conflict.with[0].id, 1);
  } finally {
    await h.gw.close();
  }
}, 60_000);

test("a continue refused because the lane was taken meanwhile names the holder and cuts nothing", async () => {
  const h = await harness();
  try {
    const tree = makeTree("refused-tree");
    const peerTree = makeTree("peer-tree");
    const capped = await settledCappedJob(h, tree);
    let tasks = addTask([], { title: "capped row", thread: capped.thread, files: ["lib/x.js"], project: "p" }).tasks;
    tasks = setTaskState(tasks, 1, "running").tasks;
    tasks[0].worktree = tree.dir;
    tasks[0].runId = capped.id;
    // THE LANE TAKEN MEANWHILE: a second row, live in its own tree, claiming the same file.
    tasks = addTask(tasks, { title: "took the lane", thread: T2, files: ["lib/x.js"], project: "p" }, { nextId: 2 }).tasks;
    tasks = setTaskState(tasks, 2, "running").tasks;
    tasks[1].runId = "peer01";
    seedQueue(h.queueFile, tasks);
    h.jobs.jobs.set("peer01", jobOf(T2, "running", { id: "peer01", runId: "run_peer", cwd: peerTree.dir }));

    const before = h.jobs.jobs.size;
    const out = await h.assistant.continueCappedRow(h.rec.id, 1);
    assert.equal(out.ok, false);
    assert.equal(out.code, "lane-taken");
    assert.equal(out.status, 409);
    assert.match(out.error, /#2/, "the refusal names the holder row by id");
    assert.match(out.error, /lib\/x\.js/, "and the file the two collide on");
    assert.match(out.error, /nothing was cut/);
    assert.equal(h.jobs.jobs.size, before, "no job was created");
    assert.equal(readQueueFile(h.queueFile).tasks.find((t) => t.id === 1).state, "running", "and the row was not rewritten");
  } finally {
    await h.gw.close();
  }
}, 60_000);

test("a row that is not capped is refused by name, and the stale repair stays Requeue", async () => {
  const h = await harness();
  try {
    const tree = makeTree("notcapped-tree");
    const job = await h.jobs.create({ prompt: "seed", existing: true, resumeDir: tree.dir, cwd: tree.dir, model: null });
    for (let i = 0; i < 200; i += 1) {
      const j = h.jobs.jobs.get(job.id);
      if (j && j.status !== "starting" && j.status !== "running") break;
      await tick(25);
    }
    const j = h.jobs.jobs.get(job.id);
    j.status = "done";
    j.toolCallCount = 41;
    j.endedAt = new Date().toISOString();
    h.jobs.finalise(j, { runStatus: "completed", run: { exit_code: 0 } });
    assert.equal(j.outcome.word, "normal");

    let tasks = addTask([], { title: "ended normally", thread: j.thread, files: ["lib/x.js"], project: "p" }).tasks;
    tasks = setTaskState(tasks, 1, "running").tasks;
    tasks[0].worktree = tree.dir;
    tasks[0].runId = j.id;
    seedQueue(h.queueFile, tasks);

    const out = await h.assistant.continueCappedRow(h.rec.id, 1);
    assert.equal(out.ok, false);
    assert.equal(out.code, "not-capped");
    assert.match(out.error, /Requeue, not Continue/);
  } finally {
    await h.gw.close();
  }
}, 60_000);

test("the route serves the press: 200 with the brief, and 409 with the refusal's own sentence", async () => {
  const h = await harness();
  try {
    const tree = makeTree("route-tree");
    const capped = await settledCappedJob(h, tree);
    let tasks = addTask([], { title: "capped row", thread: capped.thread, files: ["lib/x.js"], project: "p" }).tasks;
    tasks = setTaskState(tasks, 1, "running").tasks;
    tasks[0].worktree = tree.dir;
    tasks[0].runId = capped.id;
    seedQueue(h.queueFile, tasks);

    const routes = createQueueRoutes({
      assistant: h.assistant,
      config: { token: null },
      sendJson: (res, code, body) => {
        res.code = code;
        res.body = body;
      },
      readBody: async () => ({ action: "continue", id: 1, assistantId: h.rec.id }),
      authorised: () => true,
    });
    const url = new URL(`http://127.0.0.1/api/assistant/queue?assistantId=${encodeURIComponent(h.rec.id)}`);
    const res = { code: 0, body: null };
    await routes({ method: "POST" }, res, "/api/assistant/queue", url);
    assert.equal(res.code, 200, JSON.stringify(res.body));
    assert.equal(res.body.ok, true);
    assert.equal(res.body.action, "continue");
    assert.match(res.body.brief, /^CONTINUE #1 in /);
    assert.ok(res.body.queue?.tasks?.some((t) => Number(t.id) === 1 && t.state === "running"));

    // THE SAME PRESS A SECOND TIME: the row is running again on a live run now, so it is not a capped row to continue.
    const again = { code: 0, body: null };
    await routes({ method: "POST" }, again, "/api/assistant/queue", url);
    assert.equal(again.code, 409, JSON.stringify(again.body));
    assert.equal(again.body.ok, false);
    assert.equal(again.body.action, "continue");
    assert.match(again.body.error, /still running|not a running row|did not stop at its tool-call cap/);
  } finally {
    await h.gw.close();
  }
}, 60_000);
