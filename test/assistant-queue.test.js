// The per-assistant task queue, driven directly: no server, no browser, no git. Everything the module derives — stale,
// conflict, the digest's shape — is computed from arguments a test can hand it, which is the whole reason the callers
// pass `isLive`/`rowFor` in rather than the module reaching for the job store.
//
// What this pins, in the order the brief lists it:
//   1. add: a title is the only requirement; the task starts queued with an id and a creator;
//   2. each state: queued → running stamps startedAt, done stamps doneAt/doneBy, parked keeps its reason, and a
//      transition to the state it is already in reports `changed: false` rather than pretending to work;
//   3. reassign and the Move: the owner changes and the move is recorded on the task as movedFrom, and the record
//      LEAVES the source queue file for the target's under an id of its own (`adoptTask`) — a task handed to Assistant
//      #2 that still sits in Assistant #1's file is the defect this pins;
//   4. stale: a running task whose thread has no live run reads stale, with the sentence that says why;
//   5. conflict: a queued task whose files intersect those of a row a live job is working is skipped, and the reason
//      names the live holder;
//   6. panel-completed: a settled thread whose PR reads MERGED is marked done by "panel"; a failed settle goes back to
//      queued with attempts+1 and the reason;
//   7. the digest: the top N queued, every running task with its thread, every stale one, and nothing at all when the
//      queue is empty — and every line carrying the same five facts (state, thread, worktree, PR state, why it is not
//      going), with a live thread saying LIVE rather than leaving it to the absence of STALE;
//   8. the route's designed mechanism for a CROSS-ASSISTANT write: a body with no action is a 400 that writes nothing,
//      and a row filed with `by: "assistant-4"` into another assistant's queue lands queued, naming the filer in
//      `createdBy` and owning nobody — and neither a re-read nor a later edit hands it to the queue's own assistant.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { Waves } from "../lib/waves.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import {
  TASK_BUCKET,
  TASK_OPEN,
  TASK_STATES,
  addTask,
  adoptTask,
  currentThread,
  deleteTask,
  decorateTasks,
  editTask,
  intersectingFiles,
  isTaskState,
  linkTaskRun,
  parseReviewPr,
  pickTask,
  queueCounts,
  queueDigest,
  readQueueFile,
  reassignTask,
  requeueStale,
  setTaskState,
  settleTasks,
  taskFacts,
  taskThreadRuns,
  threadOfRun,
  writeQueueFile,
} from "../lib/assistant/queue.js";
import { fixtureGitArgs } from "../tools/panel-testkit.mjs";

const at = (iso) => new Date(iso);
const TREE = "C:/ProjectDevelopment/Menu/.worktrees/put-the-project-name-5efc0d";

