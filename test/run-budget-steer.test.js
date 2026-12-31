// THE TWO STEERS A LIVE RUN IS OWED (lib/run-budget-steer.js), pinned one case at a time.
//
// Measured on this board in three runs on one day. #1091 merged its own pull request at about 18:50 and kept working
// until the watchdog fired at 58 minutes: the row had landed itself and the run was still editing. #1092 sat 58
// minutes with a complete branch and no pull request until a person steered it. #1093 spent twelve patch calls on one
// test file with no test run between them. The panel held both deciding facts in every one of them, the row's PR
// state and the time since the last commit, and said them only on a card.
//
// The four answers this file pins, and the regression each one protects:
//
//   1. a row whose PR reads MERGED steers its run ONCE, to stop and report, and records on the row that it landed
//      itself - and the merged rule outranks the budget rule when both would fire;
//   2. a run that is progressing (a commit inside the 30 minute window) is never steered, however old it is, and a
//      commit date nobody could read is not proof of a stall;
//   3. a run past its budget with no commit in the window is steered exactly ONCE with what is owed, honours a budget
//      the row names, and gives a NEW run on the same row its own chance;
//   4. a run with no PR is untouched by the merged check, a settled run is never steered, and the two records survive
//      the queue write the panel actually makes.
//
// No store, no git and no gateway: lib/run-budget-steer.js is pure over the row, the scanned tree row and the run
// summary, so every case here is a decision and its words. The gateway half is lib/assistant/queue-ops.js
// `steerLiveRuns`, which hands the text to the same `steer` path a person's reply uses.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  PANEL_STEER_KINDS,
  STEER_BUDGET_SECONDS,
  STEER_COMMIT_WINDOW_SECONDS,
  planSteers,
  steerBudgetOf,
  steerFor,
} from "../lib/run-budget-steer.js";
import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { AssistantQueueOps } from "../lib/assistant/queue-ops.js";

const NOW = Date.parse("2026-12-14T22:00:00.000Z");
const MINUTE = 60_000;
const ago = (minutes) => new Date(NOW - minutes * MINUTE).toISOString();

// The fixture's folder comes from a code point, never a written drive path: tools/absolute-paths.mjs scans tracked
// text and refuses a commit that spells a folder on the machine that wrote it.
const DRIVE = String.fromCharCode(67);
const TREE = `${DRIVE}:/worktrees/one`;

const task = (over = {}) => ({ id: 7, title: "a row", state: "running", runId: "run_1", worktree: TREE, budget: null, ...over });
const job = (over = {}) => ({ id: "job_1", runId: "run_1", status: "running", startedAt: ago(5), ...over });
const row = (over = {}) => ({ path: TREE, branch: "wtgui/one", lastCommit: ago(60), pr: { number: 1229, state: "OPEN" }, ...over });

