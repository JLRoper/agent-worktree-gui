// WHICH FAILURE A CUT MET: a rule that said no, or a disk that would not make the tree.
//
// MEASURED 2026-12-02 (run ee9a73e0). A cut the panel's own kind rule refused - "an implementation tree cannot
// stand at the repository root (main)" - was reported as:
//
//   could not create a worktree in <repo>: an implementation tree cannot stand at the repository root (main) - it is
//   landing work, so it must be cut from the branch it merges into
//
// Nothing had been created and nothing was left half-cut, but the prefix sent the reader at filesystem causes: stale
// worktree entries, a branch checked out in two trees, Windows path length. All three were ruled out the same minute
// (prune printed nothing, 88 trees registered with none missing, no duplicate checkout, longest path 106 characters).
// The refusal sentence that named the fix was buried behind a claim that the filesystem had failed.
//
// THE TWO FAILURES ARE NOW WORDED APART, IN ONE PLACE:
//
//   policy      a rule refused the cut before anything existed. The line is `refused, no tree cut: <sentence>`, and
//               the sentence is the refusal's own, with the remedy it already carries. `errorKind: "refused"` goes on
//               the job record and on the queue row's cut receipt, so a reader can tell the two without the transcript.
//   filesystem  git or the disk failed while the tree was being made. The line keeps the wording it had -
//               `could not create a worktree in <repo>: <git's error>` - because that is exactly what happened and the
//               error names the path git could not make.
//
// THE LIST IS THE PANEL'S OWN REFUSALS, never a guess from the words. A code that is not on it is NOT a refusal: an
// error with no code (a git exit, an ENOENT, a permission failure) is a fault in the cut and keeps the filesystem
// wording. That default is deliberate - reading a disk failure as policy would bury the one fact a repair needs, the
// same mistake this module exists to stop in the other direction.
//
// The codes come from the modules that refuse: lib/branch-kind.js (the kind rules), lib/assistant.js (a row
// whose kind disagrees with the line), lib/spawn-check.js (a tree too far behind its base to take a new worker), the
// campaign rule (one campaign, one project) and the turnover container's own two answers (already landed, policy
// refused). A DIRTY tree is not on this list: it is a warning the SPAWN proceeds through (queue row 989).
export const REFUSED_PREFIX = "refused, no tree cut: ";
export const WORKTREE_PREFIX = "could not create a worktree in ";

// What the job record and the queue row's cut receipt carry, so a reader (and a later repair) tells the two apart
// without parsing the sentence.
export const ERROR_KIND_REFUSED = "refused";
export const ERROR_KIND_WORKTREE = "worktree";

// Every code that means "a rule refused this cut". One list, read by `isPolicyCutRefusal`; a refusal that gains a
// code elsewhere is added HERE rather than compared by hand at each surface.
export const POLICY_REFUSAL_CODES = Object.freeze([
  // lib/branch-kind.js `planCut` - no KIND, a word that is not one, and the one refused shape; and the child route's
  // own answer that a child is never the turnover container.
  "kind-missing",
  "kind-unknown",
  "implementation-at-root",
  "turnover-child",
  // lib/spawn-check.js `rootTreeRefusal`, thrown by lib/features/spawn.js for an implementation SPAWN whose resolved
  // tree IS the project's own checkout (queue row 1799). It is a rule refusing the line, so it is a refusal: nothing
  // is cut and nothing failed on disk.
  "implementation-in-root",
  // lib/assistant.js `startSpawn` - a queue row that states one kind and a line that states another.
  "kind-mismatch",
  // lib/features/spawn.js - a SPAWN IN that states a kind the standing tree was not cut with (queue row 1101). It
  // was a bare Error, so the line was journalled `spawn-failed` and the command audit then called it applied on the
  // tree's own finished run.
  "kind-tree",
  // lib/assistant.js `startSpawn` - a line that names two different rows (#12 and `ROW 34`); a line answers one.
  "row-two-ids",
  // lib/jobs.js `create` - a tree a live run holds, and a tree too far behind its base to take a new worker. The
  // dirty-tree answer is NOT a refusal any more (queue row 989): it is `allowed: true`, so it is not on this list.
  "tree_busy",
  "tree_unfit",
  "tree_stale",
  // lib/jobs.js `makeWorktree` - one campaign, one project.
  "campaign-owned",
  // lib/jobs.js `makeWorktree` - the turnover container's own two answers.
  "turnover-policy",
  "turnover-landed",
  // lib/jobs.js `makeWorktree` - the project said "ask if no local turnover branch exists", and none did.
  "turnover-base",
  // lib/jobs.js `namedStartRefOf` - a SPAWN FROM ref that names a commit, or names nothing in the repo.
  "from-commit",
  "from-missing",
]);

/** The code a refusal is classified by: the specific reason when one rides beside the error, else its own code. */
export function cutErrorCode(e) {
  return String((e && (e.reasonCode || e.code)) || "").trim() || null;
}

/** Is this error a rule refusing the cut, rather than the filesystem failing to make it? */
export function isPolicyCutRefusal(e) {
  if (!e) return false;
  if (String(e.errorKind || "").trim() === ERROR_KIND_REFUSED) return true;
  // BOTH codes are read: `tree_busy` rides with a reason code of its own (`tree_live_run`, `tree_reissue`), and a
  // caller that marked neither the wrapper nor the reason still means the refusal its wrapper names.
  return [e.code, e.reasonCode]
    .map((c) => String(c || "").trim())
    .some((c) => Boolean(c) && POLICY_REFUSAL_CODES.includes(c));
}

/**
 * The refusal sentence as a failure line: the refusal's own words, marked as a refusal and as having cut nothing.
 * Idempotent, because a sentence that already carries the marker is never given a second one.
 */
export function refusedLine(sentence) {
  const said = String(sentence ?? "").replace(/\s+/g, " ").trim();
  if (!said) return REFUSED_PREFIX.replace(/ $/, "");
  if (said.startsWith(REFUSED_PREFIX.replace(/ $/, ""))) return said;
  return `${REFUSED_PREFIX}${said}`;
}

/**
 * How a failed cut is recorded and shown. ONE answer for both kinds of failure, so the job store, the queue row's cut
 * receipt and the card cannot word the same event three ways.
 * @returns {{errorKind:string, errorCode:string|null, error:string}}
 */
export function cutFailure(cwd, e) {
  const code = cutErrorCode(e);
  if (isPolicyCutRefusal(e)) {
    return { errorKind: ERROR_KIND_REFUSED, errorCode: code, error: refusedLine((e && e.message) || e) };
  }
  const said = String((e && e.message) || e || "").trim();
  return { errorKind: ERROR_KIND_WORKTREE, errorCode: code, error: `${WORKTREE_PREFIX}${cwd}: ${said}` };
}
