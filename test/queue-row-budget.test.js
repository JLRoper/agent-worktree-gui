// A QUEUE ROW'S OWN RUN BUDGET (queue row 915).
//
// Measured 2026-12-03 while a worker that needed more than thirty minutes kept being reaped. The mechanism as it stood:
// a run is stopped by the quiet reaper when it is BOTH silent past the quiet window AND older than its own budget
// (lib/jobs.js `budgetSecondsFor`), and that budget came only from the New-agent form's `job-budget`, falling back to
// `jobStallBudgetSeconds` (1800). A queue row had no budget field at all, so every SPAWN a turn wrote ran at 1800
// seconds and work that genuinely needed longer died and was re-issued - row 912 three times.
//
// The four answers this file pins, against a real git fixture and the real cut:
//
//   1. a row with a budget starts a job carrying it, sends that number as `run_budget`, and the reap sentence quotes
//      the ROW's number, not the panel default;
//   2. a row that names none takes the panel default, and its request carries no `run_budget` at all;
//   3. a budget that is not a positive number is refused BY NAME at the row's own door and on a SPAWN line, with the
//      value quoted - and a numeric string through the HTTP door is stored as the number it means;
//   4. a SPAWN `BUDGET <seconds>` token sets the same field through the same path, and the line governs over the row
//      when both state one.
//
// LANDING'S RULES ARE KEPT: no dash of any kind in prose or code, no sleep and no poll loop, and every cut is driven
// through the same `startSpawn` a turn and a reader's card press use.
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
import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { budgetSeconds, budgetSecondsForKind, DEFAULT_RUN_BUDGET_SECONDS, RUN_BUDGET_BY_KIND } from "../lib/run-budget.js";

// lib/jobs.js reads the Hermes store for a card's title and stats; keep it out of the reader's own state.
process.env.HERMES_HOME = mkdtempSync(path.join(os.tmpdir(), "wtgui-budget-home-"));

const slash = (p) => String(p).replace(/\\/g, "/");
const MIN = 60_000;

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

async function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-row-budget-"));
  const gw = await stubGateway();
  const r = repo(dir);
  const project = { name: "demo", path: r.tree, mainBranch: "main", remote: null, turnoverBranches: [], turnoverPolicy: "free" };
  const rows = [];
  const config = {
    jobsFile: path.join(dir, "logs", "jobs.json"),
    apiServer: { url: gw.url, key: "stub" },
    defaultCwd: dir,
    // THE TREE IS STATED STILL (queue row 1116): this fixture cuts its tree and writes its seed files from the test
    // process a moment before the sweep, so the reaper's own tree read would see exactly the fresh writes a working run
    // makes. The subject here is the BUDGET the reap judges, so the tree half is answered rather than read.
    treeLivenessFor: () => ({ live: [], fresh: null }),
  };
  const getProjects = () => [project];
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const parents = new ParentBook({ file: path.join(dir, "logs", "parents.json"), onLog: () => {} });
  jobs.parents = parents;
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
  // A row written EXACTLY as the case needs: `addTask` files a queued row, and these cases are about the budget the
  // row carries rather than about how it was filed.
  const fileRow = (id, taskId, fields = {}) => {
    const file = assistant.queuePathOf(assistant.assistantRecord(id));
    const out = readQueueFile(file);
    const row = { id: Number(taskId), title: "", detail: "", state: "queued", files: [], threads: [], ...fields };
    const tasks = [...out.tasks.filter((t) => Number(t.id) !== Number(taskId)), row];
    writeQueueFile(file, tasks, Math.max(Number(out.nextId) || 0, Number(taskId) + 1));
    return row;
  };
  const trees = () => (readdirSync(path.join(r.tree, ".worktrees")) || []).filter(Boolean);
  return { dir, gw, repo: r, project, rows, jobs, parents, assistant, queueOf, rowOf, fileRow, trees };
}

// ---------------------------------------------------------------------------------------------
// 1. a row with a budget starts a job carrying it, sends run_budget, and the reap quotes that number
// ---------------------------------------------------------------------------------------------

