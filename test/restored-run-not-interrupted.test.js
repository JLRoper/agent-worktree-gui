// A panel restart must not write a run off before it has asked the gateway - and it must not call one alive either.
//
// What was wrong, twice over. `Jobs.load()` first stamped every turn that was running `interrupted - the panel
// restarted while this was running` in one pass, without asking the gateway whether its run had outlived the panel:
// one restart wrote that verdict over three runs the gateway was still executing. The replacement then made the
// opposite guess, and that is the one this file now pins against (queue row 1207): `load()` marked a restored card
// `running`, so a restart promoted whatever a stale record said into "alive". At the 00:34:14Z restart four runs the
// gateway had killed two hours earlier came back running with 182-198 minute ages, held their trees against every
// SPAWN and fed the long-run watchdog; one card (06d9c105) read running for 49 hours with nothing executing it.
//
// The contract these tests pin - THREE outcomes, never an assumption:
//   * a restored card comes back `unknown`: it holds no tree, refuses no SPAWN, is not counted as running, and the
//     question to the gateway is still owed (`awaitingGateway`);
//   * ALIVE: the gateway answers with the run -> `running`, re-attached, and the card says so;
//   * UNKNOWN OR GONE: a 404, or the gateway's own `unknown` word -> `interrupted` with the reason recorded;
//   * NO ANSWER: unreachable or a 5xx -> the card stays `unknown`, retryable, and nothing is written about the run;
//   * the press asks again, and the same card settles on the next answer;
//   * a run the gateway reports cancelled settles on the gateway's word - `cancelled`, not `interrupted`.
//
//   node --test test/restored-run-not-interrupted.test.js
//
// WHAT IS DRIVEN: the shipped `Jobs` store - `load()`, `reconcileRestored()` and `reattachNow()` - against a stub
// Runs API on an ephemeral port. No panel process is started and the live gateway is never touched.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Jobs, liveJobsInTree } from "../lib/jobs.js";
import { liveRunInTree } from "../lib/spawn-check.js";

const dir = mkdtempSync(path.join(tmpdir(), "wtgui-restored-run-"));
const work = path.join(dir, "work");
mkdirSync(work, { recursive: true });
const START = "2026-11-05T20:00:00.000Z";
const LAST = "2026-11-05T20:14:00.000Z";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A gateway that answers per run id. `status` is what GET /v1/runs/<id> returns: a run object, the number 404,
// or the number 500. Every event stream is held open, the way the real gateway holds a live run's.
function makeGateway() {
  const state = { runs: new Map(), hits: [], streams: 0 };
  let n = 0;
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const parts = String(req.url || "").split("/").filter(Boolean);
    if (parts[0] === "v1" && parts[1] === "capabilities") {
      return json(res, 200, { version: "restored-run-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } });
    }
    const id = parts[2] ? decodeURIComponent(parts[2]) : "";
    const sub = parts[3] || "";
    state.hits.push(`${sub || "status"} ${id}`);
    if (sub === "events") {
      state.streams += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": attached\n\n");
      const timer = setInterval(() => res.write(": held\n\n"), 300);
      req.on("close", () => clearInterval(timer));
      return;
    }
    const answer = state.runs.get(id);
    if (answer === 404) return json(res, 404, { error: { message: "Run not found", code: "run_not_found" } });
    if (answer === 500) return json(res, 500, { error: { message: "internal error" } });
    if (!answer) return json(res, 404, { error: { message: "Run not found", code: "run_not_found" } });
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

// The card the outgoing panel's store held when it died mid-turn.
const card = (id, runId, over = {}) => ({
  id,
  thread: `wtgui-${id}`,
  turn: 1,
  prompt: `the turn behind ${id}`,
  cwd: work,
  sessionId: `wtgui-${id}`,
  status: "running",
  exitCode: null,
  startedAt: START,
  endedAt: null,
  runId,
  worktree: false,
  existing: false,
  lines: [{ kind: "tool", lid: 1, at: Date.parse(LAST), text: "terminal · build it" }],
  ...over,
});

async function boot(t, { cards, answers }) {
  const gw = makeGateway();
  const url = await gw.listen();
  for (const [id, answer] of Object.entries(answers || {})) gw.state.runs.set(id, answer);
  const store = path.join(dir, `jobs-${++seq}.json`);
  writeFileSync(store, JSON.stringify({ savedAt: START, jobs: cards }), "utf8");
  const frames = [];
  const jobs = new Jobs({
    config: { jobsFile: store, defaultCwd: work, assistantCwd: path.join(dir, "assistant"), apiServer: { url, key: "test-key" } },
    onEvent: (e) => frames.push(e),
    onLog: () => {},
  });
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
    clearTimeout(jobs.persistTimer);
    await gw.close();
  });
  return { jobs, gw, store, frames };
}

