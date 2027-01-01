// The write path's push (server.js broadcastSnapshot), driven with stubs.
//
// Row 1273's B(1): a store write used to build the snapshot, stringify it synchronously, and then PARSE the previous
// multi-megabyte frame to measure a delta against it - all in one turn of the panel's one event loop. This file pins
// the three properties that changed, and the two that must not:
//
//   the full frame's bytes and the delta's shape are the ones the old path sent (a classic tab gets the text, a lean
//     tab gets the same delta object a parsed previous frame produced);
//   the short-circuit still fires: a write that changed nothing the board draws sends nothing;
//   an absent baseline still means a full-frame delta (nothing to compare against).
//
//   ...and the previous frame is NEVER parsed: the baseline is handed to the delta as an object, so a held text that
//     is not even JSON is harmless - the old code would have thrown on it.
//
// Row 1277: the short-circuit is decided from the baseline and the row-print ledger, never from the frame's text, and
// the text is built only for a tab that needs a full frame. The tests below pin the four cases that must keep working:
// a null delta sends nothing without a stringify, a fresh `generatedAt` alone is not a change, a steady lean push is
// the delta alone, and a tab waiting for its first full frame still gets one.
//
// The block is sliced out of server.js the way test/broadcast-idle.test.js reads `broadcast` and its callers: the
// composition root is not importable without booting a panel, and the pieces this file needs are pure functions of
// their arguments.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { BASELINE_MARK, createStateSequence, rowFingerprint, snapshotBaseline, snapshotDelta, snapshotRowPrints } from "../lib/snapshot-delta.js";
import { createSyncTiming } from "../lib/sync-timing.js";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const START = source.indexOf("let lastPushed = null;");
const END = source.indexOf("\n// The moment the last cached row is read.", START);
assert.ok(START >= 0 && END > START, "the push block must still be one slice of server.js");
const PUSH_BLOCK = source.slice(START, END);

const BINDINGS = [
  "dropBoardText",
  "snapshot",
  "clients",
  "snapshotCache",
  "snapshotRowPrints",
  "rowFingerprint",
  "snapshotBaseline",
  "snapshotDelta",
  "writeClientFrame",
  "streamMetrics",
  "snapshotTextFresh",
  // The sequence the frames are numbered with (queue row 1343): a real one, so a frame's `seq` in these tests is the
  // number the panel would have written, not a stub's constant.
  "stateSequence",
  "logger",
  "log",
  // NO TAB ATTACHED IS NO CORE PASS AT ALL (queue rows 1641 and 1655): the write pays its own commit and nothing else,
  // and the board frame decorates where it is built (test/board-decoration.test.js). The binding stays so this file
  // fails if the pass ever comes back onto the write's turn.
  "snapshotCore",
  "syncTiming",
  // THE PRINTS SCOPE (queue row 1822). server.js:1598 declares `withFramePrints` above this slice and the push block
  // calls it around its text builder at :2590 and :2653, so a harness built from the slice alone threw
  // `withFramePrints is not defined` before a single case ran. The builder the slice hands it here is a stub, so
  // what this binding owes the slice is the shape: a synchronous call that answers with the build's own result.
  "withFramePrints",
];

// A snapshot big enough that a one-pane delta is genuinely smaller than the full text - the fallback rule the push
// applies would otherwise answer with the full frame and hide the delta's bytes.
const jobLines = Array.from({ length: 80 }, (_, i) => ({ lid: i + 1, text: `line ${i} of a transcript nobody changed` }));
const snapOf = (scans) => ({
  generatedAt: `2026-12-19T03:00:0${scans}.000Z`,
  settings: { threads: 8 },
  stats: { scans },
  hosts: { projects: {} },
  treeList: { count: 2 },
  approvals: [],
  assistant: { thread: "t1" },
  projects: [
    {
      name: "a",
      path: "/repos/a",
      activityAt: "2026-12-19T02:00:00.000Z",
      worktrees: [
        { path: "/repos/a/one", branch: "main", name: "one", sync: { ahead: 0, behind: 0 } },
        { path: "/repos/a/two", branch: "feature/x", name: "two", sync: { ahead: 2, behind: 0 } },
      ],
    },
  ],
  jobs: [{ id: "job_1", lines: jobLines }],
});

