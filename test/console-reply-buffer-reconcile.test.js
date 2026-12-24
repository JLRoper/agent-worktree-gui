// THE REPLY A DROPPED STREAM NEVER DELIVERED IS IN THE RECORD, SO THE CONSOLE DRAWS IT.
//
// docs/reports/console-reply-text-3.43.21.html measured the cause on a served panel: an assistant turn's reply
// reaches the page only as a `jobline` frame (lib/jobs.js push / flushText). A tab that missed frames - a dropped
// stream, a reconnect, a panel restart - keeps a console buffer (`state.jobLines`) with the hole in it, and the
// frames that would have filled it are gone. The record in `state.jobs` is repaired by the next frame or snapshot
// and holds those lines, but nothing merged the record's own lines back into the buffer: updateJob
// (public/board/conversation.js:1067) merges the record and says in a comment why it does not copy the lines,
// applyJobDelta (public/settings.js:656) and applyJobSnapshot (public/settings.js:395) release buffers and never
// reconcile them, and jobLines() (public/board/console-buffers.js now, public/app.js:921 when the report was
// written) prefers the buffer. So the console kept the tool rows and the
// reasoning and lost the answer until a reload, which has no buffer and reads the record.
//
// The shape driven here is the measured one: the tab watched a turn's first frames, the stream dropped before the
// reply, and a later frame (a snapshot's job pane, or the job frame that settles the turn) carries the record with
// the reply line in it. The console must draw that line, once, in the record's order.
//
// Everything runs the shipped functions: `jobLines` / `reconcileJobLines` sliced out of
// public/board/console-buffers.js, the shipped
// `applyJobSnapshot` out of public/settings.js, the shipped liveness rule out of public/board-scaffold.js, and the
// shipped renderer (public/core/console-markdown.js) for the last mile - the words have to be in the markup a row
// is drawn from, not only in the array.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { readSource, sliceBetween } from "../tools/panel-testkit.mjs";

const buffers = readSource("public/board/console-buffers.js");
const scaffold = readSource("public/board-scaffold.js");
const settings = readSource("public/settings.js");
const conversation = readSource("public/board/conversation.js");

// turnLive() and its status set are the panel's answers, so a fixture cannot invent a liveness rule of its own.
const liveCode = sliceBetween(scaffold, "const LIVE_STATUS = new Set([", "// An approval is only a question while the gateway");
// jobLines() and the reconciliation with the record sit together in public/board/console-buffers.js (cut out
// of app.js, rank 3 of docs/reports/appjs-seams-2026-12-24.html's map of the remaining seams).
const buffersCode = sliceBetween(buffers, "// A turn's console buffer.");
// The snapshot's job half: the records the server lists and the buffers that go with them.
const snapshotCode = sliceBetween(settings, "function applyJobSnapshot(", "function applySnapshot(");

// The renderer the console's rows are drawn with, loaded the way the page loads it.
const md = (() => {
  const ctx = vm.createContext({ window: {}, console });
  for (const file of ["public/core/dom-format.js", "public/core/console-markdown.js"]) {
    vm.runInContext(readSource(file), ctx, { filename: file });
  }
  return ctx.window.WMApp.core.consoleMarkdown;
})();

const load = new Function(
  "state",
  "consoleMdPhysicalLines",
  "consoleMdIsProse",
  `${liveCode}\n${buffersCode}\n${snapshotCode}
   return { jobLines, applyJobSnapshot, MAX_TURN_BUFFERS };`,
);

function bench() {
  const state = { jobs: new Map(), jobLines: new Map() };
  const page = load(state, md.physicalLines, md.isProse);
  return { state, page };
}

// The lines lib/jobs.js records for a turn: the panel's own account, then the run's.
const dim = (lid, text) => ({ kind: "dim", lid, at: 1_000 + lid, text });
const tool = (lid, text) => ({ kind: "tool", lid, at: 1_000 + lid, text });
const reply = (lid, text) => ({ kind: "text", lid, at: 1_000 + lid, text });
const result = (lid) => ({ kind: "result", lid, at: 1_000 + lid, text: "run completed in the gateway" });

const ANSWER = [
  "**TL;DR**",
  "- Nothing of mine was interrupted: the bounce cut no run of mine.",
  "- The answer the tab never saw.",
].join("\n");

const lidsOf = (lines) => lines.map((l) => String(l.lid));
const drawnHtml = (line, key) => md.appendRow(md.physicalLines([line])[0], "para", { key });

// ------------------------------------------------------------------ the red: a reply the buffer never received
test("the reply a dropped stream never delivered is drawn from the record the next snapshot carries", () => {
  const { state, page } = bench();
  // What the tab watched before its stream dropped: the panel's dim note and one tool call. No reply frame, and the
  // record the tab holds at that moment carries the same two lines.
  const before = [dim(1, "⇢ working in 20261221_2232_ASSISTANT-1"), tool(2, "💻 terminal · git status")];
  state.jobs.set("probe", { id: "probe", thread: "probe", status: "running", lines: before });
  state.jobLines.set("probe", [dim(1, "⇢ working in 20261221_2232_ASSISTANT-1"), tool(2, "💻 terminal · git status")]);
  assert.deepEqual(lidsOf(page.jobLines("probe")), ["1", "2"], "the console as the reader has it: the hole is the whole reply");

  // The turn settled while the tab was away, and the next full frame carries the record with the reply in it - the
  // lines the tab never got a frame for. applyJobSnapshot is the door the snapshot route goes through.
  page.applyJobSnapshot([
    { id: "probe", thread: "probe", status: "done", lines: [...before, reply(3, ANSWER), result(4)] },
  ]);

  const drawn = page.jobLines("probe");
  assert.deepEqual(lidsOf(drawn), ["1", "2", "3", "4"], "the console is the record's console, in the record's order");
  const answer = drawn.find((l) => String(l.lid) === "3");
  assert.ok(answer, "the reply line is in the console the card draws");
  assert.equal(answer.text, ANSWER, "with the record's own words");
  // ...and the words are in the markup a row is drawn from, not only in the array.
  const html = md
    .physicalLines([answer])
    .map((seg, i) => drawnHtml(seg, `probe#3.${i}`))
    .join("");
  assert.match(html, /The answer the tab never saw\./, "the reply's own sentence is in the drawn rows");
});

