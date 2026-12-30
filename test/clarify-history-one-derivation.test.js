// ONE DERIVATION FOR THE TICK (queue row 1675).
//
// The header's count tick asks the route for the card lists AND the warm head (`?cards=1&head=50`). Each of those used
// to build its own: `store.cards` collapsed the store into items and resolved every open card, and `store.head` did
// the SAME walk again - measured by the worker that landed the head at 400 rows, 2.37 ms for the tick against 1.56 ms
// for one pass, and at 1000 rows 5.65 against 4.55. This file pins the one pass, and the two things that make it safe:
//
//   1. THE COUNT. A tick is ONE derivation (`store.derivations`), whatever halves it answers; `?head` alone and
//      `?cards=1` alone are one each; and a card read on a store with nothing open takes the quiet shortcut and
//      derives nothing at all, because the collapse it would pay for cannot change its answer.
//   2. THE ANSWER DID NOT MOVE. The tick carries the same head a `?head=50` read answers and the same card lists a
//      `?cards=1` read answers, field for field - one pass under both projections, not two reads that agree.
//   3. A CHANGE IS ON THE VERY NEXT READ. Nothing is cached, so the three things that can move - a new ask, an
//      answer, and a job SETTLING under a row that is still open in the store - are all visible to the next tick.
//      The third is the one a memo keyed on the store's stamp would have got wrong: the store did not change, the
//      turn did, and the row stopped being answerable.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { CLARIFY_HEAD_DEFAULT, ClarifyHistory } from "../lib/clarify-history.js";
import { createClarifyHistoryRoutes } from "../routes/clarify-history.js";

const NOW = Date.UTC(2026, 11, 30, 6, 0);
const iso = (ms) => new Date(ms).toISOString();
const QUESTION =
  "the run is parked on this question and the reader has to choose a direction before it can go on, so the row carries the sentence the agent wrote and every label it offered";
const CHOICES = ["the turn that asked", "only the agent", "Finish: land it", "Ask: one more thing"];

/**
 * A store of `rows` asks, the newest `openRows` of them still open with a turn parked on each. The job store is
 * mutable through `parked` so a test can settle a turn under an open row without touching the store.
 */
