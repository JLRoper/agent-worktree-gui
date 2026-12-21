// THE STEER LINE, DRIVEN AGAINST A GATEWAY THAT ANSWERS LIKE THE REAL ONE (queue row 1332).
//
// The row's acceptance is three facts, and each has a test here:
//
//   1. a steer of a LIVE run reads DELIVERED back - and DELIVERED is read from the run, not from the 200 the POST
//      answered (the same pass condition test/gateway-door-exercise.test.js uses: `accepted: true` is not delivery);
//   2. a steer of a SETTLED run is refused BY NAME, with the remedy in the sentence, and NOTHING is sent - no TO, no
//      second run, no request at all;
//   3. the tree's live-run count is the same before and after a steer, which is the defect the row exists to close.
//
// The fixture's shapes are copied from the gateway this panel actually talks to
// (gateway/platforms/api_server_runs.py `_handle_steer_run`): a POST to `/v1/runs/{id}/steer` answers
// `{object:"hermes.run.steer", run_id, accepted:true}`, and a steer the turn never reached comes back as
// `pending_steer` on the run itself. The LAST test is the one that needs the real gateway, and it runs only when the
// reader asks for it (`WAG_STEER_LIVE_GATEWAY=1`), because it starts an actual model turn:
//
//   WAG_STEER_LIVE_GATEWAY=1 node --test test/assistant-steer-live-run.test.js
//
// It proves the same two outcomes against the live gateway - DELIVERED on a run that is going, and the by-name refusal
// on the one that has settled - and it names the run ids it used, which is what the row asked for: the endpoint is the
// whole point, so the endpoint is the thing that is exercised.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs, isLiveJobStatus } from "../lib/jobs.js";
import { steerLiveRun, steerMarkerText, STEER_DELIVERED, STEER_PENDING, STEER_REMEDY } from "../lib/assistant/steer.js";
import { QUEUE_PATH, createQueueRoutes } from "../routes/assistant-queue.js";

const BASE = "http://gateway.test:8642";
const KEY = "panel-key";

const answer = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

// A gateway with the runs API's own shapes: a POST /v1/runs mints a run, GET /v1/runs/{id} answers the run (with
// `pending_steer` when the turn never reached the text), and POST /v1/runs/{id}/steer accepts while the run is
// running and answers 409 `run_not_accepting_steer` after it ends - exactly what the real build does.
function fakeGateway() {
  const calls = [];
  const runs = new Map();
  const state = { steerPending: false, status: "running" };
  let seq = 0;
  const handler = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || "GET").toUpperCase();
    calls.push({ url: u, method, body: init.body ? String(init.body) : null, auth: String((init.headers || {}).Authorization || "") });
    if (u === `${BASE}/v1/runs` && method === "POST") {
      const id = `run_${++seq}`;
      runs.set(id, { status: state.status, pendingSteer: null });
      return answer({ run_id: id });
    }
    const mine = new RegExp(`^${BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/v1/runs/([^/]+)(/.*)?$`).exec(u);
    if (mine) {
      const run = runs.get(mine[1]);
      const rest = mine[2] || "";
      if (!run) return answer({ error: { code: "run_not_found" } }, 404);
      if (rest === "" && method === "GET") {
        return answer({ run_id: mine[1], status: run.status, ...(run.pendingSteer ? { pending_steer: run.pendingSteer } : {}) });
      }
      if (rest === "/steer" && method === "POST") {
        if (run.status !== "running") return answer({ error: { code: "run_not_accepting_steer", message: "Run is not currently accepting steer input" } }, 409);
        const body = JSON.parse(String(init.body || "{}"));
        // The real gateway queues the text against the run: a turn that ends before reading it hands it back as
        // `pending_steer`, which is the ONLY evidence of PENDING this panel can have.
        run.pendingSteer = state.steerPending ? String(body.input || "") : null;
        if (!state.steerPending) run.status = "running";
        return answer({ object: "hermes.run.steer", run_id: mine[1], accepted: true });
      }
      if (rest === "/events" && method === "GET") return answer({ error: "no stream" }, 404);
      return answer({ ok: true });
    }
    return answer({ ok: true });
  };
  return { calls, handler, state, runs };
}

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-steer-"));
  const gateway = fakeGateway();
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json"), apiServer: { url: BASE, key: KEY }, jobMaxRuntimeSeconds: 7200, defaultCwd: dir },
    onEvent: () => {},
    onLog: () => {},
    children: { killScope: () => 0 },
  });
  const real = globalThis.fetch;
  globalThis.fetch = gateway.handler;
  t.after(async () => {
    globalThis.fetch = real;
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
    clearInterval(jobs.titleSweep);
    clearInterval(jobs.approvalSweep);
    clearInterval(jobs.approvalReconcile);
    await rm(dir, { recursive: true, force: true });
  });
  return { jobs, gateway, dir };
}