test("the job frame that settles the turn heals the buffer the same way", () => {
  const { state, page } = bench();
  const watched = [dim(1, "⇢ working in 20261221_2232_ASSISTANT-1"), tool(2, "💻 terminal · ls")];
  const live = { id: "probe", thread: "probe", status: "running", lines: [...watched] };
  state.jobs.set("probe", live);
  state.jobLines.set("probe", [...watched]);
  // A running turn's console is its own frames': nothing is copied in from the record while the frames are arriving.
  assert.deepEqual(lidsOf(page.jobLines("probe")), ["1", "2"], "a live turn keeps the buffer the frames are writing");

  // updateJob (public/board/conversation.js:1067) merges the record into a NEW object: `state.jobs.set(j.id,
  // { ...prev, ...j })`. That is the delivery the reconciliation waits for.
  assert.match(
    conversation,
    /state\.jobs\.set\(j\.id, \{ \.\.\.prev, \.\.\.j \}\);/,
    "the job frame stores a fresh record object, which is what re-runs the merge",
  );
  state.jobs.set("probe", { ...live, status: "done", lines: [...watched, reply(3, ANSWER), result(4)] });

  assert.deepEqual(lidsOf(page.jobLines("probe")), ["1", "2", "3", "4"], "the settled frame repairs the console");
});

// ------------------------------------------------------- the shapes the merge must not break while it repairs
test("a buffer that already holds every recorded line is left exactly as it is", () => {
  const { state, page } = bench();
  const lines = [dim(1, "started"), tool(2, "💻 terminal · ls"), reply(3, ANSWER), result(4)];
  state.jobs.set("probe", { id: "probe", status: "done", lines: lines.map((l) => ({ ...l })) });
  const buf = lines.map((l) => ({ ...l }));
  state.jobLines.set("probe", buf);

  assert.equal(page.jobLines("probe"), buf, "the same array: a complete buffer is not rebuilt");
  assert.deepEqual(lidsOf(buf), ["1", "2", "3", "4"], "and nothing was added behind it");
});

test("a hole in the middle is filled where it belongs, not tacked on at the tail", () => {
  const { state, page } = bench();
  state.jobs.set("probe", {
    id: "probe",
    status: "done",
    lines: [dim(1, "started"), tool(2, "💻 terminal · ls"), reply(3, ANSWER), result(4)],
  });
  // The tab missed the reply's own frame and got the ending: the console has the tool row and the result.
  state.jobLines.set("probe", [dim(1, "started"), tool(2, "💻 terminal · ls"), result(4)]);

  assert.deepEqual(lidsOf(page.jobLines("probe")), ["1", "2", "3", "4"], "the answer goes back between them");
});

test("a line the buffer drew from before the record's window is kept in front of it", () => {
  const { state, page } = bench();
  // The record is the last 60 lines of the panel's ring, so a long turn's earlier lines live only in the buffer.
  state.jobs.set("probe", { id: "probe", status: "done", lines: [tool(2, "💻 terminal · ls"), reply(3, ANSWER), result(4)] });
  state.jobLines.set("probe", [dim(1, "started"), tool(2, "💻 terminal · ls")]);

  assert.deepEqual(lidsOf(page.jobLines("probe")), ["1", "2", "3", "4"], "the older line keeps its place in front");
  assert.equal(page.jobLines("probe")[0].text, "started", "and its own words");
});

test("a paragraph the gap cut short is the record's paragraph, split the way a reload splits it", () => {
  const { state, page } = bench();
  const whole = "first line\nsecond line\nthird line";
  state.jobs.set("probe", { id: "probe", status: "done", lines: [dim(1, "started"), reply(9, whole), result(10)] });
  // The frame that carried the rest of the paragraph never arrived: the console holds one physical line of it.
  state.jobLines.set("probe", [dim(1, "started"), reply(9, "first line")]);

  const drawn = page.jobLines("probe");
  assert.deepEqual(lidsOf(drawn), ["1", "9", "9.1", "9.2", "10"], "the paragraph's rows are keyed the way a reload keys them");
  assert.equal(
    drawn.filter((l) => String(l.lid).startsWith("9")).map((l) => l.text).join("\n"),
    whole,
    "and they read back as the whole paragraph",
  );
  assert.equal(drawn.filter((l) => String(l.lid).startsWith("9")).length, 3, "one row per physical line, no more");
});

test("a settled turn's buffer the record no longer places is not reordered to make room", () => {
  const { state, page } = bench();
  // A row the record released (a settled turn's live preview is dropped, public/board/console-rows.js), drawn as the
  // console's last row. The record's remaining lines cannot be placed behind it, so they are left alone.
  state.jobs.set("probe", { id: "probe", status: "done", lines: [dim(1, "started"), reply(2, ANSWER), result(3)] });
  const preview = { kind: "think", lid: "think:1796667474000", at: 1796667474000, text: "a thought the record released" };
  state.jobLines.set("probe", [dim(1, "started"), preview]);

  assert.deepEqual(lidsOf(page.jobLines("probe")), ["1", "think:1796667474000"], "nothing was pushed behind the tail row");
});
