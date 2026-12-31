// THE BOOT SETTLE: A PANEL BOUNCE LEAVES ITS KILLED RUNS WEARING A RUNNING CHIP (queue row 1697).
//
// MEASURED TWICE ON 2026-12-30, and it cost work both times. A panel bounce kills the in-flight runs; the cards
// afterwards carry the panel's own sentence about a run whose events answer 404 and no tool count moves - but the
// STORE still called the run `running`, so every repair door refused: `queue action requeue` answered "a requeue would
// take a live row", and a SPAWN naming the row answered "task already has a live run", until a stale detector
// eventually fired. It left row 1671 with a MERGEABLE, FINISHED pull request (#1744) that nothing could land for half
// an hour, and cost row 1673 its completion report.
//
// THE CORRECTION THIS SUITE PINS, learned the same night: a missing event stream and a frozen lastActiveAt are NOT
// evidence of death. Row 1671's run answered 404 on its stream, sat at t131 for 26 minutes, refused every repair door
// - and then completed normally, its own gate having run a single 1,196-second test call. So the settle is driven by
// ONE thing only: the gateway's own run status, with its admission identity. Never by idle time, never by the 404
// alone, never by the panel's own guess. A settle that kills a live run costs the work it was doing, which is
// strictly worse than the blocked repair the row exists to end.
//
// WHAT IS DRIVEN: a real `Jobs` store over real HTTP against a stub Runs API, through the record's OWN boot path
// (`load()` -> `settleBootRuns()`, both as shipped, fired by the constructor exactly as the panel fires them). Four
// fixtures, one per answer the gateway can give:
//
//   1. a run it answered BEFORE the bounce and 404s after -> the card is `interrupted` with the reason and the
//      moment, its run hold is released, its tree is free, and its queue row goes back to `queued` (proved through
//      the queue's own settle, lib/assistant/queue-read.js `settleTasks`, which is a file this tree does not own);
//   2. a run it still answers -> the card re-attaches, and NOTHING is settled;
//   3. a run it answers as finished normally -> the card records that outcome and is never called interrupted;
//   4. a gateway it cannot reach at all -> NOTHING is settled and the panel says plainly that it could not tell.
//
//   node --test test/boot-settle.test.js
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { settleTasks } from "../lib/assistant/queue-read.js";
import { runLiveness } from "../lib/assistant/queue-hold.js";

process.env.HERMES_HOME = await mkdtemp(path.join(os.tmpdir(), "wtgui-boot-settle-home-"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RUN = "run_b0075e7711aa4c2f9e3d0a1c6b";
const THREAD = "wtgui-a-panel-bounce-leaves-its-ki-20709b";
const CARD = "2b96e851";
const ROW = 1697;

async function waitFor(fn, { timeoutMs = 15_000, stepMs = 20, what = "condition" } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > until) throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}`);
    await sleep(stepMs);
  }
}

// THE STUB GATEWAY. `answer` decides what GET /v1/runs/<id> says: `{status, ...fields}`, or `"gone"` for the 404 a
// gateway that was replaced answers, or `"refuse"` for a 5xx that describes nothing. Every request is recorded, so a
// test can prove what the panel ASKED rather than only what it wrote.
function makeGateway({ answer = { status: "running", execution_generation: 1 }, capabilities = true } = {}) {
  const state = { runs: [], capabilities: 0, events: 0, answer };
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      state.capabilities += 1;
      if (!capabilities) return json(res, 503, { error: { message: "not ready" } });
      return json(res, 200, { version: "boot-settle-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } });
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (!m) return json(res, 404, { error: { message: "not found" } });
    if ((m[2] || "") === "/events") {
      // The transport the panel had before the bounce is gone. This 404 is the 404 that is NOT evidence of death:
      // fixture 2's run answers 200 on its status route and the card must stay live.
      state.events += 1;
      return json(res, 404, { error: { message: "no event stream for this run" } });
    }
    state.runs.push(m[1]);
    const said = state.answer;
    if (said === "gone") return json(res, 404, { error: { message: "no such run" }, boot: { id: "gw-2", started_at: new Date().toISOString() } });
    if (said === "refuse") return json(res, 500, { error: { message: "the runs store is unavailable" } });
    return json(res, 200, { object: "hermes.run", run_id: m[1], admission_id: `adm_${m[1].slice(4, 12)}`, created_at: Date.now() / 1000, updated_at: Date.now() / 1000, last_event: "tool.completed", ...said });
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

// A store a panel died on: one card its record called LIVE with a run id, in a tree, and the run ledger entry that
// holds that tree. `stamps` lets a fixture cross the bounce carrying the flags a PREVIOUS process wrote, which is the
// half of the defect load() used to inherit.
async function seededPanel(t, { port, key = "stub-key", stamps = {}, tree = null, probeTimeoutMs = 800 } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-boot-settle-"));
  const treePath = tree || path.join(dir, ".worktrees", "20261230_1822_ASSISTANT-3_bootSettle");
  const jobsFile = path.join(dir, "jobs.json");
  const card = {
    id: CARD,
    thread: THREAD,
    turn: 1,
    reply: false,
    existing: false,
    assistant: false,
    prompt: "settle the boot",
    cwd: treePath,
    worktreePath: treePath,
    branch: "20261230_1822_ASSISTANT-3_bootSettle",
    queueRow: ROW,
    status: "running",
    runId: RUN,
    startedAt: new Date(Date.now() - 26 * 60_000).toISOString(),
    lines: [
      { kind: "init", text: `run ${RUN}`, at: Date.now() - 26 * 60_000 },
      { kind: "tool", text: "💻 terminal · npm run test:changed", at: Date.now() - 26 * 60_000 + 500, src: "run" },
    ],
    artifacts: [],
    ...stamps,
  };
  await writeFile(jobsFile, JSON.stringify({ savedAt: new Date().toISOString(), jobs: [card] }), "utf8");
  await writeFile(
    path.join(dir, "run-ledger.json"),
    JSON.stringify({ runs: [{ runId: RUN, jobId: CARD, thread: THREAD, tree: treePath, branch: card.branch, queueRow: ROW, at: card.startedAt }] }),
    "utf8",
  );
  const logs = [];
  const jobs = new Jobs({
    config: { jobsFile, apiServer: { url: `http://127.0.0.1:${port}`, key }, jobMaxRuntimeSeconds: 7200, defaultCwd: dir, jobStallQuietMinutes: 60, bootSettleDelayMs: 0 },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
    children: { killScope: () => 0, exec: async () => ({ stdout: "" }) },
    probeTimeoutMs,
  });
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
  return { jobs, job: jobs.jobs.get(CARD), logs, dir, treePath };
}

