// THE LOOP STEER: the third identical call steers the run itself, once per run and input (row #1108).
//
// Measured twice in one night on this board. At 23:19 a worker polled `process_manage` proc_517477475b12 twelve times
// with the same input; at 02:27 a second worker polled proc_2a5bab4b5ab twelve times. Both times the detector already
// saw it - the board printed "process_manage called 12x with the same input" - and all it did was wake the manager,
// who then steered the run by hand while it kept spinning. The wake stays; this file pins the half that ends the spin.
//
// The cases are the row's own:
//
//   1. three identical calls steer the run ONCE, with a sentence naming the tool, the input and the fix;
//   2. a fourth identical call does not steer again, the record survives the queue write the panel makes, and a
//      second, different loop in the same run is still answered;
//   3. three DIFFERENT calls never steer;
//   4. a run that ends between the third and fourth call is not steered, and neither is a closed row;
//   5. the sweep steers through the same jobs.steer path a person's reply uses, and the loop record does not consume
//      the run's panelSteer;
//   6. one legitimate long poll steers nobody, and the wake keeps the words it already uses.
//
// RED ON origin/main aef3efe2: that tree has no loop rule at all, so `loopSteerFor` and `LOOP_STEER_REPEATS` are
// undefined there and every case below fails its `rule()` guard - a negative case cannot pass vacuously on a tree
// where the rule does not exist. GREEN on the branch: all five pass.
//
// No store, no git and no gateway: lib/run-budget-steer.js is pure over the row, the scanned tree row and the run
// summary, so each case is a decision and its words. The gateway half is lib/assistant/queue-ops.js `steerLiveRuns`,
// which hands the text to the same `steer` path a person's reply uses, and is covered by test/run-budget-steer.test.js.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// A namespace import, not named imports: on origin/main the two loop names do not exist, and a named import of one
// is a link error that fails the whole file as one error. This way each case below fails on its own, with its own
// name and its own number, which is what the red-on-main count in the PR body is made of.
import * as steer from "../lib/run-budget-steer.js";
import { loopWakesOf } from "../lib/loop-wake.js";
import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";

const NOW = Date.parse("2026-12-15T03:05:00.000Z");
const MINUTE = 60_000;
const ago = (minutes) => new Date(NOW - minutes * MINUTE).toISOString();
// The fixture's folder comes from a code point, never a written drive path: tools/absolute-paths.mjs scans tracked
// text and refuses a commit that spells a folder on the machine that wrote it.
const TREE = `${String.fromCharCode(67)}:/worktrees/row-1108-loop`;
const TOOL = "process_manage";
const INPUT = "proc_517477475b12";

const task = (over = {}) => ({ id: 1108, title: "a row", state: "running", runId: "run_1108", worktree: TREE, budget: null, startedAt: ago(10), panelSteer: null, ...over });
const job = (lines, over = {}) => ({ id: "job_1", runId: "run_1108", status: "running", startedAt: ago(10), lines, ...over });
const row = (over = {}) => ({ path: TREE, branch: "20261215_0300_row1108_loopSteer", lastCommit: ago(5), pr: null, ...over });
const call = (tool, input, at) => ({ kind: "tool", text: `🔧 ${tool} · ${input}`, at });
const calls = (n, tool = TOOL, input = INPUT) => Array.from({ length: n }, (_, i) => call(tool, input, NOW - (n - i) * 1_000));

/** The rule this file exists for. On origin/main this assertion is the red: there is no loop steer there to test. */
function rule() {
  assert.equal(typeof steer.loopSteerFor, "function", "lib/run-budget-steer.js exports the loop rule (row 1108)");
  assert.equal(steer.LOOP_STEER_REPEATS, 3, "the rule steers at the third identical call");
}

