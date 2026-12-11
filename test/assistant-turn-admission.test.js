// One thread, one turn: the admission, not the aftermath.
//
// Queue row 450: runs 8a6e71c4 and 83ff2051 were BOTH panel-assistant-3 turn 56, started 0.2 s apart at
// 05:32:15 and both still streaming. One was a wake, the other a held reply; both went through
// `Assistant.say()`. The check that existed there read `assistantLive()`, which reads the JOB STORE - and
// `jobs.create` does not put the run in that store until it has awaited a session read and a gateway probe
// (the same window lib/assistant.js's `toSends` comment describes). So two callers inside that window both
// read "free" and both started a turn. Two turns on one session duplicate every spawn and every merge they
// take, which is why the refusal has to be at the door: an admission that is refused costs nothing.
//
// What these tests pin:
//   1. two admissions in ONE tick: the second is refused, with `thread_busy` and a sentence a reader can act on;
//   2. two admissions 0.2 s apart, both inside the create window: the same refusal;
//   3. a turn that starts normally AFTER the first one ends - the guard clears, and a guard that never clears
//      would be worse than the defect it fixes.
//
// The stub store models the real window on purpose: `create()` resolves a record only after an await, exactly
// the shape of `Jobs.create` (lib/jobs.js:3729), so a guard placed after that await would fail test 1.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { writeQueueFile } from "../lib/assistant/queue.js";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeRow() {
  return {
    path: "fixtures/test-repo",
    name: "repo",
    branch: "wtgui/test",
    head: "abc1234",
    ahead: 1,
    behind: 0,
    dirty: 0,
    untracked: 0,
    dirtyFiles: [],
    untrackedFiles: [],
    parent: "main",
    parentSha: "abc1234",
    parentSource: "cut",
    verdict: "UNMERGED (1 commit)",
    released: null,
    error: null,
    lastCommit: "2026-11-01T00:00:00Z",
  };
}

// A job store whose timing matches the real one: the record lands only after the create has awaited
// (a session read and a gateway probe, lib/jobs.js:3729 -> the store write near its end).
function stubJobs({ createMs = 40 } = {}) {
  const jobs = [];
  return {
    jobs,
    list: () => jobs,
    firstOfThread: (thread) => jobs.find((j) => j.thread === thread) || null,
    modelFor: () => null,
    create: async (body) => {
      await delay(createMs);
      const job = { id: `job-${jobs.length + 1}`, status: "running", ...body };
      jobs.push(job);
      return job;
    },
  };
}

async function panel(t, { createMs = 40 } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-turn-admission-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(
    assistantFile,
    JSON.stringify({
      version: 2,
      settings: {},
      notes: "",
      rules: [],
      watches: [],
      alerts: [],
      journal: [],
    }),
  );
  await writeFile(path.join(dir, "assistant-charter.md"), "# The long tier\n\nCHARTER-BODY.\n");
  const store = stubJobs({ createMs });
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, charterFile: path.join(dir, "assistant-charter.md") },
    jobs: store,
    getProjects: () => [{ name: "agent-worktree-gui", path: "fixtures/agent-worktree-gui" }],
    getRows: () => [makeRow()],
    onLog: () => {},
  });
  writeQueueFile(assistant.queuePathOf(assistant.assistantRecord()), [{ id: 1, title: "land row 450", state: "queued" }], 2);
  return { assistant, store, dir };
}

test("two admissions in one tick on one thread: the second is refused with a named reason", async (t) => {
  const { assistant, store } = await panel(t, { createMs: 40 });
  const thread = assistant.assistantRecord().threadId;

  const first = assistant.say("wake: the board moved");
  const second = assistant.say("held reply: land the row");

  await assert.rejects(second, (err) => {
    assert.equal(err.code, "thread_busy", "the refusal carries the code the route answers 409 with");
    assert.match(err.message, new RegExp(`${thread} .*turn`), "and names the thread whose turn is already running");
    assert.match(err.message, /nothing was sent/, "and says nothing was sent");
    return true;
  });

  const job = await first;
  assert.equal(store.jobs.length, 1, "one admission became exactly one turn");
  assert.equal(store.jobs[0].id, job.id);
});

test("two admissions 0.2 s apart, inside the create window: the second is still refused", async (t) => {
  const { assistant, store } = await panel(t, { createMs: 400 });
  const thread = assistant.assistantRecord().threadId;

  const first = assistant.say("wake: the board moved");
  await delay(200); // the first turn is created but NOT yet in the store: the real 0.2 s window of row 450.
  await assert.rejects(assistant.say("held reply: land the row"), (err) => {
    assert.equal(err.code, "thread_busy");
    assert.match(err.message, new RegExp(`${thread} .*turn`));
    return true;
  });

  await first;
  assert.equal(store.jobs.length, 1, "the 0.2 s admission did not become a second turn");
});

