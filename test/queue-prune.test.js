// The queue row that names a tree nobody has any more: which bindings the panel clears, which rows it must not touch,
// and the one write that keeps the record.
//
// What is pinned here, each one a way the prune can look right and be wrong:
//
//   1. a row whose `worktree` directory is gone loses the binding, and the OLD PATH survives in its reason - the
//      record is the point, and a cleanup that erases where the work happened is not a cleanup;
//   2. a row under a LIVE job is skipped whatever its state, by THREAD, by RUN ID and by CWD - the three ways a row
//      can be found from a live job, one test each;
//   3. a row whose tree still exists is returned BY IDENTITY, not copied: nothing about it changes, not even a field
//      this pass does not know;
//   4. a row with no worktree at all is left alone, and a FINISHED job does not protect a row (only a live one does);
//   5. the input list is never edited - the caller keeps the list it read, and writes the one this returns;
//   6. the FILE helper writes each assistant's own queue.json, writes nothing when nothing was pruned, and keeps the
//      file's nextId and every other row byte for byte.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { PRUNE_REASON_MAX, liveJobForTask, pruneDeadTreeBindings, pruneQueueFile, pruneReasonFor, treeDirectoryExists } from "../lib/queue-prune.js";
import { TASK_REASON_MAX, readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { rowTreeOf } from "../lib/row-trees.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, "fixtures", "queue-gone-tree.json");
const FIXTURE_SECOND = path.join(here, "fixtures", "queue-gone-tree-second.json");

const tmp = mkdtempSync(path.join(os.tmpdir(), "wag-queue-prune-"));
const keepDir = path.join(tmp, "keep-tree");
mkdirSync(keepDir, { recursive: true });

const LIVE_JOBS = [
  { id: "job-live-run", runId: "run_5", thread: "t5", status: "running", cwd: path.join(tmp, "wherever") },
  { id: "job-live-cwd", runId: null, thread: "t6", status: "starting", cwd: "/fixtures/trees/live-cwd" },
  { id: "job-finished", runId: "run_8", thread: "t8", status: "done", cwd: "/fixtures/trees/finished-job" },
];
const isLive = (thread) => thread === "live-thread" || thread === "t9";

const fixtureTasks = () => JSON.parse(readFileSync(FIXTURE, "utf8")).tasks;
// The fixture's only surviving tree is `keep-tree`, which the test makes real under its temp dir.
const treeExists = (p) => String(p) === "keep-tree" && treeDirectoryExists(keepDir);

const run = () => pruneDeadTreeBindings(fixtureTasks(), { treeExists, isLive, jobs: LIVE_JOBS, at: new Date("2026-12-04T12:00:00Z") });
const byId = (tasks) => new Map(tasks.map((t) => [t.id, t]));

test("the rule clears a done and a parked binding on a gone path, and nothing else", () => {
  const { tasks, dropped } = run();
  assert.deepEqual(dropped.map((d) => d.id).sort((a, b) => a - b), [1, 2, 8]);
  const rows = byId(tasks);
  for (const id of [1, 2, 8]) {
    assert.equal(rows.get(id).worktree, null, `row ${id} lost its binding`);
    assert.match(rows.get(id).reason, /its worktree /, `row ${id} keeps the sentence`);
  }
  assert.deepEqual([...byId(fixtureTasks()).keys()], [...rows.keys()], "no row was dropped from the list");
});

test("the old path is in the row's reason, with the row's own old reason after it", () => {
  const rows = byId(run().tasks);
  assert.match(rows.get(1).reason, /\/fixtures\/trees\/pruned-done/, "the path survives, with forward slashes");
  assert.match(rows.get(1).reason, /cleared 2026-12-04T12:00:00\.000Z/, "the moment is said");
  assert.match(rows.get(1).reason, /before that: PR reads MERGED/, "the reader's old sentence survives");
  assert.doesNotMatch(rows.get(1).reason, /\\/, "no backslash is written into the record");
  assert.match(rows.get(2).reason, /before that: WAITING ON THE READER/);
});

test("a live job skips its row by THREAD, by RUN ID and by CWD", () => {
  const rows = byId(run().tasks);
  assert.equal(rows.get(4).worktree, "/fixtures/trees/live-thread", "a live thread protects its row");
  assert.equal(rows.get(5).worktree, "/fixtures/trees/live-run", "a running job whose run id the row names protects it");
  assert.equal(rows.get(6).worktree, "/fixtures/trees/live-cwd", "a starting job whose cwd is the tree protects it");
  assert.equal(rows.get(9).worktree, "/fixtures/trees/live-thread-done", "a done row on a live thread is left alone too");
  assert.equal(liveJobForTask({ worktree: "x", runId: "run_5" }, { jobs: LIVE_JOBS })?.how, "run");
  assert.equal(liveJobForTask({ worktree: "/fixtures/trees/live-cwd" }, { jobs: LIVE_JOBS })?.how, "cwd");
});

test("a row whose tree exists is untouched: same object, same fields", () => {
  const input = fixtureTasks();
  const { tasks } = pruneDeadTreeBindings(input, { treeExists, isLive, jobs: LIVE_JOBS });
  assert.equal(tasks[2], input[2], "the kept row is the very object that came in");
  assert.deepEqual(tasks[2], input[2]);
});

test("a row with no worktree, and a gone path whose only job is finished, are handled by their own rule", () => {
  const rows = byId(run().tasks);
  assert.equal(rows.get(7).worktree, null, "a queued row that never had a tree stays as it was");
  assert.equal(rows.get(7).reason, undefined, "and grows no sentence");
  assert.equal(rows.get(8).worktree, null, "a finished job does not protect a dead binding");
});

test("the input list is not edited: the caller's copy keeps its bindings", () => {
  const input = fixtureTasks();
  pruneDeadTreeBindings(input, { treeExists, isLive, jobs: LIVE_JOBS });
  assert.equal(input[0].worktree, "/fixtures/trees/pruned-done", "the read list still names the old path");
});

test("the sentence is capped at the row's own reason cap and keeps the path at its head", () => {
  const previous = "x".repeat(900);
  const line = pruneReasonFor("/gone/tree", { at: new Date("2026-12-04T12:00:00Z"), previous });
  assert.ok(line.length <= PRUNE_REASON_MAX, `capped (${line.length})`);
  assert.ok(line.startsWith("its worktree /gone/tree is gone"), "the path leads");
  assert.equal(PRUNE_REASON_MAX, TASK_REASON_MAX, "the local cap is the queue model's own");
});

test("each assistant's queue file is swept, and only the file that changed is written", () => {
  const first = path.join(tmp, "queue-one.json");
  const second = path.join(tmp, "queue-two.json");
  copyFileSync(FIXTURE, first);
  copyFileSync(FIXTURE_SECOND, second);
  const opts = { read: readQueueFile, write: writeQueueFile, treeExists, isLive, jobs: LIVE_JOBS, at: new Date("2026-12-04T12:00:00Z") };
  const one = pruneQueueFile(first, opts);
  const two = pruneQueueFile(second, opts);
  assert.deepEqual(one.dropped.map((d) => d.id), [1, 2, 8], "the first assistant's queue is swept");
  assert.deepEqual(two.dropped.map((d) => d.id), [1], "the second assistant's queue is swept by the same rule");
  const onDisk = JSON.parse(readFileSync(first, "utf8"));
  assert.equal(onDisk.nextId, 12, "the queue's id counter survives the write");
  assert.equal(onDisk.tasks.find((t) => t.id === 3).worktree, "keep-tree", "the live row is written as it was");
  assert.equal(onDisk.tasks.find((t) => t.id === 1).worktree, null, "the pruned row is on disk without a binding");
  // A second pass finds nothing and writes nothing: the file's mtime is the only observable, so read it back.
  const again = pruneQueueFile(first, opts);
  assert.deepEqual(again.dropped, [], "a swept queue is a quiet pass");
  assert.equal(again.written, false, "and nothing is rewritten");
});

// THE PATH THE PRUNE CLEARS GOES INTO THE ROW'S WALK (queue row 1789). The sentence in `reason` keeps the record for a
// reader; the walk keeps it for a READER OF THE RECORD - the wave lane that has to pin the row to the tree it ran in.
// A row cut before `trees[]` existed had an empty walk, so the prune was the last thing that knew the path and it threw
// it away; eight landed rows then read as rows that named no tree and jammed their wave.
test("a pruned row keeps the path in its walk, and a second sweep appends nothing", () => {
  const gone = (id, extra = {}) => ({ id, title: `row ${id}`, state: "done", worktree: "gone-tree", files: [], threads: [], ...extra });
  // A row with no walk at all gains one entry: the path, the branch its cut recorded, and the reason this write exists.
  const first = pruneDeadTreeBindings([gone(1, { cut: { tree: "gone-tree", branch: "wtgui/gone" } })], { treeExists, isLive, jobs: LIVE_JOBS, at: new Date("2026-12-04T12:00:00Z") });
  assert.equal(first.tasks[0].worktree, null, "the binding is still cleared: a dead path is not the tree the row is IN");
  assert.equal(first.tasks[0].trees.length, 1, "and the tree it RAN in is still named");
  assert.equal(first.tasks[0].trees[0].path, "gone-tree");
  assert.equal(first.tasks[0].trees[0].branch, "wtgui/gone", "the cut's branch travels with the path");
  assert.match(first.tasks[0].trees[0].reason, /the directory is gone; the path is kept in the row's walk/);
  // A row whose walk ALREADY names it gains nothing: the sweep is idempotent, which is what keeps it one write.
  const walked = pruneDeadTreeBindings(
    [gone(2, { trees: [{ path: "gone-tree", branch: "wtgui/gone", kind: "turnover", reason: "the cut", at: "2026-12-01T00:00:00.000Z" }] })],
    { treeExists, isLive, jobs: LIVE_JOBS, at: new Date("2026-12-04T12:00:00Z") },
  );
  assert.deepEqual(walked.tasks[0].trees, [{ path: "gone-tree", branch: "wtgui/gone", kind: "turnover", reason: "the cut", at: "2026-12-01T00:00:00.000Z" }], "one entry, not a second passage");
  // And the row it clears answers the lane read with the tree it ran in, which is the whole point of keeping it.
  assert.equal(rowTreeOf(walked.tasks[0]).path, "gone-tree");
  assert.equal(rowTreeOf(walked.tasks[0]).from, "trees");
});
