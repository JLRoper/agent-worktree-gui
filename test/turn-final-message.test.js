// A run's answer can exist and never reach the card: the record is what a card draws.
//
// THE SHAPE THIS PINS. A gateway can hand a run's answer over only with its terminal event: the deltas carry the
// planning, and the finished reply is published at the end. `settle()` kept that reply on `j.finalMessage`, and the
// card draws the RECORDED LINES - so a settled turn whose lines hold a reasoning row, the tool rows and the run's
// result line, and no assistant text at all, painted a done card with no answer in it while the text sat in the run
// record. Measured on a seed of exactly that shape in a throwaway panel: 221 characters of console, none of the 460
// the record held, and no `.turn-peek` either - the peek is fed from the recorded text lines (public/turns.js
// `turnPeekLine`), so the folded form of the same turn was blank too.
//
// WHAT IS ASSERTED, and it is all off the shipped code, not a copy of it:
//
//   1. THE RECORD. A real `Jobs` store settles a row of that shape (a reasoning line, no `text` line, the run's
//      result line) with the answer on its terminal result. The record then holds that answer as a `text` line,
//      ONCE, with the label that says how it arrived directly above it, and `summary()` - what /api/jobs and
//      /api/state hand the page - carries both.
//   2. THE DRAW. The page's own renderer (public/turns.js and public/board/stream-body.js, run in a vm the way
//      test/turn-closed-form.test.js runs them) draws that answer in the console, under the label, and the folded
//      turn's peek carries the answer's first sentence.
//   3. A TURN THAT STREAMED ITS ANSWER IS UNTOUCHED: one text line, no label, no second copy in the markup.
//   4. A TURN WITH NEITHER still reads done and records nothing new.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { Jobs } from "../lib/jobs.js";

// The fold book the renderer asks, loaded the way the page loads it (a classic script, on the global).
await import("../public/core/turn-fold.js");
const wtTurnFold = globalThis.wtTurnFold;

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const turnsSrc = read("../public/turns.js");
const bodySrc = read("../public/board/stream-body.js");

// The measured reply (run_4d3a1e67da914d7f8c75e8ef0eda4794, turn 30 of panel-assistant-3), shortened to its three
// shapes: an opening sentence, a list, and the line the reader is meant to act on.
const OPENING = "Here it is again, and it got better in the last few minutes.";
const ANSWER = [
  OPENING,
  "",
  "- **The spawn worked.** Live job **910b479b**, started **17:45:27**, tree cut at main with 0 files changed.",
  "- **The row linked itself at the cut**: #1090 reads running under its own thread.",
  "",
  "WATCH wtgui-read-row-assistant-3-1090-fi-a59874: its run ends, or the tree goes dirty with no live run.",
].join("\n");
const LABEL = /the run's terminal result/;

const AT = Date.parse("2026-12-14T17:47:54.339Z");
const iso = (ms) => new Date(ms).toISOString();

// The row as the store held it: a standing briefing, the run's own init line, ONE reasoning entry, two tool rows and
// the run's result line. No `text` line anywhere - the answer was only ever on the terminal event.
function blankRow({ id = "b1091", lines = null, status = "running" } = {}) {
  return {
    id,
    thread: "panel-assistant-3",
    turn: 30,
    prompt: "read the row, then land the work",
    status,
    startedAt: iso(AT),
    model: "deepseek-v4.1-flash-1017",
    lines: lines || [
      { kind: "cmd", text: "POST http://127.0.0.1:8642/v1/runs · session panel-assistant-3", lid: 1, at: AT + 100 },
      { kind: "init", text: "run run_4d3a1e67da914d7f8c75e8ef0eda4794 · turn 30", lid: 2, at: AT + 200 },
      { kind: "dim", text: "🧠 reasoning · the row asks for a settled turn's answer, so read what the settle wrote", think: "the row asks for a settled turn's answer, so read what the settle wrote", lid: 3, at: AT + 900 },
      { kind: "tool", text: "💻 terminal · node -e 'const j = require(0)'", lid: 4, at: AT + 4_000 },
      { kind: "tool-out", text: "  ↳ terminal", lid: 5, at: AT + 4_400 },
      { kind: "result", text: "run completed · tokens 290597 (in 288845 / out 1752)", lid: 6, at: AT + 21_000 },
    ],
  };
}

