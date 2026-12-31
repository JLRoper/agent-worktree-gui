// WHAT THE TURN HEAD SAYS ABOUT SIZE: the session size the turn ENDED at, then the context the turn ADDED, then one
// parenthesis carrying the tool calls it made.
//
// The head read "turn 64 · done · 43s · 1.97M tok", then (queue row 1099) two figures under arrows - input and output,
// which are the SUM of every model call's whole prompt in the turn. A seven-call turn at ~149k a call read ~1M while
// the session's own context counter moved about 100k, because every call re-reads the transcript and 95 to 99.8% of
// that read is served from the prompt cache (gateway lines `in=110347 cache=105856/110347` and `in=335087
// cache=334464/335087`). Queue row 1104 drew `delta/window`, and queue row 1121 put the session size the turn ended
// at and its tool-call count in a parenthesis where the window had been. Queue row 1126 is the reader's own ask on the
// back of another screenshot: he says the figure aloud as the session size FIRST, then the turn's own growth, then
// the calls, so "+5.48k (312k tok, 27 calls)" became:
//
//   turn 7 · done · 1m02s · 312k tok +5.48k (27 calls)
//
// The size is `contextGrowth.last`, the prompt of the turn's LAST model call: the turn's OWN recorded figure, never a
// live read of the running session (a live read would put today's size on every row, which is the reader's own
// condition). The count is `toolCallCount`, counted at the push site because `toolTimings` is capped at 200 - and it is
// NOT `contextGrowth.calls`, which is MODEL calls and the hover's own span sentence.
//
// The cases:
//   1. the line draws the ending size, then the signed growth, then the tool-call count alone in one parenthesis, and
//      carries no arrow and no model window of its own;
//   2. a turn with no count draws the two figures and no parenthesis at all; a turn with no closing size draws the
//      delta alone; a turn with no delta at all draws nothing (a wrong figure is worse than none);
//   3. a compacting turn draws the fall with its minus (never clamped to zero), after the size it fell to;
//   4. two turns of one transcript each show THEIR OWN closing size and call count - the case that fails the moment
//      someone re-reads the live session instead of the turn's record;
//   5. the counter keeps counting past the 200 cap trim, while a legacy turn whose count never existed prints
//      "200+ calls" at the cap and never a bare 200 that reads as exact;
//   6. the hover carries the growth in words (window, first and last prompt, model call count), says the size it draws
//      first is this turn's end and not today's session, names the count as TOOL calls, and then carries the
//      throughput the arrows used to show;
//   7. a live turn keeps its own marks (running and its clock, no figures), and a held turn still says what it waits
//      for;
//   8. the four edges of the new order pinned together: no calls, no closing size, a negative delta, and a capped
//      call count.
//   9. a SINGLE-call turn's growth is measured against the size the session already held (queue row 1132): the head
//      reads "315k tok +5k" where the defect drew "315k tok +315k", the hover names the size it was measured from,
//      and a session's first turn - no earlier size to subtract - draws no figure at all.
//  10. a ONE-call turn reads "(1 call)" and two read "(2 calls)", while a capped count keeps its plus and its plural
//      ("200+ calls") - queue row 1137, where the head drew "(1 calls)".
//
// The functions are the shipped ones, sliced out of public/board/stats-row.js and public/turns.js and run with the page's own
// globals (elapsed from public/core/dom-format.js, turnLive from public/board-scaffold.js), the way
// test/turn-closed-form.test.js reads its renderer with no browser. The chip's space is a rendered one and is proven
// in test/e2e/turn-head-figures.spec.mjs; here only the rule that draws it is pinned.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const turnWords = read("../public/board/turn-words.js");
const statsRow = read("../public/board/stats-row.js");
const turns = read("../public/turns.js");
const css = read("../public/console-turns.css");
const domFormat = read("../public/core/dom-format.js");
const scaffold = read("../public/board-scaffold.js");

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The head itself, the reply chip it draws last, and the state text it draws, plus every helper they reach for.
// Anchors rather than line numbers: a slice that moved fails with the marker it could not find, not with a shifted
// copy of the code.
//
// THE CHIP IS PART OF THE HEAD'S OWN SOURCE (queue row 1621). turnHead calls replyTurnChipHtml, which sits ABOVE it in
// public/turns.js, so a slice that opened at turnHead left the head calling a name this page never bound: nine cases
// here failed with "replyTurnChipHtml is not defined" while the shipped page was intact (public/turns.js:391, imported
// by public/app.js:93, exercised by test/turn-read.test.js:333). The slice opens at the same region marker
// test/turn-read.test.js slices the chip by, so the two harnesses cannot drift apart again.
const headSrc = sliceBetween(
  turns,
  "// ---- the reply handle's chip",
  "function inlinePrompt(turn, inline) {",
);
// THE PAGE'S STATE, THROUGH ITS OWN DOOR. turnHead asks turnState() for the pinned set rather than reading `state`
// bare (the file loads before public/app.js declares it), so the accessor travels WITH the slice: a harness that
// bound only `state` failed here with "turnState is not defined" while the shipped page was intact.
const stateAccessorSrc = sliceBetween(turns, "let turnStateHold = null;", "// ---- end the page's state, read through one door", "public/turns.js");
const fmtTokSrc = sliceBetween(statsRow, "function fmtTok(n) {", "// A ten-cell meter", "public/board/stats-row.js");
const figuresSrc = sliceBetween(turnWords, "function isWaiting(j) {", "// A minimized card is a head and one line");
const elapsedSrc = sliceBetween(domFormat, "function elapsed(j) {", "// Row order inside a project");
const liveSrc = sliceBetween(scaffold, "const LIVE_STATUS = new Set(", "// An approval is only a question");

