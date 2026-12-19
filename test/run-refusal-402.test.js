// A RUN THE PROVIDER REFUSES SAYS WHAT REFUSED IT (queue row 1295).
//
// MEASURED 2026-12-19: a run was cut, posted run_8e2edbd9e642458e84791d71812a1069, made fourteen tool calls and
// then died on "HTTP 402: This request would exceed your available credits given your current in-flight requests.
// Retry after in-flight requests settle, or add credits." The command audit read the job store, found nothing it
// would link to the line, and told the board assistant "no job exists for the <project> this line cut". The author
// spent an hour hunting a cut bug that did not exist and re-wrote the same line five times.
//
// THE CONTRACT THESE CASES PIN, one per acceptance line of the row:
//
//   1. the classifier reads the provider's status and its own words off the run's error, and does NOT read a cut's
//      own failure (errorKind) or a clean run as a refusal;
//   2. a deliberately refused START on a throwaway panel (a stub gateway answering POST /v1/runs 402) lands the
//      sentence on the job record, in the journal, and on the queue row's cut receipt;
//   3. a 402 in flight lands on the job, the card's console and the completion notice, and the queue row's own
//      requeue reason (lib/assistant/queue-read.js `settleTasks`) carries it;
//   4. the command audit reads a refused run as `refused` with that sentence, never "no job exists", including when
//      the job's clock predates the line and the baseline holds it - the two filters that dropped the measured 402;
//   5. an `interrupted` run with no tree of its own is a refused run, and a run that recorded a tree is not;
//   6. a broken cut still refuses by name: the job record keeps git's own words, errorKind "worktree", no refusal.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { ERROR_KIND_WORKTREE } from "../lib/cut-refusal.js";
import { createSpawn } from "../lib/features/spawn.js";
import { Jobs, refusedStatusIn, runRefusalOf } from "../lib/jobs.js";
import { refusalSentenceOf } from "../lib/spawn-check.js";
import { readQueueFile } from "../lib/assistant/queue.js";
import { settleTasks } from "../lib/assistant/queue-read.js";

const EMAIL = ["refusal", "example.invalid"].join(String.fromCharCode(64));
const T0 = Date.parse("2026-12-19T07:40:00.000Z");
// The provider's own words, verbatim from the measured run.
const PROVIDER_402 =
  "OpenRouter rejected the request and retrying won't help: HTTP 402: This request would exceed your available " +
  "credits given your current in-flight requests. Retry after in-flight requests settle, or add credits.";
const TAIL_402 = "This request would exceed your available credits given your current in-flight requests.";

// ---- 1: the classifier, before any path below exercises it ------------------------------------------------
test("the classifier reads the provider's status and words, and leaves a cut's own failure alone", () => {
  assert.equal(refusedStatusIn(PROVIDER_402), 402, "the status is read from the run's own error");
  const inFlight = runRefusalOf({ status: "failed", runId: "run_8e2edbd9", error: PROVIDER_402, toolCallCount: 14 });
  assert.ok(inFlight, "a failed run with a run id and a 402 is a refusal");
  assert.equal(inFlight.by, "provider");
  assert.equal(inFlight.kind, "in-flight");
  assert.equal(inFlight.status, 402);
  assert.match(inFlight.message, /would exceed your available credits given your current in-flight requests/, "the provider's own words are kept");
  assert.match(inFlight.sentence, /^the provider refused this run \(HTTP 402\): /, `the sentence names the refuser and the status: ${inFlight.sentence}`);
  assert.match(inFlight.sentence, /14 tool calls/, "and says the run had started, so the cut is not the fault");

  const start = runRefusalOf({ status: "failed", error: "gateway refused the run (HTTP 402): credits exhausted", origin: { kind: "assistant-spawn" } });
  assert.equal(start?.kind, "start", "no run id, so the START is what was refused");
  assert.equal(start.by, "gateway");
  assert.match(start.sentence, /^the gateway refused to start this run \(HTTP 402\): credits exhausted\./);
  assert.match(start.sentence, /No run was started and nothing ran/, "and says nothing ran");

  assert.equal(runRefusalOf({ status: "failed", error: "fatal: could not create leading directories", errorKind: ERROR_KIND_WORKTREE }), null, "a cut's filesystem failure is not a refusal");
  assert.equal(runRefusalOf({ status: "failed", error: "an implementation tree cannot stand at the repository root", errorKind: "refused" }), null, "a rule that said no is not a provider refusal");
  assert.equal(runRefusalOf({ status: "done", error: "HTTP 402 in a transcript the run printed" }), null, "a clean run is never a refusal");
  assert.equal(runRefusalOf({ status: "failed", runId: "r1", error: "exit code 1" }), null, "an ordinary failure keeps its own words");
});