test("a row with a budget starts a job carrying it, sends it as run_budget, and the reap quotes the row's number", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-2", 915, { title: "a build that needs an hour and a half", budget: 5400 });

  const job = await p.assistant.startSpawn(
    { target: "demo", project: "demo", kind: "research", rowId: 915, prompt: "the work this row asks for" },
    { source: "assistant", assistantId: "assistant-2" },
  );
  assert.ok(job?.id, "the cut started a run");

  // THE JOB carries the row's number, and the number the reap judges is the same one.
  assert.equal(job.budget, 5400, "the job records the row's own budget, not the panel default");
  assert.equal(p.jobs.budgetSecondsFor(job), 5400, "and the reap judges the run's age against it");
  // THE REQUEST carries it as run_budget: this is the field the gateway's own cap reads.
  const body = JSON.parse(p.gw.posts.at(-1)?.body || "{}");
  assert.equal(body.run_budget, 5400, `the POST /v1/runs body names the row's budget: ${JSON.stringify(body).slice(0, 200)}`);
  // THE ROW still states it after the link write, which fills facts without rewriting the record.
  assert.equal(p.rowOf("assistant-2", 915).budget, 5400, "the cut's link write leaves the budget on the row");

  // THE REAP, on the card this row cut: quiet past the window, older than the row's own budget, so it stops - and the
  // sentence quotes 5400, which is the row's number and not the panel's 1800. `startSpawn` answers with the card's
  // SUMMARY (lib/jobs.js `create` returns `this.summary(j)`), so the live record the reaper judges is read from the
  // store by the id the summary names - the same record a repaint draws, not a copy of it.
  const card = p.jobs.jobs.get(job.id);
  assert.ok(card, "the store holds the card the cut started");
  card.startedAt = new Date(Date.now() - 120 * MIN).toISOString();
  card.lastEventAt = Date.now() - 30 * MIN;
  card.lines = [{ kind: "init", text: "run run_1", at: Date.now() - 120 * MIN }];
  card.streamOpen = true;
  const reaped = await p.jobs.sweepStalledRuns({ now: Date.now() });
  assert.equal(reaped.length, 1, "the quiet worker is the one card reaped");
  assert.equal(card.status, "interrupted", "the card stops reading running");
  assert.match(card.error, /past its 5400s budget/, `the reap sentence quotes the row's own budget: ${card.error}`);
  assert.equal(card.reaped?.budgetSeconds, 5400, "and the card's own record agrees");
  assert.equal(p.jobs.summary(card).stuck?.budgetSeconds, 5400, "the stuck chip reads the same number");
});

// ---------------------------------------------------------------------------------------------
// 2. a row that names none takes the panel default, and its request carries no run_budget
// ---------------------------------------------------------------------------------------------

test("a row that names no budget takes the panel default and sends no run_budget", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-2", 916, { title: "a row that names no budget" });

  const job = await p.assistant.startSpawn(
    { target: "demo", project: "demo", kind: "research", rowId: 916, prompt: "an ordinary row" },
    { source: "assistant", assistantId: "assistant-2" },
  );
  assert.ok(job?.id, "the cut started a run");
  assert.equal(job.budget, null, "the job records no budget at all, so absence stays absence");
  // SIZE BY KIND (queue row 1116): a RESEARCH row that states no budget reads its kind's default (5400), not the
  // panel's 1800 - the global number stays the one a card with no kind at all is judged by. This is the same
  // `budgetSecondsFor` the reap uses, so the sentence and the chip quote the kind's number too.
  assert.equal(RUN_BUDGET_BY_KIND.research, 5400, "a research row is not a thirty-minute job either");
  assert.equal(p.jobs.budgetSecondsFor(job), RUN_BUDGET_BY_KIND.research, "the research kind's own default is what the reap uses");
  assert.equal(budgetSecondsForKind("research", p.jobs.stallBudgetSeconds), 5400, "read through the one table");
  assert.equal(p.jobs.runKindFor(job), "research", "and the kind came from the tree's own record, not a guess");
  assert.equal(DEFAULT_RUN_BUDGET_SECONDS, p.jobs.stallBudgetSeconds, "while the panel's own setting is unchanged");
  const body = JSON.parse(p.gw.posts.at(-1)?.body || "{}");
  assert.equal(body.run_budget, undefined, "no run_budget is sent for a row that names none");
});

// ---------------------------------------------------------------------------------------------
// 3. a budget that is not a positive number is refused BY NAME, at the row's door and on a line
// ---------------------------------------------------------------------------------------------

