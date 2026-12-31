// THE IDLE QUEUE, driven directly: no panel, no HTTP, no clock of its own (lib/idle-queue.js).
//
// What this file is the contract for, in the order the reader asked for it:
//
//   1. AN IDLE ASSISTANT WITH ONE QUEUED ROW FIRES EXACTLY ONE DIRECTIVE, and none again until its queued set
//      changes. Without the per-episode debounce a ten-minute watchdog is a metronome: one nudge every pass,
//      forever, on a queue the assistant has not been woken to read yet.
//   2. AN ASSISTANT WITH A LIVE RUN FIRES NONE. A live run is the clock as well as the answer: it ends the episode,
//      so the next idle stretch starts from the last sighting and a fresh nudge is owed once that stretch is long
//      enough.
//   3. AN ASSISTANT WHOSE ONLY OPEN ROWS ARE PARKED FIRES NONE, and produces ONE aggregate card instead: each row,
//      what it waits on, and how long it has waited, with the three actions (leave parked / unpark / drop).
//   4. A ROW PARKED ON A PERMISSION `rw_...` PRODUCES NO TICKET, NO COMMENT AND NO MENTION ANYWHERE. The proof is
//      the empty match: the whole payload is serialized and searched for an @-mention, for jira, for github and for
//      the word comment, and each search comes back empty.
//   5. A park nothing can classify is a PERSON, because the safe error is silence: a park wrongly called a person
//      costs one card the reader can ignore, and a park wrongly called a row costs a person a machine's attention.
//   6. THE RUN TRIGGERS ARE UNTOUCHED. The long-run line still fires in the same pass, the reported set is the same
//      document, and the idle books ride beside it without consuming or reordering it.
//
// And the house rules for the words: no em dash, no en dash, and the directive is a NUDGE that names the lane check
// and the one-worker-per-tree check rather than starting anything.
import assert from "node:assert/strict";
import test from "node:test";
import {
  IDLE_QUEUE_MINUTES,
  OFFER_ACTIONS,
  QUEUED_STATE,
  carriesMention,
  classifyPark,
  directiveText,
  idleQueueSweep,
  parkedCard,
  queuedRows,
  waitedText,
} from "../lib/idle-queue.js";
import { LONG_RUN_MINUTES_DEFAULT, sweepBoard, sweepIdleQueues } from "../lib/panel-watch.js";

const T0 = Date.parse("2026-12-31T10:00:00.000Z");
const MINUTE = 60_000;
const DASHES = /[\u2013\u2014]/;
const MENTION = /(^|\s)@[A-Za-z0-9][A-Za-z0-9._-]*/;
const TICKETING = /\b(?:jira|github|gitlab|bitbucket|comment|mentions?|ticket (?:was|created|filed)|filed a ticket)\b/i;

/** One assistant's queue, in the shape the panel's unscoped read serves it. */
const queueOf = (assistantId, tasks) => ({ assistantId, tasks });
const row = (id, patch = {}) => ({ id, title: `row ${id}`, state: QUEUED_STATE, createdAt: "2026-12-31T08:00:00.000Z", ...patch });
const liveRun = (id, patch = {}) => ({ id, status: "running", thread: "wtgui-thread", startedAt: "2026-12-31T09:50:00.000Z", ...patch });

/** The board's owner resolver, as the watchdog reads it: run id -> assistant id. */
const ownerMap = (map) => (job) => map[String(job?.id)] ?? null;

test("the window is ten minutes, named once", () => {
  assert.equal(IDLE_QUEUE_MINUTES, 10);
});

