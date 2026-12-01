// The stage self-check executor - lib/pipeline-selfcheck.js - and the one write it feeds.
//
// WHY THIS FILE EXISTS. The reader's ruling on pipeline definitions is that the panel is the runtime home and the
// authoring repository is not read at run time, so a stage's `self_check` is carried by the import and run from the
// bundle. The executor is the half that has to be true for that sentence to mean anything: the command runs as the
// document wrote it, in the stage's tree, and its exit code and stdout hash come back as a record.
//
// Six facts, each driven:
//
//   1. a passing check is `ran: true`, `exitCode: 0`, and carries the stdout's hash, byte count and first line - the
//      line is what a check like `jq -r '.kind' ... | wc -l` actually reports;
//   2. a check whose own words say no (a missing file, a false predicate) is STILL a run: `ran: true` with the exit
//      code, and the reason the child wrote is kept - a failed check is not a check that could not be started;
//   3. a tree that is not there, and a stage that declares no check, are `ran: false` with a sentence - the two facts a
//      caller must not read as a red check;
//   4. the command is run in the TREE IT WAS GIVEN: the same command against two directories answers `0` in the one
//      that holds the file and non-zero in the one that does not;
//   5. the record lands on the row's stage run and reads back from the queue file - `pipelineRun.stageRuns[].selfCheck`
//      - so a reader sees the check beside the status and the artifact it judged;
//   6. `selfCheckOf` answers the definition's check only, so a caller asking "does this stage declare one" never has to
//      know the shape of a loaded stage.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { runStageSelfCheck, selfCheckOf } from "../lib/pipeline-selfcheck.js";
import { settleStageRun, stageRunFor } from "../lib/task-pipeline.js";

const check = (command) => ({ command, reports: ["command", "exit_code", "stdout_sha256"] });