// A run on the gateway, and the card it made - the same path the panel takes when an agent is started, so the run id
// the steer resolves is the one the gateway minted.
async function liveRun(t) {
  const p = await panel(t);
  const made = await p.jobs.create({ prompt: "hold the tree while this steer arrives", cwd: p.dir, anchorCwd: false, worktree: false });
  assert.equal(made.status, "running", `the run was accepted: ${made.error || ""}`);
  const record = p.jobs.get(made.id);
  clearInterval(record.poller);
  await new Promise((r) => setTimeout(r, 30)); // let the fire-and-forget stream attempt land
  const live = () => [...p.jobs.jobs.values()].filter((j) => isLiveJobStatus(j.status));
  return { ...p, record, runId: record.runId, live };
}

test("a steer of a live run reads DELIVERED back from the gateway, from the run and not from the 200", async (t) => {
  const { jobs, gateway, record, runId, live } = await liveRun(t);
  gateway.calls.length = 0;

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "stop editing lib/jobs.js and revert that hunk", by: "assistant-3" });

  assert.equal(out.ok, true, out.error || "");
  assert.equal(out.outcome, STEER_DELIVERED);
  assert.equal(out.delivered, true);
  assert.equal(out.runId, runId, "the steer addressed this run");
  assert.equal(out.endpoint, `/v1/runs/${runId}/steer`, "and it says which endpoint it used");

  const posts = gateway.calls.filter((c) => c.method === "POST" && c.url.endsWith("/steer"));
  assert.equal(posts.length, 1, "one steer, one POST");
  assert.equal(posts[0].url, `${BASE}/v1/runs/${runId}/steer`, "the POST went to the run's own steer door");
  assert.equal(posts[0].auth, `Bearer ${KEY}`, "with the panel's key");
  const sent = JSON.parse(posts[0].body).input;
  assert.match(sent, /^Steer from assistant-3: stop editing lib\/jobs\.js/, `the run receives an ordinary message with who sent it: ${sent}`);
  // THE PASS CONDITION: the run was read back through the same door, and it says it is still going.
  const reads = gateway.calls.filter((c) => c.method === "GET" && c.url === `${BASE}/v1/runs/${runId}`);
  assert.equal(reads.length, 1, "the run was read back exactly once");
  assert.equal(out.runStatus, "running");

  // The card's marker: the line the page's chip is drawn from, in the shape `public/board/conversation.js` parses.
  const marker = (record.lines || []).map((l) => String(l.text || "")).find((text) => text.startsWith("\u21e2 steered by "));
  assert.ok(marker, "the job's console carries the steer marker");
  assert.match(marker, /^\u21e2 steered by assistant-3: DELIVERED\b/, marker);
  assert.equal(steerMarkerText({ by: "assistant-3", outcome: STEER_DELIVERED, detail: "the run takes it at its next tool boundary" }), "\u21e2 steered by assistant-3: DELIVERED - the run takes it at its next tool boundary");
});

test("a steer the run never reached comes back PENDING, and the row says it did NOT reach the worker", async (t) => {
  const { jobs, gateway, record } = await liveRun(t);
  gateway.state.steerPending = true; // the turn ends first and hands the text back, as the real gateway does
  gateway.calls.length = 0;

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "change course before you commit", by: "assistant-3" });

  assert.equal(out.ok, true, out.error || "");
  assert.equal(out.outcome, STEER_PENDING, "the gateway handed the text back, so it did NOT land");
  assert.equal(out.delivered, false, "a pending steer is never reported as delivered");
  assert.equal(out.pending, true);
  assert.match(out.note, /did NOT reach the worker/, out.note);
  assert.match(out.note, /send a TO for a new run, or carry the text into this row by hand/i);
  const marker = (record.lines || []).map((l) => String(l.text || "")).find((text) => text.startsWith("\u21e2 steered by "));
  assert.match(String(marker), /^\u21e2 steered by assistant-3: PENDING\b/, String(marker));
});

test("a steer of a settled run is refused by name, with the remedy, and nothing is sent", async (t) => {
  const { jobs, gateway, record } = await liveRun(t);
  // The run ends: the card is settled and its thread has no live job any more.
  record.status = "done";
  record.endedAt = new Date().toISOString();
  gateway.calls.length = 0;

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "one more thing", by: "assistant-3" });

  assert.equal(out.ok, false, "a settled run cannot be steered");
  assert.equal(out.code, "steer-not-live");
  assert.match(out.error, /^STEER /, out.error);
  assert.ok(out.error.includes(record.thread), "the refusal names the thread it was written for");
  assert.match(out.error, /it is not live \(done\)/, out.error);
  assert.ok(out.error.includes(STEER_REMEDY), `the refusal names the remedy verbatim: ${out.error}`);
  assert.equal(gateway.calls.length, 0, "no request of any kind: no steer, no TO, no second run");

  // The exact sentence, so a later edit that softens it fails here rather than in a reader's head.
  assert.equal(
    out.error,
    `STEER ${record.thread}: it is not live (done), so there is no run to steer; ${STEER_REMEDY}.`,
  );
});

