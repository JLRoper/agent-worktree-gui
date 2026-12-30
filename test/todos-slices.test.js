// THE LONG DECORATOR LOOP, MADE SLICEABLE (queue row 1655).
//
// Row 1641 landed the core pass as an ordered list of steps so the async build could hand the loop a turn between two,
// and its own report named what that could not do: withTodos was ONE synchronous 587 ms p50 / 1,181 ms p95 pass over
// every tree, 80 to 90 percent of the core construction, and a yield BETWEEN two decorators can never bound a loop that
// lives inside one of them. This file pins the three properties of the repair, each read from server.js the way
// test/snapshot-push.test.js reads the push block:
//
//   the pass is a GENERATOR: a caller can take it one project at a time, and the first slice has not touched the rows
//     after it - the property a plain function cannot have, whatever it costs;
//   it resolves every row through ONE fleet index (todos.treeIndex), not a provider walk per row;
//   the two drivers behave as their callers need: drainStep runs the whole pass in one turn, drainStepAsync awaits
//     between slices and nowhere else;
//   and the BOARD frame builds its own overlays, so the decoration the no-client write used to pay still reaches the
//     first paint (test/board-decoration.test.js holds the other half of that move).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const sliceBetween = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `the source no longer holds the slice ${startMarker} .. ${endMarker}`);
  return source.slice(start, end);
};

const TODOS_BLOCK = sliceBetween("const TODOS_SLICE_ROWS = 100;", "\n// The review lane travels with the snapshot");
const DRIVER_BLOCK = sliceBetween("function drainStep(step, snap) {", "\nfunction snapshotCore() {");

// A todo store that answers like the real one and counts how often a pass asks it for the fleet.
function fakeTodos(lists = {}) {
  const calls = { indexes: 0, rows: [], options: [] };
  return {
    calls,
    treeIndex() {
      calls.indexes += 1;
      return { exact: new Map(), prefixes: [], mark: "one pass" };
    },
    forRow(project, path, options = {}) {
      calls.rows.push({ project, path });
      calls.options.push(options);
      return lists[path] || null;
    },
  };
}

function todosApi(todos) {
  return new Function("todos", `${TODOS_BLOCK}\nreturn { withTodos, TODOS_SLICE_ROWS };`)(todos);
}

const list = (items) => ({ items });

const boardOf = (rows) => ({
  projects: [
    { name: "a", worktrees: rows.slice(0, 3) },
    { name: "b", worktrees: rows.slice(3) },
  ],
});

test("the todos pass is a generator: the first slice stops at the end of its project, not at the end of the fleet", () => {
  const lists = {
    "/a/tree0": list([{ id: 1, text: "x", at: null }]),
    "/a/tree1": list([{ id: 1, text: "y", at: null }]),
    // tree2 is deliberately left without a list: a tree with no list carries no todo field at all.
    "/b/tree3": list([{ id: 1, text: "z", at: null }]),
    "/b/tree4": list([{ id: 1, text: "w", at: null }]),
    "/b/tree5": list([{ id: 1, text: "v", at: null }]),
  };
  const api = todosApi(fakeTodos(lists));
  const rows = Array.from({ length: 6 }, (_, i) => ({ path: `/${i < 3 ? "a" : "b"}/tree${i}` }));
  const snap = boardOf(rows);
  const pass = api.withTodos(snap);
  assert.equal(typeof pass.next, "function", "withTodos returns an iterator a caller can stop");
  pass.next();
  // The first project's rows are decorated and the second project's are NOT: the generator yielded INSIDE the loop,
  // which is the one thing a yield between two steps could never do.
  assert.deepEqual(snap.projects[0].worktrees.map((r) => Boolean(r.todo)), [true, true, false]);
  assert.deepEqual(snap.projects[1].worktrees.map((r) => "todo" in r), [false, false, false]);
  for (const _ of pass) {
    /* the rest of the pass */
  }
  assert.deepEqual(snap.projects[1].worktrees.map((r) => "todo" in r), [true, true, true]);
  assert.equal(snap.projects[0].worktrees[2].todo, undefined, "a tree with no list carries no todo field at all");
});

test("one fleet index per pass, not one provider walk per row", () => {
  const todos = fakeTodos({});
  const api = todosApi(todos);
  const rows = Array.from({ length: 25 }, (_, i) => ({ path: `/a/tree${i}` }));
  for (const _ of api.withTodos(boardOf(rows))) {
    /* drain */
  }
  assert.equal(todos.calls.indexes, 1, "the pass builds one index");
  assert.equal(todos.calls.rows.length, 25, "and asks for every row exactly once");
  assert.ok(todos.calls.options.every((o) => o.index && o.index.mark === "one pass"), "every lookup carries the pass's index");
});

test("drainStep runs a generator to the end in one turn, and drainStepAsync awaits once per slice", async () => {
  const drivers = new Function(`${DRIVER_BLOCK}\nreturn { drainStep, drainStepAsync };`)();
  const order = [];
  function* threeSlices() {
    order.push("slice 1");
    yield "partial";
    order.push("slice 2");
    yield "partial";
    order.push("slice 3");
  }
  const snap = { project: true };
  assert.equal(drivers.drainStep(threeSlices, snap), snap, "the synchronous driver hands the snapshot back");
  assert.deepEqual(order, ["slice 1", "slice 2", "slice 3"], "and ran every slice");
  order.length = 0;
  let awaited = 0;
  const asyncSnap = await drivers.drainStepAsync(threeSlices, snap, async () => {
    awaited += 1;
    order.push("turn");
  });
  assert.equal(asyncSnap, snap);
  assert.equal(awaited, 2, "one turn between the slices, none after the last");
  assert.deepEqual(order, ["slice 1", "turn", "slice 2", "turn", "slice 3"]);
  const plain = () => snap;
  let plainAwaits = 0;
  assert.equal(await drivers.drainStepAsync(plain, snap, async () => { plainAwaits += 1; }), snap);
  assert.equal(plainAwaits, 0, "a plain step is not made to await: the build's own loop hands back after it");
});