// A scratch tree, thrown away by the test that made it.
function scratchTree(files = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-selfcheck-"));
  for (const [rel, body] of Object.entries(files)) {
    const target = path.join(dir, rel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
  return dir;
}

test("a passing check records its exit code, stdout hash and the line it answered", async () => {
  const tree = scratchTree({ "out/Q3/records.jsonl": '{"kind":"principal"}\n{"kind":"operation"}\n{"kind":"boundary"}\n' });
  try {
    // The shape the shipped documents use: a pipeline of shell stages whose answer is what they print.
    const stage = { id: "S162", selfCheck: check("jq -r '.kind' out/Q3/records.jsonl | sort -u | wc -l") };
    const record = await runStageSelfCheck(stage, { tree, at: new Date("2026-12-01T00:00:00Z") });
    assert.equal(record.stage, "S162");
    assert.equal(record.tree, tree);
    assert.equal(record.at, "2026-12-01T00:00:00.000Z");
    assert.equal(record.command, "jq -r '.kind' out/Q3/records.jsonl | sort -u | wc -l");
    assert.equal(record.ran, true);
    assert.equal(record.exitCode, 0);
    assert.equal(record.timedOut, false);
    // Three kinds, so the answer line is "3" and the hash is of the stdout bytes - not of the file it read.
    assert.equal(record.stdoutLine, "3");
    assert.equal(record.stdoutBytes, 2);
    assert.match(record.stdoutSha256, /^[0-9a-f]{64}$/);
    assert.equal(record.stderrLine, "");
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});

test("a check that fails is a run with a non-zero exit, and the child's reason is kept", async () => {
  const tree = scratchTree({ "out/combined.json": '{"criteria_pass": false}' });
  try {
    const stage = { id: "S167", selfCheck: check("jq -e '.criteria_pass == true' out/combined.json") };
    const record = await runStageSelfCheck(stage, { tree });
    assert.equal(record.ran, true);
    assert.equal(record.exitCode, 1);
    // `jq -e` answers `false` and exits 1: the answer is on stdout, and the record keeps it.
    assert.equal(record.stdoutLine, "false");

    // A check naming a file that is not there exits 2 and says why on stderr; a record with no reason is unreadable.
    const missing = await runStageSelfCheck({ id: "S167", selfCheck: check("jq -e '.a == 1' out/nothing.json") }, { tree });
    assert.equal(missing.ran, true);
    assert.equal(missing.exitCode, 2);
    assert.match(missing.stderrLine, /Could not open file|No such file/);
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});

test("no check, no tree and an absent tree are 'not run', never a red check", async () => {
  const tree = scratchTree({});
  try {
    const none = await runStageSelfCheck({ id: "S1", selfCheck: null }, { tree });
    assert.equal(none.ran, false);
    assert.equal(none.exitCode, null);
    assert.match(none.reason, /declares no self-check/);

    const noTree = await runStageSelfCheck({ id: "S1", selfCheck: check("true") }, {});
    assert.equal(noTree.ran, false);
    assert.match(noTree.reason, /no tree was named/);

    const gone = await runStageSelfCheck({ id: "S1", selfCheck: check("true") }, { tree: path.join(tree, "not-there") });
    assert.equal(gone.ran, false);
    assert.match(gone.reason, /is not there/);
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});

test("the check runs in the tree it is given, so the same command answers differently in two trees", async () => {
  const withFile = scratchTree({ "out/Q1/records.jsonl": '{"source":"schema/planner.ts:12"}\n' });
  const without = scratchTree({});
  try {
    const stage = { id: "S160", selfCheck: check("jq -se 'length > 0 and all(.[]; .source != null)' out/Q1/records.jsonl") };
    const passed = await runStageSelfCheck(stage, { tree: withFile });
    const failed = await runStageSelfCheck(stage, { tree: without });
    assert.equal(passed.exitCode, 0);
    assert.equal(passed.stdoutLine, "true");
    assert.notEqual(failed.exitCode, 0);
    assert.equal(failed.tree, without);
  } finally {
    rmSync(withFile, { recursive: true, force: true });
    rmSync(without, { recursive: true, force: true });
  }
});

test("the record lands on the stage run and reads back from the queue file", async () => {
  const tree = scratchTree({ "out/Q1/records.jsonl": '{"source":"schema/planner.ts:12"}\n' });
  const stateDir = mkdtempSync(path.join(os.tmpdir(), "wag-selfcheck-queue-"));
  try {
    const file = path.join(stateDir, "assistants", "assistant-1", "queue.json");
    const row = {
      id: 1,
      title: "one row, one stage",
      state: "running",
      worktree: tree,
      pipelineRun: {
        pipeline: "poc-breaking-suite",
        stage: "S160",
        enteredAt: "2026-12-01T00:00:00.000Z",
        stageRuns: [{ id: "poc-breaking-suite/S160#1", stage: "S160", visit: 1, at: "2026-12-01T00:00:00.000Z", thread: "t", job: "j", status: "done", decision: null }],
      },
    };
    writeQueueFile(file, [row], 2);

    const record = await runStageSelfCheck(
      { id: "S160", selfCheck: check("jq -se 'length > 0 and all(.[]; .source != null)' out/Q1/records.jsonl") },
      { tree },
    );
    const settled = settleStageRun(readQueueFile(file).tasks[0], { stage: "S160", selfCheck: record });
    writeQueueFile(file, [settled], 2);

    // The read-back is the proof: the panel reads this file, so the check must be ON it, under the stage run's entry.
    const back = readQueueFile(file).tasks.find((task) => Number(task.id) === 1);
    const entry = stageRunFor(back.pipelineRun, { stage: "S160" });
    assert.equal(entry.selfCheck.command, record.command);
    assert.equal(entry.selfCheck.exitCode, 0);
    assert.equal(entry.selfCheck.stdoutSha256, record.stdoutSha256);
    assert.equal(entry.selfCheck.tree, tree);
  } finally {
    rmSync(tree, { recursive: true, force: true });
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("selfCheckOf answers the definition's check, and null for a stage that declares none", () => {
  assert.deepEqual(selfCheckOf({ id: "S1", selfCheck: check("true") }), { command: "true", reports: ["command", "exit_code", "stdout_sha256"] });
  assert.equal(selfCheckOf({ id: "S1", selfCheck: null }), null);
  assert.equal(selfCheckOf({ id: "S1" }), null);
  // A blank command is no check: a shell run with an empty string would exit 0 and read as a green stage.
  assert.equal(selfCheckOf({ id: "S1", selfCheck: { command: "   ", reports: [] } }), null);
  assert.equal(selfCheckOf(null), null);
});
