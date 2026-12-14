// WHAT THE TURN HEAD SAYS ABOUT TOKENS.
//
// The head read "turn 64 · done · 43s · 1.97M tok": ONE total, labelled with a word that names no direction. The
// reader asked for the two figures the gateway already carries, each under an arrow, with no "tok" anywhere and
// three significant figures each (queue row 1099). The wire has exactly three numbers - input_tokens,
// output_tokens and total_tokens, and total is input plus output (measured on run_3dc8a3baf48e45c3be2889ff870c6a2b:
// 664,497 in, 1,612 out, 666,109 total). There is no cached figure on the wire, so this file also pins that none
// is invented: a field the gateway did not send is not drawn, and null is never read as zero.
//
// The three cases the row asks for, plus the two it must not regress:
//   1. the head shows both figures under arrows and holds no "tok";
//   2. three-figure rounding holds for k and M, through the one formatter (fmtTok, truncated not rounded);
//   3. a turn with no usage renders exactly as it did (status and duration only), and so does a store record that
//      carries only the old `total` with no input/output to name;
//   4. a live turn keeps its own marks (running and its clock, no figures), and a held turn still says what it
//      waits for;
//   5. the hover names what the two numbers are, in words and exact counts.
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
// origin/main the head has no turnTokens/turnTokensTitle yet, so every test below fails with the sentence that says
// what is missing rather than a bare stack trace from the module load.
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
    `${elapsedSrc}\n${liveSrc}\n${fmtTokSrc}\n${figuresSrc}\n${headSrc}\nreturn { turnHead, turnStateText, fmtTok, turnTokens, turnTokensTitle, elapsed };`,
  )({ pinnedTurns: new Set() }, esc, (id) => id, () => "", () => "", () => "", () => "");
} catch (err) {
  pageError = String((err && err.message) || err);
}
const pageOrFail = () => {
  assert.ok(page, `the turn head cannot draw the two figures: ${pageError || "its helpers did not evaluate"}`);
  return page;
};

const turnWith = (tokens, over = {}) => ({
  id: "t1",
  status: "done",
  startedAt: "2026-12-14T21:00:00.000Z",
  endedAt: "2026-12-14T21:00:43.000Z",
  ...(tokens === undefined ? {} : { tokens }),
  ...over,
});

// The head's own chip text and its hover, read off the markup it drew.
const chipText = (html) => {
  const m = /<span class="turn-text"([^>]*)>([\s\S]*?)<\/span>/.exec(html);
  assert.ok(m, `the head has no .turn-text: ${html.slice(0, 160)}`);
  return { text: m[2].replace(/<[^>]*>/g, ""), title: (/title="([^"]*)"/.exec(m[1]) || [, ""])[1] };
};

const UP = "\u2191"; // ↑ U+2191 upwards arrow
const DOWN = "\u2193"; // ↓ U+2193 downwards arrow

test("the head shows input and output under arrows and holds no tok", () => {
  // The source says it first, so a red run on the base names the defect rather than a missing binding below.
  // Comments are stripped, because the comment above the helper NAMES the word it removed.
  const code = (src) => src.replace(/\/\/[^\n]*/g, "");
  assert.doesNotMatch(code(figuresSrc), /\btok\b/, "the turn head still appends a total labelled tok");
  assert.match(figuresSrc, /turnTokens\(turn\)/, "the head's state text does not draw the two figures");
  assert.match(headSrc, /turnTokensTitle\(turn\)/, "the head never names what the two figures are");
  const p = pageOrFail();
  // The row's own turn: 664,497 read, 1,612 written, 666,109 total.
  const { text, title } = chipText(p.turnHead(turnWith({ total: 666109, input: 664497, output: 1612 }), 0, true));
  assert.equal(text, `turn 1 · done · 43s · ${UP}664k ${DOWN}1.61k`);
  assert.doesNotMatch(text, /tok/i, "the head still names a unit in words");
  assert.ok(text.includes(UP) && text.includes(DOWN), "both figures carry an arrow");
  // The hover names the two numbers in words and exact counts, because the head rounds.
  assert.match(title, new RegExp(`${UP} 664,497 input tokens read`));
  assert.match(title, new RegExp(`${DOWN} 1,612 output tokens written`));
});

test("three significant figures hold for k and M", () => {
  const p = pageOrFail();
  const cases = [
    [664497, "664k"],
    [1612, "1.61k"],
    [999, "999"],
    [12345, "12.3k"],
    [257000, "257k"],
    [1000000, "1M"],
    [1974110, "1.97M"],
    [12345678, "12.3M"],
  ];
  for (const [n, want] of cases) assert.equal(p.fmtTok(n), want, `${n} should read ${want}`);
  // And through the head: a long turn's read is millions while its write is thousands.
  const { text } = chipText(p.turnHead(turnWith({ total: 1975722, input: 1974110, output: 1612 }), 0, true));
  assert.equal(text, `turn 1 · done · 43s · ${UP}1.97M ${DOWN}1.61k`);
});

test("a turn with no usage renders exactly as today", () => {
  const p = pageOrFail();
  // No usage record at all: status and duration, nothing after them.
  const bare = chipText(p.turnHead(turnWith(undefined), 0, true));
  assert.equal(bare.text, "turn 1 · done · 43s");
  assert.equal(bare.title, "", "a head with no figures gained a hover that names none");
  // A store record from before the pair was kept carries `total` and nothing else: there is no input or output to
  // name, so it says nothing rather than printing the total under an arrow that would be a lie.
  const totalOnly = chipText(p.turnHead(turnWith({ total: 400 }), 0, true));
  assert.equal(totalOnly.text, "turn 1 · done · 43s");
  // `null` is the gateway's own "no figure" (lib/jobs.js copies `input_tokens ?? null`), and Number(null) is 0.
  const nulls = chipText(p.turnHead(turnWith({ total: 666109, input: null, output: null }), 0, true));
  assert.equal(nulls.text, "turn 1 · done · 43s", "a null figure was read as zero");
});

test("a live turn keeps its own marks", () => {
  const p = pageOrFail();
  // Started a moment ago, so the clock is still in seconds and the figure is not a fixed fixture string.
  const live = chipText(
    p.turnHead(
      turnWith(
        { total: 666109, input: 664497, output: 1612 },
        { status: "running", endedAt: undefined, startedAt: new Date(Date.now() - 12_000).toISOString() },
      ),
      0,
      true,
    ),
  );
  // Its own clock, its own word, and no figures.
  assert.match(live.text, /^turn 1 · running \d+s$/, "a live turn's head must keep its own clock and no figures");
  const held = chipText(
    p.turnHead(
      turnWith(undefined, {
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
