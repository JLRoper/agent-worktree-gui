// THE STEER LINE, DRIVEN AGAINST A GATEWAY THAT ANSWERS LIKE THE REAL ONE (queue row 1332, row 1346).
//
// The row's acceptance is three facts, and each has a test here:
//
//   1. a steer of a LIVE run reads DELIVERED - and DELIVERED is read from the run's OWN EVENT STREAM showing the text
//      placed in a turn the model is still running, never from the 200 the POST answered and never from the absence of
//      `pending_steer` (row 1346: both were true for a steer the worker never read);
//   2. a steer the run ended holding is PENDING, and one the run took and never placed is DROPPED - the reading that
//      closes row 1346, proved against the same run status as a delivered one, because the status alone cannot tell
//      them apart;
//   3. a steer of a SETTLED run is refused BY NAME, with the remedy in the sentence, and NOTHING is sent - no TO, no
//      second run, no request at all; and the tree's live-run count is the same before and after a steer.
//
// The fixture's shapes are copied from the gateway this panel actually talks to
// (gateway/platforms/api_server_runs.py `_handle_steer_run` and `_handle_run_events`): a POST to `/v1/runs/{id}/steer`
// answers `{object:"hermes.run.steer", run_id, accepted:true}` and puts a `run.steered {accepted:true}` event on the
// run's own stream; `GET /v1/runs/{id}/events` replays from `Last-Event-ID` and closes after the run's terminal event;
// a steer the turn never reached comes back as `pending_steer` on the run itself.
//
// The three stream shapes the stub can end in, one per reading:
//
//   placed   run.steered, then a boundary of the model's own turn (tool.completed, message.delta), then run.completed
//            -> DELIVERED: the text was placed while the run was still running
//   queued   run.steered, then run.completed carrying `pending_steer` with the text
//            -> PENDING: queued and never placed, and the gateway handed it back
//   dropped  run.steered, then run.completed with nothing in between and no `pending_steer`
//            -> DROPPED: the run ended after accepting the text and its stream shows no placement (run_ab90e48a...)
//
// The LAST test is the one that needs the real gateway, and it runs only when the reader asks for it
// (`WAG_STEER_LIVE_GATEWAY=1`), because it starts an actual model turn:
//
//   WAG_STEER_LIVE_GATEWAY=1 node --test test/assistant-steer-live-run.test.js
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs, isLiveJobStatus } from "../lib/jobs.js";
import { steerLiveRun, steerMarkerText, STEER_DELIVERED, STEER_DROPPED, STEER_PENDING, STEER_REMEDY } from "../lib/assistant/steer.js";
import { QUEUE_PATH, createQueueRoutes } from "../routes/assistant-queue.js";

const BASE = "http://gateway.test:8642";
const KEY = "panel-key";

const answer = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

// One SSE answer: the frames the run's stream holds after the caller's cursor, then the close the gateway writes when
// the run has ended. A run that is still going holds the stream open (no frames, no close) exactly as the real route
// does: `: open` and whatever replay exists, then keepalives until the run ends.
const streamAnswer = (frames, { hold = false, signal = null } = {}) => {
  const text = frames.map((f) => `id: ${f.seq}\ndata: ${JSON.stringify(f)}\n\n`).join("");
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      if (text) controller.enqueue(encoder.encode(text));
      if (!hold) {
        controller.close();
        return;
      }
      if (signal) {
        signal.addEventListener("abort", () => {
          try {
            controller.close();
          } catch {
            /* the reader let go first */
          }
        }, { once: true });
      }
    },
  });
  return { ok: true, status: 200, headers: {}, body, json: async () => null, text: async () => text };
};

