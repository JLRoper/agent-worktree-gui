// A CLARIFY PARK THAT SURVIVES THE PANEL (queue row 1748), and the history row it decides.
//
// `j.question` lives only while a prompt is parked and is NOT in the job store (`lib/jobs/persist.js` keeps
// `questionDone`, never the live prompt), so a panel that restarts while a run waits on a question comes back with a
// live card and no record of what it waits on. The history row is still open, but `resolveCard` reads an open row whose
// turn holds no matching question as a leftover and draws it CLOSED - measured on the gate's own restart, where
// `clarify:t1:p1` read "closed" over a run the gateway still held parked on that very prompt.
//
// The run's own `pending_controls` entry IS the request (the approval rebuild, `adoptParkedApproval`, has always read
// it that way). These claims pin the clarify half of the same rule:
//
//   1. THE CARD IS REBUILT. A status read that reports a clarify control on a card holding no question puts the park
//      back on the card - the same key the ask wrote, the same request id, the gateway's own text and choices.
//   2. IT IS ONE PARK. A second read changes nothing, and a card that already holds the question is not touched.
//   3. AN ANSWERED PROMPT IS NOT REOPENED. The gateway can list a control for a moment after its answer, and the card
//      that already recorded that answer refuses the rebuild.
//   4. THE HISTORY READS OPEN AGAIN, and it reads closed WITHOUT the park: the same store row and the same job, one
//      with a question on the card and one without, are the difference between "waiting on you" and a leftover.
//   5. THE STORE'S OWN ROW IS NEVER REWRITTEN. Adoption puts the park back on the CARD; a row the store closed keeps
//      the word it closed with (queue row 1741), and an open row keeps its own ask and window.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ClarifyHistory, clarifyItems, resolveCard } from "../lib/clarify-history.js";
import { Jobs } from "../lib/jobs.js";

const RUN = "run_gate_parked";
const THREAD = "wt-agent-thread";
const PROMPT = "p1";
const QUESTION = "Land it on the turn that asked, or only on the agent?";
const CHOICES = ["the turn that asked", "only the agent", "Doesn't matter"];

