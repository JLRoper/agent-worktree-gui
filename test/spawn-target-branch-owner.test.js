// THE TREE THAT OWNS A BRANCH (queue row 1720): the lookup the lander asks before it re-aligns a pull request's head,
// and the one the cut asks before it starts a run in a tree. Both questions are about ONE listing - a
// `git worktree list --porcelain` answer - so both are answered here, from the text, with no repository and no panel.
//
// Why it has to be exact: this board's own tree names carry one slug in two cases (`wtgui/stampLand-2602f2`), a git ref
// is case-sensitive, and a lookup that folded case would hand the lander a branch that is not the one it is aligning.
import assert from "node:assert/strict";
import test from "node:test";
import { treeOnBranch, worktreeRows } from "../lib/spawn-target.js";

const LISTING = [
  "worktree /srv/proj",
  "HEAD 7b6745bd",
  "branch refs/heads/main",
  "",
  "worktree /srv/proj/.worktrees/20261230_1844_ASSISTANT-3_stampOwner",
  "HEAD 42437a15",
  "branch refs/heads/20261230_1844_ASSISTANT-3_stampOwner",
  "",
  "worktree /srv/proj/.worktrees/stampLand-2602f2",
  "HEAD 17f65935",
  "branch refs/heads/wtgui/stampLand-2602f2",
  "",
  "worktree /srv/proj/.worktrees/pinned",
  "HEAD 1234567",
  "branch refs/heads/wtgui/pinned-abcdef",
  "locked",
  "",
  "worktree /srv/proj/.worktrees/torn-off",
  "HEAD 89abcde",
  "detached",
  "",
].join("\n");

test("a worktree listing is read into one row per checkout, with its branch and its hands-off states", () => {
  const rows = worktreeRows(LISTING);
  assert.equal(rows.length, 5, "every checkout is a row, and a blank line is not");
  assert.deepEqual(rows[0], { path: "/srv/proj", branch: "main", detached: false, locked: false, bare: false });
  assert.equal(rows[1].branch, "20261230_1844_ASSISTANT-3_stampOwner", "the branch is stored short, without refs/heads/");
  assert.equal(rows[2].branch, "wtgui/stampLand-2602f2");
  assert.equal(rows[3].locked, true, "a locked worktree is named as locked");
  assert.equal(rows[4].detached, true, "a detached checkout holds no branch");
  assert.equal(rows[4].branch, null);
  // An empty or absent answer is no rows rather than a crash: a caller with no repository to read says so the same way.
  assert.deepEqual(worktreeRows(""), []);
  assert.deepEqual(worktreeRows(null), []);
});

test("the tree that holds a branch is found by exact name, and the tree asking is never the answer", () => {
  const rows = worktreeRows(LISTING);

  // THE BRANCH IS HELD, exactly once, and the answer names the tree.
  const held = treeOnBranch({ rows, branch: "20261230_1844_ASSISTANT-3_stampOwner" });
  assert.equal(held.path, "/srv/proj/.worktrees/20261230_1844_ASSISTANT-3_stampOwner");
  assert.equal(held.locked, false);

  // A `refs/heads/` prefix is accepted, because a caller may carry the full ref.
  assert.equal(treeOnBranch({ rows, branch: "refs/heads/20261230_1844_ASSISTANT-3_stampOwner" }).path, held.path);

  // CASE IS THE BRANCH: a lookup that folded it would answer for a different ref, so this one must not.
  assert.equal(treeOnBranch({ rows, branch: "wtgui/stampland-2602f2" }), null, "the exact case is the branch");
  assert.equal(treeOnBranch({ rows, branch: "wtgui/stampLand-2602f2" }).path, "/srv/proj/.worktrees/stampLand-2602f2");

  // THE TREE ASKING IS EXCLUDED, whether the path ends in a separator or not.
  assert.equal(treeOnBranch({ rows, branch: "20261230_1844_ASSISTANT-3_stampOwner", exclude: "/srv/proj/.worktrees/20261230_1844_ASSISTANT-3_stampOwner" }), null);
  assert.equal(
    treeOnBranch({ rows, branch: "20261230_1844_ASSISTANT-3_stampOwner", exclude: "/srv/proj/.worktrees/20261230_1844_ASSISTANT-3_stampOwner/" }),
    null,
    "a trailing separator names the same tree",
  );

  // A LOCKED TREE IS STILL THE TREE THAT HOLDS IT - the caller decides what to do about the lock - so the fact travels.
  const locked = treeOnBranch({ rows, branch: "wtgui/pinned-abcdef" });
  assert.equal(locked.path, "/srv/proj/.worktrees/pinned");
  assert.equal(locked.locked, true);

  // NOBODY HOLDS IT, and a detached checkout is not a holder.
  assert.equal(treeOnBranch({ rows, branch: "wtgui/not-here-000000" }), null);
  assert.equal(treeOnBranch({ rows, branch: null }), null);
  assert.equal(treeOnBranch({ rows, branch: "" }), null);
  assert.deepEqual(treeOnBranch({ rows: [] }), null);
});