// A gateway with the runs API's own shapes: a POST /v1/runs mints a run, GET /v1/runs/{id} answers the run (with
// `pending_steer` when the turn never reached the text), GET /v1/runs/{id}/events replays the run's own stream from
// `Last-Event-ID`, and POST /v1/runs/{id}/steer accepts while the run is running and answers 409
// `run_not_accepting_steer` after it ends - exactly what the real build does.
function fakeGateway() {
  const calls = [];
  const runs = new Map();
  // `shape` is what the run's stream will end in (see the header); `streamDown` is the real build's other answer for a
  // run whose transport the gateway has freed: 404 on `/events` while the run itself still answers.
  const state = { shape: "placed", status: "running", streamDown: false };
  let seq = 0;
  const emit = (run, event, fields = {}) => {
    run.seq += 1;
    const evt = { event, run_id: run.id, seq: run.seq, ...fields };
    run.frames.push(evt);
    return evt;
  };
  const handler = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || "GET").toUpperCase();
    calls.push({ url: u, method, body: init.body ? String(init.body) : null, auth: String((init.headers || {}).Authorization || ""), lastEventId: (init.headers || {})["Last-Event-ID"] ?? null });
    if (u === `${BASE}/v1/runs` && method === "POST") {
      const id = `run_${++seq}`;
      runs.set(id, { id, status: state.status, pendingSteer: null, seq: 0, frames: [] });
      return answer({ run_id: id });
    }
    const mine = new RegExp(`^${BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/v1/runs/([^/]+)(/.*)?$`).exec(u);
    if (mine) {
      const run = runs.get(mine[1]);
      const rest = mine[2] || "";
      if (!run) return answer({ error: { code: "run_not_found" } }, 404);
      if (rest === "" && method === "GET") {
        return answer({ run_id: run.id, status: run.status, ...(run.pendingSteer ? { pending_steer: run.pendingSteer } : {}) });
      }
      if (rest === "/steer" && method === "POST") {
        if (run.status !== "running") return answer({ error: { code: "run_not_accepting_steer", message: "Run is not currently accepting steer input" } }, 409);
        const body = JSON.parse(String(init.body || "{}"));
        const text = String(body.input || "");
        // THE ACCEPTANCE IS ON THE RUN'S OWN STREAM BEFORE THE 200 IS WRITTEN (`_mark_run_event` in
        // `_handle_steer_run`), and that event is the only thing the stream says about a steer: it carries
        // `accepted: true` and never the sentence.
        emit(run, "run.steered", { accepted: true });
        if (state.shape === "placed") {
          emit(run, "tool.completed", { tool: "terminal", duration: 0 });
          emit(run, "message.delta", { delta: "ACK" });
          run.status = "completed";
          emit(run, "run.completed", { output: "ACK" });
        } else if (state.shape === "queued") {
          // The turn finalizer handed the text back: the one writer of `pending_steer`.
          run.pendingSteer = text;
          run.status = "completed";
          emit(run, "run.completed", { output: "", pending_steer: text });
        } else if (state.shape === "dropped") {
          // The shape of run_ab90e48a88694e06bd6f71f4be86f858: accepted, then the run's own completion, and nothing
          // between them and no `pending_steer` anywhere.
          run.status = "completed";
          emit(run, "run.completed", { output: "PING" });
        }
        return answer({ object: "hermes.run.steer", run_id: run.id, accepted: true });
      }
      if (rest === "/events" && method === "GET") {
        if (state.streamDown) return answer({ error: { code: "stream_gone", message: "no stream" } }, 404);
        const raw = (init.headers || {})["Last-Event-ID"] ?? init.headers?.last_seq ?? null;
        const cursor = raw === null || raw === undefined || raw === "" ? -1 : Number(raw);
        const frames = run.frames.filter((f) => Number(f.seq) > (Number.isFinite(cursor) ? cursor : -1));
        // A run that has ended answers its replay and CLOSES; one still going holds the stream open.
        return streamAnswer(frames, { hold: run.status === "running", signal: init.signal || null });
      }
      return answer({ ok: true });
    }
    return answer({ ok: true });
  };
  return { calls, handler, state, runs, emit };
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
async function liveRun(t, shape = "placed") {
  const p = await panel(t);
  p.gateway.state.shape = shape;
  const made = await p.jobs.create({ prompt: "hold the tree while this steer arrives", cwd: p.dir, anchorCwd: false, worktree: false });
  assert.equal(made.status, "running", `the run was accepted: ${made.error || ""}`);
  const record = p.jobs.get(made.id);
  clearInterval(record.poller);
  await new Promise((r) => setTimeout(r, 30)); // let the fire-and-forget stream attempt land
  const live = () => [...p.jobs.jobs.values()].filter((j) => isLiveJobStatus(j.status));
  return { ...p, record, runId: record.runId, live };
}

const MARKER = "\u21e2 steered by ";

