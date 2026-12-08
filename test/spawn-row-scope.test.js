// A SPAWN's task id is a number in ONE assistant's queue.
//
// Measured 2026-12-02, three rows in one morning: Assistant #3's row #860 and Assistant #2's row #860 are two
// different tasks, and a line (or the permission card that answered one) resolved the number against EVERY queue and
// took the first match - so #3's cut read #2's row, its tree `worktreeLayerFixes-679eab`, and #3's #872 was cut twice
// into #2's container. This file proves the four answers the fix owes:
//
//   1. an id present in two queues resolves to the ASKING assistant's row, and that row's tree;
//   2. a line naming another assistant's id refuses by name, with both rows and both trees in the sentence;
//   3. a unique id behaves exactly as it did: the cut links the row and starts the worker;
//   4. a keyless line still cuts, because it carries no id to scope.
//
// Plus the two reads the id travels through after the line: the permission card's answer (lib/turnover-ask.js
// `rowScope`) restarts the asking assistant's row, and a campaign key `task <id>` already filed on another
// assistant's container is refused rather than cut into.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { createSpawn } from "../lib/features/spawn.js";
import { ParentBook } from "../lib/parents.js";
import { turnoverBranchForKey, planTurnoverCut } from "../lib/project-turnover.js";
import { addTask, readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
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
        posts.push({});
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

// A real repository parked on main, with the .worktrees directory a cut writes into.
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

async function panel(t, { turnoverBranches = [] } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-row-scope-"));
  const gw = await stubGateway();
  const r = repo(dir);
  const project = { name: "demo", path: r.tree, mainBranch: "main", remote: null, turnoverBranches, turnoverPolicy: "ask" };
  const rows = [];
  const config = { jobsFile: path.join(dir, "logs", "jobs.json"), apiServer: { url: gw.url, key: "stub" }, defaultCwd: dir };
  const getProjects = () => [project];
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  jobs.parents = new ParentBook({ file: path.join(dir, "logs", "parents.json"), onLog: () => {} });
  // The cut's own lookups, the same ones server.js wires: the project's turnover list, read per cut.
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
  // One row written into one assistant's queue, at the id the case needs.
  const fileRow = (id, taskId, fields = {}) => {
    const out = readQueueFile(assistant.queuePathOf(assistant.assistantRecord(id)));
    const added = addTask(out.tasks, { state: "queued", files: [], ...fields }, { nextId: Number(taskId) });
    writeQueueFile(assistant.queuePathOf(assistant.assistantRecord(id)), added.tasks, added.nextId);
    return added.tasks.find((x) => Number(x.id) === Number(taskId));
  };
  const trees = () => (readdirSync(path.join(r.tree, ".worktrees")) || []).filter(Boolean);
  return { dir, gw, repo: r, project, rows, jobs, assistant, queueOf, rowOf, fileRow, trees };
}

// ---------------------------------------------------------------------------------------------
// 1. an id present in TWO queues resolves to the asking assistant's row, and cuts THAT row's tree
// ---------------------------------------------------------------------------------------------

test("an id present in two queues resolves to the asking assistant's row, and its tree", async (t) => {
  const p = await panel(t);
  // Assistant #2's #450 records a tree that already exists (the dirty one the ROW rule would refuse); Assistant #3's
  // #450 is a fresh row with no tree. Before the fix a spawn as #3 walked the queues and read #2's row.
  const otherTree = slash(path.join(p.repo.tree, ".worktrees", "worktreeLayerFixes-679eab"));
  p.repo.inDir(p.repo.tree, "worktree", "add", "-q", "-b", "wtgui/worktreeLayerFixes-679eab", otherTree);
  writeFileSync(path.join(otherTree, "uncommitted.txt"), "not committed\n");
  p.fileRow("assistant-2", 450, { title: "layer fixes two", worktree: otherTree });
  p.fileRow("assistant-3", 450, { title: "row id scope three" });

  const job = await p.assistant.startSpawn({ taskId: 450, project: "demo", kind: "research", prompt: "scope the row id" }, { source: "assistant", assistantId: "assistant-3" });

  assert.ok(job?.id, "the cut started: #3's own row is a fit row, so nothing about #2's dirty tree refuses it");
  assert.ok(slash(job.worktreePath || job.cwd).startsWith(`${p.repo.tree}/.worktrees/`), "the worker is in a fresh tree of this project");
  assert.notEqual(slash(job.worktreePath || job.cwd), otherTree, "and specifically not in Assistant #2's tree");
  assert.equal(p.rowOf("assistant-3", 450).worktree, job.worktreePath, "the row #3 asked with is the row that was linked");
  assert.equal(p.rowOf("assistant-2", 450).worktree, otherTree, "Assistant #2's row is untouched");
  assert.equal(p.gw.posts.length, 1, "one line, one run");
});

// ---------------------------------------------------------------------------------------------
// 2. a line naming an id only the other queues hold refuses, naming both rows and both trees
// ---------------------------------------------------------------------------------------------

test("a line naming another assistant's id refuses with both rows and both trees named", async (t) => {
  const p = await panel(t);
  const twoTree = slash(path.join(p.dir, "two-tree"));
  const fourTree = slash(path.join(p.dir, "four-tree"));
  p.fileRow("assistant-2", 460, { title: "two's row", worktree: twoTree });
  p.fileRow("assistant-4", 460, { title: "four's row", worktree: fourTree });
  p.fileRow("assistant-3", 461, { title: "three's own row" });

  const check = p.assistant.spawnTaskCheck("assistant-3", 460);
  assert.equal(check?.code, "task-foreign", "an id another queue holds is refused as foreign, not linked");
  assert.match(check.reason, /#460 in Two's queue/, "the first other row is named");
  assert.match(check.reason, /#460 in Four's queue/, "and the second, because the number is ambiguous");
  assert.ok(check.reason.includes(twoTree), "with the tree Two's row records");
  assert.ok(check.reason.includes(fourTree), "and the tree Four's row records");
  assert.match(check.reason, /read against the asking assistant's queue|an id names a row in the queue of the assistant/);

  await assert.rejects(
    () => p.assistant.startSpawn({ taskId: 460, project: "demo", kind: "research", prompt: "scope the row id" }, { source: "assistant", assistantId: "assistant-3" }),
    (e) => {
      assert.equal(e.code, "spawn-task", "the cut refuses before anything exists");
      assert.ok(e.message.includes(twoTree) && e.message.includes(fourTree), `both trees are in the refusal: ${e.message}`);
      return true;
    },
  );
  assert.deepEqual(p.trees(), [], "nothing was cut for a row that is not the asking assistant's");
  assert.equal(p.gw.posts.length, 0, "and no run was started");
  assert.equal(p.rowOf("assistant-2", 460).state, "queued", "the other assistant's row was not touched");
});

// ---------------------------------------------------------------------------------------------
// 3. a unique id behaves exactly as today: the cut links the row and starts the worker
// ---------------------------------------------------------------------------------------------

test("a unique id cuts and links the row exactly as before", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-3", 470, { title: "carry the row id scope" });

  const job = await p.assistant.startSpawn({ taskId: 470, project: "demo", kind: "research", prompt: "carry the row id scope" }, { source: "assistant", assistantId: "assistant-3" });

  assert.ok(job?.id, "the cut started");
  const row = p.rowOf("assistant-3", 470);
  assert.equal(row.worktree, job.worktreePath, "the row carries its tree");
  assert.equal(row.state, "running", "and reads as running under its run");
  assert.equal(p.gw.posts.length, 1);
});

// ---------------------------------------------------------------------------------------------
// 4. a keyless line still cuts: there is no id to scope, and no row is touched
// ---------------------------------------------------------------------------------------------

test("a keyless line still cuts a tree", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-3", 480, { title: "not this row" });

  const job = await p.assistant.startSpawn({ project: "demo", kind: "research", prompt: "no row on this line" }, { source: "assistant", assistantId: "assistant-3" });

  assert.ok(job?.id, "a SPAWN with no task id cuts as it always did");
  assert.ok(slash(job.worktreePath || job.cwd).startsWith(`${p.repo.tree}/.worktrees/`));
  assert.ok(!p.rowOf("assistant-3", 480).worktree, "no row was linked by a line that named none");
});

// ---------------------------------------------------------------------------------------------
// 5. the permission card's answer restarts the ASKING assistant's row, not the first queue's
// ---------------------------------------------------------------------------------------------

test("an answered card restarts the asking assistant's row, not another queue's row of the same number", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-row-scope-ask-"));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json") },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-x", ...body }) },
    getProjects: () => [],
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  assistant.createAssistant({ name: "Two" });
  assistant.createAssistant({ name: "Three" });
  // BOTH queues number a row 872. Two's row records the container tree; Three's is the row that asked.
  writeQueueFile(assistant.queuePathOf(assistant.assistantRecord("assistant-2")), [{ id: 872, title: "two's row", detail: "Two's brief", worktree: "/p/.worktrees/20261201_0429_integrationAgent", state: "queued", files: [] }], 873);
  writeQueueFile(assistant.queuePathOf(assistant.assistantRecord("assistant-3")), [{ id: 872, title: "three's row", detail: "Three's brief", state: "queued", files: [] }], 873);
  const specs = [];
  assistant.spawner = async (spec) => {
    specs.push(spec);
    return { id: "job-1", thread: "thread-1" };
  };

  // The record names the asking assistant (jobs.requestTurnoverBranch carries it off the cut into this resume).
  const out = await resumeRowAfterAsk({ assistant, rowId: 872, assistantId: "assistant-3", project: "demo", prompt: "Three's brief", extra: { kind: "research" } });
  assert.equal(out.ok, true, `the asking row restarted: ${out.error || ""}`);
  assert.equal(specs.length, 1);
  assert.equal(specs[0].taskId, 872);
  assert.equal(specs[0].assistantId, "assistant-3", "the cut is the asking assistant's, so its row read is Three's");
  const two = assistant.queuePathOf(assistant.assistantRecord("assistant-2"));
  const three = assistant.queuePathOf(assistant.assistantRecord("assistant-3"));
  assert.equal(readQueueFile(two).tasks[0].state, "queued", "Two's row was neither released nor restarted");
  assert.equal(readQueueFile(two).tasks[0].worktree, "/p/.worktrees/20261201_0429_integrationAgent", "and its tree is untouched");
  assert.notEqual(readQueueFile(three).tasks[0].state, "parked", "Three's row is the one that moved");

  // An id the asking queue does NOT hold refuses, and names the queue that does with its tree.
  writeQueueFile(three, [], 873);
  const refused = await resumeRowAfterAsk({ assistant, rowId: 872, assistantId: "assistant-3", project: "demo", prompt: "x" });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /not in Three's queue/);
  assert.match(refused.error, /20261201_0429_integrationAgent/, "the tree the line would have taken is named");
  assert.equal(readQueueFile(two).tasks[0].state, "queued", "and nothing was touched by the refusal");

  // No assistant on the record at all: the id cannot be scoped, so it chooses nothing.
  const unscoped = await resumeRowAfterAsk({ assistant, rowId: 872, project: "demo", prompt: "x" });
  assert.equal(unscoped.ok, false);
  assert.match(unscoped.error, /names no assistant, so row #872 cannot be scoped/);
  assert.match(unscoped.error, /never chooses a tree/);
});

