// KEY-741984: the runs POST's transport policy, proved with real reds.
//
// The measurement this file pins: four assistant turns died 95 to 707 ms in with "cannot reach the Hermes gateway
// at http://127.0.0.1:8642: fetch failed" while the gateway was healthy, because the POST broke out of its send
// loop on ANY transport error with no retry. The fix retries only the shapes that provably never reached the
// server, and resolves the shapes that may have been accepted against the gateway's durable run idempotency
// instead of sending the body again. The duplicate-run case below is the one that matters: an unconditional retry
// starts TWO runs on one thread, which is exactly the defect this board exists to prevent.
//
// Every case drives the shipped postRun() through a fake gateway on globalThis.fetch, so the assertions are about
// what was POSTed and which run ids the gateway admitted, never about strings alone.

import test from "node:test";
import assert from "node:assert/strict";
import {
  JobsPostRun,
  RETRY_TRANSPORT_DEFAULTS,
  retryTransportSettings,
  transportFailureOf,
} from "../lib/jobs/post-run.js";

const DOOR = "http://127.0.0.1:8642";

function makeJob(id = "55023b8b") {
  return {
    id,
    status: "starting",
    thread: "panel-assistant-3",
    waiting: null,
    cancelRequested: false,
    lines: [],
  };
}

// The job runner with only the collaborators postRun touches. Everything else (the store, the tree, the console)
// is out of scope for this policy: the fake gateway below is what decides what the panel sees.
function runner({ config = {} } = {}) {
  const jobs = Object.create(JobsPostRun.prototype);
  jobs.config = config;
  jobs.api = { url: DOOR, key: "test-key" };
  jobs.push = (j, line) => { j.lines.push(String(line.text || "")); };
  jobs.onLog = () => {};
  jobs.emit = () => {};
  jobs.finalise = () => {};
  jobs.terminate = () => {};
  jobs.summary = (j) => ({ id: j.id, status: j.status, error: j.error || null, runId: j.runId || null, lines: j.lines });
  jobs.doorFor = () => ({ url: DOOR, key: "test-key" });
  jobs.headersFor = (j, extra = {}) => ({ "Content-Type": "application/json", Authorization: "Bearer test-key", ...extra });
  jobs.armAcceptedRun = async (j, accepted) => {
    j.runId = accepted.run_id;
    j.status = "running";
    return true;
  };
  return jobs;
}

// A gateway that remembers what it admitted. `replies` is consumed one entry per POST:
//   { throw: { code, message }, reached: false }  - the connect was refused; nothing was admitted
//   { throw: { code, message } }                  - the request WAS admitted, then the answer was lost
//   { status, body }                              - an HTTP answer
// With `idempotent` true it dedupes on Idempotency-Key and answers a replay with the original run id, exactly as
// the gateway's admission store does; with it false it ignores the key, so a second POST is a second run.
function gateway({ replies = [], idempotent = true } = {}) {
  const state = { posts: 0, keys: [], starts: [], capabilityReads: 0 };
  const admitted = new Map();
  let seq = 0;
  const handler = async (url, init = {}) => {
    const href = String(url);
    if (href.endsWith("/v1/capabilities")) {
      state.capabilityReads += 1;
      return Response.json({ features: { runs_idempotency: { supported: idempotent } } });
    }
    assert.ok(href.endsWith("/v1/runs"), `postRun POSTed to an unexpected URL: ${href}`);
    state.posts += 1;
    const key = init.headers?.["Idempotency-Key"];
    state.keys.push(key);
    const step = replies.shift() || { status: 202, body: { run_id: `run_${++seq}`, status: "queued" } };
    if (step.throw) {
      if (step.reached !== false) {
        const runId = `run_${++seq}`;
        state.starts.push(runId);
        if (idempotent && key) admitted.set(key, runId);
      }
      const error = new Error(step.throw.message || "fetch failed");
      error.cause = { code: step.throw.code };
      throw error;
    }
    if (idempotent && key && admitted.has(key)) {
      return Response.json({ run_id: admitted.get(key), status: "queued", replayed: true }, { status: 202 });
    }
    const body = { ...step.body };
    if (body.run_id) {
      state.starts.push(body.run_id);
      if (idempotent && key) admitted.set(key, body.run_id);
    }
    return new Response(JSON.stringify(body), { status: step.status || 202, headers: step.headers || {} });
  };
  return { state, handler };
}

