// THE CLARIFY POPUP ANSWERS A CARD: one route, one body, a receipt in place, and a refusal that keeps the card.
//
// The popup could list a card and jump to its turn, but the controls that ANSWER it lived only on the turn - the one
// surface that sometimes fails to draw the card. So this pins the two surfaces together:
//
//   1. a choice in the popup posts EXACTLY the body a choice on the turn's card posts, to the same route, through the
//      same function (public/app.js `answerRunQuestion`). The popup holds no copy of the answer logic: its source
//      names no answer route at all;
//   2. a refused answer (askerGone, or any other refusal) draws the panel's sentence in the popup and DOES NOT remove
//      the card: it is still open, still answerable, and the row still draws its buttons;
//   3. an answered card leaves the waiting count and appears as its receipt on the same paint ("answered: <label>",
//      with the time), and the count still matches what is open;
//   4. answering from the popup while the turn is open repaints the turn's own card with no reload, because the call
//      the popup makes is the one whose ok path clears every copy of the card;
//   5. a store read that lands before the record is written keeps the receipt in front of the reader, and the store's
//      own record wins the moment it says the card is settled.
//
// WHAT IS SHIPPED CODE HERE. The popup's own functions and the page's answer function are sliced out of
// public/clarify-history.js and public/app.js and run with the same free names the page supplies (the harness pattern
// test/clarify-no-preference.test.js uses), and the pure answer module is imported from public/core/. Only the
// transport and the DOM paint are stubs, so a change that makes the popup post its own body, invent its own refusal or
// keep a live button on a refused card fails here rather than in the browser.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";

await import("../public/core/clarify-choice.js");
await import("../public/core/clarify-cards.js");
await import("../public/core/clarify-history.js");
await import("../public/core/clarify-answer-card.js");

const Core = globalThis.wtClarifyHistory;
const A = globalThis.wtClarifyAnswerCard;
const choice = globalThis.wtClarifyChoice;

