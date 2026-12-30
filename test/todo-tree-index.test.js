// THE FLEET INDEX A PASS RESOLVES ITS ROWS THROUGH (queue row 1655).
//
// `treeFor` asks the trees provider for the whole fleet and walks it on every call, so a caller that resolves every row
// of a board - withTodos - paid the fleet once per row. On the live board that was 744 provider calls, each allocating
// the ~880 trees server.js panelTrees() returns, and it was most of a 587 ms pass. `treeIndex` is the same comparison
// made once. The one property that has to hold is that the index answers EXACTLY what treeFor answers, including the
// rule that keeps a worktree's own path from folding onto its host (row 881), and the one that makes it worth having:
// the provider is asked once for a pass, not once per row.
import assert from "node:assert/strict";
import test from "node:test";
import { buildTreeIndex, TodoLists, treeInIndex } from "../lib/todos.js";

const trees = [
  { project: "p", path: "C:/repos/p", branch: "main" },
  { project: "p", path: "C:/repos/p/.worktrees/one", branch: "feature/one" },
  { project: "q", path: "C:/repos/q", branch: "main" },
  { project: "q", path: "C:/repos/q/lib", branch: "main" },
];

const counter = () => {
  const calls = { trees: 0 };
  const lists = new TodoLists({
    trees: () => {
      calls.trees += 1;
      return trees;
    },
  });
  return { lists, calls };
};

const PATHS = [
  "C:/repos/p",
  "c:/repos/p",
  "C:/repos/p/",
  "C:/repos/p/lib",
  "C:/repos/p/docs/answer.html",
  "C:/repos/p/.worktrees/one",
  "C:/repos/p/.worktrees/one/lib",
  "C:/repos/p/.worktrees/two/lib",
  "C:/repos/q/lib",
  "C:/repos/q",
  "C:/elsewhere/thing",
  "",
];

test("the index answers what treeFor answers, for every spelling in the fleet and out of it", () => {
  const { lists } = counter();
  const index = lists.treeIndex();
  for (const p of PATHS) {
    const viaWalk = lists.treeFor(p);
    const viaIndex = treeInIndex(index, p);
    assert.deepEqual(viaIndex, viaWalk, `different answers for ${JSON.stringify(p)}`);
    assert.equal(lists.keyFor({ project: null, path: p, index }), lists.keyFor({ project: null, path: p }), `different keys for ${JSON.stringify(p)}`);
  }
  // The rule the walk exists for, stated on its own: a worktree path is its own tree, never a directory inside its host.
  assert.equal(treeInIndex(index, "C:/repos/p/.worktrees/two/lib"), null);
  assert.equal(treeInIndex(index, "C:/repos/p/lib").project, "p");
});

test("a pass asks the provider once, however many rows it resolves", () => {
  const { lists, calls } = counter();
  const index = lists.treeIndex();
  const rows = PATHS.filter(Boolean);
  for (const p of rows) lists.forRow("p", p, { index });
  assert.equal(calls.trees, 1, "one fleet read for the pass");
  // ...where the same rows through treeFor pay the provider once per row (twice for a path its exact map misses, because
  // treeAt and the prefix fold each ask for the fleet), which is what the index removes.
  calls.trees = 0;
  for (const p of rows) lists.forRow("p", p);
  assert.ok(calls.trees >= rows.length, `a per-row walk: ${calls.trees} provider reads for ${rows.length} rows`);
});

test("buildTreeIndex keeps the first tree when two spellings are the same path", () => {
  const index = buildTreeIndex([
    { project: "p", path: "C:/repos/p", branch: "main" },
    { project: "p", path: "C:/repos/p/", branch: "duplicate" },
  ]);
  assert.equal(treeInIndex(index, "C:/repos/p").branch, "main", "the first spelling wins, as all.find did");
  assert.equal(index.exact.size, 1);
});
