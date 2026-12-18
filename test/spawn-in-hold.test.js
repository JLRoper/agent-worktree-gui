// A SPAWN IN MAY BE RE-ISSUED INTO ITS SAME TREE (queue row 1203).
//
// The conflict this file pins: `lib/spawn-in-hold.js` used to answer a tree whose last run had ENDED with "this line is
// refused rather than counted as carried out", while the panel's own re-issue rule says a DEAD run may be started
// again in its SAME tree, and `lib/jobs.js` already does exactly that (lib/reuse-policy.js `reissueRefusal` refuses
// only a run the runs API still calls live). Six re-issues after a gateway restart read the refusal sentence and cut
// fresh trees over work the next run was meant to continue.
//
// The reader's decision (the row's first option): a tree whose last run ended is ACCEPTED, and only a LIVE run is
// refused, because two runs editing one tree is the real hazard. This file pins that decision in four places:
//
//   1. the pure sentence: a live run is `refused`, a tree whose last run ended is a note that says the tree is not
//      closed and names the remedy that works (write the SPAWN IN again);
//   2. the command audit: a dead tree is MISSING (the store holds no run for the line), never `refused`, and its
//      `showed` sentence carries the re-issue; a live tree is still refused by name;
//   3. the cut itself: a run the gateway calls killed (`interrupted`) is DEAD, so the SPAWN IN starts a new run in the
//      same tree, cuts no second tree, and hands the new agent the read-before-overwrite brief;
//   4. the row that pointed at the tree keeps pointing at it: one tree, now carrying the new run, and nothing is
//      marked superseded because nothing was closed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { parseActions, spawnSpecFromAction } from "../lib/assistant/actions.js";
import { reconcileEntry } from "../lib/assistant/command-audit.js";
import { createSpawn } from "../lib/features/spawn.js";
import { addTask, readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { spawnInHold } from "../lib/spawn-in-hold.js";

const slash = (p) => String(p).replace(/\\/g, "/");

const TREE = "demo/.worktrees/killed-tree";
const THREAD = "wtgui-killed-run-thread";
const KILLED = {
  id: "d0d0d0d0",
  thread: THREAD,
  runId: "run_killed",
  status: "interrupted",
  cwd: TREE,
  startedAt: "2026-12-17T20:00:00.000Z",
  endedAt: "2026-12-17T20:40:00.000Z",
  origin: { kind: "assistant-spawn", turnId: "turn-before" },
};

const entryFor = (over = {}) => ({
  assistantId: "assistant-3",
  thread: "panel-assistant-3",
  turn: "turn-after",
  verb: "spawnIn",
  raw: `SPAWN IN ${TREE} | Read the work already in this tree.`,
  parsed: { target: TREE, existing: true, from: null, phrase: null, kind: null, taskId: null, rowId: null, prompt: "Read the work", promptChars: 14 },
  at: "2026-12-17T21:00:00.000Z",
  lineIndex: 0,
  occurrence: 0,
  baseline: {},
  state: "pending",
  ...over,
});

// ---- 1. the pure sentence ---------------------------------------------------------------------------------------
test("a LIVE run is the refusal, and its remedy names the run ending as the way back in", () => {
  const live = { ...KILLED, id: "aa11bb22", status: "running", endedAt: undefined };
  const hold = spawnInHold(TREE, [live], {});
  assert.equal(hold.refused, true, "a live run is the one hazard a SPAWN IN still refuses");
  assert.equal(hold.live, true);
  assert.match(hold.sentence, /held by run aa11bb22/, "the sentence names the run");
  assert.match(hold.sentence, /steer that run, or wait for it to end/, "and the two things that work now");
  assert.match(hold.sentence, /a tree whose last run ended takes a new run/, "and says the tree opens once it ends");
  assert.doesNotMatch(hold.sentence, /refused rather than counted/, "the old dead-tree sentence is gone");
});

test("a tree whose last run ENDED is not a refusal: it names the run and says to write the line again", () => {
  const hold = spawnInHold(TREE, [KILLED], {});
  assert.equal(hold.refused, false, "an interrupted run holds nothing: the tree takes a re-issue");
  assert.equal(hold.live, false);
  assert.equal(hold.job, "d0d0d0d0");
  assert.match(hold.sentence, new RegExp(THREAD), "the sentence names the thread");
  assert.match(hold.sentence, /ended interrupted/, "and what the run ended as");
  assert.match(hold.sentence, /nothing is live on it/, "and that nothing holds the tree");
  assert.match(hold.sentence, /the tree is not closed/, "the tree is not described as refused");
  assert.match(hold.sentence, /write the SPAWN IN again/, "the sentence names the remedy that actually works");
  assert.doesNotMatch(hold.sentence, /is refused/, "a dead tree is not the obstacle");
});

test("the line's own turn is not evidence, and a run in another tree is not this tree's thread", () => {
  assert.equal(spawnInHold(TREE, [], {}), null, "no run in the store is the caller's own MISSING sentence");
  assert.equal(spawnInHold(TREE, [{ ...KILLED, cwd: "demo/.worktrees/other" }], {}), null);
  assert.equal(spawnInHold(TREE, [{ ...KILLED, origin: { turnId: "turn-this-line" } }], { exceptTurn: "turn-this-line" }), null, "the line's own job is not a holder");
});

// ---- 2. the command audit's classification ----------------------------------------------------------------------
test("the audit answers MISSING for a dead tree, with the re-issue as its sentence", () => {
  const out = reconcileEntry(entryFor(), { jobs: () => [KILLED], alerts: () => [], journal: () => [] });
  assert.notEqual(out.state, "applied", "a run that predates the line is not proof the line ran");
  assert.notEqual(out.state, "refused", "the tree did not refuse the line");
  assert.equal(out.state, "MISSING", "the store holds no run for the line");
  assert.equal(out.jobId || null, null);
  assert.match(out.showed, new RegExp(THREAD));
  assert.match(out.showed, /write the SPAWN IN again/);
});

test("the audit still refuses a tree a LIVE run holds, by the run's name", () => {
  const live = { ...KILLED, id: "cc33dd44", thread: "wtgui-busy", status: "running", endedAt: null };
  const out = reconcileEntry(entryFor(), { jobs: () => [live], alerts: () => [], journal: () => [] });
  assert.equal(out.state, "refused");
  assert.match(out.reason, /wtgui-busy/);
  assert.match(out.reason, /cc33dd44/);
});

// ---- 3 and 4: the cut and the row, against a real job store and a stub gateway ----------------------------------
// A stub gateway: it records every run it is asked to start, and answers every run's status with ONE word the test
// can change. That word is the runs API's verdict, which is the only thing that makes an old run DEAD.
async function stubGateway() {
  const posts = [];
  const state = { runStatus: "running" };
  const server = createServer((req, res) => {
    const url = String(req.url || "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") : {};
      const json = (code, out) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(out));
      if (req.method === "GET" && url === "/v1/capabilities") {
        return json(200, { version: "stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true } });
      }
      if (req.method === "POST" && url === "/v1/runs") {
        posts.push(body);
        return json(200, { run_id: `run_${posts.length}`, session_id: String(body.session_id || "") });
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+\/events$/.test(url)) {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": open\n\n");
        req.on("close", () => res.end());
        return;
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) return json(200, { status: state.runStatus, output: "" });
      if (req.method === "POST") return json(200, {});
      json(404, { error: { message: "no such route" } });
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  server.keepAliveTimeout = 0;
  server.headersTimeout = 0;
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    posts,
    setRunStatus: (value) => (state.runStatus = value),
    close: () => new Promise((done) => {
      server.closeAllConnections?.();
      server.close(done);
    }),
  };
}

// A real repository on main, with the .worktrees directory a cut writes into.
function repo(dir) {
  const tree = slash(path.join(dir, "demo"));
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  mkdirSync(tree, { recursive: true });
  const run = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  run(tree, "init", "-q", "-b", "main");
  writeFileSync(path.join(tree, "README.md"), "seed\n");
  run(tree, "add", "-A");
  run(tree, "commit", "-q", "-m", "seed");
  mkdirSync(path.join(tree, ".worktrees"), { recursive: true });
  return { tree, inDir: (cwd, ...args) => run(cwd, ...args) };
}

function clearTimers(job) {
  for (const timer of [job?.timer, job?.poller, job?.textTimer, job?.statsTimer]) {
    clearTimeout(timer);
    clearInterval(timer);
  }
  if (job) job.poller = null;
}

async function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-in-hold-"));
  const gw = await stubGateway();
  const r = repo(dir);
  const project = { name: "demo", path: r.tree, mainBranch: "main", remote: null, turnoverBranches: [], turnoverPolicy: "free" };
  const rows = [];
  const config = { jobsFile: path.join(dir, "logs", "jobs.json"), apiServer: { url: gw.url, key: "stub" }, defaultCwd: dir };
  const getProjects = () => [project];
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  jobs.probe = async () => ({ reachable: true, capabilities: { runs: true } });
  const spawn = createSpawn({ getConfig: () => config, getProjects, jobs, getRows: () => rows });
  const assistant = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "logs", "assistant.json") },
    jobs,
    getProjects,
    getRows: () => rows,
    getChildren: () => ({}),
    spawner: spawn.assistantSpawnRun,
    onEvent: () => {},
    onLog: () => {},
  });
  assistant.settings.spawn = "auto";
  assistant.settings.autonomy = "auto";
  assistant.createAssistant({ name: "Two" });
  assistant.createAssistant({ name: "Three" });
  t.after(async () => {
    for (const j of jobs.jobs.values()) {
      j.ctrl?.abort();
      clearTimers(j);
    }
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    await gw.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const fileRow = (id, taskId, fields = {}) => {
    const file = assistant.queuePathOf(assistant.assistantRecord(id));
    const out = readQueueFile(file);
    const added = addTask(out.tasks, { state: "queued", files: [], ...fields }, { nextId: Number(taskId) });
    writeQueueFile(file, added.tasks, added.nextId);
    return added.tasks.find((x) => Number(x.id) === Number(taskId));
  };
  const rowOf = (id, taskId) => (readQueueFile(assistant.queuePathOf(assistant.assistantRecord(id))).tasks || []).find((x) => Number(x.id) === Number(taskId)) || null;
  const trees = () => (readdirSync(path.join(r.tree, ".worktrees")) || []).filter(Boolean);
  const worktree = (name, branch) => {
    const at = slash(path.join(r.tree, ".worktrees", name));
    r.inDir(r.tree, "worktree", "add", "-q", "-b", branch, at);
    return at;
  };
  return { dir, gw, repo: r, project, rows, jobs, assistant, fileRow, rowOf, trees, worktree };
}

// The cut for one parsed line, thrown by the REAL `startSpawn`, with what it left on disk and in the store.
async function cut(p, line, assistantId = "assistant-1") {
  const action = parseActions(line).spawn[0];
  assert.ok(action, `the line parses as a SPAWN: ${line}`);
  const treesBefore = p.trees().length;
  const jobsBefore = p.jobs.jobs.size;
  try {
    const res = await p.assistant.startSpawn(spawnSpecFromAction(action), { source: "test", assistantId });
    return { ok: true, job: res, treesAdded: p.trees().length - treesBefore, jobsAdded: p.jobs.jobs.size - jobsBefore };
  } catch (e) {
    return { ok: false, message: String(e?.message || e), treesAdded: p.trees().length - treesBefore, jobsAdded: p.jobs.jobs.size - jobsBefore };
  }
}

test("a re-issue after a KILLED run puts a new run in the SAME tree, and the row keeps that tree", async (t) => {
  const p = await panel(t);
  const tree = p.worktree("killed-tree", "wtgui/killed-tree");
  p.fileRow("assistant-1", 77, { title: "the row whose run was killed", worktree: tree });
  p.jobs.follow = async () => {};
  const died = await p.jobs.create({ prompt: "prior work", cwd: tree, existing: true, ownerPath: tree, thread: "thr-row-77", assistantId: "assistant-1", queueRow: 77 });
  // The shape a gateway restart leaves: the store's card still reads running, and the runs API is the only proof the
  // run was killed. `interrupted` is a DEAD verdict (lib/reuse-policy.js `runVerdict`), and it is the case this row
  // measured six times.
  clearTimers(p.jobs.jobs.get(died.id));
  p.gw.setRunStatus("interrupted");
  const verdict = await p.jobs.runStateOf(died.runId);
  assert.equal(verdict.status, "interrupted", "the stub answers the killed status the re-issue rule reads");

  const line = `SPAWN IN ${tree} ROW 77 KIND turnover | continue the work where it stopped`;
  const dry = await p.assistant.spawnLineCheck({ line, assistantId: "assistant-1" });
  assert.equal(dry.ok, true, `the dry run accepts a killed run's tree: ${dry.reason || ""}`);

  const out = await cut(p, line, "assistant-1");
  assert.equal(out.ok, true, `the cut starts the new worker in the same tree: ${out.message || ""}`);
  assert.equal(out.treesAdded, 0, "a SPAWN IN cuts no tree");
  assert.equal(out.jobsAdded, 1, "one new run");
  assert.equal(p.trees().length, 1, "ONE tree, with a new run in it - not a second tree, and nothing superseded");

  const started = p.jobs.jobs.get(out.job.id);
  assert.ok(started, "the new run is in the store");
  assert.equal(slash(started.worktreePath || started.cwd), tree, "and it is in the SAME tree");

  // THE READ-BEFORE-OVERWRITE BRIEF: the re-issue rule's second condition, read in the run's own input.
  const sent = JSON.stringify(p.gw.posts.at(-1) || {});
  assert.match(sent, /REUSE ON A DISRUPTION/, "the new agent is told work already exists in that tree");
  assert.match(sent, /Read it before you overwrite anything/, "and to read it first");

  // THE ROW KEEPS ITS TREE: one tree, now enterable, so there is nothing to mark superseded.
  const row = p.rowOf("assistant-1", 77);
  assert.equal(slash(row.worktree), tree, "the row still names the tree that now carries the new run");
  assert.equal(row.superseded, undefined, "nothing is superseded: the tree could be entered");

  // AND THE NEW LIVE RUN IS THE HAZARD THE NEXT SPAWN IN REFUSES, by the new run's id.
  const hold = spawnInHold(tree, p.jobs.list(), {});
  assert.equal(hold.refused, true, "the tree now holds a live run");
  assert.equal(hold.job, String(out.job.id), "and the sentence names the run that is there now");
});
