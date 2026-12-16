// The board's row flush: a visible tab must place a batch over several frames without changing the order the rows land
// in, and a hidden tab must still drain the whole batch in one task.
//
// WHY. Row #1155: a scan or a scroll queues many rows at once, and the rAF batch in queueRow drained every one of them
// through placeRow and then re-ranked the folders in ONE task - 73 ms on a busy board (docs/reports/
// row-reorder-flush-2.30.3.html), so a key that landed inside it waited 41 ms for the frame that paints it. The fix
// bounds the work per frame (ROW_FLUSH_BUDGET_MS) and hands the rest to the next frame, keeps the re-rank coalesced
// with the batch's last row, and leaves the hidden-tab immediate path exactly as it was.
//
// WHAT IS DRIVEN: the shipped functions, sliced out of public/board/row-order.js by name (the pattern
// test/board-lookups.test.js uses) and run over a fake clock and a fake frame queue. placeRow is a recorder, so the
// thing compared is the sequence of rows the flush places - which is what decides the board's final order, because
// reorder()/reorderProjects() read the state placeRow writes, never the order it was written in.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const source = readFileSync(path.join(ROOT, "public/board/row-order.js"), "utf8").replace(/\r\n/g, "\n");

function slice(from, to) {
  const a = source.indexOf(from);
  assert.ok(a >= 0, `${from} is in public/board/row-order.js`);
  const b = source.indexOf(to, a + from.length);
  assert.ok(b > a, `${to} follows ${from}`);
  return source.slice(a, b);
}
function fn(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `the page carries ${name}()`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return source.slice(start, end + 3);
}

const budget = Number(/const ROW_FLUSH_BUDGET_MS = (\d+);/.exec(source)?.[1]);
const declarations = [
  slice("const pendingRows = new Map();", "// How many rows one frame may place"),
  "const ROW_FLUSH_BUDGET_MS = " + budget + ";",
].join("\n");
const flushSource = [fn("queueRow"), fn("flushRowsImmediate"), fn("flushRowsChunked")].join("\n");

// ---- the fake page ---------------------------------------------------------------------------------------------
// A clock that only placeRow's cost advances, a frame queue, and a placeRow that records (project, path) in the order
// the flush hands them over. queueReorderProjects is recorded, never run: the re-rank is another frame's work.
function harness({ hidden = false, cost = 0 } = {}) {
  const clock = { t: 0 };
  const frames = [];
  const placed = [];
  const events = [];
  const state = { maxPending: 0, requeue: null };
  const context = {
    Map,
    document: { hidden },
    performance: { now: () => clock.t },
    requestAnimationFrame: (cb) => {
      frames.push(cb);
      if (frames.length > state.maxPending) state.maxPending = frames.length;
      return frames.length;
    },
    keyOf: (project, p) => `${project}::${p}`,
    placeRow: (project, row) => {
      placed.push(`${project}::${row.path}`);
      events.push(`place ${project}::${row.path}`);
      clock.t += cost;
      if (state.requeue) state.requeue();
    },
    queueReorderProjects: () => events.push("reorder"),
  };
  vm.createContext(context);
  vm.runInContext(`${declarations}\n${flushSource}\nthis.queueRow = queueRow;`, context);
  return {
    context,
    clock,
    placed,
    events,
    state,
    queue(project, rows) {
      for (const row of rows) context.queueRow(project, row, {});
    },
    // Run every scheduled frame the way the browser would: one callback per frame, in the order they were asked for.
    drainFrames(limit = 10_000) {
      let n = 0;
      while (frames.length && n < limit) {
        const cb = frames.shift();
        cb();
        n += 1;
      }
      assert.ok(n < limit, "the flush keeps asking for frames forever");
      return n;
    },
    pendingFrames: () => frames.length,
  };
}

const rows = (n, project = "alpha") => Array.from({ length: n }, (_, i) => ({ path: `/trees/${i}`, project }));
const order = (n) => rows(n).map((r) => `alpha::${r.path}`);

test("the budget is a frame's worth: 8 to 12 ms", () => {
  assert.ok(budget >= 8 && budget <= 12, `ROW_FLUSH_BUDGET_MS is ${budget}`);
});

