// THE NOTICE'S OWN CLOSE (queue row 1387).
//
// A row the collision flow files is a NOTICE, not work: lib/collision-flow.js `queueRowsFor` names the pair's two trees
// and the files they share, recruits no agent and cuts no tree, and its own detail tells the reader to close it when
// its side yields. Closing one writes the same terminal state a landed card writes, so the queue's done count used to
// read an answered notice as delivered work - which is what made row 1378 read DONE with no agent, no tree and no
// price, and what made "194 done" mix two different things.
//
// This file drives the real flow, not a stub: `sweepCollisions` detects the pair and files through `queueRowsFor`,
// `addTask` is the write the panel's `fileCollisionRow` performs (same `carriedKey`, same `notice` argument), the row
// is closed through `setTaskState`, and the count is `queueCounts`. The four cases:
//
//   1. a filed notice closes as a NOTICE: counted in `notice`, absent from `done`, and still so after a write and a
//      read back (the flag lives in the queue file, not in this process);
//   2. a settled pair files no notice at all and leaves an ordinary done row's count exactly as it was;
//   3. a notice filed before the flag existed is read through its own carried key, so the rows already in the store
//      are counted without a migration;
//   4. a page that posts `notice: true` does not get one: the flag is the filing caller's, like the carried key.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { CollisionBook, detectCollisions, filingKey } from "../lib/collisions.js";
import { queueRowsFor, rulingRowsFor, sweepCollisions } from "../lib/collision-flow.js";
import { addTask, pickTask, queueCounts, queueDigest, readQueueFor, setTaskState, writeQueueFor } from "../lib/assistant/queue.js";

const PROJECT = "agent-worktree-gui";
const WORKTREES = `/repos/${PROJECT}/.worktrees`;

const tree = (name, over = {}) => ({
  project: PROJECT,
  path: `${WORKTREES}/${name}`,
  name,
  branch: `wtgui/${name}`,
  parent: "main",
  live: true,
  dirtyFiles: [{ code: "M", path: "lib/shared.js" }],
  untrackedFiles: [],
  commitFiles: [],
  ...over,
});

// Two trees, two owners: the ordinary two-workers-one-file overlap, which files one row into each queue.
const rowsFor = () => [tree("notice-one"), tree("notice-two")];
const ownerOf = (side) => (String(side?.name || "").endsWith("one") ? "assistant-1" : "assistant-2");
const nameOf = (id) => id;

// THE WRITE THE PANEL PERFORMS, against a list in memory: server.js `fileCollisionRow` passes the payload's title,
// detail, files, project and worktree to `assistant.queueMutate`, with `by: "panel"`, the pair's filing key and the
// payload's own `notice` flag. This is that call without a queue file, so the test reads the row the panel would write.
function filingInto(tasks = []) {
  const state = { tasks };
  const filed = [];
  const fileQueue = (payload) => {
    filed.push(payload);
    const out = addTask(state.tasks, payload, {
      by: "panel",
      carriedKey: filingKey("collision", payload.pairKey, payload.assistantId),
      notice: payload.notice === true,
    });
    state.tasks = out.tasks;
    return { taskId: out.task.id };
  };
  return { state, filed, fileQueue };
}

