// A LIVE clarify card is drawn INSIDE its own turn, and the box at the top of the console is only what is left
// when the turn that asked is gone.
//
// Row assistant-3#1122. The reader's console drew a live ask in a box at the TOP of the card, under the head
// "this turn's own record does not draw this card, so it is drawn here", while the turn that asked sat three lines
// below with nothing in it. The fold (public/core/clarify-cards.js `drawnIds`) asks one question - "does a turn
// already draw this card" - and it can only answer from the page's own copy of the turn. When that copy does not
// carry the ask, the card falls through to the top box, and the reader answers a question that is not in the turn it
// came from. Measured states in which the copy does not carry it: a job record restored from disk (`questionDone` is
// persisted, `question` is not, lib/jobs/persist.js) and any page whose copy predates the ask.
//
// WHAT THIS PINS:
//   1. a live ask drawn on a turn that carries it: one box, inside the turn, nothing at the top;
//   2. THE DEFECT: a live store card whose turn is on the page but whose copy carries no ask - still drawn inside
//      that turn, still nothing at the top, and answerable (its buttons carry the gateway's request id);
//   3. a card whose turn is NOT on the board: the top box, with its own sentence, and nothing inside a turn;
//   4. an answered question next to a stale open store copy: ONE body, the turn's answered line;
//   5. a card whose turn is on another page of the thread: the away block, not the top box;
//   6. placement is by jobId and the fold is by the gateway prompt id, in either of its two recorded forms.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const THREAD = "wtgui-read-row-1122-live-inline";
const TURN = "4c0ed47e";
const REQUEST = "955df2892f";
const KEY = `clarify:${TURN}:${REQUEST}`;
const ISO = (ms) => new Date(ms).toISOString();
const ASKED = Date.UTC(2026, 11, 15, 23, 53, 57, 89);
const ANSWERED = Date.UTC(2026, 11, 15, 23, 54, 46, 848);
const QUESTION = "Should the card be drawn inside the turn that asked it?";
const CHOICES = ["Inside the turn (Recommended)", "In the top box", "Somewhere else", "Doesn't matter"];

// The store card as the console's list holds it: the gateway prompt id as `requestId`, the asking turn as `jobId`.
const storeCard = (over = {}) => ({
  seq: 1045,
  key: KEY,
  requestId: REQUEST,
  jobId: TURN,
  thread: THREAD,
  status: "open",
  state: "open",
  question: QUESTION,
  choices: CHOICES,
  askedAt: ISO(ASKED),
  ...over,
});

// The page's turn object, carrying the ask (what a live job frame delivers).
const askedTurn = (over = {}) => ({
  id: TURN,
  thread: THREAD,
  status: "running",
  startedAt: ISO(ASKED - 300_000),
  question: { key: KEY, requestId: REQUEST, question: QUESTION, choices: CHOICES, at: ISO(ASKED), askedAt: ISO(ASKED) },
  questionDone: null,
  ...over,
});

// The same turn as a page can hold it when its copy lost the ask: no question and no closed record either.
const strippedTurn = (over = {}) => ({ id: TURN, thread: THREAD, status: "running", startedAt: ISO(ASKED - 300_000), question: null, questionDone: null, ...over });