function harness(clientsOf = []) {
  const clients = new Set(clientsOf);
  const step = { snap: snapOf(1), text: JSON.stringify(snapOf(1)) };
  const calls = { builds: 0, cores: 0, stringifies: 0, dropped: 0, frames: [], debug: [], deltas: [] };
  const api = new Function(
    ...BINDINGS,
    `${PUSH_BLOCK}\nreturn { broadcastSnapshot, streamSnapshotFrameFor, held: () => lastPushed };`,
  )(
    () => { calls.dropped += 1; },
    () => { calls.builds += 1; return step.snap; },
    clients,
    {
      // THE PUSH DOES NOT CHUNK (see the note above broadcastSnapshot): a call here is the regression the measurement
      // rejected, so the stub fails the test instead of answering.
      textAsync: () => {
        throw new Error("the push must not serialize through the chunked writer: measured at 316-665ms against 10-17ms");
      },
    },
    snapshotRowPrints,
    rowFingerprint,
    snapshotBaseline,
    (prev, next, options) => {
      calls.deltas.push(prev);
      return snapshotDelta(prev, next, options);
    },
    (res, frame) => { calls.frames.push(frame); },
    {},
    () => { calls.stringifies += 1; return step.text; },
    createStateSequence(),
    { debug: (line) => calls.debug.push(line), warn() {}, info() {}, error() {} },
    () => {},
    () => { calls.cores += 1; return step.snap; },
    createSyncTiming(),
    (prints, build) => build(),
  );
  return { api, calls, clients, step };
}

// The frames as the panel writes them now: every one carries the sequence it leaves the client in (queue row 1343),
// so a tab's next poll can ask for the difference instead of the whole board.
const deltaFrame = (data, seq) => `event: snapshot\ndata: ${JSON.stringify({ type: "snapshot", delta: true, data: { ...data, seq } })}\n\n`;
const fullFrame = (text, seq) => `event: snapshot\ndata: {"seq":${seq},${text.slice(1)}\n\n`;

test("a push sends the same frames the old path sent: the text to a classic tab, the delta to a lean one", async () => {
  const classic = { wagShape: undefined };
  const lean = { wagShape: "delta" };
  const h = harness([classic, lean]);
  const first = h.step.snap;
  const firstText = h.step.text;
  await h.api.broadcastSnapshot();

  assert.equal(h.calls.frames.length, 2, "one frame per connected tab");
  // The first push of a process has nothing to compare against: that delta is the whole state, and past the point
  // where it is cheaper than the text every tab gets the full frame - the fallback rule the old path had.
  assert.equal(h.calls.frames[0], fullFrame(firstText, 1), "a classic reader gets the full frame, byte for byte, numbered");
  assert.equal(h.calls.frames[1], fullFrame(firstText, 1));
  assert.equal(h.calls.deltas[0], null, "the first push of a process has no baseline to measure against");

  // One pane moves. The classic tab still gets the whole text; the lean one gets the delta measured against the state
  // it holds - the baseline the push kept, and the row ledger, neither of which is the previous frame parsed.
  const second = snapOf(2);
  h.step.snap = second;
  h.step.text = JSON.stringify(second);
  await h.api.broadcastSnapshot();
  assert.equal(h.calls.frames.length, 4);
  assert.equal(h.calls.frames[2], fullFrame(h.step.text, 2));
  const ledger = snapshotRowPrints(first);
  assert.equal(
    h.calls.frames[3],
    deltaFrame(snapshotDelta(snapshotBaseline(first, { rowPrints: ledger }), second, { printOf: ledger }), 2),
    "the delta's bytes are the ones a parsed previous frame produced, numbered",
  );
  assert.equal(h.calls.deltas[1][BASELINE_MARK], true, "and it was measured against the held baseline");
  assert.equal(h.api.held().text, h.step.text, "the push remembers what it sent");
  assert.equal(h.api.held().baseline[BASELINE_MARK], true, "and the comparison, as a stable baseline");
});

test("a write that changed nothing the board draws sends nothing and builds no text", async () => {
  const lean = { wagShape: "delta" };
  const h = harness([lean]);
  await h.api.broadcastSnapshot();
  assert.equal(h.calls.frames.length, 1);

  // The same state, written again. The build runs, the DELTA is what answers "nothing to say" (it is the comparison
  // of objects, and it is cheap), and the multi-megabyte text is not built for a frame that is not sent.
  const deltasBefore = h.calls.deltas.length;
  const buildsBefore = h.calls.builds;
  const stringifiesBefore = h.calls.stringifies;
  await h.api.broadcastSnapshot();
  assert.equal(h.calls.frames.length, 1, "no second frame");
  assert.equal(h.calls.builds, buildsBefore + 1, "the object is still built - the board frame reads it");
  assert.equal(h.calls.deltas.length, deltasBefore + 1, "the delta is the decision, so it is asked once");
  assert.equal(h.calls.stringifies, stringifiesBefore, "and the text is never stringified for a frame nobody gets");
  assert.equal(h.api.held().bytes, h.step.text.length, "the baseline is still the state every tab holds");
  const line = h.calls.debug.filter((entry) => entry.startsWith("push: ")).pop();
  assert.match(line, /stringify 0ms/, "the push names the stringify it did not pay");
  assert.match(line, /0 full \/ 0 delta to 1 tab\(s\)/, "nothing went to the tab that already held it");
  assert.match(line, /text skipped/);
});

