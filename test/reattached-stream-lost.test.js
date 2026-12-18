// DOES A RE-ATTACHED JOB LOSE ITS STREAM SUBSCRIPTION? (queue row 1022)
//
// The measured chain, 2026-12-07 on job 58753b23 / run_8f1ba03e92e546a081a882626ff24c75:
//
//   19:24:54  the panel restarted and re-attached the card: "the gateway still has this run ... re-attached"
//   19:24:56  "event stream ended (events HTTP 404)", and the same line every 16s until 19:41:29
//   19:41:32  "reaped: nothing on the run's stream for 10m 15s ... past its 3000s budget"
//
// The store held `lastSeq: 18064` (the panel had taken 18,064 events off that run before the restart) while
// `live.events` read 0 and `lastEvent` null, and the worker was demonstrably writing files two minutes before the
// reap. So the answer is NOT "the re-attach forgot to subscribe": `reattachRestored` calls `follow()`, and `follow()`
// does subscribe. The subscription is lost one layer down, and the panel then lies about it:
//
//   * the gateway frees a run's event transport five minutes in when no subscriber is attached
//     (`_sweep_orphaned_runs_once`, `_RUN_STREAM_TTL = 300`), and nothing re-creates it for a run already admitted.
//     A panel that was down across one sweep tick can never hear that run again: `/events` answers 404 for the rest
//     of its life while `GET /v1/runs/<id>` keeps answering `running` from the durable status record;
//   * `follow()` retried that 404 forever and left `streamOpen` true, so `summary().live.stream` read "open" and the
//     reaper measured the panel's silence as the run's.
//
// These cases pin the repair: a 404 on the run's own event route is a LOST STREAM, said once and polled from then on,
// never a quiet agent. The reaper half of the same row is test/reaper-gateway-alive.test.js.
//
//   node --test test/reattached-stream-lost.test.js
//
// WHAT IS DRIVEN: a real `Jobs` store over real HTTP against a stub Runs API - `load()`, `reconcileRestored()`,
// `reattachRestored()` and `follow()` all run as shipped. No panel process, no gateway.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";

