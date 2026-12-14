// WHAT THE TURN HEAD'S ONE TOKEN FIGURE IS, AND WHEN IT IS NOTHING.
//
// The turn line used to carry the SUM of every model call's whole prompt in the turn: a seven-call turn at ~149k a
// call read ~1M while the session's own context counter moved about 100k, because each call re-reads the transcript
// and 95 to 99.8% of that read is served from the prompt cache (gateway lines `in=110347 cache=105856/110347` and
// `in=335087 cache=334464/335087`). The reader asked for the one number that says how much a turn ADDED to the
// session out of its window, so the figure is now the prompt of the turn's LAST model call minus its FIRST - read
// from the call lines the token-cache report already parses, matched by session and the turn's own time window. No
// new gateway field and no new counter: `lib/turn-context-growth.js` reads the log, `contextGrowth` in
// `lib/token-cache-report.js` does the arithmetic.
//
// The cases this file pins, in the order the row asked for them:
//   1. three calls for one session inside the window give first-to-last, and calls from another session or from
//      outside the window do not move it;
//   2. a turn that COMPACTS gives a negative, exactly, never clamped to zero;
//   3. a missing log, a log with no line for the turn, and a log that starts after the turn did all give nothing;
//   4. a single call has no span, so its own prompt is its growth.
//
// The log is written the way Hermes writes it - LOCAL wall clock, `[<session>] agent.conversation_loop`, `in= out=
// total= cache=` - and every window here is built from the same local instants, so the file passes on a machine in
// any zone.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { contextGrowth } from "../lib/token-cache-report.js";
import { callsInLog, forgetCallLog, turnContextGrowth } from "../lib/turn-context-growth.js";

const SESSION = "wtgui-read-row-assistant-3-1091-fi-92d9e4";
const OTHER = "wtgui-some-other-turn-77-aa11bb";

// A log line as the gateway writes one. The moment is given as a local Date, and printed in the log's own local
// shape, so `Date.parse` of the window a test builds from the same Date lands on the same instant.
function callLine(at, { session = SESSION, inTokens, outTokens = 900, cached = null, call = 1 } = {}) {
  const p = (n, w = 2) => String(n).padStart(w, "0");
  const stamp = `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())} ${p(at.getHours())}:${p(at.getMinutes())}:${p(at.getSeconds())},${p(at.getMilliseconds(), 3)}`;
  const cache = cached === null ? inTokens : cached;
  return `${stamp} INFO [${session}] agent.conversation_loop: API call #${call}: model=deepseek/deepseek-v4.1-flash-1017 provider=openrouter in=${inTokens} out=${outTokens} total=${inTokens + outTokens} latency=9.5s cache=${cache}/${inTokens} (99%) id=gen-${call} upstream=Wafer`;
}

// A log file holding those lines, under a directory of its own that the test removes.
function logFile(lines) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-turn-context-"));
  const file = path.join(dir, "agent.log");
  writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
  forgetCallLog();
  return { file, done: () => rmSync(dir, { recursive: true, force: true }) };
}

// The turn's own window: ten minutes, from the first call to after the last.
const at = (h, m, s = 0) => new Date(2026, 11, 14, h, m, s, 0);
const window_ = (from, to) => ({ startedAt: from.toISOString(), endedAt: to.toISOString() });

test("three calls of one session give the first to last delta, and nothing else moves it", () => {
  const start = at(10, 0);
  const end = at(10, 10);
  const log = logFile([
    // The read has to start BEFORE the turn did, or its first call cannot be trusted to be in the file: this line
    // from another session is what puts the read's start an hour ahead of the window.
    callLine(at(9, 0), { session: OTHER, inTokens: 50000, call: 1 }),
    // A call from ANOTHER session inside the same window: it is not this turn's, and its prompt is neither end.
    callLine(at(10, 1), { session: OTHER, inTokens: 900000, call: 3 }),
    callLine(at(10, 2), { inTokens: 149000, call: 1 }),
    callLine(at(10, 4), { inTokens: 201000, call: 2 }),
    callLine(at(10, 6), { inTokens: 253000, call: 3 }),
    // This session's next turn, after the window closed: a later prompt must not be read as this turn's last.
    callLine(at(10, 30), { inTokens: 800000, call: 1 }),
  ]);
  try {
    const growth = turnContextGrowth({ session: SESSION, ...window_(start, end), logFile: log.file, window: 1048576 });
    assert.ok(growth, "the turn's three calls are in the log and give a figure");
    assert.equal(growth.first, 149000, "the first prompt of the turn is the one it inherited");
    assert.equal(growth.last, 253000, "the last prompt of the turn is where it ended");
    assert.equal(growth.delta, 104000, "the growth is the difference, not a sum of reads");
    assert.equal(growth.calls, 3, "all three calls of the turn are counted");
    assert.equal(growth.single, false);
    assert.equal(growth.window, 1048576, "the window the caller measured is carried with the figure");
  } finally {
    log.done();
  }
});

