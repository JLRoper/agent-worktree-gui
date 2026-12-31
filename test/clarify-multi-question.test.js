// A TWO-QUESTION CLARIFY CALL REACHES THE READER AS TWO QUESTIONS.
//
// Measured by the reader from the panel's own history, 2026-12-14, assistant-3, thread panel-assistant-3, job
// f139a143 (turn 23). One `clarify` call asked two questions:
//
//   seq 967  "for the board document (#1096) ... who lands a PR?"     asked 20:34:58.122Z  answered 20:38:31.389Z
//   seq 969  "for the budget steer (#1095) ... what default budget?"   asked 20:38:31.286Z  closed  20:39:00.018Z
//                                                                      closedWhy "the turn moved past this question"
//
// The job's own console holds the race to the millisecond: the second `clarify.request` landed at 20:38:31.264Z and
// the answer to the FIRST question was written down at 20:38:31.389Z - 125 ms later. The gateway asks one card per
// question and publishes the next as soon as the previous one settles (gateway/run_turn_runner.py
// `_clarify_callback_sync`, the `for index, entry in enumerate(questions)` loop), so `j.question` held the SECOND
// prompt while the answer POST for the first was still in flight. `noteAnswered` then nulled `j.question`
// unconditionally, and the second card was never drawn. The history had a row for it with its own ask and its own
// 300 s deadline, so a question the reader never saw was indistinguishable from one he ignored - and the tool's own
// result said "unanswered" for it because nobody had answered it.
//
// WHAT THESE FOUR CASES PIN, in the order the row asks for them:
//
//   1. two questions both reach the reader: the second is held while the first is parked and promoted the moment the
//      first is answered, with its OWN deadline (never re-based to the promotion);
//   2. a question the reader never saw is recorded as UNASKED, never as unanswered or "the turn moved past this
//      question";
//   3. a single-question card is exactly today's behaviour: same record shape, same deadline, same answer path, and
//      no queue is created for a call that does not need one;
//   4. an answered first question does not close the second - the history sweep the board runs while a turn is live
//      leaves it open, because it is still waiting.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ClarifyHistory, clarifyItems, resolveCard } from "../lib/clarify-history.js";
import { Jobs } from "../lib/jobs.js";

// The two words this file pins, written as literals: the row is about WHICH word the store records, and a test that
// imported the constant could not run against a build that has not learned it yet (origin/main, where it is red).
const UNASKED = "unasked";
const MOVED = "the turn moved past this question";

const quiet = () => {};
const iso = (ms) => new Date(ms).toISOString();
const ASKED = "2026-12-14T20:34:58.122Z";

// The entry shape one single-question card is written with, field for field. Case 3 compares against it so a fix for
// the multi-question call cannot change the row a single-question call produces. `via` and `reply` are the two fields
// that say HOW an answer arrived (a reply turn, and which one); both are empty/null on an unanswered ask.
const SINGLE_ENTRY_FIELDS = [
  "agent", "answer", "answeredAt", "answeredBy", "askedAt", "assistantId", "assistantName", "base", "choices",
  "closedAt", "closedWhy", "context", "deadline", "expiredAt", "expiresAt", "jobId", "key", "links", "multiSelect",
  "ownerAsk", "question", "reask", "reasks", "requestId", "seq", "shape", "status", "thread", "timeoutSeconds", "tree",
  "treePath", "project", "reply", "via",
];

function tempStore(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-multi-question-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, file: path.join(dir, "clarify-history.json"), jobsFile: path.join(dir, "jobs.json") };
}
function storeAt(t) {
  return new Jobs({
    config: { jobsFile: t.jobsFile, clarifyHistoryFile: t.file },
    onEvent: quiet,
    onLog: quiet,
  });
}

/**
 * One parked turn, asked through the seam the gateway's event reaches (`Jobs.consume`, the `clarify.request` branch).
 * `second` re-enters the same job, which is what the gateway does for the next question of one call.
 */
function askCard(jobs, { promptId = "p1", question = "Which way should this land?"} = {}) {
  let j = jobs.jobs.get("c39ac01f");
  if (!j) {
    j = {
      id: "c39ac01f",
      runId: "run-1",
      thread: "panel-assistant-3",
      status: "running",
      startedAt: ASKED,
      endedAt: null,
      lines: [],
      title: "Agent board management queue check",
      worktree: "assistant-cwd",
      assistantId: "assistant-3",
      question: null,
    };
    jobs.jobs.set(j.id, j);
  }
  jobs.consume(j, {
    event: "clarify.request",
    prompt_id: promptId,
    question,
    choices: ["the first way", "the second way", "a third way", "a fourth way"],
    timeout_s: 300,
  });
  return j;
}