// REMOVING A TEMP TREE ON WINDOWS, and why this is a function. A recursive `rm` lists a directory and then removes
// what it found; a child that APPEARS between the listing and the rmdir is left behind and the removal answers
// ENOTEMPTY naming the parent. The assistant's own debounced write is exactly that child: `Assistant.persist` arms a
// 400 ms timer, and a test body that ends right after a queue write leaves it armed. The red is the cleanup, not the
// assertion, and it moved from run to run because which timer is still armed at the end is timing (measured here
// 2026-12-17; the same shape was measured in test/assistant-carry-key.test.js on 2026-12-08). So the teardown stops
// the timers FIRST, then removes, and retries a removal the OS still holds open. `t.after` awaits the promise this
// returns, so a failed removal still reddens the test rather than vanishing.
function removeTempDir(dir, assistant = null) {
  for (const timer of [assistant?.persistTimer, assistant?.wakeTimer, assistant?.timer, assistant?.settleTimer]) clearTimeout(timer);
  return rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

// ---- add -------------------------------------------------------------------------------------------------

test("addTask starts a task queued, with an id and the creator recorded", () => {
  const { task, tasks, nextId } = addTask([], { title: "  land the queue tab  ", detail: "and its tests" }, { by: "reader", at: at("2024-05-01T10:00:00Z") });
  assert.equal(task.id, 1);
  assert.equal(task.title, "land the queue tab");
  assert.equal(task.detail, "and its tests");
  assert.equal(task.state, "queued");
  assert.equal(task.createdBy, "reader");
  assert.equal(task.createdAt, "2024-05-01T10:00:00.000Z");
  assert.equal(task.startedAt, null);
  assert.equal(task.doneAt, null);
  assert.equal(task.doneBy, null);
  assert.equal(task.attempts, 0);
  assert.deepEqual(task.files, []);
  assert.equal(tasks.length, 1);
  assert.equal(nextId, 2);
});

test("addTask defaults the fields a caller did not give, and refuses a task with no title", () => {
  const { task } = addTask([], { title: "x" });
  assert.equal(task.owner, null);
  assert.equal(task.thread, null);
  assert.equal(task.worktree, null);
  assert.equal(task.createdBy, "reader");
  assert.throws(
    () => addTask([], { title: "   " }),
    (err) => err.code === "queue-title" && /needs a title/.test(err.message),
  );
});

test("addTask's files are normalised, de-duplicated and capped", () => {
  const { task } = addTask([], { title: "t", files: ["lib/assistant.js", "./lib/assistant.js", "LIB\\Assistant.JS", "public/assistant.js"] });
  assert.deepEqual(task.files, ["lib/assistant.js", "public/assistant.js"]);
});

// ---- project: a NAME on the card, optional and derived when absent --------------------------------------
test("a task's project is optional and is kept as the directory NAME, never the path", () => {
  const { task } = addTask([], { title: "name the project", project: "C:/ProjectDevelopment/Menu" });
  assert.equal(task.project, "Menu", "a path posted by a script is reduced to the name the card has room for");
  assert.equal(addTask([], { title: "no project" }).task.project, null, "an absent project means nothing known");
  // The file a row is read from is the same door: an old queue.json with no project reads as null, not as a guess.
  assert.equal(pickTask({ id: 9, title: "old row" }).project, null);
  assert.equal(pickTask({ id: 9, title: "old row", project: "Menu" }).project, "Menu");
  assert.equal(pickTask({ id: 9, title: "old row", project: "  " }).project, null, "whitespace is not a project");
});

test("editTask sets and clears the project, and an edit that says nothing leaves it alone", () => {
  const { tasks } = addTask([], { title: "carry it", project: "Menu" });
  const retitled = editTask(tasks, 1, { title: "carry it still" });
  assert.equal(retitled.task.project, "Menu", "a title edit cannot erase the project the cut wrote");
  const moved = editTask(tasks, 1, { project: "agent-worktree-gui" });
  assert.equal(moved.task.project, "agent-worktree-gui");
  const cleared = editTask(tasks, 1, { project: "" });
  assert.equal(cleared.task.project, null, "an empty project sends the row back to \"nothing known\"");
});

test("linkTaskRun stamps the project the cut knew, and a later link cannot erase it", () => {
  const { tasks } = addTask([], { title: "at the cut" });
  const linked = linkTaskRun(tasks, 1, { thread: "T1", worktree: TREE, project: "C:/ProjectDevelopment/Menu" });
  assert.equal(linked.task.project, "Menu");
  const again = linkTaskRun(linked.tasks, 1, { thread: "T2", worktree: TREE });
  assert.equal(again.task.project, "Menu", "a link with nothing to say keeps the project already on the row");
});

test("the decorated row carries its own project, for a card with no project of its own", () => {
  const { tasks } = addTask([], { title: "in the project checkout", worktree: "C:/ProjectDevelopment/Menu" });
  const [task] = decorateTasks(tasks, {
    rowFor: () => ({ path: "C:/ProjectDevelopment/Menu", project: "Menu", branch: "main", verdict: "ON MAIN" }),
  });
  assert.equal(task.row.project, "Menu", "the row's project is the fallback the card reads");
  const [bare] = decorateTasks(tasks, { rowFor: () => ({ path: "C:/ProjectDevelopment/Menu", branch: "main" }) });
  assert.equal(bare.row.project, null, "a row with no project says nothing rather than guessing");
});

// ---- each state ------------------------------------------------------------------------------------------

test("setTaskState stamps the timestamps each state owns", () => {
  const { tasks: added } = addTask([], { title: "carry it" }, { at: at("2024-05-01T10:00:00Z") });
  const running = setTaskState(added, 1, "running", { by: "assistant-1", at: at("2024-05-01T10:05:00Z") });
  assert.equal(running.changed, true);
  assert.equal(running.task.state, "running");
  assert.equal(running.task.startedAt, "2024-05-01T10:05:00.000Z");
  assert.equal(running.task.doneAt, null);

  const done = setTaskState(running.tasks, 1, "done", { by: "reader", reason: "landed", at: at("2024-05-01T11:00:00Z") });
  assert.equal(done.task.state, "done");
  assert.equal(done.task.doneAt, "2024-05-01T11:00:00.000Z");
  assert.equal(done.task.doneBy, "reader");
  assert.equal(done.task.reason, "landed");

  const parked = setTaskState(done.tasks, 1, "parked", { reason: "waiting on the PR review", at: at("2024-05-01T12:00:00Z") });
  assert.equal(parked.task.state, "parked");
  assert.equal(parked.task.doneAt, null);
  assert.equal(parked.task.doneBy, null);
  assert.equal(parked.task.reason, "waiting on the PR review");

  const requeued = setTaskState(parked.tasks, 1, "queued", { at: at("2024-05-01T13:00:00Z") });
  assert.equal(requeued.task.state, "queued");
  assert.equal(requeued.task.startedAt, null, "a re-queued task starts clean");
  assert.equal(requeued.task.doneAt, null);
  assert.equal(requeued.task.doneBy, null);
});

// The round-4 defect: `linkTaskRun` unconditionally wrote `running` and cleared `hold`/`reason`, so a park written
// while the spawn was linking was erased. The row then said a run had started and the gate it was waiting on was
// gone from the record - and a park is the reader's decision, not a state the link may overrule.
test("a link fills facts and leaves a park exactly as it was", () => {
  const { tasks: added } = addTask([], { title: "the gate" }, { at: at("2024-05-01T10:00:00Z"), nextId: 11 });
  const parked = setTaskState(added, 11, "parked", { hold: { kind: "manual", value: "" }, reason: "the gate could not be read", at: at("2024-05-01T10:05:00Z") });
  const linked = linkTaskRun(parked.tasks, 11, { thread: "thread-X", runId: "run_abc123", worktree: "C:/trees/x", project: "menu", at: at("2024-05-01T10:06:00Z") });
  assert.equal(linked.task.state, "parked", "a link is not a state transition");
  assert.deepEqual(linked.task.hold, { kind: "manual", value: "", since: "2024-05-01T10:05:00.000Z" });
  assert.equal(linked.task.reason, "the gate could not be read");
  // ...and the facts it exists to record are all there.
  assert.equal(linked.task.thread, "thread-X");
  assert.equal(linked.task.runId, "run_abc123");
  assert.equal(linked.task.worktree, "C:/trees/x");
  assert.equal(linked.task.project, "menu");
  assert.equal(linked.task.startedAt, "2024-05-01T10:06:00.000Z", "the start is still a fact the link records");

  // The spawn's own path is unchanged: a queued row becomes running, with its start stamped and the hold cleared.
  const { tasks: queued } = addTask([], { title: "go" }, { at: at("2024-05-01T10:00:00Z") });
  const begun = linkTaskRun(queued, 1, { thread: "thread-Y", runId: "run_def456", at: at("2024-05-01T10:01:00Z") });
  assert.equal(begun.task.state, "running");
  assert.equal(begun.task.hold, null);
  assert.equal(begun.task.reason, "");
  assert.equal(begun.task.startedAt, "2024-05-01T10:01:00.000Z");
});

// The round-4 rows read 0 s for a 20 m 21 s job and a 14 m 00 s job, both stamped after the job had already ended:
// the done branch backfilled `startedAt` with the done clock, so a row closed by hand before it ever ran claimed a
// zero-length run. `startedAt` is the RUN's clock, written by a start and by nothing else.
test("done keeps the start it has and never backfills one", () => {
  const { tasks: handCut } = addTask([], { title: "hand cut" }, { at: at("2024-05-01T09:00:00Z") });
  const closed = setTaskState(handCut, 1, "done", { by: "reader", reason: "closed by hand", at: at("2024-05-01T09:20:00Z") });
  assert.equal(closed.task.startedAt, null, "a row that never started finishes with no start, not a zero-length run");
  assert.equal(closed.task.doneAt, "2024-05-01T09:20:00.000Z");
  assert.equal(closed.task.doneBy, "reader");

  const { tasks: ran } = addTask([], { title: "really ran" }, { at: at("2024-05-01T09:00:00Z") });
  const running = setTaskState(ran, 1, "running", { at: at("2024-05-01T09:02:00Z") });
  const finished = setTaskState(running.tasks, 1, "done", { at: at("2024-05-01T09:22:00Z") });
  assert.equal(finished.task.startedAt, "2024-05-01T09:02:00.000Z", "the run's own start survives the done");
  assert.equal(finished.task.doneAt, "2024-05-01T09:22:00.000Z");
  assert.equal(Date.parse(finished.task.doneAt) - Date.parse(finished.task.startedAt), 20 * 60_000, "20 minutes, not 0");

  // A done row with no start is drawn as unknown, never as 0 s: the read paths a card uses do not throw on it.
  const [decorated] = decorateTasks([closed.task], { isLive: () => false });
  assert.equal(decorated.state, "done");
  assert.equal(decorated.startedAt, null);
  assert.doesNotThrow(() => queueDigest([closed.task], { isLive: () => false }));
});

test("setTaskState reports no change for the state it is already in, and refuses an unknown one", () => {
  const { tasks: added } = addTask([], { title: "t" });
  const same = setTaskState(added, 1, "queued");
  assert.equal(same.changed, false, "a press that did nothing must not look like a press that did");
  assert.throws(
    () => setTaskState(added, 1, "nonsense"),
    (err) => err.code === "queue-state" && /unknown task state/.test(err.message),
  );
  assert.equal(setTaskState(added, 99, "running"), null, "an unknown id is null, not a throw");
});

// ---- reassign --------------------------------------------------------------------------------------------

test("reassignTask records the move on the task and refuses a move to nobody", () => {
  const { tasks: added } = addTask([], { title: "hand it over", owner: "assistant-1" }, { by: "reader", at: at("2024-05-01T10:00:00Z") });
  const moved = reassignTask(added, 1, "assistant-2", { by: "reader", at: at("2024-05-01T10:10:00Z") });
  assert.equal(moved.changed, true);
  assert.equal(moved.task.owner, "assistant-2");
  assert.deepEqual(moved.task.movedFrom, [
    { from: "assistant-1", to: "assistant-2", by: "reader", at: "2024-05-01T10:10:00.000Z" },
  ]);
  const same = reassignTask(moved.tasks, 1, "assistant-2");
  assert.equal(same.changed, false, "reassigning to the current owner changes nothing");
  assert.throws(
    () => reassignTask(moved.tasks, 1, "  "),
    (err) => err.code === "queue-owner" && /needs an owner/.test(err.message),
  );
});

test("adoptTask moves the record into another queue under that queue's own next id, keeping its state", () => {
  const { tasks: added } = addTask([], { title: "hand it over", thread: "T-moved", files: ["lib/a.js"], owner: "assistant-1" }, { by: "reader", at: at("2024-05-01T10:00:00Z") });
  const running = setTaskState(added, 1, "running", { by: "assistant-1", at: at("2024-05-01T10:01:00Z") });
  const handed = reassignTask(running.tasks, 1, "assistant-2", { by: "reader", at: at("2024-05-01T10:10:00Z") });
  // The target already carries two rows, so its next id is 3 — the moved task must not collide with either of them.
  let target = addTask([], { title: "theirs one" }).tasks;
  target = addTask(target, { title: "theirs two" }, { nextId: 2 }).tasks;
  const adopted = adoptTask(target, handed.task, { nextId: 3 });
  assert.equal(adopted.fromId, 1, "the id it had in the queue it left travels back to the caller");
  assert.equal(adopted.task.id, 3, "it enters under the target's next id, not its old one");
  assert.equal(adopted.nextId, 4);
  assert.equal(adopted.task.owner, "assistant-2");
  assert.equal(adopted.task.state, "running", "a running task handed over is still running — the move is not a restart");
  assert.equal(adopted.task.thread, "T-moved");
  assert.deepEqual(adopted.task.files, ["lib/a.js"]);
  assert.deepEqual(adopted.task.movedFrom, [{ from: "assistant-1", to: "assistant-2", by: "reader", at: "2024-05-01T10:10:00.000Z" }]);
  assert.deepEqual(adopted.tasks.map((t) => t.id), [1, 2, 3], "and nothing already in the target moved");
  assert.equal(target.length, 2, "the target array the caller handed in is untouched");
  assert.equal(adoptTask(target, { title: "" }), null, "a record with no title is not a task");
});

// ---- delete ----------------------------------------------------------------------------------------------

test("deleteTask removes the row and leaves its neighbours alone", () => {
  const a = addTask([], { title: "one" });
  const b = addTask(a.tasks, { title: "two" }, { nextId: a.nextId });
  const c = addTask(b.tasks, { title: "three" }, { nextId: b.nextId });
  const out = deleteTask(c.tasks, 2);
  assert.equal(out.task.title, "two");
  assert.deepEqual(out.tasks.map((t) => t.title), ["one", "three"]);
  assert.equal(deleteTask(c.tasks, 99), null);
});

// ---- stale -----------------------------------------------------------------------------------------------

test("a running task whose thread has no live run reads stale, and says why", () => {
  const { tasks: added } = addTask([], { title: "phantom work", thread: "T-live" });
  const { tasks: running } = setTaskState(added, 1, "running");
  const decorated = decorateTasks(running, { isLive: () => false });
  assert.equal(decorated[0].stale, true);
  assert.match(decorated[0].staleWhy, /no live run/);

  const live = decorateTasks(running, { isLive: (t) => t === "T-live" });
  assert.equal(live[0].stale, undefined, "a live thread is not stale");

  const { tasks: noThread } = setTaskState(addTask([], { title: "no thread" }).tasks, 1, "running");
  const d2 = decorateTasks(noThread, { isLive: () => true });
  assert.equal(d2[0].stale, true);
  assert.match(d2[0].staleWhy, /no thread recorded/);
});

test("a stale row carries the repair a reader can press, and says what pressing it does", () => {
  const { tasks: added } = addTask([], { title: "phantom work" });
  const { tasks: running } = setTaskState(added, 1, "running");
  const [row] = decorateTasks(running, { isLive: () => false, jobs: [] });
  assert.equal(row.stale, true);
  // The exact defect row 570 names: a running row with NO thread and NO run was only labelled STALE.
  assert.equal(row.thread, null);
  assert.equal(row.runId, null);
  assert.deepEqual(
    { action: row.staleRepair.action, label: row.staleRepair.label, route: row.staleRepair.route },
    { action: "requeue", label: "Requeue", route: 'POST /api/assistant/queue {"action":"requeue","id":1}' },
    "the row names the action and the route that performs it",
  );
  assert.match(row.staleRepair.does, /marks the row queued/, "and what the action does");
  assert.match(row.staleRepair.does, /starts nothing/, "including what it does NOT do");
  const live = decorateTasks(setTaskState(addTask([], { title: "live work", thread: "T-live" }).tasks, 1, "running").tasks, { isLive: (t) => t === "T-live" });
  assert.equal(live[0].staleRepair, undefined, "a live row offers no repair, because nothing is broken");

  // The digest says the same thing, so the assistant's next turn can act on the fact it was just told.
  const line = queueDigest(running, { isLive: () => false, jobs: [] }).find((l) => l.includes("#1 running"));
  assert.match(line, / · STALE: no thread recorded/);
  assert.match(line, / · REPAIR: Requeue \(POST \/api\/assistant\/queue \{"action":"requeue","id":1\}\) - /);
  assert.match(line, /marks the row queued and starts nothing/);
});

test("requeueStale repairs a running row nothing is running, and refuses every other shape", () => {
  const { tasks: added } = addTask([], { title: "phantom work", thread: "T-dead" });
  const { tasks: running } = setTaskState(added, 1, "running");
  const linked = { ...running[0], runId: "run_gone" };
  const before = [{ ...linked }];
  const out = requeueStale(before, 1, { live: false, why: "run run_gone is not in the run store", by: "reader", at: at("2026-11-28T12:00:00Z") });
  assert.equal(out.ok, true);
  assert.equal(out.task.state, "queued", "the state that clears the derived STALE");
  assert.equal(out.task.runId, null, "the dead run is cleared, so the next Start cannot read the same missing run");
  assert.equal(out.task.thread, "T-dead", "the thread history stays: it is the record of what ran");
  assert.match(out.task.reason, /requeued after a stale run: run run_gone is not in the run store/);
  assert.equal(out.task.doneAt, null);
  assert.equal(before[0].state, "running", "the input list is untouched");
  assert.equal(before[0].runId, "run_gone");

  const live = requeueStale(before, 1, { live: true, why: "run run_live is running" });
  assert.equal(live.ok, false);
  assert.match(live.error, /still running/);
  assert.match(live.error, /run_live is running/);

  const idle = requeueStale([{ id: 2, title: "queued work", state: "queued", files: [] }], 2, { live: false });
  assert.equal(idle.ok, false);
  assert.match(idle.error, /is queued, not a running row/);

  const unknown = requeueStale(before, 9, { live: false });
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /no task #9/);
});

test("staleness never touches a queued or done task", () => {
  const { tasks: added } = addTask([], { title: "still queued" });
  const d = decorateTasks(added, { isLive: () => false });
  assert.equal(d[0].stale, undefined);
  const { tasks: done } = setTaskState(added, 1, "done");
  const d2 = decorateTasks(done, { isLive: () => false });
  assert.equal(d2[0].stale, undefined);
});

// ---- the run a row is on ---------------------------------------------------------------------------------
//
// A row used to carry a thread and nothing else, and a thread is not one run: a re-queued task's thread can hold a
// failed attempt and its live retry at the same time. These three are the brief's own proofs, in its own order.

const THREAD = "wtgui-run-row-89de10";
const liveRun = { id: "job-live0001", runId: "run_live0001", thread: THREAD, status: "running", startedAt: "2026-11-08T10:00:00.000Z" };
const failedRun = { id: "job-fail0001", runId: "run_fail0001", thread: THREAD, status: "failed", startedAt: "2026-11-08T09:00:00.000Z", endedAt: "2026-11-08T09:10:00.000Z" };

test("a row whose thread carries a failed run and a live retry reads running through its run id", () => {
  const { tasks } = addTask([], { title: "the retry", thread: THREAD, worktree: TREE });
  const { tasks: running } = setTaskState(tasks, 1, "running");
  const linked = linkTaskRun(running, 1, { thread: THREAD, runId: liveRun.runId });
  assert.equal(linked.task.runId, liveRun.runId, "the row names the run it was handed");

  // The thread is NOT live by the old test — the store's live record is on it, but `isLive` is handed the slug alone
  // and answers false, which is exactly the case a slug cannot describe. The run id is what makes the row live.
  const [row] = decorateTasks(linked.tasks, { jobs: [failedRun, liveRun], isLive: () => false });
  assert.equal(row.stale, undefined, "the row's own run is running, so the row is running");
  assert.equal(row.runBy, "run");
  assert.equal(row.runStatus, "running");
  assert.equal(row.guessed, undefined, "an answer read from the row's run is not a guess");
});

test("a row whose run id points at a failed run reads stale even though another record shares its thread", () => {
  const { tasks } = addTask([], { title: "the dead attempt", thread: THREAD, worktree: TREE });
  const { tasks: running } = setTaskState(tasks, 1, "running");
  const linked = linkTaskRun(running, 1, { thread: THREAD, runId: failedRun.runId });

  // `isLive` says the thread is live (the retry is on it) — the old rule would call this row running. Its own run
  // failed, so it reads stale, and the sentence names the run rather than the thread.
  const [row] = decorateTasks(linked.tasks, { jobs: [failedRun, liveRun], isLive: () => true });
  assert.equal(row.stale, true, "a failed run on the row is stale work, whatever else shares the thread");
  assert.equal(row.runBy, "run");
  assert.equal(row.runStatus, "failed");
  assert.match(row.staleWhy, /run run_fail0001 ended failed/);
  assert.match(row.staleWhy, new RegExp(THREAD), "the sentence still names the thread the run was on");
});

test("a two-thread row names the thread its own run is on, not the newest thread", () => {
  const { tasks } = addTask([], { title: "the duplicate", thread: THREAD, worktree: TREE });
  const { tasks: running } = setTaskState(tasks, 1, "running");
  const linked = linkTaskRun(running, 1, { thread: THREAD, runId: liveRun.runId });
  // A cancelled duplicate is linked AFTER the live run, so `threads[]` ends on the dead thread: "the newest thread"
  // is not the thread the row's run is on, and the card must not have to guess between them.
  const dupThread = "wtgui-run-row-duplicate";
  const { tasks: duplicated } = linkTaskRun(linked.tasks, 1, { thread: dupThread });
  const cancelled = { id: "job-dup0001", runId: "run_dup0001", thread: dupThread, status: "cancelled", startedAt: "2026-11-08T10:05:00.000Z", endedAt: "2026-11-08T10:06:00.000Z" };

  const [row] = decorateTasks(duplicated, { jobs: [liveRun, cancelled], isLive: () => false });
  assert.deepEqual(row.threads, [THREAD, dupThread], "the cancelled duplicate is the newest link");
  assert.equal(row.runBy, "run");
  assert.equal(row.runStatus, "running");
  assert.equal(row.runThread, THREAD, "the row says which thread its own run is on");
  // …and the digest pairs the run id with that thread, not with the newest link.
  const line = queueDigest([row], { isLive: () => false }).find((l) => l.includes("the duplicate"));
  assert.match(line, new RegExp(`thread ${THREAD} \\(\\+1 earlier\\)`), line);
  assert.ok(!line.includes(`thread ${dupThread}`), `the digest does not name the dead duplicate: ${line}`);
});

test("a row with no run id falls back to matching the tree path, and says it is guessing", () => {
  const { tasks } = addTask([], { title: "old row", thread: "T-old", worktree: TREE });
  const { tasks: running } = setTaskState(tasks, 1, "running");
  // The row is the one a queue file written before the field existed reads as: a thread, a tree, no run id.
  assert.equal(running[0].runId, null);
  const otherRun = { id: "job-tree0001", runId: "run_tree0001", thread: "T-somebody-else", status: "running", startedAt: "2026-11-08T10:00:00.000Z", worktreePath: TREE };

  const [live] = decorateTasks(running, { jobs: [otherRun], isLive: () => false });
  assert.equal(live.stale, undefined, "a live run standing in the row's tree is the fallback the old row gets");
  assert.equal(live.runBy, "tree");
  assert.equal(live.guessed, true, "and it is marked as the guess it is");

  const [guessedThread] = decorateTasks(running, { jobs: [], isLive: (t) => t === "T-old" });
  assert.equal(guessedThread.stale, undefined);
  assert.equal(guessedThread.runBy, "thread");
  assert.equal(guessedThread.guessed, true);

  const [nothing] = decorateTasks(running, { jobs: [], isLive: () => false });
  assert.equal(nothing.stale, true);
  assert.equal(nothing.guessed, true);
  assert.match(nothing.staleWhy, /names no run id/);
});

test("a link with no run id keeps the id already on the row, and a resume replaces it", () => {
  const { tasks } = addTask([], { title: "handed on", thread: "T1" });
  const first = linkTaskRun(tasks, 1, { thread: "T1", runId: "run_first" });
  assert.equal(first.task.runId, "run_first");
  const blank = linkTaskRun(first.tasks, 1, { thread: "T1" });
  assert.equal(blank.task.runId, "run_first", "a link with nothing to say cannot erase the run the row is on");
  const resumed = linkTaskRun(first.tasks, 1, { thread: "T1", runId: "run_second" });
  assert.equal(resumed.task.runId, "run_second", "a resume hands the row the run that is actually doing it");
});

test("an edit can write the run id a filed row names, and clearing it puts the row back on its tree", () => {
  // A row FILED after the fact - a reader's add, a script, a stage - was never cut, so `linkTaskRun` never ran for it
  // and it carries no run id however plainly its title names one. Before this door the only way to attach the run was
  // to re-cut the task; the row now names it through `edit`, and every read below is the row's own decorated verdict.
  const tree = "queue-edit-fixture/filed-tree";
  const filed = addTask([], { title: "filed after the fact", thread: "T-filed", worktree: tree });
  const { tasks: running } = setTaskState(filed.tasks, 1, "running");
  const treeRun = { id: "job-tree0002", runId: "run_tree0002", thread: "T-somebody-else", status: "running", worktreePath: tree };
  const namedRun = { id: "job-named0002", runId: "run_named0002", thread: "T-filed", status: "running", startedAt: "2026-11-08T10:00:00.000Z" };

  // The row as it reads before the edit: no run id, so the live run standing in its TREE is the guess it gets.
  const [before] = decorateTasks(running, { jobs: [treeRun, namedRun], isLive: () => false });
  assert.equal(before.runId, null);
  assert.equal(before.runBy, "tree", "with no run id the row can only be read through its tree");
  assert.equal(before.guessed, true);

  // The edit writes the run the row actually names, normalised by the same trim every other read of the id uses…
  assert.equal(editTask(running, 1, { runId: "  run_padded  " }).task.runId, "run_padded", "the id is trimmed like every other read of it");
  const linked = editTask(running, 1, { runId: namedRun.runId });
  assert.equal(linked.task.runId, namedRun.runId);
  assert.equal(linked.task.state, "running", "an edit says WHICH run; starting the row stays setTaskState's decision");
  const [after] = decorateTasks(linked.tasks, { jobs: [treeRun, namedRun], isLive: () => false });
  assert.equal(after.stale, undefined, "the row's own run is running, so the row reads running");
  assert.equal(after.runBy, "run", "…from that run's status, not from the tree guess it replaced");
  assert.equal(after.guessed, undefined, "an answer read from the row's run is evidence, not a guess");

  // A title edit that says nothing about the run leaves it alone, exactly as `project` does…
  const retitled = editTask(linked.tasks, 1, { title: "filed after the fact, renamed" });
  assert.equal(retitled.task.runId, namedRun.runId, "a title edit cannot erase the run the row is on");

  // …and clearing it is how a row goes back to the fallback a file written before the field reads as.
  for (const cleared of [null, ""]) {
    const back = editTask(linked.tasks, 1, { runId: cleared });
    assert.equal(back.task.runId, null, `runId ${JSON.stringify(cleared)} clears back to "no run id"`);
    const [guess] = decorateTasks(back.tasks, { jobs: [treeRun, namedRun], isLive: () => false });
    assert.equal(guess.runBy, "tree", "a cleared run id returns the row to the tree fallback");
    assert.equal(guess.guessed, true, "and the fallback is still marked as the guess it is");
  }
});

test("the settle judges the row's own run, not its thread's newest record", () => {
  const { tasks } = addTask([], { title: "settle me", thread: THREAD });
  const { tasks: running } = setTaskState(tasks, 1, "running");
  const linked = linkTaskRun(running, 1, { thread: THREAD, runId: failedRun.runId });
  // The thread's newest record is the live retry; the row's own run failed. The settle returns it to the queue with
  // the reason, which is the write half of the same rule the stale flag reads.
  const { tasks: settled, changed } = settleTasks(linked.tasks, { jobs: [failedRun, liveRun], isLive: () => true });
  assert.equal(changed.length, 1);
  assert.equal(settled[0].state, "queued");
  assert.equal(settled[0].attempts, 1);
  assert.match(settled[0].reason, /run ended failed/);
});

// ---- a pipeline row reads its ROUND, not the thread it started on ------------------------------------------
//
// Tonight #48, #345, #260 and #264 each read as a dead run while their round was live on a later stage thread. The
// row's `runId` names the run of ONE link - usually the stage that just ended - so a reader that stops there calls the
// row dead and invites a hand to cancel work that is running. These four are the brief's proofs plus the settle's half.

const ROUND_TREE = "round-fixture/tree";
const roundTask = (over = {}) => ({
  id: 48,
  title: "the round",
  state: "running",
  files: [],
  thread: "T-stage-one",
  threads: ["T-stage-one", "T-stage-two"],
  runId: "run_stage_one",
  attempts: 0,
  worktree: ROUND_TREE,
  pipelineRun: {
    pipeline: "gui-improve",
    stage: "review",
    stageRuns: [
      { id: "gui-improve/baseline#1", stage: "baseline", visit: 1, thread: "T-stage-one", job: "job-one", status: "done", settledAt: "2026-11-09T11:00:00.000Z" },
      { id: "gui-improve/review#1", stage: "review", visit: 1, thread: "T-stage-two", job: "job-two", status: null, decision: null },
    ],
  },
  ...over,
});
const roundJobs = (stageStatus = "running") => [
  { id: "job-one", runId: "run_stage_one", thread: "T-stage-one", status: "done", startedAt: "2026-11-09T10:00:00.000Z", endedAt: "2026-11-09T11:00:00.000Z" },
  { id: "job-two", runId: "run_stage_two", thread: "T-stage-two", status: stageStatus, startedAt: "2026-11-09T11:05:00.000Z", ...(stageStatus === "done" ? { endedAt: "2026-11-09T11:47:00.000Z" } : {}) },
];

test("a pipeline row whose original thread ended reads running from its round's live stage thread", () => {
  // The run the row names has ended; the stage the round moved to is going on a later thread. Reading `runId` alone
  // called this row a dead run - the defect the brief names, on #48's shape.
  const [row] = decorateTasks([roundTask()], { jobs: roundJobs("running"), isLive: (t) => t === "T-stage-two" });
  assert.equal(row.stale, undefined, "the round's stage thread is live, so the row is running");
  assert.equal(row.runBy, "round", "the verdict came from the round's ledger, not from the dead link");
  assert.equal(row.runStatus, "running");
  assert.equal(row.runStage, "review");
  assert.equal(row.runThread, "T-stage-two");
  assert.equal(row.runJob, "run_stage_two", "the card can name the run the round is actually on");
  assert.equal(row.guessed, undefined, "a ledger entry that names its job is evidence, not a guess");
});

test("a pipeline row whose round is settled reads settled, naming the stage and never the original link", () => {
  const [row] = decorateTasks([roundTask()], { jobs: roundJobs("done"), isLive: () => false });
  assert.equal(row.stale, true, "nothing the round names is going, so the row is settled work");
  assert.equal(row.runBy, "round");
  assert.equal(row.runStatus, "done");
  assert.match(row.staleWhy, /the round is settled: stage review ended done/);
  assert.doesNotMatch(row.staleWhy, /run run_stage_one ended/, "the sentence is about the round, not the dead link");
});

test("a pipeline row whose round cut no thread falls back to its own thread exactly as before", () => {
  // A record written before the ledger, or a row put on a pipeline that has not started: the round names nothing of
  // its own, so the row's own thread is the answer, and it is still marked as the guess it is.
  const legacy = roundTask({ pipelineRun: { pipeline: "gui-improve", stage: "baseline" }, threads: ["T-stage-one"], runId: null });
  const [guessed] = decorateTasks([legacy], { jobs: [], isLive: (t) => t === "T-stage-one" });
  assert.equal(guessed.runBy, "thread");
  assert.equal(guessed.guessed, true);
  assert.equal(guessed.stale, undefined);
  // …and one of those with a named live run keeps the run's own answer.
  const named = roundTask({ pipelineRun: { pipeline: "gui-improve", stage: "baseline" }, threads: ["T-stage-one"] });
  const [byRun] = decorateTasks([named], { jobs: [{ id: "job-one", runId: "run_stage_one", thread: "T-stage-one", status: "running", startedAt: "2026-11-09T10:00:00.000Z" }], isLive: () => false });
  assert.equal(byRun.runBy, "run");
  assert.equal(byRun.stale, undefined);
});

test("a row with no pipelineRun keeps the answer it always had", () => {
  const plain = { id: 49, title: "no round", state: "running", files: [], thread: "T-plain", threads: ["T-plain"], worktree: ROUND_TREE };
  const live = { id: "job-plain", runId: "run_plain", thread: "T-plain", status: "running", startedAt: "2026-11-09T10:00:00.000Z" };
  const [running] = decorateTasks([{ ...plain, runId: "run_plain" }], { jobs: [live], isLive: () => false });
  assert.equal(running.stale, undefined);
  assert.equal(running.runBy, "run", "a row off a pipeline is still read from the run it names");
  assert.equal(running.runStage, undefined, "no round, no round fields");
  const done = { id: "job-done", runId: "run_done", thread: "T-plain", status: "done", startedAt: "2026-11-09T09:00:00.000Z", endedAt: "2026-11-09T09:30:00.000Z" };
  const [settled] = decorateTasks([{ ...plain, runId: "run_done" }], { jobs: [done], isLive: () => true });
  assert.equal(settled.stale, true);
  assert.equal(settled.runBy, "run");
  assert.match(settled.staleWhy, /run run_done ended done/, "the old sentence is untouched for a row with no round");
});

test("the settle leaves a pipeline row alone while its round is live, even though the named link failed", () => {
  const task = roundTask({ runId: "run_stage_one" });
  const jobs = [
    { id: "job-one", runId: "run_stage_one", thread: "T-stage-one", status: "failed", startedAt: "2026-11-09T10:00:00.000Z", endedAt: "2026-11-09T11:00:00.000Z" },
    roundJobs("running")[1],
  ];
  const { tasks: after, changed } = settleTasks([task], { jobs, isLive: () => true });
  assert.equal(changed.length, 0, "the round is still going, so nothing is settled");
  assert.equal(after[0].state, "running");
  assert.equal(after[0].attempts, 0);
});

// ---- conflict --------------------------------------------------------------------------------------------

test("a queued task whose files touch those of a row a live job is working is skipped with the live holder named", () => {
  const a = addTask([], { title: "running one", thread: "T1", files: ["lib/assistant.js", "public/style.css"] });
  const b = addTask(a.tasks, { title: "queued one", files: ["lib/assistant.js", "test/x.test.js"] }, { nextId: a.nextId });
  const running = setTaskState(b.tasks, 1, "running", { by: "assistant-1" });
  const decorated = decorateTasks(running.tasks, { isLive: (t) => t === "T1" });
  const queued = decorated.find((t) => t.id === 2);
  assert.equal(queued.conflict.with[0].id, 1);
  assert.deepEqual(queued.conflict.files, ["lib/assistant.js"]);
  assert.match(queued.skipped, /files in use by #1/);
  assert.equal(decorated.find((t) => t.id === 1).conflict, undefined, "a running task is not skipped by itself");
});

test("a queued task with disjoint files is not a conflict, and a directory clash is", () => {
  const a = addTask([], { title: "a", thread: "T1", files: ["lib/assistant.js"] });
  const b = addTask(a.tasks, { title: "b", files: ["public/style.css"] }, { nextId: a.nextId });
  const running = setTaskState(b.tasks, 1, "running");
  const clean = decorateTasks(running.tasks, { isLive: (t) => t === "T1" }).find((t) => t.id === 2);
  assert.equal(clean.conflict, undefined);

  // A directory clashes with a file inside it: "lib" claims everything under it, so a queued task that names the
  // directory cannot start while a row a live job is working holds a file in it. The boundary matters — "lib/a.js" and "lib/ab.js"
  // are two files, not a clash (the next test pins that).
  const c = addTask(running.tasks, { title: "c", files: ["lib"] }, { nextId: a.nextId });
  const clash = decorateTasks(c.tasks, { isLive: (t) => t === "T1" }).find((t) => t.id === 3);
  assert.equal(clash.conflict.with[0].id, 1);
  assert.deepEqual(clash.conflict.files, ["lib"]);
});

test("intersectingFiles matches the same file and a parent directory, not a substring", () => {
  assert.deepEqual(intersectingFiles(["lib/a.js"], ["lib/a.js"]), ["lib/a.js"]);
  assert.deepEqual(intersectingFiles(["lib/a.js"], ["lib"]), ["lib/a.js"]);
  assert.deepEqual(intersectingFiles(["lib"], ["lib/a.js"]), ["lib"]);
  assert.deepEqual(intersectingFiles(["lib/a.js"], ["lib/ab.js"]), []);
});

test("a STALE running task no longer blocks a queued one: its run has ended, so the cut would start the row", () => {
  // Row 293: the digest used to print SKIP for a queued row whose blocker was itself stale - a row whose run had
  // ended, with no live worker in it. The cut never refused that: it refuses a live worker on the ROW or a live run in
  // the TREE, and a stale row is neither. The digest was saying no where the cut said yes, which is the same
  // disagreement in the other direction from the held-file case. A holder is a row a LIVE job is working.
  const a = addTask([], { title: "dead run", thread: "T1", files: ["lib/x.js"] });
  const b = addTask(a.tasks, { title: "next", files: ["lib/x.js"] }, { nextId: a.nextId });
  const running = setTaskState(b.tasks, 1, "running");
  const decorated = decorateTasks(running.tasks, { isLive: () => false });
  const queued = decorated.find((t) => t.id === 2);
  assert.equal(decorated.find((t) => t.id === 1).stale, true, "the blocker's run has ended");
  assert.equal(queued.conflict, undefined, "a stale row is not a live holder, so there is nothing to skip for");
  assert.equal(queued.skipped, undefined);
});

// ---- panel-completed -------------------------------------------------------------------------------------

const jobsFor = (status, thread = "T1", startedAt = "2024-05-01T10:00:00.000Z") => [{ thread, status, startedAt }];

test("a settled thread whose PR reads MERGED is marked done by the panel, and stays in place", () => {
  const { tasks: added } = addTask([], { title: "land it", thread: "T1", worktree: "C:/wt" });
  const { tasks: running } = setTaskState(added, 1, "running", { by: "assistant-1" });
  const rowFor = () => ({ path: "C:/wt", branch: "wtgui/x", verdict: "MERGED", pr: { number: 12, state: "MERGED" } });
  const out = settleTasks(running, { jobs: jobsFor("done"), rowFor, isLive: () => false, by: "panel" });
  assert.equal(out.changed.length, 1);
  assert.equal(out.tasks[0].state, "done");
  assert.equal(out.tasks[0].doneBy, "panel");
  assert.ok(out.tasks[0].doneAt, "doneAt is stamped");
  assert.equal(out.tasks.length, 1, "the row stays in place — it is the record, not a ghost");
});

test("a failed settle goes back to queued with attempts+1 and the reason", () => {
  const { tasks: added } = addTask([], { title: "broke", thread: "T1" });
  const { tasks: running } = setTaskState(added, 1, "running");
  const out = settleTasks(running, { jobs: jobsFor("failed"), isLive: () => false, by: "panel" });
  assert.equal(out.tasks[0].state, "queued");
  assert.equal(out.tasks[0].attempts, 1);
  assert.match(out.tasks[0].reason, /failed/);
  assert.equal(out.tasks[0].startedAt, null, "a re-queued task starts clean");
});

// ---- a CANCELLED card: requeued unless somebody stopped it (queue row 1546) ---------------------------------
//
// The word a gateway shutdown hands back. The settle's vocabulary had no branch for it, so a row whose run a
// gateway restart killed read `running` for ever while its card said the run was over (measured live on
// 2026-12-27, row 1545). These three cases are the whole contract, driven through the real settleTasks.
const cancelledCard = (extra = {}) => [
  {
    id: "342dbfdf",
    thread: "T1",
    status: "cancelled",
    runId: "run_e92c78b5",
    startedAt: "2024-05-01T10:00:00.000Z",
    endedAt: "2024-05-01T10:28:27.800Z",
    outcome: { word: "interrupted", source: "the run's terminal status", reason: "the run was cancelled" },
    finalMessage: null,
    stopped: null,
    ...extra,
  },
];

test("a cancelled run puts the row back in the queue with its instant, its tree and the reason", () => {
  const { tasks: added } = addTask([], { title: "settle cancelled", thread: "T1", worktree: "/repo/settle-cancelled" });
  const { tasks: running } = setTaskState(added, 1, "running");
  const row = { ...running[0], runId: "run_e92c78b5", attempts: 2 };
  const out = settleTasks([row], { jobs: cancelledCard(), isLive: () => false });
  assert.equal(out.tasks[0].state, "queued", "the row goes back in the queue instead of reading running for ever");
  assert.equal(out.tasks[0].attempts, 3, "attempts+1, the same shape a failure takes");
  assert.equal(out.tasks[0].startedAt, null, "a re-queued row starts clean");
  assert.match(out.tasks[0].reason, /cancelled/);
  assert.match(out.tasks[0].reason, /2024-05-01T10:28:27\.800Z/, "the last-seen instant is on the row");
  assert.match(out.tasks[0].reason, /settle-cancelled/, "the tree is on the row");
  assert.equal(out.changed.length, 1);
  assert.equal(out.changed[0].to, "queued");
});

test("a cancelled run the READER stopped is not requeued, and the row says who stopped it", () => {
  const { tasks: added } = addTask([], { title: "stopped on purpose", thread: "T1", worktree: "/repo/settle-cancelled" });
  const { tasks: running } = setTaskState(added, 1, "running");
  const row = { ...running[0], runId: "run_e92c78b5", attempts: 2 };
  const cards = cancelledCard({
    stopped: { at: "2024-05-01T10:20:00.000Z", by: "reader", why: "", order: 200, already: false, salvage: null },
    outcome: { word: "interrupted", source: "the panel's own stop", reason: "stopped from the panel" },
  });
  const out = settleTasks([row], { jobs: cards, isLive: () => false });
  assert.equal(out.tasks[0].state, "running", "a stop somebody asked for is not a failed attempt to retry");
  assert.equal(out.tasks[0].attempts, 2, "the attempt counter does not move");
  assert.match(out.tasks[0].reason, /reader/, "the row says who stopped it");
  assert.equal(out.changed.length, 1, "one write per new fact, not one per sweep");
  assert.equal(out.changed[0].code, "stopped");
  const again = settleTasks(out.tasks, { jobs: cards, isLive: () => false });
  assert.equal(again.changed.length, 0, "the same fact does not write the queue again");
  assert.equal(again.tasks[0].state, "running");
});

test("failed and interrupted keep the settle they had, word for word", () => {
  for (const status of ["failed", "interrupted"]) {
    const { tasks: added } = addTask([], { title: `ended ${status}`, thread: "T1" });
    const { tasks: running } = setTaskState(added, 1, "running");
    const out = settleTasks(running, { jobs: jobsFor(status), isLive: () => false, by: "panel" });
    assert.equal(out.tasks[0].state, "queued", `${status} still requeues`);
    assert.equal(out.tasks[0].attempts, 1, `${status} still counts the attempt`);
    assert.match(out.tasks[0].reason, new RegExp(status), `${status} still names its own word`);
  }
});

test("a done thread whose PR is not MERGED stays running and stale — the panel does not guess", () => {
  const { tasks: added } = addTask([], { title: "not landed", thread: "T1", worktree: "C:/wt" });
  const { tasks: running } = setTaskState(added, 1, "running");
  const rowFor = () => ({ path: "C:/wt", verdict: "OPEN", pr: { number: 12, state: "OPEN" } });
  const out = settleTasks(running, { jobs: jobsFor("done"), rowFor, isLive: () => false });
  assert.equal(out.changed.length, 0);
  assert.equal(out.tasks[0].state, "running");
  const d = decorateTasks(out.tasks, { isLive: () => false, rowFor });
  assert.equal(d[0].stale, true, "the phantom is shown, not hidden");
});

// ---- a research row's done is a LOCAL COMMIT, a review row's done is the REVIEWED PR ------------------------
//
// The two rows a research tree makes: one answers a question (its work is a commit on its own branch, and no PR is
// ever read), and one reviews a coder's PR (its work is that PR landing, and nothing about its own tree can close it).
// The reads are handed in exactly as `rowFor`/`isLive` are: `localCommitFor` is the landed.js cherry/tree answer and
// `reviewPrFor` is the reviewed PR's own state, so the settle itself still touches no git and no network.

const LOCAL_SHA = "4f9c2ab77d1e0c3d5a6b7c8d9e0f1a2b3c4d5e6f";

test("a research row closes on a local commit, with the sha in its reason", () => {
  const { tasks: added } = addTask([], { title: "answer the question", thread: "T1", worktree: "wt-research" });
  const { tasks: running } = setTaskState(added, 1, "running", { by: "assistant-1" });
  // The tree's RECORDED kind reads research, and it holds no PR: its verdict can only ever be unmerged.
  const rowFor = () => ({ path: "wt-research", branch: "wtgui/q", verdict: "OPEN", branchKind: "research", pr: null });
  // No commit and no note named: the row is REFUSED with the plain reason, not closed on silence and not left
  // pretending a commit is still on its way.
  const waiting = settleTasks(running, { jobs: jobsFor("done"), rowFor, isLive: () => false, localCommitFor: () => ({ sha: null, why: "its branch holds no commit main lacks by patch-id" }) });
  assert.equal(waiting.tasks[0].state, "running");
  assert.equal(waiting.changed[0].code, "close-refused");
  assert.match(waiting.tasks[0].reason, /^nothing to close on: its tree holds no commit/);
  assert.match(waiting.tasks[0].reason, /the row names no note$/);
  // The commit its branch holds and its parent does not: that is the row's done, and the reason says so with the sha.
  const out = settleTasks(running, { jobs: jobsFor("done"), rowFor, isLive: () => false, localCommitFor: () => ({ sha: LOCAL_SHA }) });
  assert.equal(out.changed.length, 1);
  assert.equal(out.tasks[0].state, "done");
  assert.equal(out.tasks[0].doneBy, "panel");
  assert.ok(out.tasks[0].doneAt, "doneAt is stamped");
  assert.equal(out.tasks[0].reason, `local commit only (research) ${LOCAL_SHA}`);
  assert.equal(out.changed[0].why, `local commit only (research) ${LOCAL_SHA}`, "the journal line carries the same sentence");
});

test("a row's stated research kind takes the local-commit rule when the board scanned no row for it", () => {
  // A tree the scan has stopped reporting (removed, renamed, or never scanned) leaves `rowFor` null; the row's own
  // `kind: research` is the record left, and it is enough - the same field the cut reads as the row's stated kind.
  const { tasks: added } = addTask([], { title: "audit the lane", thread: "T1", worktree: "wt-research", kind: "research" });
  const { tasks: running } = setTaskState(added, 1, "running");
  const out = settleTasks(running, { jobs: jobsFor("done"), isLive: () => false, localCommitFor: () => ({ sha: LOCAL_SHA }) });
  assert.equal(out.tasks[0].state, "done");
  assert.equal(out.tasks[0].reason, `local commit only (research) ${LOCAL_SHA}`);
});

test("an implementation row keeps the PR rule: a local commit does not close it, and a MERGED PR does", () => {
  const { tasks: added } = addTask([], { title: "land the change", thread: "T1", worktree: "wt-impl" });
  const { tasks: running } = setTaskState(added, 1, "running");
  const rowFor = () => ({ path: "wt-impl", verdict: "OPEN", branchKind: "implementation", pr: { number: 12, state: "OPEN" } });
  const notMerged = settleTasks(running, { jobs: jobsFor("done"), rowFor, isLive: () => false, localCommitFor: () => ({ sha: LOCAL_SHA }) });
  assert.equal(notMerged.changed.length, 0, "a commit on an implementation branch is not its landing");
  assert.equal(notMerged.tasks[0].state, "running");
  const mergedRow = () => ({ path: "wt-impl", verdict: "MERGED", branchKind: "implementation", pr: { number: 12, state: "MERGED" } });
  const landed = settleTasks(running, { jobs: jobsFor("done"), rowFor: mergedRow, isLive: () => false });
  assert.equal(landed.tasks[0].state, "done");
  assert.match(landed.tasks[0].reason, /^PR reads MERGED/);
});

test("a review row stays running while its reviewed PR reads OPEN, naming the PR and its head sha", () => {
  const { tasks: added } = addTask([], { title: "review the coder's PR", thread: "T1", worktree: "wt-review", reviewPr: "IT/sales-web#3" });
  assert.equal(added[0].reviewPr, "IT/sales-web#3", "the field survives the queue schema");
  const { tasks: running } = setTaskState(added, 1, "running");
  // The reviewer's own tree reads MERGED on the board: the row must NOT close on it, because a reviewed PR is the only
  // authority a review row has.
  const rowFor = () => ({ path: "wt-review", verdict: "MERGED", branchKind: "research", pr: { number: 99, state: "MERGED" } });
  const read = () => ({ number: 3, state: "OPEN", headSha: "abc1234def5678" });
  const out = settleTasks(running, { jobs: jobsFor("done"), rowFor, isLive: () => false, reviewPrFor: read });
  assert.equal(out.tasks[0].state, "running", "OPEN does not close a review row");
  assert.match(out.tasks[0].reason, /IT\/sales-web#3 reads OPEN at abc1234def5678/);
  assert.equal(out.tasks[0].reviewWait.headSha, "abc1234def5678");
  // The wait is written ONCE per new fact: the same read again is not a write, and the write names the wait.
  assert.equal(out.changed.length, 1);
  assert.equal(out.changed[0].code, "review-wait");
  assert.equal(out.changed[0].from, "running");
  assert.equal(out.changed[0].to, "running");
  const again = settleTasks(out.tasks, { jobs: jobsFor("done"), rowFor, isLive: () => false, reviewPrFor: read });
  assert.equal(again.changed.length, 0, "an unchanged wait is not re-written on every sweep");
  // A coder's new head is a new fact: the reason moves to it, which is the wake the row is waiting for.
  const moved = settleTasks(out.tasks, { jobs: jobsFor("done"), rowFor, isLive: () => false, reviewPrFor: () => ({ number: 3, state: "OPEN", headSha: "9999999aaaaaaa" }) });
  assert.equal(moved.changed.length, 1);
  assert.match(moved.tasks[0].reason, /at 9999999aaaaaaa/);
});

test("a review row stays running while its reviewed PR reads CLOSED, and closes when it reads MERGED", () => {
  const { tasks: added } = addTask([], { title: "review the coder's PR", thread: "T1", worktree: "wt-review", reviewPr: "IT/sales-web#3" });
  const { tasks: running } = setTaskState(added, 1, "running");
  const closed = settleTasks(running, { jobs: jobsFor("done"), isLive: () => false, reviewPrFor: () => ({ state: "CLOSED", headSha: "abc1234" }) });
  assert.equal(closed.tasks[0].state, "running", "CLOSED is not a landing");
  assert.match(closed.tasks[0].reason, /reads CLOSED at abc1234/);
  const merged = settleTasks(running, { jobs: jobsFor("done"), isLive: () => false, reviewPrFor: () => ({ state: "MERGED", headSha: "abc1234" }) });
  assert.equal(merged.changed.length, 1);
  assert.equal(merged.tasks[0].state, "done");
  assert.equal(merged.tasks[0].doneBy, "panel");
  assert.match(merged.tasks[0].reason, /its reviewed PR IT\/sales-web#3 reads MERGED at abc1234/);
});

test("a review row whose reviewed PR cannot be read stays running rather than closing on silence", () => {
  const { tasks: added } = addTask([], { title: "review the coder's PR", thread: "T1", worktree: "wt-review", reviewPr: "IT/sales-web#3" });
  const { tasks: running } = setTaskState(added, 1, "running");
  // No reader, no answer: "closes ONLY when the PR reads MERGED" means silence is not a merge.
  const out = settleTasks(running, { jobs: jobsFor("done"), isLive: () => false });
  assert.equal(out.tasks[0].state, "running");
  assert.match(out.tasks[0].reason, /reads no answer/);
});

test("the reviewPr shape is parsed strictly: a bare number or a branch is no watch at all", () => {
  assert.deepEqual(parseReviewPr("IT/sales-web#3"), { owner: "IT", repo: "sales-web", number: 3, ref: "IT/sales-web#3" });
  assert.equal(parseReviewPr("  owner/repo.js#12  ").number, 12);
  for (const bad of ["", "3", "#3", "owner/repo", "owner/repo#", "owner/repo#x", "owner/repo#3#4", "no-repo#3", null, undefined]) {
    assert.equal(parseReviewPr(bad), null, `${JSON.stringify(bad)} is not a review ref`);
  }
});

test("the sweep closes a research row through the real landed.js read, with no reader faked", async (t) => {
  // The unit tests above hand the settle its two reads. This one proves the WIRING: the panel's own sweep
  // (lib/assistant/queue-ops.js) supplies the landed.js local-commit read, the sweep replays once while that read is
  // in flight, and the row lands done in the queue file. A real git tree is the fixture: main carries one commit and
  // the row's branch one more, which is exactly what the rule asks for.
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-queue-research-sweep-"));
  const tree = path.join(dir, "tree");
  mkdirSync(tree);
  const git = (...args) => {
    const r = spawnSync("git", ["-C", tree, ...fixtureGitArgs(), ...args], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr || r.stdout}`);
    return String(r.stdout || "").trim();
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "queue-test");
  git("config", "user.name", "queue test");
  writeFileSync(path.join(tree, "README.md"), "the base\n", "utf8");
  git("add", "-A");
  git("commit", "-q", "-m", "the base");
  git("checkout", "-q", "-b", "wtgui/answer");
  writeFileSync(path.join(tree, "answer.md"), "the answer\n", "utf8");
  mkdirSync(path.join(tree, "docs", "reports"), { recursive: true });
  writeFileSync(path.join(tree, "docs", "reports", "answer.html"), "<p>the answer</p>\n", "utf8");
  // ...AND TWO NAMES THIS HOST'S GLOBAL IGNORE WOULD DROP, so the commit below is hermetic rather than lucky. The
  // host's ignore file carries `reviews/` and `*.secret.*` beside `reports/`; neither of these is a note extension,
  // so neither can move which file the reason at the end names.
  mkdirSync(path.join(tree, "reviews"), { recursive: true });
  writeFileSync(path.join(tree, "reviews", "plan.json"), "{}\n", "utf8");
  writeFileSync(path.join(tree, "card.secret.json"), "{}\n", "utf8");
  git("add", "-A");
  git("commit", "-q", "-m", "the answer");
  const sha = git("rev-parse", "HEAD");
  // THE ISOLATION, PROVED: all five names are in the commit, and no ignore rule reaches this repo. Without
  // `fixtureGitArgs()` a bare `git add -A` stages only `answer.md` here, and the assertion at the end of this test
  // would name a report the commit never carried.
  const committed = git("ls-tree", "-r", "--name-only", "HEAD").split("\n").filter(Boolean).sort();
  assert.deepEqual(
    committed,
    ["README.md", "answer.md", "card.secret.json", "docs/reports/answer.html", "reviews/plan.json"],
    "the fixture commits every name this host's global ignore would drop",
  );
  const ignored = spawnSync("git", ["-C", tree, ...fixtureGitArgs(), "check-ignore", "-v", "docs/reports/answer.html", "reviews/plan.json", "card.secret.json"], { encoding: "utf8" });
  assert.equal(ignored.status, 1, `no ignore rule reaches the fixture (check-ignore named: ${ignored.stdout.trim() || "nothing"})`);

  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const job = { id: "job-r1", runId: "run_r1", thread: "T-research", status: "done", startedAt: "2026-12-01T10:00:00.000Z" };
  const row = { path: tree, branch: "wtgui/answer", head: sha.slice(0, 8), verdict: "", branchKind: "research", pr: null };
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [job], firstOfThread: () => job, create: async (body) => ({ id: "job-1", ...body }) },
    getRows: () => [row],
    getProjects: () => [],
    onLog: () => {},
  });
  // THE CLEANUP, registered once the object whose timer it has to stop exists: this test writes the queue (which arms
  // `persist`), so it is the one whose removal raced the 400 ms write and reddened the file on Windows.
  t.after(() => removeTempDir(dir, assistant));
  assistant.queueMutate("assistant-1", "add", { title: "answer the question", owner: "assistant-1", worktree: tree, kind: "research", thread: "T-research" }, { by: "reader" });
  assistant.queueMutate("assistant-1", "state", { id: 1, state: "running" }, { by: "reader" });
  await assistant.sweepQueues();
  const view = assistant.queueView("assistant-1").tasks[0];
  assert.equal(view.state, "done");
  assert.equal(view.doneBy, "panel");
  assert.equal(view.reason, `local commit only (research) ${sha} - note docs/reports/answer.html`, "the reason names the sha and the note the commit wrote");
  const onDisk = JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8"));
  assert.equal(onDisk.tasks[0].state, "done", "the file agrees with the view");
});

// ---- the null test for the isolation ---------------------------------------------------------------------
test("the fixture's isolation is load-bearing: the git this host installs ignores the same names", async (t) => {
  // WHY THIS IS A SECOND TEST. The one above proves the fixture's commit is REAL. This one proves the REASON that
  // needed a helper call at all - the assertion that would catch `fixtureGitArgs` being imported and then not wired
  // - by reading the same three names with the git this machine installs, nothing configured on top. A host that
  // carries no such rule says so in a diagnostic instead of passing the negative half silently.
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-queue-ignore-null-"));
  // No assistant here, so no timer to stop: only the removal, done the one way this file removes a temp tree.
  t.after(() => removeTempDir(dir));
  const repo = path.join(dir, "repo");
  mkdirSync(path.join(repo, "docs", "reports"), { recursive: true });
  mkdirSync(path.join(repo, "reviews"), { recursive: true });
  writeFileSync(path.join(repo, "docs", "reports", "answer.html"), "<p>the answer</p>\n", "utf8");
  writeFileSync(path.join(repo, "reviews", "plan.json"), "{}\n", "utf8");
  writeFileSync(path.join(repo, "card.secret.json"), "{}\n", "utf8");
  const NAMES = ["docs/reports/answer.html", "reviews/plan.json", "card.secret.json"];
  const identity = ["-c", "user.name=ignore null", "-c", "user.email=ignore@example.invalid"];
  // The HOST's git: whatever GIT_CONFIG_* a runner exported is stripped, so this is the git a reader gets in a plain
  // shell on this machine - which is the git the fixture used to get, and the reason the assertion above was red.
  const bare = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_CONFIG_/.test(k) && k !== "XDG_CONFIG_HOME"));
  const hostGit = (...args) => spawnSync("git", ["-C", repo, ...identity, ...args], { encoding: "utf8", env: bare });
  assert.equal(hostGit("init", "-q", "-b", "main").status, 0, "the null fixture repo initialises");
  // The fixture's own reading of the same repo: nothing is ignored, whatever the host says.
  const fixtureIgnored = spawnSync("git", ["-C", repo, ...fixtureGitArgs(), "check-ignore", "-v", ...NAMES], { encoding: "utf8" });
  assert.equal(fixtureIgnored.status, 1, `the fixture's git names no rule (it named: ${fixtureIgnored.stdout.trim() || "nothing"})`);
  const hostIgnored = hostGit("check-ignore", "-v", ...NAMES);
  if (hostIgnored.status !== 0) {
    t.diagnostic("this host's git ignores none of the three names, so there is no host rule to isolate; the fixture assertion above still holds");
    return;
  }
  assert.match(hostIgnored.stdout, /reports\//, `the host's own git ignores the report: ${hostIgnored.stdout.trim()}`);
  assert.match(hostIgnored.stdout, /reviews\//, "and the review folder");
  assert.match(hostIgnored.stdout, /secret/, "and the name carrying .secret.");
});

test("settleTasks leaves a live thread, a thread-less task and a parked task alone", () => {
  const a = addTask([], { title: "live", thread: "T1" });
  const { tasks: running } = setTaskState(a.tasks, 1, "running");
  assert.equal(settleTasks(running, { jobs: jobsFor("failed"), isLive: (t) => t === "T1" }).changed.length, 0);

  const b = setTaskState(addTask([], { title: "no thread" }).tasks, 1, "running");
  assert.equal(settleTasks(b.tasks, { jobs: jobsFor("failed"), isLive: () => false }).changed.length, 0);

  const c = setTaskState(addTask([], { title: "parked", thread: "T1" }).tasks, 1, "parked");
  assert.equal(settleTasks(c.tasks, { jobs: jobsFor("failed"), isLive: () => false }).changed.length, 0);
});

// ---- counts and the digest -------------------------------------------------------------------------------

test("queueCounts counts each state and both derived flags", () => {
  let q = addTask([], { title: "q1" }).tasks;
  q = addTask(q, { title: "r1", thread: "T1", files: ["a.js"] }, { nextId: 2 }).tasks;
  q = setTaskState(q, 2, "running").tasks;
  // A second running row whose thread is NOT live: `stale` is a flag on a running task, and this keeps one in the
  // fixture now that a stale row no longer counts as a conflict. It claims no file, so it cannot block c1.
  q = addTask(q, { title: "r2", thread: "T2" }, { nextId: 3 }).tasks;
  q = setTaskState(q, 3, "running").tasks;
  q = addTask(q, { title: "p1" }, { nextId: 4 }).tasks;
  q = setTaskState(q, 4, "parked", { reason: "blocked" }).tasks;
  q = addTask(q, { title: "d1" }, { nextId: 5 }).tasks;
  q = setTaskState(q, 5, "done", { by: "reader" }).tasks;
  q = addTask(q, { title: "c1", files: ["a.js"] }, { nextId: 6 }).tasks;
  const d = decorateTasks(q, { isLive: (t) => t === "T1" });
  const c = queueCounts(d);
  assert.equal(c.total, 6);
  assert.equal(c.queued, 2);
  assert.equal(c.running, 2);
  assert.equal(c.parked, 1);
  assert.equal(c.done, 1);
  assert.equal(c.stale, 1, "r2's thread is not live");
  assert.equal(c.conflict, 1, "c1's file is held by the LIVE r1");
});

test("every digest line carries state, thread, worktree, PR state and its skip reason", () => {
  // The clashing task is filed FIRST so it is inside the top N: a skip reason on a line the digest does not print
  // proves nothing about the lines it does.
  let q = addTask([], { title: "clashing", files: ["a.js"] }).tasks;
  for (let i = 2; i <= 8; i += 1) q = addTask(q, { title: `queued ${i}` }, { nextId: i }).tasks;
  q = addTask(q, { title: "running", thread: "T1", worktree: "C:/wt", files: ["a.js"] }, { nextId: 9 }).tasks;
  q = setTaskState(q, 9, "running").tasks;
  q = addTask(q, { title: "parked", reason: "waiting", worktree: "C:/wt2" }, { nextId: 10 }).tasks;
  q = setTaskState(q, 10, "parked", { reason: "waiting on review" }).tasks;
  const rowFor = (t) => (t.worktree === "C:/wt" ? { path: "C:/wt", verdict: "OPEN", pr: { number: 3, state: "OPEN" } } : null);
  const lines = queueDigest(q, { size: 3, isLive: (t) => t === "T1", rowFor });
  const text = lines.join("\n");
  assert.match(lines[0], /8 queued · 1 running · 1 parked · 0 done/);
  // A queued task: state, thread, worktree and PR are all said, even when there is nothing to say.
  assert.match(text, /- ○ #2 queued · queued 2 · thread \(none\) · tree \(none\) · PR none/);
  // …and the skip reason rides on the line of the task that is being skipped. The blocker is LIVE (T1), so this is
  // the one kind of overlap the cut refuses: the sentence is the lane predicate's, not a second phrase of the digest's.
  assert.match(text, /- ○ #1 queued · clashing · thread \(none\) · tree \(none\) · PR none · files a\.js · SKIP: files in use by #9 \(thread T1, running\) - #1 also claims a\.js/);
  // A running task: the same facts, plus the PR's number and the verdict on its thread.
  assert.match(text, /- ● #9 running · running · thread T1 · tree C:\/wt · PR OPEN #3 · files a\.js · LIVE, and a SPAWN into its tree is refused until this run ends/);
  // A parked task: the same facts, plus why it is parked. The park carries no hold, so it reads `parked (manual)` — the
  // release condition slot says out loud that there is nothing the panel can test (see test/queue-holds.test.js).
  assert.match(text, /- ⏸ #10 parked \(manual\) · parked · thread \(none\) · tree C:\/wt2 · PR none · PARKED, and a SPAWN carrying this id is refused until it is unparked: waiting on review/);
  // ONLY THE TOP N QUEUED ARE PRINTED AS ROWS. The no wave line under the header names its own rows (its cap is six
  // and it counts the rest), so this asks the LIST's lines, not every line the digest carries (queue row 1243).
  assert.ok(!lines.some((l) => l.startsWith("- ○ #5 queued")), "only the top N queued are listed");
  assert.match(text, /and 5 more queued/);
});

test("a task whose thread is live reads LIVE, never STALE", () => {
  let q = addTask([], { title: "live one", thread: "T1", worktree: "C:/wt" }).tasks;
  q = setTaskState(q, 1, "running").tasks;
  const rowFor = () => ({ path: "C:/wt", verdict: "MERGED", pr: { number: 7, state: "MERGED" } });
  const lines = queueDigest(q, { isLive: (t) => t === "T1", rowFor });
  const text = lines.join("\n");
  assert.match(text, /- ● #1 running · live one · thread T1 · tree C:\/wt · PR MERGED #7 · LIVE, and a SPAWN into its tree is refused until this run ends$/m);
  assert.ok(!/STALE/.test(text), "a live thread is never called stale");
  assert.match(lines[0], /0 queued · 1 running · 0 parked · 0 done/, "and the header counts no stale task");
});

test("a queued row whose tree a live run holds says whose run holds it", () => {
  // The half a state word cannot say: the row is `queued`, and a SPAWN naming its TREE would still be refused by
  // lib/jobs.js, because a live run stands in it. The line names the holder, so the reader can wait for it or pick
  // another tree instead of learning the refusal at the cut.
  const q = addTask([], { title: "someone else's tree", worktree: "C:/held" }).tasks;
  const jobs = [{ id: "job-5962", status: "running", thread: "T-other", cwd: "C:/held" }];
  const lines = queueDigest(q, { isLive: () => false, jobs });
  assert.match(
    lines.join("\n"),
    /- ○ #1 queued · someone else's tree · thread \(none\) · tree C:\/held · PR none · TREE HELD by job job-5962 on thread T-other - a SPAWN into it is refused until that run ends$/m,
  );
});

test("a row's own run is not a second holder of its tree", () => {
  let q = addTask([], { title: "second in the same tree", thread: "T-held", worktree: "C:/held" }).tasks;
  q = setTaskState(q, 1, "running").tasks;
  const jobs = [{ id: "job-held", status: "running", thread: "T-held", cwd: "C:/held" }];
  const text = queueDigest(q, { isLive: (t) => t === "T-held", jobs }).join("\n");
  assert.match(text, /· LIVE, and a SPAWN into its tree is refused until this run ends$/m);
  assert.ok(!text.includes("TREE HELD"), "the row's own run is the LIVE half, not a second holder");
});

test("a row whose only PR is CLOSED reads PR none, never a merged claim", () => {
  let q = addTask([], { title: "the dead PR", thread: "T1", worktree: "C:/wt" }).tasks;
  q = setTaskState(q, 1, "running").tasks;
  // The shape the board held for row 268: the scan still remembered the branch as MERGED (its commits were on
  // main), and the PR attached to the branch was CLOSED with mergedAt null. The digest read "PR MERGED (3
  // commits) #607" - a merged claim about a PR that never merged.
  const rowFor = () => ({ path: "C:/wt", verdict: "MERGED (3 commits)", pr: { number: 607, state: "CLOSED" } });
  const text = queueDigest(q, { isLive: (t) => t === "T1", rowFor }).join("\n");
  assert.match(text, / · PR none · /);
  assert.doesNotMatch(text, /#607/, "the dead PR's number is not on the row");
  assert.doesNotMatch(text, /PR MERGED/, "and the row does not claim a merge the PR never made");
});

test("the digest is empty for an empty queue, and clamps a silly size", () => {
  assert.deepEqual(queueDigest([]), []);
  let q = [];
  for (let i = 1; i <= 25; i += 1) q = addTask(q, { title: `t${i}` }, { nextId: i }).tasks;
  const lines = queueDigest(q, { size: 999 });
  // 25 queued + the header + the "more" line; the ceiling is 20 queued plus the two summary lines.
  assert.equal(lines.filter((l) => l.startsWith("- ○")).length, 20);
});

test("pickTask keeps a stored state word it does not know, and reads an absent one as the schema's default", () => {
  assert.equal(pickTask({ title: "no id" }), null);
  assert.equal(pickTask({ id: 1 }), null);
  // THE WORD ON DISK IS THE WORD HANDED BACK (queue row 1781). A seventh state is neither laundered into `queued` nor
  // renamed to anything else: it comes back exactly as it was stored, which is what lets the pane draw
  // `unknown (paused)` and quote the word instead of filing the row among the work waiting its turn.
  assert.equal(pickTask({ id: 1, title: "x", state: "paused" }).state, "paused");
  assert.equal(pickTask({ id: 1, title: "x", state: "  paused  " }).state, "paused", "trimmed, and still itself");
  assert.notEqual(pickTask({ id: 1, title: "x", state: "paused" }).state, "queued", "never laundered into waiting work");
  // NO WORD AT ALL is the schema's own default: nothing was written there for a read to preserve or to rewrite, and
  // `addTask` writes that same word for every row the panel files (measured 2026-12-31: 605 live rows, none without).
  assert.equal(pickTask({ id: 1, title: "x" }).state, "queued");
  assert.equal(pickTask({ id: 1, title: "x", state: "" }).state, "queued");
  // ...and the six still read as themselves, one by one.
  for (const word of TASK_STATES) assert.equal(pickTask({ id: 1, title: "x", state: word }).state, word, word);
});

test("a seventh state word survives a real queue file read, and is never counted or settled as queued", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-queue-seventh-"));
  t.after(() => removeTempDir(dir));
  const file = path.join(dir, "queue.json");
  // A HAND-WRITTEN FILE, which is the only way such a row arrives: `add` and `state` both refuse the word (the next
  // test), so a file is what a future state, a script's typo or a downgrade looks like on disk.
  writeFileSync(
    file,
    `${JSON.stringify({
      version: 1,
      nextId: 4,
      tasks: [
        { id: 1, title: "waiting work", state: "queued" },
        { id: 2, title: "the seventh word", state: "paused" },
      ],
    }, null, 1)}\n`,
    "utf8",
  );
  const read = readQueueFile(file);
  assert.equal(read.tasks.length, 2, "both rows are read");
  assert.equal(read.tasks[1].state, "paused", "the word survives the read byte for byte");
  assert.notEqual(read.tasks[1].state, "queued", "and the store did not launder it into waiting work");
  // WHAT THE WORD IS NOT: not one of the six, so it is not open, has no sort bucket, and no STATE claim is made about
  // it. It is COUNTED, though, under its own name (queue row 1784): a row the total carries and no bucket explains is
  // the counts line disagreeing with itself, so `unknown` is a bucket of its own. The row is inert until a person moves
  // it, which is the quarantine - explicit, readable, and claiming no state.
  assert.equal(isTaskState(read.tasks[1].state), false, "the store knows it does not know this word");
  assert.equal(TASK_OPEN.includes(read.tasks[1].state), false, "an unknown row is not counted as open work");
  assert.equal(TASK_BUCKET[read.tasks[1].state], undefined, "and it sits in no state's sort bucket");
  const counts = queueCounts(read.tasks);
  assert.equal(counts.queued, 1, "only the row that says queued is counted queued");
  assert.equal(counts.unknown, 1, "the seventh word is counted under its own name, not filed as waiting work");
  assert.equal(counts.total, 2, "both rows are still in the total, so nothing disappeared from the counts either");
  assert.equal(
    ["queued", "running", "ready", "parked", "done", "abandoned", "notice", "unknown"].reduce((n, k) => n + counts[k], 0),
    counts.total,
    "and the buckets sum to the total the line prints",
  );
});

test("no door persists a state word the store does not know, and a refused write stores nothing", () => {
  // ADD: a payload naming a state that is not what a filed row becomes is refused by name, not overwritten in silence.
  assert.throws(
    () => addTask([], { title: "x", state: "paused" }),
    (e) => e.code === "queue-state" && /"paused" is not one of the queue's states/.test(e.message),
    "an unknown word never reaches a file through add",
  );
  assert.throws(
    () => addTask([], { title: "x", state: "done" }),
    (e) => e.code === "queue-state" && /a new row is filed queued, not done/.test(e.message),
    "a known word add cannot honour is refused too, rather than dropped",
  );
  assert.equal(addTask([], { title: "x", state: "queued" }).task.state, "queued", "the word it DOES file is honoured");
  // STATE: the one door that writes a state refuses the word, so a read never has to rewrite one.
  const list = [pickTask({ id: 4, title: "the seventh word", state: "paused" })];
  assert.throws(() => setTaskState(list, 4, "paused"), (e) => e.code === "queue-state" && /unknown task state/.test(e.message));
  assert.equal(list[0].state, "paused", "the refused write left the row's own word exactly where it was");
  const moved = setTaskState(list, 4, "queued");
  assert.equal(moved.changed, true, "and the reader can move it into a real state");
  assert.equal(moved.task.state, "queued", "which is the door the row leaves quarantine through");
  // MOVE: a hand-over carries the row's own word (a move is not a new claim about the world) and does not rewrite it
  // on the way, so a queue that carries an unknown row does not lose it by handing it to another assistant.
  const adopted = adoptTask([], pickTask({ id: 2, title: "the seventh word", state: "paused" }));
  assert.equal(adopted.task.state, "paused", "the moved row still says what it said");
});

// ---- a Move writes BOTH files ------------------------------------------------------------------------------
test("the Move action takes the task out of one assistant's file and puts it in the other's", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-queue-move-"));
  let assistant = null;
  t.after(() => removeTempDir(dir, assistant));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  const second = assistant.createAssistant({ name: "Reviewer" }).created;
  assistant.queueMutate("assistant-1", "add", { title: "stay here", owner: "assistant-1" }, { by: "reader" });
  assistant.queueMutate("assistant-1", "add", { title: "hand this over", owner: "assistant-1", thread: "T-move", files: ["public/x.js"] }, { by: "reader" });

  const moved = assistant.queueMutate("assistant-1", "reassign", { id: 2, owner: second.id }, { by: "reader" });
  assert.equal(moved.ok, true);
  assert.equal(moved.task.id, 1, "the target's first id");
  assert.deepEqual(moved.task.movedFrom.map((m) => [m.from, m.to, m.by]), [["assistant-1", second.id, "reader"]]);
  assert.deepEqual(moved.queue.tasks.map((t) => t.title), ["stay here"], "it left Assistant #1's queue");
  assert.deepEqual(moved.movedTo.tasks.map((t) => t.title), ["hand this over"], "and arrived in Assistant #2's");
  assert.equal(moved.movedTo.assistantId, second.id);

  // …and the FILES agree, not just the answer: a restart reads these two documents and nothing else.
  const oneFile = path.join(dir, "assistants", "assistant-1", "queue.json");
  const twoFile = path.join(dir, "assistants", second.id, "queue.json");
  const one = JSON.parse(readFileSync(oneFile, "utf8"));
  const two = JSON.parse(readFileSync(twoFile, "utf8"));
  assert.deepEqual(one.tasks.map((x) => x.id), [1]);
  assert.deepEqual(two.tasks.map((x) => [x.id, x.title]), [[1, "hand this over"]]);
  assert.equal(two.tasks[0].thread, "T-move", "the thread that carries it travels with the task");
  assert.equal(assistant.queueView("assistant-1").counts.total, 1);
  assert.equal(assistant.queueView(second.id).counts.total, 1, "the target's own read sees it, with no restart");

  // Both journals say what happened: the assistant that lost the work and the one that gained it.
  const lines = assistant.journal.map((j) => j.text).filter((x) => /moved to Reviewer|arrived from/.test(x));
  assert.equal(lines.length, 2, JSON.stringify(assistant.journal.map((j) => j.text)));
  assert.match(lines.join("\n"), /moved to Reviewer as #1/);
  assert.match(lines.join("\n"), /arrived from Assistant #1/);

  // A Move to the assistant that already carries it is refused, and so is one to an assistant that does not exist.
  const same = assistant.queueMutate("assistant-1", "reassign", { id: 1, owner: "assistant-1" }, { by: "reader" });
  assert.equal(same.ok, false);
  assert.match(same.error, /already carries #1/);
  const ghost = assistant.queueMutate("assistant-1", "reassign", { id: 1, owner: "assistant-9" }, { by: "reader" });
  assert.equal(ghost.ok, false);
  assert.match(ghost.error, /no such assistant/);
  assert.deepEqual(assistant.queueView("assistant-1").tasks.map((t) => t.id), [1], "neither refusal moved anything");
});

// ---- the repair a STALE row offers (row 570) ----------------------------------------------------------------
test("the requeue action repairs a stale row through the file, and refuses a row a live run still carries", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-queue-requeue-"));
  let assistant = null;
  t.after(() => removeTempDir(dir, assistant));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  // The job store is the evidence: a run listed here with a live status is a LIVE row, and one absent from it is the
  // stale phantom the repair exists for.
  let jobList = [];
  assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => jobList, firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  assistant.queueMutate("assistant-1", "add", { title: "the phantom", owner: "assistant-1" }, { by: "reader" });
  assistant.queueMutate("assistant-1", "state", { id: 1, state: "running" }, { by: "reader" });
  const before = assistant.queueView("assistant-1").tasks[0];
  assert.equal(before.stale, true, "the row the route reads is STALE before the repair");
  assert.equal(before.staleRepair.action, "requeue", "and it names the repair");

  const repaired = assistant.queueMutate("assistant-1", "requeue", { id: 1 }, { by: "reader" });
  assert.equal(repaired.ok, true);
  assert.equal(repaired.task.state, "queued", "the repair writes the state that clears STALE");
  assert.equal(repaired.queue.tasks[0].stale, undefined, "and the route's read no longer says stale");
  const onDisk = JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8"));
  assert.equal(onDisk.tasks[0].state, "queued", "the file agrees, not just the answer");
  assert.match(onDisk.tasks[0].reason, /requeued after a stale run: no thread recorded/);
  assert.equal(onDisk.tasks[0].runId, null);

  // A row a LIVE run still carries is refused: the repair must never take work away from the run doing it.
  assistant.queueMutate("assistant-1", "add", { title: "the live one", owner: "assistant-1", thread: "T-live", runId: "run_live" }, { by: "reader" });
  assistant.queueMutate("assistant-1", "state", { id: 2, state: "running" }, { by: "reader" });
  jobList = [{ id: "run_live", thread: "T-live", status: "running" }];
  const live = assistant.queueMutate("assistant-1", "requeue", { id: 2 }, { by: "reader" });
  assert.equal(live.ok, false);
  assert.match(live.error, /still running/);
  assert.equal(assistant.queueView("assistant-1").tasks.find((row) => row.id === 2).state, "running", "the refusal wrote nothing");

  // A row that is not running at all has nothing to repair.
  const idle = assistant.queueMutate("assistant-1", "requeue", { id: 1 }, { by: "reader" });
  assert.equal(idle.ok, false);
  assert.match(idle.error, /is queued, not a running row/);
});

// ---- the store every assistant has, including one created while the panel is running ----------------------
test("a queue file is seeded for Assistant #1 at boot and for a new assistant at creation", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-queue-seed-"));
  let assistant = null;
  t.after(() => removeTempDir(dir, assistant));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });

  // Boot seeded #1: the file is on disk before anything has ever been added, and the route reads it as FOUND.
  const first = path.join(dir, "assistants", "assistant-1", "queue.json");
  assert.ok(existsSync(first), "Assistant #1's queue exists at boot");
  assert.deepEqual(JSON.parse(readFileSync(first, "utf8")).tasks, []);
  assert.equal(assistant.queueView("assistant-1").found, true);

  // …and a second assistant gets its own at the moment it is created, not at its first write: `state/assistants/<id>/
  // queue.json`, the same shape and the same path rule, so "every assistant has a store" is true while the panel runs.
  const second = assistant.createAssistant({ name: "Reviewer" }).created;
  const file = path.join(dir, "assistants", second.id, "queue.json");
  assert.ok(existsSync(file), `${second.id}'s queue exists at creation`);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { version: 1, nextId: 1, tasks: [] });
  const view = assistant.queueView(second.id);
  assert.equal(view.found, true);
  assert.equal(view.assistantId, second.id);
  assert.equal(view.counts.total, 0);
});

// ---- threads[]: one record, one agent per thread, `thread` still the legacy first field -------------------
// The queue row draws one sub-row per agent, so a task that has been carried twice has to REMEMBER both runs. The
// compatibility rule is the other half: `thread` stays the first entry and the first field written, so a queue file
// from before this change (and any reader that only knows that field) keeps reading the same thread it always did.

test("a task records its first agent in both `thread` and `threads`, with `thread` written first", () => {
  const { task } = addTask([], { title: "one run", thread: "T1" });
  assert.equal(task.thread, "T1", "the legacy field still names the thread");
  assert.deepEqual(task.threads, ["T1"], "and the list says the same thing");
  const keys = Object.keys(task);
  assert.ok(keys.indexOf("thread") < keys.indexOf("threads"), "`thread` is serialised before `threads`");
  assert.equal(currentThread(task), "T1", "the current agent is the last one");
});

test("an old queue file that knows only `thread` reads as a one-agent record", () => {
  const old = pickTask({ id: 1, title: "from before threads[]", state: "running", thread: "T-old" });
  assert.deepEqual(old.threads, ["T-old"]);
  assert.equal(old.thread, "T-old");
  // …and the other direction: a hand-edited file with a list and no legacy field still yields both, the legacy field
  // naming the CURRENT attempt - the last one - because that is what a reader that knows only `thread` must be handed.
  const hand = pickTask({ id: 2, title: "list only", threads: ["T-a", "T-b"] });
  assert.equal(hand.thread, "T-b");
  assert.deepEqual(hand.threads, ["T-a", "T-b"]);
});

test("a second run APPENDS its thread: the first agent stays on the record, and duplicates never stack", () => {
  const { tasks } = addTask([], { title: "carried twice", thread: "T1" });
  const second = editTask(tasks, 1, { thread: "T2" });
  assert.deepEqual(second.task.threads, ["T1", "T2"], "both agents are on the record");
  assert.equal(second.task.thread, "T2", "the legacy field follows the current agent (row 1189)");
  assert.equal(currentThread(second.task), "T2", "the current run is the newest agent");
  const again = editTask(second.tasks, 1, { thread: "T2" });
  assert.deepEqual(again.task.threads, ["T1", "T2"], "re-setting the same thread does not grow the list");
  assert.equal(again.task.thread, "T2", "and the field does not move back");
  const blank = editTask(again.tasks, 1, { thread: "  " });
  assert.deepEqual(blank.task.threads, ["T1", "T2"], "an empty edit cannot un-happen a run");
  assert.equal(blank.task.thread, "T2", "nor move the field off the current agent");
});

// The cap is a cap on HISTORY, never on the run carrying the row. A 24-stage pipeline starts 24 workers on one row,
// and the row keeps the newest twenty: `currentThread` must be the 24th, not the 20th. The defect this pins is the
// 24-stage run's third: the cap refused every thread after the twentieth, so `currentThread` froze on `loop-20` for
// the rest of the row's life and 19 stage runs settled against a job that had already finished.
test("the threads cap keeps the newest run: `currentThread` is the last agent, never the twentieth", () => {
  const many = Array.from({ length: 24 }, (_, i) => `loop-${i + 1}`);
  const task = pickTask({ id: 1, title: "24 stages", state: "running", thread: many[0], threads: many });
  assert.equal(task.threads.length, 20, "the list is still capped");
  assert.equal(task.thread, "loop-24", "the legacy field names the run carrying the row, not the first one");
  assert.equal(currentThread(task), "loop-24", "the run carrying the row is the LAST one recorded");
  assert.equal(task.threads.at(-1), "loop-24");
  assert.equal(task.threads[0], "loop-1", "the first entry - the thread the row was cut on - stays first");
  assert.equal(task.threads.includes("loop-2"), false, "the oldest of the later entries is the one the cap drops");
  // A row already at the cap still takes the next run, and keeps naming it.
  const linked = linkTaskRun([task], 1, { thread: "loop-25" });
  assert.equal(currentThread(linked.task), "loop-25");
  assert.equal(linked.task.threads.length, 20);
  assert.equal(linked.task.thread, "loop-25", "the legacy field follows the newest link");
});

test("a task with two agents is live while its CURRENT run is, even with the first one long gone", () => {
  const { tasks } = addTask([], { title: "second try", thread: "T-old" });
  const { tasks: two } = editTask(tasks, 1, { thread: "T-new" });
  const { tasks: running } = setTaskState(two, 1, "running");
  const isLive = (th) => th === "T-new";
  const [task] = decorateTasks(running, { isLive });
  assert.equal(task.stale, undefined, "the live SECOND run is what decides staleness");
  // The same task with only the dead first run recorded IS stale — the rule still bites.
  const [onlyOld] = decorateTasks(setTaskState(tasks, 1, "running").tasks, { isLive });
  assert.equal(onlyOld.stale, true);
  assert.match(onlyOld.staleWhy, /that thread has no live run/);
});

test("the settle follows the current agent, not the first one", () => {
  const { tasks } = addTask([], { title: "settle me", thread: "T-old" });
  const { tasks: two } = editTask(tasks, 1, { thread: "T-new" });
  const { tasks: running } = setTaskState(two, 1, "running");
  const jobs = [
    { thread: "T-old", status: "done", startedAt: "2024-05-01T09:00:00.000Z" },
    { thread: "T-new", status: "failed", startedAt: "2024-05-01T10:00:00.000Z", finalMessage: "tests red" },
  ];
  const settled = settleTasks(running, { jobs, isLive: () => false });
  assert.equal(settled.tasks[0].state, "queued", "the SECOND run's failure is the one that settles the task");
  assert.equal(settled.tasks[0].attempts, 1);
  assert.match(settled.tasks[0].reason, /ended failed/);
  assert.deepEqual(settled.tasks[0].threads, ["T-old", "T-new"], "the history survives the settle");
  // A live current run is left alone whatever the earlier one ended as.
  const kept = settleTasks(running, { jobs, isLive: (th) => th === "T-new" });
  assert.equal(kept.changed.length, 0);
});

// ---- the legacy field names the attempt the row is on, not the first one that ran (queue row 1189) ----------
// MEASURED on row #1184: it carried `state: running`, `runId: 91b77253` and `threads: [fa6bb2, ae0a49]`. `fa6bb2` was
// the attempt that died in the gateway outage and `ae0a49` the live re-issue, but the legacy `thread` field read
// `fa6bb2` - and a manager reading that one field concluded the row was still carrying the dead attempt. The digest
// and the pane were right because they read `threads` + `runId`; every reader of the raw field was wrong. The rule
// now: `thread` names the attempt the row is on NOW - the newest entry of `threads` - and the queue read corrects it
// from the run the row names when the store can answer.

test("a re-issued row names its LIVE second thread in the legacy field, and a done row the attempt that finished", () => {
  const { tasks } = addTask([], { title: "re-issued", thread: "T-dead", worktree: TREE });
  const { tasks: two } = editTask(tasks, 1, { thread: "T-live" });
  const { tasks: running } = setTaskState(two, 1, "running");
  const jobs = [
    { id: "job-dead", runId: "run_dead", thread: "T-dead", status: "failed", startedAt: "2026-12-17T13:40:00.000Z", endedAt: "2026-12-17T13:44:00.000Z" },
    { id: "job-live", runId: "run_live", thread: "T-live", status: "running", startedAt: "2026-12-17T15:47:00.000Z" },
  ];
  const linked = linkTaskRun(running, 1, { thread: "T-live", runId: "run_live", worktree: TREE });
  assert.equal(linked.task.thread, "T-live", "the stored field moves to the attempt the row was handed");
  const [row] = decorateTasks(linked.tasks, { isLive: (th) => th === "T-live", jobs });
  assert.equal(row.thread, "T-live", "and the read a person gets names the LIVE thread");
  assert.equal(row.runThread, "T-live");
  assert.equal(row.stale, undefined, "the row is live, not stale");
  const line = queueDigest(linked.tasks, { isLive: (th) => th === "T-live", jobs }).find((l) => l.includes("re-issued"));
  assert.match(line, /thread T-live \(\+1 earlier\)/, line);
  // A DONE row keeps naming the attempt that finished: the second one, never the first one that died.
  const { tasks: done } = setTaskState(linked.tasks, 1, "done", { by: "panel", reason: "its PR reads MERGED" });
  assert.equal(done[0].thread, "T-live", "the done row still names the attempt that finished");
  assert.equal(currentThread(done[0]), "T-live");
  assert.deepEqual(done[0].threads, ["T-dead", "T-live"], "the history keeps both attempts, first first");
});

test("a cancelled duplicate linked after a live run cannot take the legacy field from the live thread", () => {
  // The one shape where "newest link" is not the live attempt: the run is on the FIRST thread and a cancelled
  // duplicate is linked after it. The store answers for the run the row names, so the read hands a person the live
  // thread even though the record's newest link is the dead duplicate.
  const { tasks } = addTask([], { title: "duplicate after live", thread: "T-live", worktree: TREE });
  const { tasks: running } = setTaskState(tasks, 1, "running");
  const linked = linkTaskRun(running, 1, { thread: "T-live", runId: "run_live", worktree: TREE });
  const { tasks: duplicated } = editTask(linked.tasks, 1, { thread: "T-dup" });
  assert.equal(duplicated[0].thread, "T-dup", "the writer follows the newest link it was handed");
  const jobs = [
    { id: "job-live", runId: "run_live", thread: "T-live", status: "running", startedAt: "2026-12-17T15:47:00.000Z" },
    { id: "job-dup", runId: "run_dup", thread: "T-dup", status: "cancelled", startedAt: "2026-12-17T15:48:00.000Z", endedAt: "2026-12-17T15:49:00.000Z" },
  ];
  const [row] = decorateTasks(duplicated, { isLive: (th) => th === "T-live", jobs });
  assert.equal(row.runThread, "T-live", "the store says which thread the row's run is on");
  assert.equal(row.thread, "T-live", "and the read a person gets names that thread, not the duplicate");
  assert.deepEqual(row.threads, ["T-live", "T-dup"], "the list keeps both, first first");
});

// ---- ... and a DONE row keeps the attempt that finished (queue row 1193) -------------------------------------
// The sibling above is the LIVE half: a running row's store answers for the run, so the read names the attempt that is
// working. A done row has no such answer - nothing is live and the store may have trimmed the record - so the RECORD
// has to carry it. This is the measured shape: the row finished on `T-live`, and a duplicate was linked after the
// finish (a thread with no run of its own, which is what a duplicate nobody ever admitted a run for is). Every reader
// that only had `threads[]` named the duplicate; the fix is that each link keeps the run it was made for, so the
// RECORD can name the attempt, and the edit door keeps a done row's `thread` and `runId` on that attempt too.
test("a done row with a cancelled duplicate linked after the finish keeps naming the attempt that finished", () => {
  const { tasks } = addTask([], { title: "finished before the duplicate", thread: "T-live", worktree: TREE });
  const { tasks: running } = setTaskState(tasks, 1, "running");
  const linked = linkTaskRun(running, 1, { thread: "T-live", runId: "run_live", worktree: TREE });
  assert.deepEqual(taskThreadRuns(linked.task), { "T-live": "run_live" }, "the link kept the run it was made for");
  assert.equal(threadOfRun(linked.task), "T-live", "and the record can say which agent that run was");
  const { tasks: done } = setTaskState(linked.tasks, 1, "done", { by: "panel", reason: "its PR reads MERGED" });

  // THE DUPLICATE, linked after the finish and cancelled. It is a THREAD and no run the row kept - a cut that admitted
  // no run of its own - which is the bit the record could not say before: without `threadRuns` there was nothing on
  // the row tying `run_live` to `T-live`, so the newest link WAS the row's name.
  const { tasks: duplicated } = editTask(done, 1, { thread: "T-dup" });
  const row = duplicated[0];
  assert.deepEqual(row.threads, ["T-live", "T-dup"], "the duplicate is in the history, which is where a link belongs");
  assert.deepEqual(taskThreadRuns(row), { "T-live": "run_live" }, "the link that named a run kept it; the duplicate named none");
  assert.equal(row.thread, "T-live", "the QUEUE JSON names the attempt that finished, not the duplicate");
  assert.equal(row.runId, "run_live", "and the run it names is still the one that finished");
  assert.equal(threadOfRun(row), "T-live");

  // THE READ a tab, a script and a preamble all make: handed NO job store on purpose, because a done row has no live
  // run to resolve against and the record is the only answer there is.
  const [read] = decorateTasks(duplicated, { isLive: () => false, jobs: [] });
  assert.equal(read.thread, "T-live", "the queue JSON's row names the attempt that finished");
  assert.equal(read.runThread, "T-live", "and says which thread the row's run is on");
  // THE DIGEST's own line formatter (`queueDigest` prints open rows only, so this is where a done row's facts live).
  assert.match(taskFacts(read), /thread T-live \(\+1 earlier\)/, "a digest line built from this row names T-live");
  // THE STORE CAN STILL PLACE IT when the record was written before `threadRuns` existed: the fallback names the run's
  // thread, not the newest link.
  const [fromStore] = decorateTasks([{ ...row, threadRuns: undefined }], { isLive: () => false, jobs: [{ id: "job-live", runId: "run_live", thread: "T-live", status: "done" }] });
  assert.equal(fromStore.thread, "T-live", "a file written before the field existed still reads right while the store holds the run");

  // A ROW STILL GOING IS UNCHANGED BY THIS RULE: the same edit on a running row moves the legacy field, because there
  // the newest link IS the attempt the row was handed (queue row 1189's rule, pinned above and not loosened here).
  const { tasks: relinked } = editTask(running, 1, { thread: "T-dup" });
  assert.equal(relinked[0].thread, "T-dup", "a running row still follows its newest link");
});

// The card's own half of the same rule. `public/board/queue-detail.js` is page code with no module exports, so the
// function is cut from the file and run the way test/gone-marks.test.js runs the board's: a function nothing calls is
// not a mark, and this one is called at the single place the card decides which agent a body press opens.
function sliceFunction(source, name) {
  const head = source.indexOf(`function ${name}(`);
  assert.ok(head >= 0, `${name} is declared`);
  const open = source.indexOf("{", head);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(head, i + 1);
    }
  }
  assert.fail(`${name} closes`);
}

test("the queue card opens the attempt that finished on a done row, and the newest link only when no run is named", () => {
  const source = readFileSync(new URL("../public/board/queue-detail.js", import.meta.url), "utf8");
  const cardRunThread = new Function(`${sliceFunction(source, "cardRunThread")}\nreturn cardRunThread;`)();
  assert.match(source, /const current = cardRunThread\(t, list\);/, "the card CALLS the rule");
  const list = ["T-live", "T-dup"];
  assert.equal(cardRunThread({ state: "done", runThread: "T-live" }, list), "T-live", "a done row opens the attempt that finished");
  assert.equal(cardRunThread({ state: "running", runThread: "T-live" }, list), "T-live", "a running row opens the live attempt");
  assert.equal(cardRunThread({ state: "done", thread: "T-dup" }, list), "T-dup", "a payload with no runThread keeps the old rule");
  assert.equal(cardRunThread({}, []), "", "and a row with nothing to name names nothing");
});

test("the digest names the current agent and counts the ones before it", () => {
  const { tasks } = addTask([], { title: "digest me", thread: "T1", worktree: "C:/wt" });
  const { tasks: two } = editTask(tasks, 1, { thread: "T2" });
  const lines = queueDigest(two, { isLive: () => false });
  const line = lines.find((l) => l.includes("digest me"));
  assert.match(line, /thread T2 \(\+1 earlier\)/, line);
  const single = queueDigest(tasks, { isLive: () => false }).find((l) => l.includes("digest me"));
  assert.match(single, /thread T1 ·/, "one agent reads as it always did");
});

test("a Move carries every agent across to the target queue", () => {
  const { tasks } = addTask([], { title: "moved twice", thread: "T1", owner: "assistant-1" });
  const { tasks: two } = editTask(tasks, 1, { thread: "T2" });
  const adopted = adoptTask([], two[0]);
  assert.deepEqual(adopted.task.threads, ["T1", "T2"], "the whole run history travels with the record");
  assert.equal(adopted.task.thread, "T2", "and the legacy field still names the attempt the row is on");
});

// ---- the resume write half: a new run on a thread a row already names --------------------------------

test("a resume writes the new run id on the row it retries, and not on a row that is still live", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-queue-resume-"));
  let assistant = null;
  t.after(() => removeTempDir(dir, assistant));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const board = [];
  assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => board, firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  const file = assistant.queuePathOf();
  const seeded = writeQueueFile(
    file,
    [
      pickTask({ id: 1, title: "the dead attempt", thread: "T1", state: "running", runId: "run_fail" }),
      pickTask({ id: 2, title: "somebody else's live row", thread: "T1", state: "running", runId: "run_other" }),
      pickTask({ id: 3, title: "old row, no run id", thread: "T2", state: "running" }),
    ],
    4,
  );
  assert.equal(seeded.length, 3);
  board.push(
    { id: "job-fail", runId: "run_fail", thread: "T1", status: "failed" },
    { id: "job-other", runId: "run_other", thread: "T1", status: "running" },
    { id: "job-new", runId: "run_new", thread: "T1", status: "running" },
  );

  const wrote = assistant.linkResumedRun("T1", { id: "job-new", runId: "run_new" });
  assert.deepEqual(wrote, { assistantId: "assistant-1", id: 1, runId: "run_new" }, "the row whose own run was over takes the retry's id");
  const after = readQueueFile(file).tasks;
  assert.equal(after.find((x) => x.id === 1).runId, "run_new", "the retried row names the run actually doing it");
  assert.equal(after.find((x) => x.id === 2).runId, "run_other", "a row whose own run is still live is not claimed by the resume");
  assert.equal(after.find((x) => x.id === 3).runId, null, "a row on another thread is not touched");

  // A row with no run id on the resumed thread IS the row this write is evidence for.
  board.push({ id: "job-third", runId: "run_third", thread: "T2", status: "running" });
  const second = assistant.linkResumedRun("T2", { id: "job-third", runId: "run_third" });
  assert.equal(second?.id, 3);
  assert.equal(readQueueFile(file).tasks.find((x) => x.id === 3).runId, "run_third");

  // Nothing left to write: the only open row on T1 with no live run already names this one.
  assert.equal(assistant.linkResumedRun("T1", { id: "job-new", runId: "run_new" }), null);
});

// ---- one context per read, not one per queue ---------------------------------------------------------------
// `queueContext()` summarises every job and indexes every row, and the list form asks for EVERY assistant's queue.
// Building it inside `queueView` therefore multiplied that work by the number of assistants on the panel - measured
// 2026-11-25 in a real browser, /api/assistant/queue was the slowest call the page made at 373 KB and 5.5s. The route
// now builds it once and passes it in, and this pins that: three assistants, one context.
test("the list form builds ONE queue context for every assistant's queue", async (t) => {
  const { assistant } = await panelAssistant(t, "queue-ctx-");
  for (const name of ["Reviewer", "Builder"]) assistant.createAssistant({ name });
  const { call } = queueTransport(assistant);

  let built = 0;
  const real = assistant.queueContext.bind(assistant);
  assistant.queueContext = (...args) => {
    built += 1;
    return real(...args);
  };

  const { status, payload } = await call({ method: "GET" });
  assert.equal(status, 200);
  assert.equal((payload.queues || []).length, 3, "every assistant is answered");
  assert.equal(built, 1, "one summary of the jobs and rows for the whole answer, not one per queue");

  // and a single-assistant read still builds exactly one, through the same seam
  built = 0;
  await call({ method: "GET", query: "?assistantId=assistant-1" });
  assert.equal(built, 1);
});

// ---- a row filed by ANOTHER assistant: the route's designed mechanism ---------------------------------------
// POST /api/assistant/queue takes the target from `payload.assistantId` and the filer from `payload.by`, and nothing
// verifies the caller. That is the design, not a gap: naming the filer in `by` is how a cross-assistant write says who
// it is, and the row has to keep saying so AFTER the target reads it. What this section pins is the four facts a live
// write proved (a row in another assistant's queue, createdBy naming the filer, owner null) plus the two ways the
// behaviour could rot without anyone noticing: a body with no action being accepted, and a read or a later edit
// quietly handing the row to the assistant whose queue holds it.

// The route's transport, handed in exactly as the server hands it in, so this drives the real handler with no socket:
// `sendJson` records what would have gone on the wire, `readBody` parses the body a test put on the request, and
// `authorised` compares the panel token the way the server's own does.
function queueTransport(assistant) {
  const sent = [];
  const routes = createQueueRoutes({
    assistant,
    config: { token: "queue-token" },
    sendJson: (res, status, payload) => sent.push({ status, payload }),
    readBody: async (req) => JSON.parse(req.bodyText ?? "{}"),
    authorised: (req, token) => req.headers?.["x-panel-token"] === token,
  });
  const call = async ({ method = "GET", body = null, query = "", token = "queue-token" } = {}) => {
    const url = new URL(`http://127.0.0.1/api/assistant/queue${query}`);
    const req = {
      method,
      url: `${url.pathname}${url.search}`,
      headers: token ? { "x-panel-token": token } : {},
      bodyText: body === null ? null : JSON.stringify(body),
    };
    assert.equal(await routes(req, {}, "/api/assistant/queue", url), true, `${method} is the queue route's own`);
    return sent.at(-1);
  };
  return { call, sent };
}

// One Assistant over a temp state directory, with the two collaborators a read needs: the job records it may judge a
// row against, and no board.
//
// `waveIds` gives the panel a REAL wave store holding those ids (queue row 1766): both queue doors ask that store
// before a write names a wave, so a test about a row joining one needs the store the panel would have, not a fixture
// that only spells an id.
async function panelAssistant(t, prefix, { jobs = [], waveIds = [] } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  let made = null;
  t.after(() => removeTempDir(dir, made));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  let waves = null;
  if (waveIds.length) {
    waves = new Waves({ file: path.join(dir, "logs", "waves.json"), log: () => {} });
    for (const [i, id] of waveIds.entries()) {
      const made = waves.create({ initiativeId: "init_route", id, title: `wave ${i + 1}`, by: "reader" });
      assert.equal(made.ok, true, made.error);
    }
  }
  made = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => jobs, firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    waves,
    onLog: () => {},
  });
  return { dir, assistant: made, waves };
}

test("a row filed by another assistant lands queued in the target's queue, naming the filer and owning nobody", async (t) => {
  const { dir, assistant } = await panelAssistant(t, "wtgui-queue-cross-");
  // Three creations after #1 give #2, #3 and #4, so the filer is a REAL assistant and not a string a test invented.
  for (const name of ["Reviewer", "Builder", "Auditor"]) assistant.createAssistant({ name });
  assert.deepEqual(assistant.assistants.map((a) => a.id), ["assistant-1", "assistant-2", "assistant-3", "assistant-4"]);
  const route = queueTransport(assistant);

  const filed = await route.call({
    method: "POST",
    body: {
      assistantId: "assistant-1",
      action: "add",
      title: "read the other queue's PR",
      detail: "the row Assistant #4 filed",
      files: "lib/assistant/queue.js, public/assistant.js",
      by: "assistant-4",
    },
  });
  assert.equal(filed.status, 200, JSON.stringify(filed.payload));
  const task = filed.payload.task;
  assert.equal(task.id, 1);
  assert.equal(task.state, "queued", "a filed row starts queued: starting it is the target's decision");
  assert.equal(task.createdBy, "assistant-4", "the filer is named by the `by` the body carried");
  assert.equal(task.owner, null, "filing is not assigning, so nobody owns the row");
  assert.deepEqual(task.files, ["lib/assistant/queue.js", "public/assistant.js"], "the comma list is normalised on the way in");

  // It is in the TARGET's file and in no other assistant's, which is what "another assistant's queue" means.
  const file = path.join(dir, "assistants", "assistant-1", "queue.json");
  const onDisk = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(
    onDisk.tasks.map((x) => [x.id, x.title, x.state, x.createdBy, x.owner]),
    [[1, "read the other queue's PR", "queued", "assistant-4", null]],
  );
  assert.deepEqual(assistant.queueView("assistant-4").tasks, [], "it did not land in the filer's own queue");

  // The target's own read sees it, and the digest counts it: one queued row, drawn under the header that says so.
  const view = assistant.queueView("assistant-1");
  assert.deepEqual(view.tasks.map((x) => [x.id, x.state, x.createdBy, x.owner]), [[1, "queued", "assistant-4", null]]);
  assert.deepEqual([view.counts.queued, view.counts.running, view.counts.parked, view.counts.done, view.counts.total], [1, 0, 0, 0, 1]);
  assert.equal(view.digest[0], "Your task queue (1 queued · 0 running · 0 parked · 0 done):");
  const line = view.digest.find((l) => l.includes("#1 queued"));
  assert.match(line, /read the other queue's PR/);
  assert.match(line, /files lib\/assistant\/queue\.js, public\/assistant\.js/);

  // …and the GET route, which is the read the tab and the preamble both make, answers the same row the same way.
  const read = await route.call({ method: "GET", query: "?assistantId=assistant-1" });
  assert.equal(read.status, 200);
  assert.deepEqual(read.payload.queue.tasks.map((x) => [x.createdBy, x.owner]), [["assistant-4", null]]);
});

test("a body with no action is refused 400, and the refusal writes nothing", async (t) => {
  const { dir, assistant } = await panelAssistant(t, "wtgui-queue-noaction-");
  const route = queueTransport(assistant);
  const file = path.join(dir, "assistants", "assistant-1", "queue.json");
  const bytes = readFileSync(file, "utf8");

  // An absent action and a whitespace one are the same refusal: the route trims before it decides, so "   " is not a
  // caller naming an action no branch knows, it is a caller who named none.
  for (const body of [
    { assistantId: "assistant-1", title: "filed with no action" },
    { assistantId: "assistant-1", action: "   ", title: "blank action" },
  ]) {
    const refused = await route.call({ method: "POST", body });
    assert.equal(refused.status, 400, JSON.stringify(refused.payload));
    assert.match(refused.payload.error, /an action is required/);
  }
  assert.equal(readFileSync(file, "utf8"), bytes, "a refused body leaves the queue file byte-identical");
});

test("a row filed by another assistant is not re-owned by the queue that holds it", async (t) => {
  const { dir, assistant } = await panelAssistant(t, "wtgui-queue-reown-");
  const route = queueTransport(assistant);
  // `assistant-2` is named whether or not this panel created one: nothing verifies the caller, and that is the
  // mechanism this route is built on rather than a check that went missing.
  const filed = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "add", title: "filed from outside", by: "assistant-2" } });
  assert.equal(filed.status, 200, JSON.stringify(filed.payload));
  const file = path.join(dir, "assistants", "assistant-1", "queue.json");
  const bytes = readFileSync(file, "utf8");

  // Reading is not adopting: the reads leave the file untouched and the row exactly as it was filed.
  for (let i = 0; i < 3; i += 1) assistant.queueView("assistant-1");
  const once = assistant.queueView("assistant-1").tasks[0];
  assert.equal(once.createdBy, "assistant-2");
  assert.equal(once.owner, null, "the queue's own assistant is not the row's owner");
  assert.equal(readFileSync(file, "utf8"), bytes, "a read writes nothing, so it cannot re-own anything");

  // …and a WRITE that follows the read does not adopt it either: the reader's edit changes the words, not the filer,
  // and nothing hands the row to the assistant whose queue it sits in.
  const edited = assistant.queueMutate("assistant-1", "edit", { id: 1, title: "filed from outside, edited" }, { by: "reader" });
  assert.equal(edited.ok, true, JSON.stringify(edited));
  const after = assistant.queueView("assistant-1").tasks[0];
  assert.equal(after.title, "filed from outside, edited");
  assert.equal(after.createdBy, "assistant-2", "an edit by the reader does not rewrite who filed it");
  assert.equal(after.owner, null, "and does not give the row to the assistant whose queue holds it");
});

// The row that was filed rather than cut (#338 is the real one): POST `edit` now carries `runId`, so the row can name
// the run doing the work instead of being read through whatever live run happens to stand in its tree. This drives
// the ROUTE, not `editTask`, because the defect these three facts guard is a field dropped between the POST and the
// file - the row's JSON has to hold the id, and the queue's own answer has to be read from it.
test("an edit through the queue route writes the run id, and the row then reads the run it names", async (t) => {
  const tree = "queue-edit-runid/filed-tree";
  const thread = "T-edited-run";
  const run = { id: "job-edit0001", runId: "run-edit0001", thread, status: "running", startedAt: "2026-11-08T10:00:00.000Z" };
  // A different live record sitting in the same tree: it is what the row guesses at while it has no run id, and it is
  // what the row must stop naming once the edit does.
  const treeRun = { id: "job-tree0009", runId: "run_tree0009", thread: "T-elsewhere", status: "running", worktreePath: tree };
  const { dir, assistant } = await panelAssistant(t, "wtgui-queue-edit-run-", { jobs: [treeRun, run] });
  const route = queueTransport(assistant);
  const file = path.join(dir, "assistants", "assistant-1", "queue.json");

  const filed = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "add", title: "filed after the fact", thread, worktree: tree } });
  assert.equal(filed.status, 200, JSON.stringify(filed.payload));
  assert.equal(filed.payload.task.runId, null, "a filed row is on no run yet");
  const started = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "state", id: 1, state: "running" } });
  assert.equal(started.status, 200, JSON.stringify(started.payload));

  // Before the edit: running, but with no run id, so the tree run is the guess.
  const guessed = (await route.call({ method: "GET", query: "?assistantId=assistant-1" })).payload.queue.tasks[0];
  assert.equal(guessed.runBy, "tree", "a running row with no run id still falls back to its tree");
  assert.equal(guessed.guessed, true);

  // The edit writes the run this row actually names, and the FILE carries it - not only the route's answer.
  const edited = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "edit", id: 1, runId: run.runId } });
  assert.equal(edited.status, 200, JSON.stringify(edited.payload));
  assert.equal(edited.payload.task.runId, run.runId);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).tasks[0].runId, run.runId, "the run id reached the queue file");

  const live = (await route.call({ method: "GET", query: "?assistantId=assistant-1" })).payload.queue.tasks[0];
  assert.equal(live.stale, undefined, "the row reads running against the run it names");
  assert.equal(live.runBy, "run");
  assert.equal(live.runStatus, "running");
  assert.equal(live.guessed, undefined, "evidence from that run, not a tree guess");
  assert.equal(live.worktree, tree, "every other field the edit did not name is untouched");

  // Clearing it is the way back: the row returns to the fallback the tree guess is, and the file says so.
  const cleared = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "edit", id: 1, runId: "" } });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.payload));
  assert.equal(cleared.payload.task.runId, null);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).tasks[0].runId, null, "a cleared run id is written as null, not left behind");
  const back = (await route.call({ method: "GET", query: "?assistantId=assistant-1" })).payload.queue.tasks[0];
  assert.equal(back.runBy, "tree", "a cleared run id returns the row to the tree fallback");
  assert.equal(back.guessed, true);
});

