// WHAT THE TURN HEAD SAYS ABOUT TOKENS: one figure, the context the turn ADDED.
//
// The head read "turn 64 · done · 43s · 1.97M tok", then (queue row 1099) two figures under arrows - input and output,
// which are the SUM of every model call's whole prompt in the turn. A seven-call turn at ~149k a call read ~1M while
// the session's own context counter moved about 100k, because every call re-reads the transcript and 95 to 99.8% of
// that read is served from the prompt cache (gateway lines `in=110347 cache=105856/110347` and `in=335087
// cache=334464/335087`). Queue row 1104 is the reader's own words: one number per turn line that says how much was
// added to the session total out of 1M. So the line draws `delta/window` (`+104k/1.05M`) and the throughput the
// arrows carried moves to the hover - nothing is lost, and the pair is still under its own arrows there.
//
// The cases:
//   1. the line draws the growth against the model's window, and carries no arrow of its own;
//   2. a compacting turn draws the fall with its minus (never clamped to zero), and the hover says "fell";
//   3. a turn with no figure on record draws status and duration alone - a wrong figure is worse than none - while
//      its hover still names the input, output and summed throughput the wire sent;
//   4. the hover carries the growth in words (window, first and last prompt, call count) and then input, output and
//      the sum of every call's prompt;
//   5. the window rounds where a count truncates: 1,048,576 is "1.05M", because a ceiling is not a count;
//   6. a live turn keeps its own marks (running and its clock, no figures), and a held turn still says what it waits
//      for.
//
// The functions are the shipped ones, sliced out of public/app.js and public/turns.js and run with the page's own
// globals (elapsed from public/core/dom-format.js, turnLive from public/board-scaffold.js), the way
// test/turn-closed-form.test.js reads its renderer with no browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const app = read("../public/app.js");
const turns = read("../public/turns.js");
const domFormat = read("../public/core/dom-format.js");
const scaffold = read("../public/board-scaffold.js");

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The head itself, and the state text it draws, plus every helper they reach for. Anchors rather than line numbers:
// a slice that moved fails with the marker it could not find, not with a shifted copy of the code.
const headSrc = sliceBetween(
  turns,
  'function turnHead(turn, index, open, copy = "", inline = false) {',
  "function inlinePrompt(turn, inline) {",
);
const fmtTokSrc = sliceBetween(app, "function fmtTok(n) {", "// A ten-cell meter");
const figuresSrc = sliceBetween(app, "function isWaiting(j) {", "// A minimized card is a head and one line");
const elapsedSrc = sliceBetween(domFormat, "function elapsed(j) {", "// Row order inside a project");
const liveSrc = sliceBetween(scaffold, "const LIVE_STATUS = new Set(", "// An approval is only a question");

// The page's global scope, cut to the names these functions read. Built from the shipped source only: on
// origin/main the head has no context figure at all, so every test below fails with the sentence that says what is
// missing rather than a bare stack trace from a module load.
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
    `${elapsedSrc}\n${liveSrc}\n${fmtTokSrc}\n${figuresSrc}\n${headSrc}\nreturn { turnHead, turnStateText, fmtTok, fmtWindow, signedTok, turnTokens, turnTokensTitle, elapsed };`,
  )({ pinnedTurns: new Set() }, esc, (id) => id, () => "", () => "", () => "", () => "");
} catch (err) {
  pageError = String((err && err.message) || err);
}
const pageOrFail = () => {
  assert.ok(page, `the turn head cannot draw the context figure: ${pageError || "its helpers did not evaluate"}`);
  return page;
};

const turnWith = (over = {}) => ({
  id: "t1",
  status: "done",
  startedAt: "2026-12-14T21:00:00.000Z",
  endedAt: "2026-12-14T21:00:43.000Z",
  ...over,
});

// The seven-call turn this row came from: 1,041,000 read across the calls, 2,000 written, and the context moved
// from 149k to 253k inside the 1,048,576 token window.
const GROWN = { first: 149000, last: 253000, delta: 104000, calls: 7, single: false, window: 1048576 };
const USAGE = { total: 1043000, input: 1041000, output: 2000 };

// The head's own chip text and its hover, read off the markup it drew.
const chipText = (html) => {
  const m = /<span class="turn-text"([^>]*)>([\s\S]*?)<\/span>/.exec(html);
  assert.ok(m, `the head has no .turn-text: ${html.slice(0, 160)}`);
  return { text: m[2].replace(/<[^>]*>/g, ""), title: (/title="([^"]*)"/.exec(m[1]) || [, ""])[1] };
};

const UP = "\u2191"; // ↑ U+2191 upwards arrow
const DOWN = "\u2193"; // ↓ U+2193 downwards arrow

test("the line draws the context the turn added, against the model's window", () => {
  // The source says it first, so a red run on the base names the defect rather than a missing binding below.
  assert.match(figuresSrc, /turnTokens\(turn\)/, "the head's state text does not draw the turn's figure");
  assert.match(figuresSrc, /contextGrowth/, "the figure is not read from the turn's context growth");
  const p = pageOrFail();
  const { text } = chipText(p.turnHead(turnWith({ tokens: USAGE, contextGrowth: GROWN }), 0, true));
  assert.equal(text, `turn 1 · done · 43s · +104k/1.05M`);
  // ONE figure on the line: no arrow of its own, and no summed throughput left behind.
  assert.ok(!text.includes(UP) && !text.includes(DOWN), `the line still carries the arrows: ${text}`);
  assert.doesNotMatch(text, /tok/i, "the line still names a unit in words");
});

