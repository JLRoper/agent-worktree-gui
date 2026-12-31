// THE IDLE NUDGE AT ITS DOOR (lib/assistant.js `sendIdleDirective`), and the parked card's file (`fileParkedCard`).
//
// test/idle-queue.test.js is the DECISION's contract: which assistant is idle, what the words say, and which rows
// are offered instead of pinged. This file is the DELIVERY's:
//
//   1. the directive leaves through the Director's own door - one `say` on the target's thread, stamped
//      `assistant-message` with the sender's name, which is the `[Director -> you]` chip the reader already reads;
//   2. a live turn of that assistant is REFUSED (`assistant-live`): a watcher never opens a second run on a working
//      thread, whatever its clock says;
//   3. the same episode twice is REFUSED (`directive-sent`), so a replay between the watchdog's read and its write
//      cannot become a second turn;
//   4. a line carrying an @-mention is REFUSED, because the hard rule about people is not a caller's to keep;
//   5. the parked card is filed at level `alert` on Assistant #1's page, with the row, the blocker and the age as
//      evidence, the three actions as choices - and it WAKES NOBODY, whatever any rule level says.
//
// The assistant is driven directly with `say` captured: there is no gateway here and none is needed, because what is
// under test is the door, not the turn.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { PRIMARY_ASSISTANT, threadFor } from "../lib/assistants.js";
import { idleQueueSweep } from "../lib/idle-queue.js";
import { sweepIdleQueues } from "../lib/panel-watch.js";

const T0 = Date.parse("2026-12-31T10:00:00.000Z");
const MINUTE = 60_000;
const THREE = [
  { id: "assistant-1", name: "Assistant #1", threadId: ASSISTANT_THREAD, rules: [] },
  { id: "assistant-2", name: "Assistant #2", threadId: threadFor("assistant-2"), rules: [] },
  { id: "assistant-3", name: "Assistant #3", threadId: threadFor("assistant-3"), rules: [] },
];
const row = (id, patch = {}) => ({ id, title: `row ${id}`, state: "queued", createdAt: "2026-12-31T08:00:00.000Z", ...patch });

async function panel(t, { jobs = [], queues = {} } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-idle-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  await writeFile(path.join(dir, "assistants.json"), JSON.stringify({ version: 1, assistants: THREE }));
  for (const [id, tasks] of Object.entries(queues)) {
    const file = path.join(dir, "assistants", id, "queue.json");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ version: 1, nextId: 900, tasks }));
  }
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: {
      list: () => jobs,
      get: (id) => jobs.find((j) => j.id === id) || null,
      firstOfThread: (thread) => jobs.find((j) => j.thread === thread) || null,
    },
    getProjects: () => [],
    onLog: () => {},
  });
  const said = [];
  assistant.say = async (text, opts = {}) => {
    said.push({ text, opts });
    return { id: "turn-from-the-director-door" };
  };
  const ownerOf = (job) => assistant.sentryOwnerOf(job);
  return { assistant, said, ownerOf, dir };
}