test("a live job that carries no run id is refused by name, and nothing is sent", async (t) => {
  const { jobs, gateway, record } = await liveRun(t);
  record.runId = null;
  gateway.calls.length = 0;

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "one more thing", by: "assistant-3" });

  assert.equal(out.ok, false);
  assert.equal(out.code, "steer-no-run-id");
  assert.match(out.error, /carries no run id/, out.error);
  assert.ok(out.error.includes(STEER_REMEDY), out.error);
  assert.equal(gateway.calls.length, 0, "there is no run to address, so no request was made");
});

test("a steer never creates a second job on the tree: the live-run count is the same before and after", async (t) => {
  const { jobs, gateway, record, live } = await liveRun(t);
  const before = live();
  assert.equal(before.length, 1, "one live run to begin with");
  const treeBefore = record.worktreePath || record.cwd;
  gateway.calls.length = 0;

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "keep going, land it by PR", by: "assistant-3", rowId: 1332 });

  assert.equal(out.ok, true, out.error || "");
  const after = live();
  assert.equal(after.length, before.length, `the steer started no run (${after.map((j) => `${j.id} ${j.status}`).join(", ")})`);
  assert.deepEqual(after.map((j) => j.id), before.map((j) => j.id), "the same job, not a replacement");
  assert.equal(record.worktreePath || record.cwd, treeBefore, "and the same tree");
  assert.equal(gateway.calls.filter((c) => c.method === "POST" && c.url === `${BASE}/v1/runs`).length, 0, "no run was POSTed");
  assert.equal(jobs.list().length, 1, "the store holds exactly the one job it started with");
});

// THE DOOR THE BOARD AND A SCRIPT ACTUALLY CALL: POST /api/assistant/queue {action:"steer"}. Driven with the same
// stubs routes/assistant-queue.js documents (sendJson/readBody/authorised), over a real Jobs and the fake gateway, so
// the status code, the wire shape and the row note are proved rather than described.
test("POST /api/assistant/queue action=steer answers DELIVERED and appends the outcome to the row it names", async (t) => {
  const { jobs, record, gateway } = await liveRun(t);
  gateway.calls.length = 0;
  const said = [];
  const mutations = [];
  const assistant = {
    jobs,
    state: () => ({ ok: true }),
    queueMutate: (owner, action, payload, opts) => {
      mutations.push({ owner, action, payload, opts });
      return { ok: true, action, task: { id: payload.id } };
    },
  };
  const routes = createQueueRoutes({
    assistant,
    config: { token: "panel-token" },
    sendJson: (res, code, body) => said.push({ code, body }),
    readBody: async () => ({ action: "steer", thread: record.thread, text: "land it by PR", by: "assistant-3", rowId: 1332 }),
    authorised: () => true,
  });
  const req = { method: "POST", url: `${QUEUE_PATH}?assistantId=assistant-3` };
  const handled = await routes(req, {}, QUEUE_PATH, new URL(`http://127.0.0.1${QUEUE_PATH}?assistantId=assistant-3`));

  assert.equal(handled, true, "the queue prefix handled it");
  assert.equal(said.length, 1);
  assert.equal(said[0].code, 200, JSON.stringify(said[0].body));
  assert.equal(said[0].body.outcome, STEER_DELIVERED);
  assert.equal(said[0].body.action, "steer");
  assert.equal(said[0].body.endpoint, `/v1/runs/${record.runId}/steer`);
  assert.equal(mutations.length, 1, "the row that asked for the run was written");
  assert.equal(mutations[0].action, "note");
  assert.equal(mutations[0].payload.id, 1332);
  assert.equal(mutations[0].payload.append, true);
  assert.match(mutations[0].payload.detail, /steer DELIVERED/);
});

