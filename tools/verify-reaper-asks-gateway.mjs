#!/usr/bin/env node
// DOES THE PANEL STOP A RUN THE GATEWAY SAYS IS ALIVE? (queue row 1022)
//
// Measured 2026-12-07 on job 58753b23 / run_8f1ba03e92e546a081a882626ff24c75. The panel restarted three times; from
// 19:24:56 to 19:41:29 the gateway answered 404 on `/v1/runs/<id>/events` while `GET /v1/runs/<id>` kept answering
// `running`, and at 19:41:32 the panel's own reaper stopped the run: "reaped: nothing on the run's stream for
// 10m 15s ... past its 3000s budget". Six files were salvaged from its tree in that same second, so the worker was
// working.
//
// This harness drives the SHIPPED store (lib/jobs.js) against a stub Runs API that has exactly that shape - a live
// run whose event transport is gone - and prints the three readings the row is about:
//
//   1. STREAM: a 404 on the run's own event route is read as a lost stream, once, and the card is polled from then
//      on (`live.stream` reads "off"). The base retried it forever and kept drawing "open".
//   2. REAP: a quiet card past its budget is HELD while the gateway says `running` with an `updated_at` newer than
//      the panel's last sighting. The base stopped it.
//   3. NOT A BLANKET REFUSAL: with the gateway's clock older than the last sighting (a genuinely wedged run), the
//      card is still reaped, and the record carries what the gateway said.
//
//   node tools/verify-reaper-asks-gateway.mjs                        # exit 0 = all three readings hold
//   PANEL_ROOT=<git archive of origin/main> node tools/verify-reaper-asks-gateway.mjs   # the red proof
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PANEL_ROOT ? path.resolve(process.env.PANEL_ROOT) : path.join(HERE, "..");
const MIN = 60_000;
const RUN = "run_8f1ba03e92e546a081a882626";

const home = mkdtempSync(path.join(os.tmpdir(), "wag-verify-reaper-home-"));
process.env.HERMES_HOME = home;
const { Jobs } = await import(pathToFileURL(path.join(ROOT, "lib", "jobs.js")).href);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readings = [];
const read = (name, value, ok) => {
  readings.push({ name, value, ok });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${value}`);
};

// The gateway: one live run, no event transport (the 404 the shipped gateway answers for a run whose stream was
// swept), and a status document whose `updated_at` the harness sets.
function makeGateway() {
  const state = { events: 0, status: "running", updatedAt: Date.now() / 1000 };
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      return json(res, 200, { version: "verify-reaper-stub", features: { run_submission: true, run_events_sse: true } });
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (!m) return json(res, 404, { error: { message: "not found" } });
    if ((m[2] || "") === "/events") {
      state.events += 1;
      return json(res, 404, { error: { message: `Run not found: ${m[1]}`, code: "run_not_found" } });
    }
    return json(res, 200, {
      object: "hermes.run",
      run_id: m[1],
      status: state.status,
      updated_at: state.updatedAt,
      created_at: state.updatedAt - 4000,
      last_event: "tool.started",
    });
  });
  return { state, listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))), close: () => { server.closeAllConnections?.(); return new Promise((r) => server.close(() => r())); } };
}

function panel(port, dir, { lastEventAt = Date.now() - 30 * MIN } = {}) {
  const jobs = new Jobs({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      apiServer: { url: `http://127.0.0.1:${port}`, key: "verify-key" },
      jobMaxRuntimeSeconds: 7200,
      defaultCwd: dir,
      jobStallQuietMinutes: 10,
    },
    onEvent: () => {},
    onLog: () => {},
    children: { killScope: () => 0 },
  });
  const job = {
    id: "verify-live-run",
    thread: "wtgui-verify-reaper-1022",
    runId: RUN,
    status: "running",
    prompt: "keep working",
    model: "test/model",
    budget: 3000,
    startedAt: new Date(Date.now() - 70 * MIN).toISOString(),
    lastEventAt,
    eventCount: 18064,
    lines: [{ kind: "init", text: `run ${RUN}`, at: Date.now() - 70 * MIN }],
    streamOpen: false,
  };
  jobs.jobs.set(job.id, job);
  return { jobs, job };
}
const cleanup = (jobs) => {
  for (const j of jobs.jobs.values()) {
    clearInterval(j.poller);
    clearTimeout(j.timer);
    clearInterval(j.statsTimer);
    try {
      j.ctrl?.abort();
    } catch {
      /* closed */
    }
  }
  clearInterval(jobs.titleSweep);
  clearInterval(jobs.approvalSweep);
  clearInterval(jobs.approvalReconcile);
};

const dir = mkdtempSync(path.join(os.tmpdir(), "wag-verify-reaper-"));
const gateway = makeGateway();
const port = await gateway.listen();

// ---- 1. the stream: a 404 on the run's events is a lost stream, said once, and the card is polled -------------
const first = panel(port, dir);
const follow = first.jobs.follow(first.job);
const deadline = Date.now() + 4000;
while (Date.now() < deadline && first.job.streamMode !== "poll") await sleep(25);
await sleep(300);
const live = first.jobs.summary(first.job).live;
first.job.ctrl?.abort();
await Promise.race([follow, sleep(500)]);
read("stream mode after a 404 on the run's events", String(first.job.streamMode || "not read"), first.job.streamMode === "poll");
read("live.stream, the read the card's pulse draws", String(live?.stream), live?.stream === "off");
read("events requests made (a 404 is not retried)", String(gateway.state.events), gateway.state.events === 1);
read(
  "the card says the gateway has no stream, once",
  String(first.job.lines.filter((l) => /no event stream for run/.test(String(l.text || ""))).length),
  first.job.lines.filter((l) => /no event stream for run/.test(String(l.text || ""))).length === 1,
);
cleanup(first.jobs);

// ---- 2. the reap: held while the gateway says running and has moved since the panel's last sighting ----------
gateway.state.updatedAt = Date.now() / 1000;
const second = panel(port, dir);
const held = await second.jobs.sweepStalledRuns({ now: Date.now() });
read("runs reaped while the gateway says running and wrote after the panel last heard it", String(held.length), held.length === 0);
read("the card stays live", String(second.job.status), second.job.status === "running");
read("the hold, carried on the card", second.job.reapHeld ? `updated_at ${new Date(second.job.reapHeld.updatedAt).toISOString()} > last heard ${new Date(second.job.reapHeld.sawAt).toISOString()}` : "none", Boolean(second.job.reapHeld));
read("the hold, carried to /api/jobs", String(Boolean(second.jobs.summary(second.job).reapHeld)), Boolean(second.jobs.summary(second.job).reapHeld));
cleanup(second.jobs);

// ---- 3. not a blanket refusal: a gateway clock older than the last sighting still reaps -----------------------
gateway.state.updatedAt = (Date.now() - 45 * MIN) / 1000;
const third = panel(port, dir);
const reaped = await third.jobs.sweepStalledRuns({ now: Date.now() });
read("runs reaped once the gateway's own clock has stopped moving", String(reaped.length), reaped.length === 1);
read("the record says what the gateway's last word was", String(third.job.reaped?.gateway?.status || "none"), third.job.reaped?.gateway?.status === "running");
cleanup(third.jobs);

await gateway.close();
rmSync(dir, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });

const bad = readings.filter((r) => !r.ok);
console.log(`\n${readings.length - bad.length}/${readings.length} readings hold against ${ROOT}`);
// The exit code IS the verdict; nothing here calls process.exit(), because tearing the process down under a socket
// that is still closing is what prints a libuv assertion after a clean run.
process.exitCode = bad.length ? 1 : 0;
