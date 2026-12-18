// A CARD WHOSE GATEWAY DIED MUST CLOSE ITSELF.
//
// Measured (queue row KEY-741984): the gateway died twice in one morning. errors.log at 09:00:18 local said
// "Previous gateway life (pid=33164) exited UNCLEANLY"; at 09:02:23 the watchdog wrote "CRITICAL ... event loop
// missed 3 consecutive liveness probes; dumping all thread stacks and exiting with code 75"; the replacement was
// up at 09:03:06 logging "Native session startup recovery ... not_found" for every api_server thread. On the board,
// a card kept saying `running` for a run nobody had any more: the panel had lost the stream and read the status
// endpoint's 404 as "nothing to do" (`poll()` answered a 404 with a bare return).
//
// The contract these cases pin, and each one FAILS on origin/main:
//
//   1. the stream ends without a terminal event (a clean close), and the run is really gone -> the card settles
//      `interrupted` with `runGone`, the reason names the boot that answered, and the text already streamed is KEPT;
//   2. the stream ends and every status read is REFUSED -> the card reads `unknown` (queue row 1234): not live, not
//      settled, the question still owed, never claiming the run is gone, and the text already streamed is KEPT. The
//      panel used to write an interruption here, which was an ending nobody had evidence for;
//   3. the events route answers 404 after the restart (the transport is gone with the process) -> same settle,
//      quoting the fresh boot id from the answer;
//   4. ONE 404 is not a verdict: a status read that 404s and then answers running is a gateway mid-restart, and the
//      card goes on running;
//   5. a run the gateway still has is never written off by a stream close (the one-live-agent rule and the
//      re-attach chip both depend on that card staying live).
//
// Only node builtins and ../lib/jobs.js are imported, on purpose: this file is copied onto a checkout of
// origin/main and run there to prove it is red first.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";

const RUN = "run_gateway_died_fixture";
const HALF = "the half answer the gateway had already sent";
const BOOT = "7f3a9c-after-restart";
const UPTIME = 12;

// A retry schedule a test can spend in milliseconds. The production budget (six reads over about half a minute) is
// asserted against the module itself in test/run-status-retry.test.js.
const FAST = { attempts: 6, delaysMs: [10, 10, 10, 10, 10], timeoutMs: 300 };

