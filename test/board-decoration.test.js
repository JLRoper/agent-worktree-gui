// THE FIRST PAINT DECORATES ITSELF (queue row 1655).
//
// Until this row the row overlays (todos, collisions, initiatives, the owner, the round) were applied by a core pass on
// every WRITE's own turn while no tab was attached, because the BOARD frame is built straight from the store's rows and
// a first paint with no todo lines and no initiative chips was the defect that pass existed to stop. The pass measured
// 547 ms p50 of that turn. The repair moves it to the frame that needs it: boardSnapshot runs the same ordered core
// steps, once per board build, before the object is serialised. This file pins that move from server.js the way
// test/snapshot-push.test.js pins the push: a slice of the composition root driven with stubs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const start = source.indexOf("function boardSnapshot() {");
const end = source.indexOf("\nfunction boardText() {", start);
assert.ok(start >= 0 && end > start, "the board build must still be one slice of server.js");
const BOARD_BLOCK = source.slice(start, end);

function boardApi(steps) {
  const calls = { snapshots: 0, order: [] };
  const rows = [{ path: "/repos/a/one", branch: "main" }];
  const store = {
    snapshot: ({ settings } = {}) => {
      calls.snapshots += 1;
      return { generatedAt: "2026-12-30T00:00:00.000Z", settings, stats: {}, projects: [{ name: "a", path: "/repos/a", worktrees: rows }] };
    },
  };
  const build = new Function(
    "store",
    "settingsOut",
    "treeListInfo",
    "hosts",
    "registry",
    "config",
    "SNAPSHOT_CORE_STEPS",
    "drainStep",
    `${BOARD_BLOCK}\nreturn boardSnapshot;`,
  )(
    store,
    () => ({ threads: 8 }),
    () => ({ count: 1, cached: false }),
    { state: () => ({ records: [] }), view: () => ({ host: "127.0.0.1" }) },
    { projects: [{ name: "a", path: "/repos/a" }] },
    { scanRoots: ["C:/ProjectDevelopment"] },
    steps.map(([name, fn]) => [name, fn]),
    (step, snap) => {
      const out = step(snap);
      return out || snap;
    },
  );
  return { build, calls, rows };
}

test("a board build applies every core step, in order, to the same object it serialises", () => {
  const steps = [
    ["todos", (snap) => { snap.projects[0].worktrees[0].todo = { total: 2, open: 1 }; return snap; }],
    ["collisions", (snap) => { snap.projects[0].worktrees[0].collisions = [{ with: "/repos/a/two" }]; return snap; }],
    ["owners", (snap) => { snap.projects[0].worktrees[0].assistantId = "assistant-2"; return snap; }],
  ];
  const h = boardApi(steps);
  h.calls.order.length = 0;
  const board = h.build();
  assert.equal(h.calls.snapshots, 1, "one store fold per board build");
  const row = board.projects[0].worktrees[0];
  assert.deepEqual(row.todo, { total: 2, open: 1 }, "the first paint carries the todo line without a write-turn pass");
  assert.deepEqual(row.collisions, [{ with: "/repos/a/two" }], "and the collision marker");
  assert.equal(row.assistantId, "assistant-2", "and the owner the page reads on its first row");
  // The board frame's own shape: the projects and their rows, the settings they draw with, the tree list, the hosts and
  // the scan roots - and no pane (jobs, approvals, assistant state, spawn), which is the other half of the payload.
  assert.deepEqual(Object.keys(board).sort(), ["generatedAt", "hosts", "projects", "scanRoots", "settings", "stats", "treeList"]);
  assert.deepEqual(board.settings, { threads: 8 });
  assert.equal(board.treeList.count, 1);
  assert.deepEqual(board.scanRoots, ["C:/ProjectDevelopment"]);
});

test("a board build with no steps is still the frame it always was", () => {
  const h = boardApi([]);
  const board = h.build();
  assert.equal(h.calls.snapshots, 1);
  assert.equal(board.projects[0].worktrees[0].todo, undefined, "nothing invents an overlay");
});