/** A panel with the store this file writes to, and one live card as the store restores it: no `question`. */
function panel(t, { over = {} } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-clarify-park-"));
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json"), apiServer: { url: "http://gateway.test", key: "k" }, defaultCwd: dir },
    onEvent: () => {},
    onLog: () => {},
  });
  jobs.clarifyHistory = new ClarifyHistory({ file: path.join(dir, "clarify-history.json") });
  const card = {
    id: "job-1",
    thread: THREAD,
    turn: 1,
    runId: RUN,
    status: "running",
    prompt: "work in the tree",
    cwd: dir,
    startedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    lines: [],
    ...over,
  };
  jobs.jobs.set(card.id, card);
  t.after(() => {
    clearInterval(jobs.titleSweep);
    clearInterval(jobs.approvalSweep);
    jobs.close("test teardown");
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return { jobs, card, dir };
}

/** The run document a status read answers: one clarify park, exactly as the gateway lists it. */
const parkedRun = (over = {}) => ({
  run_id: RUN,
  status: "running",
  execution_generation: 1,
  pending_controls: [{ kind: "clarify", prompt_id: PROMPT, question: QUESTION, choices: CHOICES }],
  ...over,
});

// ---- 1 and 2. the card is rebuilt, once ---------------------------------------------------------------
test("a status read rebuilds the clarify park on a restored card that holds no question", (t) => {
  const { jobs, card } = panel(t);
  assert.equal(card.question ?? null, null, "the store restored no live prompt: this is the shape a restart leaves");

  const adopted = jobs.adoptParkedQuestion(card, parkedRun().pending_controls[0]);

  assert.equal(adopted, true, "the run's own control rebuilt the park");
  assert.equal(card.question.key, `clarify:job-1:${PROMPT}`, "the card carries the key the ask wrote, so the history row joins on it");
  assert.equal(card.question.requestId, PROMPT, "and the gateway's prompt id, which is what an answer posts to");
  assert.equal(card.question.question, QUESTION, "the question is the gateway's own text");
  assert.deepEqual(card.question.choices, CHOICES, "and the labels it offered, verbatim");
  assert.equal(card.question.adopted, true, "the record says it came from the run, not from an event this panel heard");

  // A SECOND READ IS NOT A SECOND PARK.
  const again = jobs.adoptParkedQuestion(card, parkedRun().pending_controls[0]);
  assert.equal(again, false, "the card already holds it");
  assert.equal(card.question.key, `clarify:job-1:${PROMPT}`);
  assert.equal(card.questionsPending ?? null, null, "nothing was queued behind it");
});

test("a shadowed approval control is not read as a question, and a control with no prompt id is refused", (t) => {
  const { jobs, card } = panel(t);
  assert.equal(jobs.adoptParkedQuestion(card, { kind: "approval", prompt_id: PROMPT, command: "git push" }), false);
  assert.equal(card.question ?? null, null, "an approval is the approval path's business");
  assert.equal(jobs.adoptParkedQuestion(card, { kind: "clarify", question: QUESTION }), false, "no prompt id, no card");
  assert.equal(card.question ?? null, null);
});

// ---- 3. an answered prompt is not reopened -------------------------------------------------------------
test("a prompt the card already recorded an answer for is never rebuilt over it", (t) => {
  const { jobs, card } = panel(t, { over: { questionDone: { key: `clarify:job-1:${PROMPT}`, requestId: PROMPT, closed: true, why: "the turn ended" } } });
  assert.equal(jobs.adoptParkedQuestion(card, parkedRun().pending_controls[0]), false, "the gateway's stale control does not reopen a settled question");
  assert.equal(card.question ?? null, null);
});

// ---- 4. the history row it decides ----------------------------------------------------------------------
test("the same history row reads open with the park on the card and closed without it", (t) => {
  const { jobs, card } = panel(t);
  jobs.clarifyHistory.ask({
    key: `clarify:job-1:${PROMPT}`,
    requestId: PROMPT,
    jobId: card.id,
    thread: THREAD,
    agent: "the clarify gate's agent",
    question: QUESTION,
    choices: CHOICES,
    askedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
  });
  const jobOf = (id) => (String(id) === card.id ? card : null);
  const settled = (j) => !["running", "starting", "waiting"].includes(String(j?.status || ""));
  const readState = () => {
    const [item] = clarifyItems(jobs.clarifyHistory.list().entries, { replies: [] });
    return resolveCard(item, { jobOf, settled });
  };

  const before = readState();
  assert.equal(before.state, "closed", "the third red: a live card with no prompt on it makes the row a leftover");
  assert.equal(before.leftover, true);

  jobs.adoptParkedQuestion(card, parkedRun().pending_controls[0]);
  const after = readState();
  assert.equal(after.state, "open", "the park the gateway still holds puts the row back on the reader");
  assert.equal(after.waiting, true, "and it is a WAIT, which is what the chip counts");
  assert.equal(after.leftover, false);
});

// ---- 6. the restart sweep defers, and the read still decides -------------------------------------------
test("the restart sweep does not write a close over a live card that simply has no prompt yet", (t) => {
  const { jobs, card } = panel(t);
  const askedAt = new Date(Date.now() - 20 * 60_000).toISOString();
  jobs.clarifyHistory.ask({
    key: `clarify:job-1:${PROMPT}`,
    requestId: PROMPT,
    jobId: card.id,
    thread: THREAD,
    agent: "the clarify gate's agent",
    question: QUESTION,
    choices: CHOICES,
    askedAt,
  });

  // The shape `restore()` hands the sweep: the store rewrote the card to `unknown` with `awaitingGateway` (nobody has
  // asked the gateway yet) and it never kept the live prompt, so nothing on the card can match the row.
  const restored = { ...card, status: "unknown", awaitingGateway: true };
  const changed = jobs.clarifyHistory.reconcile([restored]);
  assert.equal(changed, 0, "the sweep wrote nothing: a card whose run nobody has answered for is not proof the question moved past");
  assert.equal(jobs.clarifyHistory.find(`clarify:job-1:${PROMPT}`).status, "open", "the row is still the reader's until the gateway is asked");

  // The same is true of a card the gateway has already re-attached and this panel has heard no park for yet.
  const live = { ...card, status: "running", awaitingGateway: false };
  assert.equal(jobs.clarifyHistory.reconcile([live]), 0, "a live card with no prompt on it is deferred too");

  // And the read is the one that decides: with the park adopted the row is open, and a card that never gets it back
  // reads as the leftover the sweep would have named.
  jobs.adoptParkedQuestion(card, parkedRun().pending_controls[0]);
  const jobOf = (id) => (String(id) === card.id ? card : null);
  const [item] = clarifyItems(jobs.clarifyHistory.list().entries, { replies: [] });
  assert.equal(resolveCard(item, { jobOf, settled: () => false }).state, "open");
});

test("a live card parked on a DIFFERENT question still closes the row the turn moved past", (t) => {
  const { jobs, card } = panel(t);
  const askedAt = new Date(Date.now() - 20 * 60_000).toISOString();
  jobs.clarifyHistory.ask({
    key: `clarify:job-1:${PROMPT}`,
    requestId: PROMPT,
    jobId: card.id,
    thread: THREAD,
    agent: "the clarify gate's agent",
    question: QUESTION,
    choices: CHOICES,
    askedAt,
  });
  card.question = { key: `clarify:job-1:${PROMPT}-later`, requestId: `${PROMPT}-later`, question: "A later question?" };

  const changed = jobs.clarifyHistory.reconcile([card]);
  assert.equal(changed, 1, "a card drawing another question is proof this row was passed");
  const row = jobs.clarifyHistory.find(`clarify:job-1:${PROMPT}`);
  assert.equal(row.status, "closed");
  assert.equal(row.closedWhy, "the turn moved past this question");
});

test("adoption never rewrites an open row: it keeps its own ask and its own window", (t) => {
  const { jobs, card } = panel(t);
  const askedAt = new Date(Date.now() - 20 * 60_000).toISOString();
  jobs.clarifyHistory.ask({
    key: `clarify:job-1:${PROMPT}`,
    requestId: PROMPT,
    jobId: card.id,
    thread: THREAD,
    agent: "the clarify gate's agent",
    question: QUESTION,
    choices: CHOICES,
    askedAt,
    deadline: Date.now() + 40 * 60_000,
  });
  const stored = jobs.clarifyHistory.find(`clarify:job-1:${PROMPT}`);
  const deadline = stored.deadline;

  jobs.adoptParkedQuestion(card, parkedRun().pending_controls[0]);

  assert.equal(stored.askedAt, askedAt, "the row's own ask time is the one it was asked with");
  assert.equal(stored.deadline, deadline, "and its window is not re-measured by a restart");
  assert.equal(stored.status, "open");
});

test("a row the store closed keeps its word: adoption is a fact about the card, never a reopen", (t) => {
  const { jobs, card } = panel(t);
  const askedAt = new Date(Date.now() - 90 * 60_000).toISOString();
  jobs.clarifyHistory.ask({
    key: `clarify:job-1:${PROMPT}`,
    requestId: PROMPT,
    jobId: card.id,
    thread: THREAD,
    agent: "the clarify gate's agent",
    question: QUESTION,
    choices: CHOICES,
    askedAt,
  });
  jobs.clarifyHistory.closed(`clarify:job-1:${PROMPT}`, { why: "the turn ended", at: askedAt });

  assert.equal(jobs.adoptParkedQuestion(card, parkedRun().pending_controls[0]), true, "the park is put back on the card");
  assert.ok(card.question, "the card can still answer the run it is parked on");
  const row = jobs.clarifyHistory.find(`clarify:job-1:${PROMPT}`);
  assert.equal(row.status, "closed", "the store's word for the row stands (queue row 1741)");
  assert.equal(row.closedWhy, "the turn ended");
});