// A real store, on a file of its own, with the one child door a bare Jobs still needs.
function store() {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-final-message-"));
  const jobs = new Jobs({ config: { jobsFile: path.join(dir, "jobs.json"), defaultCwd: dir }, onEvent: () => {}, onLog: () => {}, children: { killScope: () => 0 } });
  const settle = (row, run = { output: ANSWER }) => {
    jobs.jobs.set(row.id, row);
    jobs.settle(row, "completed", { ...run, usage: run.usage || { total_tokens: 290_597, input_tokens: 288_845, output_tokens: 1_752 } });
    return row;
  };
  return { jobs, settle };
}

// ---- the page's own renderer, in a vm ---------------------------------------------------------------------------
// public/turns.js draws the head and the peek, public/board/stream-body.js draws the console and the block. Only the
// console land they reach for is stubbed (`windowLines`, the tool burst, the markdown renderer), so what is asserted
// is the shipped turn view drawing shipped record lines.
function render({ lines, status = "done", open = true } = {}) {
  const turn = {
    id: "b1091",
    thread: "panel-assistant-3",
    prompt: "read the row, then land the work",
    status,
    startedAt: iso(AT),
    endedAt: iso(AT + 21_000),
    durationMs: 21_000,
    tokens: { total: 290_597 },
    lines,
  };
  // A newer turn beside it, so the fold book's answer for `b1091` is whatever the test asked for.
  const newer = { id: "b1092", prompt: "the next one", status: "done", lines: [] };
  const state = {
    jobLines: new Map([["b1091", lines]]),
    jobs: new Map([["b1091", turn], ["b1092", newer]]),
    codeBoxOpen: new Set(),
    pinnedTurns: new Set(),
    haHit: null,
    turnOpen: new Map([["b1091", open]]),
    turnPage: new Map(),
    thinkCache: new Map(),
  };
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const ctx = vm.createContext({
    state,
    esc,
    linkifyText: esc,
    CSS: { escape: (v) => String(v) },
    isBookkeeping: () => false,
    jobLines: (id) => state.jobLines.get(id) || [],
    windowLines: (all) => all,
    inflightToolIndex: () => -1,
    turnLive: (t) => ["queued", "running", "starting"].includes(String(t?.status || "")),
    turnStateText: () => "done · 21s",
    // The head's hover for its two token figures; the head's own text is stubbed in this context, so nothing
    // here reads it (queue row 1099).
    turnTokensTitle: () => "",
    setScroll() {},
    // The console land: one row per line, and the prose handed to a stand-in for core/console-markdown.js.
    burstGroups: (list) => list.map((line) => ({ group: false, line })),
    lineHtml: (l, live = "", cls = "") => `<div class="jl jl-${esc(l.kind)}${cls ? ` ${cls}` : ""}" data-lid="${esc(l.lid)}">${esc(l.text)}</div>`,
    consoleMdIsProse: (kind) => kind === "text",
    consoleMdHtml: (list) => list.map((l) => `<div class="md-block md-para">${esc(l.text)}</div>`).join(""),
    turnSubagentsHtml: () => "",
    subagentsCompactHtml: () => "",
    marchRowHtml: () => "",
    consoleToolsHtml: () => "",
    toBottomBtnHtml: () => "",
    outGripHtml: () => "",
    wtTurnFold,
    localStorage: { getItem: () => null, setItem() {} },
  });
  vm.runInContext(turnsSrc, ctx);
  vm.runInContext(bodySrc, ctx);
  const conv = { thread: "panel-assistant-3", turns: [turn, newer], latest: newer };
  return vm.runInContext("turnBlock", ctx)(conv, turn, 0);
}