// The page's global scope, cut to the names these functions read. Built from the shipped source only: on
// origin/main the head has no session figure and no tool-call count, so every test below fails with the sentence that
// says what is missing rather than a bare stack trace from a module load.
let page = null;
let pageError = "";
try {
  page = new Function(
    "state",
    "esc",
    "turnKey",
    "originHtml",
    "sessionReplacedHtml",
    "gatewayProfileChipHtml",
    "inlinePrompt",
    `${elapsedSrc}\n${liveSrc}\n${fmtTokSrc}\n${figuresSrc}\n${stateAccessorSrc}\n${headSrc}\nreturn { turnHead, replyTurnChipHtml, turnStateText, fmtTok, signedTok, turnTokens, turnCallCount, turnTokensTitle, elapsed };`,
  )({ pinnedTurns: new Set() }, esc, (id) => id, () => "", () => "", () => "", () => "");
} catch (err) {
  pageError = String((err && err.message) || err);
}
const pageOrFail = () => {
  assert.ok(page, `the turn head cannot draw the session figure: ${pageError || "its helpers did not evaluate"}`);
  return page;
};

const turnWith = (over = {}) => ({
  id: "t1",
  status: "done",
  startedAt: "2026-12-14T21:00:00.000Z",
  endedAt: "2026-12-14T21:00:43.000Z",
  ...over,
});

// The turn behind the reader's screenshot: the context moved 5.48k, the session stood at 312k when it finished, and the
// turn made 27 tool calls. Its MODEL call count is different on purpose - 6 calls, 27 tools - because reading the one
// for the other is the mistake this row exists to avoid.
const READER = { first: 306520, last: 312000, delta: 5480, calls: 6, single: false, window: 1048576 };
// The seven-call turn of queue row 1104: 1,041,000 read across the calls, 2,000 written, context 149k to 253k.
const GROWN = { first: 149000, last: 253000, delta: 104000, calls: 7, single: false, window: 1048576 };
const USAGE = { total: 1043000, input: 1041000, output: 2000 };
// What the store hands the page: a list of per-call durations, capped by lib/jobs.js.
const timings = (n) => Array.from({ length: n }, (_, i) => ({ tool: "terminal", ms: 10 + i, call: "", at: null, error: false, id: `c${i}` }));

// The head's own chip text and its hover, read off the markup it drew.
const chipText = (html) => {
  const m = /<span class="turn-text"([^>]*)>([\s\S]*?)<\/span>/.exec(html);
  assert.ok(m, `the head has no .turn-text: ${html.slice(0, 160)}`);
  return { text: m[2].replace(/<[^>]*>/g, ""), title: (/title="([^"]*)"/.exec(m[1]) || [, ""])[1] };
};