test("a filed notice closes as a notice and never as landed work", async () => {
  const book = new CollisionBook({});
  const { state, filed, fileQueue } = filingInto([]);
  const report = await sweepCollisions({
    rows: rowsFor(),
    book,
    now: Date.parse("2026-12-22T09:00:00.000Z"),
    ownerOf,
    nameOf,
    tasksFor: () => state.tasks,
    fileQueue,
  });

  assert.equal(report.pairs, 1, "the fixture is one pair");
  assert.deepEqual(
    report.filed.map((f) => f.assistantId).sort(),
    ["assistant-1", "assistant-2"],
    "one notice into each owning queue, as the flow files it",
  );
  assert.equal(filed.length, 2, "the payload is the one the panel is handed");
  for (const payload of filed) assert.equal(payload.notice, true, "every filed notice says what it is in its payload");
  assert.equal(state.tasks.length, 2, "two rows were written");
  for (const row of state.tasks) {
    assert.equal(row.notice, true, "the row carries the flag the filing gave it");
    assert.equal(row.state, "queued", "a notice files queued, exactly as a card does");
    assert.match(row.carriedKey, /^collision:[0-9a-f]{10}:assistant-[12]$/, "the filing key names the pair and the queue");
    assert.equal(row.thread, null, "nothing ran it, so it has no thread");
    assert.equal(row.runId, null, "and no run");
  }

  // THE STAND-DOWN its own detail asks for: the side yields and the notice is closed.
  const closed = setTaskState(state.tasks, state.tasks[0].id, "done", { by: "assistant-1", at: new Date("2026-12-22T09:05:00.000Z") });
  assert.equal(closed.changed, true, "the close is a write");
  assert.equal(closed.task.state, "done", "the state machine's terminal word is unchanged");
  assert.equal(closed.task.notice, true, "and the row still knows what it was");

  const counts = queueCounts(closed.tasks);
  assert.equal(counts.notice, 1, "one closed notice");
  assert.equal(counts.done, 0, "and NOT one piece of landed work");
  assert.equal(counts.queued, 1, "the other queue's notice is still open");
  assert.equal(counts.total, 2, "the total is rows, notices included");

  const digest = queueDigest(closed.tasks);
  assert.match(digest[0], /1 queued · 0 running · 0 parked · 0 done · 1 notice closed/, "the header says both kinds apart");

  // IT SURVIVES A RELOAD: the flag is in the queue file, and the read back counts the same row the same way.
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-notice-close-"));
  try {
    writeQueueFor(dir, "assistant-1", closed.tasks);
    const onDisk = JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8"));
    const written = onDisk.tasks.map((t) => Number(t.id) === Number(closed.task.id) ? t : null).find(Boolean);
    assert.equal(written?.notice, true, "the file carries the flag, not only this process");
    assert.deepEqual(queueCounts(readQueueFor(dir, "assistant-1").tasks), counts, "a reload counts it the same way");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a pair git settles files no notice and leaves a work row's count alone", async () => {
  // An ordinary row that landed, already closed before the sweep.
  let tasks = addTask([], { title: "carry the spec onto the turnover branch" }).tasks;
  tasks = setTaskState(tasks, tasks[0].id, "done", { by: "reader", at: new Date("2026-12-22T08:00:00.000Z") }).tasks;
  const before = queueCounts(tasks);
  assert.equal(before.done, 1, "the fixture starts with one landed row");
  assert.equal(before.notice, 0);

  const book = new CollisionBook({});
  const filed = [];
  const report = await sweepCollisions({
    rows: rowsFor(),
    book,
    now: Date.parse("2026-12-22T09:00:00.000Z"),
    ownerOf,
    nameOf,
    tasksFor: () => tasks,
    fileQueue: (payload) => {
      filed.push(payload);
      return { taskId: 99 };
    },
    // git's two answers, one clean direction: B merges onto A without a conflict, so A goes first.
    probeMerge: () => ({ ok: true, at: "2026-12-22T09:00:00.000Z", tips: { a: "aaa1111", b: "bbb2222" }, aFirst: { clean: true }, bFirst: { clean: false }, a: null, b: null, error: null }),
  });

  assert.deepEqual(report.settled.map((s) => s.pick), ["a"], "the sweep settled the pair itself");
  assert.deepEqual(report.filed, [], "a settled pair files nothing");
  assert.deepEqual(filed, [], "so no notice payload is even built");
  assert.deepEqual(queueCounts(tasks), before, "the done row's counts are exactly what they were");
  assert.equal(book.all()[0].ruling.auto, true, "the order is stored on the record, not in a queue");
});

test("a notice filed before the flag existed reads through its carried key", () => {
  // The shape the live store holds (rows 1378 and 1375 are this shape): filed by the panel, closed, no thread, no run,
  // and a `collision:` carried key. There is no `notice` field in the file and the read still has to say what it is.
  const legacy = pickTask({
    id: 1378,
    title: "Collision with 20261221_2232_ASSISTANT-1_panelReplyTextBufferFix: 1 shared file",
    state: "done",
    createdBy: "panel",
    carriedKey: "collision:03fc4e54d0:assistant-3",
    doneAt: "2026-12-22T04:23:26.000Z",
    doneBy: "assistant-3",
    files: ["lib/shared.js"],
    thread: null,
    runId: null,
  });
  assert.equal(legacy.notice, true, "the carried key says it is a notice");
  const counts = queueCounts([legacy]);
  assert.equal(counts.notice, 1);
  assert.equal(counts.done, 0, "so the closed notice is not landed work");

  // A ruled row is a notice too: the panel filed it to say which side goes first, and nobody works it.
  const ruling = rulingRowsFor({ key: "pair", a: { path: "/a", name: "a", branch: "a" }, b: { path: "/b", name: "b", branch: "b" }, ruling: { pick: "a", auto: true, reason: "clean" }, files: ["lib/shared.js"] }, { ownerOf, nameOf, project: PROJECT });
  assert.equal(ruling.length, 1);
  assert.equal(ruling[0].notice, true, "the priority row is a notice, and its own payload says so");
  const notice = queueRowsFor({ key: "pair", a: { path: "/a", name: "a", branch: "a" }, b: { path: "/b", name: "b", branch: "b" }, files: ["lib/shared.js"] }, { ownerOf, nameOf, project: PROJECT });
  assert.equal(notice.length, 1, "the repair pair files one notice");
  assert.equal(notice[0].notice, true, "and the notice payload says what it is");
});

test("a page that posts notice: true does not get one", () => {
  const [row] = addTask([], { title: "a card filed from the page", notice: true }).tasks;
  assert.equal(row.notice, undefined, "the flag is the filing caller's, exactly like the carried key");
  assert.equal(queueCounts([row]).done, 0, "and an open row is not counted as landed work either");
});

test("detection is not changed by the flag: the same pair still keys the same way", () => {
  // The settle, the filing and the version line all read the pair, never the row's flag. This pins that the flag's
  // arrival did not move a key or a count.
  const pairs = detectCollisions(rowsFor());
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].files.includes("lib/shared.js"), true);
  assert.equal(pairs[0].key, detectCollisions(rowsFor())[0].key, "the same two trees key the same pair");
});
