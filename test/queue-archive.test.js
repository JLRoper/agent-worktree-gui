// The queue archive: the record of work that CLOSED, kept beside the queue file so the cap cannot erase it.
//
// What this pins, in the order the brief lists it:
//   1. closing 210 rows archives every one with its id, title, closer, clock and reason, while the cap still keeps the
//      live queue at 200 and leaves every OPEN row exactly where it was;
//   2. a row closed twice is archived once, with the first close standing, and a requeue does not erase it;
//   3. a queue file written before the archive existed loads unchanged, and the archive file appears only when a write
//      has something to record;
//   4. an over-cap queue file written before this change still yields every closed row to the archive on the first
//      write, including the rows the READ path had already capped away;
//   5. an archived id is never handed out again, even when a hand-edited queue file has lost its counter.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  addTask,
  archivedTask,
  pickTask,
  queueArchivePathOf,
  readQueueArchive,
  readQueueFile,
  setTaskState,
  writeQueueFile,
} from "../lib/assistant/queue.js";

const stateDir = () => mkdtempSync(path.join(os.tmpdir(), "wtgui-queue-archive-"));
const queueFile = (dir) => path.join(dir, "assistants", "assistant-3", "queue.json");
const CLOSED_AT = "2026-11-02T00:00:00.000Z";

test("closing 210 rows archives every one, and the trim keeps 200 with every open row untouched", async (t) => {
  const dir = stateDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = queueFile(dir);

  let tasks = [];
  const nextId = 216;
  for (let i = 1; i <= 215; i += 1) {
    tasks.push(pickTask({ id: i, title: i <= 210 ? `landed row ${i}` : `open row ${i}`, state: "queued" }));
  }

  // Every close is its own write, which is the door this change archives behind.
  for (let id = 1; id <= 210; id += 1) {
    const closed = setTaskState(tasks, id, "done", { by: "reader", reason: `closed reason ${id}`, at: new Date(CLOSED_AT) });
    assert.equal(closed.changed, true, `#${id} closes`);
    tasks = closed.tasks;
    writeQueueFile(file, tasks, nextId);
  }

  const back = readQueueFile(file);
  assert.equal(back.tasks.length, 200, "the queue is still capped at 200");
  assert.deepEqual(
    back.tasks.filter((row) => row.state !== "done").map((row) => row.id),
    [211, 212, 213, 214, 215],
    "every open row survives the trim, ids and order intact",
  );

  const archive = readQueueArchive(file);
  assert.equal(archive.entries.length, 210, "every closed row is in the archive");
  for (let id = 1; id <= 210; id += 1) {
    const entry = archive.byId.get(id);
    assert.ok(entry, `#${id} is archived`);
    assert.deepEqual(Object.keys(entry).sort(), ["closedAt", "closedBy", "id", "reason", "title"]);
    assert.equal(entry.title, `landed row ${id}`);
    assert.equal(entry.closedBy, "reader");
    assert.equal(entry.closedAt, CLOSED_AT);
    assert.equal(entry.reason, `closed reason ${id}`);
  }

  // The 15 oldest closed rows were trimmed out of the queue, and every one is still named by its id.
  for (let id = 1; id <= 15; id += 1) {
    assert.equal(back.tasks.some((row) => row.id === id), false, `#${id} left the queue`);
    assert.equal(archivedTask(file, id)?.id, id, `#${id} still resolves`);
    assert.equal(archivedTask(file, id)?.reason, `closed reason ${id}`);
  }
  assert.equal(readQueueFile(file).tasks.some((row) => row.id === 1), false);
  assert.deepEqual(readdirSync(path.dirname(file)).sort(), ["queue-archive.json", "queue.json"], "the atomic writes leave no temp file beside the two stores");
});

test("a row closed twice is archived once, and a requeue does not erase the first close", async (t) => {
  const dir = stateDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = queueFile(dir);

  const added = addTask([], { title: "close me" }, { by: "reader", nextId: 1 });
  let tasks = added.tasks;
  const first = setTaskState(tasks, 1, "done", { by: "reader", reason: "landed once", at: new Date(CLOSED_AT) });
  tasks = first.tasks;
  writeQueueFile(file, tasks, added.nextId);

  const again = setTaskState(tasks, 1, "done", { by: "assistant-2", reason: "a second press", at: new Date("2026-11-04T00:00:00.000Z") });
  assert.equal(again.changed, false, "a second close of a done row changes nothing");
  writeQueueFile(file, again.tasks, added.nextId);

  assert.equal(readQueueArchive(file).entries.length, 1, "a second close does not add a second entry");
  assert.equal(archivedTask(file, 1).closedBy, "reader");
  assert.equal(archivedTask(file, 1).reason, "landed once");
  assert.equal(archivedTask(file, 1).closedAt, CLOSED_AT);

  // Reopened and closed again: the archive still holds the first closure, once.
  const reopened = setTaskState(again.tasks, 1, "queued", { by: "reader", reason: "reopened", at: new Date("2026-11-05T00:00:00.000Z") });
  writeQueueFile(file, reopened.tasks, added.nextId);
  const reclosed = setTaskState(reopened.tasks, 1, "done", { by: "reader", reason: "landed twice", at: new Date("2026-11-06T00:00:00.000Z") });
  writeQueueFile(file, reclosed.tasks, added.nextId);
  assert.equal(readQueueArchive(file).entries.length, 1);
  assert.equal(archivedTask(file, 1).reason, "landed once");
});

