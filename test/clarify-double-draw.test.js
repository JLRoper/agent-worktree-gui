// ONE CLARIFY QUESTION, ONE CARD: the fold that let the store copy draw beside the turn that already drew.
//
// Row assistant-3#1106, stage 2 of docs/reports/clarify-double-draw-2026-12-15.html. The fault is the FOLD, not the
// renderer order. One question has two records and two forms of one identity: the store row carries the gateway's
// prompt id as `requestId`, while the turn's closed record carried it only inside its key `clarify:<job>:<prompt id>`
// because `closeQuestion` wrote `questionDone` with no `requestId`. `drawnIds` counted a turn as drawing only while
// `question` was set and `questionDone` was not, so the shape that `questionAnswered` DOES draw (questionDone alone)
// counted as drawing nothing and the store copy was drawn too.
//
// What this file pins, against the SHIPPED fold (public/core/clarify-cards.js), the SHIPPED store body
// (public/board/conversation.js `storeCardTurn`) and the SHIPPED renderers sliced out of public/app.js:
//
//   1. a turn that ended with its question open draws its closed card, Re-ask and all, and the store copy is folded;
//   2. a store-only timed-out question, with no turn holding it, still draws its own trace and is not hidden;
//   3. both records with the id in two forms draw ONE card, and the turn record wins on the gateway id 79e865b590;
//   4. the report's case 4, an answered question whose store row is still open, also comes down from 2 to 1;
//   5. the HOLE is kept: a turn carrying BOTH question and questionDone draws neither, so the store copy still draws;
//   6. the writer puts the id on the closed record, so a record written from now on carries the field itself.
//
// The box count is the thing the reader saw: one box per question on the turn block plus one per store card the
// shipped fold leaves unplaced.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const THREAD = "wtgui-read-row-1091-in-assistant-2-3b666a";
const JOB = "6db46226";
const REQUEST = "79e865b590";
const KEY = `clarify:${JOB}:${REQUEST}`;
const ISO = (ms) => new Date(ms).toISOString();
const ASKED = Date.UTC(2026, 11, 14, 23, 3, 18, 724);
const CLOSED = Date.UTC(2026, 11, 14, 23, 8, 18, 758);
const ENDED = Date.UTC(2026, 11, 14, 23, 8, 50, 339);
const QUESTION = "Which document should stage 3 be built on?";
const CHOICES = ["the plan", "the report", "the changelog"];

// The store row, exactly the shape the client list held inside the window (seq 979, state open as the card list still
// said it). `status` stays closed: the durable row is never replayed as open, only the client copy still said so.
const storeRow = (over = {}) => ({
  seq: 979,
  key: KEY,
  requestId: REQUEST,
  jobId: JOB,
  thread: THREAD,
  status: "closed",
  state: "open",
  closedWhy: "timed out",
  closedAt: ISO(CLOSED),
  answer: "",
  answeredAt: null,
  question: QUESTION,
  choices: CHOICES,
  askedAt: ISO(ASKED),
  ...over,
});

// The turn's closed record as 2.23.9 stored it: no requestId field, the id only inside the key.
const closedTurn = (over = {}) => ({
  id: JOB,
  thread: THREAD,
  status: "done",
  endedAt: ISO(ENDED),
  question: null,
  questionDone: {
    answer: "",
    closed: true,
    key: KEY,
    jobId: JOB,
    thread: THREAD,
    why: "timed out",
    at: ISO(CLOSED),
    askedAt: ISO(ASKED),
    questionChars: QUESTION.length,
    questionCut: 0,
    choices: CHOICES,
    question: QUESTION,
  },
  ...over,
});