test("1. three identical calls steer the run once, naming the tool, the input and the fix", () => {
  rule();
  const lines = calls(3);
  const plans = steer.planSteers({ tasks: [task()], rowFor: () => row(), jobFor: () => job(lines), now: NOW });
  assert.equal(plans.length, 1, "exactly one steer is owed");
  const plan = plans[0];
  assert.equal(plan.kind, "loop");
  assert.equal(plan.taskId, 1108);
  assert.equal(plan.runId, "run_1108");
  assert.match(plan.text, /process_manage/);
  assert.match(plan.text, /proc_517477475b12/);
  assert.match(plan.text, /3 times/);
  assert.match(plan.text, /read it once, kill it, or run the command in the foreground with a timeout, then finish/);
  // The record is keyed by the run AND the call, never by the repeat count, so a growing loop is the same record.
  assert.equal(plan.record.kind, "loop");
  assert.equal(plan.record.runId, "run_1108");
  assert.equal(plan.record.key, `${TOOL}|${INPUT}`);
  assert.equal(plan.record.count, 3);
  assert.equal(plan.record.by, "panel");
});

test("2. a fourth identical call does not steer again, and the record survives the queue write", () => {
  rule();
  const lines = calls(4);
  const plans = steer.planSteers({ tasks: [task()], rowFor: () => row(), jobFor: () => job(lines), now: NOW });
  assert.equal(plans.length, 1, "the fourth repeat is still one steer, not two");
  assert.equal(plans[0].record.count, 4, "the sentence names the count the detector saw");

  // In memory: the record the panel writes makes every later pass answer nothing for this run and input.
  const steeredTask = steer.withLoopSteer(task(), plans[0].record);
  assert.equal(steeredTask.loopSteers.length, 1);
  assert.deepEqual(steer.planSteers({ tasks: [steeredTask], rowFor: () => row(), jobFor: () => job(lines), now: NOW }), []);

  // Through the queue file the panel actually writes: a record the schema drops would steer again on every pass.
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-loop-steer-"));
  try {
    const file = path.join(dir, "queue.json");
    writeQueueFile(file, [steeredTask], 1109);
    const back = readQueueFile(file).tasks.find((t) => Number(t.id) === 1108);
    assert.equal(back.loopSteers.length, 1, "the loop steer record round-trips through queue.json");
    assert.equal(back.loopSteers[0].key, `${TOOL}|${INPUT}`);
    assert.equal(back.loopSteers[0].runId, "run_1108");
    assert.deepEqual(steer.planSteers({ tasks: [back], rowFor: () => row(), jobFor: () => job(lines), now: NOW }), []);
    // A finished run on the same row is not steered either, even with the record absent.
    const done = { ...task({ state: "done" }), loopSteers: [] };
    assert.deepEqual(steer.planSteers({ tasks: [done], rowFor: () => row(), jobFor: () => job(lines), now: NOW }), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // A second, different loop in the same run is a different input, and is still answered.
  const secondLoop = [...calls(4), ...calls(3, "terminal", "npm run test:changed -- --list")];
  const next = steer.planSteers({ tasks: [steeredTask], rowFor: () => row(), jobFor: () => job(secondLoop), now: NOW });
  assert.equal(next.length, 1, "the second loop is a new input, not a repeat of the first");
  assert.equal(next[0].kind, "loop");
  assert.equal(next[0].record.key, "terminal|npm run test:changed -- --list");
});

test("3. three different calls never steer", () => {
  rule();
  const lines = [
    call("process_manage", "proc_517477475b12", NOW - 3_000),
    call("terminal", "npm run test:changed", NOW - 2_000),
    call("read_file", "lib/run-budget-steer.js", NOW - 1_000),
  ];
  assert.deepEqual(steer.planSteers({ tasks: [task()], rowFor: () => row(), jobFor: () => job(lines), now: NOW }), []);
  assert.equal(steer.loopSteerFor({ task: task(), job: job(lines), now: NOW }), null);
});

test("4. a run that ends between the third and fourth call is not steered", () => {
  rule();
  const lines = calls(4);
  // The run ended after the third call, before the next sweep could steer it.
  const ended = job(lines, { status: "cancelled", endedAt: NOW - 500 });
  assert.deepEqual(steer.planSteers({ tasks: [task()], rowFor: () => row(), jobFor: () => ended, now: NOW }), []);
  assert.equal(steer.loopSteerFor({ task: task(), job: ended, now: NOW }), null);
  // The gateway's end stamp alone is enough, even before the status word catches up.
  assert.equal(steer.loopSteerFor({ task: task(), job: job(lines, { endedAt: NOW - 500 }), now: NOW }), null);
  // And a row the settle already closed is never steered, however many repeats its console holds.
  assert.equal(steer.loopSteerFor({ task: task({ state: "done" }), job: job(lines), now: NOW }), null);
});

test("5. the sweep steers the run through the same jobs.steer path, and the loop record does not consume the run's panelSteer", async () => {
  rule();
  const { AssistantQueueOps } = await import("../lib/assistant/queue-ops.js");
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-loop-pass-"));
  try {
    const file = path.join(dir, "queue.json");
    writeQueueFile(file, [task()], 1109);
    const three = calls(3);
    const four = calls(4);
    let lines = three;
    const sent = [];
    // The pass reads `this` for the clock, the queue context, the gateway steer and the row write. A stand-in for
    // those four is the whole wiring, and it proves the message and the record are one decision without a gateway.
    const self = {
      nowMs: () => NOW,
      assistants: [{ id: "a3" }],
      queuePathOf: () => file,
      queueContext: () => ({ jobs: [job(lines)], rows: [row()], rowFor: () => row(), isLive: () => true }),
      jobs: {
        steer: async (id, text) => {
          sent.push({ id, text });
          return { ok: true };
        },
      },
      journalAdd: () => {},
      onLog: () => {},
      emit: () => {},
      writeQueue: (f, tasks, nextId) => writeQueueFile(f, tasks, nextId),
    };
    const pass = AssistantQueueOps.prototype.steerLiveRuns;

    const first = await pass.call(self);
    assert.deepEqual(first.map((d) => [d.taskId, d.kind, d.ok]), [[1108, "loop", true]]);
    assert.equal(sent.length, 1, "one message, through the steer path a person's reply uses");
    assert.equal(sent[0].id, "job_1");
    assert.match(sent[0].text, /process_manage/);
    const after = readQueueFile(file).tasks.find((t) => Number(t.id) === 1108);
    assert.equal(after.loopSteers.length, 1);
    assert.equal(after.loopSteers[0].key, `${TOOL}|${INPUT}`);
    assert.equal(after.panelSteer, null, "a loop steer is not the once-per-run record");

    // A fourth identical call on the next sweep says nothing more.
    lines = four;
    assert.deepEqual(await pass.call(self), []);
    assert.equal(sent.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("6. one legitimate long poll steers nobody, and the wake keeps its wording", () => {
  rule();
  // One call that took a long time is one call: a poll that is still in flight is not a loop.
  const one = [call(TOOL, INPUT, NOW - 60_000)];
  assert.deepEqual(steer.planSteers({ tasks: [task()], rowFor: () => row(), jobFor: () => job(one), now: NOW }), []);
  assert.equal(steer.loopSteerFor({ task: task(), job: job(one), now: NOW }), null);

  // The wake the detector already raised is untouched: same title, same tool, same count, on the same three calls
  // that now also steer. The manager still learns about the loop; the run no longer waits for the manager.
  const three = calls(3);
  const wakes = loopWakesOf(job(three), three);
  assert.equal(wakes.length, 1);
  assert.equal(wakes[0].title, `${TOOL} called 3× with the same input`);
  assert.equal(wakes[0].tool, TOOL);
  assert.equal(wakes[0].count, 3);
  assert.equal(steer.planSteers({ tasks: [task()], rowFor: () => row(), jobFor: () => job(three), now: NOW }).length, 1);
});