// ---- a live round's row belongs to the DRIVER ---------------------------------------------------------------
// Row 51 of the 2026-11-09 round report: the assistant's own turn closed a pipeline row that still owed its
// assembly, with a reason in the agent's voice, while the round's only branch was the stage tree's. A round with a
// parent tree lands from ONE assembled branch (docs/task-pipeline.md, "The assembly"), so until that branch is on
// the row there is nothing a landing step could push. The driver asks for the assembly and settles the row itself;
// every other writer - the agent's own turn through this route, and the panel's own clock - is refused or left
// alone, and `parked` remains the way to stop a round that should not go on.

const ROUND_SHA = "9".repeat(40);

// The row 51 shape: one stage of a round, its stage tree the only tree, the parent tree recorded, no assembly yet.
const roundRow = (dir) => ({
  id: 1,
  title: "round one: the parent-tree note",
  detail: "",
  state: "running",
  thread: "T1",
  threads: ["T1"],
  worktree: path.join(dir, "round-one-stage-1-work-abc123"),
  project: "agent-worktree-gui",
  files: [],
  attempts: 0,
  reason: "",
  hold: null,
  pipelineRun: {
    pipeline: "local",
    stage: "work",
    enteredAt: "2026-11-09T11:17:12.586Z",
    round: {
      parentPath: path.join(dir, "round-one-abc123"),
      parent: "wtgui/round-one-abc123",
      slug: "round-one",
      tag: "abc123",
      base: "origin/main",
      sha: ROUND_SHA,
      at: "2026-11-09T11:17:12.517Z",
      by: "panel",
    },
    trees: { work: { path: path.join(dir, "round-one-stage-1-work-abc123"), branch: "wtgui/round-one-stage-1-work-abc123" } },
    stageRuns: [{ id: "local/work#1", stage: "work", visit: 1, at: "2026-11-09T11:17:12.586Z", thread: "T1", job: "j1", status: "done", commit: "443df8203f48" }],
  },
});