// ---- 1. the record ----------------------------------------------------------------------------------------------
test("a settled turn whose blocks hold no assistant text records the run's terminal answer", () => {
  const { jobs, settle } = store();
  const row = settle(blankRow());

  const texts = row.lines.filter((l) => l.kind === "text");
  assert.equal(texts.length, 1, "the answer is recorded once, as the one text line the card draws");
  assert.equal(texts[0].text, ANSWER, "and it is the run's own last word, byte for byte");
  assert.equal(row.lines[row.lines.length - 1], texts[0], "the answer is the LAST row the console draws");

  const at = row.lines.indexOf(texts[0]) - 1;
  assert.match(String(row.lines[at].text), LABEL, "the row directly above it says what it is");
  assert.equal(row.lines[at].kind, "dim", "and it is drawn as a panel note, not as more prose");

  assert.equal(row.finalMessage, ANSWER, "the run record still keeps it on finalMessage as well");

  // What the page is handed: /api/jobs and /api/state both send summary(), so the card receives both rows.
  const card = jobs.summary(row);
  assert.ok(card.lines.some((l) => l.kind === "text" && l.text === ANSWER), "the card is handed the answer");
  assert.ok(card.lines.some((l) => LABEL.test(String(l.text))), "and the label that says how it arrived");
});

// ---- 2. the draw ------------------------------------------------------------------------------------------------
test("the card draws that answer, under the label, and the folded turn's peek carries its first sentence", () => {
  const { settle } = store();
  const row = settle(blankRow());

  const open = render({ lines: row.lines });
  const answerAt = open.indexOf(ANSWER.slice(0, 60));
  assert.ok(answerAt > 0, "the open card's console holds the answer");
  assert.equal(open.split(ANSWER.slice(0, 60)).length - 1, 1, "exactly once");
  const labelAt = open.search(LABEL);
  assert.ok(labelAt > 0, "the label is drawn too");
  assert.ok(open.indexOf("run completed") < labelAt, "after the run's own result line");
  assert.ok(labelAt < answerAt, "and above the answer it explains");
  assert.match(open, /class="jl jl-dim"/, "the label is a console note, not the answer's own line");
  assert.doesNotMatch(open, /jl-final/, "no second renderer: the one console draws it");

  const folded = render({ lines: row.lines, open: false });
  assert.match(folded, /class="turn-peek"/, "a folded turn is the peek");
  assert.ok(folded.includes(OPENING), "and the peek carries the answer's first sentence");
  assert.equal(folded.includes("job-out"), false, "a folded turn still draws no console");
});

// ---- 3. a turn that streamed is untouched -----------------------------------------------------------------------
test("a turn that did stream its answer is left exactly as it was", () => {
  const streamed = [
    { kind: "tool", text: "💻 terminal · npm run test:changed", lid: 11, at: AT + 1_000 },
    { kind: "tool-out", text: "  ↳ terminal", lid: 12, at: AT + 2_000 },
    { kind: "text", text: ANSWER, lid: 13, at: AT + 3_000 },
    { kind: "result", text: "run completed · tokens 290597", lid: 14, at: AT + 21_000 },
  ];
  const { jobs, settle } = store();
  const row = settle(blankRow({ id: "b1093", lines: streamed }));

  assert.equal(row.lines.filter((l) => l.kind === "text").length, 1, "no second copy of the answer");
  assert.equal(row.lines.length, streamed.length, "and no row added at all");
  assert.equal(row.lines.some((l) => LABEL.test(String(l.text))), false, "no label was added to a live answer");

  const open = render({ lines: row.lines });
  assert.equal(open.split(ANSWER.slice(0, 60)).length - 1, 1, "the card draws it once");
  assert.doesNotMatch(open, LABEL, "and says nothing about a terminal result that did not happen");
  assert.equal(jobs.summary(row).lines.length, streamed.length, "the summary is the record, unchanged");
});

// ---- 4. a turn with neither -------------------------------------------------------------------------------------
test("a turn that ended with no answer at all still reads done and records nothing new", () => {
  const { settle } = store();
  const row = settle(blankRow({ id: "b1094" }), {});

  assert.equal(row.lines.some((l) => l.kind === "text"), false, "no text line was invented");
  assert.equal(row.lines.some((l) => LABEL.test(String(l.text))), false, "and no label");
  assert.equal(row.finalMessage, undefined, "there was no answer to keep");

  const open = render({ lines: row.lines });
  assert.equal(open.includes(OPENING), false, "the card draws no answer");
  assert.match(open, /class="turn[ "'].*data-turn="b1091"/, "and it is still the turn's own block");
});