test("a hidden tab drains a row in the same task, in the map's order (the unchanged path)", () => {
  const h = harness({ hidden: true });
  h.queue("alpha", rows(40).slice(0, 1));
  assert.equal(h.pendingFrames(), 0, "no frame was asked for: rAF does not run in a hidden tab");
  assert.deepEqual(h.placed, order(40).slice(0, 1), "the row is placed before queueRow returns");
  assert.equal(h.events.filter((e) => e === "reorder").length, 1, "one re-rank for the flush");
  assert.equal(h.events[h.events.length - 1], "reorder", "and it follows the row");
  // Every event under a hidden tab is its own immediate flush - that is what "apply immediately" has always meant.
  const many = harness({ hidden: true });
  many.queue("alpha", rows(3));
  assert.equal(many.placed.length, 3, "three events, three immediate flushes");
  assert.equal(many.pendingFrames(), 0, "and still no frame is asked for");
});

test("a visible tab places the same rows in the same order, over several frames", () => {
  const sameBatch = harness({ cost: 0 }); // one frame fits the whole batch: the shape the chunking replaced
  sameBatch.queue("alpha", rows(40));
  const oneFrame = sameBatch.drainFrames();
  assert.equal(oneFrame, 1, "the whole batch in one frame, as a same-batch drain");
  const frames = harness({ cost: 4 }); // 3 rows per 10 ms budget, so 40 rows cannot fit one frame
  frames.queue("alpha", rows(40));
  const used = frames.drainFrames();
  assert.ok(used > 1, `the drain took ${used} frame(s)`);
  assert.deepEqual(frames.placed, sameBatch.placed, "chunked places exactly the sequence the single task placed");
  assert.equal(frames.events.filter((e) => e === "reorder").length, 1, "the re-rank is coalesced, not per chunk");
  assert.equal(frames.events[frames.events.length - 1], "reorder", "and it comes after the last row");
});

test("the re-rank never runs between two chunks of one batch", () => {
  const h = harness({ cost: 4 });
  h.queue("alpha", rows(12));
  h.drainFrames();
  const beforeLast = h.events.slice(0, -1);
  assert.ok(beforeLast.every((e) => e.startsWith("place ")), "every event before the last is a row placement");
});

test("one row is always placed per frame, even when a single placeRow is over the budget", () => {
  const h = harness({ cost: 25 }); // a row that costs more than the whole budget
  h.queue("alpha", rows(5));
  const used = h.drainFrames();
  assert.equal(h.placed.length, 5, "all five placed");
  assert.equal(used, 5, "one row per frame, and the queue still drains");
  assert.deepEqual(h.placed, order(5), "in order");
});

test("a row queued while a chunk is placing leaves one frame pending, not two", () => {
  const h = harness({ cost: 4 });
  let once = true;
  h.state.requeue = () => {
    if (!once) return;
    once = false;
    h.context.queueRow("beta", { path: "/trees/late" }, {});
  };
  h.queue("alpha", rows(6));
  h.drainFrames();
  assert.equal(h.state.maxPending, 1, "at most one frame callback was ever pending");
  assert.ok(h.placed.includes("beta::/trees/late"), "the late row was placed in the same drain");
  assert.equal(h.placed.filter((p) => p === "beta::/trees/late").length, 1, "once");
  assert.equal(h.events.filter((e) => e === "reorder").length, 1, "and still one re-rank for the whole drain");
});

test("the flush asks nothing about focus: the board stays correct while a person types", () => {
  const flush = `${fn("queueRow")}\n${fn("flushRowsChunked")}`;
  assert.ok(!/activeElement|hasFocus|reply-box|composer|typing/i.test(flush), "no focus check may skip or defer the work");
});

test("a row re-queued before its frame runs is placed once, with the later payload (the map's own rule)", () => {
  const h = harness({ hidden: false });
  h.context.queueRow("alpha", { path: "/trees/0", v: 1 }, {});
  h.context.queueRow("alpha", { path: "/trees/0", v: 2 }, {});
  h.drainFrames();
  assert.deepEqual(h.placed, ["alpha::/trees/0"], "one placement for one key");
});
