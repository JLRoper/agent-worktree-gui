// A STATUS READ THAT CANNOT BE MADE IS NOT AN ENDING (queue row 1222).
//
// Measured 2026-12-18 at 03:09:51Z, with the panel healthy and the gateway up: the board painted six LIVE runs
// `unknown` and fired six `[watch] watch finished ... ended failed` lines for them in one message. None of the six
// had failed; read a minute later the run store showed all six running with advancing tool counts. It happened
// again at the 06:20 bounce, where a watch fired "ended failed" for run ae359443 two seconds before the restore
// reconcile re-attached the very same run as running.
//
// The two layers are separate facts and this file pins both:
//
//   * THE CARD. A status read that answers 5xx (or nothing at all) is a fact about the QUESTION, not about the
//     run: the card becomes `unknown`, retryable, with no clock stopped and no completion written - never
//     `failed`. The bounded re-read and the orphan sweep are the retry, and the run's own terminal answer settles
//     the card exactly once when it arrives.
//   * THE WATCH. A watch over such a run stays OPEN across those reads. It used to settle the moment the card
//     stopped looking live (`endedAtMs` fell back to the last line, which the unreadable read itself had just
//     written) and word the settle through `wordForStatus`, which mapped `unknown` onto `failed`. A real ending
//     still closes it, once, on the run's own word.
//
//   node --test test/transient-status-read-watch.test.js
//
// WHAT IS DRIVEN: the shipped `Jobs` store against a stub Runs API on an ephemeral port, and the shipped
// `Assistant` over that store. No panel process is started and the live gateway is never touched.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Assistant } from "../lib/assistant.js";
import { Jobs } from "../lib/jobs.js";

const dir = mkdtempSync(path.join(tmpdir(), "wtgui-transient-status-"));
const work = path.join(dir, "work");
mkdirSync(work, { recursive: true });
const START = "2026-12-18T03:09:00.000Z";
const LAST = "2026-12-18T03:09:40.000Z";
const THREAD = "wtgui-transient-status-read";
let seq = 0;