async function core() {
  const src = (await readFile(new URL("../public/core/clarify-cards.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  globalThis.window = globalThis;
  new Function(src)();
  return globalThis.wtClarifyCards;
}

// The shipped renderers and the shipped store body, sliced exactly as test/clarify-double-draw.test.js slices them.
async function shipped() {
  const page = (await readFile(new URL("../public/app.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const scaffold = (await readFile(new URL("../public/board-scaffold.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const dom = (await readFile(new URL("../public/core/dom-format.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const conversation = (await readFile(new URL("../public/board/conversation.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const turnQuestion = (await readFile(new URL("../public/turn-question.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const C = await core();
  const storeCardSlice = sliceBetween(conversation, "function storeCardTurn(card, thread, live) {", "\nfunction conversationHtml(conv) {");
  const fmtClockSlice = turnQuestion.slice(turnQuestion.indexOf("function fmtClock(iso) {"));
  const source = [
    sliceBetween(dom, "const esc = (s) =>", "\n// A path as a card"),
    sliceBetween(dom, "const OUT_URL_RE", "\nfunction fmtBytes"),
    sliceBetween(scaffold, "const LIVE_STATUS", "// An approval is only a question while"),
    sliceBetween(page, "const browserName =", "function paintQLook"),
    sliceBetween(page, "function questionLinks(q) {", "function questionPrompt("),
    sliceBetween(page, "const RECOMMENDED_RE", "// ---- the question box's look (Settings > Display)"),
    sliceBetween(page, 'function questionPrompt(turn, copy = "")', '// "~49m left"'),
    sliceBetween(page, "function fmtLeft(ms) {", "\n// One clock for the page"),
    fmtClockSlice,
    sliceBetween(page, "function questionAnswered(turn) {", "// Every card that draws this question"),
    storeCardSlice,
  ].join("\n");
  const build = new Function("questionInFlight", "qLookState", "questionPicks", "questionDrafts", "questionBrowser", `${source}\nreturn { questionPrompt, questionEnded, questionAnswered, storeCardTurn };`);
  const renderers = build(() => null, { typed: false }, new Map(), new Map(), null);
  return { C, conversation, renderers };
}

// WHAT THE CARD DRAWS, in the three places public/board/conversation.js puts a clarify body:
//   inTurn  the body inside the turn's own block (or its pinned copy),
//   away    the body above the page for a turn the reader is not looking at,
//   top     the fallback box, for a card no turn on the board holds.
// The placement itself is the SHIPPED `byTurn`; this only mirrors which of the three places the console hands each
// card to, from the same `pageIds`/`pinnedIds` sets it builds.
function draw(C, renderers, { turns, cards, page = null, pinned = [] }) {
  const drawn = C.drawnIds(turns);
  const unplaced = cards.filter((c) => !drawn.has(C.idOf(c)));
  const place = C.byTurn(unplaced, turns);
  const pageIds = new Set((page || turns).map((t) => t.id));
  const pinnedIds = new Set(pinned.map((t) => t.id));
  const body = (c, copy) => {
    const live = String(c.state || "") === "open";
    const storeTurn = renderers.storeCardTurn(c, THREAD, live);
    return live ? renderers.questionPrompt(storeTurn, copy) : renderers.questionEnded(storeTurn, copy);
  };
  const storeAsk = (t, copy) => (place.placed.get(String(t.id)) || []).map((c) => body(c, copy)).join("");
  const inTurn = [];
  const away = [];
  for (const t of turns) {
    const own = renderers.questionPrompt(t, "") + renderers.questionAnswered(t);
    if (pageIds.has(t.id)) inTurn.push(own + storeAsk(t, "@turn"));
    else if (pinnedIds.has(t.id)) inTurn.push(own + storeAsk(t, "@pin@turn"));
    else away.push(renderers.questionPrompt(t, "away") + storeAsk(t, "away"));
  }
  const top = place.gone.map((c) => body(c, "@store"));
  return { inTurn: inTurn.filter(Boolean), away: away.filter(Boolean), top };
}

// ---- 1. a live ask, drawn inside the turn that carries it -----------------------------------------
test("case 1: a live turn carrying its ask draws the card inside the turn, and nothing at the top", async () => {
  const { C, renderers } = await shipped();
  const out = draw(C, renderers, { turns: [askedTurn()], cards: [storeCard()] });
  assert.equal(out.inTurn.length, 1, "the turn block draws it");
  assert.match(out.inTurn[0], /class="turn-question"/);
  assert.match(out.inTurn[0], /waiting on you/);
  assert.equal(out.top.length, 0, "nothing is drawn at the top of the console");
  assert.equal(out.away.length, 0);
});

// ---- 2. THE DEFECT: the page's copy of the turn lost the ask --------------------------------------
test("case 2: a live store card whose turn copied no ask is still drawn inside that turn, not at the top", async () => {
  const { C, renderers } = await shipped();
  const out = draw(C, renderers, { turns: [strippedTurn()], cards: [storeCard()] });
  assert.equal(out.top.length, 0, "the reader's box at the top is gone: the card has a turn on this board");
  assert.equal(out.inTurn.length, 1, "the turn block carries it");
  assert.match(out.inTurn[0], /class="turn-question"/, "and it is the live box, not a trace");
  assert.match(out.inTurn[0], /data-qrequest="955df2892f"/, "answerable: the body keeps the gateway's prompt id");
  // the placement is the turn's own id, which is the one fact both records carry
  assert.deepEqual([...C.byTurn([storeCard()], [strippedTurn()]).placed.keys()], [TURN]);
  assert.deepEqual(C.byTurn([storeCard()], [strippedTurn()]).gone, []);
});

// ---- 3. a turn that is gone keeps the top box, with its own sentence -------------------------------
test("case 3: a card whose turn is gone gets the top box, and no turn block draws it", async () => {
  const { C, renderers } = await shipped();
  const turn = strippedTurn({ id: "someone-else" });
  const out = draw(C, renderers, { turns: [turn], cards: [storeCard()] });
  assert.equal(out.inTurn.length, 0);
  assert.equal(out.top.length, 1, "the fallback box is still the only surface for a card with no turn");
  assert.match(out.top[0], /class="turn-question"/, "a live card still offers its answer");
  assert.deepEqual(C.byTurn([storeCard()], [turn]).gone.map((c) => C.idOf(c)), [REQUEST]);
  assert.equal(C.turnLabel(storeCard(), [turn]), `turn ${TURN} is no longer on this board`, "and the head names the turn as gone");
  // the top box's own sentence, asserted on the shipped source: no more "drawn here" for a turn that is on the page
  const src = (await readFile(new URL("../public/board/conversation.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  assert.doesNotMatch(src, /this turn's own record does not draw this card/, "the old sentence is gone");
  assert.match(src, /the turn that asked it is no longer on this board/, "the top box says what it is for");
  assert.match(src, /storePlace\.gone/, "and it draws only the cards no turn on the board holds");
});

// ---- 4. an answered question draws once: the turn's line, never the store's stale copy -------------
test("case 4: an answered card draws once, in its turn, even while the store row still says open", async () => {
  const { C, renderers } = await shipped();
  const turn = askedTurn({
    status: "running",
    question: null,
    questionDone: { answer: "Inside the turn (Recommended)", at: ISO(ANSWERED), key: KEY, requestId: REQUEST, closed: true },
  });
  const out = draw(C, renderers, { turns: [turn], cards: [storeCard()] });
  assert.equal(out.inTurn.length, 1);
  assert.match(out.inTurn[0], /✓ answered: Inside the turn/);
  assert.equal(out.top.length, 0, "the stale store copy is folded by the answered record's own id");
  assert.deepEqual([...C.drawnIds([turn])], [REQUEST]);
});

// ---- 5. a turn on another page of the thread keeps the away block ---------------------------------
test("case 5: an off-page turn's live card is drawn in the away block, not the top box", async () => {
  const { C, renderers } = await shipped();
  const older = strippedTurn({ id: "turn-old", startedAt: ISO(ASKED - 900_000) });
  const newest = askedTurn({
    question: { key: `clarify:${TURN}:another-prompt`, requestId: "another-prompt", question: "A second, different question?", choices: CHOICES, at: ISO(ASKED), askedAt: ISO(ASKED) },
  });
  const out = draw(C, renderers, { turns: [older, newest], cards: [storeCard({ jobId: "turn-old" })], page: [newest] });
  assert.equal(out.top.length, 0, "the card has a turn on the board, so it never reaches the top box");
  assert.equal(out.away.length, 1, "the page the reader is on draws it above itself, naming the turn");
  assert.match(out.away[0], /class="turn-question"/);
  assert.match(out.away[0], /data-qrequest="955df2892f"/, "and it is answerable from there");
  assert.equal(out.inTurn.length, 1, "the page's own turn still draws its own ask");
  assert.match(out.inTurn[0], /waiting on you/);
});

// ---- 6. the two identities: placement by jobId, fold by the gateway prompt id ----------------------
test("case 6: placement matches by jobId and the fold matches the prompt id in either recorded form", async () => {
  const { C } = await shipped();
  // idOf: a store row carries the id as `requestId`; an older turn's closed record carries it only inside the key.
  assert.equal(C.idOf(storeCard()), REQUEST);
  assert.equal(C.idOf({ key: KEY }), REQUEST, "the key's third segment is the same id");
  assert.equal(C.idOf({ requestId: REQUEST, key: "clarify:x:y" }), REQUEST, "the field wins when both are present");
  // drawnIds: an open record, and a closed one, both count their own card as drawn.
  assert.deepEqual([...C.drawnIds([askedTurn()])], [REQUEST]);
  assert.deepEqual([...C.drawnIds([askedTurn({ question: null, questionDone: { key: KEY, answer: "x" } })])], [REQUEST]);
  // byTurn: a card is placed by the turn it names even when its request id is one the turn's copy never saw.
  const otherAsk = storeCard({ requestId: "a-different-prompt", key: "clarify:4c0ed47e:a-different-prompt" });
  const place = C.byTurn([otherAsk], [askedTurn()]);
  assert.deepEqual([...place.placed.keys()], [TURN], "same turn, so the card belongs in it");
  assert.deepEqual(place.gone, []);
  // ...and a card with no jobId at all can only be drawn at the top.
  assert.deepEqual(C.byTurn([{ requestId: REQUEST }], [askedTurn()]).gone.length, 1);
});
