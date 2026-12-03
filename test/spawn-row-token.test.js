// `ROW <id>` links the queue row a SPAWN answers, without making the id the campaign key (queue row 891).
//
// Measured 2026-12-03: row 887 answered a live run for 21 minutes while its queue row still read queued, no thread,
// no tree. The link is written at the cut - but the line had been cut KEYLESS because `task 887` is already a
// campaign another project files (agent-worktree-gui landPr1053), and a line with no id has no row to link. Rows 880
// and 886 were the same, each linked by hand afterwards.
//
// The token is the fix, and this file proves the five answers it owes:
//
//   1. a keyless cut carrying ROW links the row (thread, runId, tree, running, receipt) and leaves the campaign key
//      alone - the cut does not join `task <id>`'s container and does not file under it;
//   2. a row already carried by a live run refuses by name, in ROW's own words, with the fix;
//   3. another assistant's row refuses by name, naming that queue's tree;
//   4. a closed (done) row refuses by name;
//   5. a line with no ROW token behaves exactly as today - keyless cuts link nothing, and an id line still links its
//      row and still files under `task <id>`.
//
// Plus the parser, which must read the token wherever the grammar allows a marker, and refuse a line that names two
// different rows rather than choosing one.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant, parseActions } from "../lib/assistant.js";
import { createSpawn } from "../lib/features/spawn.js";
import { ParentBook } from "../lib/parents.js";
import { turnoverBranchForKey } from "../lib/project-turnover.js";
import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { resumeRowAfterAsk } from "../lib/turnover-ask.js";

const slash = (p) => String(p).replace(/\\/g, "/");

