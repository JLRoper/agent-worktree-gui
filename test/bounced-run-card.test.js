// AFTER A PANEL BOUNCE A RE-ATTACHED RUN KEEPS RUNNING BUT ITS CARD FREEZES (queue row 1636).
//
// MEASURED, one window, 13:00 to 13:05Z on run 7a209ed1 right after the 3.72.1 to 3.72.4 bounce:
//
//   * the job record's `toolCallCount` read 161 before the bounce and 136 after it, and stayed 136 across two samples
//     75 s apart - a number that went BACKWARDS and then froze;
//   * its `lines` list held 60 entries and gained ZERO, with the panel's own dim line "reap stood down: the run's tree
//     is still being worked in - a child is alive in it (pid 64068)" as the last thing on it;
//   * `lastActiveAt` DID advance 69 s while nothing else did, so the field a manager is told to trust for liveness was
//     touched by something other than the worker;
//   * that pid was already gone when a reader went to look, and the run was in fact ALIVE (two commits in the hour and
//     three bash children carrying the tree path, inside the sampling window).
//
// The three repairs these cases pin:
//
//   1. a re-attach asks the gateway for the run's WHOLE event list and rebuilds the count and the lines from it, so the
//      count never falls and the lines are the run's rather than a 60-line truncation of them;
//   2. `lastActiveAt` is the WORKER's own activity (the event's own stamp), the session's stamp travels as
//      `sessionActiveAt`, and the panel's own beat has its own field (`panelBeatAt`);
//   3. a stand-down records the child's own probe - does that pid still exist, and what is its command line - and the
//      card's quiet chip answers the standing rule (completed tool result, no child alive, no approval) with `stalled`.
//
//   node --test test/bounced-run-card.test.js
//
// WHAT IS DRIVEN: a real `Jobs` store over real HTTP against a stub Runs API (`load()`, `reconcileRestored()`,
// `reattachRestored()` and `follow()` all run as shipped), plus the record's own reads on a card in the store.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";

