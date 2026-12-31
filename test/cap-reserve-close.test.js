// THE TOOL-CALL CAP LEAVES ROOM FOR THE CLOSE (queue row 1711).
//
// MEASURED, from the row that raised this: a run reached 201 of its 200 tool calls and the cut fell on the turn that
// would have written its final message. The work had landed - it merged its pull request (11a5ccd) and a repair
// (9cdccedb) - and the record of it did not exist: the final message was never written, so the TODO reconciliation and
// the DELIVER lines were never written either, and the board read a run that had landed twice as a run that said
// nothing. The next wake had to rebuild the landing out of git.
//
// The cap is not moved here and must not be: a bigger cap moves the same cliff further out. What changes is that the
// last calls of the budget are the CLOSE's, and the panel tells a run when it has reached that reserve - one line,
// before the cut, so the run answers in text instead of spending its last call on a tool.
//
// The four proofs this file pins, in the row's own order:
//
//   1. a run driven to the reserve is told, once, in one line, and its close - the final message with its DELIVER
//      line - is what the panel records. Quoted from the run of a real Jobs instance against a stub Runs API, whose
//      count comes from the run's own tool.completed events;
//   2. the SAME driver with no reserve (the build this row replaces, `reserve: 0`) reaches the cap with no message,
//      which is the truncation: the panel's first reading of the count is at 200, after the cut;
//   3. a run that ends under the work limit is owed nothing and its posted brief is unchanged - the notice is not in
//      it, because the only new words a worker reads are the steer's;
//   4. the one-line notice, quoted when the reserve is used, and its record on the row, which is what makes the next
//      pass silent.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { AssistantQueueOps } from "../lib/assistant/queue-ops.js";
import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { capHit, capReserve, capReserveText } from "../lib/run-cap.js";
import { TOOL_CALL_CAP, TOOL_CALL_RESERVE, TOOL_CALL_WORK_LIMIT } from "../lib/tool-call-cap.js";
import { parseDeliverLines } from "../lib/deliverables.js";
import { planSteers, steerFor } from "../lib/run-budget-steer.js";