test("an idle assistant with one queued row fires EXACTLY ONE directive, and none again until the set changes", () => {
  const queues = [queueOf("assistant-3", [row(1781)])];
  // The first pass only SEEDS the clock: an assistant first seen idle counts its window from that sighting, so the
  // very first pass can never nudge a queue that was already full when the watchdog started.
  const seed = sweepIdleQueues({ queues, jobs: [], state: null, now: T0 });
  assert.equal(seed.directives.length, 0, "a first sighting is not ten minutes of idleness");

  const due = sweepIdleQueues({ queues, jobs: [], state: seed.state, now: T0 + 11 * MINUTE });
  assert.equal(due.directives.length, 1, "one assistant past the window with one queued row is one directive");
  const d = due.directives[0];
  assert.equal(d.assistantId, "assistant-3");
  assert.deepEqual(d.rows, [{ id: 1781, title: "row 1781" }]);
  assert.equal(d.idleMinutes, 11);
  assert.match(d.text, /^\[Director -> you\] assistant-3 has had nothing of its own running for 11 min/);
  assert.match(d.text, /#1781 row 1781/);
  assert.match(d.text, /This is a nudge, not a start/, "the line says it started nothing");
  assert.match(d.text, /lane check/, "the assistant still owes the lane check");
  assert.match(d.text, /one-worker-per-tree/, "and the one-worker rule");

  // SAME SET, NEXT PASS: nothing. This is the metronome the debounce exists to stop.
  const again = sweepIdleQueues({ queues, jobs: [], state: due.state, now: T0 + 12 * MINUTE });
  assert.equal(again.directives.length, 0, "one directive per idle episode and queued set");
  assert.ok(
    again.skipped.some((s) => s.assistantId === "assistant-3" && /already went out/.test(s.why)),
    "and the pass says why it stayed quiet",
  );

  // A SET CHANGE IS NEWS: a second row appeared, so the assistant is nudged again on the next pass.
  const changed = sweepIdleQueues({ queues: [queueOf("assistant-3", [row(1781), row(1788)])], jobs: [], state: again.state, now: T0 + 13 * MINUTE });
  assert.equal(changed.directives.length, 1, "a changed queued set is a new directive");
  assert.deepEqual(changed.directives[0].rows.map((r) => r.id), [1781, 1788]);

  assert.doesNotMatch(d.text, DASHES, "no em or en dash in the directive");
  assert.doesNotMatch(d.text, MENTION, "and no @-mention");
});

test("parked, ready and done rows are not queued work", () => {
  const queues = [
    queueOf("assistant-2", [
      row(10, { state: "parked", reason: "waiting on the reader" }),
      row(11, { state: "ready" }),
      row(12, { state: "done" }),
    ]),
  ];
  const seeded = sweepIdleQueues({ queues, jobs: [], state: null, now: T0 });
  const later = sweepIdleQueues({ queues, jobs: [], state: seeded.state, now: T0 + 60 * MINUTE });
  assert.equal(later.directives.length, 0, "no queued row, no nudge");
  assert.equal(queuedRows(queues[0].tasks).length, 0);
});

test("an assistant with a live run of its own fires none, and the run ends the episode", () => {
  const queues = [queueOf("assistant-3", [row(1781)])];
  const jobs = [liveRun("r1")];
  const owners = ownerMap({ r1: "assistant-3" });

  const seeded = sweepIdleQueues({ queues, jobs, state: null, now: T0, ownerOf: owners });
  assert.equal(seeded.directives.length, 0, "a board with a worker going has not gone quiet");
  assert.ok(seeded.skipped.some((s) => s.why === "a live run of its own"));
  assert.equal(seeded.state.idle["assistant-3"].since, T0, "the sighting of the run is the start of the next clock");

  // Five minutes later the run is gone, and the window runs from the LAST SIGHTING of it - not from this pass.
  const justAfter = sweepIdleQueues({ queues, jobs: [], state: seeded.state, now: T0 + 5 * MINUTE, ownerOf: owners });
  assert.equal(justAfter.directives.length, 0, "the window is counted from the last time the run was seen live");
  assert.equal(justAfter.state.idle["assistant-3"].since, T0, "and that sighting is the one the book kept");

  const due = sweepIdleQueues({ queues, jobs: [], state: justAfter.state, now: T0 + 11 * MINUTE, ownerOf: owners });
  assert.equal(due.directives.length, 1, "the episode that follows a run is a fresh nudge");
  assert.equal(due.directives[0].idleMinutes, 11);
});

test("a run owned by ANOTHER assistant does not make this one busy", () => {
  const queues = [queueOf("assistant-3", [row(1781)]), queueOf("assistant-9", [])];
  const jobs = [liveRun("r1")];
  const owners = ownerMap({ r1: "assistant-9" });
  const seeded = sweepIdleQueues({ queues, jobs, state: null, now: T0, ownerOf: owners });
  const due = sweepIdleQueues({ queues, jobs, state: seeded.state, now: T0 + 11 * MINUTE, ownerOf: owners });
  assert.equal(due.directives.length, 1, "another assistant's run is not this assistant's clock");
  assert.equal(due.directives[0].assistantId, "assistant-3");
});

test("an assistant whose only open rows are parked fires none AND produces one aggregate card with row, blocker and age", () => {
  const queues = [
    queueOf("assistant-7", [
      { id: 42, title: "wait for the permissions box", state: "parked", reason: "parked on permission rw_9f2c1 for the push", createdAt: "2026-12-31T06:30:00.000Z" },
      { id: 43, title: "ask a human", state: "parked", reason: "held until a person says the wording is right", createdAt: "2026-12-30T22:00:00.000Z" },
    ]),
  ];
  const pass = sweepIdleQueues({ queues, jobs: [], state: null, now: T0 });
  assert.equal(pass.directives.length, 0, "a park is not queued work, so there is nothing to nudge");

  const card = pass.card;
  assert.ok(card, "the parked rows are offered instead of pinged");
  assert.equal(card.kind, "clarify");
  assert.deepEqual(card.actions, OFFER_ACTIONS);
  assert.equal(card.rows.length, 2);

  const permission = card.rows.find((r) => r.id === 42);
  assert.equal(permission.assistantId, "assistant-7");
  assert.equal(permission.blocker.kind, "permission");
  assert.equal(permission.blocker.label, "permission rw_9f2c1", "what it waits on");
  assert.equal(permission.waitedMinutes, 210, "and how long it has waited, measured from its own createdAt");
  assert.equal(permission.waited, "3h 30m");

  const person = card.rows.find((r) => r.id === 43);
  assert.equal(person.blocker.kind, "person");
  assert.equal(person.blocker.label, "a person", "the person class never echoes a name");
  assert.equal(person.waited, "12h 0m");

  assert.match(card.prompt, /#42 \(assistant-7\) wait for the permissions box - parked on permission rw_9f2c1 for 3h 30m/);
  assert.match(card.prompt, /Leave it parked, unpark it to queued, or drop it|Leave them parked/);
  assert.equal(card.choices.length, 3);
  assert.deepEqual(card.choices.map((c) => c.value), OFFER_ACTIONS);
  assert.deepEqual(card.choices.find((c) => c.value === "unpark").write, { action: "state", state: "queued" });
  assert.equal(card.choices.find((c) => c.value === "drop").destructive, true);

  // ONE OFFER PER SET. The next pass with the same parks offers nothing new.
  const again = sweepIdleQueues({ queues, jobs: [], state: pass.state, now: T0 + 10 * MINUTE });
  assert.equal(again.card, null, "the same parked set is offered once");

  // AND A NEW PARK IS A NEW CARD.
  const grown = sweepIdleQueues({
    queues: [queueOf("assistant-7", [...queues[0].tasks, { id: 44, title: "one more", state: "parked", reason: "waiting on the reader", createdAt: "2026-12-31T09:00:00.000Z" }])],
    jobs: [],
    state: again.state,
    now: T0 + 20 * MINUTE,
  });
  assert.ok(grown.card, "a changed parked set is a new offer");
  assert.equal(grown.card.rows.length, 3);

  assert.doesNotMatch(card.prompt, DASHES, "no em or en dash in the card");
});

test("a row parked on permission rw_... produces no ticket, no comment and no mention anywhere", () => {
  // The queued row seeds the clock on the first pass; the parked row joins on the second, which is the pass that
  // must produce BOTH the nudge (for the row that can start) and the card (for the row nothing may touch).
  const queuedOnly = [queueOf("assistant-3", [row(1781)])];
  const withParked = [
    ...queuedOnly,
    queueOf("assistant-7", [
      { id: 42, title: "publish the branch", state: "parked", reason: "parked on permission rw_7c1aa for the push", createdAt: "2026-12-31T06:00:00.000Z" },
    ]),
  ];
  const seed = sweepIdleQueues({ queues: queuedOnly, jobs: [], state: null, now: T0 });
  assert.equal(seed.card, null, "nothing parked yet, so nothing to offer");
  const pass = sweepIdleQueues({ queues: withParked, jobs: [], state: seed.state, now: T0 + 11 * MINUTE });

  // One directive (the queued row) and one card (the permission row), in one payload.
  assert.equal(pass.directives.length, 1);
  assert.ok(pass.card);
  const payload = JSON.stringify(pass);

  // THE EMPTY MATCHES, quoted: each of these is the whole output searched, and each answer is the empty string.
  assert.equal(payload.match(MENTION)?.[0] || "", "", "no @-mention anywhere in the payload");
  assert.equal(payload.match(/\bjira\b/i)?.[0] || "", "", "no Jira anywhere in the payload");
  assert.equal(payload.match(/\bgithub\b/i)?.[0] || "", "", "no GitHub anywhere in the payload");
  assert.equal(payload.match(/\bcomment\b/i)?.[0] || "", "", "no comment anywhere in the payload");
  assert.equal(payload.match(/\bmention/i)?.[0] || "", "", "and no mention anywhere in the payload");

  // The parked row is named by the CARD only, never by the directive: the nudge is about what can start.
  assert.doesNotMatch(pass.directives[0].text, /#42/, "the parked row is not in the nudge");
  assert.equal(pass.card.rows[0].blocker.label, "permission rw_7c1aa");
  assert.equal(carriesMention(pass.directives[0].text), false);
  assert.equal(carriesMention(pass.card.prompt), false);
});

test("an unclassifiable park defaults to a person, and a testable hold is left to the queue's own release rule", () => {
  // Nothing in this reason says what it waits on. The safe error is silence: class it a person, offer the card.
  assert.equal(classifyPark({ state: "parked", reason: "not before the release" }).kind, "person");
  assert.equal(classifyPark({ state: "parked", reason: "not before the release" }).label, "a person");
  // A named human is a person, and the name is never carried into the label.
  const named = classifyPark({ state: "parked", reason: "waiting on a person to approve the wording" });
  assert.equal(named.kind, "person");
  assert.equal(named.label, "a person");
  assert.doesNotMatch(named.label, /person to approve/, "the reason is not copied into the label");
  // A permission is named by its id, which is not a person.
  assert.equal(classifyPark({ state: "parked", reason: "rw_abc123 is waiting for an answer" }).kind, "permission");
  // A ticket reference is the ticket class.
  assert.equal(classifyPark({ state: "parked", reason: "waits on SR-241692" }).kind, "ticket");
  // A hold the panel can test (another row) is NOT a human wait and gets no card.
  assert.equal(classifyPark({ state: "parked", reason: "blocked", hold: { kind: "task", value: "#60" } }).kind, "waiting");
  const pass = sweepIdleQueues({
    queues: [queueOf("assistant-4", [{ id: 9, title: "waits on a row", state: "parked", reason: "blocked", hold: { kind: "task", value: "#60" } }])],
    jobs: [],
    state: null,
    now: T0,
  });
  assert.equal(pass.card, null, "a row the queue's own tick will release is not offered to the reader");
});

test("the three run triggers are untouched: the long-run line fires in the same pass, and the state rides beside it", () => {
  const longRun = {
    id: "7a9f9a57",
    status: "running",
    title: "a long landing",
    thread: "wtgui-a-long-landing",
    startedAt: new Date(T0 - (LONG_RUN_MINUTES_DEFAULT + 9) * MINUTE).toISOString(),
    lastActiveAt: T0,
  };
  const store = { jobs: [{ id: "7a9f9a57" }] };
  const owners = ownerMap({ "7a9f9a57": "assistant-3" });
  const board = sweepBoard({ jobs: [longRun], store, state: null, now: T0, ownerOf: owners, bootedAt: T0 - 60 * MINUTE });
  assert.equal(board.alerts.length, 1, "the long run is still reported");
  assert.match(board.alerts[0], /^LONG RUN 7a9f9a57 - a long landing has been running 64 min \(owner: assistant-3\)$/);

  const queues = [queueOf("assistant-3", [row(1781)])];
  const seeded = sweepIdleQueues({ queues, jobs: [longRun], state: board.state, now: T0, ownerOf: owners });
  assert.equal(seeded.directives.length, 0, "a long run is a live run: the idle trigger stays quiet");
  assert.deepEqual(seeded.state.reported, board.state.reported, "and the reported set is carried, not consumed");

  // The same job through the board again: still one line (a live condition), and the idle books survive the trip.
  const again = sweepBoard({ jobs: [longRun], store, state: seeded.state, now: T0 + MINUTE, ownerOf: owners, bootedAt: T0 - 60 * MINUTE });
  assert.equal(again.alerts.length, 1);
  assert.deepEqual(again.state.idle, seeded.state.idle, "the idle book rides in the same document");
});

test("the directive names the assistant's own name when the panel has one, and a cap keeps it short", () => {
  const text = directiveText({ assistantId: "assistant-3", name: "Assistant #3", rows: [row(1), row(2)], idleMinutes: 14 });
  assert.match(text, /^\[Director -> you\] Assistant #3 has had nothing of its own running for 14 min and 2 rows are queued: #1 row 1, #2 row 2\./);
  const many = Array.from({ length: 9 }, (_, i) => row(100 + i));
  const long = directiveText({ assistantId: "assistant-3", rows: many, idleMinutes: 30 });
  assert.match(long, /and 3 more/, "a nine-row queue is named by its first six and a count");
  assert.doesNotMatch(long, DASHES);
});

test("waitedText reads in the board's own words", () => {
  assert.equal(waitedText(0), "0 min");
  assert.equal(waitedText(14 * MINUTE), "14 min");
  assert.equal(waitedText(3 * 60 * MINUTE + 12 * MINUTE), "3h 12m");
  assert.equal(waitedText(6 * 24 * 60 * MINUTE + 4 * 60 * MINUTE), "6d 4h");
});

test("parkedCard answers null for nothing to offer, so no empty card is ever filed", () => {
  assert.equal(parkedCard({ offers: [] }), null);
  assert.equal(parkedCard({}), null);
});

test("idleQueueSweep is total over the shapes a caller can hand it", () => {
  assert.deepEqual(idleQueueSweep({}).directives, []);
  assert.deepEqual(idleQueueSweep({ queues: null, jobs: null, state: "nonsense" }).directives, []);
  assert.deepEqual(idleQueueSweep({ queues: [{ assistantId: "", tasks: [row(1)] }], jobs: [] }).directives, [], "a queue with no owner is nobody's");
  // An id-keyed map is read as the same thing as the list.
  const map = idleQueueSweep({ queues: { "assistant-5": [row(5)] }, jobs: [], now: T0 });
  assert.equal(map.counts.assistants, 1);
  assert.equal(map.counts.queued, 1);
});