const NOW = Date.UTC(2026, 11, 4, 20, 42);
const iso = (ms) => new Date(ms).toISOString();
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const popupSource = async () => (await readFile(new URL("../public/clarify-history.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const pageSource = async () => (await readFile(new URL("../public/app.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");

/** One open store row, in the shape the route sends (an item: one per question, its id on the record). */
const openEntry = (over = {}) => ({
  seq: 60,
  key: "clarify:t1:p1",
  requestId: "p1",
  jobId: "t1",
  thread: "wt-clarify-gate",
  agent: "the clarify gate's agent",
  tree: "wt-clarify",
  assistantId: "assistant-1",
  assistantName: "Assistant #1",
  question: "Land it on the turn that asked, or only on the agent?",
  choices: ["the turn that asked", "only the agent"],
  askedAt: iso(NOW - 20 * 60_000),
  status: "open",
  state: "open",
  answer: "",
  answeredAt: null,
  ...over,
});

/**
 * The popup's own answer function, with the popup's state and the page's answer function supplied by the caller. The
 * REAL clarifyCardsAnswered is shipped in too (sliced from the same file), so the waiting count is measured on the
 * code the page runs rather than on a stub that agrees with the test.
 */
async function answerHarness({ out = { ok: true, answer: "" }, entries = [], cards = [], pending = 0 } = {}) {
  const source = await popupSource();
  const answerSource = sliceBetween(source, "async function clarifyHistoryAnswer(", "// ---- the re-ask:");
  const cardsSource = sliceBetween(source, "const clarifyCardId =", "async function clarifyHistoryRefreshCount");
  const clarifyHist = {
    entries,
    active: 0,
    folds: new Set(),
    reasking: new Set(),
    answering: new Set(),
    refusals: new Map(),
    localAnswered: new Map(),
    cards: { open: cards, unplaced: [], at: NOW },
    pending,
  };
  const setClarifyPending = (n) => {
    clarifyHist.pending = Math.max(0, Math.floor(Number(n) || 0));
  };
  const buildCards = new Function("window", "clarifyHist", "setClarifyPending", `${cardsSource}\nreturn { clarifyCardsAnswered };`);
  // `window` is the global the shipped card helpers read (public/core/clarify-cards.js attaches itself to it in a
  // browser); this process has none, so the harness lends it one.
  const { clarifyCardsAnswered } = buildCards(globalThis, clarifyHist, setClarifyPending);
  const calls = [];
  let paints = 0;
  const build = new Function(
    "chCore",
    "chAnswer",
    "clarifyHist",
    "paintClarifyHistory",
    "answerRunQuestion",
    "clarifyCardsAnswered",
    `${answerSource}\nreturn { clarifyHistoryAnswer };`,
  );
  const { clarifyHistoryAnswer } = build(
    () => Core,
    () => A,
    clarifyHist,
    () => {
      paints += 1;
    },
    async (id, answer, requestId, box) => {
      calls.push({ id, answer, requestId, box });
      return out;
    },
    clarifyCardsAnswered,
  );
  return { clarifyHist, calls, answer: clarifyHistoryAnswer, paints: () => paints };
}

/** The popup's shipped row renderer, over a state the caller already holds. */
async function rowHarness(clarifyHist) {
  const source = await popupSource();
  const rowSource = sliceBetween(source, "function chRowShell(", "// Repaint the list");
  const build = new Function(
    "chCore",
    "chAnswer",
    "chEsc",
    "clarifyHist",
    `${rowSource}\nreturn { clarifyHistoryRowHtml, chChoicesHtml, chAnswerNote };`,
  );
  return build(() => Core, () => A, esc, clarifyHist);
}

/** The page's shipped answer function, with a captured transport and a captured repaint. */
async function turnHarness() {
  const source = await pageSource();
  const body = sliceBetween(source, "async function answerRunQuestion(", "\nasync function askOwnerQuestion(");
  const posted = [];
  const repainted = [];
  const apiFetch = async (url, opts) => {
    const sent = JSON.parse(opts.body);
    posted.push({ url, body: sent });
    return { ok: true, json: async () => ({ ok: true, answer: sent.answer }) };
  };
  const build = new Function(
    "questionFlights",
    "questionFlightKey",
    "paintQuestionFlight",
    "apiFetch",
    "questionCardsFor",
    "showBanner",
    "forgetQuestionScratch",
    "applyQuestionAnswered",
    "wtClarifyAnswerCard",
    `${body}\nreturn { answerRunQuestion };`,
  );
  const { answerRunQuestion } = build(
    new Map(),
    (turn, request) => `${turn}:${request || ""}`,
    () => {},
    apiFetch,
    () => new Set(),
    () => {},
    () => {},
    (turn, request, answer) => repainted.push([turn, request, answer]),
    A,
  );
  return { answerRunQuestion, posted, repainted };
}

// ---- 1. one body, both surfaces ---------------------------------------------------------------------------------
test("a choice in the popup posts exactly what the turn's own control posts", async () => {
  const turn = await turnHarness();
  await turn.answerRunQuestion("t1", "the turn that asked", "p1", null);
  assert.equal(turn.posted.length, 1, "one press, one answer");
  assert.equal(turn.posted[0].url, "/api/jobs/answer", "the clarify answer route, not the approval route");

  const popup = await answerHarness({ out: { ok: true, answer: "the turn that asked" }, entries: [openEntry()] });
  await popup.answer(60, "the turn that asked");
  assert.equal(popup.calls.length, 1, "the popup answers through the page's own function, once");
  assert.deepEqual(
    { id: popup.calls[0].id, answer: popup.calls[0].answer, requestId: popup.calls[0].requestId },
    turn.posted[0].body,
    "the body a popup choice sends IS the body a turn's choice sends",
  );
  assert.equal(popup.calls[0].box, null, "there is no turn card to grey from the popup, and the page's paint finds every copy");

  // The popup never posts the route itself: the answer logic has one home.
  assert.doesNotMatch(await popupSource(), /\/api\/jobs\/answer/, "the popup holds no copy of the answer route");
  // And the body is the module's own spelling, not a second one written in the popup.
  assert.deepEqual(A.payload(openEntry(), "the turn that asked"), { id: "t1", answer: "the turn that asked", requestId: "p1" });
});

test("the popup draws the turn's choices with the no-preference answer last", async () => {
  const state = { entries: [openEntry()], active: 0, folds: new Set(), reasking: new Set(), answering: new Set(), refusals: new Map(), localAnswered: new Map() };
  const row = await rowHarness(state);
  const html = row.clarifyHistoryRowHtml(state.entries[0], 0);
  const values = [...html.matchAll(/data-chvalue="([^"]*)"/g)].map((m) => m[1].replace(/&#39;/g, "'"));
  assert.deepEqual(values, ["the turn that asked", "only the agent", choice.NO_PREFERENCE], "the offered labels, then no-preference last");
  assert.match(html, /class="ch-choice ch-opt is-any"/, "the no-preference answer keeps its own dashed shape, in the rows' own box");
  assert.equal((html.match(/<button type="button"/g) || []).length, 3, "every choice is a press, not a label");
});

// ---- 2. a multi-select card keeps the shape the tool decodes ----------------------------------------------------
test("a multi-select card answers as a one-item array, the shape the clarify tool decodes", async () => {
  const entry = openEntry({ multiSelect: true });
  const popup = await answerHarness({ out: { ok: true, answer: "only the agent" }, entries: [entry] });
  await popup.answer(60, "only the agent");
  assert.deepEqual(popup.calls[0].answer, ["only the agent"], "one press is the one-item array a single tick and Send posts");
  const turn = await turnHarness();
  await turn.answerRunQuestion("t1", ["only the agent"], "p1", null);
  assert.deepEqual(turn.posted[0].body.answer, ["only the agent"], "and the turn's own control posts the same shape");
  assert.equal(popup.clarifyHist.entries[0].state, "answered", "the receipt names the answer the route accepted");
});

// ---- 3. a refusal keeps the card --------------------------------------------------------------------------------
test("a refused answer is drawn in the popup and does not remove the card", async () => {
  const text = "the asker is gone - nobody is collecting answers for this request; dismiss the card";
  const popup = await answerHarness({ out: { ok: false, askerGone: true, error: text }, entries: [openEntry()] });
  const done = await popup.answer(60, "the turn that asked");
  assert.equal(done, false, "a refusal is not an answer");
  assert.equal(popup.clarifyHist.refusals.get(60), text, "the panel's own sentence is what the row draws");
  assert.equal(Core.stateOf(popup.clarifyHist.entries[0]), "open", "the card is still waiting");
  assert.equal(popup.clarifyHist.localAnswered.size, 0, "no receipt for an answer that did not land");
  assert.equal(popup.clarifyHist.answering.size, 0, "the press is released, so the reader can answer again");

  const row = await rowHarness(popup.clarifyHist);
  const html = row.clarifyHistoryRowHtml(popup.clarifyHist.entries[0], 0);
  assert.match(html, /class="ch-refusal mono" role="alert"/, "the refusal is drawn in the row");
  assert.match(html, /the asker is gone/, "with the panel's sentence");
  assert.equal((html.match(/data-chanswer="60"/g) || []).length, 3, "and the card stays answerable");
  assert.doesNotMatch(html, /is-answered/, "a refusal never reads as an answer");
});

test("a refusal with no sentence still says the card is waiting, and never invents an answer", async () => {
  const popup = await answerHarness({ out: { ok: false }, entries: [openEntry()] });
  assert.equal(await popup.answer(60, "only the agent"), false);
  assert.match(popup.clarifyHist.refusals.get(60), /the panel refused the answer, so the card is still waiting/);
  assert.equal(Core.stateOf(popup.clarifyHist.entries[0]), "open");
});

// ---- 3. the receipt, and the count on the same paint ------------------------------------------------------------
test("an answered card leaves the waiting count and appears as its receipt, on the same paint", async () => {
  const other = openEntry({ seq: 59, key: "clarify:t2:p2", requestId: "p2", jobId: "t2", thread: "wt-other", question: "Which side first?" });
  const cardOne = { requestId: "p1", key: "clarify:t1:p1", jobId: "t1", thread: "wt-clarify-gate", state: "open" };
  const cardTwo = { requestId: "p2", key: "clarify:t2:p2", jobId: "t2", thread: "wt-other", state: "open" };
  const popup = await answerHarness({
    out: { ok: true, answer: "the turn that asked" },
    entries: [openEntry(), other],
    cards: [cardOne, cardTwo],
    pending: 2,
  });

  await popup.answer(60, "the turn that asked");

  const answered = popup.clarifyHist.entries.find((e) => e.seq === 60);
  assert.equal(Core.stateOf(answered), "answered", "the row the reader pressed is an answered row");
  assert.equal(answered.answer, "the turn that asked");
  assert.ok(answered.answeredAt, "with the time it landed");
  const stillOpen = popup.clarifyHist.entries.filter((e) => Core.stateOf(e) === "open");
  assert.deepEqual(stillOpen.map((e) => e.seq), [59], "the other card is untouched");
  assert.equal(popup.clarifyHist.pending, stillOpen.length, "the waiting count matches what is still open, on this paint");
  assert.equal(popup.clarifyHist.answering.size, 0, "the press is released");

  const row = await rowHarness(popup.clarifyHist);
  const html = row.clarifyHistoryRowHtml(answered, 0);
  assert.match(html, /class="ch-row is-answered/, "it is drawn as the answered row it will be after the poll");
  assert.match(html, /class="ch-mark ch-mark-answered ch-state"[^>]*>answered</, "marked answered, as a word in the band");
  assert.match(html, /class="ch-answer">the turn that asked</, "with the answer standing out");
  assert.match(html, /class="ch-when mono">answered by the reader · \d\d:\d\d</, "and the receipt's time");
  assert.match(
    row.clarifyHistoryRowHtml({ ...answered, answeredBy: "reader" }, 0),
    /answered by the reader · \d\d:\d\d/,
    "the store's own by id reads as a sentence, not as 'answered by reader'",
  );
  assert.doesNotMatch(html, /data-chanswer/, "no live button is left on an answered card");

  const receipt = A.receipt(answered.answer, answered.answeredAt);
  assert.match(receipt, /^answered: the turn that asked - \d\d:\d\d$/, "one line: what was answered, and when");
});

// ---- 4. the turn's own card, with no reload ---------------------------------------------------------------------
test("a popup answer clears the turn's own card through the page's one answer path", async () => {
  const turn = await turnHarness();
  await turn.answerRunQuestion("t1", "the turn that asked", "p1", null);
  assert.deepEqual(
    turn.repainted,
    [["t1", "p1", "the turn that asked"]],
    "applyQuestionAnswered is what clears every copy of the card on the console, so the open turn repaints with no reload",
  );
  const answerSource = sliceBetween(await popupSource(), "async function clarifyHistoryAnswer(", "// ---- the re-ask:");
  assert.match(answerSource, /answerRunQuestion\(/, "the popup reaches that path by its own name");
});

test("a second press while the first is in flight is refused, not sent twice", async () => {
  const popup = await answerHarness({ out: { ok: true, answer: "the turn that asked" }, entries: [openEntry()] });
  popup.clarifyHist.answering.add(60);
  assert.equal(await popup.answer(60, "the turn that asked"), false);
  assert.equal(popup.calls.length, 0, "nothing was sent");
});

// ---- 6. the count while the store catches up ------------------------------------------------------------------
test("a receipt keeps the waiting count honest while the store read still says open", async () => {
  const source = await popupSource();
  const cardsSource = sliceBetween(source, "const clarifyCardId =", "async function clarifyHistoryRefreshCount");
  const receipts = new Map([["p1", { answer: "the turn that asked", at: iso(NOW), ms: NOW }]]);
  const state = { cards: { open: [], unplaced: [], at: 0 }, localAnswered: receipts, pending: 0 };
  const build = new Function(
    "window",
    "clarifyHist",
    "setClarifyPending",
    "renderConversation",
    "assistantSessionFor",
    `${cardsSource}\nreturn { clarifyCardsApply };`,
  );
  const { clarifyCardsApply } = build(
    globalThis,
    state,
    (n) => {
      state.pending = n;
    },
    () => {},
    () => null,
  );
  const listedOpen = { open: [{ requestId: "p1", key: "clarify:t1:p1", jobId: "t1", thread: "th", state: "open" }], unplaced: [], outstanding: 1 };

  clarifyCardsApply(listedOpen);
  assert.deepEqual(state.cards.open, [], "the answered card leaves the answerable list, so the console drops its box");
  assert.equal(state.pending, 0, "and the count is what is actually waiting, not the store's stale 1");

  clarifyCardsApply(listedOpen);
  assert.equal(state.pending, 0, "still not counted while the store has not written the answer");
  assert.equal(receipts.size, 1, "and the receipt is still held");

  clarifyCardsApply({ open: [], unplaced: [], outstanding: 0 });
  assert.equal(receipts.size, 0, "once the store stops listing it open, its record replaces the receipt");
  assert.equal(state.pending, 0);
});

// ---- 7. the store catches up ------------------------------------------------------------------------------------
test("a store read keeps the receipt until the store's own record says the card is settled", () => {
  const receipts = new Map([["p1", { answer: "the turn that asked", at: iso(NOW), ms: NOW, by: "the reader", via: "" }]]);
  const open = { requestId: "p1", key: "clarify:t1:p1", jobId: "t1", state: "open", choices: ["a", "b"] };

  const lagging = A.withReceipts([open], receipts, { now: NOW + 1000 });
  assert.equal(lagging[0].state, "answered", "the reader is not shown a live box for an answer already taken");
  assert.equal(lagging[0].answer, "the turn that asked");
  assert.equal(receipts.size, 1, "the receipt is held while the store still says open");

  const settled = { ...open, state: "answered", answer: "the turn that asked", answeredAt: iso(NOW) };
  const after = A.withReceipts([settled], receipts, { now: NOW + 2000 });
  assert.deepEqual(after[0], settled, "the store's record wins");
  assert.equal(receipts.size, 0, "and the local receipt is dropped");

  const stale = new Map([["p1", { answer: "the turn that asked", at: iso(NOW), ms: NOW }]]);
  const dropped = A.withReceipts([open], stale, { now: NOW + 5 * 60_000 });
  assert.equal(dropped[0].state, "open", "a receipt older than the window does not stand forever");
  assert.equal(stale.size, 0);
});

// ---- 8. a refusal is words, and an expiry is not a refusal ---------------------------------------------------------
// The gateway's error envelope puts its machine code in `message` as well as in `code`
// (api_server_authority_runs.store_error_response), so a route that forwards `error.message` hands the card
// `approval_not_pending`. Row 1124's card drew exactly that in red, under choices that still pressed. `verdict` is the
// one place both surfaces read a refusal, so the rule lives here: a value that reads as a code is a code, never words.
test("a refusal never prints the gateway's machine word, and an expiry closes the card", () => {
  const envelope = { ok: false, code: "approval_not_pending", error: "approval_not_pending" };
  const expired = A.verdict(envelope, { now: NOW });
  assert.equal(expired.ok, false);
  assert.equal(expired.code, "approval_not_pending", "the code is kept for a log, never for the card");
  assert.equal(expired.expired, true, "the wait is over, not just the press");
  assert.equal(expired.keepsCard, false, "so no surface keeps an answerable copy of it");
  assert.match(expired.text, / /, "the card is handed a sentence");
  assert.doesNotMatch(expired.text, /^[a-z][a-z0-9_]*$/, "and never a bare machine word");
  assert.match(expired.text, /window ran out before this was answered - nothing was sent/, "the panel's own words");

  // A code nobody has words for still gets words: the fallback is a sentence, not the code.
  const unknown = A.verdict({ ok: false, code: "something_new", error: "something_new" }, { now: NOW });
  assert.equal(unknown.expired, false);
  assert.equal(unknown.keepsCard, true, "an unknown refusal is not an expiry");
  assert.doesNotMatch(unknown.text, /something_new/, "the reader never reads the code");
  assert.match(unknown.text, /refused the answer/, "the fallback says what happened");

  // A refusal whose route wrote whole words keeps them: the panel's own sentence is not overwritten.
  const words = A.verdict({ ok: false, code: "answer_in_flight", error: "an answer for this question is already on its way to the gateway" }, { now: NOW });
  assert.equal(words.text, "an answer for this question is already on its way to the gateway");
  assert.equal(words.keepsCard, true);

  // asker_gone is the one refusal that must still keep its card: nobody collects the answer yet, the wait is not over.
  const gone = A.verdict({ ok: false, code: "asker_gone", error: "asker_gone" }, { now: NOW });
  assert.equal(gone.askerGone, true);
  assert.equal(gone.keepsCard, true, "the card still waits for an owner to come back");
  assert.match(gone.text, /asker is gone/);
});