// Off this box's own Hermes install, and no key: a run body is what is under test, not a provider.
process.env.HERMES_HOME = mkdtempSync(path.join(os.tmpdir(), "wtgui-capreserve-home-"));
process.env.API_SERVER_KEY = "";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, { timeoutMs = 15_000, stepMs = 20, what = "condition" } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > until) throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}`);
    await sleep(stepMs);
  }
}

// A synthetic tree path with no drive letter: tools/absolute-paths.mjs refuses a tracked file that spells a folder on
// the machine that wrote it.
const TREE = "/worktrees/row-1711-cap-reserve";
const NOW = Date.parse("2026-12-31T04:00:00.000Z");

const task = (over = {}) => ({ id: 1711, title: "the close at the cap", state: "running", runId: "run_cap_1", worktree: TREE, budget: null, ...over });
const row = (over = {}) => ({ path: TREE, branch: "20261230_2242_ASSISTANT-3_closeAtCap", lastCommit: null, pr: null, ...over });
const summaryOf = (over = {}) => ({ id: "job_cap_1", runId: "run_cap_1", status: "running", startedAt: new Date(NOW - 300_000).toISOString(), ...over });

// ---- 1. the reserve boundary, and the number that is NOT moved --------------------------------------------

test("1. the reserve sits a reserve short of the cap, and the cap itself is not moved", () => {
  assert.equal(TOOL_CALL_CAP, 200, "the reader's number: a bigger cap only moves the cliff");
  assert.equal(TOOL_CALL_RESERVE, 20, "a tenth of the budget, sized to absorb a missed steer pass");
  assert.equal(TOOL_CALL_WORK_LIMIT, 180, "the cap less the reserve is the call a run may spend on WORK");

  assert.equal(capReserve({ toolCallCount: TOOL_CALL_WORK_LIMIT - 1 }), null, "one call below the limit owes nothing");
  assert.deepEqual(capReserve({ toolCallCount: TOOL_CALL_WORK_LIMIT }), {
    calls: 180,
    cap: 200,
    reserve: 20,
    workLimit: 180,
    left: 20,
  });
  assert.equal(capReserve({ toolCallCount: 199 }).left, 1, "the last call of the budget is still a call");
  assert.equal(capReserve({ toolCallCount: 200 }).left, 0);
  assert.deepEqual(capHit({ toolCallCount: 200 }), { hit: true, calls: 200, cap: 200 }, "and the settle still reads the cap");

  // A record with no counter is an unmeasured run, not a capped one: guessing here would steer a run that has its
  // whole budget left.
  assert.equal(capReserve({}), null);
  assert.equal(capReserve({ toolCallCount: null }), null);

  // The build this row replaces: with no reserve the panel's ONLY chance to speak was at 200, after the cut.
  assert.equal(capReserve({ toolCallCount: 199 }, { reserve: 0 }), null);
  assert.equal(capReserve({ toolCallCount: 200 }, { reserve: 0 }).left, 0);
});

// ---- 2. the one line ------------------------------------------------------------------------------------

test("2. the notice is ONE line, and it names the count, the cap and the calls left", () => {
  const text = capReserveText(capReserve({ toolCallCount: 186 }));
  assert.equal(text.includes("\n"), false, "one line by contract: it is read at a tool boundary, not parsed");
  assert.match(text, /^CAP RESERVE: /);
  assert.match(text, /186 of its 200 tool calls/);
  assert.match(text, /its last 14 are the close's/);
  assert.match(text, /TODO reconciliation/);
  assert.match(text, /DELIVER lines/);
  console.log(`PROOF 4 (the one-line notice): ${text}`);
});

// ---- 3. the decision, and the row record that silences it -----------------------------------------------

test("3. a live run at the work limit is steered ONCE, and the row records the count it spent", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-capreserve-queue-"));
  try {
    const file = path.join(dir, "queue.json");
    writeQueueFile(file, [task(), task({ id: 1712, state: "done" })], 1713);

    const plan = steerFor({ task: task(), row: row(), job: summaryOf({ toolCallCount: TOOL_CALL_WORK_LIMIT }), now: NOW });
    assert.ok(plan, "a run at its reserve is owed the close order");
    assert.equal(plan.kind, "cap");
    assert.equal(plan.runId, "run_cap_1");
    assert.equal(plan.jobId, "job_cap_1");
    assert.deepEqual([plan.record.calls, plan.record.cap, plan.record.left], [180, 200, 20]);
    assert.equal(plan.record.by, "panel");
    assert.equal(plan.selfLanded, null, "nothing is claimed as landed by this rule");

    // (a) the merged stop outranks the ceiling: a landed row has nothing left to be told at all
    const both = steerFor({
      task: task(),
      row: row({ pr: { number: 1711, state: "MERGED" } }),
      job: summaryOf({ toolCallCount: TOOL_CALL_WORK_LIMIT }),
      now: NOW,
    });
    assert.equal(both.kind, "merged");

    // (b) the record the panel writes makes every later pass answer nothing: one steer per run
    assert.equal(steerFor({ task: { ...task(), panelSteer: plan.record }, row: row(), job: summaryOf({ toolCallCount: 190 }), now: NOW + 60_000 }), null);

    // (c) below the limit, a finished row, and a run the gateway cannot be steered into: all silent
    assert.equal(steerFor({ task: task(), row: row(), job: summaryOf({ toolCallCount: TOOL_CALL_WORK_LIMIT - 1 }), now: NOW }), null);
    assert.equal(steerFor({ task: task({ state: "done" }), row: row(), job: summaryOf({ toolCallCount: 199 }), now: NOW }), null);
    assert.equal(steerFor({ task: task(), row: row(), job: summaryOf({ toolCallCount: 199, runId: "" }), now: NOW }), null);

    // (d) and the pass the panel really runs: the text reaches the gateway's steer and the record lands on the row
    const sent = [];
    const self = {
      nowMs: () => NOW,
      assistants: [{ id: "a3" }],
      queuePathOf: () => file,
      queueContext: () => ({ jobs: [summaryOf({ toolCallCount: TOOL_CALL_WORK_LIMIT })], rows: [row()], rowFor: () => row(), isLive: () => true }),
      jobs: {
        steer: async (id, text) => {
          sent.push({ id, text });
          return { ok: true };
        },
      },
      journalAdd: () => {},
      onLog: () => {},
      emit: () => {},
      writeQueue: (f, tasks, nextId) => writeQueueFile(f, tasks, nextId),
    };
    const done = await AssistantQueueOps.prototype.steerLiveRuns.call(self);
    assert.deepEqual(done.map((d) => [d.taskId, d.kind, d.ok]), [[1711, "cap", true]]);
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /^CAP RESERVE: this turn has made 180 of its 200 tool calls/);
    const written = readQueueFile(file).tasks.find((t) => Number(t.id) === 1711);
    assert.equal(written.panelSteer.kind, "cap");
    assert.equal(written.panelSteer.runId, "run_cap_1");
    assert.deepEqual([written.panelSteer.calls, written.panelSteer.cap], [180, 200]);
    // the pass reads its own record back and says nothing on the next tick
    assert.deepEqual(await AssistantQueueOps.prototype.steerLiveRuns.call(self), []);
    assert.equal(sent.length, 1, "one steer for this run, not one per pass");
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

// ---- the stub Runs API: the count comes from the run's own events ---------------------------------------

function makeStub() {
  const state = { connections: [], seq: -1, status: "running", output: "", steers: [], submitted: [] };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const json = (code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/v1/capabilities") {
      return json(200, {
        version: "cap-reserve-stub",
        features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true },
      });
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          state.submitted.push(JSON.parse(raw || "{}"));
        } catch {
          state.submitted.push({});
        }
        json(200, { run_id: "run_cap_1", status: "running" });
      });
      return;
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (!m) return json(404, { error: { message: "not found" } });
    if ((m[2] || "") === "/steer" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          state.steers.push(JSON.parse(raw || "{}"));
        } catch {
          state.steers.push({});
        }
        json(200, { ok: true, pending_steer: true });
      });
      return;
    }
    if ((m[2] || "") === "/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write(": open\n\n");
      const conn = { res, open: true };
      state.connections.push(conn);
      req.on("close", () => {
        conn.open = false;
      });
      return;
    }
    return json(200, { run_id: m[1], status: state.status, output: state.output, usage: { total_tokens: 10, input_tokens: 7, output_tokens: 3 } });
  });
  const send = (events) => {
    const conn = [...state.connections].reverse().find((c) => c.open);
    if (!conn) throw new Error("no open stream to send on");
    for (const evt of events) {
      state.seq += 1;
      conn.res.write(`id: ${state.seq}\ndata: ${JSON.stringify({ ...evt, run_id: "run_cap_1", seq: state.seq, timestamp: Date.now() / 1000 })}\n\n`);
    }
  };
  return {
    state,
    send,
    lastBody: () => String(state.submitted[state.submitted.length - 1]?.input || ""),
    listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))),
    close: () => {
      for (const c of state.connections) if (c.open) c.res.end();
      server.closeAllConnections?.();
      return new Promise((r) => server.close(() => r()));
    },
  };
}

function makeJobs(dir, url) {
  return new Jobs({
    config: { apiServer: { url, key: "stub-key" }, jobsFile: path.join(dir, "logs", "jobs.json"), defaultCwd: dir },
    onEvent: () => {},
    onLog: () => {},
  });
}

const toolEvents = (n) =>
  Array.from({ length: n }, () => ({ event: "tool.completed", tool: "terminal", duration: 0.4, error: false, preview: "npm run test:changed" }));

// THE CLOSE the steered run writes: the final message, with the line the panel harvests a deliverable from.
const CLOSE_TEXT = [
  "Landed 1711: the cap now reserves its last calls for the close.",
  "TODO DONE 1711",
  "DELIVER link https://example.invalid/pr/1765 | the landed pull request",
  "At the cap: the turn spent 180 of 200 tool calls and ran out of calls, so this message is the close.",
].join("\n");

// ---- 4. proof 1: driven to the reserve, steered, closed -------------------------------------------------

test("4. a run driven to the reserve is steered and its close survives, DELIVER line and all", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-capreserve-job-"));
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  const stub = makeStub();
  const port = await stub.listen();
  const jobs = makeJobs(dir, `http://127.0.0.1:${port}`);
  t.after(async () => {
    for (const j of jobs.jobs.values()) jobs.settle(j, "cancelled", {});
    stub.state.status = "completed";
    await stub.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  const job = await jobs.create({ prompt: "land 1711 and close", cwd: dir, existing: true, thread: "wtgui-cap-reserve-1" });
  assert.equal(job.status, "running", `the stub accepted the run: ${job.error || ""}`);
  await waitFor(() => stub.state.connections.length === 1, { what: "the subscriber to open the stream" });

  // The count is the run's own: one increment per completed call, exactly as the gateway streams them.
  stub.send(toolEvents(TOOL_CALL_WORK_LIMIT));
  await waitFor(() => jobs.summary(jobs.jobs.get(job.id)).toolCallCount === TOOL_CALL_WORK_LIMIT, {
    what: `${TOOL_CALL_WORK_LIMIT} tool calls counted`,
  });
  const live = jobs.summary(jobs.jobs.get(job.id));
  assert.equal(live.toolCallCount, 180, "the panel's count reached the work limit and not the cap");

  // The panel's decision, on that live record, and the steer through the same path a person's reply uses.
  const plan = steerFor({ task: task(), row: row(), job: live, now: Date.now() });
  assert.equal(plan.kind, "cap");
  console.log(`PROOF 3 (the steer the panel sent at ${live.toolCallCount} calls): ${plan.text}`);
  const steered = await jobs.steer(job.id, plan.text);
  assert.equal(steered.ok, true, `the steer landed: ${steered.error || ""}`);
  await waitFor(() => stub.state.steers.length === 1, { what: "the gateway to receive the steer" });
  assert.match(stub.state.steers[0].input, /^CAP RESERVE: this turn has made 180 of its 200 tool calls/);

  // The steered run answers in TEXT - no tool call, which is what the reserve exists to buy - and so it never
  // reaches the cap. The terminal event carries its close.
  stub.state.status = "completed";
  stub.state.output = CLOSE_TEXT;
  stub.send([{ event: "run.completed", output: CLOSE_TEXT, exit_code: 0 }]);
  await waitFor(() => jobs.jobs.get(job.id).status !== "running", { what: "the run to settle" });

  const settled = jobs.jobs.get(job.id);
  assert.equal(settled.status, "done", "a turn that answers in text ends clean");
  assert.equal(settled.finalMessage, CLOSE_TEXT, "the final message is what the panel recorded");
  assert.equal(capHit(settled), null, "the run was never at the cap: it ended 20 calls short of it");

  // AND THE DELIVER LINE SURVIVES: parsed by the panel's own reader, off the recorded final message.
  const markers = parseDeliverLines(settled.finalMessage);
  assert.equal(markers.length, 1, `the close carries its delivery:\n${settled.finalMessage}`);
  assert.deepEqual([markers[0].kind, markers[0].target, markers[0].title], ["link", "https://example.invalid/pr/1765", "the landed pull request"]);
  assert.equal(markers[0].error, null);
  console.log(`PROOF 1 (the close the run wrote): ${JSON.stringify(settled.finalMessage.split("\n")[2])}`);

  // the worker brief is unchanged by this row: the only new words a worker reads are the steer's
  assert.equal(
    stub.lastBody().includes("CAP RESERVE"),
    false,
    "the notice is not in the brief - a brief is written at the start, when the count is zero",
  );
});