test("a steer the run's own stream shows placed reads DELIVERED, and not from the 200 or a missing pending_steer", async (t) => {
  const { jobs, gateway, record, runId, live } = await liveRun(t, "placed");
  // The panel's own follower has already taken the run's first event, so the read below must ask from that cursor: a
  // read from zero would replay every earlier steer of a long run and could match the wrong acceptance.
  gateway.emit(gateway.runs.get(runId), "tool.started", { tool: "terminal", preview: "sleep 30" });
  record.lastSeq = gateway.runs.get(runId).seq;
  const cursor = record.lastSeq;
  gateway.calls.length = 0;

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "stop editing lib/jobs.js and revert that hunk", by: "assistant-3" });

  assert.equal(out.ok, true, out.error || "");
  assert.equal(out.outcome, STEER_DELIVERED);
  assert.equal(out.delivered, true);
  assert.equal(out.placed, true, "the stream showed a boundary after the acceptance");
  assert.equal(out.placedBy, "tool.completed", `the boundary that proves placement is named: ${out.placedBy}`);
  assert.equal(out.dropped, false);
  assert.equal(out.runId, runId, "the steer addressed this run");
  assert.equal(out.endpoint, `/v1/runs/${runId}/steer`, "and it says which endpoint it used");

  const posts = gateway.calls.filter((c) => c.method === "POST" && c.url.endsWith("/steer"));
  assert.equal(posts.length, 1, "one steer, one POST");
  assert.equal(posts[0].url, `${BASE}/v1/runs/${runId}/steer`, "the POST went to the run's own steer door");
  assert.equal(posts[0].auth, `Bearer ${KEY}`, "with the panel's key");
  const sent = JSON.parse(posts[0].body).input;
  assert.match(sent, /^Steer from assistant-3: stop editing lib\/jobs\.js/, `the run receives an ordinary message with who sent it: ${sent}`);
  // THE READ-BACK: the run's own stream was read, from the cursor the panel held when the text was posted.
  const reads = gateway.calls.filter((c) => c.method === "GET" && c.url === `${BASE}/v1/runs/${runId}/events`);
  assert.equal(reads.length, 1, "the run's event stream was read back exactly once");
  assert.equal(reads[0].lastEventId, String(cursor), `and it asked from the panel's own cursor (${cursor}), not from the beginning`);

  // The card's marker: the line the page's chip is drawn from, in the shape `public/board/conversation.js` parses.
  const marker = (record.lines || []).map((l) => String(l.text || "")).find((text) => text.startsWith(MARKER));
  assert.ok(marker, "the job's console carries the steer marker");
  assert.match(marker, /^\u21e2 steered by assistant-3: DELIVERED\b/, marker);
  assert.equal(steerMarkerText({ by: "assistant-3", outcome: STEER_DELIVERED, detail: "the run takes it at its next tool boundary" }), "\u21e2 steered by assistant-3: DELIVERED - the run takes it at its next tool boundary");
});

test("a steer the run ended holding reads PENDING, and the row says it did NOT reach the worker", async (t) => {
  const { jobs, gateway, record } = await liveRun(t, "queued");
  gateway.calls.length = 0;

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "change course before you commit", by: "assistant-3" });

  assert.equal(out.ok, true, out.error || "");
  assert.equal(out.outcome, STEER_PENDING, "the gateway handed the text back, so it did NOT land");
  assert.equal(out.delivered, false, "a pending steer is never reported as delivered");
  assert.equal(out.pending, true);
  assert.equal(out.handedBack, true, "the gateway's own pending_steer is what names this case");
  assert.equal(out.text, out.text.trim(), "the text rides back whole");
  assert.match(out.text, /change course before you commit$/);
  assert.match(out.note, /did NOT reach the worker/, out.note);
  assert.match(out.note, /send a TO for a new run, or carry the text into this row by hand/i);
  const marker = (record.lines || []).map((l) => String(l.text || "")).find((text) => text.startsWith(MARKER));
  assert.match(String(marker), /^\u21e2 steered by assistant-3: PENDING\b/, String(marker));
});

// THE READING ROW 1346 EXISTS FOR. This run's status is `completed` with no `pending_steer`, exactly like the delivered
// one above: the only difference is the run's own stream, which shows the acceptance and then the completion with no
// boundary in between. That pair is the proof the verdict is read from the stream and not from the run's status.
test("a steer the run accepted and never placed reads DROPPED, with the text handed back", async (t) => {
  const { jobs, gateway, record, runId } = await liveRun(t, "dropped");
  gateway.calls.length = 0;

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "put the guard on the second write", by: "assistant-3" });

  assert.equal(out.ok, true, out.error || "");
  assert.equal(out.outcome, "DROPPED", `a lost steer is never reported as delivered (run ${runId}, gateway answered 200 and accepted)`);
  assert.equal(STEER_DROPPED, "DROPPED", "the word the reader sees");
  assert.equal(out.delivered, false, "the worker never read it, so nothing here may claim delivery");
  assert.equal(out.pending, false, "and it is not pending either: the run ended and did not hand it back");
  assert.equal(out.dropped, true);
  assert.equal(out.placed, false, "the stream showed no boundary after the acceptance");
  assert.equal(out.ended, true, "the run ended after accepting the text");
  assert.equal(out.handedBack, false, "the gateway did not hand the text back, which is what makes this a drop");
  // THE TEXT COMES BACK WHOLE, so the sender can re-send it as a TO.
  assert.match(String(out.text || ""), /put the guard on the second write/, "the text is handed back intact");
  assert.match(out.note, /did NOT reach the worker/, out.note);
  assert.match(out.note, /send a TO for a new run, or carry the text into this row by hand/i);
  const marker = (record.lines || []).map((l) => String(l.text || "")).find((text) => text.startsWith(MARKER));
  assert.match(String(marker), /^\u21e2 steered by assistant-3: DROPPED\b/, String(marker));
  assert.equal(gateway.calls.filter((c) => c.method === "POST" && c.url === `${BASE}/v1/runs`).length, 0, "a dropped steer is not retried as a new run");
});

