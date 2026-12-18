// THE TURN CONSOLE STREAM IS KEYED, AND A KEY IS DRAWN ONCE.
//
// The reader's report (queue row 1208): an assistant turn's body printed TWICE inside one card, about one turn in
// ten, with the panel's own `Prompt:` card repeated under it. The store shows the same shape in two measured turns on
// this box:
//
//   job efc02de0 (panel-assistant-3, 2026-12-18T00:33:18Z) holds its 1,907-character answer TWICE - lids 2487919 and
//   2487921, identical text - with the panel's result line "run completed in the gateway . this panel lost the stream
//   at a restart" between them. The panel restarted mid-run, the boot adopted the finished run (`adoptRun`), and the
//   adopt pushed `run.output` over a record that had already streamed it. That is the real delivery behind the
//   screenshot, not the "an event from the gateway arrived after 26s" line (which belongs to the NEXT turn's wait row
//   and only says the gateway was quiet for 26 s).
//
//   job cecdeb7e holds its "run completed . tokens ..." result row twice (lids 2488093 and 2488094): two observers of
//   one terminal run each pushed the ending before `settle()` noticed there was nothing left to do.
//
// The console was APPEND-ONLY (insertAdjacentHTML("beforeend", ...)), so a second delivery of the same lines drew a
// second copy. Three shapes are pinned here, on the shipped functions:
//
//   1. a line delivered twice is ONE row (a row's key is the turn plus the line's id; a key already drawn is replaced
//      in place, whatever mode the frame claims);
//   2. a replay that restarts at line 0 RESETS that turn's stream - the panel's record loses the lines the run is
//      about to re-deliver, keeps its own, and the page is told on the frame, so the replay leaves one copy;
//   3. the missing-output salvage appends NOTHING when the record already carries the answer, and records what it
//      decided either way (`j.answerSalvage`), so the case is visible next time.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { consoleSource } from "../tools/panel-testkit.mjs";
import { Jobs } from "../lib/jobs.js";
import { answerInLines } from "../lib/jobs/console-lines.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");

// ---- the shipped page functions, in one vm context -------------------------------------------------------
// public/core/console-markdown.js publishes itself on `window`; the console's own key helpers are sliced by their
// markers out of public/board/console-stream.js, which is a page classic script and not a module.
const context = vm.createContext({ window: {}, console });
vm.runInContext(read("public/core/console-markdown.js"), context, { filename: "public/core/console-markdown.js" });
const CM = context.window.WMApp.core.consoleMarkdown;

const streamSrc = read("public/board/console-stream.js");
const lineSrc = read("public/board/job-line.js");
const jobsSrc = read("lib/jobs.js");

function sliceOf(src, a, b) {
  const i = src.indexOf(a);
  const j = src.indexOf(b, i + a.length);
  assert.ok(i > 0 && j > i, `markers found: ${a} .. ${b}`);
  return src.slice(i, j);
}
const slice = (a, b) => sliceOf(streamSrc, a, b);
const keyed = slice("// ---- a turn's stream, keyed", "// ---- end a turn's stream, keyed");
const keyHelpers = new Function(
  "lidRows",
  `${keyed}\nreturn { consoleRowKey, consoleStreamRestart, drawnRowForKey };`,
)(function lidRows(out, lid) {
  return (out.rows || []).filter((r) => String(r.dataset.lid) === String(lid) && r.isConnected);
});
const { consoleRowKey, consoleStreamRestart, drawnRowForKey } = keyHelpers;

// ---------------------------------------------------------------- shape 1: a line delivered twice is ONE row
test("a row's key is the turn plus the line's id", () => {
  assert.equal(consoleRowKey("efc02de0", { lid: 2487919 }), "efc02de0#2487919");
  assert.equal(consoleRowKey("efc02de0", { lid: "think:1796667474000" }), "efc02de0#think:1796667474000");
  // A line with no id is keyed by its stamp and kind: the most a panel frame can be known by, and stable across a
  // second delivery of the same frame.
  assert.equal(consoleRowKey("efc02de0", { at: 1796667474000, kind: "dim" }), "efc02de0#1796667474000:dim");
  assert.notEqual(consoleRowKey("a", { lid: 1 }), consoleRowKey("b", { lid: 1 }), "the turn is part of the key");
});