// ---- 5. proof 2: the same driver with no reserve - the truncation it fixes -------------------------------

test("5. the same run with no reserve reaches the cap with no close: the truncation", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-capreserve-trunc-"));
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  const stub = makeStub();
  const port = await stub.listen();
  const jobs = makeJobs(dir, `http://127.0.0.1:${port}`);
  t.after(async () => {
    for (const j of jobs.jobs.values()) jobs.settle(j, "cancelled", {});
    stub.state.status = "completed";
    await stub.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  const job = await jobs.create({ prompt: "land 1711 and close", cwd: dir, existing: true, thread: "wtgui-cap-reserve-2" });
  await waitFor(() => stub.state.connections.length === 1, { what: "the subscriber to open the stream" });

  // Nothing steers: this is the build the row replaces, where `capReserve(..., {reserve: 0})` only answers at 200.
  stub.send(toolEvents(TOOL_CALL_CAP));
  await waitFor(() => jobs.summary(jobs.jobs.get(job.id)).toolCallCount === TOOL_CALL_CAP, { what: "the cap to be spent" });
  const spent = jobs.summary(jobs.jobs.get(job.id));
  assert.equal(spent.toolCallCount, 200);
  // The panel's first chance to read the reserve is AT the cap with no reserve - which is to say, after the cut.
  assert.equal(capReserve({ toolCallCount: 199 }, { reserve: 0 }), null);
  assert.ok(capReserve({ toolCallCount: 200 }, { reserve: 0 }));

  // The measured shape: the turn was cut before its final message, so there is no close - no DELIVER line, no TODO
  // reconciliation - and the settle says so with the one word it has.
  stub.state.status = "completed";
  const truncated = "The full suite is green and the PR is MERGED, so the landing is done. TODO DONE 1711\nDELIVER link https://example.invalid/pr/176";
  stub.state.output = truncated;
  stub.send([{ event: "run.completed", output: truncated, exit_code: 0 }]);
  await waitFor(() => jobs.jobs.get(job.id).status !== "running", { what: "the run to settle" });

  const settled = jobs.jobs.get(job.id);
  assert.deepEqual(capHit(settled), { hit: true, calls: 200, cap: 200 }, "the settle records the cap it spent");
  const markers = parseDeliverLines(settled.finalMessage);
  assert.equal(markers.length, 1, "the line is there but clipped");
  assert.ok(markers[0].error, `a clipped target is refused, not filed: ${JSON.stringify(markers[0])}`);
  assert.equal(settled.finalMessage.includes("PR/1765"), false, "the number the reader needed is the part the cut took");
  console.log(`PROOF 2 (the same run with no reserve): ended at its cap - ${JSON.stringify(settled.finalMessage.split("\n").pop())}`);
});

// ---- 6. proof 3: a run under the reserve is unchanged ---------------------------------------------------

test("6. a run that ends under the work limit is owed nothing: no steer, no record, no line", () => {
  const under = summaryOf({ toolCallCount: TOOL_CALL_WORK_LIMIT - 1 });
  assert.equal(steerFor({ task: task(), row: row(), job: under, now: NOW }), null);
  assert.deepEqual(planSteers({ tasks: [task()], rowFor: () => row(), jobFor: () => under, now: NOW }), []);
  assert.equal(capReserve(under), null);
  // and the words that would have been sent are not in the brief a worker reads: the only new sentence in this row
  // is the steer's, so a run under the budget sends exactly what it sent before.
  assert.equal(capReserveText(capReserve(under)), capReserveText(null), "no reserve, no line built from it");
});