// Row 1277, the live defect. `store.snapshot()` stamps a fresh `generatedAt` on every build, so the old
// `lastPushed.text === text` short-circuit could never fire on the running panel: every write stringified 4.2 MB and
// sent a full frame. The prints ignore generatedAt, exactly as the delta does, so the short-circuit fires now.
test("a fresh generatedAt with nothing else moved sends nothing at all", async () => {
  const lean = { wagShape: "delta" };
  const h = harness([lean]);
  await h.api.broadcastSnapshot();
  const stringifiesAfterFirst = h.calls.stringifies;

  const sameState = { ...snapOf(1), generatedAt: "2026-12-19T04:59:59.000Z" };
  h.step.snap = sameState;
  h.step.text = JSON.stringify(sameState);
  await h.api.broadcastSnapshot();
  assert.equal(h.calls.frames.length, 1, "a different stamp is not a change a tab can draw");
  assert.equal(h.calls.stringifies, stringifiesAfterFirst, "and it costs no stringify");
});

// The other half of the acceptance: a write that DOES move a row still reaches a lean tab without the text, and the
// full frame's byte count is what the delta was measured against.
test("a steady-state lean push sends the delta and builds no text", async () => {
  const lean = { wagShape: "delta" };
  const h = harness([lean]);
  await h.api.broadcastSnapshot();
  const firstText = h.step.text;
  const stringifiesAfterFirst = h.calls.stringifies;
  assert.equal(stringifiesAfterFirst, 1, "the first push had no baseline, so it built the text");

  const second = snapOf(2);
  h.step.snap = second;
  h.step.text = JSON.stringify(second);
  await h.api.broadcastSnapshot();
  assert.equal(h.calls.frames.length, 2);
  assert.equal(h.calls.stringifies, stringifiesAfterFirst, "no text for a tab that takes the delta");
  const ledger = snapshotRowPrints(snapOf(1));
  assert.equal(
    h.calls.frames[1],
    deltaFrame(snapshotDelta(snapshotBaseline(snapOf(1), { rowPrints: ledger }), second, { printOf: ledger }), 2),
    "the delta's bytes are the same ones the old path sent, numbered",
  );
  assert.equal(h.api.held().text, firstText, "the held text is the last full frame built, not a claim about now");
  assert.equal(h.api.held().bytes, firstText.length, "the size reference the next delta is measured against");
  const line = h.calls.debug.filter((entry) => entry.startsWith("push: ")).pop();
  assert.match(line, /stringify 0ms/);
  assert.match(line, /0 full \/ 1 delta to 1 tab\(s\) text skipped/);
});

// A new tab that never received a frame of its own (the boot pass deferred it) cannot be served by a delta, and a
// null delta must not silence its first full frame. The tabs that already hold the state still get nothing.
test("a tab still waiting for its first full frame gets one, and the settled tab gets nothing", async () => {
  const settled = { wagShape: "delta" };
  const deferred = { wagShape: "delta", wagNeedsFull: true };
  const h = harness([settled, deferred]);
  await h.api.broadcastSnapshot();
  assert.equal(h.calls.frames.length, 2, "both tabs got the first push");
  assert.equal(deferred.wagNeedsFull, false, "the full frame cleared the marker");

  // Nothing drawn moves, but the second tab is marked again (the shape a mid-boot attach has).
  deferred.wagNeedsFull = true;
  const sameState = { ...snapOf(1), generatedAt: "2026-12-19T05:00:01.000Z" };
  h.step.snap = sameState;
  h.step.text = JSON.stringify(sameState);
  const framesBefore = h.calls.frames.length;
  const stringifiesBefore = h.calls.stringifies;
  await h.api.broadcastSnapshot();
  assert.equal(h.calls.frames.length, framesBefore + 1, "only the waiting tab is written to");
  // The waiting tab is handed the frame from the state it is at, and the state did not move (a fresh generatedAt is
  // not a change), so the number it carries is the one the first push wrote.
  assert.equal(h.calls.frames[framesBefore], fullFrame(h.step.text, 1), "and it is a FULL frame, numbered");
  assert.equal(h.calls.stringifies, stringifiesBefore + 1, "a full frame means the text was built");
  assert.equal(deferred.wagNeedsFull, false);
  const line = h.calls.debug.filter((entry) => entry.startsWith("push: ")).pop();
  assert.match(line, /1 full \/ 0 delta to 2 tab\(s\)/, "one frame for the tab that was waiting, none for the one that was current");
});

