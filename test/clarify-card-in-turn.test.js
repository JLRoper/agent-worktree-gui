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
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";
import { ClarifyHistory } from "../lib/clarify-history.js";

const THREAD = "wtgui-read-row-1122-live-inline";
const TURN = "4c0ed47e";
const REQUEST = "955df2892f";
const KEY = `clarify:${TURN}:${REQUEST}`;
const ISO = (ms) => new Date(ms).toISOString();
const ASKED = Date.UTC(2026, 11, 15, 23, 53, 57, 89);
const ANSWERED = Date.UTC(2026, 11, 15, 23, 54, 46, 848);
// The closed record's own stamp and the re-ask's, so the one line's two clocks are both measured, not invented.
const CLOSED = Date.UTC(2026, 11, 15, 23, 54, 46, 848);
const REASKED = Date.UTC(2026, 11, 15, 23, 58, 12);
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
async function shipped({ reaskFor = () => null, open = new Set() } = {}) {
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
  const build = new Function(
    "questionInFlight",
    "qLookState",
    "questionPicks",
    "questionDrafts",
    "questionBrowser",
    // The store's own record, read by the card (public/clarify-history.js `clarifyReaskFor` in the page), and the
    // strips the reader has opened (public/app.js `questionReaskOpen`). Both page bindings, passed in because the
    // module reaches for them by bare name at render time.
    "clarifyReaskFor",
    "questionReaskOpen",
    `${source}\nreturn { questionPrompt, questionEnded, questionAnswered, storeCardTurn, fmtClock };`,
  );
  const renderers = build(() => null, { typed: false }, new Map(), new Map(), null, reaskFor, open);
  return { C, conversation, renderers };
}