const UP = "\u2191"; // ↑ U+2191 upwards arrow
const DOWN = "\u2193"; // ↓ U+2193 downwards arrow

test("the line draws the size the turn ended at, then its growth, then its tool calls", () => {
  // The source says it first, so a red run on the base names the defect rather than a missing binding below.
  assert.match(figuresSrc, /turnTokens\(turn\)/, "the head's state text does not draw the turn's figure");
  assert.match(figuresSrc, /contextGrowth\?\.last/, "the parenthesis does not read the turn's own closing size");
  assert.match(figuresSrc, /toolCallCount/, "the parenthesis does not read the turn's tool-call count");
  const p = pageOrFail();
  const { text } = chipText(
    p.turnHead(turnWith({ tokens: USAGE, contextGrowth: READER, toolCallCount: 27 }), 0, true),
  );
  // The reader's own example, character for character (rows 1121 and 1126, in the order he asked for).
  assert.equal(text, "turn 1 · done · 43s · 312k tok +5.48k (27 calls)");
  // ONE figure on the line - no arrow of its own, no summed throughput, and the model window is gone from the head.
  assert.ok(!text.includes(UP) && !text.includes(DOWN), `the line still carries the arrows: ${text}`);
  assert.doesNotMatch(text, /1\.05M|1048576|token window/, "the model window is still on the line");
  // Three significant digits through fmtTok: 312,000 is 312k, not 311.9k and not 312.4k - and the size is the
  // figure the line opens with, the delta after it, and the parenthesis the count alone.
  assert.match(text, /· 312k tok \+5\.48k \(27 calls\)$/);
});

test("a turn with no count draws no parenthesis, and a turn with neither draws nothing", () => {
  const p = pageOrFail();
  // A turn recorded before the counter existed, and with no trimmed list either: the two figures, and NO brackets -
  // the parenthesis names calls the turn made, and this one made none.
  const alone = chipText(p.turnHead(turnWith({ contextGrowth: READER }), 0, true));
  assert.equal(alone.text, "turn 1 · done · 43s · 312k tok +5.48k");
  assert.doesNotMatch(alone.text, /[()]/, "a turn with no calls drew brackets around figures that need none");
  // No closing size on record: no empty brackets, exactly as the head draws nothing when the delta is absent.
  const noSize = chipText(p.turnHead(turnWith({ contextGrowth: { delta: 5480, calls: 2 } }), 0, true));
  assert.equal(noSize.text, "turn 1 · done · 43s · +5.48k");
  // Neither a delta nor a size: no figure at all, and no bare "()".
  assert.equal(chipText(p.turnHead(turnWith({ tokens: USAGE }), 0, true)).text, "turn 1 · done · 43s");
  assert.equal(p.turnTokens({ contextGrowth: {} }), "", "an empty growth is not a figure");
  assert.equal(p.turnTokens(null), "", "no turn is not a figure");
});

test("a compacting turn keeps its minus, and its closing size is its own", () => {
  const p = pageOrFail();
  // The fold took the transcript from 900k to 300k inside one turn: the fall keeps its sign when it follows the size,
  // and 300k is where it ENDED - not the 900k it started from, and not the window.
  const fall = { first: 900000, last: 300000, delta: -600000, calls: 5, single: false, window: 1048576 };
  const { text, title } = chipText(p.turnHead(turnWith({ contextGrowth: fall, toolCallCount: 12 }), 0, true));
  assert.equal(text, "turn 1 · done · 43s · 300k tok -600k (12 calls)");
  assert.match(title, /context fell 600,000 tokens/, `the hover must say the context fell: ${title}`);
  // A flat turn is still a figure, and reads as no change rather than as nothing measured.
  const flat = { first: 300000, last: 300000, delta: 0, calls: 4, single: false, window: 1048576 };
  assert.equal(chipText(p.turnHead(turnWith({ contextGrowth: flat }), 0, true)).text, "turn 1 · done · 43s · 300k tok 0");
});

