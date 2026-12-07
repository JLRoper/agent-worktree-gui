// The answer reaches the console: a turn's own words are the LAST thing its console draws, not thinking.
//
// THE DEFECT THIS PINS (row #1021). A run's last reasoning can reach the page after its own answer: lib/jobs.js closes
// a thought when the reply's words arrive, and a delta relayed behind them opens a NEW preview row, which
// syncThoughtRows appends where the wire put it - at the console's tail, BELOW the answer the reply already drew. The
// reader's console then ends on thinking ("Should I mention that I did not start it? ...") and the answer reads as if
// it never landed, which is exactly what was reported: every assistant intermittently shows the reasoning block and no
// reply. The store holds the answer (run_35d0ae76 completed with 10,206 output tokens and the full TL;DR), and
// jobs.json recorded it as a text line, so the loss was the DRAW ORDER, not the model and not the record.
//
// The order a reload draws is the true one, and it is core/stream-merge.js's: a block goes in front of the words its
// own reply produced, whatever the store's completion stamp says. So the settle is where the two roads are made one
// again: the wire's preview rows come out, the store's blocks are merged by that rule, and the console is repainted
// from the record. These tests drive the shipped region (the settle in public/board/console-rows.js, called from
// public/board/job-line.js's appendJobLine), and the shipped merge, against stubs.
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

// ---- the shipped stream merge -------------------------------------------------------------------
const mergeContext = vm.createContext({ globalThis: {}, console });
vm.runInContext(read("public/core/stream-merge.js"), mergeContext, { filename: "public/core/stream-merge.js" });
const merge = (lines, blocks) => mergeContext.globalThis.wtStream.merge(lines, blocks, {});

const ANSWER = "TL;DR\n- Nothing in the wake path is broken: Assistant #1 has no clock at all.\n\nOUTPUT\n- #1020 filed for the durable fix.";
const THOUGHT = "Row #1020 filed, queued. Now answer the reader. Should I mention that I did not start it?";
const ANSWER_AT = 1796667471818; // the text line lib/jobs.js recorded for turn 51
const BLOCK_AT = 1796667475950; // the store's stamp on that turn's last reasoning block, 4.1 s LATER

const lines = [
  { kind: "tool", lid: 1, at: ANSWER_AT - 60_000, text: "💻 terminal · curl -s http://127.0.0.1:7331/api/assistant/queue" },
  { kind: "tool-out", lid: 2, at: ANSWER_AT - 59_000, text: "  ↳ terminal" },
  { kind: "text", lid: 3, at: ANSWER_AT, text: ANSWER },
];
const blocks = [{ at: BLOCK_AT, text: THOUGHT }];

test("the merge puts a late-stamped thought in front of the words its own reply produced", () => {
  const merged = merge(lines, blocks);
  const ids = merged.map((l) => (l.kind === "think" ? "think" : l.kind));
  assert.equal(JSON.stringify(ids), JSON.stringify(["tool", "tool-out", "think", "text"]), "the block sits between the last result and the answer");
  assert.equal(merged[merged.length - 1].kind, "text", "the answer is the LAST row the console draws");
  assert.equal(merged[merged.length - 1].text, ANSWER);
});

test("a preview row left in the record puts thinking back at the tail, which is the reported shape", () => {
  // What the wire built live: the answer's line, then a preview row appended when its deltas arrived late.
  const live = [...lines, { kind: "think", lid: "think:1796667474000", at: 1796667474000, text: THOUGHT, preview: true }];
  const tail = live[live.length - 1];
  assert.equal(tail.kind, "think", "the console ends on thinking");
  assert.equal(tail.preview, true, "and it is the wire's preview, not a store block");
});

