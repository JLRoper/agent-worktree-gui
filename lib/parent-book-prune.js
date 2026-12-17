// THE TWO BOOKS FORGET WHAT IS DEAD.
//
// Two stores remember where a tree was cut from, and until now neither ever forgot anything:
//
//   lib/jobs.js      the CUT BOOK     ~/.wag/state/branch-parents.json, keyed `tree:<path>` / `tag:<hex>`,
//                                     capped at 500 by its own writer, written at every cut
//   lib/parents.js   the PARENT BOOK  ~/.wag/state/parents.json, keyed `<project>::<branch>`, UNCAPPED,
//                                     rewritten by its own `refresh()` on the panel's slow clock (`warmParents`)
//
// Both are a lookup for the trees that stand NOW, not a history: `saveParents` says so in its own comment ("this is
// a lookup table for live trees, not a history") and spends the cap on the newest 500 records - so every dead record
// above that line evicts a live one. Measured for agent-worktree-gui on 2026-12-17: the cut book held 182 turnover
// records, 138 with neither a tree on disk nor a branch in git, 6 with only the branch (5 merged), 37 with a tree
// (28 merged); the parent book held 1,845 records for the same project against 152 local branches.
//
// TWO FACTS MAKE A RECORD DEAD, and both are read from git (or from the board's own PR read), never guessed:
//
//   1. NOTHING STANDS FOR IT - its tree is not in `git worktree list` AND its branch is not in `git branch`. The tree
//      was removed and the branch was deleted after its PR merged; no row can be drawn from either.
//   2. IT LANDED AND NOBODY HOLDS IT - its branch's PR reads MERGED and no live run holds its tree. The work is in
//      main, the tree is a leftover the cleanup owns, and the record only keeps a landed row attached to a parent it
//      can never roll into again.
//
// A PARENT SURVIVES ITS KEPT CHILDREN, transitively: a record whose branch another KEPT record names as its `parent`
// is kept even when it looks dead, because that is the branch the child lands into (lib/worktrees.js
// `releaseWorktree` measures a merge against it). The closure repeats until nothing moves, so a chain of three
// generations survives as long as its youngest member does.
//
// FAIL CLOSED. A git read that did not answer is not evidence that a tree is gone: `worktrees` or `branches` given
// as null refuses the whole pass, and an absent `merged` list (no PR read) simply turns rule 2 off. Deleting a live
// record because a subprocess failed is worse than carrying a dead one for another pass.
//
// BOTH KEY FORMS, FOR THE SCRIBE THAT WRITES THEM. The cut book can hold two records for one tree - `tree:<path>`
// from before the tag rule and `tag:<hex>` after it (`lib/jobs.js` `treeParentKey` prefers the tag now) - so the
// caller hands in every key form it believes belongs to the project, and this rule answers per record: whatever it
// drops, it drops by the record's own key.
//
// The `treeOnDisk` predicate is the one difference between the two books: the CUT BOOK treats a leftover folder as
// nothing (git no longer registers it, so no row can stand on it), while the PARENT BOOK keeps a record whose tree
// still exists on disk even when its branch is gone - a tree whose branch was renamed is not a tree that went away.

