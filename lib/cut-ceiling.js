// A CUT'S OWN CEILINGS, stated once, and the sentence a cut uses when it gives up (queue row 1468).
//
// WHAT THIS ANSWERS. Row 1455 measured a panel cut end to end (docs/reports/slow-cut-90s-2026-12-23.html, with the
// instrument in tools/measure-cut-phases.mjs): on a free box a whole cut is 8.1 to 8.9 s, and the checkout inside
// `git worktree add` owns 3.2 to 4.3 s of it, writing 3,999 files and 227.6 MB. With 32 fast scans beside it - four
// times the panel's own pool - the same cut is 44.5 s and the checkout 11.3 s. The three cuts that died at the old
// 90 s ceiling had spent 25 s on a fresh-base fetch that timed out and then the whole 90 s on the checkout, in
// minutes the panel's own log records an 18.8 s event-loop stall at 2% CPU.
//
// WHAT WAS WRONG WITH THE 90 s. It was one private number repeated at three call sites (lib/jobs.js `makeWorktree`,
// lib/jobs.js `cutTurnoverTreeFor`, lib/child-worktree.js `cutChildWorktree`); it was nobody's decision, because the
// supervisor's ceiling for ANY git child is 120 s (lib/child-tree.js HELPER_LIMITS), so 90 s was only the caller's
// habit; and when it fired the error read `git -C ... timed out after 90s - its process tree was killed`, which names
// the COMMAND and not the phase. A reader could not tell a starved checkout from a dead network.
//
// THE CEILINGS, and where each number comes from. They are a SHARE of the cut's 90 s, not three independent limits,
// so the worst case is the number a reader already knows:
//
//   fetch     25,000 ms  lib/fresh-base.js bounds its own fetch here (measured 1.3 to 1.8 s healthy, and all three
//                        failed cuts spent the whole bound before going on to the checkout). Kept as it is: a fetch
//                        that cannot answer cuts from the base the checkout already has, and a shorter bound would
//                        refuse more often for no gain.
//   checkout  45,000 ms  3 to 4x the heaviest checkout the instrument reproduces: 11.3 s at 32 scans (2026-12-22's
//                        report) and 14.9 s at 8 scans on a loaded box (this row's own run). This is a STARVATION
//                        ceiling, not a budget: no healthy cut ever sees it, and it halves the time a starved cut
//                        takes to fail.
//   reads     20,000 ms  the 13 git reads before the checkout: 1.7 s healthy, 14.7 s at 32 scans.
//   ---------------------------------------------------------------------------------------------------------------
//   cut       90,000 ms  the three shares together - the cut's worst case, unchanged from the number it had.
//
// A CUT THAT DIES AT THE CHECKOUT IS CLEANED, NOT RETRIED INSIDE ITSELF. The box that starved the first 45 s would
// starve a second attempt too, and the retry the reader needs is the panel's own (a second SPAWN, a second press) -
// which only works if nothing was left behind, so the same catch that builds this sentence calls
// lib/worktree-remove.js `discardHalfCutTree` first.

/** The fresh-base fetch's ceiling: lib/fresh-base.js's own bound, named here so a cut's shares are readable in one place. */
export const FETCH_CEILING_MS = 25_000;
/** The checkout's ceiling: `git worktree add`, 4x the heaviest one the instrument reproduces. */
export const CHECKOUT_CEILING_MS = 45_000;
/** The reads' share: the 13 git reads a cut makes before the checkout. */
export const READS_CEILING_MS = 20_000;
/** The cut's own ceiling: what the three shares add up to. A cut cannot spend more than this on them. */
export const CUT_CEILING_MS = FETCH_CEILING_MS + CHECKOUT_CEILING_MS + READS_CEILING_MS;

/** The phase names, as the panel says them, so the sentence and the report can never drift apart. */
export const CUT_PHASE_LABELS = {
  fetch: "the fresh-base fetch",
  reads: "the git reads before the checkout",
  checkout: "the checkout (git worktree add)",
  record: "the cut's own record",
};