// The queue row the run was carrying, as the queue file holds it, and the settle that reads a card's ending to put
// it back. `settleTasks` is lib/assistant/queue-read.js's own - the queue half this tree does not write - so what is
// proved here is that the CARD this pass writes is the fact that makes the row legal to requeue.
const queueRow = () => ({ id: ROW, title: "a panel bounce leaves its killed runs wearing a running chip", state: "running", thread: THREAD, worktree: null, attempts: 0, runId: RUN, files: [] });

// ---------------------------------------------------------------------------------------------
// 1. answered before the bounce, 404 after: settled, row queued, tree released
// ---------------------------------------------------------------------------------------------
test("a run the gateway answered before the bounce and 404s after settles with its row queued and its tree released", async (t) => {
  const gateway = makeGateway({ answer: { status: "running", execution_generation: 1 } });
  const port = await gateway.listen();
  t.after(() => gateway.close());

  // BEFORE THE BOUNCE: the record's "live" was true, on the gateway's own answer.
  const before = await fetch(`http://127.0.0.1:${port}/v1/runs/${RUN}`);
  assert.equal(before.status, 200, "the gateway held the run before the bounce");
  assert.equal((await before.json()).status, "running", "and it answered it as running");

  // AFTER: the gateway that took the run's place has no record of it.
  gateway.state.answer = "gone";
  const { jobs, job, logs, treePath } = await seededPanel(t, {
    port,
    // The stamps a previous process wrote. Every one of them used to be inherited by the next boot, and the boot
    // reconcile skips a `reconciled` card while its candidate filter skips a `runGone` one - which is how a card
    // crossed a bounce with its question already marked answered and never got asked again.
    stamps: { reconciled: true, runGone: true, reattached: true, streamGone: true, streamMode: "poll" },
  });

  await waitFor(() => job.status === "interrupted", { what: "the boot settle to record the ending" });

  assert.equal(job.status, "interrupted", "the card carries an ending, not a running chip");
  assert.equal(job.awaitingGateway, false, "the question the last process left is answered, not still owed");
  assert.match(String(job.error), /no longer has run/i, "and the reason names what the gateway said");
  assert.ok(job.endedAt, "the moment is recorded");
  assert.equal(job.runGone, true, "the run is written off, not re-attachable to a run that does not exist");
  assert.ok(
    (job.lines || []).some((l) => /boot settle .*: the gateway answered for run/.test(String(l.text || ""))),
    "the card says when this panel decided, and what it decided on",
  );
  assert.ok(logs.some((l) => /boot settle \(boot\): asked 1 run\(s\) - 1 settled/.test(l)), `the pass is journalled: ${logs.filter((l) => /boot settle/.test(l)).join(" | ")}`);

  // THE TREE IS RELEASED: the run hold the ledger keeps is gone, so the tree reads free to a SPAWN.
  assert.deepEqual(jobs.heldRunsInTree(treePath), [], "the run no longer holds its tree");
  assert.equal(jobs.bootSettleCandidates().length, 0, "and it is not a candidate for a second ask");

  // THE ROW: the queue's own settle reads the card's ending and puts it back in the queue - never `done`.
  const settled = settleTasks([queueRow()], { jobs: [job], isLive: () => false, at: new Date() });
  assert.equal(settled.tasks[0].state, "queued", "the row goes back to QUEUED, not done");
  assert.equal(settled.tasks[0].doneAt, null, "nothing closed it");
  assert.match(String(settled.tasks[0].reason), /interrupted/, "and the reason names the ending the panel recorded");
  const liveness = runLiveness({ ...queueRow(), state: "queued" }, { jobs: [job], isLive: () => false });
  assert.equal(liveness.live, false, "the row is no longer live, so a requeue and a re-issue are legal at once");
});

