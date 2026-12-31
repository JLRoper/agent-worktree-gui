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
//   7. AN UNCHANGED SET ESCALATES AND A CHANGED ONE DOES NOT WAIT. A queue gap (a run ended, nothing of the
//      assistant's running, queued work left) is the case the trigger exists for, so it nudges - but the same set
//      is nudged again only on the named ladder, 10 -> 30 -> 120 -> 720 minutes and then a day, counted per set key
//      in the book. A row added or closed is a NEW key: it nudges at once and the ladder starts again.
//   8. A STATED HOLD IS SILENCE UNTIL IT EXPIRES. A queued row carrying `HELD FOR <duration>` suppresses every
//      directive for the set it belongs to, and the tick that reads it past its expiry clears it and nudges once.
//      The duration is anchored once, so the same words still sitting on the row cannot hold the queue twice.
//
// And the house rules for the words: no em dash, no en dash, and the directive is a NUDGE that names the lane check
// and the one-worker-per-tree check rather than starting anything.
import assert from "node:assert/strict";
import test from "node:test";
import {
  IDLE_NUDGE_CAP_MINUTES,
  IDLE_NUDGE_LADDER_MINUTES,
  IDLE_QUEUE_MINUTES,
  OFFER_ACTIONS,
  QUEUED_STATE,
  carriesMention,
  classifyPark,
  directiveText,
  idleQueueSweep,
  ladderWaitMinutes,
  normalizeHolds,
  normalizeLadder,
  parkedCard,
  queuedRows,
  statedHoldOf,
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

// ---- the ladder and the stated hold (row 1792) ------------------------------------------------------------

test("the ladder is one named export beside the window, and its wait is total over any count", () => {
  assert.deepEqual(IDLE_NUDGE_LADDER_MINUTES, [10, 30, 120, 720], "10 -> 30 -> 120 -> 720 minutes");
  assert.equal(IDLE_NUDGE_CAP_MINUTES, 24 * 60, "the ladder is capped at a day");
  assert.equal(IDLE_NUDGE_LADDER_MINUTES[0], IDLE_QUEUE_MINUTES, "the first rung IS the window: one number to tune");
  assert.equal(ladderWaitMinutes(0), IDLE_QUEUE_MINUTES, "the first directive waits the window itself");
  assert.equal(ladderWaitMinutes(1), 30);
  assert.equal(ladderWaitMinutes(2), 120);
  assert.equal(ladderWaitMinutes(3), 720);
  assert.equal(ladderWaitMinutes(4), IDLE_NUDGE_CAP_MINUTES, "past the last rung the cap applies");
  assert.equal(ladderWaitMinutes(99), IDLE_NUDGE_CAP_MINUTES);
  assert.equal(ladderWaitMinutes(-3), IDLE_QUEUE_MINUTES, "a negative count is the first rung, never a bad wait");
  assert.equal(ladderWaitMinutes(NaN), IDLE_QUEUE_MINUTES);
  assert.equal(ladderWaitMinutes("2"), 120, "a string count reads as a number");

  // A book entry that is not one reads as "no ladder": one extra directive, never a stalled clock.
  assert.equal(normalizeLadder(null), null);
  assert.equal(normalizeLadder({ key: "" }), null);
  assert.deepEqual(normalizeLadder({ key: "k", nudges: "3", lastAt: T0 }), { key: "k", nudges: 3, lastAt: T0 });
  assert.deepEqual(normalizeLadder({ key: "k", nudges: -2 }), { key: "k", nudges: 0, lastAt: 0 });
  assert.deepEqual(normalizeHolds({ "1781": { until: T0, since: T0 - MINUTE, said: "HELD FOR 2 days" }, bad: {} }), {
    "1781": { until: T0, since: T0 - MINUTE, said: "HELD FOR 2 days", expiredAt: 0 },
  });

  // The phrase, read for its duration only.
  assert.deepEqual(statedHoldOf({ reason: "HELD FOR 90 min, ask the reader" }, { now: T0 }), {
    said: "HELD FOR 90 min",
    minutes: 90,
    until: T0 + 90 * MINUTE,
    clamped: false,
  });
  assert.equal(statedHoldOf({ title: "held for 1.5 days" }, { now: T0 }).minutes, 2160);
  assert.equal(statedHoldOf({ heldFor: "3 days" }, { now: T0 }).said, "HELD FOR 3 days", "a heldFor field carries the duration alone");
  assert.equal(statedHoldOf({ title: "HELD FOR 30 days" }, { now: T0 }).clamped, true, "a hold is bounded at seven days");
  assert.equal(statedHoldOf({ title: "HELD FOR 30 days" }, { now: T0 }).minutes, 7 * 24 * 60);
  assert.equal(statedHoldOf({ title: "HELD FOR 2 months" }), null, "a unit this board cannot read is not a hold");
  assert.equal(statedHoldOf({ title: "row 1781", reason: "waiting on the slot" }), null, "a row saying nothing about a hold has none");
});

test("an unchanged set escalates on the ladder across queue gaps, and a live run does not reset it", () => {
  const queues = [queueOf("assistant-3", [row(1781)])];
  const owners = ownerMap({ r1: "assistant-3" });
  const live = [liveRun("r1")];
  const at = (minutes) => T0 + minutes * MINUTE;

  let pass = sweepIdleQueues({ queues, jobs: [], state: null, now: T0 });
  assert.equal(pass.directives.length, 0, "a first sighting only seeds the clock");

  pass = sweepIdleQueues({ queues, jobs: [], state: pass.state, now: at(11) });
  assert.equal(pass.directives.length, 1, "the first directive is the window's");
  assert.equal(pass.directives[0].nudges, 1);
  assert.equal(pass.directives[0].waitMinutes, IDLE_QUEUE_MINUTES);

  // A LIVE RUN IS THE QUEUE GAP. The episode key goes, exactly as it always did - that is the nudge the reader
  // asked to keep - and the escalation stays, so the gap does not buy a fresh ladder.
  const gap = sweepIdleQueues({ queues, jobs: live, state: pass.state, now: at(20), ownerOf: owners });
  assert.equal(gap.directives.length, 0);
  assert.ok(gap.skipped.some((s) => s.why === "a live run of its own"));
  assert.equal(gap.state.idle["assistant-3"].key, null, "the run ends the episode");
  assert.deepEqual(gap.state.idle["assistant-3"].ladder, { key: "assistant-3|1781|1", nudges: 1, lastAt: at(11) });

  // ELEVEN MINUTES AFTER THE RUN, TEN AFTER THE DIRECTIVE: not one nudge per run.
  const held = sweepIdleQueues({ queues, jobs: [], state: gap.state, now: at(31) });
  assert.equal(held.directives.length, 0, "an unchanged set is not re-nudged because a run just ended");
  const why = held.skipped.find((s) => s.assistantId === "assistant-3" && /already went out/.test(s.why));
  assert.ok(why, "the pass says why it stayed quiet");
  assert.match(why.why, /waits 30 min on the ladder \(10, 30, 120, 720 min, then 1440\)/);
  assert.match(why.why, /not due before 2026-12-31T10:41:00.000Z/, "and when the next one IS due");

  // The book is what carries the rung: the same pass fed the state as the file would store it still skips.
  const roundTripped = sweepIdleQueues({ queues, jobs: [], state: JSON.parse(JSON.stringify(held.state)), now: at(32) });
  assert.equal(roundTripped.directives.length, 0);
  assert.deepEqual(roundTripped.state.idle["assistant-3"].ladder, { key: "assistant-3|1781|1", nudges: 1, lastAt: at(11) });

  // THE LADDER, quoted across the passes. Each entry is a pass, and the run each side is the queue gap that would
  // have been a directive without it: 11 gaps, 6 directives, and the waits grow the way the ladder says.
  const steps = [
    { at: 41, directives: 1, nudges: 2, waitMinutes: 30 },
    { at: 50, live: true, directives: 0 },
    { at: 141, directives: 0, skip: /waits 120 min/ },
    { at: 162, directives: 1, nudges: 3, waitMinutes: 120 },
    { at: 170, live: true, directives: 0 },
    { at: 800, directives: 0, skip: /waits 720 min/ },
    { at: 883, directives: 1, nudges: 4, waitMinutes: 720 },
    { at: 884, live: true, directives: 0 },
    { at: 2300, directives: 0, skip: /waits 1440 min/ },
    { at: 2324, directives: 1, nudges: 5, waitMinutes: IDLE_NUDGE_CAP_MINUTES },
    { at: 2400, live: true, directives: 0 },
    { at: 3800, directives: 1, nudges: 6, waitMinutes: IDLE_NUDGE_CAP_MINUTES },
  ];
  let ladderPass = held;
  let directives = 1;
  for (const step of steps) {
    ladderPass = sweepIdleQueues({
      queues,
      jobs: step.live ? live : [],
      state: ladderPass.state,
      now: at(step.at),
      ownerOf: owners,
    });
    assert.equal(ladderPass.directives.length, step.directives, `pass at +${step.at} min`);
    if (step.directives) {
      directives += 1;
      assert.equal(ladderPass.directives[0].nudges, step.nudges, `pass at +${step.at} min is nudge ${step.nudges}`);
      assert.equal(ladderPass.directives[0].waitMinutes, step.waitMinutes, `and it waited the ${step.waitMinutes} min rung`);
    }
    if (step.skip) {
      const line = ladderPass.skipped.find((s) => /already went out/.test(s.why));
      assert.ok(line, `pass at +${step.at} min says why`);
      assert.match(line.why, step.skip, `pass at +${step.at} min quotes the rung`);
    }
  }
  assert.equal(directives, 6, "eleven queue gaps in two and a half days cost six lines, not eleven");
  assert.equal(ladderPass.state.idle["assistant-3"].ladder.nudges, 6);
});

test("a changed set resets the ladder and nudges at once, because that is the case the trigger exists for", () => {
  const owners = ownerMap({ r1: "assistant-3" });
  const at = (minutes) => T0 + minutes * MINUTE;
  const one = [queueOf("assistant-3", [row(1781)])];

  let pass = sweepIdleQueues({ queues: one, jobs: [], state: null, now: T0 });
  pass = sweepIdleQueues({ queues: one, jobs: [], state: pass.state, now: at(11) });
  assert.equal(pass.directives.length, 1);
  pass = sweepIdleQueues({ queues: one, jobs: [liveRun("r1")], state: pass.state, now: at(20), ownerOf: owners });
  pass = sweepIdleQueues({ queues: one, jobs: [], state: pass.state, now: at(41) });
  assert.equal(pass.directives.length, 1, "the second nudge, on the 30 min rung");
  assert.equal(pass.directives[0].nudges, 2);

  // A ROW ADDED is a new set key: no wait, one directive, and the count starts again.
  const added = sweepIdleQueues({ queues: [queueOf("assistant-3", [row(1781), row(1788)])], jobs: [], state: pass.state, now: at(42) });
  assert.equal(added.directives.length, 1, "a row added is news at once, one minute after the last nudge");
  assert.deepEqual(added.directives[0].rows.map((r) => r.id), [1781, 1788]);
  assert.equal(added.directives[0].nudges, 1, "and the ladder starts again for the new set");
  assert.equal(added.directives[0].waitMinutes, IDLE_QUEUE_MINUTES);
  assert.equal(added.state.idle["assistant-3"].ladder.nudges, 1);

  // THE NEW SET'S EPISODE DEBOUNCE then holds it, exactly as before.
  const again = sweepIdleQueues({ queues: [queueOf("assistant-3", [row(1781), row(1788)])], jobs: [], state: added.state, now: at(43) });
  assert.equal(again.directives.length, 0);
  assert.ok(again.skipped.some((s) => /already went out/.test(s.why)));

  // A ROW CLOSED is a new key too, and it does not wait for a rung either.
  const closed = sweepIdleQueues({ queues: one, jobs: [], state: again.state, now: at(44) });
  assert.equal(closed.directives.length, 1, "a row closed is news at once");
  assert.deepEqual(closed.directives[0].rows.map((r) => r.id), [1781]);
  assert.equal(closed.directives[0].nudges, 1);
});

test("a HELD FOR row silences its set until it expires, and the tick that reads the expiry clears it and nudges once", () => {
  const reason = "HELD FOR 2 days - the slot frees on Monday";
  const queues = [queueOf("assistant-3", [row(1781, { reason })])];
  const owners = ownerMap({ r1: "assistant-3" });
  const at = (minutes) => T0 + minutes * MINUTE;
  const twoDays = 2 * 24 * 60 * MINUTE;

  let pass = sweepIdleQueues({ queues, jobs: [], state: null, now: T0 });
  assert.equal(pass.directives.length, 0, "a hold is read on the first sighting, and the clock seeds as usual");
  assert.equal(pass.state.idle["assistant-3"].holds["1781"].said, "HELD FOR 2 days", "the duration is what is kept");
  assert.equal(pass.state.idle["assistant-3"].holds["1781"].until, T0 + twoDays, "anchored at the tick that read it");
  assert.equal(pass.state.idle["assistant-3"].holds["1781"].expiredAt, 0);
  assert.ok(
    pass.skipped.some((s) => /#1781 is held for 2 days until 2027-01-02T10:00:00.000Z, so this queued set is not nudged/.test(s.why)),
    "and the pass says why it is silent",
  );

  // PAST THE WINDOW AND STILL HELD: no directive, however long it has been idle.
  pass = sweepIdleQueues({ queues, jobs: [], state: pass.state, now: at(11) });
  assert.equal(pass.directives.length, 0);
  assert.ok(pass.skipped.some((s) => /is held for 2 days/.test(s.why)));

  // A LIVE RUN IS NOT AN END TO A HOLD: the run ends the episode, never a person's hold.
  const during = sweepIdleQueues({ queues, jobs: [liveRun("r1")], state: pass.state, now: at(20), ownerOf: owners });
  assert.equal(during.directives.length, 0);
  assert.equal(during.state.idle["assistant-3"].key, null);
  assert.equal(during.state.idle["assistant-3"].holds["1781"].until, T0 + twoDays, "the hold travels through the run");

  // THE TICK THAT READS THE EXPIRY clears it AND lets the directive out, on that tick.
  const after = sweepIdleQueues({ queues, jobs: [], state: during.state, now: T0 + twoDays + MINUTE });
  assert.equal(after.directives.length, 1, "one nudge again after it expires");
  assert.equal(after.directives[0].nudges, 1, "and the ladder starts from there");
  assert.ok(
    after.skipped.some((s) => /its hold on #1781 \(held for 2 days\) ran out at 2027-01-02T10:00:00.000Z, so the clock starts again/.test(s.why)),
    "quoted: the hold is cleared by the tick that read it",
  );
  const record = after.state.idle["assistant-3"].holds["1781"];
  assert.equal(record.expiredAt, T0 + twoDays + MINUTE, "cleared, and stamped with the reading tick");
  assert.equal(record.until, T0 + twoDays, "the expiry it read is kept, not re-anchored");

  // AND THE SAME WORDS DO NOT HOLD THE QUEUE A SECOND TIME.
  const later = sweepIdleQueues({ queues, jobs: [], state: after.state, now: T0 + 4 * 24 * 60 * MINUTE });
  assert.equal(later.directives.length, 0);
  assert.ok(later.skipped.some((s) => /already went out/.test(s.why)), "the episode debounce and the ladder are back in charge");
  assert.equal(later.state.idle["assistant-3"].holds["1781"].until, T0 + twoDays, "a tombstone, not a fresh anchor");

  // A CHANGED PHRASE IS A NEW HOLD, anchored on the tick that reads it.
  const reheld = sweepIdleQueues({
    queues: [queueOf("assistant-3", [row(1781, { reason: "HELD FOR 3 days - the slot frees later" })])],
    jobs: [],
    state: later.state,
    now: at(4 * 24 * 60 + 1),
  });
  assert.equal(reheld.directives.length, 0, "a re-stated hold silences the set again");
  assert.equal(reheld.state.idle["assistant-3"].holds["1781"].said, "HELD FOR 3 days");
  assert.equal(reheld.state.idle["assistant-3"].holds["1781"].expiredAt, 0);
  assert.equal(reheld.state.idle["assistant-3"].holds["1781"].until, at(4 * 24 * 60 + 1) + 3 * 24 * 60 * MINUTE);
});

test("the seven-day staleness re-seed still behaves, and it carries the book with it", () => {
  const queues = [queueOf("assistant-3", [row(1781)])];
  const at = (minutes) => T0 + minutes * MINUTE;
  const eightDaysAgo = T0 - 8 * 24 * 60 * MINUTE;

  const stale = sweepIdleQueues({ queues, jobs: [], state: { idle: { "assistant-3": { since: eightDaysAgo, key: null } } }, now: T0 });
  assert.equal(stale.directives.length, 0, "a number nobody can explain is never nudged on");
  assert.ok(stale.skipped.some((s) => /older than 7 days, so the clock restarted/.test(s.why)));
  assert.equal(stale.state.idle["assistant-3"].since, T0, "the clock is re-seeded at this pass");

  const due = sweepIdleQueues({ queues, jobs: [], state: stale.state, now: at(11) });
  assert.equal(due.directives.length, 1, "and the window runs from the re-seed");
  assert.equal(due.directives[0].nudges, 1);

  // A KEY ALREADY IN THE BOOK SURVIVES THE RE-SEED: a stale clock is not permission to nudge a set twice.
  const key = "assistant-3|1781|1";
  const keyed = sweepIdleQueues({ queues, jobs: [], state: { idle: { "assistant-3": { since: eightDaysAgo, key } } }, now: T0 });
  assert.equal(keyed.state.idle["assistant-3"].since, T0);
  assert.equal(keyed.state.idle["assistant-3"].key, key, "the episode key is carried through the re-seed");
  const quiet = sweepIdleQueues({ queues, jobs: [], state: keyed.state, now: at(11) });
  assert.equal(quiet.directives.length, 0);
  assert.ok(quiet.skipped.some((s) => /already went out/.test(s.why)));
});

test("no payload names a person, a ticket or an address: the empty match over @, mail, jira, github, comment and mention", () => {
  // Every shape this module can emit in one run: a directive, a ladder skip, a hold skip, an expiry, a changed set.
  const held = [queueOf("assistant-3", [row(1781, { reason: "HELD FOR 2 days - the slot frees on Monday, ask the reader" })])];
  const owners = ownerMap({ r1: "assistant-3" });
  const at = (minutes) => T0 + minutes * MINUTE;
  const twoDays = 2 * 24 * 60 * MINUTE;
  const passes = [];
  let pass = sweepIdleQueues({ queues: held, jobs: [], state: null, now: T0 });
  passes.push(pass, (pass = sweepIdleQueues({ queues: held, jobs: [], state: pass.state, now: at(11) })));
  passes.push((pass = sweepIdleQueues({ queues: held, jobs: [liveRun("r1")], state: pass.state, now: at(20), ownerOf: owners })));
  passes.push((pass = sweepIdleQueues({ queues: held, jobs: [], state: pass.state, now: T0 + twoDays + MINUTE })));
  // A gap right after that nudge is the ladder's turn to say why it is quiet, and a changed set is the directive's.
  passes.push((pass = sweepIdleQueues({ queues: held, jobs: [liveRun("r1")], state: pass.state, now: T0 + twoDays + 2 * MINUTE, ownerOf: owners })));
  passes.push((pass = sweepIdleQueues({ queues: held, jobs: [], state: pass.state, now: T0 + twoDays + 13 * MINUTE })));
  passes.push((pass = sweepIdleQueues({ queues: [queueOf("assistant-3", [row(1781)])], jobs: [], state: pass.state, now: at(4 * 24 * 60) })));
  assert.ok(passes.some((p) => p.directives.length), "a directive is in the evidence");
  assert.ok(passes.some((p) => p.skipped.some((s) => /held for 2 days/.test(s.why))), "and a hold skip");
  assert.ok(passes.some((p) => p.skipped.some((s) => /ladder/.test(s.why))), "and a ladder skip");

  const payload = JSON.stringify(passes);
  // THE EMPTY MATCHES, quoted: each search is over the whole payload and each answer is the empty string.
  assert.equal(payload.match(/(^|\s)@[A-Za-z0-9][A-Za-z0-9._-]*/)?.[0] || "", "", "no @-mention anywhere");
  assert.equal(payload.match(/\bmail\b/i)?.[0] || "", "", "no mail anywhere");
  assert.equal(payload.match(/\bjira\b/i)?.[0] || "", "", "no Jira anywhere");
  assert.equal(payload.match(/\bgithub\b/i)?.[0] || "", "", "no GitHub anywhere");
  assert.equal(payload.match(/\bcomment\b/i)?.[0] || "", "", "no comment anywhere");
  assert.equal(payload.match(/\bmention/i)?.[0] || "", "", "and no mention anywhere");
  assert.equal(payload.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)?.[0] || "", "", "and no address anywhere");
  assert.equal(payload.match(/\b[A-Z][A-Z0-9]{1,9}-\d{1,7}\b/)?.[0] || "", "", "and no ticket reference anywhere");
  // The hold's reason is prose that may name a person, so the sweep never carries it: only the duration is echoed.
  assert.doesNotMatch(payload, /slot frees|Monday|ask the reader/);
});