const lower = (value) => String(value ?? "").trim().toLowerCase();
const normPath = (value) => String(value ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/**
 * Judge one project's records against the facts that are true now.
 *
 * @param records  `[{ key, branch, tree?, path?, parent }]` - `key` is the book's own key for the record; `tree`
 *                 is its tree path (`path` is accepted for lib/parents.js records, which call it that).
 * @param worktrees array of the paths `git worktree list` answered; `null` = the read failed, and NOTHING is judged.
 * @param branches  array of the local branch names `git branch` answered; `null` = the read failed, nothing is judged.
 * @param merged    array of branch names whose PR reads MERGED; absent/empty turns rule 2 off (a PR read that did not
 *                  answer must not read as "nothing merged").
 * @param live      array of tree paths a live run holds. Rule 2 never touches one of those.
 * @param treeOnDisk `(path) => boolean`, asked only when rule 1's two facts are both missing. Default: nothing is on
 *                  disk - the cut book's own view.
 * @returns `{ drop, keep, refused }` - `drop` and `keep` are `{ key, branch, tree, why }`, in the input's order.
 *          `refused` is the sentence that stopped the pass (and `drop` is empty in that case).
 */
export function deadBookRecords({ records = [], worktrees = null, branches = null, merged = [], live = [], treeOnDisk = () => false } = {}) {
  const all = Array.isArray(records) ? records.filter((rec) => rec && rec.key) : [];
  if (!Array.isArray(worktrees)) {
    return { drop: [], keep: all.map((rec) => { const v = verdictOf(rec); return { ...v, why: "not judged: `git worktree list` did not answer, and a failed read is not a missing tree" }; }), refused: "`git worktree list` did not answer" };
  }
  if (!Array.isArray(branches)) {
    return { drop: [], keep: all.map((rec) => { const v = verdictOf(rec); return { ...v, why: "not judged: `git branch` did not answer, and a failed read is not a deleted branch" }; }), refused: "`git branch` did not answer" };
  }
  const treeSet = new Set(worktrees.map(normPath).filter(Boolean));
  const branchSet = new Set(branches.map(lower).filter(Boolean));
  const mergedSet = new Set((Array.isArray(merged) ? merged : []).map(lower).filter(Boolean));
  const liveSet = new Set((Array.isArray(live) ? live : []).map(normPath).filter(Boolean));

  const state = new Map(); // key -> { why } when dead, absent when kept
  for (const rec of all) {
    const tree = normPath(rec.tree ?? rec.path);
    const branch = lower(rec.branch);
    const stands = Boolean(tree) && treeSet.has(tree);
    const exists = Boolean(branch) && branchSet.has(branch);
    if (!stands && !exists && !(tree && treeOnDisk(rec.tree ?? rec.path))) {
      state.set(rec.key, "its tree is not in `git worktree list` and its branch is not in `git branch`");
      continue;
    }
    if (exists && mergedSet.has(branch) && !(tree && liveSet.has(tree))) {
      state.set(rec.key, "its branch's PR reads MERGED and no live run holds its tree");
    }
  }

  // THE PARENT CLOSURE: whatever is still kept names the parents that must survive, and a resurrected parent can
  // itself be named by a record that was about to be dropped - so this repeats until a round changes nothing.
  const byKey = new Map(all.map((rec) => [rec.key, rec]));
  for (let moved = true; moved; ) {
    moved = false;
    const named = new Set();
    for (const rec of all) {
      if (state.has(rec.key)) continue;
      const parent = lower(rec.parent);
      if (parent) named.add(parent);
    }
    for (const key of [...state.keys()]) {
      const branch = lower(byKey.get(key)?.branch);
      if (branch && named.has(branch)) {
        state.delete(key);
        moved = true;
      }
    }
  }

  const named = namedParents(all, state);
  const drop = [];
  const keep = [];
  for (const rec of all) {
    const v = verdictOf(rec);
    const why = state.get(rec.key);
    if (why) drop.push({ ...v, why });
    else keep.push({ ...v, why: keepWhy(rec, { treeSet, branchSet, mergedSet, liveSet, treeOnDisk, named }) });
  }
  return { drop, keep, refused: "" };
}

function verdictOf(rec) {
  return { key: rec.key, branch: rec.branch || null, tree: rec.tree || rec.path || null };
}

// The branches every KEPT record names as its parent, read once for the keep sentence.
function namedParents(records, dead) {
  const out = new Set();
  for (const rec of records) {
    if (dead.has(rec.key)) continue;
    const parent = lower(rec.parent);
    if (parent) out.add(parent);
  }
  return out;
}

// WHY THIS RECORD IS KEPT, in the order the facts are trusted. The sentence is what the report page prints beside
// every kept row, so it names the fact and not a verdict ("kept" alone says nothing a reader can check).
function keepWhy(rec, { treeSet, branchSet, mergedSet, liveSet, treeOnDisk, named }) {
  const tree = normPath(rec.tree ?? rec.path);
  const branch = lower(rec.branch);
  if (tree && liveSet.has(tree)) return "a live run holds its tree";
  if (tree && treeSet.has(tree)) return "its tree is in `git worktree list`";
  if (branch && branchSet.has(branch)) return "its branch is in `git branch`";
  if (tree && treeOnDisk(rec.tree ?? rec.path)) return "its tree still exists on disk";
  if (branch && named.has(branch)) return "a kept record names it as its parent";
  if (branch && mergedSet.has(branch)) return "its PR reads MERGED but this record was not judged";
  return "nothing showed it is dead";
}
