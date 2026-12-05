// THE INITIATIVES' COUNTERS (row 975, Phase 0 / R6 and R10): the six numbers GET /api/stats reports and the tree half
// the Initiatives tab's head draws, computed by one module so the two reads cannot disagree.
//
// WHAT IS PINNED HERE.
//   1. The tree half: trees, attached, unfiled, over rows and the same normalised index the server's overlay reads.
//   2. The row half: rows, rows naming a tree, rows whose tree is filed, rows naming a wave - and a row whose tree
//      nobody holds counts in neither filed nor waved by accident.
//   3. One composition: `initiativeCounts` carries both halves, which is the exact shape /api/stats answers.
//   4. The path rule: a Windows path and its forward-slash twin are one tree, because both sides go through
//      `normTreePath` - the normaliser server.js `withInitiatives` uses.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Initiatives, normTreePath } from "../lib/initiatives.js";
import { boardCounts, initiativeCounts, queueCounts, treeIsFiled } from "../lib/initiative-stats.js";

const dir = mkdtempSync(path.join(tmpdir(), "wag-initiative-stats-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const TREE_A = "C:/ProjectDevelopment/one/.worktrees/filed";
const TREE_B = "C:/ProjectDevelopment/one/.worktrees/unfiled";

// A real store, because the index's archived rule is half of what "filed" means here.
function storeWith({ trees = [TREE_A] } = {}) {
  const initiatives = new Initiatives({ file: path.join(dir, `initiatives-${Math.random().toString(36).slice(2)}.json`), log: () => {} });
  const made = initiatives.create({ title: "a piece of work", by: "reader" });
  assert.equal(made.ok, true, made.error);
  for (const tree of trees) {
    const moved = initiatives.move({ tree, initiative: made.initiative.id, action: "add", by: "reader" });
    assert.equal(moved.ok, true, moved.error);
  }
  return { initiatives, id: made.initiative.id };
}

test("the tree half counts board rows, the filed ones, and the rest", () => {
  const { initiatives } = storeWith();
  const counts = boardCounts({ rows: [{ path: TREE_A }, { path: TREE_B }], index: initiatives.index() });
  assert.deepEqual(counts, { trees: 2, attached: 1, unfiled: 1 });
  assert.equal(boardCounts({ rows: [], index: initiatives.index() }).unfiled, 0, "an empty board is zero, never a negative");
});

test("an archived initiative is not a filing: its tree counts as unfiled again", () => {
  const { initiatives, id } = storeWith();
  assert.equal(treeIsFiled(initiatives.index(), TREE_A), true);
  const archived = initiatives.archive({ id, by: "reader" });
  assert.equal(archived.ok, true, archived.error);
  const counts = boardCounts({ rows: [{ path: TREE_A }], index: initiatives.index() });
  assert.deepEqual(counts, { trees: 1, attached: 0, unfiled: 1 }, "the chart draws no chip for an archived initiative, so the count agrees");
});

test("the path rule: a backslash spelling and its forward-slash twin are one tree", () => {
  const { initiatives } = storeWith();
  const windows = TREE_A.replace(/\//g, "\\");
  assert.notEqual(windows, TREE_A);
  assert.equal(normTreePath(windows), normTreePath(TREE_A));
  assert.deepEqual(boardCounts({ rows: [{ path: windows }], index: initiatives.index() }), { trees: 1, attached: 1, unfiled: 0 });
});

test("the row half: with a tree, on a filed tree, and naming a wave are three separate questions", () => {
  const { initiatives } = storeWith();
  const tasks = [
    { id: 1, worktree: TREE_A, waveId: "wave_01" }, // filed, waved
    { id: 2, worktree: TREE_B }, // tree, not filed, not waved
    { id: 3, worktree: "", waveId: "" }, // no tree
    { id: 4, worktree: TREE_A.replace(/\//g, "\\"), waveId: "wave_02" }, // filed through the other spelling
  ];
  assert.deepEqual(queueCounts({ tasks, index: initiatives.index() }), { rows: 4, rowsWithTree: 3, rowsFiled: 2, rowsWaved: 2 });
  assert.deepEqual(queueCounts({ tasks: [], index: initiatives.index() }), { rows: 0, rowsWithTree: 0, rowsFiled: 0, rowsWaved: 0 });
});

test("the composition is the document /api/stats answers: both halves, one call", () => {
  const { initiatives } = storeWith();
  const counts = initiativeCounts({
    rows: [{ path: TREE_A }, { path: TREE_B }],
    index: initiatives.index(),
    tasks: [{ id: 1, worktree: TREE_A, waveId: "wave_01" }, { id: 2, worktree: TREE_B }],
  });
  assert.deepEqual(counts, { trees: 2, attached: 1, unfiled: 1, rows: 2, rowsWithTree: 2, rowsFiled: 1, rowsWaved: 1 });
});
