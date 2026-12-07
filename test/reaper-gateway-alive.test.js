// THE REAPER ASKS THE GATEWAY BEFORE IT ACTS (queue row 1022).
//
// What was measured on 2026-12-07, job 58753b23 / run_8f1ba03e92e546a081a882626ff24c75: the panel restarted at
// 19:24:54, re-attached the card, and from 19:24:56 to 19:41:29 the gateway answered 404 on
// `/v1/runs/<id>/events` every sixteen seconds while the worker kept writing files. `GET /v1/runs/<id>` kept
// answering `running`, so the card stayed live, the panel's own clock passed 600s of silence and 3000s of budget,
// and the reaper stopped a working agent ("reaped: nothing on the run's stream for 10m 15s").
//
// The gateway frees a run's event transport five minutes in when no subscriber is attached
// (`_sweep_orphaned_runs_once`, `_RUN_STREAM_TTL = 300`), and it stamps `updated_at` on the run's status for every
// event it publishes (`_make_run_event_callback` -> `_set_run_status`). So a status that reads `running` with an
// `updated_at` newer than the panel's last sighting is a run that is TALKING and cannot be heard. That is the
// contract these cases pin:
//
//   1. a reap is refused while the gateway says the run is running and has moved since the panel last heard it,
//      and the card carries the hold (the chip says `held`) instead of promising a stop that will not come;
//   2. the refusal is a HOLD, not a verdict: the card stays running, no stop is posted, and once the gateway's clock
//      stops moving (its `updated_at` is no longer newer) the next pass reaps as before;
//   3. a reaped run records what the gateway said in the pass that let it through, so a run stopped while its
//      status still read `running` can say so;
//   4. a gateway that cannot be asked holds nothing: the guard protects a live run, it does not invent a hold out
//      of an unreachable API;
//   5. a new event clears the hold at once, without waiting for the next reaper pass.
//
//   node --test test/reaper-gateway-alive.test.js
//
// WHAT IS DRIVEN: the shipped `Jobs` store against a stubbed Runs API. No panel process, no gateway.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";

process.env.HERMES_HOME = await mkdtemp(path.join(os.tmpdir(), "wtgui-reaper-alive-home-"));

const MIN = 60_000;
const THREAD = "wtgui-a-live-run-reaped-1022";
const RUN = "run_still_talking_1";

const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// The gateway's status document, as `GET /v1/runs/<id>` answers it. `updated_at` is epoch SECONDS on the wire, the
// same field `_set_run_status` stamps on every event.
const runDoc = ({ status = "running", updatedAt = Date.now() / 1000, lastEvent = "tool.started" } = {}) => ({
  object: "hermes.run",
  run_id: RUN,
  status,
  updated_at: updatedAt,
  created_at: updatedAt,
  last_event: lastEvent,
});

// A panel watching one quiet card, with the runs API stubbed at `fetch`: the stop the reap fires is recorded, and
// the status answer is the test's to set.
async function panel(t, { card = {}, status = null } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-reaper-alive-"));
  const logs = [];
  const calls = [];
  const jobs = new Jobs({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      apiServer: { url: "http://gateway.test", key: "test-key" },
      jobMaxRuntimeSeconds: 7200,
      defaultCwd: dir,
    },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
    children: { killScope: () => 0 },
  });
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ url: href, method: init.method || "GET" });
    if (href.endsWith("/stop")) return json({ ok: true });
    if (href.endsWith("/v1/capabilities")) return json({ version: "reaper-alive-stub", features: {} });
    if (/\/v1\/runs\/[^/]+$/.test(href)) {
      if (typeof status === "function") return status(href);
      return status === "unreachable" ? Promise.reject(new Error("connect ECONNREFUSED")) : json(status || runDoc());
    }
    return json({ ok: true });
  };
  t.after(async () => {
    globalThis.fetch = real;
    clearInterval(jobs.titleSweep);
    clearInterval(jobs.approvalSweep);
    clearInterval(jobs.approvalReconcile);
    for (const j of jobs.jobs.values()) {
      clearInterval(j.poller);
      clearTimeout(j.timer);
      clearInterval(j.statsTimer);
    }
    await rm(dir, { recursive: true, force: true });
  });
  const job = {
    id: "job-quiet-but-alive",
    thread: THREAD,
    runId: RUN,
    status: "running",
    prompt: "keep working",
    model: "test/model",
    budget: 3000,
    startedAt: new Date(Date.now() - 70 * MIN).toISOString(),
    // The panel last HEARD this run 30 minutes ago: past the 10-minute quiet window and the 3000s budget.
    lastEventAt: Date.now() - 30 * MIN,
    eventCount: 18064,
    lines: [{ kind: "init", text: `run ${RUN}`, at: Date.now() - 70 * MIN }],
    streamOpen: false,
    ...card,
  };
  jobs.jobs.set(job.id, job);
  return { jobs, job, logs, calls, dir };
}