test("a compacting turn shows a negative delta and is never clamped", () => {
  const start = at(11, 0);
  const end = at(11, 20);
  const log = logFile([
    callLine(at(10, 0), { session: OTHER, inTokens: 40000, call: 1 }),
    callLine(at(11, 2), { inTokens: 900000, call: 1 }),
    callLine(at(11, 6), { inTokens: 950000, call: 2 }),
    // The fold ran: the transcript is a summary now, and the prompt falls off the cliff.
    callLine(at(11, 9), { inTokens: 300000, call: 3 }),
  ]);
  try {
    const growth = turnContextGrowth({ session: SESSION, ...window_(start, end), logFile: log.file });
    assert.ok(growth, "a compacting turn still has a figure");
    assert.equal(growth.delta, -600000, "the fall is drawn as it happened");
    assert.ok(growth.delta < 0, "a negative growth must reach the head with its sign");
    assert.equal(growth.first, 900000);
    assert.equal(growth.last, 300000);
  } finally {
    log.done();
  }
});

test("a missing log, a log without the turn, and a log that starts after it all give nothing", () => {
  const start = at(12, 0);
  const end = at(12, 10);
  // No file at all: the panel has no log to read, so the head draws no figure.
  forgetCallLog();
  const gone = path.join(os.tmpdir(), "wag-turn-context-no-such-dir", "agent.log");
  assert.equal(turnContextGrowth({ session: SESSION, ...window_(start, end), logFile: gone }), null);

  // A log with calls, none of them this session's inside the window.
  const otherSession = logFile([callLine(at(11, 0), { session: OTHER, inTokens: 100000 })]);
  try {
    assert.equal(turnContextGrowth({ session: SESSION, ...window_(start, end), logFile: otherSession.file }), null);
  } finally {
    otherSession.done();
  }

  // A log whose FIRST line is already after the turn began: the first call may have rotated out of the read, and the
  // difference would be a smaller number that looks exactly like a true one. Nothing is drawn.
  const late = logFile([
    callLine(at(12, 5), { inTokens: 300000, call: 2 }),
    callLine(at(12, 8), { inTokens: 380000, call: 3 }),
  ]);
  try {
    assert.equal(
      turnContextGrowth({ session: SESSION, ...window_(start, end), logFile: late.file }),
      null,
      "a window the read does not cover from the start gives no figure",
    );
  } finally {
    late.done();
  }
});

test("a single call has no span, so its own prompt is its growth", () => {
  const start = at(13, 0);
  const end = at(13, 5);
  const log = logFile([
    callLine(at(12, 30), { session: OTHER, inTokens: 70000, call: 1 }),
    callLine(at(13, 1), { inTokens: 149000, call: 1 }),
  ]);
  try {
    const growth = turnContextGrowth({ session: SESSION, ...window_(start, end), logFile: log.file });
    assert.ok(growth);
    assert.equal(growth.calls, 1);
    assert.equal(growth.single, true);
    assert.equal(growth.delta, 149000, "the one call's prompt is the whole of what the turn added");
  } finally {
    log.done();
  }
});

test("the read reports the moment it starts at, and the parser carries the line's instant", () => {
  const log = logFile([callLine(at(9, 30), { inTokens: 1000 }), callLine(at(9, 40), { inTokens: 2000, call: 2 })]);
  try {
    const read = callsInLog(log.file);
    assert.equal(read.calls.length, 2);
    assert.equal(read.firstAt, at(9, 30).getTime(), "the earliest instant the read carries is reported");
    assert.equal(read.lastAt, at(9, 40).getTime());
    // The local-wall-clock reading of the line: the same instant the test built, not one shifted by the zone.
    assert.equal(read.calls[0].at, at(9, 30).getTime());
    assert.equal(read.calls[0].totalTokens, 1900, "total= is parsed beside in= and out=");
  } finally {
    log.done();
  }
});

test("contextGrowth refuses a window it cannot trust rather than inventing one", () => {
  const calls = [
    { session: SESSION, at: at(10, 2).getTime(), inTokens: 100 },
    { session: SESSION, at: at(10, 3).getTime(), inTokens: 200 },
  ];
  const from = at(10, 0).getTime();
  const to = at(10, 5).getTime();
  assert.equal(contextGrowth(calls, { session: "", from, to }), null, "no session, no figure");
  assert.equal(contextGrowth(calls, { session: SESSION, from: NaN, to }), null, "no window, no figure");
  assert.equal(contextGrowth(calls, { session: SESSION, from: to, to: from }), null, "a backwards window, no figure");
  assert.equal(contextGrowth([], { session: SESSION, from, to }), null, "no calls, no figure");
  // And one call that started before the read did: the same rule, at the function that owns it.
  assert.equal(contextGrowth(calls, { session: SESSION, from, to, coveredFrom: at(10, 1).getTime() }), null);
  assert.deepEqual(contextGrowth(calls, { session: SESSION, from, to, coveredFrom: at(9, 0).getTime() }), {
    first: 100,
    last: 200,
    delta: 100,
    calls: 2,
    single: false,
  });
});