process.env.HERMES_HOME = await mkdtemp(path.join(os.tmpdir(), "wtgui-bounced-home-"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN = 60_000;
const RUN = "run_7a209ed1c4a04f2083d7b1a6e5c9";
const THREAD = "wtgui-after-a-panel-bounce-a-re-at-ad0b4f";

async function waitFor(fn, { timeoutMs = 10_000, stepMs = 20, what = "condition" } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > until) throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}`);
    await sleep(stepMs);
  }
}

// THE GATEWAY'S OWN EVENT LIST, as the runs API serves it: `id: <seq>` plus one JSON `data:` line per frame, the whole
// retained backlog replayed from the seq the subscriber asks after. `script` is the backlog; `later` is pushed after the
// replay, the way a live run keeps talking.
function makeGateway({ script = [], truncated = null, later = [], laterDelayMs = 300 } = {}) {
  const state = { lastEventId: [], streams: 0, sent: 0, live: [] };
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const frame = (seq, evt) => `id: ${seq}\ndata: ${JSON.stringify({ run_id: RUN, seq, ...evt })}\n\n`;
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      return json(res, 200, { version: "bounce-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } });
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (!m) return json(res, 404, { error: { message: "not found" } });
    if ((m[2] || "") === "/events") {
      state.streams += 1;
      const asked = req.headers["last-event-id"];
      state.lastEventId.push(asked === undefined ? null : String(asked));
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": open\n\n");
      if (truncated !== null) res.write(`data: ${JSON.stringify({ event: "replay.truncated", run_id: RUN, oldest_retained_seq: truncated })}\n\n`);
      for (const evt of script) res.write(frame(evt.seq, evt));
      state.sent = script.length;
      // Whatever the run says AFTER the replay is written from a timer, so the stream is a live one and the assertion
      // about the replay is not racing the next event.
      for (const evt of later) state.live.push(evt);
      const pump = setInterval(() => {
        const next = state.live.shift();
        if (next) res.write(frame(next.seq, next));
      }, laterDelayMs);
      const keep = setInterval(() => res.write(": keepalive\n\n"), 250);
      req.on("close", () => {
        clearInterval(pump);
        clearInterval(keep);
      });
      return;
    }
    return json(res, 200, { object: "hermes.run", run_id: m[1], status: "running", updated_at: Date.now() / 1000, created_at: Date.now() / 1000 - 3600, last_event: "tool.completed" });
  });
  return {
    state,
    listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))),
    close: () => {
      server.closeAllConnections?.();
      return new Promise((r) => server.close(() => r()));
    },
  };
}

// A store written by a panel that died mid-run, with the count and the console a bounce leaves behind: the last snapshot
// of the counter (`storedCalls`) and a tail of lines, one of them the panel's own.
async function restoredPanel(t, { port, storedCalls = 1, storedSeq = 7, lines = null } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-bounced-"));
  const jobsFile = path.join(dir, "jobs.json");
  const card = {
    id: "8b71a894",
    thread: THREAD,
    turn: 1,
    reply: false,
    existing: false,
    assistant: false,
    prompt: "read the row",
    cwd: dir,
    status: "running",
    runId: RUN,
    lastSeq: storedSeq,
    eventCount: storedSeq + 1,
    lastEventAt: Date.now() - 40 * MIN,
    startedAt: new Date(Date.now() - 68 * MIN).toISOString(),
    toolCallCount: storedCalls,
    lines: lines || [
      { kind: "init", text: `run ${RUN}`, at: Date.now() - 68 * MIN },
      { kind: "tool", text: "⏺ bash · npm test", at: Date.now() - 50 * MIN, src: "run" },
      { kind: "dim", text: "⇢ the brief was posted", at: Date.now() - 68 * MIN },
    ],
    budget: 5400,
    artifacts: [],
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
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { jobs, job: jobs.jobs.get("8b71a894"), logs, dir };
}

// The run's own list: three completed tool results, two calls, text, and a status frame. `stamp` is the instant the
// gateway put on each event, which is the clock the worker's activity is dated by.
const runList = (stamp = Date.now() - 5 * MIN) => [
  { seq: 0, event: "message.delta", delta: "starting the pass\n", timestamp: stamp / 1000 },
  { seq: 1, event: "tool.started", tool: "bash", preview: "npm run test:changed", timestamp: stamp / 1000 },
  { seq: 2, event: "tool.completed", tool: "bash", preview: "ok 12", duration: 1.5, timestamp: stamp / 1000 },
  { seq: 3, event: "tool.started", tool: "read_file", preview: "lib/jobs.js", timestamp: stamp / 1000 },
  { seq: 4, event: "tool.completed", tool: "read_file", preview: "10400 lines", duration: 0.2, timestamp: stamp / 1000 },
  { seq: 5, event: "tool.started", tool: "bash", preview: "git status", timestamp: stamp / 1000 },
  { seq: 6, event: "tool.completed", tool: "bash", preview: "clean", duration: 0.4, timestamp: stamp / 1000 },
  { seq: 7, event: "hermes.status", kind: "thinking", text: "deciding what to read", timestamp: stamp / 1000 },
];

// ---------------------------------------------------------------------------------------------
// 1. the re-attach asks for the run's WHOLE list, and rebuilds the count and the lines from it
// ---------------------------------------------------------------------------------------------
test("a re-attach rebuilds the card's count and lines from the gateway's own event list", async (t) => {
  const list = runList();
  const gateway = makeGateway({ script: list });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job, logs } = await restoredPanel(t, { port, storedCalls: 1, storedSeq: 7 });

  await jobs.reconcileRestored();
  assert.equal(job.status, "running", "the gateway still has the run, so the card is live again");
  await waitFor(() => gateway.state.streams >= 1, { what: "the re-attached card to subscribe" });
  await waitFor(() => job.toolCallCount > 1, { what: "the replay to rebuild the tool count" });

  // THE WHOLE LIST, NOT THE TAIL: no resume cursor is sent, so the gateway answers with every event it retains.
  assert.deepEqual(gateway.state.lastEventId, [null], "the subscribe carried no Last-Event-ID, so the run's own list is what came back");
  assert.equal(job.lastSeq, 7, "the cursor is the last event of the replay, and it is the gateway's own seq");

  const runLines = (job.lines || []).filter((l) => l && l.src === "run");
  assert.equal(job.toolCallCount, 3, "three completed tool results in the run's own list, so three calls - not the store's stale 1");
  assert.ok(runLines.length >= list.length - 1, `the console carries the run's own lines (${runLines.length} for ${list.length} events), not the store's three lines`);
  assert.ok(
    (job.lines || []).some((l) => String(l.text || "").includes("the brief was posted")),
    "the panel's own note survives the rebuild - it is the panel's account, and the gateway never had it",
  );
  assert.equal(job.countFrom?.source, "gateway-events", "the card records where the count came from");
  assert.equal(job.countFrom?.truncated, false, "a complete list is exact, so the count is not a floor");

  // THE WORKER'S OWN CLOCK, from the events' own stamps: the replay happened just now, and none of it dates the run to
  // the panel's own reading of the clock.
  const summary = jobs.summary(job);
  assert.ok(summary.lastActiveAt <= Date.now() - 4 * MIN, "lastActiveAt is the worker's own last event, not the replay's arrival");
  assert.ok(summary.panelBeatAt > Date.now() - MIN, "and the panel's own beat is the panel's, served beside it");
  assert.equal(summary.countFrom?.source, "gateway-events", "the summary serves the count's provenance");

  // And one line on the transcript says the rebuild happened, in the card's own dim voice.
  assert.ok(
    (job.lines || []).some((l) => /re-read from the gateway's own event list/.test(String(l.text || ""))),
    "the card says its lines were re-read from the run's own list",
  );
  assert.ok(logs.some((l) => /re-attached instead of writing it off/.test(l)), "the re-attach is journalled");
});

// ---------------------------------------------------------------------------------------------
// 2. a genuinely working run: its lines resume
// ---------------------------------------------------------------------------------------------
test("a re-attached run that is genuinely working shows its lines resuming", async (t) => {
  const list = runList();
  const gateway = makeGateway({
    script: list,
    later: [{ seq: 8, event: "tool.started", tool: "bash", preview: "git commit -m feat", timestamp: Date.now() / 1000 }],
  });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job } = await restoredPanel(t, { port, storedCalls: 1, storedSeq: 7 });
  const before = (job.lines || []).length;

  await jobs.reconcileRestored();
  await waitFor(() => job.toolCallCount === 3, { what: "the replay to land" });

  await waitFor(() => (job.lines || []).some((l) => String(l.text || "").includes("git commit -m feat")), {
    what: "the run's next event to become a line",
  });
  assert.ok((job.lines || []).length > before, "the console grew past the store's own lines: a live run's lines resume after a re-attach");
  assert.ok(job.workerAt > Date.now() - 2 * MIN, "and the worker's clock moved with the run's own event");
});

// ---------------------------------------------------------------------------------------------
// 3. a truncated list is a FLOOR, never a smaller number
// ---------------------------------------------------------------------------------------------
test("a re-attach whose replay is truncated keeps the stored count and reports it as a floor", async (t) => {
  // The gateway's ring kept events from seq 4 on: the run's first calls are gone, so the stored count is the only record
  // of them.
  const gateway = makeGateway({
    script: [
      { seq: 4, event: "tool.completed", tool: "read_file", preview: "10400 lines", duration: 0.2, timestamp: Date.now() / 1000 },
      { seq: 5, event: "tool.started", tool: "bash", preview: "git status", timestamp: Date.now() / 1000 },
      { seq: 6, event: "tool.completed", tool: "bash", preview: "clean", duration: 0.4, timestamp: Date.now() / 1000 },
      { seq: 7, event: "hermes.status", kind: "thinking", text: "deciding what to read", timestamp: Date.now() / 1000 },
    ],
    truncated: 4,
    later: [{ seq: 8, event: "tool.completed", tool: "bash", preview: "done", duration: 0.1, timestamp: Date.now() / 1000 }],
  });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job } = await restoredPanel(t, { port, storedCalls: 10, storedSeq: 7 });

  await jobs.reconcileRestored();
  await waitFor(() => job.countFrom?.truncated === true, { what: "the truncation to be recorded" });
  assert.equal(job.toolCallCount, 10, "the stored count stands: a truncated list can only add to it, never replace it");

  await waitFor(() => job.toolCallCount === 11, { what: "the call the panel had not counted to be added" });
  assert.equal(job.countFrom.truncated, true, "and the figure keeps its floor marking");
  assert.equal(jobs.summary(job).countFrom?.truncated, true, "the card serves the floor, so the head can draw the '+'");
});

// ---------------------------------------------------------------------------------------------
// 4. the stall read: the standing rule, answered with the child's own probe
// ---------------------------------------------------------------------------------------------
function cardPanel(t, card = {}, config = {}) {
  const jobs = new Jobs({
    config: { jobsFile: null, apiServer: { url: "http://gateway.test", key: "k" }, jobStallQuietMinutes: 10, ...config },
    onEvent: () => {},
    onLog: () => {},
    children: { killScope: () => 0 },
  });
  const job = {
    id: "job-dead",
    thread: THREAD,
    runId: RUN,
    status: "running",
    prompt: "read the row",
    cwd: null,
    startedAt: new Date(Date.now() - 90 * MIN).toISOString(),
    lastEventName: "tool.completed",
    workerAt: Date.now() - 40 * MIN,
    lastEventAt: Date.now() - 40 * MIN,
    lines: [{ kind: "tool-out", text: "  ↳ bash · ok 12", at: Date.now() - 40 * MIN, src: "run" }],
    ...card,
  };
  jobs.jobs.set(job.id, job);
  t.after(() => {
    for (const key of ["titleSweep", "approvalSweep", "approvalReconcile", "statsTimer", "persistTimer"]) {
      if (jobs[key]) clearInterval(jobs[key]);
      if (jobs[key]) clearTimeout(jobs[key]);
    }
  });
  return { jobs, job };
}

const probeOf = (at = Date.now(), over = {}) => ({
  pid: 64068,
  exists: false,
  name: "node.exe",
  commandLine: "node C:/ProjectDevelopment/agent-worktree-gui/.worktrees/x/tools/test-changed.mjs",
  at: new Date(at).toISOString(),
  ...over,
});

test("a re-attached run whose child is gone reads stalled, quoting the probe rather than a pid", async (t) => {
  const { jobs, job } = cardPanel(t, { childProbe: probeOf(Date.now() - 30_000) });
  const stuck = jobs.stuckOf(job);

  assert.equal(stuck?.state, "quiet", "the card is quiet past the window");
  assert.equal(stuck.stalled, true, "a completed tool result, no child alive and no approval is a stall");
  assert.match(stuck.stallWhy, /already gone/, "the child fact is the probe's answer, not a pid");
  assert.match(stuck.stallWhy, /test-changed\.mjs/, "and it quotes the command line the child was running");
  assert.equal(stuck.child?.commandLine, job.childProbe.commandLine, "the record carries the child's own command line");
  assert.equal(stuck.child?.pid, 64068);
  assert.equal(stuck.approvalOpen, false);
  assert.equal(stuck.lastEvent?.completedTool, true, "the first fact of the standing rule is stated, not inferred");
});

test("a run whose child died reads stalled even while the panel's beat moves", async (t) => {
  // THE MEASURED SHAPE: the panel wrote a line ten seconds ago (its own reap standing down), the worker last spoke
  // forty minutes ago, and the child it named is gone.
  const { jobs, job } = cardPanel(t, {
    childProbe: probeOf(Date.now() - 20_000),
    lines: [
      { kind: "tool-out", text: "  ↳ bash · ok 12", at: Date.now() - 40 * MIN, src: "run" },
      { kind: "dim", text: "⏸ reap stood down: the run's tree is still being worked in - a child has the tree on its command line (pid 64068, node.exe)", at: Date.now() - 10_000 },
    ],
  });
  const summary = jobs.summary(job);
  const stuck = jobs.stuckOf(job);

  assert.ok(summary.panelBeatAt > Date.now() - MIN, "the panel's own beat is fresh");
  assert.ok(summary.lastActiveAt <= Date.now() - 39 * MIN, "and it is NOT the worker's clock: lastActiveAt is 40 minutes old");
  assert.ok(summary.lastActiveAt !== summary.panelBeatAt, "the two clocks are separate fields");
  assert.equal(stuck.stalled, true, "a fresh panel beat does not make a dead child alive: the run reads stalled");
  assert.equal(stuck.panelBeatAt, summary.panelBeatAt, "the chip is served the same beat the card is");
});

test("a child probe older than the quiet window is not evidence, and the stall question stays open", async (t) => {
  const { jobs, job } = cardPanel(t, { childProbe: probeOf(Date.now() - 45 * MIN) });
  const stuck = jobs.stuckOf(job);
  assert.equal(stuck.stalled, null, "an expired probe answers nothing about now");
  assert.match(stuck.stallWhy, /older than the quiet window/);
});

test("a live approval keeps a quiet run off the stall verdict", async (t) => {
  const { jobs, job } = cardPanel(t, { childProbe: probeOf(Date.now() - 5_000), approval: { command: "rm -rf build", choices: ["yes", "no"] } });
  const stuck = jobs.stuckOf(job);
  assert.equal(stuck.stalled, false, "a parked run is waiting on a person, not stalled");
  assert.match(stuck.stallWhy, /approval is open/);
});

// ---------------------------------------------------------------------------------------------
// 5. the stand-down record: the child's probe, and a correction when it leaves
// ---------------------------------------------------------------------------------------------
test("a stood-down reap records the child's probe (existence and command line), not a bare pid", async (t) => {
  const tree = path.join(os.tmpdir(), "wtgui-bounced-tree");
  const probes = [];
  const { jobs, job } = cardPanel(
    t,
    {
      cwd: tree,
      lastEventAt: Date.now() - 40 * MIN,
      workerAt: Date.now() - 40 * MIN,
      startedAt: new Date(Date.now() - 90 * MIN).toISOString(),
      lines: [{ kind: "init", text: "run", at: Date.now() - 90 * MIN }],
    },
    {
      // The tree read names a child; the probe is the fresh question about it.
      treeLivenessFor: async () => ({
        live: [{ pid: 64068, name: "node.exe", startedAt: null, commandLine: "node C:/ProjectDevelopment/agent-worktree-gui/.worktrees/x/tools/test-changed.mjs" }],
        fresh: null,
        newest: null,
        tableAt: Date.now() - 2_000,
      }),
      childProbeFor: async (pid) => {
        probes.push(pid);
        return { pid, exists: false, name: "node.exe", commandLine: "node C:/ProjectDevelopment/agent-worktree-gui/.worktrees/x/tools/test-changed.mjs", at: new Date().toISOString() };
      },
    },
  );
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/stop")) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });

  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });
  assert.deepEqual(reaped, [], "the stand-down holds the reap on the pass that saw the child");
  assert.deepEqual(probes, [64068], "the pass probed the pid it named, once");
  assert.equal(job.treeExempt?.probe?.exists, false, "the record says the pid was already gone when probed");
  assert.match(job.treeExempt?.probe?.commandLine, /test-changed\.mjs/, "and carries the command line, so a reader can re-check it");
  assert.ok(job.treeExempt?.probe?.at, "and when the probe was taken");
  assert.match(job.treeExempt?.reason || "", /already gone when probed/, "the sentence says the evidence expired");
  assert.match(job.treeExempt?.reason || "", /test-changed\.mjs/, "and quotes what the child was running");
  assert.equal(job.childProbe?.pid, 64068, "the card keeps the probe for its own stall read");
});
