// THE LEGAL FORMS SUCCEED FIRST TRY (queue row 1052) - and a refused line leaves no tree behind.
//
// The three fixes this file pins, each against the real classes rather than a paraphrase of them:
//
//   1. ROW IDS, QUALIFIED. The panel writes a row id as `task <assistant>#<id>` in its own notes and refusals, and
//      the SPAWN grammar did not read that spelling back: `ROW assistant-3#12 demo` parsed to a project named
//      `ROW assistant-3#12 demo` and was refused `unknown project`. Two queues that number independently could
//      therefore refuse a line that is legal - the id IS a number in one assistant's queue, and the qualified
//      spelling is how a line says which one. `lib/assistant/actions.js` reads it now (`rowAssistant`/`taskAssistant`),
//      and `lib/assistant.js` `taskRowCheck` answers it: the authoring assistant's queue is the row, another
//      assistant's queue is refused BY NAME - the reader's rule that an id names a row in the queue of the assistant
//      carrying the line out is kept, not loosened.
//
//   2. A DEAD RUN HOLDS NOTHING. A tree whose only run the runs API calls DEAD was refused `task-live` on every form
//      (`lib/assistant.js` `deadRunIdsFor` read only the row's current thread's job, and `cutForRow` asked it only
//      for a SPAWN IN, while the row check reads four places: the row's run, the cut's `queueRow` stamp, a thread the
//      row has carried and a SPAWN line in a prompt). The verdict is per RUN and covers all four now, so a row whose
//      only run has ended can be started again - and the new agent's brief carries the read-before-overwrite
//      paragraph (`lib/reuse-policy.js` `priorWorkBrief`) when it goes back into the same tree. A run the API calls
//      live refuses exactly as it did.
//
//   3. A REFUSAL THAT NEEDS NO CUT IS ANSWERED BEFORE ONE. The campaign rule (`lib/project-turnover.js`
//      `campaignOwnerRefusal`, the registry-wide lookup `lib/jobs.js` `makeWorktree` refuses with) was asked only
//      inside the spawner, so the dry run answered ok and the author was told the obstacle a beat later. It is asked
//      in the pre-cut check now, with the same sentence, and the `SPAWN IN <tree> FROM <ref>` contradiction is
//      answered by the dry run before the tree is resolved - the cut's own order. The IN path itself reads the tree
//      and the markers that follow it (the swallowing measured 11 times on 2.17.2 at row 1051) and is pinned here so
//      it cannot come back.
//
// Every refusal is measured with the disk and the job store: `trees()` and `jobs.jobs.size` are read before and
// after, so "nothing was cut" is a fact about what exists, not about what was thrown.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant, ASSISTANT_THREAD } from "../lib/assistant.js";
import { parseActions, spawnSpecFromAction } from "../lib/assistant/actions.js";
import { createSpawn } from "../lib/features/spawn.js";
import { addTask, readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { turnoverBranchForKey } from "../lib/project-turnover.js";

const slash = (p) => String(p).replace(/\\/g, "/");

// A stub gateway: it records every run it is asked to start (so the brief can be read back) and answers the status
// of every run with ONE word the test can change - that word is the runs API's verdict, which is the only thing that
// makes an old run DEAD (lib/reuse-policy.js `runVerdict`).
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
    close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }),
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