test("two turns of one transcript each show their own closing size and call count", () => {
  const p = pageOrFail();
  // THE case (queue row 1121): the figures are the turns' own records. A head that re-read the running session would
  // draw today's size on both rows, and the two texts would differ only in the delta.
  const first = chipText(
    p.turnHead(
      turnWith({
        id: "t1",
        startedAt: "2026-12-14T21:00:00.000Z",
        endedAt: "2026-12-14T21:00:43.000Z",
        contextGrowth: { first: 149000, last: 253000, delta: 104000, calls: 7, single: false, window: 1048576 },
        toolCallCount: 27,
      }),
      0,
      true,
    ),
  );
  const second = chipText(
    p.turnHead(
      turnWith({
        id: "t2",
        startedAt: "2026-12-14T21:05:00.000Z",
        endedAt: "2026-12-14T21:06:02.000Z",
        contextGrowth: { first: 253000, last: 318000, delta: 65000, calls: 3, single: false, window: 1048576 },
        toolCallCount: 4,
      }),
      1,
      true,
    ),
  );
  assert.equal(first.text, "turn 1 · done · 43s · 253k tok +104k (27 calls)");
  assert.equal(second.text, "turn 2 · done · 1m02s · 318k tok +65k (4 calls)");
  assert.notEqual(first.text, second.text, "two turns drew one figure - something re-read the live session");
  // And in code, not just on screen: the size comes off the TURN's growth record, and nothing in this block reads a
  // live session total.
  assert.match(figuresSrc, /tokenFigure\(turn\?\.contextGrowth\?\.last\)/);
  assert.doesNotMatch(figuresSrc, /state\.session|liveContext|contextNow/, "the head reads a live session figure");
});

test("the counter keeps counting past the cap trim, and a legacy turn at the cap says 200+", () => {
  const p = pageOrFail();
  // PAST THE CAP: the list holds its last 200 entries, the counter knows the truth. 214 is drawn exactly - never "200"
  // and never "200+", because this record's count was measured, not floored.
  const past = chipText(
    p.turnHead(
      turnWith({ contextGrowth: READER, toolCallCount: 214, toolTimings: timings(200), toolCallCap: 200 }),
      0,
      true,
    ),
  );
  assert.equal(past.text, "turn 1 · done · 43s · 312k tok +5.48k (214 calls)");
  // A LEGACY turn: no counter at all, its list trimmed to exactly the cap. The length is a floor, so it is marked.
  const legacy = chipText(
    p.turnHead(turnWith({ contextGrowth: READER, toolTimings: timings(200), toolCallCap: 200 }), 0, true),
  );
  assert.equal(legacy.text, "turn 1 · done · 43s · 312k tok +5.48k (200+ calls)");
  // Under the cap the floor IS the count, and carries no plus.
  const short = chipText(p.turnHead(turnWith({ contextGrowth: READER, toolTimings: timings(27), toolCallCap: 200 }), 0, true));
  assert.equal(short.text, "turn 1 · done · 43s · 312k tok +5.48k (27 calls)");
  // A store that never sent the cap cannot be judged against it: the count is drawn plain rather than guessed at 200.
  const noCap = chipText(p.turnHead(turnWith({ contextGrowth: READER, toolTimings: timings(200) }), 0, true));
  assert.equal(noCap.text, "turn 1 · done · 43s · 312k tok +5.48k (200 calls)");
  // A turn that made NO tool calls adds no figure at all - the parenthesis names calls it actually made.
  assert.equal(p.turnCallCount(turnWith({ contextGrowth: READER, toolCallCount: 0 })), "");
  assert.equal(p.turnCallCount(turnWith({ contextGrowth: READER, toolCallCount: 3 })), "3 calls");
});

