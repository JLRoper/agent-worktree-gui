// THE ATTEMPT MODEL: one list of the cuts that started a run on a row (queue row 1201).
//
// The measured defect: a row with a LIVE worker drew NOT-RUNNING, because the card read `threads`/`threadTrees` and a
// keyless cut never appended either. Row 1202's record is the fixture below - one dead thread in `threads`, a live
// run named by `runId`, and a `cut` receipt whose thread appears in neither - and row 1201's is the harder one: no
// thread at all, only the receipt.
//
// What this file pins, in the order the model answers it:
//
//   1. an attempt is `{thread, tree, branch, runId, at, via}`; a thread is required, and an entry nobody can put on a
//      thread is dropped rather than kept as a placeholder;
//   2. a re-link of the same thread on the same run is a RESUME and updates in place, while a second run on a thread
//      the row already carried is a NEW attempt;
//   3. a row written before `runAttempts` existed still reads: `threads`/`threadTrees`/`threadRuns` are the attempts
//      they name, and the `cut` receipt is the attempt a keyless cut left (its thread was never in `threads`);
//   4. `attemptsFor` merges the stored list with that record, in the record's own order, and stamps each attempt with
//      its run's status from the job store;
//   5. `presentAttempts` puts the LIVE attempt first and marks every earlier one `folded`, and a row with nothing live
//      presents its newest attempt first;
//   6. the orphan record names the run and every row the line mentioned, so a cut that could not link is reconcilable.
import assert from "node:assert/strict";
import test from "node:test";
import { attemptsFor, attemptsFromRecord, normRunAttempts, noteAttempt, orphanCut, orphanCutLine, presentAttempts, TASK_ATTEMPTS_MAX } from "../lib/row-attempts.js";

const A = "wtgui-dead-attempt-aaaaaa";
const B = "wtgui-live-attempt-bbbbbb";
const TREE_A = "agent-worktree-gui/.worktrees/old-aaaaaa";
const TREE_B = "agent-worktree-gui/.worktrees/new-bbbbbb";

const job = (over = {}) => ({ id: "job-1", runId: "run_live", thread: B, status: "running", cwd: TREE_B, startedAt: "2026-12-17T23:00:00.000Z", ...over });

test("an attempt needs a thread, and every other fact is null when nothing recorded it", () => {
  assert.equal(normRunAttempts([{ tree: TREE_A }]), undefined, "an attempt nobody can put on a thread is not one");
  assert.deepEqual(normRunAttempts([{ thread: A, tree: `${TREE_A}/` }]), [{ thread: A, tree: TREE_A, branch: null, runId: null, at: null, via: null }]);
  assert.equal(normRunAttempts([]), undefined, "an empty list reads as absent, not as an empty claim");
  assert.equal(normRunAttempts(null), undefined);
  assert.equal(normRunAttempts([{ thread: A, at: "not a date" }])[0].at, null, "a stamp that is not a date is no stamp");
});

test("the list is capped at the NEWEST attempts, and a duplicate thread+run collapses to its newest spelling", () => {
  const many = Array.from({ length: TASK_ATTEMPTS_MAX + 4 }, (_, i) => ({ thread: `wtgui-${i}`, runId: `run_${i}` }));
  const capped = normRunAttempts(many);
  assert.equal(capped.length, TASK_ATTEMPTS_MAX);
  assert.equal(capped.at(-1).thread, `wtgui-${TASK_ATTEMPTS_MAX + 3}`, "the newest is kept");
  const dup = normRunAttempts([
    { thread: A, runId: "run_1", at: "2026-12-17T22:00:00.000Z" },
    { thread: A, runId: "run_1", tree: TREE_A, at: "2026-12-17T23:00:00.000Z" },
  ]);
  assert.equal(dup.length, 1, "one run on one thread happened once");
  assert.equal(dup[0].tree, TREE_A);
  assert.equal(dup[0].at, "2026-12-17T23:00:00.000Z", "the newest spelling wins");
});

test("a resume updates its attempt in place, and a new run on a carried thread is a new attempt", () => {
  const first = noteAttempt(undefined, { thread: A, runId: "run_1", tree: TREE_A, at: "2026-12-17T22:00:00.000Z" });
  assert.equal(first.length, 1);
  const resumed = noteAttempt(first, { thread: A, runId: "run_1", at: "2026-12-17T22:30:00.000Z" });
  assert.equal(resumed.length, 1, "a resume does not append");
  assert.equal(resumed[0].at, "2026-12-17T22:30:00.000Z");
  assert.equal(resumed[0].tree, TREE_A, "and it cannot erase the tree the cut made");
  const retried = noteAttempt(resumed, { thread: A, runId: "run_2", tree: TREE_B, at: "2026-12-17T23:00:00.000Z" });
  assert.deepEqual(retried.map((one) => one.runId), ["run_1", "run_2"], "a failed attempt and its retry are two attempts");
});