let seq = 0;
after(() => rmSync(dir, { recursive: true, force: true }));

test("a restored card comes back unresolved: not running, holding no tree, its question still owed", async (t) => {
  const { jobs } = await boot(t, {
    cards: [card("j-live", "run_live")],
    answers: { run_live: { run_id: "run_live", status: "running", output: "" } },
  });
  const j = jobs.jobs.get("j-live");

  // Before anything is asked: the panel came back, the gateway has not been consulted, so there is no verdict and
  // the card must not claim one - in either direction.
  assert.equal(j.status, "unknown", "a restart alone neither ends a run nor calls it alive");
  assert.equal(j.awaitingGateway, true, "the card is marked as waiting for the gateway's answer");
  assert.equal(j.error || "", "", "no restart wording is written before the ask");
  assert.equal(j.endedAt, null, "no clock is stopped on an unasked card");
  assert.equal(j.restoredLive, true, "the panel remembers it inherited this card");
  const summary = jobs.summary(j);
  assert.equal(summary.unresolved, true, "the board reads the third state from the card");
  assert.equal(summary.restoredPending, true, "and knows the answer is still owed");

  // NOTHING IS HELD. This is the half of the row that matters most: a zombie used to keep its tree against every
  // SPAWN and feed the long-run watchdog for hours.
  assert.deepEqual(liveJobsInTree([...jobs.jobs.values()], work), [], "an unresolved card is not a live job in its tree");
  assert.equal(jobs.runInTree(work), null, "and the store names no holder for the tree");
  assert.equal(liveRunInTree({ row: { path: work, runId: "run_live" }, jobs: jobs.list() }), null, "so a SPAWN into that tree is not refused by it");
});

test("alive: the gateway still has the run, so the card is re-attached and running", async (t) => {
  const { jobs } = await boot(t, {
    cards: [card("j-live", "run_live")],
    answers: { run_live: { run_id: "run_live", status: "running", output: "" } },
  });
  const j = jobs.jobs.get("j-live");

  const settled = await jobs.reconcileRestored();
  assert.deepEqual(settled, ["j-live"], "the reconcile answered for the card");
  assert.equal(j.status, "running", "the gateway still has the run, so the card stays live");
  assert.equal(j.awaitingGateway, false, "the pending marker is cleared by the answer");
  assert.equal(j.error || "", "", "nothing was written off");
  assert.equal(j.endedAt, null, "the run's own clock goes on");
  assert.equal(j.liveness, null, "and the record of a failed ask is gone");
  const text = (j.lines || []).map((l) => String(l.text || "")).join("\n");
  assert.match(text, /re-attached/, "the card says it was re-attached to the run");
  assert.doesNotMatch(text, /interrupted/, "and never says the run was interrupted");

  // Only now does it hold the tree again, which is what makes the row live rather than a zombie.
  assert.deepEqual(liveJobsInTree([...jobs.jobs.values()], work).map((x) => x.id), ["j-live"]);
});