test("an agent turn cannot close a live round before its assembly is on the row", async (t) => {
  const { dir, assistant } = await panelAssistant(t, "wtgui-queue-round-");
  const route = queueTransport(assistant);
  const file = path.join(dir, "assistants", "assistant-1", "queue.json");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ version: 3, nextId: 2, tasks: [roundRow(dir)] }), "utf8");

  // The agent's own turn: the door row 51 came through, with a reason of its own.
  const closed = await route.call({
    method: "POST",
    body: { assistantId: "assistant-1", action: "state", id: 1, state: "done", reason: "the work stage settled and the local pipeline has only that stage, so the row is complete" },
  });
  assert.equal(closed.status, 400, JSON.stringify(closed.payload));
  assert.match(closed.payload.error, /assembl/, "the refusal names the assembly the round still owes");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).tasks[0].state, "running", "the row is still the driver's");

  // The panel's own clock reads the same fact: a MERGED PR is not the round's assembly either.
  const settled = settleTasks([roundRow(dir)], {
    jobs: [{ id: "j1", thread: "T1", status: "done", startedAt: "2026-11-09T11:17:12.586Z", endedAt: "2026-11-09T11:21:47.180Z" }],
    rowFor: () => ({ path: path.join(dir, "round-one-stage-1-work-abc123"), verdict: "MERGED" }),
    isLive: () => false,
    at: at("2026-11-09T11:21:53.503Z"),
  });
  assert.equal(settled.tasks[0].state, "running", "the queue's clock does not close a round that is not assembled");
  assert.equal(settled.changed.length, 0);

  // With the assembly on the row the same press closes it: the refusal is about the round, not about the writer.
  const assembled = roundRow(dir);
  assembled.pipelineRun.assembly = { commit: "a".repeat(40), base: ROUND_SHA, branch: "wtgui/round-one-abc123", path: assembled.pipelineRun.round.parentPath, verified: true };
  await writeFile(file, JSON.stringify({ version: 3, nextId: 2, tasks: [assembled] }), "utf8");
  const after = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "state", id: 1, state: "done", reason: "the round is assembled and its one branch is on the row" } });
  assert.equal(after.status, 200, JSON.stringify(after.payload));
  assert.equal(JSON.parse(readFileSync(file, "utf8")).tasks[0].state, "done");
});