test("a reap is refused while the gateway says the run is running and has moved since the panel last heard it", async (t) => {
  const { jobs, job, logs, calls } = await panel(t);
  const now = Date.now();
  const reaped = await jobs.sweepStalledRuns({ now });

  assert.deepEqual(reaped, [], "the sweep reaped nothing: the run is alive and unheard, not quiet");
  assert.equal(job.status, "running", "the card stays live, so the gateway's own ending still decides it");
  assert.equal(calls.filter((c) => c.url.endsWith("/stop")).length, 0, "no stop was posted at a live run");
  assert.equal(job.reapHeld?.runStatus, "running", "the hold carries the gateway's own word");
  assert.ok(job.reapHeld?.updatedAt > job.lastEventAt, "the gateway's clock is newer than the panel's last sighting");
  assert.match(job.reapHeld?.reason || "", /reap held: the gateway says run .* is running and has moved since this panel last heard it/);
  assert.ok(
    logs.some((l) => l.startsWith(`run ${job.id}: reap held:`)),
    "the refusal is journalled, not silent",
  );
  const stuck = jobs.summary(job).stuck;
  assert.equal(stuck?.state, "quiet", "the chip still says quiet: the panel really has heard nothing");
  assert.ok(stuck?.held, "but it carries the hold, so the chip does not promise a stop that will not come");
  assert.equal(jobs.summary(job).reapHeld?.reason, job.reapHeld.reason, "and /api/jobs carries it for the row");
});

test("the hold is not a verdict: once the gateway's own clock stops moving, the next pass reaps", async (t) => {
  const { jobs, job } = await panel(t, { status: () => json(runDoc({ updatedAt: Date.now() / 1000 })) });
  assert.deepEqual(await jobs.sweepStalledRuns({ now: Date.now() }), [], "the first pass stands down");
  assert.ok(job.reapHeld, "and says so on the card");

  // The gateway is now frozen five minutes BEFORE the panel's last sighting: the run has said nothing since, so
  // this is the shape of a genuinely wedged run and the reap proceeds.
  const frozen = (Date.now() - 35 * MIN) / 1000;
  const again = await panel(t, { status: () => json(runDoc({ updatedAt: frozen })) });
  const reaped = await again.jobs.sweepStalledRuns({ now: Date.now() });
  assert.equal(reaped.length, 1, "a run whose gateway clock has stopped is reapable again");
  assert.equal(again.job.status, "interrupted");
  assert.equal(again.job.reapHeld, null, "the spent hold is cleared by the reap");
  assert.equal(again.job.reaped?.gateway?.status, "running", "the record says the gateway's last word was running");
});

test("a reaped run says what the gateway said in the pass that let it through", async (t) => {
  // `running`, but older than the panel's last sighting: the run's own clock stopped moving half an hour ago, so
  // this is the shape of a genuinely wedged run, and the reap proceeds.
  const stale = (Date.now() - 40 * MIN) / 1000;
  const { jobs, job } = await panel(t, { status: () => json(runDoc({ updatedAt: stale })) });
  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });

  assert.equal(reaped.length, 1, "the gateway is not moving this run, so its silence is the run's");
  assert.equal(job.status, "interrupted");
  assert.match(job.error, /nothing on the run's stream for 30m 00s/, "the reason still names the panel's window");
  assert.equal(job.reaped?.gateway?.status, "running", "the card can say the run still read running when it was reaped");
  assert.equal(job.reaped?.gateway?.lastEvent, "tool.started", "and which event was its last");
  assert.equal(jobs.summary(job).stuck?.gateway?.status, "running", "the chip's readout carries the same fact");
});

test("a gateway that cannot be asked holds nothing", async (t) => {
  const { jobs, job, calls } = await panel(t, { status: "unreachable" });
  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });

  assert.equal(reaped.length, 1, "an unreachable gateway is not evidence of a live run");
  assert.equal(job.status, "interrupted");
  assert.equal(job.reaped?.gateway?.reachable, false, "and the record says the gateway could not be asked");
  assert.equal(calls.filter((c) => c.url.endsWith("/stop")).length, 1, "the reap still takes the cancel path");
});

test("a new event clears the hold at once, without waiting for the next reaper pass", async (t) => {
  const { jobs, job } = await panel(t);
  assert.deepEqual(await jobs.sweepStalledRuns({ now: Date.now() }), []);
  assert.ok(job.reapHeld, "held first");

  jobs.consume(job, { event: "message.delta", run_id: RUN, delta: "still here ", seq: 18065 });
  assert.equal(job.reapHeld, null, "the panel is hearing the run again, so the hold has nothing left to say");
  assert.equal(jobs.summary(job).stuck, null, "and a run that just spoke draws no stuck chip");
});