const rowFor = (jobs, requestId) => jobs.clarifyHistory.list().entries.find((e) => e.requestId === requestId) || null;

// ---- 1. two questions, both on screen -----------------------------------------------------------------------------
test("a two-question call draws both questions, one after the other, each with its own deadline", (t) => {
  const dir = tempStore(t);
    const jobs = storeAt(dir);
    const j = askCard(jobs, { promptId: "p1", question: "Who lands the PR?" });
    const first = rowFor(jobs, "p1");
    assert.equal(j.question.requestId, "p1");
    // The reader pressed the first answer: `answerQuestion` marks the prompt in flight BEFORE its first await, and
    // the gateway publishes the second question inside that window - the measured 125 ms.
    jobs.questionAnswers.set(j.id, { requestId: "p1", at: Date.now() });
    askCard(jobs, { promptId: "p2", question: "What default budget?" });
    assert.equal(j.question.requestId, "p1", "the parked card is not written over by the next question of the call");
    assert.equal(j.questionsPending.length, 1, "the second question is held, visibly, not dropped");
    assert.equal(j.questionsPending[0].requestId, "p2");
    const queued = rowFor(jobs, "p2");
    assert.equal(queued.status, "open", "its row exists from the moment the run asked");
    assert.equal(queued.unshown, true, "and it says it has not been on the card yet");
    // It keeps ITS OWN window: 300 s from its own arrival, not from the first question's and not from its promotion.
    assert.equal(queued.timeoutSeconds, 300);
    assert.equal(queued.deadline, Date.parse(queued.askedAt) + 300_000);
    // The answer POST returns and the first question is written down.
    jobs.questionAnswers.delete(j.id);
    jobs.noteAnswered(j, "Roper lands it", { by: "reader", key: first.key });
    assert.equal(first.status, "answered");
    assert.equal(j.question.requestId, "p2", "the second question is on the card now: the reader can answer it");
    assert.equal(j.questionsPending, undefined, "nothing is left waiting");
    assert.equal(j.question.deadline, queued.deadline, "promotion does not re-base the window the gateway enforces");
    assert.equal(rowFor(jobs, "p2").unshown, undefined, "the row stops saying it was never shown");
    // And answering it closes it, on the same path a single card takes.
    jobs.noteAnswered(j, "45 minutes", { by: "reader", key: rowFor(jobs, "p2").key });
    assert.equal(rowFor(jobs, "p2").status, "answered");
    assert.equal(rowFor(jobs, "p2").answer, "45 minutes");
    assert.equal(j.question, null);
});

// ---- 2. never drawn is UNASKED, never unanswered ------------------------------------------------------------------
test("a question the card never drew is recorded as unasked, not as one the reader left unanswered", (t) => {
  const dir = tempStore(t);
    const jobs = storeAt(dir);
    const j = askCard(jobs, { promptId: "p1", question: "Who lands the PR?" });
    askCard(jobs, { promptId: "p2", question: "What default budget?" });
    // The turn ends while the second question is still waiting behind the card.
    jobs.consume(j, { event: "run.completed" });
    const parked = rowFor(jobs, "p1");
    const unseen = rowFor(jobs, "p2");
    assert.equal(parked.status, "closed");
    assert.equal(parked.closedWhy, "the turn ended", "the card the reader DID see keeps the honest word");
    assert.equal(unseen.status, "closed");
    assert.equal(unseen.closedWhy, UNASKED, "a card that was never drawn was never asked of the reader");
    assert.notEqual(unseen.closedWhy, "closed unanswered");
    assert.ok(unseen.askedAt && unseen.closedAt, "and it keeps its own ask and close stamps");
    // The same row, read through the popup's resolver, says the same thing: the two states are distinguishable by a
    // reader of the store and by anything that renders it.
    const item = clarifyItems(jobs.clarifyHistory.list().entries).find((i) => i.key === unseen.key);
    const resolved = resolveCard({ ...item, state: "open", status: "open" }, { jobOf: () => j, settled: () => true });
    assert.equal(resolved.closedWhy, UNASKED);
});

// ---- 3. a single question is untouched ----------------------------------------------------------------------------
test("a single-question card keeps today's record shape, deadline and answer path", (t) => {
  const dir = tempStore(t);
    const jobs = storeAt(dir);
    const j = askCard(jobs, { promptId: "p9", question: "Which way should this land?" });
    const row = rowFor(jobs, "p9");
    assert.deepEqual(Object.keys(row).sort(), SINGLE_ENTRY_FIELDS.slice().sort(), "not one field more, not one field less");
    assert.equal(row.unshown, undefined, "no queue marker on a call that never queues");
    assert.equal(j.questionsPending, undefined, "and no queue on the job either");
    assert.equal(row.key, `clarify:${j.id}:p9`);
    assert.equal(row.status, "open");
    assert.equal(row.timeoutSeconds, 300);
    assert.equal(row.deadline, Date.parse(row.askedAt) + 300_000, "the same 300 s window, counted from arrival");
    assert.equal(j.question.key, row.key);
    assert.equal("questionsPending" in jobs.summary(j), false, "the card is handed no pending list");
    // The answer path is the one it always was: the key captured before the POST, the question cleared, no promotion.
    jobs.noteAnswered(j, "the first way", { by: "reader", key: row.key });
    assert.equal(row.status, "answered");
    assert.equal(row.answer, "the first way");
    assert.equal(j.question, null);
    assert.equal(j.questionDone.key, row.key);
    assert.equal(j.questionsPending, undefined);
});