// The gateway, as this panel meets it. `mode` decides what the events route does and what the status route answers:
//
//   clean-close    one delta, then the stream ends; the status route has no record of the run, and its 404 names
//                  the boot that answered (the measured shape: the gateway was replaced under the run)
//   status-rejects one delta, then the stream ends; every status read is refused at the socket (the gateway is
//                  gone and nothing is listening)
//   events-404     the events route 404s at once (the run's transport died with the process); the status 404
//                  names the fresh boot
//   stall          one delta, then the stream ends; the first status read 404s, every later one says running
//   alive          one delta, then the stream ends; the status route keeps saying running
async function fixture(t, mode, { retry = FAST } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-gateway-restart-card-"));
  const home = process.env.HERMES_HOME;
  // No gateway_state.json here: the boot a card quotes must then come from the ANSWER, which is what a gateway
  // build that knows its own boot id can give and what these cases are about.
  process.env.HERMES_HOME = path.join(dir, "hermes");
  const held = [];
  const logs = [];
  const frames = [];
  const asks = { events: 0, status: 0 };
  const goneBody = { error: { code: "run_unknown", message: "no such run" }, boot_id: BOOT, uptime_seconds: UPTIME };
  const server = createServer(async (req, res) => {
    const json = (data, code = 200) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(data));
    if (req.url === "/v1/capabilities") return json({ features: { run_submission: true, run_events_sse: true } });
    if (req.url === "/v1/runs" && req.method === "POST") {
      for await (const chunk of req) void chunk;
      return json({ run_id: RUN });
    }
    if (/\/events$/.test(req.url)) {
      asks.events += 1;
      // events-404: the FIRST subscription delivers, the stream ends, and every later subscription answers 404 -
      // the run's transport died with the process that held it, which is what a board card meets after a restart.
      if (mode === "events-404" && asks.events >= 2) return json(goneBody, 404);
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write(`data: ${JSON.stringify({ event: "message.delta", delta: HALF, seq: 1 })}\n\n`);
      // The stream ends with no `run.*` terminal event: the process that would have sent one is gone.
      return res.end();
    }
    if (/^\/v1\/runs\/[^/]+$/.test(req.url) && req.method === "GET") {
      asks.status += 1;
      if (mode === "status-rejects") return req.destroy();
      if (mode === "alive") return json({ run_id: RUN, status: "running" });
      // events-404: the run is still there for the first read (so the panel re-subscribes), then it is gone.
      if (mode === "events-404" && asks.status === 1) return json({ run_id: RUN, status: "running" });
      if (mode === "stall" && asks.status > 1) return json({ run_id: RUN, status: "running" });
      return json(goneBody, 404);
    }
    if (/\/stop$/.test(req.url)) return json({ ok: true });
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const config = { apiServer: { url: `http://127.0.0.1:${server.address().port}`, key: "fixture-key" }, jobsFile: path.join(dir, "jobs.json") };
  const store = new Jobs({ config, onLog: (m) => logs.push(String(m)), onEvent: (e) => frames.push(e), runStatusRetry: retry });
  t.after(async () => {
    for (const job of store.jobs.values()) if (job.status === "running" || job.status === "starting") store.settle(job, "cancelled", {});
    clearInterval(store.titleSweep);
    clearInterval(store.approvalSweep);
    clearInterval(store.approvalReconcile);
    clearTimeout(store.persistTimer);
    for (const res of held) res.destroy();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    if (home === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = home;
  });
  const start = () => store.create({ prompt: "work a long turn", thread: "wtgui-gateway-restart-fixture", cwd: dir, existing: true, remoteWrite: "none" });
  return { store, logs, frames, asks, dir, start };
}

const textOf = (job) => (job?.lines || []).map((l) => String(l.text || "")).join("\n");

// Wait for the card to leave the live statuses, or say plainly that it never did. The budget is thirty seconds;
// the assertion is what proves "settles within 30s" rather than the wait.
async function settledJob(store, id, deadline = Date.now() + 30_000) {
  while (Date.now() < deadline) {
    const j = store.get(id);
    if (j && j.status !== "running" && j.status !== "starting") return j;
    await new Promise((r) => setTimeout(r, 10));
  }
  return store.get(id);
}

test("a clean close with the run gone settles the card, names the boot, and keeps the streamed text", async (t) => {
  const f = await fixture(t, "clean-close");
  const began = Date.now();
  const summary = await f.start();
  const job = await settledJob(f.store, summary.id);
  const took = Date.now() - began;

  assert.equal(job.status, "interrupted", "the card closes instead of hanging on a promise nothing will keep");
  assert.equal(job.runGone, true, "and it stops offering a re-attach for a run the gateway has no record of");
  assert.ok(took < 30_000, `it settled inside the budget (measured ${took}ms)`);
  assert.ok(job.error, "the card names a reason");
  assert.match(job.error, /the gateway restarted while this was running/);
  assert.match(job.error, /no longer has run run_gateway_died_fixture/);
  assert.ok(job.error.includes(BOOT), `the reason quotes the boot that answered: ${job.error}`);
  assert.match(job.error, new RegExp(`up ${UPTIME}s`), "and how long that boot has been up");
  assert.equal(job.termination?.by, "gateway", "the record says who ended it, not just that it ended");
  assert.ok(textOf(job).includes(HALF), "the text already streamed is still on the card");
  assert.ok(job.completion?.reason?.includes(BOOT), `the record carries the same reason: ${job.completion?.reason}`);
  assert.ok(job.endedAt, "the clock stopped");
  assert.ok(
    f.logs.some((m) => /run .*: the gateway no longer has this run/.test(m) || /no record of run/.test(m)),
    "and the journal names what was learned",
  );
});

test("a status read refused every time leaves the card unknown, retryable, and never claims the run is gone", async (t) => {
  const f = await fixture(t, "status-rejects");
  const summary = await f.start();
  const job = await settledJob(f.store, summary.id);

  // THE THIRD STATE (queue row 1234): a read that never reached the gateway is a fact about the question, not about
  // the run. The card stops being live - it holds no tree and counts as no run - but nobody saw this turn end, so
  // nothing is written off and the question stays owed.
  assert.equal(job.status, "unknown", "a question nobody answered is not a verdict on the run");
  assert.equal(job.awaitingGateway, true, "the question is still owed, so the sweep asks it again");
  assert.equal(job.liveness?.verdict, "unanswered", "and the answer it did not get is recorded");
  assert.ok(f.logs.some((m) => /6\/6 status read/.test(m)), "the journal says how hard the panel tried");
  assert.match(String(job.liveness?.error || ""), /no answer|socket|fetch|ECONN|aborted/i, "the failure is named");
  assert.notEqual(job.runGone, true, "the gateway never said it has no record of the run, so the chip stays");
  assert.equal(job.endedAt, null, "no clock was stopped: nobody saw this turn end");
  assert.ok(!job.completion, "and no completion was written for it");
  assert.ok(textOf(job).includes(HALF), "the text already streamed is still on the card");
  assert.ok(!job.poller, "and nothing is left polling the question");
});

test("an events 404 after the restart settles the card too, quoting the fresh boot", async (t) => {
  const f = await fixture(t, "events-404");
  const summary = await f.start();
  const job = await settledJob(f.store, summary.id);

  assert.equal(job.status, "interrupted");
  assert.equal(job.runGone, true);
  assert.ok(job.error.includes(BOOT), `the reason quotes the boot: ${job.error}`);
  assert.ok(textOf(job).includes(HALF), "the half answer is kept even though the stream route was gone");
  assert.ok(f.asks.events >= 1, "the events route was asked");
});

test("one 404 is a gateway mid-restart, not a verdict: the card goes on running", async (t) => {
  const f = await fixture(t, "stall");
  const summary = await f.start();
  // The second status read says running, so the bounded re-read must ride the first 404 out instead of settling.
  const deadline = Date.now() + 10_000;
  while (f.asks.status < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 50));

  const job = f.store.get(summary.id);
  assert.equal(job.status, "running", "a single miss was ridden out");
  assert.ok(!job.error, `nothing was written off: ${job.error}`);
  assert.notEqual(job.runGone, true);
  assert.ok(f.asks.status >= 2, "and the panel did ask again");
});

test("a run the gateway still has is never settled by a stream close", async (t) => {
  const f = await fixture(t, "alive");
  const summary = await f.start();
  const deadline = Date.now() + 10_000;
  while (f.asks.status < 1 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 50));

  const job = f.store.get(summary.id);
  assert.equal(job.status, "running", "the run is alive, so the card is alive");
  assert.ok(!job.error);
  assert.notEqual(job.runGone, true);
  assert.ok(textOf(job).includes(HALF), "and it is still drawing what it has");
});
