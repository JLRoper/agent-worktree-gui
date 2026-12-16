// A REFUSED ROW ID MUST SAY WHERE THAT NUMBER REALLY LIVES (queue row 1120).
//
// Queue ids are per assistant by design: assistant-1's #1111, assistant-2's #1111 and assistant-3's #1111 are three
// different rows, and an id on a line names a row in the queue of the assistant carrying it out. What went wrong on
// 2026-12-15 is that a missing-row refusal never said so. Assistant #2 read "no task #1111 in Assistant #2's queue"
// as proof that the ids collided, adopted "always SPAWN keyless and link the row by hand", and its keyless cut ran
// (job 72c717b2) beside row #1111 still reading thread null - a queued row and a live worker with no tie.
//
// The four answers this file pins, in the row's own order:
//
//   1. an id this queue has no row for, and ANOTHER queue carries, names that assistant by name and both ways
//      forward - file your own row first, or write the qualified spelling ROW <assistant>#<id>;
//   2. an id NO queue carries says so plainly, so the reader stops hunting a collision that is not there;
//   3. the done, parked and already-carried refusals keep their own sentences, unchanged;
//   4. ROW <assistant>#<id> still resolves - onto this assistant's row, and another assistant's is still refused by
//      name rather than taken.
//
// Plus the read-only promise: a refused id writes neither queue file, byte for byte.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { readQueueFile } from "../lib/assistant/queue.js";
import { readSpawnLine } from "../lib/spawn-line.js";