test("an interrupted run with no tree of its own is a refused run; one that recorded a tree is not", () => {
  const noTree = runRefusalOf({ status: "interrupted", runId: "run_1", cwd: "/repo", origin: { kind: "assistant-spawn" } });
  assert.ok(noTree, "cut for work and no tree recorded: a refused run");
  assert.equal(noTree.kind, "no-tree");
  assert.match(noTree.sentence, /refused before it recorded a tree/);
  assert.match(noTree.sentence, /nothing is missing from the cut/);

  const withTree = runRefusalOf({ status: "interrupted", runId: "run_2", branch: "wtgui/somePhrase-1a2b", cwd: "/repo/.worktrees/somePhrase-1a2b", origin: { kind: "assistant-spawn" } });
  assert.equal(withTree, null, "a run that cut a tree was interrupted, not refused");

  const ownTurn = runRefusalOf({ status: "interrupted", runId: "run_3", cwd: "/repo", origin: { kind: "assistant-wake" } });
  assert.equal(ownTurn, null, "the panel's own turn has no tree by design, and is not a refusal");
});

// ---- the throwaway panel: a real repository, a stub gateway, real Jobs and Assistant ----------------------
function repo(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-run-refusal-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=Refusal Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Refusal Fixture");
  git("config", "user.email", EMAIL);
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "seed.txt"), "the base's work\n");
  git("add", "-A");
  git("commit", "-qm", "the base's work");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return { dir, git };
}

const cutTrees = (dir) => {
  const root = path.join(dir, ".worktrees");
  try {
    return statSync(root).isDirectory() ? readdirSync(root) : [];
  } catch {
    return [];
  }
};

// The gateway answers the spawner's capability probe and then REFUSES the run start with a 402, which is exactly a
// deliberate refused start: no run id is ever minted, and the tree the cut made has to come back off the disk.
async function refusingGateway({ status = 402, message = TAIL_402 } = {}) {
  const posts = [];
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
        return json(status, { error: { message, code: "insufficient_credits" } });
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) return json(200, { status: "running", output: "" });
      if (req.method === "POST") return json(200, {});
      json(404, { error: { message: "no such route" } });
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  return { url: `http://127.0.0.1:${server.address().port}`, posts, close: () => new Promise((done) => (server.closeAllConnections?.(), server.close(done))) };
}

// The gateway answers the spawner's capability probe and ACCEPTS the run: what a run that later fails in flight looks
// like at its start.
async function acceptingGateway() {
  let seq = 0;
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
        seq += 1;
        return json(200, { run_id: `run_${seq}`, session_id: String(body.session_id || "") });
      }
      if (req.method === "GET" && /\/events$/.test(url)) return json(404, { error: { message: "no stream yet" } });
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) return json(200, { status: "running", output: "" });
      if (req.method === "POST") return json(200, {});
      json(404, { error: { message: "no such route" } });
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => (server.closeAllConnections?.(), server.close(done))) };
}