// ---- 4. the answered first question does not close the second -----------------------------------------------------
test("an answered first question leaves the second open, and the live-turn sweep does not close it", (t) => {
  const dir = tempStore(t);
    const jobs = storeAt(dir);
    const j = askCard(jobs, { promptId: "p1", question: "Who lands the PR?" });
    const first = rowFor(jobs, "p1");
    jobs.questionAnswers.set(j.id, { requestId: "p1", at: Date.now() });
    askCard(jobs, { promptId: "p2", question: "What default budget?" });
    jobs.questionAnswers.delete(j.id);
    jobs.noteAnswered(j, "Roper lands it", { by: "reader", key: first.key });
    assert.equal(rowFor(jobs, "p1").status, "answered");
    assert.equal(rowFor(jobs, "p2").status, "open", "an answered question never answers the one after it");
    // THE SWEEP. The board reconciles its store against the live job list while a turn runs; a row whose job is
    // parked on a DIFFERENT question used to be closed here as "the turn moved past this question".
    jobs.clarifyHistory.reconcile([j]);
    const second = rowFor(jobs, "p2");
    assert.equal(second.status, "open", "the parked question is still waiting, so the sweep leaves it alone");
    assert.notEqual(second.closedWhy, MOVED);
    assert.equal(j.question.requestId, "p2", "and it is the card on screen");
});

// A store read back from disk keeps the marker, and a promoted question loses it: the two states survive a restart.
test("the queue marker is durable and is cleared by promotion", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-multi-question-store-"));
  try {
    const file = path.join(dir, "clarify-history.json");
    const one = new ClarifyHistory({ file, now: () => Date.parse(ASKED) });
    one.ask({ key: "clarify:t1:p1", requestId: "p1", jobId: "t1", thread: "th", question: "First?", askedAt: ASKED });
    one.ask({ key: "clarify:t1:p2", requestId: "p2", jobId: "t1", thread: "th", question: "Second?", askedAt: ASKED, unshown: true });
    assert.equal(one.find("clarify:t1:p2").unshown, true);
    assert.equal("unshown" in one.find("clarify:t1:p1"), false);
    const read = new ClarifyHistory({ file });
    assert.equal(read.find("clarify:t1:p2").unshown, true, "read back from disk, still never shown");
    read.shown("clarify:t1:p2");
    assert.equal("unshown" in read.find("clarify:t1:p2"), false, "on the card, so no longer unasked");
    assert.equal(iso(Date.parse(read.find("clarify:t1:p2").askedAt)), ASKED, "promotion does not move the ask time");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- the header's count is runs parked, and a waiting question is not one -----------------------------------------
test("a question waiting behind the card reads open and pending, not as an answerable card", () => {
  const entries = [
    {
      seq: 2, key: "clarify:t1:p2", requestId: "p2", jobId: "t1", thread: "th", agent: "an agent",
      question: "What default budget?", choices: [], askedAt: ASKED, deadline: null, timeoutSeconds: 300,
      reasks: 0, status: "open", answer: "", answeredBy: "", answeredAt: null, closedWhy: "", closedAt: null,
      unshown: true,
    },
  ];
  const job = {
    id: "t1", thread: "th", status: "running",
    question: { key: "clarify:t1:p1", requestId: "p1" },
    questionsPending: [{ key: "clarify:t1:p2", requestId: "p2" }],
    questionDone: null,
  };
  const items = clarifyItems(entries).map((it) =>
    // RESOLVED INSIDE THE CARD'S OWN WINDOW: the fixture's ask is a fixed instant months back, and a card past its cap
    // is expired now (row 1741), so the moment is named rather than read off the wall clock.
    resolveCard(it, { jobOf: () => job, settled: () => false, at: Date.parse(ASKED) + 60_000 }),
  );
  assert.equal(items[0].state, "open", "it IS still waiting");
  assert.equal(items[0].pending, true, "but not on screen yet");
  assert.equal(items[0].answerable, false);
  assert.equal(items[0].leftover, false, "and it is not a leftover the reader failed to answer");
});
