// The ONE rule for what a project row's worktree number counts, on the server side.
//
// The rule itself is public/core/worktree-count.js - the page's classic script, which the header draws its capsule
// with - imported here the way lib/collision-book.js imports public/core/collision-history.js: a second copy of the
// predicate is how the board record's `worktreeCount` and the number a reader sees start to disagree. Importing the
// file runs it, and it publishes `wtWorktreeCount` on globalThis; this module re-exports that one object's readings so
// lib/store.js can stamp a project's count without knowing where the rule lives.
import "../public/core/worktree-count.js";

const book = globalThis.wtWorktreeCount;
if (!book || typeof book.isWorktree !== "function") {
  throw new Error("public/core/worktree-count.js did not publish wtWorktreeCount");
}

/** Is this board row a worktree on disk (not a container row, not the orphan group, not a stale row)? */
export const isWorktree = book.isWorktree;

/** How many of a project's rows are worktrees - the number the project row states. */
export const countWorktrees = book.countWorktrees;

/** The count with the rows it leaves out and the sentence a chip carries. */
export const readWorktreeRows = book.read;
