// THE THREE LAYERS ONE UNKNOWN STATE WORD REACHES, pinned in ONE fixture (queue row 1784).
//
// Row 1780 took the queued fall-through out of the pane, row 1781 took it out of the store's read, and row 1784's own
// brief named the three still standing: the digest's mark (`lib/assistant/queue-read.js` markerOf), the wave member's
// word (`lib/wave-views.js` waveMember), and the counts (`queueCounts`), where a row outside the six was counted in
// `total` and in NO state so the line disagreed with itself.
//
// SO THE FIXTURE HOLDS ONE ROW IN EVERY STATE, including one whose word ('paused') no panel of this version writes -
// the shape a future state, a script's typo or a downgrade looks like on disk. It is asserted through all three
// layers at once, because each of the three was fixed in a different row and the next state to arrive has to land in
// all of them or the panel describes one row three ways.
//
// WHAT IT PINS, in the order the brief lists it:
//   1. the mark: the six states keep the glyphs they had, and a word outside them draws `?` - never `○`, which is the
//      mark that promises a run;
//   2. the word: a wave member carries the state the row holds, untouched, and a row with no state at all still reads
//      the schema's `queued` (that is the field's default, not a fall-through);
//   3. the arithmetic: every row lands in exactly one bucket, so the buckets sum to `total` - and the printed counts
//      line carries every nonzero bucket, so the numbers a reader can add up on the LINE add up too.
import assert from "node:assert/strict";
import test from "node:test";
import { TASK_STATES, taskStateWord } from "../lib/assistant/queue.js";
import { TASK_STATE_MARKS, TASK_UNKNOWN_MARK, markerOf, queueCounts, queueDigest } from "../lib/assistant/queue-read.js";
import { waveMember } from "../lib/wave-views.js";

// One word per state, in the door's own order, plus the one no door writes.
const STATES = [...TASK_STATES, "paused"];
const UNKNOWN_WORD = "paused";

const FIXTURE = [
  { id: 1, title: "queued work", state: "queued", files: [] },
  { id: 2, title: "running work", state: "running", thread: "T-live", files: [] },
  { id: 3, title: "ready work", state: "ready", files: [] },
  { id: 4, title: "parked work", state: "parked", reason: "waiting on review", files: [] },
  { id: 5, title: "landed work", state: "done", files: [] },
  { id: 6, title: "dropped work", state: "abandoned", abandoned: { reason: "not wanted", by: "reader", at: "2026-12-31T09:00:00.000Z" }, files: [] },
  { id: 7, title: "a word from a newer panel", state: UNKNOWN_WORD, files: [] },
];
const rowFor = (id) => FIXTURE.find((t) => Number(t.id) === Number(id));
const isLive = (t) => t === "T-live";

test("the mark map is the door's six, and a word outside them draws ?", () => {
  // THE PIN. A seventh state added to lib/assistant/queue.js TASK_STATES with no mark here is a red, in the same way
  // test/assistant-queue-ui.test.js pins the pane's own copy of the vocabulary.
  assert.deepEqual(
    [...Object.keys(TASK_STATE_MARKS)].sort(),
    [...TASK_STATES].sort(),
    "the mark map holds exactly the door's six states - no more, no fewer",
  );
  // THE SIX ARE UNCHANGED, one by one, so this test cannot pass by moving a glyph the digest and the card share.
  const six = { queued: "○", running: "●", ready: "◎", parked: "⏸", done: "✓", abandoned: "✕" };
  for (const [word, mark] of Object.entries(six)) {
    assert.equal(markerOf({ state: word }), mark, `${word} still draws ${mark}`);
    assert.equal(TASK_STATE_MARKS[word], mark, `and the shared map says the same for ${word}`);
  }
  // THE UNKNOWN WORD: the pane's own `?` (public/board/queue-row.js QUEUE_UNKNOWN_MARK), never the queued `○`. This is
  // the before/after the row quotes: this call answered `○` before the fix.
  assert.equal(markerOf({ state: UNKNOWN_WORD }), TASK_UNKNOWN_MARK, "an unknown word draws the unknown mark");
  assert.notEqual(markerOf({ state: UNKNOWN_WORD }), TASK_STATE_MARKS.queued, "and never the mark that means waiting");
  assert.equal(markerOf({ state: `  ${UNKNOWN_WORD}  ` }), TASK_UNKNOWN_MARK, "trimmed, and still unknown");
  assert.equal(markerOf({}), TASK_STATE_MARKS.queued, "a row with no word at all is the schema's queued, not unknown");
  assert.equal(markerOf({ state: "" }), TASK_STATE_MARKS.queued, "an empty word is the same default");
});

test("a wave member carries the state the row holds, and no queued fallback", () => {
  // THE SECOND COPY IS GONE: every state in the fixture reaches the member as itself, including the unknown word the
  // old `TASK_STATES.includes(state) ? state : "queued"` laundered into waiting work.
  for (const word of STATES) {
    const row = rowFor(STATES.indexOf(word) + 1);
    assert.equal(waveMember(row).state, word, `${word} reaches the member untouched`);
    assert.equal(waveMember({ ...row, state: ` ${word} ` }).state, word, `${word} is trimmed, not rewritten`);
  }
  // The unknown word is explicitly NOT queued - the one assertion the old line failed.
  assert.equal(waveMember(rowFor(7)).state, UNKNOWN_WORD);
  assert.notEqual(waveMember(rowFor(7)).state, "queued", "the wave lane is not told a row nobody can place is waiting");
  // NO WORD AT ALL is the schema's default, and it comes from the store's reader (taskStateWord), not a second opinion.
  assert.equal(waveMember({ id: 8, title: "no word" }).state, taskStateWord(null));
  assert.equal(waveMember({ id: 8, title: "no word" }).state, "queued");
});