async function panel(t, { turnoverBranches = [], otherProjects = [], campaignOwner = null } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-legal-forms-"));
  const gw = await stubGateway();
  const r = repo(dir);
  const project = { name: "demo", path: r.tree, mainBranch: "main", remote: null, turnoverBranches, turnoverPolicy: "free" };
  const rows = [];
  const config = { jobsFile: path.join(dir, "logs", "jobs.json"), apiServer: { url: gw.url, key: "stub" }, defaultCwd: dir };
  const allProjects = [project, ...otherProjects];
  const getProjects = () => allProjects;
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  jobs.turnoverBranchFor = (name, key) => turnoverBranchForKey(getProjects().find((p) => p.name === name) || null, key);
  if (campaignOwner) jobs.campaignOwnerFor = campaignOwner;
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
      for (const timer of [j.timer, j.poller, j.textTimer, j.statsTimer]) {
        clearTimeout(timer);
        clearInterval(timer);
      }
    }
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    await gw.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const queueOf = (id) => readQueueFile(assistant.queuePathOf(assistant.assistantRecord(id))).tasks || [];
  const rowOf = (id, taskId) => queueOf(id).find((x) => Number(x.id) === Number(taskId)) || null;
  const fileRow = (id, taskId, fields = {}) => {
    const file = assistant.queuePathOf(assistant.assistantRecord(id));
    const out = readQueueFile(file);
    const added = addTask(out.tasks, { state: "queued", files: [], ...fields }, { nextId: Number(taskId) });
    writeQueueFile(file, added.tasks, added.nextId);
    return added.tasks.find((x) => Number(x.id) === Number(taskId));
  };
  const trees = () => (readdirSync(path.join(r.tree, ".worktrees")) || []).filter(Boolean);
  const worktree = (name, branch) => {
    const at = slash(path.join(r.tree, ".worktrees", name));
    r.inDir(r.tree, "worktree", "add", "-q", "-b", branch, at);
    return at;
  };
  return { dir, gw, repo: r, project, rows, jobs, assistant, queueOf, rowOf, fileRow, trees, worktree };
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

// ---------------------------------------------------------------------------------------------
// 1. A ROW ID WRITTEN IN THE PANEL'S QUALIFIED SPELLING IS READ, AND ITS OWN QUEUE ANSWERS IT
// ---------------------------------------------------------------------------------------------
test("a qualified row id parses, and the assistant it names is the queue that answers it", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-3", 12, { title: "three's twelve" });
  const line = "SPAWN KIND research ROW task assistant-3#12 demo | read the seam";
  const parsed = parseActions(line).spawn[0];
  assert.ok(parsed, "the qualified spelling parses as a SPAWN rather than a project name");
  assert.equal(parsed.target, "demo", "the project is the target, not `ROW assistant-3#12 demo`");
  assert.equal(parsed.rowId, 12, "the number is the row");
  assert.equal(parsed.rowAssistant, "assistant-3", "and the assistant it names travels with it");
  const dry = await p.assistant.spawnLineCheck({ line, assistantId: "assistant-3" });
  assert.equal(dry.ok, true, `the dry run accepts the line: ${dry.reason}`);
  const out = await cut(p, line, "assistant-3");
  assert.equal(out.ok, true, `the cut accepts the line: ${out.message || ""}`);
  assert.equal(out.jobsAdded, 1, "the worker was started");
  assert.equal(out.treesAdded, 1, "a fresh cut makes one tree");
  const row = p.rowOf("assistant-3", 12);
  assert.equal(row.state, "running", "the qualified id linked THAT queue's row");
});

test("the leading id form reads the qualified spelling too, and a bare id still resolves", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-3", 13, { title: "three's thirteen" });
  const parsed = parseActions("SPAWN KIND research task assistant-3#13 demo | read the other seam").spawn[0];
  assert.equal(parsed.taskId, 13);
  assert.equal(parsed.taskAssistant, "assistant-3");
  assert.equal(parsed.target, "demo");
  // A bare id is unchanged: the authoring assistant's queue, by the id alone.
  const bare = parseActions("SPAWN KIND research #13 demo | read it plain").spawn[0];
  assert.equal(bare.taskId, 13);
  assert.equal(bare.taskAssistant, null, "a bare id names no assistant, and is resolved against the author's");
});