// A gateway whose status route answers a scripted sequence, ONE ENTRY PER STATUS READ. The last entry repeats, so
// a read that should not happen is caught rather than hidden behind a 404. The events route is held open, the way
// the real gateway holds a live run's stream.
function makeGateway(script) {
  const state = { reads: 0, hits: [] };
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const parts = String(req.url || "").split("/").filter(Boolean);
    if (parts[0] === "v1" && parts[1] === "capabilities") {
      return json(res, 200, { version: "transient-status-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } });
    }
    const id = parts[2] ? decodeURIComponent(parts[2]) : "";
    const sub = parts[3] || "";
    state.hits.push(`${sub || "status"} ${id}`);
    if (sub === "events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": attached\n\n");
      const timer = setInterval(() => res.write(": held\n\n"), 300);
      req.on("close", () => clearInterval(timer));
      return;
    }
    if (sub) return json(res, 404, { error: { message: "not here", code: "no_route" } });
    const answer = script[Math.min(state.reads, script.length - 1)];
    state.reads += 1;
    // What the card read while this answer was still in flight: a test can watch the retry without racing it.
    if (typeof state.onRead === "function") {
      try {
        state.onRead(state.reads);
      } catch {
        /* a listener that throws is not a reason to stop answering */
      }
    }
    if (answer === 500) return json(res, 500, { error: { message: "internal error" } });
    if (answer === 404) return json(res, 404, { error: { message: "Run not found", code: "run_not_found" } });
    return json(res, 200, answer);
  });
  return {
    state,
    server,
    listen: () => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}

// The card the outgoing panel's store held mid-turn. `load()` restores it unresolved, which is the state the
// measured defect found: the panel has not been told whether the run is alive.
const card = (id, runId) => ({
  id,
  thread: THREAD,
  turn: 1,
  prompt: "the turn behind the transient status read",
  cwd: work,
  sessionId: THREAD,
  status: "running",
  exitCode: null,
  startedAt: START,
  endedAt: null,
  runId,
  worktree: false,
  existing: false,
  lines: [{ kind: "tool", lid: 1, at: Date.parse(LAST), text: "terminal · build it" }],
});

// The two-read budget of `confirmRunStatus`, spent in milliseconds: production is six reads over about thirty
// seconds, and what this file measures is which ANSWERS the card is allowed to take, not how long it waits.
const FAST_RETRY = { attempts: 2, delaysMs: [1], timeoutMs: 1500 };

async function boot(t, { script, id = "j-transient", runId = "run_transient", withAssistant = false } = {}) {
  const gw = makeGateway(script);
  const url = await gw.listen();
  const store = path.join(dir, `jobs-${++seq}.json`);
  writeFileSync(store, JSON.stringify({ savedAt: START, jobs: [card(id, runId)] }), "utf8");
  const jobs = new Jobs({
    config: { jobsFile: store, defaultCwd: work, assistantCwd: path.join(dir, "assistant"), apiServer: { url, key: "test-key" } },
    runStatusRetry: FAST_RETRY,
    onEvent: () => {},
    onLog: () => {},
  });
  let assistant = null;
  if (withAssistant) {
    assistant = new Assistant({
      config: {
        jobsFile: store,
        assistantFile: path.join(dir, `assistant-${seq}.json`),
        charterFile: path.join(dir, `charter-${seq}.md`),
        defaultCwd: work,
      },
      jobs,
      getProjects: () => [],
      onEvent: () => {},
      onLog: () => {},
    });
    assistant.say = async (text, opts = {}) => ({ id: `said-${opts.origin || "turn"}`, text: String(text) });
  }
  t.after(async () => {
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
    clearInterval(jobs.ownerSweep);
    clearInterval(jobs.clarifySweep);
    clearTimeout(jobs.persistTimer);
    if (assistant) {
      if (assistant.wakeTimer) clearTimeout(assistant.wakeTimer);
      if (assistant.settleTimer) clearTimeout(assistant.settleTimer);
      if (assistant.timer) clearInterval(assistant.timer);
    }
    await gw.close();
  });
  return { jobs, gw, assistant };
}

// The card as this process holds a run it started: live, with no stream open. `load()` restores one unresolved;
// this is the other half of the measured case, a run the panel was watching when a status read failed.
function liveCard(j) {
  j.status = "running";
  j.awaitingGateway = false;
  j.reconciled = true;
  j.restoredLive = false;
  j.streamOpen = false;
  return j;
}

const lineText = (j) => (j.lines || []).map((l) => String(l.text || "")).join("\n");
const resultLines = (j) => (j.lines || []).filter((l) => /^run (completed|failed|cancelled|interrupted) in the gateway/.test(String(l.text || "")));
const watchNotices = (assistant) => assistant.alerts.filter((a) => /^watch finished: /.test(String(a.title || "")));

test("a card ridden through two transient status reads never reads failed, and settles once on the real ending", async (t) => {
  const { jobs, gw } = await boot(t, {
    // The first round is two 500s and then a 200 that carries no status word at all: the partial answer that used
    // to be read as proof of life. The second round is another 500, and the last read is the run's real ending.
    script: [500, 500, { run_id: "run_transient" }, 500, { run_id: "run_transient", status: "completed", output: "the work landed", execution_generation: 1 }],
  });
  const j = jobs.jobs.get("j-transient");
  assert.equal(j.status, "unknown", "the store restored the card unresolved: nothing has been asked yet");
  assert.equal(j.awaitingGateway, true, "and the question is still owed");
  liveCard(j);
  // WHAT THE CARD READ WHILE EACH ANSWER WAS IN FLIGHT. A retry must not flip the card to unknown or failed on
  // its way to the next read: it keeps its last certain state until the budget is spent.
  const during = [];
  gw.state.onRead = () => during.push(j.status);

  // THE FIRST TRANSIENT: the poll asks once, retries twice, and the round ends on a 200 with no status word in it.
  await jobs.poll(j);
  assert.equal(gw.state.reads, 3, "the poll asked once and then retried twice before it gave up");
  assert.deepEqual(during, ["running", "running", "running"], "the card kept its last certain state through every retry");
  gw.state.onRead = null;
  assert.equal(j.status, "unknown", "an unreadable or partial answer leaves the card unresolved, never failed");
  assert.equal(j.endedAt, null, "nothing ended, so no clock is stopped");
  assert.ok(!j.completion, "and no completion is written");
  assert.ok(!j.outcome, "no outcome word is invented either");
  assert.ok(!/ended failed/i.test(lineText(j)), "no line on the card claims a failure it never had");
  assert.ok(!/failed/i.test(String(j.error || "")), "and the card carries no error");

  // THE SECOND TRANSIENT, through the retry the panel actually runs: the orphan sweep asks again.
  await jobs.sweepOrphanedRuns(Date.now());
  assert.equal(gw.state.reads, 4, "the sweep is the retry");
  assert.equal(j.status, "unknown", "still unresolved, still not failed");
  assert.equal(j.awaitingGateway, true, "the question is still owed");
  assert.equal(resultLines(j).length, 0, "no ending has been recorded");

  // THE REAL ENDING: the same pass, one read later, on the run's own word.
  await jobs.sweepOrphanedRuns(Date.now());
  assert.equal(gw.state.reads, 5);
  assert.equal(j.status, "done", "the run's own terminal answer settles the card");
  assert.equal(j.completion?.word, "normal", "and the completion is the run's, not a failure");
  assert.equal(resultLines(j).length, 1, "the ending is recorded exactly once");
  const endedAt = j.endedAt;
  assert.ok(endedAt, "the clock stops on the real ending");

  // A LATER PASS IS NOT A SECOND SETTLE.
  await jobs.sweepOrphanedRuns(Date.now());
  assert.equal(resultLines(j).length, 1, "a settled card is never settled again");
  assert.equal(j.endedAt, endedAt, "and its ending does not move");
});

test("a watch over a run whose status reads cannot be trusted stays open, and closes once on the real ending", async (t) => {
  const { jobs, gw, assistant } = await boot(t, {
    withAssistant: true,
    script: [500, 500, 500, 500, { run_id: "run_transient", status: "running", execution_generation: 1 }, { run_id: "run_transient", status: "completed", output: "the work landed", execution_generation: 1 }],
  });
  const j = jobs.jobs.get("j-transient");
  liveCard(j);
  const watch = assistant.addWatch({ thread: THREAD, title: "the landing finishes" }, "reader");
  // The watch was armed before the run's newest line, which is what made the old code read the unreadable read as
  // a finish: `endedAtMs` fell back to that line and the watch compared it to this stamp.
  watch.at = new Date(Date.parse(START) - 60_000).toISOString();

  // THE FIRST TRANSIENT: two 500s, and the card goes unresolved.
  await jobs.poll(j);
  assert.equal(gw.state.reads, 3);
  assert.equal(j.status, "unknown");
  assistant.checkWatches(jobs.list());
  assert.equal(watch.state, "watching", "an unreadable read never settles a watch");
  assert.equal(watchNotices(assistant).length, 0, "and files no finished notice for it");

  // THE SECOND TRANSIENT, through the sweep: still open, still silent.
  await jobs.sweepOrphanedRuns(Date.now());
  assert.equal(gw.state.reads, 4);
  assert.equal(j.status, "unknown", "the sweep's answer was unreadable too, so the card is still unresolved");
  assistant.checkWatches(jobs.list());
  assert.equal(watch.state, "watching", "the watch is still open after the second unreadable read");
  assert.equal(watchNotices(assistant).length, 0, "and still files nothing");

  // THE READ RECOVERS AND THE RUN IS ALIVE: the watch stays open behind a running card.
  await jobs.sweepOrphanedRuns(Date.now());
  assert.equal(gw.state.reads, 5);
  assert.equal(j.status, "running", "the answer that arrived was alive, so the card goes back to running");
  assert.equal(j.error || "", "", "with no failure wording left on it");
  assistant.checkWatches(jobs.list());
  assert.equal(watch.state, "watching", "a live run never settles its watch");

  // THE REAL ENDING: the next answer is the run's own terminal word.
  await jobs.sweepOrphanedRuns(Date.now());
  assert.equal(gw.state.reads, 6);
  await jobs.measureTree(j);
  assistant.checkWatches(jobs.list());
  assert.equal(j.status, "done");
  assert.equal(watch.state, "done", "the real ending closes the watch");
  const notices = watchNotices(assistant);
  assert.equal(notices.length, 1, "exactly one finished notice");
  assert.match(String(notices[0].detail || ""), /ended normal/, "worded from the run's own outcome");
  assert.ok(!/ended failed/i.test(String(notices[0].detail || "")), "and never as a failure");
  assert.equal(notices[0].severity, "info", "a normal ending is information, not a warning");

  // A SECOND PASS DOES NOT FILE IT AGAIN.
  assistant.checkWatches(jobs.list());
  assert.equal(watchNotices(assistant).length, 1, "one run's ending is one notice");
  assert.equal(watch.state, "done");
});

after(() => rmSync(dir, { recursive: true, force: true }));
