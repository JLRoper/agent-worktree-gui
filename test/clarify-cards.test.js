// THE CLARIFY CARDS: one list, two surfaces, and no card that is listed but cannot be answered.
//
// Row 931: the popup listed a card as UNANSWERED while the console drew no box for it, so the reader could see the
// question and not answer it. The popup reads the persisted clarify store; the console reads the job records. These
// tests pin the one derivation both now read (public/core/clarify-cards.js, lib/clarify-history.js `resolveCard` and
// `clarifyCards`, routes/clarify-history.js `?cards=1`):
//
//   1. a turn draws only the question it carries, and a turn carrying BOTH `question` and `questionDone` draws
//      neither - so that card is unplaced and must be drawn from the store;
//   2. an open store row is answerable only while a job the panel holds is parked on that same prompt;
//   3. a row whose turn is gone, over, or already asking another question is a leftover: it is not counted as
//      waiting, it says why, and it is handed to the console as a dead card with its turn named;
//   4. the store-only caller (no job list) keeps its rows open, because a test or a tool must not have them closed;
//   5. the route's `cards=1` read and its full popup read come from the same derivation.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ClarifyHistory, CARD_LEFT_ENDED, CARD_LEFT_GONE, CARD_LEFT_MOVED, clarifyCards, resolveCard } from "../lib/clarify-history.js";
import { createClarifyHistoryRoutes } from "../routes/clarify-history.js";

const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.UTC(2026, 0, 2, 12);