test("a qualified id naming ANOTHER assistant is refused by name, and nothing is cut", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-1", 21, { title: "one's twenty-one" });
  p.fileRow("assistant-3", 21, { title: "three's twenty-one" });
  const line = "SPAWN KIND research ROW assistant-3#21 demo | work three's row from here";
  const dry = await p.assistant.spawnLineCheck({ line, assistantId: "assistant-1" });
  assert.equal(dry.ok, false, "the dry run refuses a row this line does not carry out");
  assert.equal(dry.code, "task-foreign");
  assert.match(dry.reason, /Three|assistant-3/i, "the sentence names the queue the id belongs to");
  assert.match(dry.reason, /Assistant #1|Assistant 1|assistant-1/i, "and the assistant the line runs on");
  const out = await cut(p, line, "assistant-1");
  assert.equal(out.ok, false, "the cut refuses it");
  assert.equal(out.treesAdded, 0, "no tree was cut");
  assert.equal(out.jobsAdded, 0, "no job was made");
  assert.equal(p.rowOf("assistant-3", 21).state, "queued", "the other queue's row was not touched");
  assert.equal(p.rowOf("assistant-1", 21).state, "queued", "and neither was this one's");
});

test("the same number in two queues resolves to the AUTHORING assistant's row, not the other one", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-1", 31, { title: "one's thirty-one" });
  p.fileRow("assistant-3", 31, { title: "three's thirty-one" });
  const line = "SPAWN KIND research ROW 31 demo | work my row";
  const dry = await p.assistant.spawnLineCheck({ line, assistantId: "assistant-3" });
  assert.equal(dry.ok, true, `a legal line is not refused by the other queue's number: ${dry.reason}`);
  const out = await cut(p, line, "assistant-3");
  assert.equal(out.ok, true, out.message || "");
  assert.equal(p.rowOf("assistant-3", 31).state, "running", "assistant-3's row is the one linked");
  assert.equal(p.rowOf("assistant-1", 31).state, "queued", "assistant-1's row of the same number is untouched");
});

// ---------------------------------------------------------------------------------------------
// 2. A DEAD RUN HOLDS NEITHER THE ROW NOR THE TREE
// ---------------------------------------------------------------------------------------------
test("a row whose only run the runs API calls DEAD is startable again, and its tree takes the worker", async (t) => {
  const p = await panel(t);
  const tree = p.worktree("deadRunTree-aaaa11", "wtgui/deadRunTree-aaaa11");
  p.fileRow("assistant-1", 41, { title: "the row that died", worktree: tree });
  // The run the panel cut for this row, stamped with `queueRow` - the second place the row check reads.
  // NOT FOLLOWED: `follow` is the stream loop, and a panel that restarted (or lost the stream) has none. With it
  // stubbed the store keeps the card's own word - `running` - which is the stale state the runs API then overrules.
  p.jobs.follow = async () => {};
  const died = await p.jobs.create({ prompt: "prior work", cwd: tree, existing: true, ownerPath: tree, thread: "thr-row-41", assistantId: "assistant-1", queueRow: 41 });
  // THE STALE CARD THE ROW IS ABOUT: the STORE's own record is stopped and keeps saying `running` while the runs API
  // answers the terminal status below. That is the state a panel restart or a dropped stream leaves behind, and it is
  // the only state in which the disruption paragraph is owed.
  const held = p.jobs.jobs.get(died.id);
  assert.ok(held, "the job store holds the card");
  for (const timer of [held.timer, held.poller, held.textTimer, held.statsTimer]) {
    clearTimeout(timer);
    clearInterval(timer);
  }
  held.poller = null;
  // The runs API is the only thing that can prove it dead.
  p.gw.setRunStatus("failed");
  assert.equal(held.status, "running", "the card still reads running, which is exactly the stale word the rule is about");
  const verdict = await p.jobs.runStateOf(died.runId);
  assert.equal(verdict.status, "failed", "the stub is answering the terminal status this case needs");
  const dead = await p.assistant.deadRunIdsFor(p.assistant.assistantRecord("assistant-1"), 41);
  assert.ok(dead.has(died.runId), "the cut reads the dead verdict from the run the CUT stamp names, not only the thread");

  const line = `SPAWN IN ${tree} ROW 41 KIND turnover | continue the work`;
  const dry = await p.assistant.spawnLineCheck({ line, assistantId: "assistant-1" });
  assert.equal(dry.ok, true, `the dry run accepts a dead run's row and tree: ${dry.reason}`);
  const out = await cut(p, line, "assistant-1");
  assert.equal(out.ok, true, `the cut starts the new worker in the same tree: ${out.message || ""}`);
  assert.equal(out.treesAdded, 0, "a SPAWN IN cuts no tree");
  assert.equal(out.jobsAdded, 1, "one new worker");
  // THE READ-BEFORE-OVERWRITE BRIEF: the paragraph the reader's reuse rule requires rides in the run's own input.
  const sent = JSON.stringify(p.gw.posts.at(-1) || {});
  assert.equal(p.gw.posts.length, 2, `one run for the dead card, one for the new worker: ${p.gw.posts.length}`);
  assert.match(sent, /REUSE ON A DISRUPTION/, `the new agent is briefed that work already exists in the tree (${p.gw.posts.map((b) => JSON.stringify(b).includes("REUSE ON A DISRUPTION")).join(",")}; old status ${died.status})`);
  assert.match(sent, /Read it before you overwrite anything/, "and told to read it first");
});

