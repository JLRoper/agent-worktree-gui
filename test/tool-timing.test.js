// The run record's per-call tool duration.
//
// The report (docs/reports/terminal-call-latency-2026-11-11.html) could not find a slow call from the run record:
// jobs.json carried the turn's total (`durationMs`) and its console lines, but nothing per tool call. The console
// prints `↳ terminal · 1.25s`, and the same number has to land in the record, with the call's own preview, so an
// investigation starts from jobs.json instead of re-running the turn.
//
// This test drives the real event path over HTTP: a real child process is timed here, its measured duration is sent
// as the gateway's `tool.completed.duration` (seconds), and the assertion is on BOTH `summary()` (what /api/jobs
// answers) and the persisted jobs.json (what a later investigation reads).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeoutMs = 10_000, stepMs = 25, what = "condition" } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > until) throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}`);
    await sleep(stepMs);
  }
}

// One run, its events numbered from 0. The stream stays open until the test closes it, so the panel's subscriber
// is the real one and the completion is the real event the console draws.
function makeStub() {
  const state = { connections: [], seq: -1, status: "running" };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const json = (code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/v1/capabilities") {
      return json(200, { version: "timing-stub", features: { run_submission: true, run_events_sse: true } });
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      req.resume();
      return json(200, { run_id: "run_timing_1", status: "running" });
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (!m) return json(404, { error: { message: "not found" } });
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
    return json(200, { run_id: m[1], status: state.status, output: "" });
  });
  const send = (events) => {
    const conn = [...state.connections].reverse().find((c) => c.open);
    if (!conn) throw new Error("no open stream to send on");
    for (const evt of events) {
      state.seq += 1;
      conn.res.write(`id: ${state.seq}\ndata: ${JSON.stringify({ ...evt, run_id: "run_timing_1", seq: state.seq })}\n\n`);
    }
  };
  return {
    state,
    send,
    listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))),
    close: () => {
      for (const c of state.connections) if (c.open) c.res.end();
      server.closeAllConnections?.();
      return new Promise((r) => server.close(() => r()));
    },
  };
}

function makeJobs(dir, url) {
  const jobs = new Jobs({
    config: { apiServer: { url }, jobsFile: path.join(dir, "jobs.json"), defaultCwd: dir, jobMaxRuntimeSeconds: 3600 },
    onEvent: () => {},
    onLog: () => {},
  });
  jobs.dispose = () => {
    for (const j of jobs.jobs.values()) {
      clearTimeout(j.timer);
      clearTimeout(j.persistTimer);
      clearInterval(j.poller);
      clearInterval(j.statsTimer);
      try {
        j.ctrl?.abort();
      } catch {
        /* an aborted stream is the point */
      }
    }
    clearTimeout(jobs.persistTimer);
  };
  return jobs;
}

test("a completed tool call's measured duration lands in the summary and in jobs.json", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-tool-timing-"));
  const stub = makeStub();
  const port = await stub.listen();
  const jobs = makeJobs(dir, `http://127.0.0.1:${port}`);
  t.after(async () => {
    jobs.dispose();
    await stub.close();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch {
      /* a measureTree git handle on Windows; the OS temp is throwaway */
    }
  });

  const job = await jobs.create({ prompt: "time one real command", cwd: dir, existing: true, thread: "wtgui-timing-1" });
  const live = () => jobs.jobs.get(job.id);
  assert.equal(job.status, "running", `the stub accepted the run: ${job.error || ""}`);
  await waitFor(() => stub.state.connections.length === 1, { what: "the subscriber to open the stream" });

  // A REAL call, timed here. The probe is a child Node process that sleeps 250 ms, so the number below is not a
  // fixture constant: it is what this host actually spent starting and running the command.
  const startedAt = performance.now();
  execFileSync(process.execPath, ["-e", "setTimeout(() => {}, 250)"], { stdio: "ignore" });
  const measuredMs = performance.now() - startedAt;
  assert.ok(measuredMs >= 250, `the probe really ran: ${measuredMs.toFixed(1)} ms`);

  stub.send([{ event: "tool.started", tool: "terminal", preview: "node -e setTimeout 250" }]);
  await waitFor(() => live().eventCount === 1, { what: "tool.started" });
  stub.send([{ event: "tool.completed", tool: "terminal", duration: measuredMs / 1000, error: false, preview: "done" }]);
  await waitFor(() => live().eventCount === 2, { what: "tool.completed" });

  const expected = Math.round(measuredMs);
  const summary = jobs.summary(live());
  assert.equal(summary.toolTimings.length, 1, "one call, one timing");
  assert.equal(summary.toolCallCount, 1, "one call, one on the turn's own counter (queue row 1121)");
  assert.equal(summary.toolCallCap, 200, "the cap the page judges a legacy turn's trimmed list against");
  assert.equal(summary.toolTimings[0].tool, "terminal");
  assert.equal(summary.toolTimings[0].ms, expected, "the gateway's seconds are recorded as milliseconds");
  assert.equal(summary.toolTimings[0].call, "node -e setTimeout 250", "the record names the command, not just the tool");
  assert.equal(summary.toolTimings[0].error, false);

  // The persisted record is the one a later investigation reads. schedulePersist debounces 700 ms.
  await waitFor(
    () => {
      try {
        const store = JSON.parse(readFileSync(path.join(dir, "jobs.json"), "utf8"));
        return (store.jobs || []).some((j) => j.id === job.id && j.toolTimings?.[0]?.ms === expected);
      } catch {
        return false;
      }
    },
    { timeoutMs: 5000, what: "the timing in jobs.json" },
  );
  const persisted = JSON.parse(readFileSync(path.join(dir, "jobs.json"), "utf8")).jobs.find((j) => j.id === job.id);
  assert.equal(persisted.toolTimings[0].call, "node -e setTimeout 250");
  assert.equal(persisted.toolTimings[0].ms, expected);
  // The counter is written with the card, not re-derived on the way back: a restart that lost it would fall back to
  // the trimmed list and shrink a long turn's figure.
  assert.equal(persisted.toolCallCount, 1);

  console.log(`tool timing: recorded ${persisted.toolTimings[0].ms} ms for a real ${measuredMs.toFixed(1)} ms child process`);
});