// The other half of "never from the 200": a gateway that will not show its stream proves nothing, so the panel answers
// UNCONFIRMED - never DELIVERED - even though the run is still running and `pending_steer` is absent.
test("a steer the gateway accepted but would not stream reads UNCONFIRMED, never DELIVERED", async (t) => {
  const { jobs, gateway, record } = await liveRun(t, "placed");
  gateway.state.streamDown = true;
  gateway.calls.length = 0;

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "hold on before you push", by: "assistant-3", readMs: 200 });

  assert.equal(out.ok, true, out.error || "");
  assert.equal(out.outcome, "UNCONFIRMED");
  assert.equal(out.delivered, false, "accepted is not delivered");
  assert.equal(out.unconfirmed, true);
  assert.match(out.note, /not proved/, out.note);
});

test("a steer into a run that is still running with no boundary since reads PENDING, never DELIVERED", async (t) => {
  const { jobs, gateway, record } = await liveRun(t, "live");
  gateway.calls.length = 0;

  const out = await steerLiveRun({ jobs, thread: record.thread, text: "keep going, land it by PR", by: "assistant-3", readMs: 150 });

  assert.equal(out.ok, true, out.error || "");
  assert.equal(out.outcome, STEER_PENDING, "queued and not placed yet: the run has not reached a boundary since");
  assert.equal(out.delivered, false);
  assert.equal(out.pending, true);
  assert.equal(out.handedBack, false, "the run is still going, so nothing was handed back");
  assert.equal(out.placed, false);
  assert.match(out.note, /not been placed|did NOT reach/, out.note);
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
  assert.ok(out.error.includes(STEER_REMEDY));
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
  const { jobs, record, gateway } = await liveRun(t, "placed");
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

// THE ROW-1346 SHAPE THROUGH THE DOOR THE BOARD CALLS: the answer is a 200 (the steer did happen), the word is DROPPED,
// and the queue row it names says the text did not reach the worker.
test("POST /api/assistant/queue action=steer answers a dropped steer with DROPPED and the text in the row", async (t) => {
  const { jobs, record, gateway } = await liveRun(t, "dropped");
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
    readBody: async () => ({ action: "steer", thread: record.thread, text: "put the guard on the second write", by: "assistant-3", rowId: 1346 }),
    authorised: () => true,
  });
  const req = { method: "POST", url: `${QUEUE_PATH}?assistantId=assistant-3` };
  const handled = await routes(req, {}, QUEUE_PATH, new URL(`http://127.0.0.1${QUEUE_PATH}?assistantId=assistant-3`));

  assert.equal(handled, true);
  assert.equal(said[0].code, 200, "the steer itself was accepted: the status is not the delivery verdict");
  assert.equal(said[0].body.outcome, "DROPPED");
  assert.equal(said[0].body.delivered, false);
  assert.match(String(said[0].body.text || ""), /put the guard on the second write/, "the caller gets the text back");
  assert.equal(mutations.length, 1);
  assert.match(mutations[0].payload.detail, /steer DROPPED/);
  assert.match(mutations[0].payload.detail, /did NOT reach the worker/);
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
// Both answers are asserted from the gateway's own record: the verdict from the run and its stream, the refusal from
// the panel's own sentence. Nothing here is mocked.
const LIVE = String(process.env.WAG_STEER_LIVE_GATEWAY || "") === "1";

test("LIVE GATEWAY: a running run takes the steer and the same run, settled, is refused by name", { skip: LIVE ? false : "set WAG_STEER_LIVE_GATEWAY=1 to spend one real turn" }, async (t) => {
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
  // Every reading but DROPPED is possible here: the run is inside a 45 s tool call, so DELIVERED needs a boundary in
  // the read window, PENDING covers a steer queued behind it, and UNCONFIRMED is the honest answer when the window
  // closes first. What may never happen is a delivery claim without the stream.
  assert.ok([STEER_DELIVERED, STEER_PENDING, "UNCONFIRMED"].includes(out.outcome), `the run gave one of its readings: ${out.outcome}`);
  if (out.outcome === STEER_PENDING) assert.match(out.note, /not been placed|did NOT reach/, out.note);
  if (out.outcome !== STEER_DELIVERED) assert.equal(out.delivered, false, "only a placed steer is delivered");
  t.diagnostic(`live steer: run ${out.runId} -> ${out.outcome} via ${out.endpoint} (run status read back: ${out.runStatus}, placed by: ${out.placedBy || "nothing"})`);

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