test("a row written before the field existed reads through its threads, its maps and its cut receipt", () => {
  const derived = attemptsFromRecord({
    threads: [A],
    threadTrees: { [A]: { path: TREE_A } },
    threadRuns: { [A]: "run_dead" },
    cut: { tree: TREE_B, branch: "20261217_1845_KEY-741984_rowLinkModel", runId: "run_live", thread: B, at: "2026-12-17T23:45:31.578Z" },
  });
  assert.deepEqual(derived.map((one) => one.thread), [A, B], "the thread list first, the receipt's own thread after it");
  assert.equal(derived[0].tree, TREE_A);
  assert.equal(derived[0].runId, "run_dead");
  assert.deepEqual(
    { tree: derived[1].tree, branch: derived[1].branch, runId: derived[1].runId, at: derived[1].at },
    { tree: TREE_B, branch: "20261217_1845_KEY-741984_rowLinkModel", runId: "run_live", at: "2026-12-17T23:45:31.578Z" },
    "the keyless cut's receipt IS its attempt",
  );
  // A refused receipt cut nothing, so it is not an attempt.
  assert.deepEqual(attemptsFromRecord({ threads: [], cut: { refused: true, reason: "no", at: "2026-12-17T23:00:00.000Z" } }), []);
  // A receipt whose thread the list already carries fills that entry instead of adding a second one.
  const same = attemptsFromRecord({ threads: [B], cut: { tree: TREE_B, branch: "b", runId: "run_live", thread: B, at: "2026-12-17T23:45:31.578Z" } });
  assert.equal(same.length, 1);
  assert.equal(same[0].tree, TREE_B);
  assert.equal(same[0].runId, "run_live");
});

test("attemptsFor merges the record with the stored list in the row's own order, and reads each run's status", () => {
  const jobs = [job({ id: "job-old", runId: "run_dead", thread: A, status: "failed", cwd: TREE_A }), job({ id: "job-live", runId: "run_live", thread: B })];
  const merged = attemptsFor(
    {
      threads: [A],
      threadTrees: { [A]: { path: TREE_A } },
      threadRuns: { [A]: "run_dead" },
      cut: { tree: TREE_B, branch: "br", runId: "run_live", thread: B, at: "2026-12-17T23:45:31.578Z" },
      runAttempts: [{ thread: B, tree: TREE_B, branch: "br", runId: "run_live", at: "2026-12-17T23:45:31.578Z", via: "row" }],
    },
    { jobs },
  );
  assert.deepEqual(merged.map((one) => one.thread), [A, B], "the row's order, not the stored list's");
  assert.deepEqual(merged.map((one) => one.status), ["failed", "running"]);
  assert.deepEqual(merged.map((one) => one.live), [false, true], "only the run under a LIVE status is live");
  assert.equal(merged[1].via, "row", "the stored fact survives the merge");

  // A row with no store at all claims no status and nothing live.
  const blind = attemptsFor({ threads: [B], threadRuns: { [B]: "run_live" } });
  assert.equal(blind[0].status, null);
  assert.equal(blind[0].live, false);
});

test("presentAttempts puts the live attempt first and folds every earlier one", () => {
  const attempts = [
    { thread: A, runId: "run_dead", live: false },
    { thread: B, runId: "run_live", live: true },
  ];
  const presented = presentAttempts(attempts, { runId: "run_live" });
  assert.deepEqual(presented.map((one) => one.thread), [B, A]);
  assert.deepEqual(presented.map((one) => one.folded), [false, true], "the live one leads; the record is folded behind it");

  // The run the ROW names leads even when a later duplicate was appended after it (queue row 1189's shape).
  const duplicateAfter = [
    { thread: A, runId: "run_live", live: true },
    { thread: B, runId: "run_dup", live: false },
  ];
  assert.deepEqual(presentAttempts(duplicateAfter, { runId: "run_live" }).map((one) => one.thread), [A, B]);

  // Nothing live: the newest attempt is the one to read first.
  assert.deepEqual(presentAttempts([{ thread: A, live: false }, { thread: B, live: false }]).map((one) => one.thread), [B, A]);
  assert.deepEqual(presentAttempts([]), [], "a row with no attempt presents nothing at all");
});

test("the orphan record names the run, its tree and every row the line mentioned", () => {
  const record = orphanCut({
    job: { id: "job-9", runId: "run_9", thread: B, branch: "br", worktreePath: `${TREE_B}/` },
    ids: [1201, 1201, 1204],
    why: "the brief names #1201 and #1204, and a cut links ONE row",
    at: "2026-12-17T23:50:00.000Z",
  });
  assert.deepEqual(
    { tree: record.tree, branch: record.branch, thread: record.thread, runId: record.runId, ids: record.ids },
    { tree: TREE_B, branch: "br", thread: B, runId: "run_9", ids: [1201, 1204] },
  );
  const line = orphanCutLine(record);
  assert.match(line, /a run started on thread wtgui-live-attempt-bbbbbb in agent-worktree-gui\/\.worktrees\/new-bbbbbb \(run run_9\) and carries no queue row/);
  assert.match(line, /the brief names #1201 and #1204, and a cut links ONE row/);
  assert.match(line, /the line named #1201 and #1204/);
});
