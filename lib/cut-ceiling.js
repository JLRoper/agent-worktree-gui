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
// THE CEILINGS, and where each number comes from. They are a SHARE of the cut's budget, not three independent limits,
// so the worst case is one number a reader can hold. Since queue row 1786 the budget has TWO SHAPES, because the
// checkout's cost does: 90,000 ms for a full clone, and 160,000 ms for a partial clone (the checkout's share is
// 115,000 ms there; see PARTIAL_CLONE_CHECKOUT_CEILING_MS below for the measurement that sets it).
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
/** The checkout's ceiling for a FULL clone: `git worktree add` writing its files from the local object store. */
export const CHECKOUT_CEILING_MS = 45_000;
/**
 * THE SUPERVISOR'S HARD CAP ON ANY GIT CHILD (lib/child-tree.js HELPER_LIMITS.git), restated here because the partial
 * clone's ceiling is chosen against it: `run()` clamps a caller's timeout to its kind's limit, so a ceiling above this
 * number is silently cut back to it, and the reader would get the supervisor's bare kill instead of the phase sentence.
 */
export const SUPERVISOR_GIT_CEILING_MS = 120_000;
/**
 * THE CHECKOUT'S CEILING FOR A PARTIAL CLONE: `git worktree add` writing its files from a remote that carries a blob
 * filter, so every blob it has not seen is materialised over the network on demand - network work per file, not the
 * local object store.
 *
 * THE MEASUREMENT (queue row 1786, 2026-12-31, hermes-agent: 33,654 files, 326 MB of blobs). A cut there died at the
 * 45,000 ms ceiling after 46,392 ms, twice, leaving two locked half-trees. The third checkout - with every blob of the
 * branch ALREADY cached by those two attempts, so it fetched zero new objects (git's own loose count read 3,555 before
 * and after) - still took 44,370 ms of pure local IO on this host. That is the number this ceiling is chosen
 * against, and it is why the old one could not hold: 45,000 ms left 630 ms of headroom for a checkout that had nothing
 * left to download, so a cold partial clone - the same 44 s plus a blob fetch on top - could never fit.
 *
 * 115,000 ms is 2.59x that measured floor and 2.48x the 46,392 ms that died. It stops 5,000 ms short of the
 * supervisor's cap on purpose: the panel's own phase sentence names the phase, the ceiling and the clone's shape, and
 * it must be what fires rather than a bare `timed out after 120s`.
 */
export const PARTIAL_CLONE_CHECKOUT_CEILING_MS = 115_000;
/** The reads' share: the 13 git reads a cut makes before the checkout. */
export const READS_CEILING_MS = 20_000;
/** The checkout's ceiling for a repo of this shape: the partial clone's number when its remote carries a blob filter. */
export const checkoutCeilingMs = ({ partialClone = false } = {}) => (partialClone === true ? PARTIAL_CLONE_CHECKOUT_CEILING_MS : CHECKOUT_CEILING_MS);
/** What the three shares add up to for a repo of this shape: 90,000 ms for a full clone, 160,000 ms for a partial one. */
export const cutCeilingBudgetMs = ({ partialClone = false } = {}) => FETCH_CEILING_MS + checkoutCeilingMs({ partialClone }) + READS_CEILING_MS;
/** The cut's own ceiling: what the three shares add up to for the shape a cut had before this row (a full clone). */
export const CUT_CEILING_MS = cutCeilingBudgetMs();

/**
 * The blob filter a repo's remotes carry, read from `git config --get-regexp '^remote\..*\.(promisor|partialclonefilter)$'`
 * - or null when the repo is a full clone.
 *
 * A repo cloned with `--filter=blob:none` carries BOTH lines (`remote.origin.promisor true` and
 * `remote.origin.partialclonefilter blob:none`); either one is enough to say the checkout pays per blob, and the filter
 * is named in the sentence so a reader can tell `blob:none` from `blob:limit=...`. This is a LOCAL config read: it is
 * one file, no network, and it is the only fact that decides which ceiling a cut asks the supervisor for.
 */
export function partialCloneFilter(configText) {
  const text = String(configText ?? "");
  let filter = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [key, ...rest] = line.split(/\s+/);
    const value = rest.join(" ").trim();
    if (/\.promisor$/i.test(key) && /^(true|1|yes)$/i.test(value)) filter = filter || "promisor";
    if (/\.partialclonefilter$/i.test(key) && value && !/^(false|0|no)$/i.test(value)) filter = value;
  }
  return filter;
}

/**
 * The ceiling a cut asks for in THIS repo, and the shape that chose it.
 *
 * `read` is the caller's own git seam (`read(repo, args)` answering the config text, or null when the read failed), so
 * this module stays free of a process spawn and every call site keeps the one exec path it already has. A read that
 * fails answers the FULL clone's ceiling: the 45,000 ms number is the safe default, and a cut must not be handed a
 * longer ceiling because a config read timed out.
 */
export async function checkoutCeilingForRepo(repo, read = null) {
  let text = null;
  if (typeof read === "function") {
    try {
      text = await read(repo, ["config", "--get-regexp", "^remote\\..*\\.(promisor|partialclonefilter)$"]);
    } catch {
      text = null;
    }
  }
  const filter = partialCloneFilter(text);
  const partialClone = Boolean(filter);
  return {
    ceilingMs: checkoutCeilingMs({ partialClone }),
    budgetMs: cutCeilingBudgetMs({ partialClone }),
    partialClone,
    filter,
  };
}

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
export function checkoutCeilingFailure({ elapsed = 0, spent = {}, ceiling = null, partialClone = false, cleanup = null } = {}) {
  const shape = partialClone === true;
  const limit = Number(ceiling) || checkoutCeilingMs({ partialClone: shape });
  const budget = cutCeilingBudgetMs({ partialClone: shape });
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
  // A PARTIAL CLONE IS NOT A STARVED BOX, and the sentence must not say it is. Its checkout pays for every blob it has
  // not seen over the network, so the fuller ceiling is the repo's shape, not a courtesy - and the measured floor is
  // named so a reader can compare this failure with the number the ceiling was chosen against.
  const why = shape
    ? `This repository is a PARTIAL CLONE (its remote carries a blob filter, so every file's blob is materialised over the network on demand), which is why this phase has the fuller ${msText(limit)} ceiling instead of the ${msText(CHECKOUT_CEILING_MS)} a full clone gets - a checkout there that had every blob already cached still took 44,370 ms on this host (node tools/measure-cut-phases.mjs reports the shape).`
    : `The ceiling is three to four times the heaviest checkout this host has measured under the panel's own scan load (node tools/measure-cut-phases.mjs), so this was a box that stopped scheduling, not a slow cut.`;
  const message =
    `the checkout (git worktree add) gave up after ${msText(elapsed)} at its ${msText(limit)} ceiling, so this cut died in the CHECKOUT phase - ` +
    `not in the fetch and not in the reads: ${fetchLine}, and the reads are ${msText(READS_CEILING_MS)} of the cut's ${msText(budget)}. ` +
    `${why} ` +
    `${sentence(where)}.`;
  return {
    message,
    facts: {
      phase: "checkout",
      phrase: "the CHECKOUT phase",
      elapsedMs: Math.round(Number(elapsed) || 0),
      ceilingMs: Math.round(limit),
      budgetMs: budget,
      partialClone: shape,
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