test("a budget that is not a positive number is refused by name, with the value quoted", async (t) => {
  const p = await panel(t);
  p.fileRow("assistant-2", 917, { title: "the row whose budget is edited" });

  // THE ROW'S OWN DOOR: the same `edit` action the rest of the row is edited through.
  for (const bad of [0, -5, "soon", "0"]) {
    assert.throws(
      () => p.assistant.queueMutate("assistant-2", "edit", { id: 917, budget: bad }),
      (e) => {
        assert.equal(e.code, "queue-budget", `a bad budget answers with its own code (${JSON.stringify(bad)})`);
        assert.match(e.message, /positive number of seconds/, "the sentence says what a budget is");
        assert.ok(e.message.includes(JSON.stringify(bad)) || e.message.includes(String(bad)), `the value is quoted: ${e.message}`);
        return true;
      },
    );
  }
  // The refusal changed nothing: the row still names no budget.
  assert.equal(p.rowOf("assistant-2", 917).budget, null, "a refused edit leaves the row alone");

  // A NUMBER SENT AS TEXT is the number it means: the door is HTTP, and a script posts "5400".
  p.assistant.queueMutate("assistant-2", "edit", { id: 917, budget: "5400" });
  assert.equal(p.rowOf("assistant-2", 917).budget, 5400, "a numeric string is stored as the number it means");

  // THE ADD DOOR refuses one too, before a row is minted.
  assert.throws(
    () => p.assistant.queueMutate("assistant-2", "add", { title: "a row filed with a nonsense budget", budget: "0" }),
    (e) => {
      assert.equal(e.code, "queue-budget");
      return true;
    },
  );

  // THE SPAWN LINE: the grammar reads the token and carries the refusal, and the cut refuses by name without starting
  // anything.
  const line = parseActions("SPAWN BUDGET 0 KIND research demo | a brief for a long build").spawn[0];
  assert.equal(line.budget, null, "0 is not a budget");
  assert.match(line.budgetError, /positive number of seconds/, "the line carries the refusal in words");
  assert.ok(line.budgetError.includes("0"), `and quotes what was written: ${line.budgetError}`);

  const posts = p.gw.posts.length;
  await assert.rejects(
    () =>
      p.assistant.startSpawn(
        { target: "demo", project: "demo", kind: "research", budget: "0", prompt: "a spec a route posted" },
        { source: "assistant", assistantId: "assistant-2" },
      ),
    (e) => {
      assert.equal(e.code, "budget-not-positive", "the cut refuses the number by name");
      assert.match(e.message, /positive number of seconds/);
      return true;
    },
  );
  assert.equal(p.gw.posts.length, posts, "nothing was started for a refused budget");
  assert.deepEqual(p.trees(), [], "and no tree was cut");
});

// ---------------------------------------------------------------------------------------------
// 4. a SPAWN token sets the same field through the same path, and the line governs over the row
// ---------------------------------------------------------------------------------------------

test("a SPAWN BUDGET token sets the same field through the same path, and the line governs over the row", async (t) => {
  const p = await panel(t);

  // The grammar reads the token wherever a marker may sit, and the same number comes out.
  for (const raw of [
    "SPAWN BUDGET 5400 KIND research demo | a long build",
    "SPAWN KIND research BUDGET 5400 demo | a long build",
    "SPAWN FROM main BUDGET 5400 KIND research demo | a long build",
    "SPAWN IN BUDGET 5400 demo | a long build",
  ]) {
    const sp = parseActions(raw).spawn[0];
    assert.equal(sp.budget, 5400, `the token is read where the grammar allows it: ${raw}`);
    assert.equal(sp.budgetError, "", "and a usable number carries no refusal");
  }

  // A row that states 3600 and a line that states 5400: the LINE governs, because a brief written for a long build
  // must not be overruled by a number filed before the length was known.
  p.fileRow("assistant-2", 918, { title: "the row whose line says longer", budget: 3600 });
  const job = await p.assistant.startSpawn(
    { target: "demo", project: "demo", kind: "research", rowId: 918, budget: 5400, prompt: "the line that knows better" },
    { source: "assistant", assistantId: "assistant-2" },
  );
  assert.ok(job?.id, "the cut started a run");
  assert.equal(job.budget, 5400, "the line's number is the one carried");
  assert.equal(p.jobs.budgetSecondsFor(job), 5400);
  const body = JSON.parse(p.gw.posts.at(-1)?.body || "{}");
  assert.equal(body.run_budget, 5400, "and it is the number sent as run_budget");
  assert.equal(p.rowOf("assistant-2", 918).budget, 3600, "the row keeps its own number; the line's turn is not an edit of it");
});
