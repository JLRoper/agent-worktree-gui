// The board anchor's capture: ONE scan of the reader's line per task, however many rows the task places.
//
// WHY. Row 1381's census of a scroll window named the cost inside the panel's own scan repaints: a frame that places
// three rows paid 424 geometry reads, 142 for each row, because public/board/row-order.js's placeRow asks
// captureBoardAnchor once per row and the capture walks every job card, every open row and every project section to
// find the reader's line. Nothing between two asks of one synchronous task can paint or scroll, so the second and
// third scans measured the same page - and, worse, they were taken AFTER the earlier rows had been written, so the
// answer the old code kept was the one that described a page the reader has not seen yet.
//
// WHAT IS DRIVEN: the shipped captureBoardAnchor and its body, sliced out of public/board/anchor.js by name and run
// over a stub readingAnchor that counts its own calls. The count is the whole assertion: one scan per task, and a
// fresh scan in the next task.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const source = readFileSync(path.join(ROOT, "public/board/anchor.js"), "utf8").replace(/\r\n/g, "\n");

function fn(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `the page carries ${name}()`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return source.slice(start, end + 3);
}

function slice(from, to) {
  const a = source.indexOf(from);
  assert.ok(a >= 0, `${from} is in public/board/anchor.js`);
  const b = source.indexOf(to, a + from.length);
  assert.ok(b > a, `${to} follows ${from}`);
  return source.slice(a, b);
}

const capture = [slice("let boardAnchorTaken = false;", "function captureBoardAnchor() {"), fn("captureBoardAnchor"), fn("captureBoardAnchorNow")].join("\n");

function harness() {
  const microtasks = [];
  const scans = { n: 0 };
  const context = {
    window: { scrollY: 100, innerHeight: 900 },
    document: { querySelectorAll: () => [] },
    queueMicrotask: (cb) => microtasks.push(cb),
    readingTop: () => 40,
    // The chain's first ask: a stub that counts, and answers "no anchor" so the fallback row path runs and finds
    // nothing (an empty board). What the capture RETURNS is not the subject here; how often it costs a scan is.
    readingAnchor: () => {
      scans.n += 1;
      return null;
    },
  };
  vm.createContext(context);
  vm.runInContext(`${capture}\nthis.captureBoardAnchor = captureBoardAnchor;`, context);
  return {
    context,
    scans,
    // The end of the task: every microtask the capture queued runs here, exactly as a real checkpoint would.
    endTask() {
      const queued = microtasks.splice(0);
      for (const cb of queued) cb();
      return queued.length;
    },
  };
}

test("three placements in one task cost one scan of the reader's line", () => {
  const h = harness();
  const a = h.context.captureBoardAnchor();
  const b = h.context.captureBoardAnchor();
  const c = h.context.captureBoardAnchor();
  assert.equal(h.scans.n, 1, "the whole task measured the board once");
  assert.equal(a, b, "and every row of the task was handed the same answer");
  assert.equal(b, c, "including the third");
});

test("the answer is dropped at the end of the task: the next task scans again", () => {
  const h = harness();
  h.context.captureBoardAnchor();
  assert.equal(h.scans.n, 1);
  assert.equal(h.endTask(), 1, "the capture queued its own release");
  h.context.captureBoardAnchor();
  assert.equal(h.scans.n, 2, "a new task is a new reading, not a stale one");
});

test("a capture that answers nothing is still one scan, and is not re-asked inside the task", () => {
  const h = harness();
  assert.equal(h.context.captureBoardAnchor(), null, "an empty board has no anchor to hold");
  assert.equal(h.context.captureBoardAnchor(), null);
  assert.equal(h.scans.n, 1, "null is an answer: the second ask does not go looking again");
});