test("a turn starts normally after the first one ends", async (t) => {
  const { assistant, store } = await panel(t, { createMs: 10 });

  const first = await assistant.say("turn one");
  assert.equal(store.jobs.length, 1);

  // The turn ends: the store settles it, and the panel's job event stream says so (server.js feeds every
  // job event to `assistant.observe`, which is where an assistant's own finished turn is known).
  const done = store.jobs[0];
  done.status = "done";
  done.endedAt = new Date().toISOString();
  assistant.observe({ type: "job", job: done });

  const second = await assistant.say("turn two");
  assert.equal(store.jobs.length, 2, "the next turn starts: the guard cleared");
  assert.notEqual(second.id, first.id);

  // And the guard is honest about the SECOND turn too: a third admission while it streams is refused.
  await assert.rejects(assistant.say("turn three"), (err) => err.code === "thread_busy");
});

test("a wake refused at the door goes back on the queue instead of being lost", async (t) => {
  const { assistant, store } = await panel(t, { createMs: 200 });

  // A turn is being admitted (its create is still in flight) when a wake is flushed.
  const first = assistant.say("the reader's turn");
  assistant.pendingWake.push({ reason: "a watch finished", rule: "quiet", assistantId: assistant.assistantRecord().id, at: Date.now() });
  await assistant.flushWake();

  assert.equal(assistant.pendingWake.length, 1, "the wake was held, not journalled as failed and dropped");
  assert.equal(store.jobs.length, 0, "and it started no second turn");

  const job = await first;
  job.status = "done";
  job.endedAt = new Date().toISOString();
  // The end of the turn is what flushes the held batch (observe -> flushWake, unawaited by design).
  assistant.observe({ type: "job", job });
  await delay(260);
  await assistant.flushWake();

  assert.equal(assistant.pendingWake.length, 0, "the turn's end flushed the held wake");
  assert.equal(store.jobs.length, 2, "and it became a turn of its own");
});

// The claim belongs to ONE turn, not to the thread. `observe` used to delete it for ANY settled job on the
// thread, so a late (or duplicate) settle event for the PREVIOUS turn - delivered after a newer admission had
// already claimed the thread - left the new turn unguarded. The store at 06:02:05 shows the result: job
// 4d890167 (a wake, the [question] turn) started 06:02:05.939 and job 3e0b0016 (a held reply) started
// 06:02:05.982, 43 ms later, both on panel-assistant-r3 and both turn 45. The wake's say() set the claim, the
// previous turn's settle event deleted it, and the held-reply drain's say() then passed the guard.
//
// A release is now the claim's OWN job settling (or the admission's self-heal when that job is no longer live
// in the store). An UNNAMED claim - its create still in flight - outlives every settled event for the same
// reason: no settled event can name it yet.
test("a settle event for a DIFFERENT job on the thread does not release the live claim", async (t) => {
  const { assistant, store } = await panel(t, { createMs: 10 });
  const thread = assistant.assistantRecord().threadId;

  const first = await assistant.say("turn one");
  assert.equal(store.jobs.length, 1);

  // The just-finished PREVIOUS turn's settle event arrives late, after this admission named its claim.
  assistant.observe({
    type: "job",
    job: { id: "job-previous", thread, status: "done", endedAt: new Date().toISOString(), assistant: true },
  });
  assert.equal(
    assistant.turnAdmissions.get(thread)?.jobId,
    String(first.id),
    "the claim still names its own live job: an unrelated settle released nothing",
  );

  await assert.rejects(assistant.say("held reply: land the row"), (err) => {
    assert.equal(err.code, "thread_busy", "an unrelated settle is not a release");
    assert.match(err.message, new RegExp(`${thread} .*turn`), "and the refusal still names the thread");
    assert.match(err.message, /nothing was sent/);
    return true;
  });
  assert.equal(store.jobs.length, 1, "the unrelated settle admitted no second turn");

  // The claim's OWN turn settling IS the release - and only then does the next turn start.
  first.status = "done";
  first.endedAt = new Date().toISOString();
  assistant.observe({ type: "job", job: first });

  const second = await assistant.say("turn two");
  assert.equal(store.jobs.length, 2, "the claim's own job settling permits the next turn");
  assert.notEqual(second.id, first.id);
});

test("an unnamed claim (its create still in flight) survives an unrelated settle event", async (t) => {
  const { assistant, store } = await panel(t, { createMs: 400 });
  const thread = assistant.assistantRecord().threadId;

  const first = assistant.say("a wake at the door");
  await delay(50); // the claim is taken, the create has not resolved: jobId is still null.

  assistant.observe({
    type: "job",
    job: { id: "job-previous", thread, status: "done", endedAt: new Date().toISOString(), assistant: true },
  });

  await assert.rejects(assistant.say("a held reply, 43 ms later"), (err) => {
    assert.equal(err.code, "thread_busy");
    assert.match(err.message, /an admission already in flight/, "the unnamed claim is still the reason");
    assert.match(err.message, /nothing was sent/);
    return true;
  });

  await first;
  assert.equal(store.jobs.length, 1, "one admission, one turn");
});