// ---- the shipped settle -------------------------------------------------------------------------
// settleThoughts, sliced from the shipped file, against stubs for the four page calls it makes.
function loadSettle({ jobs = new Map(), buffers = new Map() } = {}) {
  const region = between("// The turn is over: its thoughts are the STORE's now, not the wire's.", "// ---- end settle thoughts");
  const calls = { end: 0, drop: 0, repaint: 0, marks: [], reads: [] };
  const state = { jobs, jobLines: buffers, jobLineVersion: new Map(), thinkSettled: new Set() };
  const make = new vm.Script(
    `(function(state, markThoughtsSettled, endLiveThought, dropThoughtPreviews, repaintThoughts, loadThinking){
       ${region}
       return settleThoughts;
     })`,
  ).runInThisContext();
  const settle = make(
    state,
    (id) => { calls.marks.push(id); state.thinkSettled.add(String(id)); },
    () => { calls.end += 1; },
    () => { calls.drop += 1; },
    () => { calls.repaint += 1; },
    async (turn, opts) => { calls.reads.push({ id: turn?.id, opts }); },
  );
  return { settle, state, calls };
}

const answerLine = { kind: "text", lid: 3, at: ANSWER_AT, text: ANSWER };
const previewLine = { kind: "think", lid: "think:1796667474000", at: 1796667474000, text: THOUGHT, preview: true };

test("settle drops the wire's preview rows, repaints, and asks the store for the settled blocks", async () => {
  const turn = { id: "a947f7bd", status: "done" };
  const jobs = new Map([[turn.id, turn]]);
  const buffers = new Map([[turn.id, [answerLine, previewLine]]]);
  const h = loadSettle({ jobs, buffers });
  await h.settle(turn);
  assert.equal(h.calls.end, 1, "the live mark is stopped");
  assert.deepEqual(h.calls.marks, ["a947f7bd"], "the turn is marked settled before any read can disagree");
  assert.equal(h.state.thinkSettled.has("a947f7bd"), true, "a live poll in flight cannot put the previews back");
  assert.equal(h.calls.drop, 1, "the preview rows come out of the record");
  assert.equal(h.calls.repaint, 1, "the console is redrawn from the merged record");
  assert.deepEqual(h.calls.reads, [{ id: "a947f7bd", opts: { settled: true } }], "a settled read, not a live one");
});

test("settle still reads the store for a turn that never had a preview, and does not repaint it for nothing", async () => {
  const turn = { id: "cv-1", status: "done" };
  const h = loadSettle({ jobs: new Map([[turn.id, turn]]), buffers: new Map([[turn.id, [answerLine]]]) });
  await h.settle(turn);
  assert.equal(h.calls.drop, 0, "nothing to take out");
  assert.equal(h.calls.repaint, 0, "a full console redraw would be a cost with no change to draw");
  assert.deepEqual(h.calls.reads.map((r) => r.opts), [{ settled: true }], "the store is still read once at the end");
});

test("settle is a no-op with no turn", async () => {
  const h = loadSettle();
  await h.settle(null);
  await h.settle({});
  assert.deepEqual(h.calls, { end: 0, drop: 0, repaint: 0, marks: [], reads: [] });
});

// ---- the two call sites, in the shipped files ---------------------------------------------------
test("the turn's terminal line is what settles its thoughts", () => {
  const append = between("function appendJobLine(evt)", "// The console's own record of the turn");
  assert.match(append, /if \(line\.kind === "result"\) \{\s*flushTypeStream\(evt\.id\);/, "the words are released first");
  assert.match(append, /settleThoughts\(state\.jobs\.get\(evt\.id\)\)/, "then the record is put back in draw order");
});

test("a settled read is settled even while the page still believes the turn runs", () => {
  assert.match(
    consoleSrc,
    /async function loadThinking\(turn, \{ settled = false \} = \{\}\)/,
    "the read takes the settle flag",
  );
  assert.match(
    consoleSrc,
    /const live = turnLive\(turn\) && !settled && !thoughtsSettled\(turn\.id\);/,
    "the settle flag and the turn's own settled mark both beat a stale live status",
  );
});