test("queueCounts gives an unknown row its own bucket, so the buckets sum to the total", () => {
  const c = queueCounts(FIXTURE);
  assert.equal(c.total, 7, "every row is in the total - an unknown row is not dropped from the queue's size");
  assert.equal(c.unknown, 1, "and it is counted under its own name");
  assert.deepEqual(
    [c.queued, c.running, c.ready, c.parked, c.done, c.abandoned],
    [1, 1, 1, 1, 1, 1],
    "the six normal states are unchanged, one row each",
  );
  assert.equal(c.notice, 0, "no closed notice in this fixture");
  // THE ARITHMETIC. The eight buckets partition the list; stale, capped and conflict are flags on a row that is still
  // in one of the buckets and are deliberately not summed here.
  const BUCKETS = ["queued", "running", "ready", "parked", "done", "abandoned", "notice", "unknown"];
  assert.equal(BUCKETS.reduce((sum, k) => sum + c[k], 0), c.total, "the buckets sum to the total, always");
  // A CLOSED NOTICE is its own bucket too: it is a done row that answers a notice rather than landing work.
  const withNotice = queueCounts([...FIXTURE, { id: 8, title: "a notice", state: "done", notice: true }]);
  assert.deepEqual([withNotice.total, withNotice.done, withNotice.notice], [8, 1, 1]);
  assert.equal(BUCKETS.reduce((sum, k) => sum + withNotice[k], 0), withNotice.total, "and a notice keeps the sum honest");
  // TWO UNKNOWN ROWS, and a row whose word is empty (the schema default, counted queued).
  const more = queueCounts([...FIXTURE, { id: 8, title: "another unknown", state: "paused" }, { id: 9, title: "no word" }]);
  assert.deepEqual([more.total, more.unknown, more.queued], [9, 2, 2]);
  assert.equal(BUCKETS.reduce((sum, k) => sum + more[k], 0), more.total);
});

test("the digest draws the unknown row with ?, quotes its word, and states its counts line so it adds up", () => {
  const lines = queueDigest(FIXTURE, { isLive, rowFor });
  const header = lines[0];
  // THE SIX NORMAL LINES, each carrying the mark its state draws: the four states a digest prints as rows.
  const shown = { queued: 1, running: 2, ready: 3, parked: 4 };
  for (const [word, id] of Object.entries(shown)) {
    const line = lines.find((l) => l.startsWith(`- ${TASK_STATE_MARKS[word]} #${id} `));
    assert.ok(line, `${word} #${id} is drawn with ${TASK_STATE_MARKS[word]}`);
    assert.ok(line.includes(`#${id} ${word}`), `${word} #${id} also says its state word`);
  }
  // THE UNKNOWN ROW, quoted: the `?` mark, the word the file holds, and the six it is not one of. It is the line the
  // digest did not print at all before this fix (the row was counted and invisible).
  const unknown = lines.find((l) => l.includes("#7"));
  assert.ok(unknown, "the unknown row is ON the digest now, not only in its total");
  assert.match(unknown, /^- \? #7 unknown \(paused\) · a word from a newer panel/, "the mark, the word, the title");
  assert.match(
    unknown,
    /is not one of the queue's six \(queued, running, ready, parked, done, abandoned\), so nothing here claims the work is waiting, running or closed and no run will start it/,
    "and the sentence claims nothing about work nobody can place",
  );
  assert.match(unknown, /"action":"state","id":7,"state":"queued"/, "it names the one press that moves the row");
  // THE COUNTS LINE, read as a reader adds it up: every nonzero bucket is on it, and the numbers sum to the rows.
  assert.match(header, /1 queued · 1 running, 1 ready · 1 parked · 1 done · 1 abandoned · 1 unknown/, `${header}`);
  const printed = [...header.matchAll(/(\d+) (queued|running|ready|parked|done|abandoned|unknown)\b/g)].map((m) => ({ n: Number(m[1]), word: m[2] }));
  assert.deepEqual(
    printed.map((p) => p.word),
    ["queued", "running", "ready", "parked", "done", "abandoned", "unknown"],
    "each bucket appears once, in the order the line states them",
  );
  assert.equal(printed.reduce((sum, p) => sum + p.n, 0), queueCounts(FIXTURE).total, "and they add up to the total");
  assert.equal(printed.reduce((sum, p) => sum + p.n, 0), 7);
  // `stale` and `capped` are FLAGS in the running segment, not buckets: they are not counted into that sum, and the
  // fixture's running row is LIVE so neither appears.
  assert.ok(!/stale|capped/.test(header), `${header}`);
});

test("a queue with no unknown row reads exactly as it did", () => {
  // THE REGRESSION HALF. Nothing above may cost a normal queue a word: no `unknown` segment, no `?` mark, no new line.
  const normal = FIXTURE.filter((t) => t.state !== UNKNOWN_WORD);
  const lines = queueDigest(normal, { isLive, rowFor });
  assert.ok(!lines[0].includes("unknown"), `${lines[0]}`);
  assert.ok(!lines.some((l) => l.startsWith("- ? ")), "no unknown line on a queue that holds none");
  assert.equal(queueCounts(normal).unknown, 0, "and the bucket is zero, so the line stays silent about it");
});