test("the harvest accepts that same line, so the refusals card is not raised for a dead run", async (t) => {
  const p = await panel(t);
  const tree = p.worktree("deadRunHarvest-bbbb22", "wtgui/deadRunHarvest-bbbb22");
  p.fileRow("assistant-1", 42, { title: "the row that died in harvest", worktree: tree });
  p.jobs.follow = async () => {};
  const died = await p.jobs.create({ prompt: "prior work", cwd: tree, existing: true, ownerPath: tree, thread: "thr-row-42", assistantId: "assistant-1", queueRow: 42 });
  const held = p.jobs.jobs.get(died.id);
  for (const timer of [held?.timer, held?.poller, held?.textTimer, held?.statsTimer]) {
    clearTimeout(timer);
    clearInterval(timer);
  }
  if (held) held.poller = null;
  p.gw.setRunStatus("failed");
  await p.assistant.harvest({
    id: "turn-dead-run",
    thread: ASSISTANT_THREAD,
    lines: [{ kind: "text", text: `SPAWN IN ${tree} ROW 42 KIND turnover | carry on where it stopped`, at: Date.now(), lid: 1 }],
  });
  const refused = (p.assistant.journal || []).filter((e) => e.kind === "spawn-refused");
  assert.equal(refused.length, 0, `no refusal card for a run the API called dead: ${JSON.stringify(refused.map((e) => e.text))}`);
  const started = [...p.jobs.jobs.values()].filter((j) => j.id !== died.id && j.origin?.kind === "assistant-spawn");
  assert.equal(started.length, 1, "the harvest started exactly one worker");
  assert.equal(String(started[0].worktreePath || started[0].cwd || ""), tree, "in the same tree");
});

test("a run the API still calls live refuses the same line, with one sentence from the dry run and the cut", async (t) => {
  const p = await panel(t);
  const tree = p.worktree("liveRunTree-cccc33", "wtgui/liveRunTree-cccc33");
  p.fileRow("assistant-1", 43, { title: "the row still working", worktree: tree });
  await p.jobs.create({ prompt: "work in flight", cwd: tree, existing: true, ownerPath: tree, thread: "thr-row-43", assistantId: "assistant-1", queueRow: 43 });
  const line = `SPAWN IN ${tree} ROW 43 KIND turnover | start a second worker here`;
  const dry = await p.assistant.spawnLineCheck({ line, assistantId: "assistant-1" });
  assert.equal(dry.ok, false, "a live run is still a refusal");
  const out = await cut(p, line, "assistant-1");
  assert.equal(out.ok, false, "and the cut refuses it");
  assert.equal(out.message, dry.reason, "the dry run and the cut answer the same sentence");
  assert.match(dry.reason, /already has a live run/, "naming the obstacle");
  assert.equal(out.treesAdded, 0, "no tree");
});