// ---- row 79: a park's prose is not its hold, and neither is dropped on the way in ---------------------------
// The live repro this pins: POST the queue route with action `state`, state `parked`, a NEW reason and a detail, on a
// row that was already parked - 200, and NEITHER field changed; `note`, `detail`, `append` and `park` all answered 400
// `unknown queue action`. The state action returned early because the hold was the same, and `detail` was not a field
// the action carried at all, so the sentence a parked row is judged by could never be corrected. A park is a CONDITION
// (the hold) plus EVIDENCE (the reason and the detail): correcting the evidence must leave the condition alone, and the
// route has to have a door for prose that is not a state move.
test("a parked row's reason and detail are replaced through the route, and the hold survives the edit", async (t) => {
  const { dir, assistant } = await panelAssistant(t, "wtgui-queue-park-prose-");
  const route = queueTransport(assistant);
  await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "add", title: "waiting on the gate", detail: "G1" } });
  const parked = await route.call({
    method: "POST",
    body: { assistantId: "assistant-1", action: "state", id: 1, state: "parked", reason: "the gate record could not be read", hold: { kind: "manual", value: "" } },
  });
  assert.equal(parked.status, 200, JSON.stringify(parked.payload));
  const since = parked.payload.task.hold.since;
  assert.equal(parked.payload.task.reason, "the gate record could not be read");

  // The same park, with the reason corrected and a detail added: the row says the new words and keeps the old hold.
  const rewritten = await route.call({
    method: "POST",
    body: { assistantId: "assistant-1", action: "state", id: 1, state: "parked", reason: "the gate record exists and refuses", detail: "the record is verdict-r1.json" },
  });
  assert.equal(rewritten.status, 200, JSON.stringify(rewritten.payload));
  assert.equal(rewritten.payload.task.reason, "the gate record exists and refuses", "the reason a park is read by is the caller's to correct");
  assert.equal(rewritten.payload.task.detail, "the record is verdict-r1.json", "and the detail the state action now carries reaches the row");
  assert.equal(rewritten.payload.task.state, "parked");
  assert.deepEqual(rewritten.payload.task.hold, { kind: "manual", value: "", since }, "the hold is the park's condition: a prose edit keeps it, and keeps its clock");

  // The FILE agrees, so the answer above is a write and not a summary of one.
  const onDisk = JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8")).tasks[0];
  assert.equal(onDisk.reason, "the gate record exists and refuses");
  assert.equal(onDisk.detail, "the record is verdict-r1.json");
  assert.equal(onDisk.hold.kind, "manual");

  // A held row cannot be advanced by the panel's own LINK: a link fills facts, it is not an advance. The park - and
  // its prose - is what the link has to find when it arrives.
  const linked = linkTaskRun(assistant.queueView("assistant-1").tasks, 1, { thread: "T-held", runId: "run-held", worktree: TREE, at: at("2026-11-10T12:00:00Z") });
  assert.equal(linked.task.state, "parked", "a link cannot walk a parked row forward while its hold is set");
  assert.equal(linked.task.hold.kind, "manual", "and it cannot clear the hold either");
  assert.equal(linked.task.reason, "the gate record exists and refuses", "the park's prose is the link's context, so the link leaves it alone");

  // `note` is the door for prose that is not a state move: it replaces, or appends a line, without touching the park.
  const noted = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "note", id: 1, detail: "still waiting on G1", reason: "G1 is unreadable" } });
  assert.equal(noted.status, 200, JSON.stringify(noted.payload));
  assert.equal(noted.payload.task.detail, "still waiting on G1");
  assert.equal(noted.payload.task.reason, "G1 is unreadable");
  assert.equal(noted.payload.task.state, "parked", "a note is not a state move");

  const appended = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "note", id: 1, detail: "checked again at 14:10", append: true } });
  assert.equal(appended.status, 200, JSON.stringify(appended.payload));
  assert.equal(appended.payload.task.detail, "still waiting on G1\nchecked again at 14:10", "append adds a line instead of losing what the row already said");
});

