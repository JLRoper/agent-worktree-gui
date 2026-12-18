// THE ALIVE CASE, AGAINST THE REAL GATEWAY (queue row 1207).
//
// The stub suite (test/restored-run-not-interrupted.test.js) pins all three outcomes against a Runs API that answers
// whatever the test tells it to. That is the contract, but it cannot prove the one fact the re-attach depends on: that
// this panel's `runProbe` reads a REAL gateway's answer as alive. The row's four runs were still held by the gateway
// while it was measured, and a re-attach that lost them would have been worse than the zombies it removed.
//
// So this file asks the live gateway. It is opt-in and skips by default: the suite must not touch the network a reader
// is working through.
//
//   WAG_LIVE_GATEWAY=1 node --test test/live-gateway-reattach.test.js
//
// WHAT IT DRIVES: the shipped `Jobs.runProbe` and `Jobs.decideRestoredRun` against the gateway the panel is talking to
// (lib/hermes-runtime.js `apiConfig`: the listener base and the install's own API_SERVER_KEY). The run it asks about is
// a run the BOARD is currently running - `WAG_LIVE_RUN_ID` when given, otherwise the first live run in
// `GET <panel>/api/jobs` - so the answer is about a run this machine really is executing.
//
// The re-attach opens one events subscription to that run and the test aborts it in the same test; the panel's own
// subscription is a separate connection and is untouched.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Jobs } from "../lib/jobs.js";
import { apiConfig } from "../lib/hermes-runtime.js";

const LIVE = process.env.WAG_LIVE_GATEWAY === "1";
const PANEL = String(process.env.WAG_PANEL_URL || "http://127.0.0.1:7331").replace(/\/+$/, "");
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-live-reattach-"));
const api = apiConfig({});

after(() => rmSync(dir, { recursive: true, force: true }));

// The id of a run the board says is running right now. `WAG_LIVE_RUN_ID` wins, so a reader can point this at a run
// of their own; otherwise the panel's own feed is read, because that is the list a re-attach actually has to save.
async function liveRunId() {
  if (process.env.WAG_LIVE_RUN_ID) return String(process.env.WAG_LIVE_RUN_ID).trim();
  const res = await fetch(`${PANEL}/api/jobs`, { signal: AbortSignal.timeout(8000) });
  assert.equal(res.status, 200, `the panel feed answered HTTP ${res.status}`);
  const body = await res.json();
  const live = (body.jobs || []).find((j) => j && j.status === "running" && j.runId);
  return live ? String(live.runId) : null;
}

function boot(t, { runId }) {
  const store = path.join(dir, `jobs-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.json`);
  const work = path.join(dir, "work");
  writeFileSync(
    store,
    JSON.stringify({
      savedAt: new Date().toISOString(),
      jobs: [
        {
          id: "live001",
          thread: "wtgui-live-row-1207",
          turn: 1,
          prompt: "a live run the gateway still holds",
          cwd: work,
          sessionId: "wtgui-live-row-1207",
          status: "running",
          startedAt: new Date().toISOString(),
          endedAt: null,
          runId,
          lines: [],
        },
      ],
    }),
    "utf8",
  );
  const jobs = new Jobs({ config: { jobsFile: store, defaultCwd: work, assistantCwd: path.join(dir, "assistant") }, onEvent: () => {}, onLog: () => {} });
  t.after(() => {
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
  });
  return jobs;
}

test("the live gateway answers a real run as ALIVE, and the card is re-attached to it", { skip: LIVE ? false : "set WAG_LIVE_GATEWAY=1 to ask the live gateway" }, async (t) => {
  const runId = await liveRunId();
  if (!runId) return t.skip("no live run in the panel's own feed to ask about");
  const jobs = boot(t, { runId });
  const j = jobs.jobs.get("live001");

  // The card a restart leaves: unresolved, holding nothing, the question owed.
  assert.equal(j.status, "unknown", "the restored card is unresolved");
  const probe = await jobs.runProbe(j);
  assert.equal(probe.reachable, true, `the gateway at ${api.url} answered`);
  assert.equal(probe.known, true, `the live gateway knows run ${runId}`);
  const said = String(probe.run?.status || "");
  assert.ok(!["completed", "failed", "cancelled", "interrupted"].includes(said), `run ${runId} is not a finished run (it answered ${said})`);

  // THE DECISION on that same live answer: the card re-attaches and reads running, which is the outcome that would
  // have been lost if the panel had written the restored card off.
  const { action } = await jobs.settleRestoredRun(j);
  assert.equal(action, "reattached", "the live answer re-attaches the card");
  assert.equal(j.status, "running", "and the card is live again");
  assert.equal(j.awaitingGateway, false, "the question is answered");
  // One subscription was opened to watch the run; the panel's own is a separate connection, and this test closes its
  // own at the end.
  try {
    j.ctrl?.abort();
  } catch {
    /* already closed */
  }
  clearInterval(j.poller);
});

test("the live gateway answers a made-up run as GONE, and that card is interrupted with the reason", { skip: LIVE ? false : "set WAG_LIVE_GATEWAY=1 to ask the live gateway" }, async (t) => {
  const jobs = boot(t, { runId: `run_row1207_missing_${Date.now()}` });
  const j = jobs.jobs.get("live001");
  assert.equal(j.status, "unknown");

  const { action } = await jobs.settleRestoredRun(j);
  assert.equal(action, "gone", "a run the live gateway has never heard of is a 404, not a shrug");
  assert.equal(j.status, "interrupted", "so the card settles on the gateway's own answer");
  assert.equal(j.runGone, true, "with the fact the chip reads");
  assert.match(j.error, /the gateway no longer has run run_row1207_missing_/, "and the reason is recorded on the card");
});