// THE SHIPPED LOOKUP, built from public/clarify-history.js with the two page bindings it reads handed in: the store's
// re-asked rows (as the route sends them) and the card. A copy of the match rule here would prove a rule this test
// wrote, not the one the page runs.
async function reaskLookup(reasked) {
  const history = (await readFile(new URL("../public/clarify-history.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const body = sliceBetween(history, "function clarifyReaskFor(card) {", "\n/** The rows whose turn cannot carry them");
  const C = await core();
  const build = new Function("window", "clarifyHist", `${body}\nreturn clarifyReaskFor;`);
  return build({ wtClarifyCards: C }, { cards: { reasked } });
}

// The route's own row for a re-asked question (lib/clarify-history.js `clarifyReaskCards`), so the card is driven with
// the shape the panel actually sends rather than one invented here.
const reaskRow = (over = {}) => ({
  key: KEY,
  requestId: REQUEST,
  jobId: TURN,
  thread: THREAD,
  seq: 1045,
  reask: { at: ISO(REASKED), by: "reader", jobId: "turn-new", thread: THREAD, key: KEY, chars: 120, sha256: "x" },
  ...over,
});

// The turn as a page holds it once the question closed with no answer: `question` is null (questionAnswered owns the
// trace) and the closed record carries what was asked, its key and its two stamps - the shape lib/jobs.js closeQuestion
// writes.
const closedRecord = (over = {}) => ({
  closed: true,
  why: "closed unanswered",
  key: KEY,
  requestId: REQUEST,
  jobId: TURN,
  thread: THREAD,
  question: QUESTION,
  choices: CHOICES,
  askedAt: ISO(ASKED),
  at: ISO(CLOSED),
  ...over,
});
const closedTurn = (over = {}) => ({
  id: TURN,
  thread: THREAD,
  status: "running",
  startedAt: ISO(ASKED - 300_000),
  question: null,
  questionDone: closedRecord(),
  ...over,
});
// A turn that ended with its question still open: questionEnded's card.
const endedTurn = (over = {}) =>
  askedTurn({ status: "done", endedAt: ISO(CLOSED), questionDone: null, ...over });

// Long enough to be clipped by the one line: the strip keeps QUESTION_REASK_CHARS (90) and an ellipsis.
const LONG_Q =
  "Should the folded strip keep the whole question, or the first ninety characters and an ellipsis, with the rest one press away behind the line?";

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

// ---- 7. the closed record's re-ask, drawn only when the record can name itself ---------------------
test("case 7: the closed card draws the re-ask when its record carries the key, and nothing when it cannot", async () => {
  const { renderers } = await shipped();
  const card = renderers.questionAnswered(closedTurn());
  assert.match(card, /class="turn-question-done is-closed"/, "the closed trace is still the closed trace");
  assert.match(card, /data-qreask="clarify:4c0ed47e:955df2892f"/, "the control carries the STORED key, never a copy of the question");
  assert.match(card, /↻ Re-ask this question/);
  assert.doesNotMatch(card, /data-qreaskline=/, "an un-re-asked card is not a folded line");
  // A record from a build that kept no key cannot name a record to re-ask, so it offers no control at all.
  const nameless = renderers.questionAnswered(
    closedTurn({ questionDone: closedRecord({ key: "", requestId: "" }) }),
  );
  assert.doesNotMatch(nameless, /data-qreask=/, "no key, no button");
  assert.match(nameless, /closed unanswered/, "the trace still says what happened");
  assert.match(nameless, /tqd-question/);
});

// ---- 8. the record folds the closed card to ONE line ---------------------------------------------
test("case 8: a re-asked closed card is one line - the word, the ask clipped, the closed clock", async () => {
  const reaskFor = await reaskLookup([reaskRow()]);
  const { renderers } = await shipped({ reaskFor });
  const clock = renderers.fmtClock;
  const html = renderers.questionAnswered(closedTurn({ questionDone: closedRecord({ question: LONG_Q }) }));
  assert.match(html, /^<button type="button" class="turn-question-done is-closed is-reaskline"/, "the card IS the line");
  assert.doesNotMatch(html, /tqd-question/, "never a second copy of the card");
  assert.doesNotMatch(html, /tqd-choices/, "and never a second copy of its choices");
  assert.doesNotMatch(html, /data-qreask=/, "the press that already went is not offered again");
  assert.equal((html.match(/<button/g) || []).length, 1, "one control: the line itself");
  assert.ok(html.includes(`↻ re-asked ${clock(ISO(REASKED))}`), `the re-ask's clock: ${html}`);
  assert.ok(html.includes(LONG_Q.slice(0, 90).trimEnd() + "…"), "the ask is clipped to the line");
  assert.ok(!html.includes(LONG_Q), "the whole question is not on the folded line");
  assert.ok(html.includes(`closed ${clock(ISO(CLOSED))}`), "and when it closed");
  // the strip is a press, not a live card: no answer control of any kind
  for (const attr of ["data-qanswer=", "data-qsend=", "data-qpick=", "<textarea"]) {
    assert.ok(!html.includes(attr), `a folded trace offers no ${attr}`);
  }
});

// ---- 9. a queued re-ask folds at once, and says what it waits for --------------------------------
test("case 9: a re-ask queued behind a running turn folds the card now, and says so", async () => {
  const reaskFor = await reaskLookup([
    reaskRow({ reask: { at: ISO(REASKED), queued: true, where: "thread", running: [{ id: "turn-live", status: "running" }] } }),
  ]);
  const { renderers } = await shipped({ reaskFor });
  const html = renderers.questionAnswered(closedTurn());
  assert.match(html, /is-reaskline/);
  assert.match(html, /queued - sends when the turn ends/, "the queued wording, not a promise that it was sent");
  assert.doesNotMatch(html, /re-asked \d/, "nothing says it was sent");
  assert.match(html, new RegExp(`closed ${renderers.fmtClock(ISO(CLOSED))}`));
});

// ---- 10. the ended card folds by the same rule ---------------------------------------------------
test("case 10: the ended card keeps its button until a record exists, then folds to the same line", async () => {
  const plain = await shipped();
  const full = plain.renderers.questionEnded(endedTurn());
  assert.match(full, /class="turn-question-done is-closed is-ended"/, "the dead trace, as it was");
  assert.match(full, /data-qreask=/, "with the one control a missed question has");
  assert.match(full, /tqd-question/);

  const reaskFor = await reaskLookup([reaskRow()]);
  const { renderers } = await shipped({ reaskFor });
  const folded = renderers.questionEnded(endedTurn());
  assert.match(folded, /is-reaskline/, "the same folded line as the closed record");
  assert.doesNotMatch(folded, /tqd-question/);
  assert.doesNotMatch(folded, /data-qreask=/);
  assert.ok(folded.includes(`↻ re-asked ${renderers.fmtClock(ISO(REASKED))}`));
  assert.ok(folded.includes(`closed ${renderers.fmtClock(ISO(CLOSED))}`), "the clock is the turn's own end");
});

// ---- 11. the line reopens the full card and its choices ------------------------------------------
test("case 11: pressing the line opens the full card again, and its note folds it back", async () => {
  const reaskFor = await reaskLookup([reaskRow()]);
  const open = new Set([KEY]);
  const { renderers } = await shipped({ reaskFor, open });
  const card = renderers.questionAnswered(closedTurn());
  assert.doesNotMatch(card, /is-reaskline/, "the strip stands down while the reader has it open");
  assert.match(card, /class="turn-question-done is-closed"/);
  assert.match(card, /tqd-question/);
  assert.ok(card.includes(QUESTION), "the whole question is back");
  for (const c of CHOICES) {
    // The card escapes its text (public/core/dom-format.js `esc`), so the apostrophe in "Doesn't matter" is an entity.
    const label = c.replace(/ \(Recommended\)$/, "").replace(/'/g, "&#39;");
    assert.ok(card.includes(label), `choice ${c}`);
  }
  assert.match(card, /data-qreaskline="clarify:4c0ed47e:955df2892f"/, "the note is the way back to the line");
  assert.match(card, /aria-expanded="true"/);
  assert.match(card, /the full question is open/);
  assert.doesNotMatch(card, /data-qreask=/, "a sent re-ask is never offered a second time");
  // the ended card reads the same open set: one rule, both kinds
  const ended = renderers.questionEnded(endedTurn());
  assert.doesNotMatch(ended, /is-reaskline/);
  assert.match(ended, /tqd-question/);
  assert.match(ended, /data-qreaskline=/);
});

// ---- 12. one store record, both surfaces ---------------------------------------------------------
test("case 12: the popup's row and the console's card read the same store record", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-reask-line-"));
  try {
    const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json") });
    store.ask({
      key: KEY,
      requestId: REQUEST,
      jobId: TURN,
      thread: THREAD,
      agent: "assistant 3",
      question: LONG_Q,
      choices: CHOICES,
      at: ISO(ASKED),
    });
    store.closed(KEY, { why: "closed unanswered", at: ISO(CLOSED) });
    const entry = store.list().entries.find((e) => e.key === KEY);
    store.finishReask(entry, { at: ISO(REASKED), jobId: "turn-new", thread: THREAD, text: `re-ask of ${LONG_Q}` });
    const cards = store.cards({});
    const items = store.items({});
    assert.equal(cards.reasked.length, 1, "the console's read carries the record");
    const item = items.items.find((i) => i.key === KEY);
    assert.deepEqual(cards.reasked[0].reask, item.reask, "the popup's row and the console's list are ONE record");
    assert.equal(cards.reasked[0].key, KEY);
    assert.equal(cards.reasked[0].requestId, REQUEST);
    assert.equal(cards.reasked[0].jobId, TURN);
    // The card joins that row by its own stored key, and draws the record's own clock.
    const reaskFor = await reaskLookup(cards.reasked);
    const { renderers } = await shipped({ reaskFor });
    const html = renderers.questionAnswered(closedTurn({ questionDone: closedRecord({ question: LONG_Q }) }));
    assert.match(html, /is-reaskline/);
    assert.ok(html.includes(`↻ re-asked ${renderers.fmtClock(ISO(REASKED))}`));
    // A row for a DIFFERENT question must not fold this card: the join is by identity, not by "any record exists".
    const other = await reaskLookup([reaskRow({ key: "clarify:other:prompt", requestId: "prompt-other" })]);
    const untouched = (await shipped({ reaskFor: other })).renderers.questionAnswered(closedTurn());
    assert.doesNotMatch(untouched, /is-reaskline/);
    assert.match(untouched, /data-qreask=/, "an unrelated record leaves this card's own button alone");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