// ---- the route's edit takes `wave`, and refuses what it does not carry --------------------------------
// The edit patch accepts `wave` (lib/assistant/queue.js `editTask`) because membership is the task's own `waveId` and a
// wave record holds no member list. This pins the WIRE: the route hands the field through in all three shapes, and a
// `members` array in the same body is REFUSED BY NAME (queue row 1201) - a 400 that says so, rather than a 200 over a
// write that never happened, which is what let a caller believe it had joined one.
test("the queue route's edit writes, leaves and clears a card's wave, and `members` is refused by name", async (t) => {
  const { dir, assistant } = await panelAssistant(t, "wtgui-queue-wave-route-", { waveIds: ["wave_01", "wave_02"] });
  assistant.queueMutate("assistant-1", "add", { title: "join a wave" }, { by: "reader" });
  const route = queueTransport(assistant);

  const joined = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "edit", id: 1, wave: "wave_01" } });
  assert.equal(joined.status, 200, JSON.stringify(joined.payload));
  assert.equal(joined.payload.task.waveId, "wave_01", "the route passes `wave` through to the row");

  // A `members` list is the shape the wave store refuses by design, and the door refuses it BY NAME: a 200 here would
  // tell the caller it joined a wave it never touched.
  const withMembers = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "edit", id: 1, wave: "wave_02", members: [2, 3] } });
  assert.equal(withMembers.status, 400, JSON.stringify(withMembers.payload));
  assert.match(String(withMembers.payload.error), /`members`/, "the refusal names the field");
  assert.equal(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8").includes("members"), false, "and nothing was written");

  // The refused body wrote nothing, so the row still names the wave the first edit gave it.
  const afterRefusal = JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8")).tasks[0];
  assert.equal(afterRefusal.waveId, "wave_01", "a refused edit leaves the row exactly as it was");

  // Absent on a plain edit leaves the wave alone; null takes the card out of it.
  const retitled = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "edit", id: 1, title: "join a wave, renamed" } });
  assert.equal(retitled.payload.task.waveId, "wave_01", "a title edit cannot pull a card out of its wave");
  const cleared = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "edit", id: 1, wave: null } });
  assert.equal(cleared.payload.task.waveId, null, "null clears the card back to no wave");

  // The FILE agrees: the route's answer is a write, and the window's next read comes off this document.
  const onDisk = JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8")).tasks[0];
  assert.equal(onDisk.waveId, null);
});