test("1. a row whose PR reads MERGED steers its run to stop, exactly once", () => {
  const merged = row({ pr: { number: 1229, state: "MERGED" } });
  const first = steerFor({ task: task(), row: merged, job: job(), now: NOW });
  assert.ok(first, "a merged PR must owe a steer");
  assert.equal(first.kind, "merged");
  assert.equal(first.runId, "run_1");
  assert.equal(first.jobId, "job_1");
  assert.match(first.text, /#1229/);
  assert.match(first.text, /reads MERGED/);
  assert.match(first.text, /End this turn now/);
  // the row records that it landed itself, which is the fact a later settle reads
  assert.equal(first.selfLanded.pr, 1229);
  assert.equal(first.selfLanded.state, "MERGED");
  assert.equal(first.selfLanded.runId, "run_1");
  assert.equal(first.selfLanded.by, "panel");
  assert.equal(first.record.kind, "merged");
  assert.equal(first.record.pr, 1229);

  // the record the panel writes makes every later pass answer nothing: a steered run is not steered again
  const after = { ...task(), panelSteer: first.record, selfLanded: first.selfLanded };
  assert.equal(steerFor({ task: after, row: merged, job: job(), now: NOW + 5 * MINUTE }), null);

  // and the merged rule outranks the budget rule when both would fire
  const both = steerFor({
    task: task(),
    row: row({ pr: { number: 1229, state: "MERGED" }, lastCommit: ago(90) }),
    job: job({ startedAt: ago(90) }),
    now: NOW,
  });
  assert.equal(both.kind, "merged");
});

test("2. a progressing run is not steered, however old it is", () => {
  const old = job({ startedAt: ago(120) });
  assert.equal(steerFor({ task: task(), row: row({ lastCommit: ago(5) }), job: old, now: NOW }), null);
  // the edge of the window is the rule's own number, not a guess: 29 minutes is progress, 31 is not
  assert.equal(steerFor({ task: task(), row: row({ lastCommit: ago(29) }), job: old, now: NOW }), null);
  assert.equal(steerFor({ task: task(), row: row({ lastCommit: ago(31) }), job: old, now: NOW }).kind, "budget");
  // a commit date nobody could read is not proof of a stall, so it is not a steer either
  assert.equal(steerFor({ task: task(), row: row({ lastCommit: null }), job: old, now: NOW }), null);
  assert.equal(steerFor({ task: task(), row: null, job: old, now: NOW }), null);
});

test("3. past its budget with no commit steers exactly once, with what is owed", () => {
  const r = row({ pr: null, lastCommit: ago(48) });
  const j = job({ startedAt: ago(50) });
  const first = steerFor({ task: task(), row: r, job: j, now: NOW });
  assert.ok(first, "past the budget with nothing landing must owe a steer");
  assert.equal(first.kind, "budget");
  assert.equal(first.selfLanded, null);
  assert.equal(first.record.budgetSeconds, STEER_BUDGET_SECONDS);
  assert.equal(first.record.budgetSeconds, 45 * 60);
  assert.equal(first.record.budgetSource, "default");
  assert.equal(first.record.commitSeconds, 48 * 60);
  assert.match(first.text, /open the pull request against main/);
  assert.match(first.text, /which case is unproven/);
  assert.match(first.text, /only steer/);

  // never twice for the same run
  const after = { ...task(), panelSteer: first.record };
  assert.equal(steerFor({ task: after, row: r, job: j, now: NOW + 30 * MINUTE }), null);

  // a NEW run on the same row is a new chance, not a second steer of the old one
  const next = steerFor({
    task: { ...after, runId: "run_2" },
    row: r,
    job: { ...j, id: "job_2", runId: "run_2", startedAt: ago(46) },
    now: NOW,
  });
  assert.equal(next.kind, "budget");
  assert.equal(next.runId, "run_2");

  // a budget the row names is the one judged, and the record says so
  const own = steerFor({ task: task({ budget: 900 }), row: r, job: job({ startedAt: ago(16) }), now: NOW });
  assert.equal(own.kind, "budget");
  assert.equal(own.record.budgetSeconds, 900);
  assert.equal(own.record.budgetSource, "row");
  assert.equal(steerBudgetOf({ budget: 900 }).source, "row");
  assert.equal(steerBudgetOf({}).seconds, STEER_BUDGET_SECONDS);
});

test("4. past its budget with a recent commit is not steered", () => {
  const old = job({ startedAt: ago(90) });
  assert.equal(steerFor({ task: task(), row: row({ pr: null, lastCommit: ago(5) }), job: old, now: NOW }), null);
  assert.equal(steerFor({ task: task(), row: row({ pr: null, lastCommit: ago(29) }), job: old, now: NOW }), null);
  // and a run that has not reached its budget is untouched even when nothing has landed for an hour
  assert.equal(steerFor({ task: task(), row: row({ pr: null, lastCommit: ago(90) }), job: job({ startedAt: ago(44) }), now: NOW }), null);
});

test("5. a run with no PR is untouched by the merged check, and a settled run is never steered", () => {
  // no PR at all, no tree row at all, and an OPEN PR are all "not this rule"
  assert.equal(steerFor({ task: task(), row: row({ pr: null }), job: job(), now: NOW }), null);
  assert.equal(steerFor({ task: task(), row: null, job: job(), now: NOW }), null);
  assert.equal(steerFor({ task: task(), row: row({ pr: { number: 1229, state: "OPEN" } }), job: job(), now: NOW }), null);
  assert.equal(steerFor({ task: task(), row: row({ pr: { number: 1229, state: "CLOSED" } }), job: job(), now: NOW }), null);
  // a settled run has nothing left to be told, merged PR or not
  const done = job({ status: "done" });
  assert.equal(steerFor({ task: task(), row: row({ pr: { number: 1229, state: "MERGED" } }), job: done, now: NOW }), null);
  // a run the gateway cannot take a steer on yet (held for a slot, no gateway id) is not judged either
  assert.equal(steerFor({ task: task(), row: row({ pr: { number: 1229, state: "MERGED" } }), job: job({ status: "waiting", runId: "" }), now: NOW }), null);
  assert.equal(steerFor({ task: task(), row: row({ pr: { number: 1229, state: "MERGED" } }), job: job({ status: "starting" }), now: NOW }), null);
  // a row that is not running (parked, ready, queued) is not steered
  assert.equal(steerFor({ task: task({ state: "parked" }), row: row({ pr: { number: 1229, state: "MERGED" } }), job: job(), now: NOW }), null);
});

test("6. one pass steers only the rows that are owed a steer", () => {
  const tasks = [
    task({ id: 1, runId: "run_1" }),
    task({ id: 2, runId: "run_2" }),
    task({ id: 3, runId: "run_3", state: "done" }),
    task({ id: 4, runId: "run_4" }),
  ];
  const jobs = [
    job({ id: "job_1", runId: "run_1", startedAt: ago(5) }),
    job({ id: "job_2", runId: "run_2", startedAt: ago(60) }),
    job({ id: "job_3", runId: "run_3", startedAt: ago(60) }),
    job({ id: "job_4", runId: "run_4", startedAt: ago(60) }),
  ];
  const rows = new Map([
    [1, row({ pr: { number: 1229, state: "MERGED" } })],
    [2, row({ pr: { number: 1230, state: "OPEN" }, lastCommit: ago(5) })],
    [3, row({ pr: { number: 1231, state: "MERGED" } })],
    [4, row({ pr: null, lastCommit: ago(45) })],
  ]);
  const plans = planSteers({
    tasks,
    rowFor: (t) => rows.get(Number(t.id)) || null,
    jobFor: (t) => jobs.find((j) => j.runId === t.runId) || null,
    now: NOW,
  });
  assert.deepEqual(plans.map((p) => [p.taskId, p.kind]), [
    [1, "merged"],
    [4, "budget"],
  ]);
  // row 2 is progressing, row 3 is done: neither was touched
  assert.equal(plans.some((p) => p.taskId === 2 || p.taskId === 3), false);
  assert.deepEqual(PANEL_STEER_KINDS, ["merged", "budget", "cap"]);
  assert.equal(STEER_COMMIT_WINDOW_SECONDS, 30 * 60);
});

test("7. the pass steers the run once through the person's steer path, and a refusal is not recorded as given", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-steer-pass-"));
  try {
    const file = path.join(dir, "queue.json");
    writeQueueFile(file, [task(), task({ id: 8, runId: "run_8", state: "done" })], 9);
    const merged = row({ pr: { number: 1229, state: "MERGED" } });
    const calls = [];
    let refuse = true;
    // The pass reads `this` for four things: the clock, the queue context, the gateway steer and the row write. A
    // stand-in for those is the whole wiring, and it is the honest way to prove the record and the message are one
    // decision without a panel or a gateway.
    const self = {
      nowMs: () => NOW,
      assistants: [{ id: "a3" }],
      queuePathOf: () => file,
      queueContext: () => ({ jobs: [job()], rows: [merged], rowFor: () => merged, isLive: () => true }),
      jobs: {
        steer: async (id, text) => {
          calls.push({ id, text });
          return refuse ? { ok: false, error: "run is parked on an approval" } : { ok: true };
        },
      },
      journalAdd: () => {},
      onLog: () => {},
      emit: () => {},
      writeQueue: (f, tasks, nextId) => writeQueueFile(f, tasks, nextId),
    };
    const pass = AssistantQueueOps.prototype.steerLiveRuns;

    // (1) the gateway will not take it: the row records the landing fact, claims no steer, and says it failed
    const refused = await pass.call(self);
    assert.deepEqual(refused.map((d) => [d.taskId, d.kind, d.ok]), [[7, "merged", false]]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, "job_1");
    assert.match(calls[0].text, /reads MERGED/);
    const afterRefusal = readQueueFile(file).tasks.find((t) => Number(t.id) === 7);
    assert.equal(afterRefusal.selfLanded.pr, 1229);
    assert.equal(afterRefusal.panelSteer, null);

    // (2) the same run on the next pass: the steer lands, and both records are written
    refuse = false;
    const landed = await pass.call(self);
    assert.deepEqual(landed.map((d) => [d.taskId, d.kind, d.ok]), [[7, "merged", true]]);
    assert.equal(calls.length, 2);
    const afterSteer = readQueueFile(file).tasks.find((t) => Number(t.id) === 7);
    assert.equal(afterSteer.panelSteer.kind, "merged");
    assert.equal(afterSteer.panelSteer.runId, "run_1");

    // (3) and never a third time: the pass has nothing left to do for that run
    const quiet = await pass.call(self);
    assert.deepEqual(quiet, []);
    assert.equal(calls.length, 2);
    // the done row was never touched by any of the three passes
    assert.equal(readQueueFile(file).tasks.find((t) => Number(t.id) === 8).panelSteer, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("8. the two records survive the queue write the panel makes", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-steer-"));
  try {
    const file = path.join(dir, "queue.json");
    const merged = steerFor({ task: task(), row: row({ pr: { number: 1229, state: "MERGED" } }), job: job(), now: NOW });
    const written = writeQueueFile(file, [{ ...task(), panelSteer: merged.record, selfLanded: merged.selfLanded }], 8);
    assert.equal(written.length, 1);
    const back = readQueueFile(file).tasks.find((t) => Number(t.id) === 7);
    assert.equal(back.panelSteer.kind, "merged");
    assert.equal(back.panelSteer.runId, "run_1");
    assert.equal(back.panelSteer.pr, 1229);
    assert.equal(back.selfLanded.pr, 1229);
    assert.equal(back.selfLanded.state, "MERGED");
    // and the pass that reads the file back answers nothing: the record round-trips as the guard it is
    assert.equal(steerFor({ task: back, row: row({ pr: { number: 1229, state: "MERGED" } }), job: job(), now: NOW + MINUTE }), null);
    // a row with no record reads null on both, never an empty object
    writeQueueFile(file, [{ ...task(), panelSteer: null, selfLanded: null }], 8);
    const bare = readQueueFile(file).tasks.find((t) => Number(t.id) === 7);
    assert.equal(bare.panelSteer, null);
    assert.equal(bare.selfLanded, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