test("the row a key already owns is found, so the draw path can replace it instead of appending", () => {
  const drawn = { dataset: { lid: "2487919", lkey: "efc02de0#2487919" }, isConnected: true };
  const out = { rows: [drawn], querySelectorAll: (sel) => (sel === '[data-lkey="efc02de0#2487919"]' ? [drawn] : []) };
  assert.equal(drawnRowForKey(out, { lid: 2487919 }), drawn, "found by id, through the console's own index");
  // A line with no id has no index entry: the key is the only way to find its row.
  const dim = { dataset: { lkey: "efc02de0#1796667474000:dim" }, isConnected: true };
  const bare = { rows: [], querySelectorAll: (sel) => (sel === '[data-lkey="efc02de0#1796667474000:dim"]' ? [dim] : []) };
  assert.equal(drawnRowForKey(bare, { at: 1796667474000, kind: "dim" }, "efc02de0#1796667474000:dim"), dim);
  assert.equal(drawnRowForKey({ rows: [], querySelectorAll: () => [] }, { lid: 7 }), null, "a key not drawn is appended");
});

test("a prose row is drawn with its key on the markup", () => {
  const html = CM.appendRow({ kind: "text", lid: 2487919, text: "the same words" }, "para", { key: "efc02de0#2487919" });
  assert.match(html, /data-lid="2487919"/);
  assert.match(html, /data-lkey="efc02de0#2487919"/);
  // Every shape of prose row carries it: a list item and a heading included.
  assert.match(CM.appendRow({ kind: "text", text: "- an item" }, "list", { key: "t#2" }), /data-lkey="t#2"/);
  assert.match(CM.appendRow({ kind: "text", text: "## a head" }, "head", { key: "t#3" }), /data-lkey="t#3"/);
  assert.match(CM.appendRow({ kind: "text", text: "a fence line" }, "fence", { key: "t#4" }), /data-lkey="t#4"/);
});