/** A number of milliseconds as the reader sees it: `45,000 ms`. */
export const msText = (n) => `${Math.round(Number(n) || 0).toLocaleString("en-US")} ms`;

/**
 * Is this the supervisor's own deadline killing a child, rather than git refusing?
 *
 * lib/child-tree.js's `timeoutError` is the one error this file is about (`<label> timed out after 45s - its process
 * tree was killed`), and lib/fresh-base.js reports a timeout as `Command failed: git ...` with ETIMEDOUT or a killed
 * signal. Anything else - `fatal: a branch named ... already exists` - is git's own answer about a real repository
 * state, and it must keep git's words rather than be dressed as a ceiling.
 */
export function timedOut(error) {
  const text = String((error && (error.message || error)) || "");
  if (/timed out after/i.test(text)) return true;
  const code = String((error && (error.code || "")) || "");
  if (code === "ETIMEDOUT") return true;
  return Boolean(error && (error.killed === true || error.signal === "SIGTERM" || error.signal === "SIGKILL"));
}

/**
 * The facts and the sentence for a checkout that gave up at its ceiling.
 *
 * `spent` is what the phases before it used, as milliseconds; only the fetch is known to the cut today (`fetchMs`),
 * and the sentence says "not run" when it did not run at all. `cleanup` is the answer from
 * lib/worktree-remove.js `discardHalfCutTree`, so the sentence can say whether anything was left behind - a cut that
 * dies and leaves a 0-commit tree is the half of this row that made the row necessary.
 */
export function checkoutCeilingFailure({ elapsed = 0, spent = {}, ceiling = CHECKOUT_CEILING_MS, cleanup = null } = {}) {
  const fetchSpent = Number(spent && spent.fetchMs);
  const fetchLine =
    Number.isFinite(fetchSpent) && fetchSpent > 0
      ? `the fetch before it spent ${msText(fetchSpent)} of its ${msText(FETCH_CEILING_MS)} ceiling`
      : "the fetch before it did not run";
  const where =
    cleanup && cleanup.ok === true && cleanup.anything === false
      ? "nothing had been made yet, so nothing was left behind"
      : cleanup && typeof cleanup.sentence === "string" && cleanup.sentence
        ? cleanup.sentence
        : "what it left behind could not be checked";
  const sentence = (text) => (text ? `${String(text)[0].toUpperCase()}${String(text).slice(1)}` : text);
  const message =
    `the checkout (git worktree add) gave up after ${msText(elapsed)} at its ${msText(ceiling)} ceiling, so this cut died in the CHECKOUT phase - ` +
    `not in the fetch and not in the reads: ${fetchLine}, and the reads are ${msText(READS_CEILING_MS)} of the cut's ${msText(CUT_CEILING_MS)}. ` +
    `The ceiling is three to four times the heaviest checkout this host has measured under the panel's own scan load (node tools/measure-cut-phases.mjs), so this was a box that stopped scheduling, not a slow cut. ` +
    `${sentence(where)}.`;
  return {
    message,
    facts: {
      phase: "checkout",
      phrase: "the CHECKOUT phase",
      elapsedMs: Math.round(Number(elapsed) || 0),
      ceilingMs: Math.round(Number(ceiling) || 0),
      budgetMs: CUT_CEILING_MS,
      spentFetchMs: Number.isFinite(fetchSpent) ? Math.round(fetchSpent) : null,
      cleanup: cleanup
        ? { ok: cleanup.ok === true, removedBranch: Boolean(cleanup.removedBranch), stillStanding: cleanup.stillStanding === true, error: cleanup.error || "" }
        : null,
    },
  };
}

/**
 * The error a cut throws: the ceiling sentence for a timeout, git's own words for anything else.
 *
 * Callers use it in one line of a catch so the three cut sites word a starved box the same way, and a `fatal:` from
 * git is never rewritten into a claim about the machine.
 */
export function cutCeilingError(error, args = {}) {
  if (!timedOut(error)) return error;
  const failure = checkoutCeilingFailure(args);
  return Object.assign(new Error(failure.message), { code: "cut-checkout-ceiling", cause: error, ...failure.facts });
}