test("the nudge leaves through the Director's own door: one turn, on the idle assistant's thread", async (t) => {
  const { assistant, said } = await panel(t, { queues: { "assistant-3": [row(1781)] } });
  const out = await assistant.sendIdleDirective("assistant-3", {
    text: "[Director -> you] assistant-3 has had nothing of its own running for 14 min and 1 row is queued: #1781 row 1781.",
    rows: [{ id: 1781 }],
    episode: "assistant-3|1781|1",
    reason: "idle 14 min with 1 row queued",
  });

  assert.equal(said.length, 1, "one turn, never two");
  assert.equal(said[0].opts.assistantId, "assistant-3", "the turn is on the assistant the nudge names");
  assert.match(said[0].text, /^\[Director -> you\] /);
  assert.equal(said[0].opts.origin.kind, "assistant-message", "the same origin a MESSAGE line writes");
  assert.equal(said[0].opts.origin.name, "Director", "so the chip reads as the Director's");
  assert.match(said[0].opts.display, /^watch: idle queue - 1 row\(s\) queued$/);
  assert.equal(out.job.id, "turn-from-the-director-door");
  assert.ok(
    assistant.journal.some((l) => l.kind === "idlequeue" && /the idle nudge was sent to Assistant #3/.test(l.text || "")),
    "and the journal keeps who was nudged",
  );
});

test("a live turn of that assistant is refused: a watcher never opens a second run", async (t) => {
  const live = [{ id: "r1", status: "running", thread: threadFor("assistant-3"), startedAt: new Date(T0 - MINUTE).toISOString() }];
  const { assistant, said } = await panel(t, { jobs: live, queues: { "assistant-3": [row(1781)] } });
  await assert.rejects(
    () => assistant.sendIdleDirective("assistant-3", { text: "[Director -> you] hello", episode: "e1" }),
    (err) => err.code === "assistant-live" && /has a live turn/.test(err.message),
  );
  assert.equal(said.length, 0, "nothing was sent");
});

test("the same episode twice is refused, and an @-mention is refused", async (t) => {
  const { assistant, said } = await panel(t, { queues: { "assistant-3": [row(1781)] } });
  const episode = "assistant-3|1781|1";
  await assistant.sendIdleDirective("assistant-3", { text: "[Director -> you] one", episode });
  await assert.rejects(
    () => assistant.sendIdleDirective("assistant-3", { text: "[Director -> you] one again", episode }),
    (err) => err.code === "directive-sent",
  );
  assert.equal(said.length, 1, "the replay never became a turn");

  await assert.rejects(
    () => assistant.sendIdleDirective("assistant-3", { text: "[Director -> you] ask @someone about row 5", episode: "e2" }),
    (err) => err.code === "directive-mention",
  );
  assert.equal(said.length, 1, "and a mention never left the panel");
});

test("the parked card is filed at alert level on Assistant #1's page and wakes nobody", async (t) => {
  const { assistant } = await panel(t, { queues: { "assistant-3": [row(1781)] } });
  // The card the decision built, verbatim: the door files it, it does not rewrite it.
  const seeded = sweepIdleQueues({ queues: [{ assistantId: "assistant-7", tasks: [{ id: 42, title: "publish the branch", state: "parked", reason: "parked on permission rw_7c1aa for the push", createdAt: "2026-12-31T06:00:00.000Z" }] }], jobs: [], state: null, now: T0 });
  assert.ok(seeded.card);
  const filed = assistant.fileParkedCard(seeded.card);
  assert.equal(filed.changed, true);

  const card = filed.card;
  assert.equal(card.rule, "idlequeue");
  assert.equal(card.level, "alert", "drawn, counted, and starting nothing");
  assert.equal(card.assistantId, PRIMARY_ASSISTANT, "the reader's page is where a parked row is offered");
  assert.deepEqual(card.choices.map((c) => c.value), ["leave parked", "unpark", "drop"]);
  assert.deepEqual(
    card.evidence.map((e) => e.label),
    ["#42"],
    "one chip per row",
  );
  assert.match(card.evidence[0].value, /publish the branch - permission rw_7c1aa, 4h 0m/);
  assert.match(card.title, /1 row parked on a person or a permission/);

  // NOBODY IS WOKEN. Not the owner, not #1: a parked row is the reader's, and a wake here is the ping the hero rule
  // forbids. The wake queue is the board's own record of what would start a turn.
  assert.equal(assistant.pendingWake.length, 0, "nothing was queued to wake");
  assert.equal(assistant.wakes.length, 0, "and no sweep budget was spent");

  // The same set again is the same card, not a second one.
  const again = assistant.fileParkedCard(seeded.card);
  assert.equal(again.changed, false);
  assert.equal(again.card.id, card.id, "one open card per parked set");
  assert.equal(assistant.state().alerts.filter((a) => a.rule === "idlequeue").length, 1);
});

test("the whole chain: the sweep's directive reaches the door once, and the next pass says nothing", async (t) => {
  const { assistant, said, ownerOf } = await panel(t, { queues: { "assistant-3": [row(1781)] } });
  const queues = [{ assistantId: "assistant-3", tasks: [row(1781)] }];
  const jobs = [];
  const seed = sweepIdleQueues({ queues, jobs, state: null, now: T0, ownerOf });
  const pass = sweepIdleQueues({ queues, jobs, state: seed.state, now: T0 + 12 * MINUTE, ownerOf });
  assert.equal(pass.directives.length, 1);

  for (const d of pass.directives) {
    await assistant.sendIdleDirective(d.assistantId, { text: d.text, rows: d.rows, episode: d.key, reason: `idle ${d.idleMinutes} min` });
  }
  assert.equal(said.length, 1, "the sweep's one directive is the one turn");

  const next = sweepIdleQueues({ queues, jobs, state: pass.state, now: T0 + 22 * MINUTE, ownerOf });
  assert.equal(next.directives.length, 0, "and the pass after it is silent for the same set");
  assert.equal(said.length, 1);
});

test("idleQueueSweep is the same decision the watchdog takes, and the door refuses nothing it produces", async (t) => {
  const { assistant, said } = await panel(t, { queues: { "assistant-3": [row(1781)] } });
  const queues = [{ assistantId: "assistant-3", tasks: [row(1781)] }];
  const pass = idleQueueSweep({ queues, jobs: [], state: { idle: { "assistant-3": { since: T0 - 30 * MINUTE, key: null } } }, now: T0, nameOf: () => "Assistant #3" });
  assert.equal(pass.directives.length, 1);
  assert.match(pass.directives[0].text, /Assistant #3 has had nothing of its own running for 30 min/);
  const out = await assistant.sendIdleDirective(pass.directives[0].assistantId, {
    text: pass.directives[0].text,
    rows: pass.directives[0].rows,
    episode: pass.directives[0].key,
  });
  assert.equal(out.ok, true);
  assert.equal(said.length, 1);
});
