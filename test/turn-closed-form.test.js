// A closed turn is ONE shape: head plus one clamped answer line, whether or not it was ever opened.
//
// The board used to draw two shapes for that one state. A turn the reader had never opened drew its head and the
// peek; a turn that had been showing when the next one was sent drew a six-line compact block instead, with a
// "N tool lines folded - open for the whole turn" footer. Two shapes for one state is the defect this file pins:
//
//   1. THE EQUALITY - the same turn rendered closed with no fold entry at all (never opened) and closed with a
//      `false` entry (opened, then collapsed) is the SAME markup, byte for byte;
//   2. that markup holds exactly one `.turn-peek`, no `.turn-compact`, and the peek's text is the answer's first
//      sentence - one line of prose, not a block;
//   3. the source has no second closed form left to draw: no compactHtml, no .turn-compact rule in the sheets, no
//      "freeze a snippet" answer in Settings, no turnCompact book on the page;
//   4. the running turn's peek is untouched: a live turn's line is the tool call it is on, marked `is-tool`.
//
// The browser half of the same rule is tools/verify-turn-peek.mjs: a real panel, real clicks on the head, and the
// same equality measured on the drawn DOM. This file is the fast half, and it needs no page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { readStyleSheets } from "./style-sheets.js";

// The fold book the renderer asks, loaded the way the page loads it (a classic script, on the global).
await import("../public/core/turn-fold.js");
const wtTurnFold = globalThis.wtTurnFold;

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const turnsSrc = read("../public/turns.js");
const bodySrc = read("../public/board/stream-body.js");
const sheets = readStyleSheets();
const html = read("../public/index.html");
const app = read("../public/app.js");

const SENTENCE = "The landing came back green on every check, the changelog rendered, the row chips passed.";
const ANSWER = `${SENTENCE} The rest of this paragraph is what an open console would show.`;
const STORE = [
  { kind: "tool", text: "terminal \u00b7 npm run test:changed", lid: 1, at: 1 },
  { kind: "tool-out", text: "\u21b3 terminal \u00b7 0 exit", lid: 2, at: 2 },
  { kind: "text", text: ANSWER, lid: 3, at: 3 },
];

// The two classic scripts the block lives in, in one page-shaped context: public/turns.js draws the head and the
// peek, public/board/stream-body.js draws the block around them. Only the names those two reach for are here.
function render({ lines = STORE, fold = undefined, live = false } = {}) {
  const turn = {
    id: "t1",
    prompt: "do the thing",
    status: live ? "queued" : "done",
    startedAt: "2026-12-08T12:00:00.000Z",
    endedAt: "2026-12-08T12:00:30.000Z",
    durationMs: 30_000,
    tokens: { total: 1200 },
    lines,
  };
  // A newer turn beside it, so `t1` is an OLDER turn and is closed unless the fold book says otherwise.
  const newer = { id: "t2", prompt: "the next one", status: "done", lines: [] };
  const state = {
    jobLines: new Map([["t1", lines]]),
    jobs: new Map([["t1", turn], ["t2", newer]]),
    codeBoxOpen: new Set(),
    pinnedTurns: new Set(),
    haHit: null,
    turnOpen: new Map(),
    turnPage: new Map(),
  };
  if (fold !== undefined) state.turnOpen.set("t1", fold);
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const ctx = vm.createContext({
    state,
    esc,
    linkifyText: esc,
    CSS: { escape: (v) => String(v) },
    isBookkeeping: () => false,
    jobLines: (id) => state.jobLines.get(id) || [],
    turnLive: (t) => Boolean(t && String(t.status || "") === "queued"),
    turnStateText: () => "done \u00b7 30s",
    // The head's hover for its two token figures; the head's own text is stubbed in this context, so nothing
    // here reads it (queue row 1099).
    turnTokensTitle: () => "",
    setScroll() {},
    subagentsCompactHtml: () => "",
    wtTurnFold,
    localStorage: { getItem: () => null, setItem() {} },
  });
  vm.runInContext(turnsSrc, ctx);
  vm.runInContext(bodySrc, ctx);
  const conv = { thread: "th", turns: [turn, newer], latest: newer };
  return vm.runInContext("turnBlock", ctx)(conv, turn, 0);
}

test("a closed turn is the same markup whether it was never opened or opened and collapsed", () => {
  // Never opened: no entry in the fold book at all. Opened then collapsed: the book says false. The renderer may not
  // be able to tell the two apart - that equality IS the row's acceptance test.
  const neverOpened = render();
  const openedThenCollapsed = render({ fold: false });
  assert.equal(openedThenCollapsed, neverOpened, "the collapsed turn is byte for byte the never-opened one");
  assert.match(neverOpened, /class="turn folded" data-turn="t1"/, "it is drawn closed");
});

test("the closed turn holds one peek, no compact block, and one line of the answer", () => {
  const drawn = render({ fold: false });
  assert.equal(drawn.split('class="turn-peek"').length - 1 + drawn.split('class="turn-peek is-').length - 1, 1, "exactly one .turn-peek");
  assert.equal(drawn.includes("turn-compact"), false, "no .turn-compact block");
  assert.equal(drawn.includes("folded</div>"), false, "and no 'N tool lines folded' footer");
  assert.ok(drawn.includes(SENTENCE), "the peek carries the answer's first sentence");
  assert.equal(drawn.includes("The rest of this paragraph"), false, "and not the rest of it");
  assert.equal(drawn.includes("job-out"), false, "a closed turn draws no console");
});

test("a live turn's peek is still the tool it is on", () => {
  const drawn = render({ lines: [{ kind: "tool", text: "terminal \u00b7 npm run verify:row-chips", lid: 1, at: 1 }], live: true });
  assert.match(drawn, /class="turn-peek is-tool"/, "the running peek keeps its own ink");
  assert.ok(drawn.includes("verify:row-chips"), "and the call it is on");
});

test("nothing left can draw a second closed form", () => {
  // The renderer: one closed branch, and it draws the peek.
  assert.equal(bodySrc.includes("compactHtml"), false, "the block builder is gone from the renderer");
  assert.equal(bodySrc.includes("turnCompact"), false, "and the book it read");
  assert.equal(bodySrc.includes("${peekHtml(turn)}"), true, "the closed branch draws the peek");
  // The builders: the page has none.
  assert.equal(turnsSrc.includes("function compactHtml"), false);
  assert.equal(turnsSrc.includes("commandCardsHtml("), false, "and the answer-as-cards builder it alone used");
  // The sheets: every rule of the block and its footer is gone. Comments are stripped first, so a note that NAMES
  // the form this row removed is not mistaken for the form itself.
  const rules = sheets.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(rules, /\.turn-compact/, "no .turn-compact rule in any sheet");
  assert.doesNotMatch(rules, /\.turn\.compact/, "no frozen-turn class in any sheet");
  // The page's state and the setting: no third book, no "freeze a snippet" answer.
  assert.equal(app.includes("turnCompact"), false, "the page keeps no third fold book");
  assert.equal(html.includes('value="snippet"'), false, "Settings offers no snippet answer");
  assert.equal(html.includes("freeze a snippet"), false, "and its tooltip names none");
});