test("a run the gateway reports cancelled settles cancelled", async (t) => {
  const { jobs } = await boot(t, {
    cards: [card("j-cancelled", "run_cancelled")],
    answers: { run_cancelled: { run_id: "run_cancelled", status: "cancelled", error: "stopped at the gateway" } },
  });
  const j = jobs.jobs.get("j-cancelled");
  assert.equal(j.status, "unknown", "the card is unresolved before the gateway is asked");

  await jobs.reconcileRestored();
  assert.equal(j.status, "cancelled", "the gateway's own word is the card's status");
  assert.equal(j.error, "stopped at the gateway", "the run's own reason is kept");
  // WHO ENDED IT (queue row 1546): an adopted ending used to record no ender at all, so the card a gateway restart
  // cancelled read exactly like a stop nobody had asked for - and the queue's settle had no way to tell them apart.
  assert.equal(j.termination.by, "gateway", "the adopted ending is stamped as the gateway's");
  assert.match(String(j.outcome?.reason || ""), /the gateway ended it/, "and the outcome says who, not a generic cancellation");
  assert.equal(j.stopped, undefined, "and it is not written as anybody's stop");
  const text = (j.lines || []).map((l) => String(l.text || "")).join("\n");
  assert.match(text, /run cancelled in the gateway/, "the console says which ending the gateway reported");
  assert.doesNotMatch(text, /this card cannot steer it/, "there is no restart promise on a run that ended");
});

test("no run is ever written interrupted while the gateway says running", async (t) => {
  const { jobs, store, frames } = await boot(t, {
    cards: [card("j-watch", "run_watch")],
    answers: { run_watch: { run_id: "run_watch", status: "running", output: "" } },
  });

  // Every frame the panel ever emits for this card, plus the store it writes: neither may carry the word while
  // the gateway's answer is `running`.
  const interruptedFrames = frames
    .filter((e) => e.type === "job" && e.job?.id === "j-watch")
    .filter((e) => e.job.status === "interrupted" || /interrupt/i.test(String(e.job.error || "")) || /interrupt/i.test(String(e.job.completion?.word || "")));
  assert.deepEqual(interruptedFrames.map((e) => e.job.status), [], "no frame wrote the word before the ask");

  await jobs.reconcileRestored();
  await sleep(1100); // persistence is debounced by 700ms
  const saved = JSON.parse(readFileSync(store, "utf8"));
  const written = saved.jobs.find((x) => x.id === "j-watch");
  assert.equal(written.status, "running", "the store keeps the live status");
  assert.equal(written.error || null, null, "the store carries no restart wording");
  assert.equal(written.completion || null, null, "no completion notice was built for a live run");
  assert.equal(written.awaitingGateway, false, "the store records that the answer arrived");
});

test("no answer: a 5xx leaves the card UNKNOWN, retryable, holding nothing - never interrupted", async (t) => {
  const { jobs, frames } = await boot(t, {
    cards: [card("j-500", "run_500")],
    answers: { run_500: 500 },
  });
  const j = jobs.jobs.get("j-500");

  const settled = await jobs.reconcileRestored();
  assert.deepEqual(settled, ["j-500"], "the failed ask is the decision this pass made");
  assert.equal(j.status, "unknown", "a status read that could not reach the gateway is not a verdict on the run");
  assert.equal(j.awaitingGateway, true, "the question is still owed, so a later pass asks again");
  assert.equal(Boolean(j.runGone), false, "nothing was proved about the run");
  assert.equal(j.reconciled || false, false, "and the card is not marked answered");
  assert.equal(j.error || "", "", "no restart wording is invented");
  assert.equal(j.endedAt, null, "no clock is stopped: nobody saw this turn end");
  assert.equal(j.liveness?.http, 500, "the answer it did not get is recorded");
  assert.equal(j.liveness?.verdict, "unanswered", "and says what kind of failure it was");
  const text = (j.lines || []).map((l) => String(l.text || "")).join("\n");
  assert.match(text, /got no verdict/, "the console says the ask was made and not answered");
  assert.doesNotMatch(text, /interrupted|no stream for it any more/, "and never claims the run ended");
  assert.deepEqual(liveJobsInTree([...jobs.jobs.values()], work), [], "an unresolved card holds no tree");
  const liveFrames = frames.filter((e) => e.type === "job" && e.job?.id === "j-500" && e.job.status === "running");
  assert.deepEqual(liveFrames.map((e) => e.job.status), [], "and no frame ever called it running");

  // A PRESS THAT STILL GETS NO ANSWER changes nothing and says why: the card keeps the third state.
  const press = await jobs.reattachNow("j-500");
  assert.equal(press.ok, false, "a press that still gets no answer changes nothing");
  assert.equal(press.code, "gateway_unreached", "and says which failure it was");
  assert.equal(j.status, "unknown", "the card is still unresolved");
});

