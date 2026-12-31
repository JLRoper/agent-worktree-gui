// THE INVALIDATION COALESCES (queue row 1819).
//
// On 3.92.11 the board cache reported 112,916 invalidations against 115 misses and ZERO hits, because
// `invalidateSnapshot` bumped both caches' generations on every frame and every store emit: a generation that moves 33
// times a second can never be matched by a read. This file pins the repair from server.js the way
// test/broadcast-idle.test.js pins the broadcast path - a slice of the composition root driven with stubs and a clock
// the test owns, because a coalescer whose timer is real is a test that sleeps.
//
// WHAT IT ASSERTS, and why each one is load-bearing:
//   1. a burst of marks costs ONE generation bump, not one per mark - the whole defect in one number;
//   2. the bump lands at the floor, not before it - "at most one rebuild per floor interval";
//   3. the floor is the panel's own (3000 ms idle, 10000 ms during a full scan), read at arm time;
//   4. a write's `flush` bumps immediately and cancels the pending bump - a save's read must not wait a floor;
//   5. the accumulator and the source table are kept, so a coalescer that silently stops collecting is visible;
//   6. the bump asks for the rebuild while a reader is about and never when nobody is reading.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const start = source.indexOf("let snapshotDirty = false;");
const end = source.indexOf("\n\n// ---- THE POLLED READS", start);
assert.ok(start >= 0 && end > start, "the invalidation coalescer must still be one slice of server.js");
const BLOCK = source.slice(start, end);