function seeded(rows = 400, openRows = 3) {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-one-pass-"));
  const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json"), now: () => NOW });
  const open = new Set();
  for (let i = 1; i <= rows; i += 1) if (i > rows - openRows) open.add(i);
  for (let i = 1; i <= rows; i += 1) {
    const key = `clarify:job-${i}:prompt-${i}`;
    store.ask({
      key,
      requestId: `prompt-${i}`,
      jobId: `job-${i}`,
      thread: `thread-${i}`,
      agent: `the clarify gate's agent ${i}`,
      tree: `wt-clarify-${i}`,
      assistantId: "assistant-3",
      assistantName: "Assistant #3",
      question: `Question ${i}: ${QUESTION}`,
      choices: CHOICES,
      askedAt: iso(NOW - (rows - i) * 60_000),
      base: "/worktrees/x",
    });
    if (open.has(i)) continue;
    if (i % 20 === 0) store.closed(key, { why: "timed out", at: iso(NOW - (rows - i) * 60_000 + 60_000) });
    else store.answered(key, { answer: CHOICES[i % CHOICES.length], at: iso(NOW - (rows - i) * 60_000 + 30_000) });
  }
  // The job store the route is checked against. A parked run holds the question; settling one is `parked.delete`.
  const parked = new Map();
  for (const i of open) parked.set(i, { id: `job-${i}`, status: "waiting", thread: `thread-${i}`, question: { key: `clarify:job-${i}:prompt-${i}` } });
  const jobs = {
    clarifyHistory: store,
    list: () => [...parked.values()],
    get: (id) => {
      const n = Number(String(id || "").replace(/^job-/, ""));
      return parked.get(n) || null;
    },
    busyFor: () => ({ held: false }),
    onLog: () => {},
  };
  const answers = [];
  const route = createClarifyHistoryRoutes({
    jobs,
    sendJson: (res, status, body) => answers.push({ status, body }),
    readBody: async () => ({}),
    authorised: () => true,
    config: {},
    now: () => NOW,
    sendReask: async () => ({ ok: false, error: "nothing is re-asked here" }),
  });
  const read = async (q) => {
    const before = answers.length;
    await route({ method: "GET", url: q }, {}, "/api/clarify/history", new URL(`http://127.0.0.1${q}`));
    const out = answers[answers.length - 1];
    assert.equal(answers.length, before + 1, `the route answered nothing for ${q}`);
    return out;
  };
  return {
    dir,
    store,
    parked,
    read,
    close: () => {
      for (const t of [store]) void t;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const TICK = `/api/clarify/history?cards=1&head=${CLARIFY_HEAD_DEFAULT}`;

test("the tick is ONE derivation, and the halves it answers are the ones the single reads answer", async (t) => {
  const panel = seeded(400, 3);
  t.after(panel.close);
  const { store, read } = panel;

  // A page read first: it is the same derivation, and it warms the store's own load inside the route's clock.
  await read("/api/clarify/history?limit=50");

  const before = store.derivations;
  const one = await read(TICK);
  assert.equal(one.status, 200);
  assert.equal(store.derivations - before, 1, "cards and head were answered from ONE pass over the store");

  const headAlone = await read(`/api/clarify/history?head=${CLARIFY_HEAD_DEFAULT}`);
  const beforeCards = store.derivations;
  const cardsAlone = await read("/api/clarify/history?cards=1");
  assert.equal(store.derivations - beforeCards, 0, "the cards-only read keeps its NARROW pass: only the groups holding an open entry collapse");
  assert.deepEqual(one.body.head, headAlone.body.head, "the tick's head is the head read's head");
  assert.equal(one.body.total, headAlone.body.total, "and the same item total");
  assert.deepEqual(one.body.open, cardsAlone.body.open, "the tick's open cards are the card read's open cards");
  assert.deepEqual(one.body.unplaced, cardsAlone.body.unplaced, "and the same leftovers");
  assert.equal(one.body.outstanding, cardsAlone.body.outstanding, "and the same waiting count");
  assert.deepEqual(one.body.reasked, cardsAlone.body.reasked, "and the same re-ask records");
});

test("a card read on a store with nothing open derives nothing: the quiet shortcut still holds", async (t) => {
  const panel = seeded(60, 0);
  t.after(panel.close);
  const before = panel.store.derivations;
  const out = await panel.read("/api/clarify/history?cards=1");
  assert.equal(out.status, 200);
  assert.equal(panel.store.derivations, before, "no collapse was paid: clarifyCards answers two empty lists from the open-entry filter");
  assert.deepEqual(out.body.open, []);
  assert.deepEqual(out.body.unplaced, []);
  assert.equal(out.body.outstanding, 0);
  // The tick always derives, because the head IS the collapse.
  const tickBefore = panel.store.derivations;
  await panel.read(TICK);
  assert.equal(panel.store.derivations, tickBefore + 1, "the head read derives, because the head is the collapse");
});

test("a change is on the very next tick: a new ask, an answer, and a turn settling under an open row", async (t) => {
  const panel = seeded(400, 3);
  t.after(panel.close);
  const { store, parked, read } = panel;
  const first = await read(TICK);
  const rev0 = first.body.rev;
  assert.equal(first.body.total, 400);

  // 1. A NEW ASK.
  store.ask({
    key: "clarify:job-401:prompt-401",
    requestId: "prompt-401",
    jobId: "job-401",
    thread: "thread-401",
    agent: "the clarify gate's agent 401",
    question: "Question 401: asked after the first read",
    choices: CHOICES,
    askedAt: iso(NOW + 1_000),
  });
  parked.set(401, { id: "job-401", status: "waiting", thread: "thread-401", question: { key: "clarify:job-401:prompt-401" } });
  const second = await read(TICK);
  assert.equal(second.body.head[0].seq, 401, "the new question is in the very next read, at the top");
  assert.equal(second.body.total, 400, "the store's own CAP is still the bound: 401 asks, 400 kept");
  assert.ok(second.body.rev > rev0, "and the store's change stamp moved with it");

  // 2. AN ANSWER, on a card that was open.
  store.answered("clarify:job-400:prompt-400", { answer: "only the agent", at: iso(NOW + 2_000) });
  const third = await read(TICK);
  const answered = third.body.head.find((row) => row.seq === 400);
  assert.equal(answered.state, "answered", "the answer is on the very next read");
  assert.equal(answered.answer, "only the agent");
  assert.equal(third.body.outstanding, second.body.outstanding - 1, "and the waiting count follows it");

  // 3. A TURN SETTLING UNDER A ROW THE STORE STILL CALLS OPEN. The store does not change, the job does: this is the
  // case a memo keyed on the store's stamp alone would answer from yesterday.
  const revBeforeSettle = third.body.rev;
  parked.delete(399);
  const fourth = await read(TICK);
  const gone = fourth.body.head.find((row) => row.seq === 399);
  assert.equal(fourth.body.rev, revBeforeSettle, "the store's own stamp did NOT move");
  assert.equal(gone.state, "closed", "but the next read says the row is no longer answerable");
  assert.match(String(gone.closedWhy || gone.cardWhy || ""), /the turn is gone from this board/);
  assert.equal(fourth.body.outstanding, 2, "and only the rows still parked on a live turn are waiting (398 and the new 401)");
});