test("a compacting turn draws the fall, and is never clamped to zero", () => {
  const p = pageOrFail();
  // The fold took the transcript from 900k to 300k inside one turn: that is the figure, with its minus.
  const fall = { first: 900000, last: 300000, delta: -600000, calls: 5, single: false, window: 1048576 };
  const { text, title } = chipText(p.turnHead(turnWith({ tokens: USAGE, contextGrowth: fall }), 0, true));
  assert.equal(text, `turn 1 · done · 43s · -600k/1.05M`);
  assert.match(title, /context fell 600,000 tokens/, `the hover must say the context fell: ${title}`);
  // A flat turn is still a figure, and reads as no change rather than as nothing measured.
  const flat = { first: 300000, last: 300000, delta: 0, calls: 4, single: false, window: 1048576 };
  assert.equal(chipText(p.turnHead(turnWith({ contextGrowth: flat }), 0, true)).text, "turn 1 · done · 43s · 0/1.05M");
});

test("a turn with no figure on record draws status and duration alone", () => {
  const p = pageOrFail();
  // No growth at all (a turn whose calls are not in the log): nothing after the clock.
  const none = chipText(p.turnHead(turnWith({ tokens: USAGE }), 0, true));
  assert.equal(none.text, "turn 1 · done · 43s", "a turn with no figure gained one");
  // But the wire's own numbers are not lost: the hover still names them.
  assert.match(none.title, new RegExp(`${UP} 1,041,000 input tokens read`), "the hover lost the input figure");
  assert.match(none.title, new RegExp(`${DOWN} 2,000 output tokens written`), "the hover lost the output figure");
  assert.match(none.title, /1,043,000 tokens through the turn/, "the hover lost the summed throughput");
  // A record with no usage and no growth keeps no hover at all, exactly as it did.
  const bare = chipText(p.turnHead(turnWith(), 0, true));
  assert.equal(bare.text, "turn 1 · done · 43s");
  assert.equal(bare.title, "", "a head with no figures gained a hover that names none");
  // `null` is the gateway's own "no figure" (lib/jobs.js copies `input_tokens ?? null`), and Number(null) is 0.
  const nulls = chipText(
    p.turnHead(turnWith({ tokens: { total: null, input: null, output: null }, contextGrowth: null }), 0, true),
  );
  assert.equal(nulls.text, "turn 1 · done · 43s", "a null figure was read as zero");
});

test("the hover carries the growth in words, then input, output and the summed throughput", () => {
  const p = pageOrFail();
  const { title } = chipText(p.turnHead(turnWith({ tokens: USAGE, contextGrowth: GROWN }), 0, true));
  // The growth: what it was, what it did, and the window it did it in - or a 104k means nothing.
  assert.match(title, /context grew 104,000 tokens this turn/);
  assert.match(title, /7 model calls, first prompt 149,000 tokens, last 253,000/);
  assert.match(title, /of the 1,048,576 token window/, "the hover must name the window the head divided by");
  // And the bill it replaced, in full, because the head rounds to three figures.
  assert.match(title, new RegExp(`${UP} 1,041,000 input tokens read`));
  assert.match(title, new RegExp(`${DOWN} 2,000 output tokens written`));
  assert.match(title, /1,043,000 tokens through the turn, every call's prompt summed/);
  // A single call has no span: its own prompt is the growth, and the hover says so.
  const single = { first: 149000, last: 149000, delta: 149000, calls: 1, single: true, window: 1048576 };
  const one = chipText(p.turnHead(turnWith({ tokens: USAGE, contextGrowth: single }), 0, true));
  assert.equal(one.text, "turn 1 · done · 43s · +149k/1.05M");
  assert.match(one.title, /one model call, its prompt 149,000 tokens/);
});

test("the window rounds where a count truncates", () => {
  const p = pageOrFail();
  // The model's window as the catalog states it, and as a person says it. 1,048,576 is "1.05M", not "1.04M": the
  // truncation fmtTok carries exists so a count that only grows can never appear to fall, and a ceiling is fixed.
  assert.equal(p.fmtWindow(1048576), "1.05M");
  assert.equal(p.fmtWindow(1000000), "1M");
  assert.equal(p.fmtWindow(163840), "164k");
  assert.equal(p.fmtWindow(131072), "131k");
  assert.equal(p.fmtWindow(200000), "200k");
  assert.equal(p.fmtWindow(0), "", "no ceiling, no denominator");
  assert.equal(p.fmtWindow(null), "");
  // The sign is the figure here, so it is written rather than left to a formatter that could drop it.
  assert.equal(p.signedTok(104000), "+104k");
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

test("a live turn keeps its own marks", () => {
  const p = pageOrFail();
  // Started a moment ago, so the clock is still in seconds and the figure is not a fixed fixture string.
  const live = chipText(
    p.turnHead(
      turnWith({
        tokens: USAGE,
        contextGrowth: GROWN,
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
