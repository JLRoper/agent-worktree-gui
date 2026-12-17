// The rule that lets both parent books FORGET (queue row 1161).
//
// The two stores - the cut book (~/.wag/state/branch-parents.json, `tree:<path>` / `tag:<hex>`) and the parent book
// (~/.wag/state/parents.json, `project::branch`) - grew for ever: nothing removed a record when its tree was removed
// and its branch deleted. This file pins the one rule that decides what is dead, on facts handed in, with no git and
// no repo:
//   1. nothing stands for it   - its tree is not in `git worktree list` AND its branch is not in `git branch`;
//   2. it landed and nobody holds it - its branch's PR reads MERGED and no live run holds its tree;
//   3. a parent survives its KEPT children, transitively, so a child never loses the branch it lands into;
//   4. a read that failed (null) prunes NOTHING: a broken subprocess is not an empty fleet.
import assert from "node:assert/strict";
import test from "node:test";

import { deadBookRecords } from "../lib/parent-book-prune.js";

const worked = (path) => path.replace(/\\/g, "/");
const rec = (key, branch, tree, parent = null) => ({ key, branch, tree: worked(tree), parent });

test("a record with neither a tree in git nor a branch in git is dropped, and it says which fact was missing", () => {
  const out = deadBookRecords({
    records: [rec("tree:c:/p/.worktrees/gone", "gone", "C:/p/.worktrees/gone")],
    worktrees: ["C:/p", "C:/p/.worktrees/live"],
    branches: ["main", "live"],
  });
  assert.equal(out.drop.length, 1);
  assert.equal(out.drop[0].key, "tree:c:/p/.worktrees/gone");
  assert.match(out.drop[0].why, /not in `git worktree list` and its branch is not in `git branch`/);
  assert.equal(out.refused, "");
});

test("a record whose tree git still lists is kept", () => {
  const out = deadBookRecords({
    records: [rec("tree:c:/p/.worktrees/live", "live", "C:/p/.worktrees/live")],
    worktrees: ["C:/p/.worktrees/live"],
    branches: ["main"],
  });
  assert.deepEqual(out.drop, []);
  assert.equal(out.keep[0].why, "its tree is in `git worktree list`");
});

test("a record whose branch git still has is kept - a branch deleted from the tree list is not a dead record", () => {
  const out = deadBookRecords({
    records: [rec("tree:c:/p/.worktrees/old", "kept-branch", "C:/p/.worktrees/old")],
    worktrees: ["C:/p"],
    branches: ["main", "kept-branch"],
  });
  assert.deepEqual(out.drop, []);
  assert.equal(out.keep[0].why, "its branch is in `git branch`");
});

test("a landed truth: a merged branch no live run holds is dropped even though the branch still exists", () => {
  const out = deadBookRecords({
    records: [rec("tag:abc123", "20260101_x_abc123", "C:/p/.worktrees/20260101_x_abc123")],
    worktrees: ["C:/p/.worktrees/20260101_x_abc123"],
    branches: ["main", "20260101_x_abc123"],
    merged: ["20260101_x_abc123"],
  });
  assert.equal(out.drop.length, 1);
  assert.match(out.drop[0].why, /PR reads MERGED and no live run holds its tree/);
});

test("the same merged record survives while a live run holds its tree", () => {
  const out = deadBookRecords({
    records: [rec("tag:abc123", "20260101_x_abc123", "C:/p/.worktrees/20260101_x_abc123")],
    worktrees: ["C:/p/.worktrees/20260101_x_abc123"],
    branches: ["main", "20260101_x_abc123"],
    merged: ["20260101_x_abc123"],
    live: ["C:/p/.worktrees/20260101_x_abc123"],
  });
  assert.deepEqual(out.drop, []);
  assert.equal(out.keep[0].why, "a live run holds its tree");
});

test("a parent survives a kept child, and so does its own parent: the closure runs to the top of the chain", () => {
  // C is kept (its branch is in git); B and A look dead - no tree, no branch - but C lands into B and B was cut from A.
  const out = deadBookRecords({
    records: [
      rec("tree:c:/p/.worktrees/a", "a-branch", "C:/p/.worktrees/a", "main"),
      rec("tree:c:/p/.worktrees/b", "b-branch", "C:/p/.worktrees/b", "a-branch"),
      rec("tree:c:/p/.worktrees/c", "c-branch", "C:/p/.worktrees/c", "b-branch"),
    ],
    worktrees: ["C:/p"],
    branches: ["main", "c-branch"],
  });
  assert.deepEqual(out.drop, []);
  const why = new Map(out.keep.map((row) => [row.branch, row.why]));
  assert.equal(why.get("c-branch"), "its branch is in `git branch`");
  assert.equal(why.get("b-branch"), "a kept record names it as its parent");
  assert.equal(why.get("a-branch"), "a kept record names it as its parent");
});

test("a parent is NOT kept by a child that is dropped in the same pass", () => {
  // Both look dead; D names E as its parent but D dies too, so E has nothing keeping it.
  const out = deadBookRecords({
    records: [
      rec("tree:c:/p/.worktrees/e", "e-branch", "C:/p/.worktrees/e", "main"),
      rec("tree:c:/p/.worktrees/d", "d-branch", "C:/p/.worktrees/d", "e-branch"),
    ],
    worktrees: ["C:/p"],
    branches: ["main"],
  });
  assert.deepEqual(out.drop.map((row) => row.branch).sort(), ["d-branch", "e-branch"]);
});

test("both key forms of one dead tree go: the tree: record and the tag: record that names the same tree", () => {
  const out = deadBookRecords({
    records: [
      rec("tree:c:/p/.worktrees/tagless", "old-name", "C:/p/.worktrees/tagless"),
      rec("tag:1a2b3c", "old-name-1a2b3c", "C:/p/.worktrees/tagless"),
    ],
    worktrees: ["C:/p"],
    branches: ["main"],
  });
  assert.equal(out.drop.length, 2);
});

test("a tree still on disk keeps the parent book's record even when its branch is gone", () => {
  const out = deadBookRecords({
    records: [rec("p::renamed", "renamed-away", "C:/p/.worktrees/standing")],
    worktrees: ["C:/p"],
    branches: ["main"],
    treeOnDisk: (p) => String(p).endsWith("standing"),
  });
  assert.deepEqual(out.drop, []);
  assert.equal(out.keep[0].why, "its tree still exists on disk");
});

test("fail closed: an unreadable worktree list or branch list drops nothing and says which read failed", () => {
  const records = [rec("tree:c:/p/.worktrees/x", "x", "C:/p/.worktrees/x")];
  const noTrees = deadBookRecords({ records, worktrees: null, branches: ["main"] });
  assert.deepEqual(noTrees.drop, []);
  assert.match(noTrees.refused, /worktree list/);
  assert.match(noTrees.keep[0].why, /not judged/);
  const noBranches = deadBookRecords({ records, worktrees: ["C:/p"], branches: null });
  assert.deepEqual(noBranches.drop, []);
  assert.match(noBranches.refused, /git branch/);
});

test("no merged list at all turns rule 2 off rather than reading as 'nothing merged'", () => {
  const out = deadBookRecords({
    records: [rec("tag:abc123", "landed-abc123", "C:/p/.worktrees/landed")],
    worktrees: ["C:/p/.worktrees/landed"],
    branches: ["main", "landed-abc123"],
    // no `merged`
  });
  assert.deepEqual(out.drop, []);
});