test("the previous frame is never parsed: a held text that is not JSON is harmless", async () => {
  const lean = { wagShape: "delta" };
  const h = harness([lean]);
  // The first push's text is a TRUNCATED frame - not parseable by anything.
  h.step.text = JSON.stringify(h.step.snap).slice(0, 400);
  assert.throws(() => JSON.parse(h.step.text), "the premise: this text cannot be parsed");
  await h.api.broadcastSnapshot();

  const second = snapOf(2);
  h.step.snap = second;
  h.step.text = JSON.stringify(second);
  await h.api.broadcastSnapshot();

  assert.equal(h.calls.frames.length, 2, "the second push still produced a frame");
  assert.equal(h.calls.deltas[1][BASELINE_MARK], true, "the delta was measured against the held baseline, not a parse");
  assert.match(h.calls.frames[1], /"stats":\{"scans":2\}/, "and it carries the pane that moved");
});

test("the push lands in one turn, as the write path always did: the frame is written before it returns", () => {
  const lean = { wagShape: "delta" };
  const h = harness([lean]);
  h.api.broadcastSnapshot();
  // No promise, no await: the classic path's timing is unchanged - a write's frame is on the socket when the write
  // returns, and the measured cost of the one built-in stringify is 10-17ms on a 3.2 MB board.
  assert.equal(h.calls.frames.length, 1);
  assert.equal(h.calls.stringifies, 1, "exactly one stringify, the built-in's own call");
  assert.equal(h.calls.builds, 1);
});

test("with no tab attached a write runs no core pass and stringifies nothing", async () => {
  const h = harness([]);
  await h.api.broadcastSnapshot();
  // THE PASS MOVED TO THE FRAME THAT NEEDS IT (queue row 1655). The first paint's rows used to be decorated by a core
  // pass on the write's own turn - 547 ms p50 of it on the landing's arm - because the board frame is built straight
  // from the store's rows. The board build now applies those steps itself (test/board-decoration.test.js holds that
  // half), so a write with nobody listening costs its commit and nothing else.
  assert.equal(h.calls.cores, 0, "no core pass on the write's turn");
  assert.equal(h.calls.builds, 0, "and the panes are never assembled for nobody");
  assert.equal(h.calls.stringifies, 0, "and the megabytes are never written for nobody");
  assert.equal(h.calls.frames.length, 0);
});

test("the push names its own milliseconds, parse included at zero", async () => {
  const h = harness([{ wagShape: "delta" }]);
  await h.api.broadcastSnapshot();
  const line = h.calls.debug.find((entry) => entry.startsWith("push: "));
  assert.ok(line, `no push timing line in: ${JSON.stringify(h.calls.debug)}`);
  assert.match(line, /build \d+ms/);
  assert.match(line, /baseline \d+ms/);
  assert.match(line, /decide \d+ms/);
  assert.match(line, /stringify \d+ms/);
  assert.match(line, /parse 0ms/);
  assert.match(line, /delta \d+ms/);
  assert.match(line, /\d+\.\d\dMB/);
  assert.match(line, /1 full \/ 0 delta to 1 tab\(s\)/, "the first push is the full frame, and the line says so");
  assert.match(line, /text built/, "a full frame says the text it paid for");
});

test("a lean attach is answered against the parsed board it received, without reading the bytes", () => {
  const h = harness([]);
  const second = snapOf(2);
  h.step.snap = second;
  h.step.text = JSON.stringify(second);
  const board = { projects: [{ name: "a", worktrees: [{ path: "/repos/a/one", branch: "main" }] }] };
  const frame = h.api.streamSnapshotFrameFor({ boardBody: "<not json>", board });
  assert.equal(frame, deltaFrame(snapshotDelta(board, second), 1));
  assert.equal(h.api.held().text, h.step.text, "the attach leaves the next push its baseline");
  assert.equal(h.api.held().bytes, h.step.text.length, "and the full frame's byte count, for the next push's size rule");
  assert.equal(h.api.held().baseline[BASELINE_MARK], true);
});

test("an attach with no board, or unreadable bytes, still gets a full frame", () => {
  const h = harness([]);
  const second = snapOf(2);
  h.step.snap = second;
  h.step.text = JSON.stringify(second);
  const frame = h.api.streamSnapshotFrameFor({ boardBody: "<not json>" });
  assert.equal(frame, deltaFrame(snapshotDelta(null, second), 1), "nothing applied means everything is carried");
  assert.match(frame, /"added":true/);
});