// ---- the route's ADD honours a wave, and it is the door the page's own form posts through (queue row 1766) ----
// An add that carried a wave id used to be answered 200 with `waveId: null` and no error at all: the field was
// accepted and dropped, so every wave under-reported its own members and could read ready or done while work filed for
// it was in flight. The three cases below are the ones that defect makes possible, driven through the ROUTE - the same
// door the panel's Add task form posts to - and the edit door is asked the same unknown id so both doors agree.
test("the queue route's add attaches a wave, refuses an unknown id with nothing created, and still files a wave-less row", async (t) => {
  const { dir, assistant } = await panelAssistant(t, "wtgui-queue-add-wave-", { waveIds: ["wave_01", "wave_02"] });
  const route = queueTransport(assistant);
  const stored = () => JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8")).tasks;

  // CASE 1: the wave the caller names is ON the row that comes back, beside the initiative its wave names.
  const filed = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "add", title: "join a wave as it is filed", wave: "wave_01" } });
  assert.equal(filed.status, 200, JSON.stringify(filed.payload));
  assert.equal(filed.payload.task.waveId, "wave_01", "the add answer carries the wave the row joined");
  assert.equal(filed.payload.task.initiativeId, "init_route", "and the initiative that wave names, in the same write");
  assert.equal(stored()[0].waveId, "wave_01", "the file agrees with the answer");
  assert.equal(filed.payload.suggest, undefined, "a row filed WITH a wave is offered no candidates: there is no gap to show");

  // The STORED id is the one the wave lane folds its members from, so the row is in the wave's own member list from
  // the first read after the write - not only in the answer that wrote it.
  assert.deepEqual(
    assistant.waves.waveById("wave_01") ? [stored()[0].waveId] : [],
    ["wave_01"],
    "the wave the store holds is the id the row now carries",
  );

  // CASE 1b: the create path reads BOTH names the doors spell, so `waveId` - the name the row stores - is not a
  // second way to be silently dropped.
  const byId = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "add", title: "filed by waveId", waveId: "wave_02" } });
  assert.equal(byId.status, 200, JSON.stringify(byId.payload));
  assert.equal(byId.payload.task.waveId, "wave_02", "`waveId` in an add attaches exactly as `wave` does");

  // CASE 2: an id the store does not hold REFUSES the add by name, and NO row is created - the answer to a filing
  // that cannot attach is not a row outside its wave.
  const before = stored().length;
  const refused = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "add", title: "a row no wave can hold", wave: "wave_nope" } });
  assert.equal(refused.status, 400, JSON.stringify(refused.payload));
  assert.match(String(refused.payload.error), /wave_nope/, "the refusal names the wave it was given");
  assert.equal(stored().length, before, "nothing was created");
  assert.equal(stored().some((row) => row.title === "a row no wave can hold"), false);

  // THE SAME ID AT THE EDIT DOOR: refused by name too, and the row is left exactly as it was, so the two doors answer
  // one way about a wave nobody can show.
  const moved = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "edit", id: filed.payload.task.id, wave: "wave_nope" } });
  assert.equal(moved.status, 400, JSON.stringify(moved.payload));
  assert.match(String(moved.payload.error), /wave_nope/);
  assert.equal(stored()[0].waveId, "wave_01", "a refused edit leaves the row in the wave it had");

  // CASE 3: a row filed with NO wave is untouched by the rule, and it is still offered the candidates the wave chip
  // presses - the ordinary filing this door has always served.
  const plain = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "add", title: "a row with no wave" } });
  assert.equal(plain.status, 200, JSON.stringify(plain.payload));
  assert.equal(plain.payload.task.waveId, null, "an add that names no wave files one with none");
  assert.ok(plain.payload.suggest, "and it is still offered the candidates for its project");

  // Two names that disagree is a caller who has not decided which wave the row is for: refused, nothing written.
  const mixed = await route.call({ method: "POST", body: { assistantId: "assistant-1", action: "add", title: "two waves", wave: "wave_01", waveId: "wave_02" } });
  assert.equal(mixed.status, 400, JSON.stringify(mixed.payload));
  assert.match(String(mixed.payload.error), /wave_02[\s\S]*wave_01/, "the refusal names both ids it was given");
  assert.equal(stored().some((row) => row.title === "two waves"), false, "and nothing was created");
});

test("a tree the disk no longer has is decorated as gone, and the digest says so", () => {
  // The fixture's own root carries no drive letter on purpose: `treeExists` is injected, so what is proved is the
  // decoration and the digest's sentence, not a folder on the machine that wrote the line.
  const rows = [{ id: 1, title: "queued on a deleted tree", state: "queued", worktree: "/gone/tree", files: [], threads: [] }];
  const [gone] = decorateTasks(rows, { treeExists: () => false });
  assert.equal(gone.worktreeGone, true, "the row carries the server's own answer");
  const [live] = decorateTasks(rows, { treeExists: () => true });
  assert.equal(live.worktreeGone, undefined, "a live tree carries no flag");
  const [unread] = decorateTasks(rows, {});
  assert.equal(unread.worktreeGone, undefined, "a caller that did not look gets no claim");
  const line = queueDigest(rows, { isLive: () => false, treeExists: () => false }).find((l) => l.includes("deleted tree"));
  assert.match(line, /tree \/gone\/tree \(gone\)/, line);
  const other = queueDigest(rows, { isLive: () => false, treeExists: () => true }).find((l) => l.includes("deleted tree"));
  assert.doesNotMatch(other, /\(gone\)/, other);
});