// One panel over a temp state directory with three assistants. Nothing is started: no gateway, no sentry clock.
function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-row-owner-"));
  const config = { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir };
  writeFileSync(config.assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const assistant = new Assistant({
    config,
    jobs,
    getProjects: () => [],
    getRows: () => [],
    getChildren: () => ({}),
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  // #1 is the assistant writing the line; #2 and #3 number their own queues from 1..
  const second = assistant.createAssistant({ name: "Reviewer" }).created;
  const third = assistant.createAssistant({ name: "Builder" }).created;
  const fileOf = (id) => assistant.queuePathOf(assistant.assistantRecord(id));
  return { dir, assistant, jobs, second, third, fileOf };
}

// A live run as the store holds one, the shape the row check reads.
function standRun(p, { id, thread, status = "running", assistantId = "assistant-1" }) {
  p.jobs.jobs.set(id, { id, thread, status, runId: null, cwd: p.dir, prompt: "a run standing in a tree", lines: [], origin: { kind: "assistant-spawn" }, assistantId });
}

test("a refused id that another queue carries names that assistant and both ways forward", (t) => {
  const p = fixture(t);
  // #1 files its own row #1. #2 numbers independently and reaches #3, so #3 is a number #1 has never used.
  p.assistant.queueMutate("assistant-1", "add", { title: "the row this assistant filed" });
  p.assistant.queueMutate("assistant-2", "add", { title: "reviewer's first row" });
  p.assistant.queueMutate("assistant-2", "add", { title: "reviewer's second row" });
  const foreign = p.assistant.queueMutate("assistant-2", "add", { title: "Retire the server-app plan checks" }).task;
  assert.equal(foreign.id, 3, "the row #1 is refused is really carried by Reviewer");

  const mine = readFileSync(p.fileOf("assistant-1"), "utf8");
  const theirs = readFileSync(p.fileOf("assistant-2"), "utf8");

  // The three doors a turn reaches a row through: edit, note and state. Each one used to answer the bare
  // "no task #3 in Assistant #1's queue", which reads as a collision rather than as "the number is Reviewer's".
  const doors = [
    ["edit", { id: foreign.id, title: "a title this queue may not write" }],
    ["note", { id: foreign.id, reason: "a note this queue may not write" }],
    ["state", { id: foreign.id, state: "running" }],
  ];
  for (const [action, payload] of doors) {
    const out = p.assistant.queueMutate("assistant-1", action, payload);
    assert.equal(out.ok, false, `${action} refuses a row this queue does not carry`);
    assert.match(out.error, /no task #3 in Assistant #1's queue/, `${action} still names the asking queue`);
    assert.match(out.error, /Reviewer carries #3 in its own queue/, `${action} names the assistant that holds the number`);
    assert.match(out.error, /ROW assistant-2#3/, `${action} gives the qualified spelling that says which queue it means`);
    assert.match(out.error, /file your own row first/, `${action} names the first way forward`);
    assert.doesNotMatch(out.error, /in any queue/, `${action} must not claim the number is nowhere: it is Reviewer's`);
    assert.doesNotMatch(out.error, /collision/, `${action} must not put the word collision in the reader's head`);
  }

  assert.equal(readFileSync(p.fileOf("assistant-1"), "utf8"), mine, "a refusal writes nothing to the asking queue");
  assert.equal(readFileSync(p.fileOf("assistant-2"), "utf8"), theirs, "and nothing to the queue whose row it names");
});

test("an id no queue carries says so plainly instead of sounding like a collision", (t) => {
  const p = fixture(t);
  p.assistant.queueMutate("assistant-1", "add", { title: "the only row here" });
  p.assistant.queueMutate("assistant-2", "add", { title: "reviewer's first row" });
  const before = readFileSync(p.fileOf("assistant-1"), "utf8");

  for (const [action, payload] of [
    ["edit", { id: 99, title: "nothing to edit" }],
    ["note", { id: 99, reason: "nothing to note" }],
    ["state", { id: 99, state: "done" }],
  ]) {
    const out = p.assistant.queueMutate("assistant-1", action, payload);
    assert.equal(out.ok, false);
    assert.match(out.error, /no task #99 in any queue/, `${action} says no queue carries the number`);
    assert.match(out.error, /no collision to resolve/, `${action} says there is nothing to resolve`);
    assert.doesNotMatch(out.error, /'s queue -/, `${action} names no owner, because there is none`);
  }
  assert.equal(readFileSync(p.fileOf("assistant-1"), "utf8"), before, "the queue is untouched");
});

test("the done, parked and already-carried refusals keep their own sentences", (t) => {
  const p = fixture(t);
  const rec = p.assistant.assistantRecord("assistant-1");
  const done = p.assistant.queueMutate("assistant-1", "add", { title: "already finished" }).task;
  p.assistant.queueMutate("assistant-1", "state", { id: done.id, state: "done", reason: "landed" });
  const parked = p.assistant.queueMutate("assistant-1", "add", { title: "held for the deploy" }).task;
  p.assistant.queueMutate("assistant-1", "state", { id: parked.id, state: "parked", reason: "waiting on the deploy" });
  const carried = p.assistant.queueMutate("assistant-1", "add", { title: "a row a worker has", thread: "t-live" }).task;
  p.assistant.queueMutate("assistant-1", "state", { id: carried.id, state: "running" });
  standRun(p, { id: "job-4242", thread: "t-live" });

  const finished = p.assistant.taskRowCheck(rec, done.id);
  assert.equal(finished.code, "task-done");
  assert.match(finished.reason, /is done \(already finished\)/);
  assert.match(finished.reason, /a finished task is not started again/);
  assert.match(finished.remedy, /requeue it first/);

  const held = p.assistant.taskRowCheck(rec, parked.id);
  assert.equal(held.code, "task-parked");
  assert.match(held.reason, /is parked \(waiting on the deploy\)/);
  assert.match(held.reason, /a park is a hold, and a SPAWN is not the thing that releases it/);
  assert.match(held.remedy, /unpark it first/);

  const live = p.assistant.taskRowCheck(rec, carried.id);
  assert.equal(live.code, "task-live");
  assert.match(live.reason, /already has a live run \(job job-4242 on thread t-live, running\)/);
  assert.match(live.remedy, /wait for job job-4242 on thread t-live to end, or steer it/);

  for (const [name, check] of [["done", finished], ["parked", held], ["live", live]]) {
    assert.doesNotMatch(check.reason, /in any queue/, `${name} keeps its own sentence, not the missing-row one`);
    assert.doesNotMatch(check.reason, /collision/, `${name} is a state refusal, not a queue question`);
  }
});

test("ROW <assistant>#<id> still resolves, and another assistant's is still refused by name", (t) => {
  const p = fixture(t);
  const rec = p.assistant.assistantRecord("assistant-1");
  const mine = p.assistant.queueMutate("assistant-1", "add", { title: "the row this assistant filed" }).task;
  p.assistant.queueMutate("assistant-2", "add", { title: "reviewer's first row" });
  p.assistant.queueMutate("assistant-2", "add", { title: "reviewer's second row" });
  const foreign = p.assistant.queueMutate("assistant-2", "add", { title: "reviewer's #3" }).task;
  assert.equal(mine.id, 1);
  assert.equal(foreign.id, 3);

  // The grammar reads the qualified spelling and keeps which queue the number was said to belong to.
  const own = readSpawnLine(`SPAWN KIND research ROW assistant-1#${mine.id} demo | write the docs`);
  assert.equal(own.ok, true);
  assert.equal(own.spec.rowId, mine.id, "the id is the row the line answers");
  assert.equal(own.spec.taskId, null, "a ROW token links the row without making it the campaign key");
  assert.equal(own.spec.rowAssistant, "assistant-1", "the assistant the row was written as");

  // On the queue that carries it, the qualified spelling resolves to that row and the row check allows the cut.
  assert.equal(p.assistant.taskRowCheck(rec, mine.id, { rowToken: true, rowAssistant: "assistant-1" }), null);

  // Written as another assistant's row, it is refused by name - the qualified spelling says which queue, it does not
  // borrow a row from one.
  const other = readSpawnLine(`SPAWN KIND research ROW assistant-2#${foreign.id} demo | work the reviewer's row`);
  assert.equal(other.ok, true);
  assert.equal(other.spec.rowAssistant, "assistant-2");
  const refused = p.assistant.taskRowCheck(rec, foreign.id, { rowToken: true, rowAssistant: "assistant-2" });
  assert.equal(refused.code, "task-foreign");
  assert.match(refused.reason, /ROW #3 is written as Reviewer's row, and this line is carried out by Assistant #1/);
  assert.match(refused.reason, /Reviewer's #3 names the tree/);

  // A bare ROW token on a number no queue carries still refuses as a missing row, and the short form still names the
  // filing that fixes it.
  const nowhere = readSpawnLine("SPAWN KIND research ROW 99 demo | a row nobody filed");
  assert.equal(nowhere.ok, true, "the grammar reads it; the row check is what refuses it");
  const missing = p.assistant.taskRowCheck(rec, 99, { rowToken: true });
  assert.equal(missing.code, "task-missing");
  assert.match(missing.reason, /no task #99/);
  assert.match(missing.remedy, /file the row first/);
});