async function coreModule() {
  const coreSource = (await readFile(new URL("../public/core/clarify-cards.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  globalThis.window = globalThis;
  new Function(coreSource)();
  return globalThis.wtClarifyCards;
}

async function shipped() {
  const page = (await readFile(new URL("../public/app.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const scaffold = (await readFile(new URL("../public/board-scaffold.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const dom = (await readFile(new URL("../public/core/dom-format.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const conversation = (await readFile(new URL("../public/board/conversation.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");

  const C = await coreModule();

  // 2.23.9 has no `storeCardTurn`: on origin/main the slice raises, and the measurement below falls back to that
  // build's own body so the OLD box count can be read instead of the test dying on a marker. The next test pins that
  // this branch carries the shipped helper, so the fallback cannot quietly stand in for it here.
  let storeCardSlice = "";
  try {
    storeCardSlice = sliceBetween(conversation, "function storeCardTurn(card, thread, live) {", "\nfunction conversationHtml(conv) {");
  } catch {
    storeCardSlice = "";
  }

  const source = [
    sliceBetween(dom, "const esc = (s) =>", "\n// A path as a card"),
    sliceBetween(dom, "const OUT_URL_RE", "\nfunction fmtBytes"),
    sliceBetween(scaffold, "const LIVE_STATUS", "// An approval is only a question while"),
    sliceBetween(page, "const browserName =", "function paintQLook"),
    sliceBetween(page, "function questionLinks(q) {", "function questionPrompt("),
    sliceBetween(page, "const RECOMMENDED_RE", "// ---- the question box's look (Settings > Display)"),
    sliceBetween(page, 'function questionPrompt(turn, copy = "")', '// "~49m left"'),
    sliceBetween(page, "function fmtLeft(ms) {", "\n// One clock for the page"),
    sliceBetween(page, "function fmtClock(iso) {", "// A question that has just parked"),
    sliceBetween(page, "function questionAnswered(turn) {", "// Every card that draws this question"),
    storeCardSlice,
  ].join("\n");
  const returns = storeCardSlice
    ? "{ questionPrompt, questionEnded, questionAnswered, storeCardTurn }"
    : "{ questionPrompt, questionEnded, questionAnswered }";
  const build = new Function(
    "questionInFlight",
    "qLookState",
    "questionPicks",
    "questionDrafts",
    "questionBrowser",
    `${source}\nreturn ${returns};`,
  );
  const renderers = build(() => null, { typed: false }, new Map(), new Map(), null);

  // 2.23.9's store body: the job record spread over a placeholder `running` turn. Only the measurement on
  // origin/main reaches this; the shipped helper is what this branch draws with.
  const legacyStoreTurn = (card, job) => {
    const live = String(card.state || "") === "open";
    return live
      ? { id: String(card.jobId || ""), thread: THREAD, status: "running", ...(job || {}), question: { ...card }, questionDone: null }
      : { id: String(card.jobId || ""), status: "", endedAt: null, question: { ...card } };
  };
  const storeTurnFor = (card, turn) => {
    const live = String(card.state || "") === "open";
    if (renderers.storeCardTurn) return renderers.storeCardTurn(card, THREAD, live);
    const job = turn && String(turn.id || "") === String(card.jobId || "") ? turn : null;
    return legacyStoreTurn(card, job);
  };

  // The boxes the page draws for one turn: the turn block's own boxes, then one body for every store card the
  // SHIPPED fold leaves unplaced. This is public/board/conversation.js's filter and body decision, not a copy of
  // the rule: `drawnIds`/`idOf` decide, `storeCardTurn` builds the body from the card alone.
  const boxes = (turn, held = []) => {
    const turns = turn ? [turn] : [];
    const out = [];
    if (turn) {
      const prompt = renderers.questionPrompt(turn, "");
      const answered = renderers.questionAnswered(turn);
      if (prompt) out.push(prompt);
      if (answered) out.push(answered);
    }
    const drawn = C.drawnIds(turns);
    for (const card of held) {
      if (drawn.has(C.idOf(card))) continue;
      const live = String(card.state || "") === "open";
      const storeTurn = storeTurnFor(card, turn);
      const body = live ? renderers.questionPrompt(storeTurn, "@store") : renderers.questionEnded(storeTurn, "@store");
      if (body) out.push(body);
    }
    return out;
  };

  return { C, ...renderers, boxes };
}

// ---- 1. the turn-ended card keeps its one control and the store copy is folded ---------------------
test("case 1: a turn that ended with its question open draws ONE closed card, Re-ask and all", async () => {
  const { C, boxes } = await shipped();
  const turn = { id: JOB, thread: THREAD, status: "done", endedAt: ISO(ENDED), question: { key: KEY, requestId: REQUEST, question: QUESTION, choices: CHOICES, at: ISO(ASKED) }, questionDone: null };
  // The client still holds the store row open beside it: the turn did draw this card, so the fold must count it.
  const out = boxes(turn, [storeRow()]);
  assert.equal(out.length, 1, "one card, not the turn's trace plus the store's copy");
  assert.match(out[0], /class="turn-question-done is-closed is-ended"/);
  assert.match(out[0], new RegExp(`data-qreask="${KEY}"`), "the turn-ended card keeps its Re-ask button");
  assert.deepEqual([...C.drawnIds([turn])], [REQUEST], "the turn drew it, counted under the canonical id");
});

// ---- 2. a store-only timed-out question still draws its own trace ---------------------------------
test("case 2: a store-only timed-out question, with no turn holding it, still draws its trace", async () => {
  const { C, boxes } = await shipped();
  const gone = storeRow({ state: "closed", cardWhy: "the turn that asked it is no longer on this board" });
  const out = boxes(null, [gone]);
  assert.equal(out.length, 1, "the store is the only surface left, and it must draw");
  assert.match(out[0], /class="turn-question-done is-closed is-ended"/);
  assert.match(out[0], /the turn ended while this question was open/);
  assert.match(out[0], new RegExp(`data-qreask="${KEY}"`), "it keeps the Re-ask control too");
  assert.equal(C.drawnIds([]).size, 0);
});

// ---- the store card's body, pinned separately from the count -------------------------------------
test("the store card's liveness is the card's, never the job's status", async () => {
  const { storeCardTurn } = await shipped();
  assert.equal(typeof storeCardTurn, "function", "public/board/conversation.js builds the store body from the card");
  const live = storeCardTurn(storeRow(), THREAD, true);
  assert.equal(live.status, "running", "an open card stays live even when the job that asked it has ended");
  assert.equal(live.endedAt, null, "a live card has not ended");
  assert.equal(live.question.at, ISO(ASKED), "the store row's askedAt is the asked time the body prints");
  const dead = storeCardTurn(storeRow({ state: "closed" }), THREAD, false);
  assert.equal(dead.status, "");
  assert.equal(dead.endedAt, ISO(CLOSED), "a closed card says when the store closed it");
});

// ---- 3. both records, the id in two forms: one card, and the turn wins ---------------------------
test("case 3: both records with the id in two forms draw 2 to 1, and the turn wins on 79e865b590", async () => {
  const { C, boxes } = await shipped();
  const turn = closedTurn();
  const out = boxes(turn, [storeRow()]);

  assert.equal(out.length, 1, "2 boxes before, 1 after: the store copy is suppressed by name");
  assert.equal(C.idOf(storeRow()), REQUEST, "the store row's id is its requestId");
  assert.equal(C.idOf(turn.questionDone), REQUEST, "the turn record's id is parsed out of clarify:<job>:<prompt id>");
  assert.deepEqual([...C.drawnIds([turn])], [REQUEST], "THE TURN RECORD WINS: the canonical gateway id 79e865b590");
  assert.match(out[0], /class="turn-question-done is-closed"/, "the one card is the turn's closed trace");
  assert.match(out[0], /window ran out before this was answered/, "the turn's own closed trace, in its own words");

  // The suppression is by identity, never by turn id: a genuinely different prompt id on the same turn is a
  // different question and stays drawn by the store.
  const other = storeRow({ seq: 980, key: `clarify:${JOB}:aabbccdd11`, requestId: "aabbccdd11", question: "the other ask?" });
  assert.equal(boxes(turn, [other]).length, 2, "a different question is not hidden by this turn's id");
});

// ---- 4. the report's case 4: an answered question whose store row is still open -------------------
test("case 4: an answered question whose store row is still open draws 2 to 1, the turn's answer line", async () => {
  const { C, boxes } = await shipped();
  const turn = closedTurn();
  turn.questionDone = { ...turn.questionDone, answer: "the report" };
  const out = boxes(turn, [storeRow({ answer: "", answeredAt: null })]);
  assert.equal(out.length, 1, "the answer line and the store trace used to be two boxes; now one");
  assert.deepEqual([...C.drawnIds([turn])], [REQUEST], "the answered record carries the same canonical id");
  assert.match(out[0], /✓ answered: the report/, "the turn's answered line, unchanged in wording");
});

// ---- 5. the hole the fold must keep open ----------------------------------------------------------
test("case 5: a turn carrying both question and questionDone draws neither, so the store still draws", async () => {
  const { C, boxes } = await shipped();
  const turn = closedTurn({ question: { key: KEY, requestId: REQUEST, question: QUESTION, choices: CHOICES, at: ISO(ASKED) } });
  assert.equal(C.drawnIds([turn]).size, 0, "the hole: neither renderer draws this shape");
  const out = boxes(turn, [storeRow()]);
  assert.equal(out.length, 1, "the store copy is the only thing that can put the question in front of the reader");
  assert.match(out[0], /class="turn-question/, "and it is drawn as the live box the reader can act on");
});

// ---- 6. the writer puts the id on the closed record -----------------------------------------------
test("case 6: closeQuestion writes requestId onto questionDone, so both forms carry the field", async () => {
  const C = await coreModule();
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-double-draw-"));
  try {
    const jobs = new Jobs({
      config: { jobsFile: path.join(dir, "jobs.json"), clarifyHistoryFile: path.join(dir, "clarify-history.json") },
      onLog: () => {},
    });
    const j = {
      id: JOB,
      runId: `run-${JOB}`,
      thread: THREAD,
      status: "running",
      startedAt: ISO(ASKED),
      endedAt: null,
      lines: [],
      title: "the double draw",
      worktree: "oneUnanswered",
      assistantId: "assistant-3",
      question: null,
    };
    jobs.jobs.set(j.id, j);
    jobs.consume(j, { event: "clarify.request", prompt_id: REQUEST, question: QUESTION, choices: CHOICES, timeout_s: 300 });
    j.status = "done";
    const done = jobs.closeQuestion(j, { why: "timed out", at: ISO(CLOSED) });
    assert.equal(done.key, KEY, "the key is still written");
    assert.equal(done.requestId, REQUEST, "and now the gateway's prompt id is a field of its own");
    // The store row and the closed record answer the same id, whichever form each one carried.
    assert.equal(C.idOf(done), C.idOf(storeRow()));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