test("the shipped draw path replaces a row it already drew, in every mode - not only on `set`", () => {
  const draw = sliceOf(lineSrc, "// One line into every pane showing this turn.", "refreshJobPreview(evt.id);");
  assert.match(draw, /const key = consoleRowKey\(evt\.id, line\);/, "one key per line, computed once");
  assert.match(draw, /const existing = drawnRowForKey\(out, line, key\);/, "resolved by key before any appending");
  assert.match(draw, /if \(existing\) \{\n\s*\/\/ One rule for both writers/, "a drawn key is replaced before the branches");
  assert.doesNotMatch(draw, /line\.mode === "set" && existing/, "the `set`-only rule is what let a `new` re-delivery append");
  assert.match(draw, /appendProseLine\(out, line, streaming, shownText, key\)/, "a key not drawn is appended WITH its key");
  assert.match(draw, /div\.dataset\.lkey = key;/, "a plain row carries its key too");
  // A tool line already drawn joins no burst a second time. The key it is FOUND by is computed above the check -
  // a `const` read before its own declaration throws (job-line-tool-key.test.js holds that order down).
  assert.match(
    draw,
    /if \(isTool\) \{\n(?:\s*\/\/[^\n]*\n)*\s*const key = [^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*if \(drawnRowForKey\(out, line, key\)\)/,
  );
});

test("the page's own record replaces a line it already holds instead of pushing a second copy", () => {
  const record = sliceOf(lineSrc, "function recordJobLine(evt) {", "// One line into every pane showing this turn.");
  const make = new Function(
    "state",
    "turnLive",
    "consoleMdIsProse",
    "consoleMdPhysicalLines",
    "trimJobLines",
    "refreshTurnPeek",
    "JOB_LINES_PER_TURN",
    `${record}\nreturn recordJobLine;`,
  );
  const state = { jobs: new Map(), jobLines: new Map(), jobLineVersion: new Map() };
  const recordJobLine = make(
    state,
    () => false,
    CM.isProse,
    CM.physicalLines,
    () => 0,
    () => {},
    600,
  );
  const line = { kind: "text", lid: 9001, at: 1, text: "the same words" };
  recordJobLine({ id: "t1", line: { ...line, mode: "new" } });
  assert.equal(state.jobLines.get("t1").length, 1);
  // The same line id, handed over again: the buffer holds it ONCE, and at the new words.
  recordJobLine({ id: "t1", line: { ...line, text: "the same words, and more", mode: "new" } });
  assert.equal(state.jobLines.get("t1").length, 1, "a second delivery is not a second line");
  assert.equal(state.jobLines.get("t1")[0].text, "the same words, and more", "it is the line the frame now carries");
  // A different id is a different line.
  recordJobLine({ id: "t1", line: { kind: "text", lid: 9002, at: 2, text: "a new paragraph" } });
  assert.equal(state.jobLines.get("t1").length, 2);
});

test("the result line of one run is recorded once, however many observers read the ending", () => {
  const j = { id: "cecdeb7e", status: "running", lines: [], verdict: null };
  const settles = [];
  const stub = {
    onLog() {},
    onEvent() {},
    push: Jobs.prototype.push,
    emitLine() {},
    flushText() {},
    closeReasoning() {},
    queueText() {},
    scanUrls() {},
    scanTurnUrls() {},
    settle(job, status, run) {
      settles.push(status);
      job.status = "done";
    },
  };
  const run = { status: "completed", usage: { total_tokens: 10, input_tokens: 8, output_tokens: 2 } };
  assert.equal(Jobs.prototype.applyRunAnswer.call(stub, j, run), true, "the first read settles the card");
  assert.equal(Jobs.prototype.applyRunAnswer.call(stub, j, run), false, "a second observer of the same ending is refused");
  const endings = j.lines.filter((l) => l && l.kind === "result");
  assert.equal(endings.length, 1, `one ending, not two: ${JSON.stringify(endings.map((l) => l.text))}`);
  assert.deepEqual(settles, ["completed"]);
});

// ------------------------------------------------------------------- shape 2: a replay from 0 is ONE copy
test("a replay that restarts at line 0 is the frame the page resets on", () => {
  assert.equal(consoleStreamRestart({ restart: true }), true);
  assert.equal(consoleStreamRestart({ line: { restart: true } }), true);
  assert.equal(consoleStreamRestart({ line: { kind: "text", text: "x" } }), false);
  assert.equal(consoleStreamRestart(null), false);
  assert.match(
    read("public/board/job-line.js"),
    /if \(consoleStreamRestart\(evt\)\) \{\s*resetJobStream\(evt\.id\);/,
    "the page resets the turn before it draws a replayed line",
  );
});

test("a replay resets the run's own lines and keeps the panel's", () => {
  const j = {
    id: "efc02de0",
    status: "running",
    lastSeq: null,
    lines: [
      { kind: "cmd", text: "POST http://127.0.0.1:8642/v1/runs" },
      { kind: "text", lid: 2487919, text: "the answer, streamed", src: "run" },
      { kind: "tool", lid: 2487920, text: "terminal · git status", src: "run" },
      { kind: "dim", text: "an event from the gateway arrived after 26s" },
      { kind: "result", lid: 2487921, text: "run completed in the gateway" },
    ],
    curText: { lid: 2487919, text: "the answer, streamed" },
    textSent: { lid: 2487919, text: "the answer, streamed" },
  };
  const frames = [];
  const stub = {
    onEvent: (e) => frames.push(e),
    onLog() {},
    schedulePersist() {},
    runLines: Jobs.prototype.runLines,
    resetRunStream: Jobs.prototype.resetRunStream,
  };
  const dropped = Jobs.prototype.resetRunStream.call(stub, j, { why: "no resume cursor" });
  assert.equal(dropped, 2, "the two lines the run is about to re-deliver");
  assert.deepEqual(
    j.lines.map((l) => l.kind),
    ["cmd", "dim", "result"],
    "the panel's own account of the turn is kept: what it posted, what it measured, how the run ended",
  );
  assert.equal(j.curText, null, "the open paragraph starts over");
  assert.equal(j.streamReset.dropped, 2);
  assert.equal(j.streamReset.kept, 3);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].type, "jobline");
  assert.equal(frames[0].restart, true, "the page is told, so its console is emptied rather than appended to");
  assert.equal(frames[0].dropped, 2);
});

test("a re-subscribe with no resume cursor resets, and a fresh run with nothing recorded does not", () => {
  const follow = read("lib/jobs.js");
  assert.match(
    follow,
    /if \(!Number\.isInteger\(j\.lastSeq\) && this\.runLines\(j\)\.length\) \{\s*this\.resetRunStream\(j,/,
    "a subscribe from zero over a transcript the panel already holds is the replay",
  );
  const stub = { runLines: Jobs.prototype.runLines };
  assert.equal(Jobs.prototype.runLines.call(stub, { lines: [{ kind: "text", src: "run" }, { kind: "dim" }] }).length, 1);
  assert.equal(Jobs.prototype.runLines.call(stub, { lines: [] }).length, 0, "nothing recorded: nothing to reset");
});

test("an event this panel already took off the run is not printed again", () => {
  const j = { id: "efc02de0", status: "running", lines: [], eventCount: 4, lastSeq: 40, curText: null, textSent: null };
  const stub = {
    jobs: new Map(),
    onLog() {},
    onEvent() {},
    emitLine() {},
    flushText: Jobs.prototype.flushText,
    push: Jobs.prototype.push,
    closeReasoning() {},
    queueText() {},
    scanUrls() {},
    waitLineOf: () => null,
    noteFirstEvent() {},
    noteToolStart() {},
    noteToolDone() {},
    noteStatus() {},
    noteReasoningDelta() {},
    withResultRow: (job, evt) => evt,
    noteArtifactCall() {},
    noteArtifact() {},
    trackSubagent() {},
    clarify: { observeEvent: () => false, unavailable: () => false },
    consume: Jobs.prototype.consume,
  };
  const delta = { seq: 41, event: "message.delta", delta: "the words of the answer" };
  Jobs.prototype.consume.call(stub, j, delta);
  assert.equal(j.lines.length, 1, "the first delivery is recorded");
  j.lastSeq = 41;
  Jobs.prototype.consume.call(stub, j, { ...delta });
  assert.equal(j.lines.length, 1, "the same event id, re-delivered, adds no second row");
  assert.equal(j.replayedEvents, 1, "and the drop is counted, not silent");
  Jobs.prototype.consume.call(stub, j, { seq: 42, event: "message.delta", delta: " and more" });
  assert.equal(j.lines.length, 1, "a new event id still grows the open paragraph");
  assert.equal(j.lines[0].text, "the words of the answer and more");
});

// --------------------------------------------------- shape 3: salvage over a complete answer appends nothing
const ANSWER = [
  "TL;DR",
  "- **Plain meaning**: row #1202 landed the fix for the ten failing checks.",
  "- **But the running panel still serves 3.5.11**, so only a restart makes the fix visible.",
].join("\n");

test("the record already carrying the answer is recognised, however it is split up", () => {
  assert.deepEqual(answerInLines([{ kind: "text", text: ANSWER }], ANSWER), { lid: null, how: "the same line" });
  // The same words with a different whitespace run (a delta boundary on a space, a CRLF) are the same answer.
  assert.ok(answerInLines([{ kind: "text", text: ANSWER.replace(/\n/g, "\r\n") }], ANSWER), "line endings do not matter");
  assert.ok(answerInLines([{ kind: "text", text: `  ${ANSWER}  ` }], ANSWER), "nor does the trim");
  // The panel keeps one line per paragraph, so a long answer can be several lines - joined, it is still the answer.
  const parts = ANSWER.split("\n").map((text) => ({ kind: "text", text }));
  assert.equal(answerInLines(parts, ANSWER).how, "the recorded lines hold it between them");
  // Nothing comparable in the record: the caller may write it.
  assert.equal(answerInLines([{ kind: "text", text: "TL;DR" }], ANSWER), null);
  assert.equal(answerInLines([], ANSWER), null);
  assert.equal(answerInLines([{ kind: "dim", text: ANSWER }], ANSWER), null, "a dim note is not the answer");
});

test("salvage over a complete answer appends nothing, and says so on the record", () => {
  const j = {
    id: "efc02de0",
    status: "done",
    lines: [
      { kind: "text", lid: 2487919, text: ANSWER, src: "run" },
      { kind: "result", lid: 2487920, text: "run completed in the gateway · this panel lost the stream at a restart" },
    ],
  };
  const stub = { push: Jobs.prototype.push, emitLine() {}, flushText() {}, closeReasoning() {}, queueText() {}, scanUrls() {} };
  const wrote = Jobs.prototype.recordRunAnswer.call(stub, j, ANSWER, { why: "the boot reconcile adopted a finished run" });
  assert.equal(wrote, false, "the answer is already in the record");
  assert.equal(j.lines.length, 2, "nothing was appended - the second copy is the defect");
  assert.equal(j.answerSalvage.appended, false);
  assert.equal(j.answerSalvage.matchedLid, 2487919, "the line that already held it is named");
  assert.equal(j.answerSalvage.how, "the same line");
  assert.equal(j.answerSalvage.chars, ANSWER.trim().length);
  assert.match(j.answerSalvage.why, /adopted a finished run/);
});

test("salvage of an answer the record never had is written once, with the label that says how it arrived", () => {
  const j = { id: "no-deltas", status: "done", lines: [{ kind: "tool", lid: 1, text: "terminal · ls" }] };
  const stub = { push: Jobs.prototype.push, emitLine() {}, flushText() {}, closeReasoning() {}, queueText() {}, scanUrls() {} };
  const wrote = Jobs.prototype.recordRunAnswer.call(stub, j, ANSWER, { why: "the run handed its answer over whole when it ended" });
  assert.equal(wrote, true);
  assert.deepEqual(
    j.lines.map((l) => l.kind),
    ["tool", "dim", "text"],
    "the label, then the answer",
  );
  assert.equal(j.lines[2].text, ANSWER);
  assert.equal(j.lines[2].src, "salvage", "a line the gateway never streamed is not reset by a replay");
  assert.equal(j.answerSalvage.appended, true);
  assert.equal(j.answerSalvage.lid, j.lines[2].lid);
  // And a second settle of the same run cannot write it again.
  assert.equal(Jobs.prototype.recordRunAnswer.call(stub, j, ANSWER, { why: "a second observer" }), false);
  assert.equal(j.lines.filter((l) => l.kind === "text").length, 1);
});

test("a salvage over a paragraph that streamed OTHER prose says so, instead of claiming no delta ever arrived", () => {
  const j = {
    id: "other-prose",
    status: "done",
    lines: [
      { kind: "text", lid: 7, text: "here is what I found so far", src: "run" },
      { kind: "result", lid: 8, text: "run completed" },
    ],
  };
  const stub = { push: Jobs.prototype.push, emitLine() {}, flushText() {}, closeReasoning() {}, queueText() {}, scanUrls() {} };
  const wrote = Jobs.prototype.recordRunAnswer.call(stub, j, ANSWER, { why: "the run handed its answer over whole when it ended" });
  assert.equal(wrote, true, "the answer is written: the paragraph above it does not hold these words");
  const label = j.lines.find((l) => l.kind === "dim");
  assert.ok(label, "the answer is labelled, so it cannot read as prose that streamed");
  assert.match(label.text, /the stream carried different text/, "the sentence is true of THIS record");
  assert.doesNotMatch(label.text, /never streamed as a delta/, "it never claims the console above it is empty of streamed text");
  assert.equal(j.lines.filter((l) => l.kind === "text").length, 2, "the streamed paragraph is kept and the answer sits under it");
});

test("both paths that used to append the run's output go through the one salvage method", () => {
  assert.match(jobsSrc, /recordTerminalAnswer\(j, out\) \{\s*return this\.recordRunAnswer\(j, out,/, "the settle's salvage");
  const adopt = jobsSrc.slice(jobsSrc.indexOf("  adoptRun(j, run, {"));
  assert.match(adopt, /this\.recordRunAnswer\(j, out, \{/, "the boot's adopt asks the same question");
  assert.doesNotMatch(
    adopt.slice(0, adopt.indexOf("this.fillStats(j);")),
    /this\.push\(j, \{ kind: "text", text: out \}\)/,
    "the unconditional push that drew job efc02de0's answer twice is gone",
  );
});

test("what the salvage decided survives the process that decided it", () => {
  const persist = read("lib/jobs/persist.js");
  assert.match(persist, /answerSalvage: j\.answerSalvage \|\| null,/, "the decision is in the store");
  assert.match(persist, /streamReset: j\.streamReset \|\| null,/, "and so is the reset");
  assert.match(jobsSrc, /answerSalvage: j\.answerSalvage \|\| null,/, "the card's own record carries it");
  assert.match(jobsSrc, /streamReset: j\.streamReset \|\| null,/);
});