// ---------------------------------------------------------------------------------------------
// 3. REFUSALS THAT NEED NO CUT ARE ANSWERED BEFORE ONE, IN THE CUT'S OWN WORDS
// ---------------------------------------------------------------------------------------------
test("another project's campaign key is refused by the dry run with the cut's own sentence, and nothing is cut", async (t) => {
  const filed = "20261201_0000_ASSISTANT-1_filed";
  const other = { name: "elsewhere", path: slash(path.join(os.tmpdir(), "wtgui-elsewhere")), turnoverBranches: [{ branch: filed, key: "task assistant-1#51" }] };
  const p = await panel(t, {
    otherProjects: [other],
    campaignOwner: (name, key) => (String(key).includes("#51") ? { project: "elsewhere", branch: filed } : null),
  });
  p.fileRow("assistant-1", 51, { title: "a campaign another project files" });
  const line = "SPAWN KIND turnover #51 demo | do the work here too";
  const dry = await p.assistant.spawnLineCheck({ line, assistantId: "assistant-1" });
  assert.equal(dry.ok, false, "the dry run refuses the line the cut refuses");
  assert.equal(dry.code, "campaign-owned");
  assert.match(dry.reason, /already filed on project elsewhere/, "naming the project that owns the key");
  const out = await cut(p, line, "assistant-1");
  assert.equal(out.ok, false, "and the cut refuses it");
  assert.match(out.message, /already filed on project elsewhere/, "with the same obstacle");
  assert.equal(out.treesAdded, 0, "no tree was cut");
  assert.equal(out.jobsAdded, 0, "no job was made");
});

test("a SPAWN IN that also names FROM is refused by the dry run in the cut's own order and words", async (t) => {
  const p = await panel(t);
  const tree = p.worktree("fromIn-cccc44", "wtgui/fromIn-cccc44");
  const line = `SPAWN IN ${tree} FROM origin/main KIND turnover | carry on`;
  const dry = await p.assistant.spawnLineCheck({ line, assistantId: "assistant-1" });
  assert.equal(dry.ok, false);
  assert.equal(dry.code, "from-in");
  const out = await cut(p, line, "assistant-1");
  assert.equal(out.ok, false);
  assert.match(out.message, /cannot be cut from origin\/main/, "the cut's sentence");
  assert.match(dry.reason, /cannot be cut from origin\/main/, "and the dry run's, word for word");
  assert.equal(out.treesAdded, 0, "nothing was cut");
});

test("SPAWN IN reads the tree path and the markers after it, on a path that stands", async (t) => {
  const p = await panel(t);
  const tree = p.worktree("markersAfter-dddd55", "wtgui/markersAfter-dddd55");
  const line = `SPAWN IN ${tree} KIND turnover BUDGET 5400 demo | continue the work`;
  const parsed = parseActions(line).spawn[0];
  assert.equal(parsed.target, tree, "the path is the target");
  assert.equal(parsed.kind, "turnover", "KIND after the path is the line's");
  assert.equal(parsed.budget, 5400, "and BUDGET after it is read, not swallowed into the directory");
  const dry = await p.assistant.spawnLineCheck({ line, assistantId: "assistant-1" });
  assert.equal(dry.ok, true, `the dry run accepts it: ${dry.reason}`);
  const out = await cut(p, line, "assistant-1");
  assert.equal(out.ok, true, out.message || "");
  assert.equal(out.treesAdded, 0, "a SPAWN IN cuts no tree");
});

test("a relative SPAWN IN path resolves against the project's own worktrees", async (t) => {
  const p = await panel(t);
  p.worktree("relativePath-eeee66", "wtgui/relativePath-eeee66");
  const line = "SPAWN IN .worktrees/relativePath-eeee66 AS relativePath BUDGET 3600 demo | continue the work";
  const dry = await p.assistant.spawnLineCheck({ line, assistantId: "assistant-1" });
  assert.equal(dry.ok, true, `the dry run resolves a relative worktree path: ${dry.reason}`);
  const out = await cut(p, line, "assistant-1");
  assert.equal(out.ok, true, out.message || "");
});