process.env.HERMES_HOME = await mkdtemp(path.join(os.tmpdir(), "wtgui-reattach-home-"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN = 60_000;
const RUN = "run_8f1ba03e92e546a081a882626";
const THREAD = "wtgui-read-row-1021-first-its-deta-38fa92";

async function waitFor(fn, { timeoutMs = 10_000, stepMs = 20, what = "condition" } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > until) throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}`);
    await sleep(stepMs);
  }
}

// The gateway, as the two routes the panel reads answer it. `events` is `hold` (a live subscriber is accepted) or
// `gone` (the run's transport was freed: the 404 the shipped gateway answers for a run it has no stream for).
function makeGateway({ events = "gone", status = "running" } = {}) {
  const state = { events: events, status: status, streams: 0, statusHits: 0, updatedAt: Date.now() / 1000 };
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      return json(res, 200, { version: "reattach-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } });
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (!m) return json(res, 404, { error: { message: "not found" } });
    if ((m[2] || "") === "/events") {
      state.streams += 1;
      if (state.events === "gone") {
        return json(res, 404, { error: { message: `Run not found: ${m[1]}`, code: "run_not_found" } });
      }
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": open\n\n");
      const timer = setInterval(() => res.write(": keepalive\n\n"), 250);
      req.on("close", () => clearInterval(timer));
      return;
    }
    state.statusHits += 1;
    return json(res, 200, {
      object: "hermes.run",
      run_id: m[1],
      status: state.status,
      updated_at: state.updatedAt,
      created_at: state.updatedAt - 3600,
      last_event: "tool.started",
    });
  });
  return {
    state,
    listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))),
    // A held event stream is an open socket, and `server.close()` waits for it: close the sockets too, or the
    // test's own after-hook becomes the thing that hangs.
    close: () => {
      server.closeAllConnections?.();
      return new Promise((r) => server.close(() => r()));
    },
  };
}

// A store written by a panel that died mid-run: the card is live, with the run id and the seq it last printed.
// `load()` brings it back live and pending, exactly as it did at 19:24:54. `extra` is the fields a card that was
// WRITTEN OFF carries as well (a status, a completion, an ended clock), which is the other half of the same store.
async function restoredPanel(t, gateway, port, extra = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-reattach-"));
  const jobsFile = path.join(dir, "jobs.json");
  const card = {
    id: "58753b23",
    thread: THREAD,
    turn: 1,
    reply: false,
    existing: false,
    assistant: false,
    prompt: "read the row",
    cwd: dir,
    status: "running",
    runId: RUN,
    // The panel had taken 18,064 events off this run before the restart, and its last event was 40 minutes back:
    // quiet past the window, past the budget, and (before this row) one sweep from being stopped.
    lastSeq: 18064,
    eventCount: 18064,
    lastEventAt: Date.now() - 40 * MIN,
    startedAt: new Date(Date.now() - 68 * MIN).toISOString(),
    lines: [{ kind: "init", text: `run ${RUN}`, at: Date.now() - 68 * MIN }],
    budget: 3000,
    artifacts: [],
    ...extra,
  };
  await writeFile(jobsFile, JSON.stringify({ savedAt: new Date().toISOString(), jobs: [card] }), "utf8");
  const logs = [];
  const jobs = new Jobs({
    config: { jobsFile, apiServer: { url: `http://127.0.0.1:${port}`, key: "stub-key" }, jobMaxRuntimeSeconds: 7200, defaultCwd: dir, jobStallQuietMinutes: 10 },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
    children: { killScope: () => 0 },
  });
  jobs.load();
  t.after(async () => {
    for (const j of jobs.jobs.values()) {
      clearInterval(j.poller);
      clearTimeout(j.timer);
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
  return { jobs, job: jobs.jobs.get("58753b23"), logs };
}

test("a re-attached card DOES subscribe again: the lost stream is the gateway's transport, not a forgotten call", async (t) => {
  const gateway = makeGateway({ events: "hold" });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job } = await restoredPanel(t, gateway, port);

  assert.equal(job.awaitingGateway, true, "load() leaves the live card pending an answer, exactly as it did at 19:24:54");
  const done = await jobs.reconcileRestored();
  assert.deepEqual(done, ["58753b23"], "the boot reconcile took one decision on the card");
  assert.equal(job.status, "running", "the gateway still has the run, so the card is live again");
  assert.equal(job.reattached, true, "and says it was re-attached");

  await waitFor(() => gateway.state.streams >= 1, { what: "the re-attached card to subscribe to the run's events" });
  assert.equal(gateway.state.streams, 1, "the subscription was attempted, once");
  assert.equal(jobs.summary(job).live?.stream, "open", "and the pulse reads the stream it actually holds");
});

test("an ending the card already reported is withdrawn when the gateway answers that the run is still going", async (t) => {
  const gateway = makeGateway({ events: "hold" });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const endedAt = new Date(Date.now() - 2 * MIN).toISOString();
  const reason = `the gateway restarted while this was running (run ${RUN})`;
  // The card as the 06:20 bounce left it: written off `interrupted`, its result line on the transcript and a watch
  // already woken with "ended failed". The gateway then says the run is alive, so the boot reconcile re-attaches it.
  const { jobs, job } = await restoredPanel(t, gateway, port, {
    status: "interrupted",
    endedAt,
    error: reason,
    outcome: { word: "failed", exitCode: null, source: "the panel's own stop", reason },
    completion: {
      thread: THREAD,
      id: "58753b23",
      turn: 1,
      name: "read the row",
      at: endedAt,
      word: "failed",
      exitCode: null,
      exitSource: "the panel's own stop",
      reason,
      durationMs: 1000,
      duration: "1.0s",
      final: { source: "the worker's final message", text: "" },
      report: null,
    },
    lines: [
      { kind: "init", text: `run ${RUN}`, at: Date.now() - 68 * MIN },
      { kind: "result", text: `${reason} - this panel has no stream for it any more`, at: Date.parse(endedAt) },
    ],
  });

  const withdrawals = () => (job.lines || []).map((l) => String(l.text || "")).filter((x) => /is withdrawn/.test(x));
  assert.equal(withdrawals().length, 0, "the card has said nothing about withdrawing yet");

  const done = await jobs.reconcileRestored();
  assert.deepEqual(done, ["58753b23"], "the boot reconcile took one decision on the card");
  assert.equal(job.status, "running", "the gateway holds the run, so the card is live again");
  assert.equal(job.completion, null, "the ending the card carried is gone from the record");
  assert.equal(withdrawals().length, 1, "and one line says it was withdrawn");
  assert.match(withdrawals()[0], /read failed/, "the line quotes the ending the card had reported");
  assert.match(withdrawals()[0], /the run is still going/, "and says what replaced it");
  assert.match(withdrawals()[0], /this turn's outcome will be the run's own/, "so the reader knows the outcome is not settled");

  // ONCE. A second re-attach arrives with no ending on the card, so it has nothing to withdraw and says nothing.
  jobs.reattachRestored(job, { run_id: RUN, status: "running" });
  assert.equal(withdrawals().length, 1, "the withdrawal is written once, not once per pass");
});

test("a run whose transport the gateway has freed is a lost stream, said once and polled, never a quiet agent", async (t) => {
  const gateway = makeGateway({ events: "gone" });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job, logs } = await restoredPanel(t, gateway, port);

  await jobs.reconcileRestored();
  assert.equal(job.status, "running", "the run is alive in the gateway, so the card stays live");
  await waitFor(() => job.streamMode === "poll", { what: "the 404 to be read as a lost stream" });

  // Let a retry window pass: the old loop asked the route again every 16s, and the gateway never has it again.
  await sleep(400);
  assert.equal(gateway.state.streams, 1, "the 404 is not retried: the transport is created at admission and never again");
  assert.equal(job.streamOpen, false, "the panel does not claim a stream it does not hold");
  const live = jobs.summary(job).live;
  assert.equal(live?.stream, "off", "the pulse says polled, not open: the read that accused a working run");
  assert.equal(live?.events, 18064, "and the event count survives the restart, so the card does not read 'never sent anything'");
  const said = job.lines.filter((l) => /no event stream for run/.test(String(l.text || "")));
  assert.equal(said.length, 1, "the card says it once, in the gateway's own terms");
  assert.match(said[0].text, /404/);
  assert.match(said[0].text, /polled every 2s/);
  assert.ok(job.poller, "the status poll is what carries this card now");
  assert.ok(logs.some((l) => /answered 404 for the run's events/.test(l)), "and the journal carries it");

  // ---- and the reaper half: the same card, quiet past its window and budget, is not stopped while the gateway
  // says the run is running with a clock newer than the panel's last sighting. ----
  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });
  assert.deepEqual(reaped, [], "a live run the panel cannot hear is held, not reaped");
  assert.equal(job.status, "running");
  assert.equal(job.reapHeld?.runStatus, "running");
});
