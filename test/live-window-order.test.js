// The live window keeps draw order, not arrival order: a running turn's console ends on its answer.
//
// THE DEFECT THIS PINS (row #1023, the live half of #1021). While a turn runs, the console record is the order the
// wire delivered: the answer is pushed as a text line when the reply's words arrive, and a reasoning delta relayed
// behind it opens a NEW preview row at the record's tail. syncThoughtRows appends that row where the wire put it, so
// for the last seconds of the turn the console ends on thinking and the answer sits above it, out of the reader's
// view at the bottom of the box. 2.11.18 fixed the SETTLED turn (settleThoughts drops the previews and lets
// core/stream-merge.js place the store's blocks); this is the same rule applied one poll earlier, while the turn is
// still live, so the answer is the last row before the settle too.
//
// The reorder is driven by the shipped orderThoughtPreviews and the shipped merge, and the live branch of the
// shipped loadThinking is held to calling it before it repaints. The reorder and that call site are both in
// public/board/console-rows.js; the merge rule they ask is public/core/stream-merge.js.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { consoleSource } from "../tools/panel-testkit.mjs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const consoleSrc = consoleSource();

function between(a, b) {
  const i = consoleSrc.indexOf(a);
  const j = consoleSrc.indexOf(b, i + a.length);
  assert.ok(i > 0 && j > i, `${a} .. ${b} is in the shipped console`);
  return consoleSrc.slice(i, j);
}

// ---- the shipped stream merge and the shipped reorder ------------------------------------------
function loadOrder() {
  const region = between("// While a turn runs, its preview rows sit in the console in ARRIVAL order", "// A turn whose terminal line has been drawn");
  const context = vm.createContext({ globalThis: {}, console });
  vm.runInContext(read("public/core/stream-merge.js"), context, { filename: "public/core/stream-merge.js" });
  const make = new vm.Script(`(function(state){ ${region}; return orderThoughtPreviews; })`);
  const order = make.runInContext(context);
  const state = { jobLines: new Map() };
  return { order: order(state), state };
}

const ANSWER = "TL;DR - Nothing in the wake path is broken: Assistant #1 has no clock at all.";
const THOUGHT = "Row #1020 filed, queued. Now answer the reader. Should I mention that I did not start it?";
const ANSWER_AT = 1796667471818;
const PREVIEW_AT = 1796667474000; // the delta arrived 2.2 s behind the answer it belongs before

const tool = { kind: "tool", lid: 1, at: ANSWER_AT - 60_000, text: "terminal - curl -s http://127.0.0.1:7331/api/state" };
const result = { kind: "tool-out", lid: 2, at: ANSWER_AT - 59_000, text: "  result" };
const answer = { kind: "text", lid: 3, at: ANSWER_AT, text: ANSWER };
const preview = { kind: "think", lid: "think:1796667474000", at: PREVIEW_AT, text: THOUGHT, preview: true, live: true };

test("a late preview row is moved in front of the answer by the same rule the settled console uses", () => {
  const { order, state } = loadOrder();
  state.jobLines.set("turn-1", [tool, result, answer, preview]);
  assert.equal(order({ id: "turn-1" }), true, "the record changed");
  const rows = [...state.jobLines.get("turn-1")];
  assert.deepEqual(
    rows.map((l) => (l.kind === "think" ? "think" : l.kind)),
    ["tool", "tool-out", "think", "text"],
    "the thought sits between the last result and the answer",
  );
  assert.equal(rows[rows.length - 1].kind, "text", "the answer is the LAST row the console draws");
  assert.equal(rows[rows.length - 1].text, ANSWER);
});

test("the moved row keeps its own object, words, at and live mark", () => {
  const { order, state } = loadOrder();
  state.jobLines.set("turn-1", [tool, result, answer, preview]);
  order({ id: "turn-1" });
  const moved = state.jobLines.get("turn-1")[2];
  assert.equal(moved, preview, "the row is moved, never rewritten");
  assert.equal(moved.text, THOUGHT);
  assert.equal(moved.at, PREVIEW_AT);
  assert.equal(moved.live, true, "the still-thinking mark survives the move");
});

test("a record already in draw order is not touched", () => {
  const { order, state } = loadOrder();
  const buf = [tool, result, preview, answer];
  state.jobLines.set("turn-1", buf);
  assert.equal(order({ id: "turn-1" }), false, "nothing moved, so nothing is repainted for it");
  assert.equal(state.jobLines.get("turn-1"), buf, "the same array is still the record");
});

test("an earlier thought that already led to its call stays in front of it", () => {
  const { order, state } = loadOrder();
  const first = { kind: "think", lid: `think:${ANSWER_AT - 70_000}`, at: ANSWER_AT - 70_000, text: "Let me look at the queue.", preview: true, live: false };
  state.jobLines.set("turn-1", [first, tool, result, answer, preview]);
  order({ id: "turn-1" });
  assert.deepEqual(
    [...state.jobLines.get("turn-1")].map((l) => (l.kind === "think" ? "think" : l.kind)),
    ["think", "tool", "tool-out", "think", "text"],
    "only the late row moves, and the answer still ends the console",
  );
});

test("no preview, no record, and a wordless preview are all left alone", () => {
  const { order, state } = loadOrder();
  assert.equal(order(null), false);
  assert.equal(order({}), false);
  assert.equal(order({ id: "absent" }), false);
  state.jobLines.set("turn-1", [tool, result, answer]);
  assert.equal(order({ id: "turn-1" }), false, "a settled record has no preview to place");
  const empty = { kind: "think", lid: "think:1796667475000", at: PREVIEW_AT + 1, text: "", preview: true, live: true };
  state.jobLines.set("turn-2", [tool, result, answer, empty]);
  assert.equal(order({ id: "turn-2" }), false, "a row with no words is not placeable and keeps its tail");
});

// ---- the call site, in the shipped live read ----------------------------------------------------
test("the live store read reorders the record after it syncs the rows and before it repaints", () => {
  assert.match(
    consoleSrc,
    /if \(!live\) dropThoughtPreviews\(turn\);\s*\n\s*else syncThoughtRows\(turn, blocks\.filter\(\(b\) => b && b\.preview\)\);\s*\n\s*(?:\/\/[^\n]*\n\s*)+if \(live\) orderThoughtPreviews\(turn\);\s*\n\s*repaintThoughts\(turn\);/,
    "the live poll puts the record in draw order before the repaint",
  );
});

test("the reorder only runs on a live read; a settled read still drops the previews", () => {
  const region = between("async function loadThinking(turn", "// The turn is over: its thoughts are the STORE's now");
  assert.match(region, /const live = turnLive\(turn\) && !settled && !thoughtsSettled\(turn\.id\);/);
  assert.match(region, /if \(live\) orderThoughtPreviews\(turn\);/);
  assert.match(region, /if \(!live\) dropThoughtPreviews\(turn\);/);
});