// ---------------------------------------------------------------------------------------------
// 2. still answered: re-attached, nothing settled
// ---------------------------------------------------------------------------------------------
test("a run the gateway still answers re-attaches, and nothing is settled", async (t) => {
  const gateway = makeGateway({ answer: { status: "running", execution_generation: 7 } });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job, logs } = await seededPanel(t, { port });

  await waitFor(() => gateway.state.runs.length >= 1, { what: "the boot settle to ask" });
  await waitFor(() => job.status === "running" && job.awaitingGateway === false, { what: "the re-attach" });

  assert.equal(job.status, "running", "the run is alive in the gateway, so the card is live");
  assert.equal(job.endedAt, null, "nothing was ended");
  assert.equal(job.completion, null, "and no completion was invented");
  assert.equal(job.outcome, null, "no outcome was invented either");
  assert.equal(job.error, "", "no restart sentence was written over a live run");
  assert.equal(gateway.state.runs[0], RUN, "the panel asked about THIS run");
  assert.ok(
    (job.lines || []).some((l) => /re-attached|still has run/i.test(String(l.text || ""))),
    "the card says it is attached again",
  );
  assert.ok(logs.some((l) => /1 re-attached/.test(l)), `the pass reports the re-attach: ${logs.filter((l) => /boot settle/.test(l)).join(" | ")}`);

  // The tree stays held: a live run's tree is not free.
  assert.deepEqual(jobs.heldRunsInTree(job.worktreePath).map((e) => e.runId), [RUN], "the live run still holds its tree");
});

// ---------------------------------------------------------------------------------------------
// 3. answered as finished normally: the outcome is recorded, and the card is NOT interrupted
// ---------------------------------------------------------------------------------------------
test("a run the gateway answers as finished normally is recorded with its outcome and not called interrupted", async (t) => {
  const gateway = makeGateway({
    answer: { status: "completed", output: "landed as PR #1744 - origin/main carries the tree", usage: { total_tokens: 4210 } },
  });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job, logs } = await seededPanel(t, { port });

  await waitFor(() => job.status === "done", { what: "the ending the gateway reported" });

  assert.equal(job.status, "done", "a normal finish is `done`, never `interrupted`");
  assert.notEqual(job.status, "interrupted", "the card must not be called interrupted");
  assert.match(String(job.finalMessage || ""), /PR #1744/, "the run's own answer is put back on the card");
  assert.equal(String(job.completion?.word || ""), "normal", "its completion carries the run's own word for a clean finish");
  assert.ok(
    (job.lines || []).some((l) => /run completed in the gateway/.test(String(l.text || ""))),
    "the card records what the gateway said, in the gateway's own words",
  );
  assert.ok(logs.some((l) => /1 recorded as the gateway ended them/.test(l)), `the pass reports it: ${logs.filter((l) => /boot settle/.test(l)).join(" | ")}`);
  assert.deepEqual(jobs.heldRunsInTree(job.worktreePath), [], "and an ended run holds no tree");
});

// ---------------------------------------------------------------------------------------------
// 4. a gateway that cannot be reached: nothing settled, and the panel says plainly that it could not tell
// ---------------------------------------------------------------------------------------------
test("a gateway that cannot be reached settles nothing and the panel says plainly that it could not tell", async (t) => {
  // Port 9 is the closed port the repo's own tests use for "no gateway here": the connection is refused at once, so
  // this fixture costs no waiting.
  const { jobs, job, logs } = await seededPanel(t, { port: 9 });

  await waitFor(() => job.liveness?.verdict === "unanswered", {
    what: "the pass to report what it could not learn",
  });

  assert.equal(job.status, "unknown", "no ending was invented");
  assert.equal(job.endedAt, null, "no clock was stopped");
  assert.ok(!job.completion, "and no completion exists");
  assert.equal(job.awaitingGateway, true, "the question is still owed, so a later pass asks again");
  assert.equal(job.runGone, false, "nothing was written off");
  assert.match(String(job.liveness?.error || ""), /ECONNREFUSED|connect|fetch failed/i, "the card records the failure it got");
  assert.ok(
    (job.lines || []).some((l) => /got no verdict/.test(String(l.text || ""))),
    "the card says plainly that the panel could not tell",
  );
  assert.ok(
    logs.some((l) => /boot settle: the gateway cannot be reached/.test(l) && /nothing was settled/.test(l)),
    `the panel says so in its own log: ${logs.filter((l) => /boot settle/.test(l)).join(" | ")}`,
  );
  assert.deepEqual(jobs.heldRunsInTree(job.worktreePath).map((e) => e.runId), [RUN], "an unanswered run keeps its hold: a question nobody answered is not evidence that a tree is free");
});