async function stubGateway() {
  const posts = [];
  const server = createServer((req, res) => {
    const url = String(req.url || "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const json = (code, out) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(out));
      if (req.method === "GET" && url === "/v1/capabilities") {
        return json(200, { version: "stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true } });
      }
      if (req.method === "POST" && url === "/v1/runs") {
        posts.push({ body: chunks.join("") });
        return json(200, { run_id: `run_${posts.length}`, session_id: "" });
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+\/events$/.test(url)) {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": open\n\n");
        req.on("close", () => res.end());
        return;
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) return json(200, { status: "running", output: "" });
      if (req.method === "POST") return json(200, {});
      json(404, { error: { message: "no such route" } });
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  server.keepAliveTimeout = 0;
  server.headersTimeout = 0;
  return { url: `http://127.0.0.1:${server.address().port}`, posts, close: () => new Promise((d) => { server.closeAllConnections?.(); server.close(d); }) };
}

// A real repository parked on main, with the .worktrees directory a cut writes into, and TWO turnover branches: one
// filed under `task 891` (another feature's campaign) and one with no key. The keyless cut must join neither by key.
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
  // The campaign branch `task 891` stands; a cut that joins it would start on ITS commit.
  run(tree, "branch", "20261201_0429_landPr1053");
  run(tree, "checkout", "-q", "20261201_0429_landPr1053");
  writeFileSync(path.join(tree, "campaign.txt"), "another project's feature\n");
  run(tree, "add", "-A");
  run(tree, "commit", "-q", "-m", "the campaign's own work");
  run(tree, "checkout", "-q", "main");
  return { tree, inDir: (cwd, ...args) => run(cwd, ...args) };
}

async function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-row-token-"));
  const gw = await stubGateway();
  const r = repo(dir);
  const project = {
    name: "demo",
    path: r.tree,
    mainBranch: "main",
    remote: null,
    // Two branches, one keyed: a named key answers its own branch, and a keyless cut answers none of them (the
    // project files branches per key, so there is no single branch a keyless cut could mean).
    turnoverBranches: [
      { branch: "20261201_0429_landPr1053", key: "task 891" },
      { branch: "20261202_0900_otherFeature", key: "task 900" },
    ],
    turnoverPolicy: "free",
  };
  const rows = [];
  const config = { jobsFile: path.join(dir, "logs", "jobs.json"), apiServer: { url: gw.url, key: "stub" }, defaultCwd: dir };
  const getProjects = () => [project];
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const parents = new ParentBook({ file: path.join(dir, "logs", "parents.json"), onLog: () => {} });
  jobs.parents = parents;
  jobs.turnoverBranchFor = (name, key) => turnoverBranchForKey(getProjects().find((p) => p.name === name) || null, key);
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
  assistant.createAssistant({ name: "Four" });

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
  // A row written EXACTLY as the case needs: `addTask` files a row queued and nothing else, and these cases are about
  // a row that is already live, already done, or already carried - the states the refusal is about.
  const fileRow = (id, taskId, fields = {}) => {
    const file = assistant.queuePathOf(assistant.assistantRecord(id));
    const out = readQueueFile(file);
    const row = { id: Number(taskId), title: "", detail: "", state: "queued", files: [], threads: [], ...fields };
    const tasks = [...out.tasks.filter((t) => Number(t.id) !== Number(taskId)), row];
    writeQueueFile(file, tasks, Math.max(Number(out.nextId) || 0, Number(taskId) + 1));
    return row;
  };
  const trees = () => (readdirSync(path.join(r.tree, ".worktrees")) || []).filter(Boolean);
  const parentOf = (job) => parents.rowsFor("demo").find((x) => x.branch === job.branch) || null;
  return { dir, gw, repo: r, project, rows, jobs, parents, assistant, queueOf, rowOf, fileRow, trees, parentOf };
}

// ---------------------------------------------------------------------------------------------
// the parser: ROW is a marker like KIND and AS, and the campaign key is a different field
// ---------------------------------------------------------------------------------------------

test("ROW <id> parses wherever a marker may sit, and never becomes the campaign key", () => {
  const read = (line) => parseActions(line).spawn[0];
  const plain = read("SPAWN KIND research ROW 891 agent-worktree-gui | link the row");
  assert.deepEqual({ taskId: plain.taskId, rowId: plain.rowId, target: plain.target }, { taskId: null, rowId: 891, target: "agent-worktree-gui" });

  const before = read("SPAWN ROW 891 KIND research agent-worktree-gui | link");
  assert.equal(before.rowId, 891);
  assert.equal(before.kind, "research");
  assert.equal(before.target, "agent-worktree-gui");
  assert.equal(before.taskId, null, "a ROW token is not a task id");

  const hashed = read("SPAWN KIND research ROW #891 agent-worktree-gui | link");
  assert.equal(hashed.rowId, 891, "#891 is accepted beside 891, exactly as the leading id is");

  const inside = read("SPAWN IN ROW 891 C:/tmp/a-tree | fix the tests");
  assert.deepEqual({ existing: inside.existing, rowId: inside.rowId, taskId: inside.taskId, target: inside.target }, { existing: true, rowId: 891, taskId: null, target: "C:/tmp/a-tree" });

  const from = read("SPAWN FROM main ROW 891 KIND research agent-worktree-gui | x");
  assert.deepEqual({ from: from.from, rowId: from.rowId, taskId: from.taskId }, { from: "main", rowId: 891, taskId: null });

  const both = read("SPAWN #12 ROW 34 KIND research agent-worktree-gui | two rows");
  assert.deepEqual({ taskId: both.taskId, rowId: both.rowId }, { taskId: 12, rowId: 34 }, "both are read; the cut refuses the pair");

  // Nothing changed for a line that writes no ROW token, and the token is not read out of a brief.
  const keyless = read("SPAWN KIND research agent-worktree-gui | mention ROW 891 in the brief only");
  assert.deepEqual({ taskId: keyless.taskId, rowId: keyless.rowId }, { taskId: null, rowId: null }, "a brief's words are not a token");
  const idLine = read("SPAWN KIND research #12 agent-worktree-gui | write the docs");
  assert.deepEqual({ taskId: idLine.taskId, rowId: idLine.rowId }, { taskId: 12, rowId: null });
});

// ---------------------------------------------------------------------------------------------
// 1. a keyless cut with ROW links the row and leaves the campaign key alone
// ---------------------------------------------------------------------------------------------

test("a keyless cut with ROW links the row and leaves the campaign key alone", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-3", 891, { title: "row token links this row" });

  const job = await p.assistant.startSpawn(
    { target: "demo", project: "demo", kind: "research", rowId: 891, prompt: "link the row this line answers" },
    { source: "assistant", assistantId: "assistant-3" },
  );
  assert.ok(job?.id, "the cut started a run");

  // THE LINK is the write an id-carrying SPAWN makes: thread, run, tree, running, and the receipt, in one report.
  const row = p.rowOf("assistant-3", 891);
  assert.equal(row.worktree, job.worktreePath, "the row carries the tree the line cut");
  assert.equal(row.thread, job.thread, "and the worker's thread");
  assert.equal(row.runId, "run_1", "and the run id, so the row's liveness is the run's");
  assert.equal(row.state, "running", "the row reads running while its run is live");
  assert.ok(row.startedAt, "with a start time");
  assert.equal(row.cut?.branch, job.branch, `the row's cut receipt names the branch: ${JSON.stringify(row.cut)}`);

  // THE CAMPAIGN KEY is exactly a keyless line's: the cut did not join `task 891`'s container (it holds another
  // project's feature commit) and did not file under it.
  const parent = p.parentOf(job);
  assert.equal(parent?.parent, "main", `the cut starts at main, not at task 891's container: ${JSON.stringify(parent)}`);
  assert.ok(!job.turnover, "no turnover branch was joined");
  assert.match(p.gw.posts.at(-1)?.body || "", /This is a research tree/, "the KIND still decides the paragraph");
  assert.equal(p.jobs.jobs.get(job.id)?.parent, "main");

  // A line that names both forms is refused by name rather than one of them being chosen.
  p.fileRow("assistant-3", 892, { title: "an unrelated row" });
  await assert.rejects(
    () => p.assistant.startSpawn({ target: "demo", project: "demo", kind: "research", taskId: 891, rowId: 892, prompt: "two rows" }, { source: "assistant", assistantId: "assistant-3" }),
    (e) => {
      assert.equal(e.code, "row-two-ids");
      assert.match(e.message, /names two rows: #891 .* ROW 892/);
      assert.match(e.remedy || "", /drop `ROW 892`|write `ROW 892` alone/);
      return true;
    },
  );
  assert.equal(p.rowOf("assistant-3", 892).state, "queued", "the second row was not touched by the refusal");
});

// ---------------------------------------------------------------------------------------------
// 2. a row already carried by a live run refuses by name, in ROW's own words, with the fix
// ---------------------------------------------------------------------------------------------

test("a row already carried by a live run refuses by name, and names the run to wait for", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-3", 891, { title: "already running", state: "running", thread: "wtgui-live-891" });
  // ONE live run on the row's thread, as the job store would list it. The store's own `summary()` needs a whole job
  // record, and this case is about the ROW CHECK, which reads only id, thread and status.
  p.jobs.list = () => [{ id: "job-live", thread: "wtgui-live-891", status: "running", cwd: p.repo.tree }];

  const before = p.trees();
  await assert.rejects(
    () => p.assistant.startSpawn({ target: "demo", project: "demo", kind: "research", rowId: 891, prompt: "a second worker on the same row" }, { source: "assistant", assistantId: "assistant-3" }),
    (e) => {
      assert.equal(e.code, "spawn-task", "the cut refuses before anything exists");
      assert.match(e.message, /ROW #891 already has a live run \(job job-live on thread wtgui-live-891/);
      assert.match(e.message, /wait for job job-live on thread wtgui-live-891 to end, or steer it/, "the fix is named");
      return true;
    },
  );
  assert.deepEqual(p.trees(), before, "no tree was cut for a row that already answers a live run");
  assert.equal(p.gw.posts.length, 0, "and no run was started");
  assert.equal(p.rowOf("assistant-3", 891).thread, "wtgui-live-891", "the row is untouched");
});

// ---------------------------------------------------------------------------------------------
// 3. another assistant's row refuses by name, naming that queue's tree
// ---------------------------------------------------------------------------------------------

test("a ROW id that lives in another assistant's queue refuses by name, with that row's tree", async (t) => {
  const p = await panel(t);
  const twoTree = slash(path.join(p.dir, "two-tree"));
  p.fileRow("assistant-2", 891, { title: "two's row", worktree: twoTree });

  const check = p.assistant.spawnTaskCheck("assistant-3", 891, { rowToken: true });
  assert.equal(check?.code, "task-foreign");
  assert.match(check.reason, /ROW #891 is in Two's queue, not Three's/);
  assert.ok(check.reason.includes(twoTree), "the tree Two's row records is named");
  assert.match(check.remedy, /drop ROW 891/, "the ROW form's own fix is offered beside the queue fixes");

  await assert.rejects(
    () => p.assistant.startSpawn({ target: "demo", project: "demo", kind: "research", rowId: 891, prompt: "link another assistant's row" }, { source: "assistant", assistantId: "assistant-3" }),
    (e) => {
      assert.equal(e.code, "spawn-task");
      assert.ok(e.message.includes(twoTree), `the refusal names that queue's tree: ${e.message}`);
      return true;
    },
  );
  assert.deepEqual(p.trees(), [], "nothing was cut for a row that is not the asking assistant's");
  assert.equal(p.gw.posts.length, 0);
  assert.equal(p.rowOf("assistant-2", 891).state, "queued", "the other assistant's row was not touched");
});

// ---------------------------------------------------------------------------------------------
// 4. a closed (done) row refuses by name
// ---------------------------------------------------------------------------------------------

test("a ROW id whose row is closed refuses by name and cuts nothing", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-3", 891, { title: "already finished work", state: "done" });

  const check = p.assistant.spawnTaskCheck("assistant-3", 891, { rowToken: true });
  assert.equal(check?.code, "task-done");
  assert.match(check.reason, /ROW #891 is done/);
  assert.match(check.remedy, /requeue it first/);

  await assert.rejects(
    () => p.assistant.startSpawn({ target: "demo", project: "demo", kind: "research", rowId: 891, prompt: "answer a closed row" }, { source: "assistant", assistantId: "assistant-3" }),
    (e) => {
      assert.equal(e.code, "spawn-task");
      assert.match(e.message, /ROW #891 is done/);
      return true;
    },
  );
  assert.deepEqual(p.trees(), [], "nothing was cut for a closed row");
  assert.equal(p.rowOf("assistant-3", 891).state, "done", "the closed row was not reopened by the refusal");
});

// ---------------------------------------------------------------------------------------------
// 5. no ROW token behaves exactly as today
// ---------------------------------------------------------------------------------------------

test("no ROW token behaves exactly as today: keyless links nothing, an id still links and files under task <id>", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-3", 891, { title: "not this row" });
  p.fileRow("assistant-3", 892, { title: "the id line's own row" });

  // KEYLESS: a tree of its own, no row touched, and the same keyless parent a line with no token always had.
  const keyless = await p.assistant.startSpawn({ target: "demo", project: "demo", kind: "research", prompt: "no row on this line" }, { source: "assistant", assistantId: "assistant-3" });
  assert.ok(keyless?.id, "a SPAWN with no id cuts as it always did");
  assert.ok(!p.rowOf("assistant-3", 891).worktree, "no row was linked by a line that named none");
  assert.equal(p.rowOf("assistant-3", 892).worktree || null, null);
  assert.equal(p.parentOf(keyless)?.parent, "main", "the keyless parent is unchanged");

  // AN ID: still links its row AND still files under `task 892`, whose branch does not exist in this fixture, so the
  // proof is the key on the cut rather than a container join.
  const idLine = await p.assistant.startSpawn({ target: "demo", project: "demo", kind: "research", taskId: 892, prompt: "the ordinary id form" }, { source: "assistant", assistantId: "assistant-3" });
  const row = p.rowOf("assistant-3", 892);
  assert.equal(row.worktree, idLine.worktreePath, "the id form still links its row");
  assert.equal(row.state, "running");
  assert.equal(row.cut?.branch, idLine.branch, "and still writes the receipt");
  assert.equal(p.jobs.jobs.get(idLine.id)?.turnoverKey ?? p.jobs.jobs.get(idLine.id)?.cut?.key ?? null, null, "this fixture has no branch for task 892, so the campaign key resolves to no container - the point is that the id form ASKS for one and the ROW form does not");
  // THE CONTRAST, on the same fixture: an id whose campaign key IS filed joins that container; the ROW form above did
  // not. `task 891`'s branch exists, so a cut for id 891 starts on the campaign's own commit.
  const campaign = await p.assistant.startSpawn({ target: "demo", project: "demo", kind: "research", taskId: 891, prompt: "the id form under the campaign key" }, { source: "assistant", assistantId: "assistant-3" });
  assert.equal(p.parentOf(campaign)?.parent, "20261201_0429_landPr1053", "an id cut DOES join the campaign key's branch");
  assert.equal(p.parentOf(keyless)?.parent, "main", "while a keyless cut does not");
});

// ---------------------------------------------------------------------------------------------
// the permission card's answer restarts the SAME shape of line: a ROW cut is still a ROW cut
// ---------------------------------------------------------------------------------------------

test("an answered permission card restarts a ROW cut as a ROW cut, not under task <id>", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-3", 891, { title: "the row a card restarts", state: "parked", reason: "waiting on permission rw_1" });
  const specs = [];
  p.assistant.spawner = async (spec) => {
    specs.push(spec);
    return { id: "job-row", thread: "wtgui-row-answer", cwd: p.repo.tree, worktreePath: p.repo.tree, branch: "wtgui/rowAnswer-000000" };
  };

  const out = await resumeRowAfterAsk({
    assistant: p.assistant,
    rowId: 891,
    assistantId: "assistant-3",
    project: "demo",
    prompt: "the row's own work",
    extra: { kind: "research", rowOnly: true },
  });
  assert.equal(out.ok, true, `the answered row restarted: ${out.error || ""}`);
  assert.equal(specs.length, 1, "one restart, one cut");
  assert.equal(specs[0].rowId, 891, "the restart names the row token");
  assert.equal(specs[0].taskId, null, "and nothing makes the id a campaign key again");
  assert.equal(specs[0].kind, "research", "the line's KIND still travels with the answer");
  assert.equal(p.rowOf("assistant-3", 891).thread, "wtgui-row-answer", "the resumed cut links the same row");
  assert.equal(p.rowOf("assistant-3", 891).state, "running");
});