// ---------------------------------------------------------------------------------------------
// 6. the campaign key `task <id>` already filed on another assistant's container refuses too
// ---------------------------------------------------------------------------------------------

test("a campaign key filed on another assistant's container is refused, naming both rows and both trees", async (t) => {
  const container = "20261201_0429_integrationAgent";
  const p = await panel(t, { turnoverBranches: [{ branch: container, key: "task 490" }] });
  const containerPath = slash(path.join(p.repo.tree, ".worktrees", container));
  mkdirSync(containerPath, { recursive: true });
  p.fileRow("assistant-2", 490, { title: "two's container", worktree: containerPath });
  p.fileRow("assistant-3", 490, { title: "three's own row" });

  await assert.rejects(
    () => p.assistant.startSpawn({ taskId: 490, project: "demo", kind: "turnover", prompt: "cut the feature container" }, { source: "assistant", assistantId: "assistant-3" }),
    (e) => {
      assert.equal(e.code, "spawn-campaign", "a policy refusal, before any tree exists");
      assert.ok(e.message.includes(containerPath), `the container tree is named: ${e.message}`);
      assert.match(e.message, /#490 in Two's queue/);
      assert.match(e.message, /#490 in Three's queue/);
      assert.match(e.message, /asks? the asking assistant's queue|asking assistant/);
      return true;
    },
  );
  assert.deepEqual(p.trees(), [container], "no second container was cut");
  assert.equal(p.rowOf("assistant-2", 490).state, "queued", "the container's own row is untouched");
});

// ---------------------------------------------------------------------------------------------
// 7. two assistants' row 12 on one project are two campaigns, each with its own container
// ---------------------------------------------------------------------------------------------
// THE FAILURE THIS CLOSES (measured 2026-12-07, two SPAWN cuts swallowed). A row id is a number in ONE assistant's
// queue, and the key a cut derived was `task <id>` for BOTH queues: the first cut filed a container under it, and the
// second cut was answered `reuse` - so it ran inside the first assistant's container and its own work was swallowed.
// The key now carries the assistant (`task assistant-2#12`), and the derived name keeps the segment (`ASSISTANT-2`),
// so the two cuts file two keys, cut two containers, and neither is handed the other's branch.

test("two assistants' row 12 cut two containers, and neither cut reuses the other's", async (t) => {
  const p = await panel(t, { turnoverBranches: [] });
  p.project.turnoverPolicy = "free";
  // The two writers server.js injects, over this harness's project record: a cut asks `turnoverCutFor` for `reuse`,
  // and files the container it cut back with `rememberTurnoverFor` before the next cut can ask.
  p.jobs.turnoverCutFor = (name, key = "", opts = {}) => planTurnoverCut({ project: p.project, key, name: opts.name || "", at: new Date(), landing: false });
  p.jobs.rememberTurnoverFor = async (name, branch = "", key = "") => {
    p.project.turnoverBranches = [...(p.project.turnoverBranches || []), { branch, key }];
  };
  p.fileRow("assistant-2", 12, { title: "campaign key carries the assistant" });
  p.fileRow("assistant-3", 12, { title: "campaign key carries the assistant" });

  const phrase = "campaignKeyCarriesAssistant";
  const two = await p.assistant.startSpawn(
    { taskId: 12, project: "demo", kind: "turnover", phrase, prompt: "cut this feature's container" },
    { source: "assistant", assistantId: "assistant-2" },
  );
  const three = await p.assistant.startSpawn(
    { taskId: 12, project: "demo", kind: "turnover", phrase, prompt: "cut this feature's container" },
    { source: "assistant", assistantId: "assistant-3" },
  );

  const twoBranch = two.container?.branch || two.branch;
  const threeBranch = three.container?.branch || three.branch;
  assert.ok(twoBranch && threeBranch, `both cuts made a container: ${twoBranch} / ${threeBranch}`);
  assert.notEqual(twoBranch, threeBranch, "the second assistant's container is its own, not the first one's");
  assert.equal(p.trees().length, 2, "the project holds two containers, one per campaign");
  assert.deepEqual(
    (p.project.turnoverBranches || []).map((e) => e.key).sort(),
    ["task assistant-2#12", "task assistant-3#12"],
    "each container is filed under its own assistant's key",
  );
  assert.deepEqual(
    (p.project.turnoverBranches || []).map((e) => e.branch).sort(),
    [twoBranch, threeBranch].sort(),
    "and each key names the branch its own cut made",
  );
  assert.match(twoBranch, /_ASSISTANT-2_/, `the name says whose row it is: ${twoBranch}`);
  assert.match(threeBranch, /_ASSISTANT-3_/, `the name says whose row it is: ${threeBranch}`);
});