function jobsAt(dir, extra = {}) {
  return new Jobs({
    config: { apiServer: { url: "http://127.0.0.1:1" }, jobsFile: path.join(dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 60, defaultCwd: dir, ...extra },
    onEvent: () => {},
    onLog: () => {},
  });
}

async function assistantAt(t, r, jobs, apiUrl) {
  const project = { name: "demo", path: r.dir, mainBranch: "main" };
  const config = { jobsFile: path.join(r.dir, "logs", "jobs.json"), apiServer: { url: apiUrl }, defaultCwd: r.dir };
  const getProjects = () => [project];
  const spawn = createSpawn({ getConfig: () => config, getProjects, jobs, getRows: () => [] });
  const a = new Assistant({
    config: { ...config, assistantFile: path.join(r.dir, "logs", "assistant.json") },
    jobs,
    getProjects,
    getRows: () => [],
    getChildren: () => ({}),
    spawner: spawn.assistantSpawnRun,
    onEvent: () => {},
    onLog: () => {},
  });
  a.settings.spawn = "auto";
  a.settings.autonomy = "auto";
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (a[timer]) clearTimeout(a[timer]);
  });
  return a;
}

// ---- 2: a deliberately refused START proves the whole path ------------------------------------------------
test("a run start the gateway refuses at 402 says so on the job, in the journal and on the row", async (t) => {
  const r = repo(t);
  const gw = await refusingGateway();
  t.after(() => gw.close());
  const jobs = jobsAt(r.dir, { apiServer: { url: gw.url } });
  const a = await assistantAt(t, r, jobs, gw.url);
  const row = a.queueMutate("assistant-1", "add", { title: "land the refusal sentence", detail: "", kind: "research" }, { by: "reader" }).task;

  await assert.rejects(
    () => a.startSpawn({ taskId: row.id, target: "demo", project: "demo", kind: "research", prompt: "land the refusal sentence" }, { source: "assistant" }),
    (e) => {
      assert.equal(e.code, "spawn-failed", "a start that never minted a run is a failed spawn, not a rule refusal");
      assert.match(e.message, /^the gateway refused to start this run \(HTTP 402\): /, `the thrown sentence names the refuser: ${e.message}`);
      assert.match(e.message, new RegExp(TAIL_402.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "with the gateway's own words");
      assert.doesNotMatch(e.message, /no job exists/, "never the sentence that sent the author hunting a cut bug");
      return true;
    },
  );

  // THE JOB RECORD. `jobs.create` returns the summary, and the record itself is what the page and the audit read.
  assert.equal(gw.posts.length, 1, "the run was posted once and refused");
  const [summary] = jobs.list();
  assert.ok(summary, "the refused start left a job record");
  assert.equal(summary.status, "failed");
  assert.equal(summary.refusal?.by, "gateway", "the refuser is named on the record");
  assert.equal(summary.refusal?.kind, "start");
  assert.equal(summary.refusal?.status, 402, "with its status");
  assert.equal(summary.refusal?.message, TAIL_402, "and its words, verbatim");
  assert.match(summary.error, /the gateway refused to start this run \(HTTP 402\)/, "the record's error is the sentence");
  assert.equal(summary.errorKind, null, "a refused start is not a cut failure, so the tree is still rolled back");
  assert.ok((jobs.get(summary.id)?.lines || []).some((line) => /the gateway refused to start this run/.test(String(line.text))), "and the card's console carries it");

  // THE JOURNAL, where the board assistant reads: one refusal line, no generic failure beside it.
  const refusedLines = a.journal.filter((e) => e.kind === "spawn-refused");
  assert.equal(refusedLines.length, 1, `one refusal line, not silence: ${JSON.stringify(a.journal.map((e) => e.kind))}`);
  assert.match(refusedLines[0].text, /the gateway refused to start this run \(HTTP 402\): /);
  assert.match(refusedLines[0].text, new RegExp(TAIL_402.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(a.journal.filter((e) => e.kind === "spawn-failed").length, 0, "a refused start is not a failed cut");

  // THE ROW: its cut receipt carries the same sentence, and the tree the cut made was rolled back.
  const read = readQueueFile(a.queuePathOf(a.assistantRecord("assistant-1"))).tasks.find((x) => Number(x.id) === Number(row.id));
  assert.equal(read?.cut?.refused, true, "the row carries a refused receipt");
  assert.match(String(read.cut.reason), /the gateway refused to start this run \(HTTP 402\): /, "the row says what refused it");
  assert.match(String(read.cut.reason), /rolled back/, "and that nothing was left half-cut");
  assert.deepEqual(cutTrees(r.dir), [], "no tree is left behind by a refused start");
});

// ---- 3: a 402 IN FLIGHT, through the real settle -----------------------------------------------------------
test("a 402 in flight lands on the job, the console and the completion notice", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-run-refusal-flight-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const gw = await acceptingGateway();
  t.after(() => gw.close());
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json"), apiServer: { url: gw.url }, defaultCwd: dir, jobMaxRuntimeSeconds: 60 },
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const j of jobs.jobs.values()) {
      clearTimeout(j.timer);
      clearInterval(j.poller);
      clearInterval(j.statsTimer);
      try {
        j.ctrl?.abort();
      } catch {
        /* already closed */
      }
    }
  });
  const made = await jobs.create({ prompt: "fix the push gate", thread: "wtgui-refused-402", cwd: dir, anchorCwd: false, worktree: false, origin: { kind: "assistant-spawn" }, queueRow: 1295 });
  assert.equal(made.status, "running", `the run was accepted before it was refused: ${made.error || ""}`);
  const record = jobs.jobs.get(made.id);
  // ...and then the provider refused it in flight, which is the measured run_8e2edbd9 shape.
  record.toolCallCount = 14;
  jobs.settle(record, "failed", { error: PROVIDER_402, exit_code: null });

  const summary = jobs.summary(record);
  assert.equal(summary.status, "failed");
  assert.equal(summary.refusal?.by, "provider");
  assert.equal(summary.refusal?.kind, "in-flight");
  assert.equal(summary.refusal?.status, 402);
  assert.match(summary.error, /^the provider refused this run \(HTTP 402\): This request would exceed/, `the card's error is the sentence: ${summary.error}`);
  assert.equal(
    (record.lines || []).filter((line) => /the provider refused this run \(HTTP 402\)/.test(String(line.text))).length,
    1,
    "one console line, not a duplicate of the run's own error",
  );
  assert.equal(summary.completion?.reason?.includes("the provider refused this run (HTTP 402)"), true, `the notice's reason is the sentence: ${summary.completion?.reason}`);

  // THE ROW'S OWN REQUEUE REASON, read by the queue's settle from the same summary: a failed row goes back to queued
  // with its reason, and that reason is now the refusal rather than "the run ended failed with no final message".
  const task = { id: 1295, title: "say what refused a run", state: "running", thread: "wtgui-refused-402", runId: "run_8e2edbd9e642458e84791d71812a1069", attempts: 0 };
  const settled = settleTasks([task], { jobs: [summary], isLive: () => false, at: new Date(T0) });
  const row = settled.tasks[0];
  assert.equal(row.state, "queued", "a failed run puts the row back in the queue");
  assert.match(row.reason, /the provider refused this run \(HTTP 402\): This request would exceed/, `the row's reason carries the refusal: ${row.reason}`);
  assert.doesNotMatch(row.reason, /with no final message/, "never the empty sentence the reader could not act on");
});

