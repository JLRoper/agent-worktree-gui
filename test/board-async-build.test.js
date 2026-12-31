// THE BOARD IS BUILT ACROSS TURNS NOW, AND IT IS THE SAME BOARD (queue row 1819).
//
// `boardSnapshot` was one unbroken walk of the fifteen core steps - 333 ms p50, 445 ms p95 on the live board, all of it
// on one turn, which is the hold the sampler named "board construction" at 741 ms. `boardBodyAsync` is the same walk
// with the loop handed back on the budget `snapshotBodyAsync` already pays. The risk in a change like that is not the
// yielding, it is the bytes: a second implementation of the walk can decorate a row in a different order, drop a key, or
// fill the object in a different sequence and still look right on a screen.
//
// SO THIS FILE PINS THE TWO TOGETHER: the same stubs, the same steps (including a generator step, because the two
// drivers index it differently), and then `JSON.stringify` of both answers compared as strings - a step that lands in a
// different order changes those bytes. It also asserts the async path actually yields once per step, because a build
// that forgot to hand the loop back is the defect this row exists to remove, dressed as the repair.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");

const syncStart = source.indexOf("function boardSnapshot() {");
const syncEnd = source.indexOf("\nfunction boardText() {", syncStart);
assert.ok(syncStart >= 0 && syncEnd > syncStart, "boardSnapshot must still be one slice of server.js");
const SYNC_BLOCK = source.slice(syncStart, syncEnd);

const asyncStart = source.indexOf("async function boardBodyAsync() {");
const asyncEnd = source.indexOf("\n\n// A full-snapshot push after a write", asyncStart);
assert.ok(asyncStart >= 0 && asyncEnd > asyncStart, "boardBodyAsync must still be one slice of server.js");
const ASYNC_BLOCK = source.slice(asyncStart, asyncEnd);

// One store, one step list, both paths. `withOverlays` writes onto the row the store handed out, which is what every
// core step in the real list does; `withSlices` is a GENERATOR, the shape `withTodos` has, so both drivers meet it.
function fixture() {
  const calls = { snapshots: 0, steps: [] };
  const rows = [
    { path: "/repos/a/one", branch: "main", verdict: "NO COMMITS" },
    { path: "/repos/a/two", branch: "feature", verdict: "NO COMMITS" },
  ];
  const store = {
    snapshot: ({ settings } = {}) => {
      calls.snapshots += 1;
      return {
        generatedAt: "2026-12-30T00:00:00.000Z",
        settings,
        stats: { rowEvents: 7 },
        projects: [{ name: "a", path: "/repos/a", worktrees: rows.map((r) => ({ ...r })) }],
      };
    },
  };
  const SNAPSHOT_CORE_STEPS = [
    ["overlays", (snap) => {
      calls.steps.push("overlays");
      for (const project of snap.projects) for (const row of project.worktrees) row.owner = "Manager 1";
      return snap;
    }],
    ["slices", function* slices(snap) {
      calls.steps.push("slices");
      for (const project of snap.projects) {
        for (const row of project.worktrees) row.decorated = row.path.endsWith("one");
        yield;
      }
      return snap;
    }],
    ["last", (snap) => {
      calls.steps.push("last");
      snap.scanRoots = [...(snap.scanRoots || [])];
      return snap;
    }],
  ];
  const drainStep = (step, snap) => {
    const out = step(snap);
    if (!out || typeof out.next !== "function") return out;
    for (const _ of out) {
      /* one slice, applied in place */
    }
    return snap;
  };
  const drainStepAsync = async (step, snap, yieldTo) => {
    const out = step(snap);
    if (!out || typeof out.next !== "function") return out;
    for (const _ of out) await yieldTo();
    return snap;
  };
  const deps = {
    store,
    settingsOut: () => ({ threads: 8 }),
    treeListInfo: () => ({ branches: 2 }),
    hosts: { state: () => ({ hosts: [] }), view: (p) => ({ name: p.name }) },
    registry: { projects: [{ name: "a", path: "/repos/a" }] },
    config: { scanRoots: ["C:/repos"] },
    SNAPSHOT_CORE_STEPS,
    drainStep,
    drainStepAsync,
  };
  const boardSnapshot = new Function(
    "store",
    "settingsOut",
    "treeListInfo",
    "hosts",
    "registry",
    "config",
    "SNAPSHOT_CORE_STEPS",
    "drainStep",
    `${SYNC_BLOCK}\nreturn boardSnapshot;`,
  )(deps.store, deps.settingsOut, deps.treeListInfo, deps.hosts, deps.registry, deps.config, deps.SNAPSHOT_CORE_STEPS, deps.drainStep);
  const yields = { count: 0 };
  const notes = [];
  const boardBodyAsync = new Function(
    "store",
    "settingsOut",
    "treeListInfo",
    "hosts",
    "registry",
    "config",
    "SNAPSHOT_CORE_STEPS",
    "drainStepAsync",
    "createBuildYielder",
    "performance",
    "syncTiming",
    `${ASYNC_BLOCK}\nreturn boardBodyAsync;`,
  )(
    deps.store,
    deps.settingsOut,
    deps.treeListInfo,
    deps.hosts,
    deps.registry,
    deps.config,
    deps.SNAPSHOT_CORE_STEPS,
    deps.drainStepAsync,
    () => async () => {
      yields.count += 1;
    },
    { now: () => 0 },
    { note: (name) => notes.push(name), measure: (_name, fn) => fn() },
  );
  return { boardSnapshot, boardBodyAsync, calls, yields, notes, deps };
}

test("the async board build is byte-identical to the synchronous one", async () => {
  const sync = fixture();
  const expected = JSON.stringify(sync.boardSnapshot());
  const asyncRun = fixture();
  const actual = JSON.stringify(await asyncRun.boardBodyAsync());
  assert.equal(actual, expected, "the two build paths must produce the same bytes");
  // Key order is in those bytes, and it is what a parts assembly reuses across generations: the same list, step for
  // step, is what makes the equality above hold for a reason.
  assert.deepEqual(asyncRun.calls.steps, sync.calls.steps);
  assert.deepEqual(asyncRun.calls.steps, ["overlays", "slices", "last"]);
});

test("the async board build hands the loop back once per step", async () => {
  const run = fixture();
  await run.boardBodyAsync();
  // Three steps plus the one after each of them: a step that never yields is a hold, and this is the assertion that
  // fails when the yield is dropped from the loop.
  assert.ok(run.yields.count >= 3, `expected at least one turn per step, got ${run.yields.count}`);
  assert.ok(run.notes.includes("board construction"), "the phase must keep its name so the ledger stays readable");
  assert.equal(run.notes.filter((n) => n.startsWith("board step ")).length, 3, "every step names itself");
});

test("the board cache builds asynchronously, and still has a synchronous build for a caller that cannot await", () => {
  const cache = source.slice(source.indexOf("const boardCache = createSnapshotCache({"), source.indexOf("\n});", source.indexOf("const boardCache = createSnapshotCache({")));
  assert.match(cache, /build: \(\) => syncTiming\.measure\("board construction", boardSnapshot\)/);
  assert.match(cache, /buildAsync: boardBodyAsync/);
});
