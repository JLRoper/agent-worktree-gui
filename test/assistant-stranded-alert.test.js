// The `stranded` rule: a live run whose card waits on a person while the gateway holds nothing it could be waiting
// for is an ALERT that names its tree - not a "quiet" note about a silence that a long build also produces.
//
// The mark itself is the job store's (lib/jobs.js sweepStrandedRuns, proved from the run's own pending_controls and
// covered by test/jobs-stop-stranded.test.js). This file is the other half: what the SENTRY makes of a marked card.
// It drives `evaluate` over a fixed board and advances the clock by hand, the same way the quiet rule's own file does.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";

async function board(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-stranded-alert-"));
  const rows = [];
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      assistantFile: path.join(dir, "assistant.json"),
      charterFile: path.join(dir, "assistant-charter.md"),
      defaultCwd: dir,
      assistant: {},
    },
    jobs: { list: () => rows },
    getProjects: () => [],
    onEvent: () => {},
    onLog: () => {},
  });
  assistant.settings.rules.stranded = "alert";
  assistant.settings.rules.quiet = "alert";
  assistant.settings.quietSeconds = 60;
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { assistant, rows };
}

// A live card the job store has ALREADY marked: the fields are the store's own (lib/jobs.js `stranded`), not a
// fixture the page would have to compose.
const stranded = (extra = {}) => ({
  id: "job-stranded",
  thread: "wtgui-stranded-333333",
  runId: "run_stranded",
  status: "running",
  startedAt: new Date(Date.now() - 40 * 60_000).toISOString(),
  lastEventAt: Date.now() - 30 * 60_000,
  lines: [{ kind: "text", text: "waiting on an approval", at: Date.now() - 30 * 60_000 }],
  stranded: {
    at: new Date().toISOString(),
    since: Date.now() - 30 * 60_000,
    quietSeconds: 1800,
    windowSeconds: 600,
    runStatus: "waiting_for_approval",
    parked: "approval",
    tree: "/repo/agent-worktree-gui/.worktrees/20261207_1455_stop_and_stranded",
    treePath: "/repo/agent-worktree-gui/.worktrees/20261207_1455_stop_and_stranded",
    treeName: "20261207_1455_stop_and_stranded",
    why: "the card is waiting on an approval the gateway no longer holds, so nothing can release it",
  },
  ...extra,
});

const alertsOf = (assistant, rule) => assistant.alerts.filter((a) => a.rule === rule);

test("a stranded run is ONE alert that names its tree, however many sweeps see it", async (t) => {
  const { assistant, rows } = await board(t);
  rows.push(stranded());

  const at = Date.now();
  for (const step of [0, 8_000, 16_000, 24_000, 32_000]) assistant.evaluate(rows, at + step);

  assert.equal(alertsOf(assistant, "stranded").length, 1, "one strand is one alert, not one per sweep");
  const alert = alertsOf(assistant, "stranded")[0];
  assert.match(alert.title, /20261207_1455_stop_and_stranded/, "the title names the tree");
  assert.match(alert.detail, /20261207_1455_stop_and_stranded/, "and so does the detail");
  assert.match(alert.detail, /nothing can release it|no longer holds/, "the alert says why it cannot move");
  assert.ok(
    alert.evidence.some((e) => e.label === "tree" && String(e.value).includes("20261207_1455_stop_and_stranded")),
    "the tree is evidence a reader can read without opening the card",
  );
  assert.equal(alert.severity, "bad");
});

test("a stranded run is not ALSO reported as merely quiet", async (t) => {
  const { assistant, rows } = await board(t);
  rows.push(stranded());

  const at = Date.now();
  for (const step of [0, 8_000, 16_000]) assistant.evaluate(rows, at + step);

  assert.equal(alertsOf(assistant, "stranded").length, 1);
  assert.equal(alertsOf(assistant, "quiet").length, 0, "the silence is a dead end, not a long build: one rule, not two");
});

test("the same run marked again for a NEW silence is a new alert", async (t) => {
  const { assistant, rows } = await board(t);
  const job = stranded();
  rows.push(job);

  const at = Date.now();
  assistant.evaluate(rows, at);
  assert.equal(alertsOf(assistant, "stranded").length, 1);

  // A later line, then silence again, then a fresh mark: a different strand, so a different subject.
  const moved = at + 60_000;
  job.lines = [{ kind: "text", text: "something moved", at: moved }];
  job.lastEventAt = moved;
  job.stranded = { ...job.stranded, since: moved, quietSeconds: 1200, at: new Date(moved + 1200_000).toISOString() };
  assistant.evaluate(rows, moved + 1300_000);
  assert.equal(alertsOf(assistant, "stranded").length, 2, "a new silence is a new strand");
});

test("a row with no stranded mark keeps the quiet rule exactly as it was", async (t) => {
  const { assistant, rows } = await board(t);
  rows.push(stranded({ id: "job-quiet", thread: "wtgui-quiet-444444", runId: "run_quiet", stranded: null }));

  const at = Date.now();
  assistant.evaluate(rows, at);

  assert.equal(alertsOf(assistant, "stranded").length, 0, "nothing was proved, so nothing is called stranded");
  assert.equal(alertsOf(assistant, "quiet").length, 1, "a silent run with nothing parked is still just quiet");
});