test("POST /api/assistant/queue action=steer answers a settled run with 409 and its own sentence", async (t) => {
  const { jobs, record, gateway } = await liveRun(t);
  record.status = "done";
  gateway.calls.length = 0;
  const said = [];
  const routes = createQueueRoutes({
    assistant: { jobs, state: () => ({}), queueMutate: () => ({ ok: true }) },
    config: { token: "panel-token" },
    sendJson: (res, code, body) => said.push({ code, body }),
    readBody: async () => ({ action: "steer", thread: record.thread, text: "one more thing" }),
    authorised: () => true,
  });
  const req = { method: "POST", url: QUEUE_PATH };
  const handled = await routes(req, {}, QUEUE_PATH, new URL(`http://127.0.0.1${QUEUE_PATH}`));

  assert.equal(handled, true);
  assert.equal(said[0].code, 409, "a live thread with no run to steer is a conflict, not a missing route");
  assert.equal(said[0].body.ok, false);
  assert.equal(said[0].body.reason, "steer-not-live");
  assert.match(said[0].body.error, /^STEER /, said[0].body.error);
  assert.ok(said[0].body.error.includes(STEER_REMEDY), said[0].body.error);
  assert.equal(gateway.calls.length, 0, "nothing was sent and no run was started");
});

// THE LIVE GATEWAY. Opt-in, because it spends a real model turn: `WAG_STEER_LIVE_GATEWAY=1`. It reads the gateway the
// panel itself would use (`apiServer.url`, or the listener on this box) and the same `.env` key, starts one short run
// with a command that keeps it going, steers it while it is running, and then steers the SAME run after it has settled.
// Both answers are asserted from the gateway's own record: DELIVERED from a read of the run, the refusal from the
// panel's own sentence. Nothing here is mocked.
const LIVE = String(process.env.WAG_STEER_LIVE_GATEWAY || "") === "1";

test("LIVE GATEWAY: a running run takes the steer (DELIVERED) and the same run, settled, is refused by name", { skip: LIVE ? false : "set WAG_STEER_LIVE_GATEWAY=1 to spend one real turn" }, async (t) => {
  const hermesHome = process.env.HERMES_HOME || path.join(os.homedir(), ".hermes");
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-steer-live-"));
  const jobsFile = path.join(dir, "jobs.json");
  const jobs = new Jobs({
    config: { jobsFile, jobMaxRuntimeSeconds: 900, defaultCwd: dir, apiServer: { url: process.env.WAG_GATEWAY_URL || "http://127.0.0.1:8642" } },
    onEvent: () => {},
    onLog: () => {},
    children: { killScope: () => 0 },
  });
  t.after(async () => {
    for (const j of jobs.jobs.values()) {
      clearTimeout(j.timer);
      clearInterval(j.poller);
      clearInterval(j.statsTimer);
      try {
        await jobs.stop(j.id);
      } catch {
        /* already gone */
      }
    }
    clearInterval(jobs.titleSweep);
    clearInterval(jobs.approvalSweep);
    clearInterval(jobs.approvalReconcile);
    await rm(dir, { recursive: true, force: true });
  });
  assert.ok(hermesHome, "a Hermes home to read the gateway key from");

  const made = await jobs.create({
    prompt: "Use your terminal tool to run `sleep 45` once. Then reply with the single word PONG and stop. Do not run anything else.",
    cwd: dir,
    anchorCwd: false,
    worktree: false,
  });
  assert.equal(made.status, "running", `the live gateway accepted the run: ${made.error || ""}`);
  const record = jobs.get(made.id);
  assert.ok(record.runId, "the gateway minted a run id");

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "reply STEERED instead of PONG when the sleep returns", by: "assistant-3" });
  assert.equal(out.ok, true, out.error || "");
  assert.equal(out.runId, record.runId, "the steer addressed the live run");
  assert.ok([STEER_DELIVERED, STEER_PENDING].includes(out.outcome), `the gateway gave one of its two answers: ${out.outcome}`);
  // DELIVERED is the expected answer here (the run is inside a 45 s tool call); PENDING is allowed only if the turn
  // ended first, and then the note must say the text did not reach the worker - it must never be reported as landed.
  if (out.outcome === STEER_PENDING) assert.match(out.note, /did NOT reach the worker/);
  t.diagnostic(`live steer: run ${out.runId} -> ${out.outcome} via ${out.endpoint} (run status read back: ${out.runStatus})`);

  // Let it settle, then steer the SAME run: the gateway has no live run behind it, and the panel refuses by name.
  for (let i = 0; i < 120; i += 1) {
    const j = jobs.get(record.id);
    if (j && !isLiveJobStatus(j.status)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const settled = jobs.get(record.id);
  assert.ok(settled && !isLiveJobStatus(settled.status), `the run settled (${settled && settled.status})`);
  const refused = await steerLiveRun({ jobs, thread: settled.thread, text: "one more thing", by: "assistant-3" });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "steer-not-live");
  assert.ok(refused.error.includes(STEER_REMEDY), refused.error);
  t.diagnostic(`live refusal: ${refused.error}`);
});