// ---- 4: the audit reads a refused run as refused, never "no job exists" ------------------------------------
test("a refused run the cut's own filters drop is still read as a refusal, never as a missing job", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-run-refusal-audit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const clock = { t: T0 };
  const jobs = [];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "logs", "jobs.json"), defaultCwd: dir, assistantFile: path.join(dir, "logs", "assistant.json") },
    jobs: { list: () => jobs, get: () => null, firstOfThread: () => null, busyFor: () => ({ held: false, where: null, by: [] }), push: () => null },
    getProjects: () => [{ name: "demo", path: path.join(dir, "demo"), mainBranch: "main", remote: "origin" }],
    spawner: null,
    onEvent: () => {},
    onLog: () => {},
    now: () => clock.t,
  });
  assistant.setSettings({ spawn: "auto" });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
  });

  // The measured shape: the ROW's own run started BEFORE this turn wrote the line, so it is in the turn's baseline
  // and its clock predates the line - both filters `cutRunOfSpawn` applies. It is still the run this line's row was
  // on, and it was refused at 402.
  const job = {
    id: "bea464fc",
    thread: "wtgui-refused-402-audit",
    runId: "run_8e2edbd9e642458e84791d71812a1069",
    status: "failed",
    queueRow: 1295,
    toolCallCount: 14,
    startedAt: new Date(T0 - 3 * 60_000).toISOString(),
    endedAt: new Date(T0 - 2 * 60_000).toISOString(),
    refusal: {
      by: "provider",
      kind: "in-flight",
      status: 402,
      message: TAIL_402,
      sentence: `the provider refused this run (HTTP 402): ${TAIL_402} The run had started and made 14 tool calls before it was refused.`,
      at: new Date(T0 - 2 * 60_000).toISOString(),
    },
    error: "the provider refused this run (HTTP 402): " + TAIL_402,
  };
  jobs.push(job);

  const turn = "turn-refused-402";
  assistant.commandAudit.journal({
    assistantId: "assistant-1",
    thread: ASSISTANT_THREAD,
    runId: "run-audit",
    turn,
    verb: "spawn",
    raw: "SPAWN ROW 1295 demo | land the refusal sentence",
    parsed: { target: "demo", existing: false, from: null, phrase: null, kind: "implementation", taskId: null, rowId: 1295, prompt: "land the refusal sentence", promptChars: 25 },
    at: new Date(T0 + 60_000).toISOString(),
    lineIndex: 0,
    occurrence: 0,
    baseline: { jobIds: [job.id] },
    state: "pending",
  });
  assistant.reconcileCommandAudit({ id: turn, thread: ASSISTANT_THREAD });
  const [entry] = assistant.commandAudit.forTurn(turn);
  assert.equal(entry.state, "refused", `the audit reads a refusal, not a lost line: ${entry.state} / ${entry.showed}`);
  assert.match(String(entry.showed), /the provider refused this run \(HTTP 402\): /, "with the refusal's own sentence");
  assert.match(String(entry.showed), /would exceed your available credits/, "and the provider's own words");
  assert.doesNotMatch(String(entry.showed), /no job exists/, "never the sentence that sent the author hunting a cut bug");
  assert.equal(assistant.alerts.filter((a) => a.rule === "command-missing").length, 0, "and no MISSING card is raised");
});