test("a press asks again, and the same card takes the next answer", async (t) => {
  const { jobs, gw } = await boot(t, {
    cards: [card("j-retry", "run_retry")],
    answers: { run_retry: 500 },
  });
  const j = jobs.jobs.get("j-retry");
  await jobs.reconcileRestored();
  assert.equal(j.status, "unknown", "the first ask got no answer");

  // The gateway comes back and does not have the run: the answer the card was owed.
  gw.state.runs.set("run_retry", 404);
  const press = await jobs.reattachNow("j-retry");
  assert.equal(press.ok, true, "the press took the decision");
  assert.equal(press.action, "gone", "and the answer was that the run is gone");
  assert.equal(j.status, "interrupted", "so the card settles as interrupted");
  assert.equal(j.runGone, true, "with the fact the chip reads");
  assert.match(j.error, /the gateway no longer has run run_retry/, "and the reason recorded in the card's own words");
});

test("an unresolved card is still the reader's to stop", async (t) => {
  const { jobs } = await boot(t, {
    cards: [card("j-zombie", "run_zombie")],
    answers: { run_zombie: 500 },
  });
  const j = jobs.jobs.get("j-zombie");
  await jobs.reconcileRestored();
  assert.equal(j.status, "unknown");

  const stop = await jobs.endRun("j-zombie", { by: "reader", why: "the tree is needed now" });
  assert.equal(stop.ok, true, "a card nobody can answer for must not become a card nobody can end");
  assert.equal(j.status, "cancelled", "and it settles on the reader's word");
  assert.deepEqual(liveJobsInTree([...jobs.jobs.values()], work), []);
});

test("the orphan sweep is the retry: an unanswered card is resolved on the next pass, not held for ever", async (t) => {
  // Queue row 1207's zombie (06d9c105) read running for 49 hours because nothing asked again. The boot reconcile is
  // one pass; the sweep is the clock that keeps asking, and it must carry unresolved cards as well as live ones.
  const { jobs, gw } = await boot(t, {
    cards: [card("j-swept", "run_swept")],
    answers: { run_swept: 500 },
  });
  const j = jobs.jobs.get("j-swept");
  await jobs.reconcileRestored();
  assert.equal(j.status, "unknown", "the boot pass could not answer");
  assert.deepEqual(jobs.runningJobs(), [], "so the card is not in the live set the sweep used to watch");

  // The gateway can answer now, and it has no record of the run: the sweep takes the same decision the press takes.
  gw.state.runs.set("run_swept", 404);
  const lost = await jobs.sweepOrphanedRuns();
  assert.deepEqual(lost.map((x) => x.id), ["j-swept"], "the sweep resolved the card and reports it as lost");
  assert.equal(j.status, "interrupted", "on the gateway's own answer");
  assert.equal(j.runGone, true, "with the run proved gone");
});

test("a gateway that answers its own unknown word settles the card interrupted, with the reason", async (t) => {
  const { jobs } = await boot(t, {
    cards: [card("j-unknown", "run_unknown")],
    answers: { run_unknown: { run_id: "run_unknown", status: "unknown" } },
  });
  const j = jobs.jobs.get("j-unknown");

  const settled = await jobs.reconcileRestored();
  assert.deepEqual(settled, ["j-unknown"], "the reconcile answered for the card");
  assert.equal(j.status, "interrupted", "a run the gateway declines to describe is not one this panel can watch");
  assert.match(j.error, /answered unknown for run run_unknown/, "and the card records what the gateway said");
  assert.equal(j.runGone, false, "but nothing claims the run is gone: a later ask may still find it");
  const text = (j.lines || []).map((l) => String(l.text || "")).join("\n");
  assert.doesNotMatch(text, /re-attached/, "nothing claims to be re-attached");
});