// THE TURN'S TOOL-CALL COUNTER (queue row 1121). `toolTimings` is capped so jobs.json stays bounded, which makes its
// length a FLOOR once a turn passes the cap; the counter is what the turn head draws, and it has to keep rising after
// the list stops. Driven through the SAME method the run's stream calls, once per event, so what is measured here is
// the production path and not a re-implementation of it.
test("the tool-call counter keeps counting after the timing list is trimmed", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-tool-count-"));
  const jobs = makeJobs(dir, "http://127.0.0.1:9");
  t.after(() => {
    jobs.dispose();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch {
      /* the OS temp is throwaway */
    }
  });
  jobs.schedulePersist = () => {}; // this test measures the counting, not the write (the test above owns that)
  const job = {
    id: "count-1",
    thread: "wtgui-count-1",
    status: "done",
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    toolTimings: [],
    lines: [],
  };
  for (let i = 0; i < 205; i += 1) {
    Jobs.prototype.noteToolDone.call(jobs, job, { event: "tool.completed", tool: "terminal", duration: 0.01, error: false });
  }
  // The list held at its cap, the counter did not.
  assert.equal(job.toolTimings.length, 200, "the timing list is capped at 200 entries");
  assert.equal(job.toolCallCount, 205, "the counter kept counting past the trim");
  const summary = jobs.summary(job);
  assert.equal(summary.toolCallCount, 205, "the summary carries the count, beside contextGrowth");
  assert.equal(summary.toolCallCap, 200);
  assert.equal(summary.toolTimings.length, 200);
});

// A RESTART KEEPS IT (queue row 1121). The store is read back the way the panel reads it at boot, and the record it
// restores must still carry the counter: without it the head would draw the trimmed list's "200+" over a turn that
// really made 214 calls.
test("a record restored from the store still carries its tool-call count", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-tool-count-restore-"));
  const at = new Date().toISOString();
  const record = {
    id: "count-restored",
    thread: "wtgui-count-restored",
    turn: 7,
    prompt: "a turn that made 214 tool calls",
    status: "done",
    startedAt: at,
    endedAt: at,
    lines: [],
    // What the store writes for a turn past the cap: the last 200 timings, and the count that knows better.
    toolTimings: Array.from({ length: 200 }, () => ({ tool: "terminal", ms: 20, call: "", at, error: false, id: null })),
    toolCallCount: 214,
  };
  writeFileSync(path.join(dir, "jobs.json"), JSON.stringify({ savedAt: at, jobs: [record] }, null, 0), "utf8");
  const jobs = makeJobs(dir, "http://127.0.0.1:9");
  t.after(() => {
    jobs.dispose();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch {
      /* the OS temp is throwaway */
    }
  });
  const restored = jobs.jobs.get("count-restored");
  assert.ok(restored, `the store's record was not restored: ${[...jobs.jobs.keys()].join(", ")}`);
  assert.equal(restored.toolCallCount, 214, "the counter did not survive the restart");
  const summary = jobs.summary(restored);
  assert.equal(summary.toolCallCount, 214);
  assert.equal(summary.toolCallCap, 200);
});