// ---- 5: a broken cut still refuses by name ----------------------------------------------------------------
test("a broken cut keeps git's own words on the job record, and is never read as a provider refusal", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-run-refusal-broken-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=Refusal Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Refusal Fixture");
  git("config", "user.email", EMAIL);
  git("config", "commit.gpgsign", "false");
  writeFileSync(path.join(dir, "seed.txt"), "the base's work\n");
  git("add", "-A");
  git("commit", "-qm", "the base's work");
  writeFileSync(path.join(dir, ".worktrees"), "not a directory\n");
  git("branch", "20261219_0900_TASK-1295_runRefusal");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));

  const jobs = new Jobs({
    config: { apiServer: { url: "http://127.0.0.1:1" }, jobsFile: path.join(dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 60, defaultCwd: dir },
    onEvent: () => {},
    onLog: () => {},
  });
  const out = await jobs.create({ prompt: "land the refusal sentence", thread: "t-broken-cut", project: "demo", mainBranch: "main", turnoverBranch: "20261219_0900_TASK-1295_runRefusal", kind: "implementation" });
  assert.equal(out.status, "failed");
  assert.equal(out.errorKind, ERROR_KIND_WORKTREE, "the record says the filesystem is what failed");
  assert.match(out.error, /could not create a worktree in /, `git's own words are kept: ${out.error}`);
  assert.match(out.error, /could not create leading directories|Not a directory/, "the failure git raised is in the message");
  assert.equal(out.refusal, null, "a broken cut is not a refusal by a provider");
  assert.equal(refusalSentenceOf(out), null, "and no reader will print a refusal sentence for it");
  assert.doesNotMatch(String(out.error), /the provider refused this run/, "the refusal sentence is never put on a cut's failure");
});