// A clock and a timer queue the test owns: `advance(ms)` runs whatever became due, in order.
function harness({ floor = () => 3000 } = {}) {
  let clock = 1_000_000;
  let seq = 0;
  const timers = new Map();
  const setTimeoutStub = (fn, ms) => {
    const id = ++seq;
    timers.set(id, { fn, at: clock + Math.max(0, Number(ms) || 0), id });
    return id;
  };
  const clearTimeoutStub = (id) => {
    timers.delete(id);
  };
  const invalidations = { snapshot: 0, board: 0 };
  const snapshotCache = { invalidate: () => { invalidations.snapshot += 1; } };
  const boardCache = { invalidate: () => { invalidations.board += 1; } };
  const refreshCalls = [];
  // A Date whose `now()` is the test's clock and whose constructor still works: the block stamps
  // `new Date(snapshotBumpAt).toISOString()` as well as reading `Date.now()`.
  class ClockDate extends Date {
    static now() {
      return clock;
    }
  }
  const api = new Function(
    "snapshotCache",
    "boardCache",
    "snapshotRefreshFloor",
    "setTimeout",
    "clearTimeout",
    "Date",
    "scheduleSnapshotRefresh",
    `${BLOCK}\nreturn { invalidateSnapshot, bumpSnapshotGeneration, noteSnapshotRead, snapshotInvalidation, pending: () => snapshotInvalidationTimer !== null };`,
  )(
    snapshotCache,
    boardCache,
    floor,
    setTimeoutStub,
    clearTimeoutStub,
    ClockDate,
    (immediate) => refreshCalls.push({ immediate: Boolean(immediate), at: clock }),
  );
  const advance = (ms) => {
    const target = clock + ms;
    for (;;) {
      const due = [...timers.values()].filter((t) => t.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      timers.delete(due.id);
      clock = due.at;
      due.fn();
    }
    clock = target;
  };
  // A PROCESS THAT HAS ALREADY BOARDED ONCE. `snapshotBumpAt` is 0 in a fresh process, so the FIRST arm waits 25 ms
  // (a boot must board promptly) - a real behaviour, pinned by the last test, and one every other reading here wants
  // to start behind: `seed()` takes that boot bump and zeroes the counters, so a test counts only its own marks.
  const seed = () => {
    api.bumpSnapshotGeneration();
    invalidations.snapshot = 0;
    invalidations.board = 0;
    api.snapshotInvalidation.bumps = 0;
    api.snapshotInvalidation.marks = 0;
    api.snapshotInvalidation.flushes = 0;
    api.snapshotInvalidation.maxMarksPerBump = 0;
    for (const key of Object.keys(api.snapshotInvalidation.bySource)) delete api.snapshotInvalidation.bySource[key];
    refreshCalls.length = 0;
  };
  return { ...api, advance, invalidations, timers, seed, refreshCalls, now: () => clock };
}

test("a burst of marks costs one generation bump, not one per mark", () => {
  const h = harness();
  h.seed();
  for (let i = 0; i < 500; i += 1) h.invalidateSnapshot({ why: "row" });
  assert.equal(h.invalidations.snapshot, 0, "no bump before the floor expires");
  assert.equal(h.invalidations.board, 0);
  assert.equal(h.pending(), true, "one timer for the whole burst");
  h.advance(3000);
  assert.equal(h.invalidations.snapshot, 1, "one bump for 500 marks");
  assert.equal(h.invalidations.board, 1, "both caches move together");
  assert.equal(h.snapshotInvalidation.bumps, 1);
  assert.equal(h.snapshotInvalidation.marks, 500);
  assert.equal(h.snapshotInvalidation.maxMarksPerBump, 500);
  assert.equal(h.snapshotInvalidation.bySource.row, 500);
  assert.equal(h.snapshotInvalidation.dirty, false);
});

test("the bump lands at the floor and not before it", () => {
  const h = harness();
  h.seed();
  h.invalidateSnapshot({ why: "row" });
  h.advance(2999);
  assert.equal(h.invalidations.snapshot, 0, "2999 ms is still inside the floor");
  h.advance(1);
  assert.equal(h.invalidations.snapshot, 1);
});

test("a later burst does not wait a whole floor for its own bump", () => {
  const h = harness();
  h.seed();
  h.invalidateSnapshot({ why: "row" });
  h.advance(3000); // bump one, at the floor
  assert.equal(h.invalidations.snapshot, 1);
  h.advance(2500); // 2500 ms into the next floor
  h.invalidateSnapshot({ why: "row" });
  h.advance(500); // the wait is the 500 ms LEFT of the floor, not another 3000
  assert.equal(h.invalidations.snapshot, 2, "the timer is measured from the last bump");
});

test("a write flushes at once and cancels the pending bump", () => {
  const h = harness();
  h.seed();
  h.invalidateSnapshot({ why: "row" });
  assert.equal(h.pending(), true);
  h.invalidateSnapshot({ why: "write", flush: true });
  assert.equal(h.invalidations.snapshot, 1, "the write does not wait");
  assert.equal(h.pending(), false, "the timer is cancelled, so no second bump follows");
  assert.equal(h.snapshotInvalidation.flushes, 1);
  assert.equal(h.snapshotInvalidation.dirty, false);
  h.advance(10_000);
  assert.equal(h.invalidations.snapshot, 1, "nothing fired behind the write");
});

test("the floor is read at arm time, so a full scan's 10000 ms is honoured", () => {
  let fullScan = false;
  const h = harness({ floor: () => (fullScan ? 10_000 : 3000) });
  h.seed();
  fullScan = true;
  h.invalidateSnapshot({ why: "store:row" });
  h.advance(3000);
  assert.equal(h.invalidations.snapshot, 0, "a scan's floor is not the idle one");
  h.advance(7000);
  assert.equal(h.invalidations.snapshot, 1);
  assert.equal(h.snapshotInvalidation.bySource["store:row"], 1);
});

test("a mark while dirty keeps the flag and the source table, so the window stays visible", () => {
  const h = harness();
  h.seed();
  h.invalidateSnapshot({ why: "row" });
  h.invalidateSnapshot({ why: "job" });
  assert.equal(h.snapshotInvalidation.dirty, true);
  assert.equal(h.snapshotInvalidation.bySource.row, 1);
  assert.equal(h.snapshotInvalidation.bySource.job, 1);
  // A MARK THAT IS NEVER READ STILL BUMPS: an idle panel collects marks, and a read twenty minutes later must not find
  // the cache current because the bump was waiting for a reader.
  h.advance(3000);
  assert.equal(h.invalidations.snapshot, 1);
  assert.equal(h.snapshotInvalidation.dirty, false);
});

test("a bump asks for the rebuild only while something is reading the board", () => {
  const h = harness();
  h.seed();
  h.refreshCalls.length = 0;
  // No reader since boot: an unwatched panel must not pay a build per floor.
  h.invalidateSnapshot({ why: "store:row" });
  h.advance(3000);
  assert.equal(h.invalidations.snapshot, 1, "the bump still happens - a later read must not find the cache current");
  assert.equal(h.refreshCalls.length, 0, "and no rebuild is scheduled for a reader that is not there");
  // Now a reader: the bump schedules the rebuild immediately, so the commit lands at the start of the fresh window
  // rather than at its end - the geometry that kept the served text stale on every read.
  h.noteSnapshotRead();
  h.invalidateSnapshot({ why: "store:row" });
  h.advance(3000);
  assert.equal(h.invalidations.snapshot, 2);
  assert.equal(h.refreshCalls.length, 1);
  assert.equal(h.refreshCalls[0].immediate, true);
  // ...and it stops again once the reader has been gone for two floors.
  h.advance(7000);
  h.refreshCalls.length = 0;
  h.invalidateSnapshot({ why: "store:row" });
  h.advance(3000);
  assert.equal(h.refreshCalls.length, 0, "two floors of silence is an unread board");
});

test("the composition root marks frames and store emits, flushes only the write paths, and stamps its reads", () => {
  // Sources, read from server.js itself: a frame is a mark, a write is a flush. A regression that turns a frame back
  // into a bare bump is caught here rather than in a soak.
  const frame = source.slice(source.indexOf("function broadcast(evt) {"), source.indexOf("\n// One part of a job event"));
  assert.match(frame, /invalidateSnapshot\(\{ why: evt\.type \}\)/);
  const storeEmit = source.slice(source.indexOf("store.onEvent((evt) => {"), source.indexOf("\n// A `-w` agent's worktree"));
  assert.match(storeEmit, /invalidateSnapshot\(\{ why: `store:\$\{evt\?\.type \|\| "event"\}` \}\)/);
  const write = source.slice(source.indexOf("function dropBoardText(keys = null) {"), source.indexOf("\n// THE WRITE PATH COMMITS"));
  assert.match(write, /invalidateSnapshot\(\{ why: "write", flush: true \}\)/);
  const jobs = source.slice(source.indexOf("function broadcastJobs(evt = null) {"), source.indexOf("\n// A SAVE THE BOARD DRAWS"));
  assert.match(jobs, /invalidateSnapshot\(\{ why: "jobs-status", flush: true \}\)/);
  // Every read that draws the board says so, because the bump's rebuild is scheduled on that fact.
  for (const head of ["function snapshotText() {", "function boardText() {", "function stateFrameText({ since = null, full = false } = {}) {"]) {
    const at = source.indexOf(head);
    assert.ok(at >= 0, `missing ${head}`);
    assert.match(source.slice(at, at + 200), /noteSnapshotRead\(\);/, `${head} must stamp the read`);
  }
});