test("a queue file written before the archive loads unchanged, and the archive is created on demand", async (t) => {
  const dir = stateDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = queueFile(dir);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      nextId: 7,
      tasks: [
        { id: 5, title: "old landed row", state: "done", doneBy: "reader", doneAt: CLOSED_AT, reason: "old close", detail: "kept detail" },
        { id: 6, title: "old open row", state: "queued" },
      ],
    }),
  );

  const before = readQueueFile(file);
  assert.equal(before.found, true);
  assert.equal(before.error, null);
  assert.deepEqual(before.tasks.map((row) => [row.id, row.title, row.state, row.reason]), [
    [5, "old landed row", "done", "old close"],
    [6, "old open row", "queued", ""],
  ]);
  assert.equal(before.tasks[0].detail, "kept detail");
  assert.equal(before.nextId, 7);
  assert.equal(existsSync(queueArchivePathOf(file)), false, "no archive file is created by a read");

  writeQueueFile(file, before.tasks, before.nextId);
  assert.equal(readQueueArchive(file).found, true, "the first write creates the archive");
  assert.deepEqual(readQueueArchive(file).entries.map((entry) => entry.id), [5]);
  assert.equal(archivedTask(file, 5).reason, "old close");
  assert.equal(archivedTask(file, 5).closedBy, "reader");
  assert.equal(archivedTask(file, 6), null, "an open row is not archived");
});

test("an over-cap queue file written before this change still yields every closed row to the archive", async (t) => {
  const dir = stateDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = queueFile(dir);
  mkdirSync(path.dirname(file), { recursive: true });
  const rows = [];
  for (let id = 1; id <= 210; id += 1) {
    rows.push({ id, title: `old landed ${id}`, state: "done", doneBy: "reader", doneAt: CLOSED_AT, reason: `old reason ${id}` });
  }
  for (let id = 211; id <= 215; id += 1) rows.push({ id, title: `old open ${id}`, state: "queued" });
  writeFileSync(file, JSON.stringify({ version: 1, nextId: 216, tasks: rows }));

  const before = readQueueFile(file);
  assert.equal(before.tasks.length, 200, "the read path applies the cap, as it always did");
  writeQueueFile(file, before.tasks, before.nextId);

  const archive = readQueueArchive(file);
  assert.equal(archive.entries.length, 210, "the archive holds the rows the read had already dropped");
  assert.equal(archive.byId.get(1).reason, "old reason 1");
  assert.equal(archive.byId.get(15).title, "old landed 15");
  assert.equal(archivedTask(file, 1)?.id, 1);
});

test("an archived id is never handed out again, even from a queue file whose counter was hand-edited", async (t) => {
  const dir = stateDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = queueFile(dir);

  const rows = [100, 101, 102].map((id) => pickTask({ id, title: `closed ${id}`, state: "done", doneBy: "reader", doneAt: CLOSED_AT, reason: `r ${id}` }));
  rows.push(pickTask({ id: 3, title: "still open", state: "queued" }));
  writeQueueFile(file, rows, 1);
  assert.equal(readQueueArchive(file).entries.length, 3);

  // A hand-edit that drops the counter: the queue no longer holds the closed rows, so only the archive knows their ids.
  writeFileSync(file, JSON.stringify({ version: 1, tasks: [pickTask({ id: 3, title: "still open", state: "queued" })] }));
  const reread = readQueueFile(file);
  writeQueueFile(file, reread.tasks, 1);
  assert.equal(readQueueFile(file).nextId, 103, "the next id is above every archived id, not above the live rows alone");

  const added = addTask(readQueueFile(file).tasks, { title: "new work" }, { by: "reader", nextId: readQueueFile(file).nextId });
  assert.equal(added.task.id, 103);
  assert.equal(archivedTask(file, 103), null);
  assert.equal(readFileSync(file, "utf8").includes("queue-archive"), false, "the queue file does not carry the archive");
});