async function withGateway(gw, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = gw.handler;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

const FAST = { retryTransport: { attempts: 3, delaysMs: [1, 1] } };

test("the classifier: only a refused connect or a pre-send error is ever retried", () => {
  // Three tries over about a second and a half, as the brief asks.
  assert.equal(RETRY_TRANSPORT_DEFAULTS.attempts, 3);
  assert.equal(RETRY_TRANSPORT_DEFAULTS.delaysMs.reduce((a, b) => a + b, 0), 1_500);
  assert.deepEqual(retryTransportSettings({}), RETRY_TRANSPORT_DEFAULTS);
  assert.deepEqual(retryTransportSettings({ retryTransport: { attempts: 1, delaysMs: [5] } }), { attempts: 1, delaysMs: [5] });

  // ECONNREFUSED proves the connect was refused, so no byte was dispatched.
  assert.equal(transportFailureOf({ message: "fetch failed", cause: { code: "ECONNREFUSED" } }).neverSent, true);
  // A request that never got as far as a fetch is provably pre-flight.
  assert.equal(transportFailureOf(new TypeError("circular structure"), { sent: false }).neverSent, true);
  assert.equal(transportFailureOf(new TypeError("circular structure"), { sent: false }).code, "PRE_SEND");
  // A reset socket, a pipe, or our own 20 s abort may have been accepted: never retried.
  for (const code of ["ECONNRESET", "EPIPE", "UND_ERR_SOCKET", "EAI_AGAIN"]) {
    assert.equal(transportFailureOf({ message: "fetch failed", cause: { code } }).neverSent, false, code);
  }
  const aborted = transportFailureOf(Object.assign(new Error("This operation was aborted"), { name: "AbortError" }));
  assert.equal(aborted.neverSent, false);
  assert.equal(aborted.code, "ABORTED");
  // The cause code survives into the sentence the card carries.
  assert.match(transportFailureOf({ message: "fetch failed", cause: { code: "ECONNREFUSED" } }).text, /ECONNREFUSED/);
});

test("a first-attempt ECONNREFUSED then a success starts exactly one run", async () => {
  const gw = gateway({
    replies: [
      { throw: { code: "ECONNREFUSED", message: "fetch failed" }, reached: false },
      { status: 202, body: { run_id: "run_after_blip", status: "queued" } },
    ],
  });
  const jobs = runner({ config: FAST, fetchImpl: gw.handler });
  const j = makeJob();
  const summary = await withGateway(gw, () => jobs.postRun(j, { input: "hello", session_id: "panel-assistant-3" }, { sessionId: "panel-assistant-3", cwd: "worktree", continuing: true, thread: "panel-assistant-3" }));

  assert.equal(gw.state.posts, 2, "the refused POST is sent again once");
  assert.equal(gw.state.starts.length, 1, "exactly one run is admitted, never two");
  assert.deepEqual(gw.state.starts, ["run_after_blip"]);
  assert.equal(summary.status, "running");
  assert.equal(summary.runId, "run_after_blip");
  assert.equal(summary.error, null);
  assert.equal(gw.state.keys[0], gw.state.keys[1], "every attempt of one turn carries the same Idempotency-Key");
  assert.match(j.lines.join("\n"), /ECONNREFUSED/);
  assert.match(j.lines.join("\n"), /try 2 of 3/);
});

test("an exhausting ECONNREFUSED budget reports the cause code and the try count", async () => {
  const refused = () => ({ throw: { code: "ECONNREFUSED", message: "fetch failed" }, reached: false });
  const gw = gateway({ replies: [refused(), refused(), refused(), refused()] });
  const jobs = runner({ config: FAST, fetchImpl: gw.handler });
  const j = makeJob("f9e8e30f");
  const summary = await withGateway(gw, () => jobs.postRun(j, { input: "hello" }, { sessionId: "panel-assistant-3", cwd: "worktree", continuing: true, thread: "panel-assistant-3" }));

  assert.equal(gw.state.posts, 3, "the cap is three tries, not an unbounded loop");
  assert.equal(gw.state.starts.length, 0);
  assert.equal(summary.status, "failed");
  assert.match(summary.error, /ECONNREFUSED/, "the card says the cause code, not only 'fetch failed'");
  assert.match(summary.error, /after 3 tries/);
  assert.match(summary.error, /no run was started/);
});

test("a possibly-accepted transport error starts NO second run and reports it", async () => {
  // The request reached the gateway and was admitted, then the answer was lost. This build does not advertise
  // runs_idempotency, so a second POST here would be a second run. The default reply below WOULD start one.
  const gw = gateway({
    idempotent: false,
    replies: [{ throw: { code: "ECONNRESET", message: "socket hang up" }, reached: true }],
  });
  const jobs = runner({ config: FAST, fetchImpl: gw.handler });
  const j = makeJob("55023b8b");
  const summary = await withGateway(gw, () => jobs.postRun(j, { input: "hello" }, { sessionId: "panel-assistant-3", cwd: "worktree", continuing: true, thread: "panel-assistant-3" }));

  assert.equal(gw.state.starts.length, 1, "a possibly-accepted POST must never start a second run");
  assert.equal(gw.state.posts, 1, "a possibly-accepted POST is never sent again");
  assert.equal(summary.status, "failed");
  assert.match(summary.error, /ECONNRESET/);
  assert.match(summary.error, /after 1 try/);
  assert.match(summary.error, /NOT sent again/);
  assert.match(summary.error, /does not advertise runs_idempotency/);
  assert.equal(gw.state.capabilityReads, 1, "it asked the runs API before deciding it could not resolve");
});

test("a possibly-accepted transport error is resolved by a keyed replay, not a second run", async () => {
  // The gateway DID admit run_lost, then the answer was lost. Its admission store answers the keyed replay with
  // that same run id and replayed: true, so exactly one run exists and the card says what was resolved.
  const gw = gateway({
    idempotent: true,
    replies: [{ throw: { code: "ECONNRESET", message: "socket hang up" } }],
  });
  const jobs = runner({ config: FAST, fetchImpl: gw.handler });
  const j = makeJob("55023b8b");
  const summary = await withGateway(gw, () => jobs.postRun(j, { input: "hello" }, { sessionId: "panel-assistant-3", cwd: "worktree", continuing: true, thread: "panel-assistant-3" }));

  assert.equal(gw.state.posts, 2, "the replay is the second and only other POST");
  assert.equal(gw.state.starts.length, 1, "the replay admits nothing new");
  assert.equal(gw.state.starts[0], summary.runId, "the resolved run is the one the gateway already had");
  assert.equal(summary.status, "running");
  assert.equal(gw.state.keys[0], gw.state.keys[1], "the replay carries the SAME Idempotency-Key");
  const said = j.lines.join("\n");
  assert.match(said, /ECONNRESET/);
  assert.match(said, /replayed run run_1/);
  assert.match(said, /no second run was started/);
});

test("a 429 still follows the existing hold path untouched", async () => {
  const gw = gateway({
    replies: [
      { status: 429, body: { error: { message: "concurrent-run cap" } }, headers: { "retry-after": "0" } },
      { status: 202, body: { run_id: "run_after_hold", status: "queued" } },
    ],
  });
  const config = { ...FAST, retry429: { attempts: 2, baseMs: 0, maxMs: 0, jitter: 0 } };
  const jobs = runner({ config, fetchImpl: gw.handler });
  const j = makeJob();
  const summary = await withGateway(gw, () => jobs.postRun(j, { input: "hello" }, { sessionId: "panel-assistant-3", cwd: "worktree", continuing: true, thread: "panel-assistant-3" }));

  assert.equal(gw.state.posts, 2);
  assert.equal(gw.state.starts.length, 1);
  assert.equal(summary.status, "running");
  assert.equal(summary.runId, "run_after_hold");
  const said = j.lines.join("\n");
  assert.match(said, /concurrent-run cap|concurrent-run cap \(HTTP 429\)/);
  assert.match(said, /try 2 of 2/);
  assert.equal(gw.state.keys[0], gw.state.keys[1]);
});

test("a non-transport error is untouched", async () => {
  const gw = gateway({ replies: [{ status: 500, body: { error: { message: "boom" } } }] });
  const jobs = runner({ config: FAST, fetchImpl: gw.handler });
  const j = makeJob();
  const summary = await withGateway(gw, () => jobs.postRun(j, { input: "hello" }, { sessionId: "panel-assistant-3", cwd: "worktree", continuing: true, thread: "panel-assistant-3" }));

  assert.equal(gw.state.posts, 1, "an HTTP verdict is one POST and no retry");
  assert.equal(gw.state.starts.length, 0);
  assert.equal(summary.status, "failed");
  assert.match(summary.error, /HTTP 500/);
});