const core = async () => {
  const source = (await readFile(new URL("../public/core/clarify-cards.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  // The module attaches to a global object; a bare `window` is enough for it and keeps the test on the shipped file.
  globalThis.window = globalThis;
  new Function(source)();
  return globalThis.wtClarifyCards;
};

const card = (over = {}) => ({
  requestId: "prompt-1",
  key: "clarify:job-1:prompt-1",
  jobId: "job-1",
  thread: "thread-1",
  question: "where should the chip take you?",
  choices: ["the tab", "a popup"],
  askedAt: iso(NOW),
  state: "open",
  ...over,
});

test("a turn draws the question it carries, and a turn with both question and done draws neither", async () => {
  const C = await core();
  const q = { requestId: "prompt-1", key: "clarify:job-1:prompt-1" };
  assert.deepEqual([...C.drawnIds([{ id: "turn-1", question: q }])], ["prompt-1"]);
  assert.equal(C.drawnIds([{ id: "turn-1", question: q, questionDone: { answer: "yes" } }]).size, 0, "the hole the row is about");
  assert.equal(C.drawnIds([{ id: "turn-1", questionDone: { answer: "yes" } }]).size, 0);
});

test("an open card no turn draws is unplaced, and it keeps the prompt id both surfaces key on", async () => {
  const C = await core();
  const items = [card(), card({ requestId: "prompt-2", key: "clarify:job-1:prompt-2", question: "the other one?" })];
  const turns = [{ id: "job-1", question: { requestId: "prompt-1", key: "clarify:job-1:prompt-1" } }];
  const out = C.unplaced(items, turns);
  assert.equal(out.length, 1);
  assert.equal(out[0].cardId, "prompt-2");
  assert.equal(C.idOf(out[0]), "prompt-2");
});

test("a closed or answered card is never in the open list", async () => {
  const C = await core();
  const out = C.openCards([card({ state: "answered" }), card({ requestId: "p2", status: "closed", state: undefined }), card()]);
  assert.equal(out.length, 1);
  assert.equal(out[0].cardId, "prompt-1");
});

test("the turn label names a turn on the board and says when the turn is gone", async () => {
  const C = await core();
  const turns = [{ id: "a" }, { id: "job-1" }];
  assert.equal(C.turnLabel(card(), turns), "turn 2 of this thread");
  assert.equal(C.turnLabel(card({ jobId: "gone" }), turns), "turn gone is no longer on this board");
  assert.ok(C.hasTurn(card(), turns));
  assert.ok(!C.hasTurn(card({ jobId: "gone" }), turns));
});

test("an open row stays open while a live job is parked on the same prompt", () => {
  const job = { id: "job-1", status: "running", question: { key: "clarify:job-1:prompt-1" } };
  const out = resolveCard(card(), { jobOf: () => job, settled: () => false });
  assert.equal(out.state, "open");
  assert.equal(out.answerable, true);
  assert.equal(out.leftover, false);
});

test("a row whose turn is gone reads closed with the word the page draws, and is not counted", () => {
  const out = resolveCard(card(), { jobOf: () => null, settled: () => false });
  assert.equal(out.state, "closed");
  assert.equal(out.leftover, true);
  assert.equal(out.closedWhy, CARD_LEFT_GONE);
  assert.equal(out.cardWhy, CARD_LEFT_GONE);
  assert.equal(out.answeredAt, null);
});

test("a row whose turn ended reads closed with the turn-ended word", () => {
  const job = { id: "job-1", status: "done", question: { key: "clarify:job-1:prompt-1" } };
  const out = resolveCard(card(), { jobOf: () => job, settled: () => true });
  assert.equal(out.state, "closed");
  assert.equal(out.closedWhy, CARD_LEFT_ENDED);
});

test("a live turn already asking another question leaves this row closed as moved past", () => {
  const job = { id: "job-1", status: "running", question: { key: "clarify:job-1:prompt-2" } };
  const out = resolveCard(card(), { jobOf: () => job, settled: () => false });
  assert.equal(out.closedWhy, CARD_LEFT_MOVED);
});

test("without a job list the row is left exactly as the store wrote it", () => {
  const out = resolveCard(card(), {});
  assert.equal(out.state, "open");
  assert.equal(out.leftover, undefined);
});

test("the card lists split the store's open rows into answerable and unplaced, with one outstanding count", () => {
  const entries = [
    { ...card(), status: "open", seq: 1 },
    { ...card({ requestId: "prompt-2", key: "clarify:job-2:prompt-2", jobId: "job-2", question: "second?" }), status: "open", seq: 2 },
    { ...card({ requestId: "prompt-3", key: "clarify:job-3:prompt-3", jobId: "job-3", question: "third?" }), status: "open", seq: 3 },
  ];
  const jobOf = (id) =>
    id === "job-1"
      ? { id, status: "running", question: { key: "clarify:job-1:prompt-1" } }
      : id === "job-2"
        ? { id, status: "running", question: { key: "clarify:job-2:prompt-2" } }
        : null;
  const out = clarifyCards(entries, { jobOf, settled: (j) => j.status !== "running" });
  assert.equal(out.outstanding, 2);
  assert.deepEqual(out.open.map((c) => c.requestId).sort(), ["prompt-1", "prompt-2"]);
  assert.deepEqual(out.unplaced.map((c) => c.requestId), ["prompt-3"]);
  assert.equal(out.unplaced[0].closedWhy, CARD_LEFT_GONE);
});

test("an empty store answers an empty card list without walking the history", () => {
  const out = clarifyCards([], {});
  assert.deepEqual(out, { open: [], late: [], unplaced: [], outstanding: 0 });
});

test("the route's cards read and its popup read come from one derivation", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-cards-"));
  try {
    const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json") });
    const asked = store.ask({
      key: "clarify:job-1:prompt-1",
      requestId: "prompt-1",
      jobId: "job-1",
      thread: "thread-1",
      agent: "hot-4",
      question: "a card with no turn?",
      choices: ["yes", "no"],
      askedAt: iso(NOW),
    });
    assert.equal(asked.status, "open");
    const parked = { id: "job-1", status: "running", question: { key: "clarify:job-1:prompt-1", requestId: "prompt-1" } };
    const gone = store.ask({
      key: "clarify:job-9:prompt-9",
      requestId: "prompt-9",
      jobId: "job-9",
      thread: "thread-9",
      agent: "hot-4",
      question: "a card whose turn is gone?",
      choices: ["yes", "no"],
      askedAt: iso(NOW),
    });
    assert.equal(gone.status, "open");
    const jobs = {
      clarifyHistory: store,
      list: () => [parked],
      get: (id) => (id === "job-1" ? parked : null),
    };
    const sent = [];
    const route = createClarifyHistoryRoutes({ jobs, sendJson: (_res, code, body) => sent.push({ code, body }) });
    const cardsUrl = new URL("http://127.0.0.1/api/clarify/history?cards=1");
    await route({ method: "GET", url: cardsUrl.pathname + cardsUrl.search }, {}, "/api/clarify/history", cardsUrl);
    const cards = sent.pop().body;
    assert.equal(cards.outstanding, 1, "the gone turn is not waiting on the reader");
    assert.deepEqual(cards.open.map((c) => c.requestId), ["prompt-1"]);
    assert.deepEqual(cards.unplaced.map((c) => c.requestId), ["prompt-9"]);
    assert.equal(cards.unplaced[0].closedWhy, CARD_LEFT_GONE);

    const fullUrl = new URL("http://127.0.0.1/api/clarify/history");
    await route({ method: "GET", url: fullUrl.pathname }, {}, "/api/clarify/history", fullUrl);
    const full = sent.pop().body;
    assert.equal(full.outstanding, 1);
    assert.deepEqual(full.open.map((c) => c.requestId), ["prompt-1"]);
    assert.deepEqual(full.unplaced.map((c) => c.requestId), ["prompt-9"]);
    const goneItem = full.items.find((i) => i.requestId === "prompt-9");
    assert.equal(goneItem.state, "closed", "the popup lists it as closed, never as unanswered");
    assert.equal(goneItem.closedWhy, CARD_LEFT_GONE);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