test("one call is a CALL and two are CALLS, and a capped count keeps its plus", () => {
  const p = pageOrFail();
  // QUEUE ROW 1137: the head drew "(1 calls)" on the turn behind the reader's screenshot. ONE is singular...
  assert.equal(p.turnCallCount(turnWith({ contextGrowth: READER, toolCallCount: 1 })), "1 call");
  const one = chipText(p.turnHead(turnWith({ contextGrowth: READER, toolCallCount: 1 }), 0, true));
  assert.equal(one.text, "turn 1 · done · 43s · 312k tok +5.48k (1 call)");
  assert.doesNotMatch(one.text, /\(1 calls\)/, "a single-call turn drew the plural");
  // ...TWO is plural, so the rule is not "every small count is singular".
  assert.equal(p.turnCallCount(turnWith({ contextGrowth: READER, toolCallCount: 2 })), "2 calls");
  const two = chipText(p.turnHead(turnWith({ contextGrowth: READER, toolCallCount: 2 }), 0, true));
  assert.equal(two.text, "turn 1 · done · 43s · 312k tok +5.48k (2 calls)");
  // A CAPPED count keeps BOTH its plus and the plural: "1+" reads as at least one, never as exactly one, so the
  // singular rule must not reach it.
  assert.equal(
    p.turnCallCount(turnWith({ contextGrowth: READER, toolTimings: timings(200), toolCallCap: 200 })),
    "200+ calls",
  );
  assert.equal(
    p.turnCallCount(turnWith({ contextGrowth: READER, toolTimings: timings(1), toolCallCap: 1 })),
    "1+ calls",
  );
  const capped = chipText(
    p.turnHead(turnWith({ contextGrowth: READER, toolTimings: timings(200), toolCallCap: 200 }), 0, true),
  );
  assert.equal(capped.text, "turn 1 · done · 43s · 312k tok +5.48k (200+ calls)");
  // A LEGACY turn under the cap draws its list length, and that path is singular for one too.
  assert.equal(p.turnCallCount(turnWith({ contextGrowth: READER, toolTimings: timings(1), toolCallCap: 200 })), "1 call");
  // The hover carries the same word, so it does not say "counts 1 tool calls".
  assert.match(one.title, /the head's parenthesis counts 1 tool call made in this turn/);
  assert.doesNotMatch(one.title, /1 tool calls/, "the hover drew the plural for a single call");
});

test("the four edges of the new order: no calls, no closing size, a negative delta, a capped count", () => {
  const p = pageOrFail();
  // 1. NO CALLS. The size and the growth still stand where the new order puts them, and the parenthesis is left off
  // ON PURPOSE (queue row 1132 asked for "0 calls" or the reason it is silent): the store records no count for a turn
  // with no tools - `toolCallCount` is created by the first call - so a drawn 0 could not be told apart from a count
  // that was never observed. The parenthesis names calls the turn made.
  const noCalls = chipText(
    p.turnHead(turnWith({ contextGrowth: READER, toolCallCount: 0 }), 0, true),
  );
  assert.equal(noCalls.text, "turn 1 · done · 43s · 312k tok +5.48k");
  assert.doesNotMatch(noCalls.text, /\(\s*\)/, "a turn with no calls drew an empty parenthesis");
  // 2. NO CLOSING SIZE. The delta alone, exactly as the head drew it before the size existed - no bare " tok" with
  // nothing in front of it, and the count keeps its own parenthesis.
  const noSize = chipText(
    p.turnHead(turnWith({ contextGrowth: { first: 306520, delta: 5480, calls: 6 }, toolCallCount: 4 }), 0, true),
  );
  assert.equal(noSize.text, "turn 1 · done · 43s · +5.48k (4 calls)");
  assert.doesNotMatch(noSize.text, / tok /, `a turn with no closing size drew a bare unit: ${noSize.text}`);
  // Neither one: no figure at all, and no stray spaces where the figures would have been.
  assert.equal(chipText(p.turnHead(turnWith({ contextGrowth: { calls: 6 }, toolCallCount: 4 }), 0, true)).text, "turn 1 · done · 43s");
  // 3. A NEGATIVE DELTA keeps its sign after the size it fell to - the compaction is the figure the reader must see,
  // and it is never absorbed into a parenthesis or clamped to zero.
  const fell = chipText(
    p.turnHead(
      turnWith({
        contextGrowth: { first: 900000, last: 300000, delta: -600000, calls: 5, single: false, window: 1048576 },
        toolCallCount: 12,
      }),
      0,
      true,
    ),
  );
  assert.equal(fell.text, "turn 1 · done · 43s · 300k tok -600k (12 calls)");
  // 4. A CAPPED COUNT says "200+" rather than a bare 200 that reads as exact, and the figures around it keep the
  // order: size, delta, then the parenthesis.
  const capped = chipText(
    p.turnHead(turnWith({ contextGrowth: READER, toolTimings: timings(200), toolCallCap: 200 }), 0, true),
  );
  assert.equal(capped.text, "turn 1 · done · 43s · 312k tok +5.48k (200+ calls)");
  // And in code, not only on screen: one expression writes the size, then the delta, then the parenthesis - there is
  // no comma-joined list for the two figures to fall back into.
  assert.ok(
    figuresSrc.includes("${size}${signedTok(delta)}"),
    "the head does not write the size before the signed delta",
  );
  assert.ok(
    !figuresSrc.includes('inside.join(", ")'),
    "the parenthesis still joins the size and the count with a comma",
  );
});

test("the hover names the size it draws first as this turn's end, and the count as tool calls", () => {
  const p = pageOrFail();
  const { title } = chipText(p.turnHead(turnWith({ tokens: USAGE, contextGrowth: READER, toolCallCount: 27 }), 0, true));
  // The growth: what it was, what it did, and the window it did it in - or a 5.48k means nothing.
  assert.match(title, /context grew 5,480 tokens this turn/);
  assert.match(title, /6 model calls, first prompt 306,520 tokens, last 312,000/);
  assert.match(title, /of the 1,048,576 token window/, "the hover must name the window the head used to divide by");
  // THE TWO FIGURES, NAMED IN THE ORDER THEY ARE DRAWN: the size the line OPENS with is this turn's own closing
  // figure and not the session as it stands today...
  assert.match(title, /the head opens with 312,000 tokens - the session size THIS turn ended at/);
  assert.match(title, /before the growth it added/);
  assert.match(title, /not a live read of the session as it stands today/);
  // ...and the parenthesis counts TOOL calls, which is not the 6 model calls the span just named.
  assert.match(title, /the head's parenthesis counts 27 tool calls made in this turn - not the model calls the span names/);
  assert.match(title, /one model call can run several tools/);
  // And the bill the arrows used to carry, in full, because the head rounds to three figures.
  assert.match(title, new RegExp(`${UP} 1,041,000 input tokens read`));
  assert.match(title, new RegExp(`${DOWN} 2,000 output tokens written`));
  assert.match(title, /1,043,000 tokens through the turn, every call's prompt summed/);
  // A single call has no span INSIDE the turn, so its growth is measured from the size the session already held
  // (queue row 1132): the head draws the move, +5k, not the call's whole 315k prompt, and the hover names the size
  // it was measured against.
  const single = { first: 315000, last: 315000, delta: 5000, prev: 310000, calls: 1, single: true, window: 1048576 };
  const one = chipText(p.turnHead(turnWith({ tokens: USAGE, contextGrowth: single }), 0, true));
  assert.equal(one.text, "turn 1 · done · 43s · 315k tok +5k");
  assert.doesNotMatch(one.text, /\\+315k/, "the one call's whole prompt is drawn as the turn's growth");
  assert.match(one.title, /one model call, its prompt 315,000 tokens against the 310,000 the session already held when the turn began/);
  // A session's FIRST turn has no earlier size to subtract: no delta, and the head draws no figure rather than
  // claiming the whole prompt as growth.
  const firstTurn = chipText(
    p.turnHead(turnWith({ contextGrowth: { first: 315000, last: 315000, delta: null, prev: null, calls: 1, single: true } }), 0, true),
  );
  assert.equal(firstTurn.text, "turn 1 · done · 43s");
  assert.doesNotMatch(firstTurn.title, /context grew|one model call/, "a first turn names growth it never measured");
  // A turn with no growth figure keeps a hover made of the wire's own numbers, and names no parenthesis it does not draw.
  const none = chipText(p.turnHead(turnWith({ tokens: USAGE }), 0, true));
  assert.match(none.title, new RegExp(`${UP} 1,041,000 input tokens read`));
  assert.doesNotMatch(none.title, /parenthesis/);
  // A record with no usage and no growth keeps no hover at all, exactly as it did.
  assert.equal(chipText(p.turnHead(turnWith(), 0, true)).title, "");
});

test("the count keeps three figures, and the model window has left the line for the hover", () => {
  const p = pageOrFail();
  assert.equal(p.fmtTok(5480), "5.48k");
  assert.equal(p.fmtTok(312000), "312k");
  // The sign is the figure here, so it is written rather than left to a formatter that could drop it.
  assert.equal(p.signedTok(5480), "+5.48k");
  assert.equal(p.signedTok(-600000), "-600k");
  assert.equal(p.signedTok(0), "0");
  assert.equal(p.signedTok(null), "");
  // And the counts themselves keep their three truncated figures.
  for (const [n, want] of [
    [664497, "664k"],
    [1612, "1.61k"],
    [999, "999"],
    [12345, "12.3k"],
    [1974110, "1.97M"],
    [12345678, "12.3M"],
  ]) {
    assert.equal(p.fmtTok(n), want, `${n} should read ${want}`);
  }
});

test("the chip's space is drawn by one rule of its own, and only when a chip is there", () => {
  // The head is a flex row with `gap: 0`, so the leading space a chip's markup carries is not a flex item and does not
  // render. ONE rule draws the space, scoped to the head's own chips, `1ch` being one space in their monospace face.
  // The pixels are proven in a real browser by test/e2e/turn-head-figures.spec.mjs; this pins the rule that makes them.
  const rules = css.match(/^\.turn-head\s*>\s*\.turn-origin\s*\{[^}]*\}/gm) || [];
  assert.equal(rules.length, 1, `the head's chips need exactly one spacing rule, found ${rules.length}`);
  assert.match(rules[0], /margin-left:\s*1ch/, "the space before the chip is not one character of its own font");
  // Nothing spaces the head's text FROM BELOW the chip: no trailing gap when a head ends without one.
  assert.doesNotMatch(css, /\.turn-text\s*\{[^}]*margin-right/, "the text carries a trailing gap of its own");
});

test("a live turn keeps its own marks", () => {
  const p = pageOrFail();
  // Started a moment ago, so the clock is still in seconds and the figure is not a fixed fixture string.
  const live = chipText(
    p.turnHead(
      turnWith({
        tokens: USAGE,
        contextGrowth: GROWN,
        toolCallCount: 9,
        status: "running",
        endedAt: undefined,
        startedAt: new Date(Date.now() - 12_000).toISOString(),
      }),
      0,
      true,
    ),
  );
  // Its own clock, its own word, and no figures.
  assert.match(live.text, /^turn 1 · running \d+s$/, "a live turn's head must keep its own clock and no figures");
  const held = chipText(
    p.turnHead(
      turnWith({
        status: "waiting",
        endedAt: undefined,
        startedAt: new Date(Date.now() - 12_000).toISOString(),
      }),
      0,
      true,
    ),
  );
  assert.match(held.text, /^turn 1 · waiting for a slot \d+s/);
});

// THE HEAD'S LAST ITEM IS THE PAGE'S OWN REPLY CHIP (queue row 1621). This file's harness slices the head out of
// public/turns.js, so the one thing it can get wrong that test/turn-read.test.js cannot is whether the HEAD still
// CALLS the shipped chip: a head that stopped drawing it would leave every chip case green. The handle is the scoped
// `<jobId>:<lid>` the chip pins, and a turn with no drawn line has no position to pin, so it draws nothing.
test("the head still draws the shipped reply chip, last, with the turn's scoped handle", () => {
  const p = pageOrFail();
  const html = p.turnHead(turnWith({ lines: [{ lid: 88, kind: "raw", text: "done" }] }), 0, true);
  assert.match(html, /<button type="button" class="turn-reply" data-reply-turn="t1:88"/, "the head no longer draws the reply chip");
  assert.ok(html.endsWith("</button></div>"), "the reply chip is not the last thing the head draws");
  const empty = p.turnHead(turnWith({ lines: [] }), 0, true);
  assert.doesNotMatch(empty, /turn-reply/, "a turn with no drawn line drew a chip with no position to pin");
});
