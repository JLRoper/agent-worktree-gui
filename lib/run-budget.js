// A run's wall-clock budget, in seconds: ONE reader for the three doors that can state one.
//
// Measured 2026-12-03 (queue row 915): a run is reaped when it is BOTH quiet past the quiet window AND older than its
// own budget (lib/jobs.js `budgetSecondsFor`), and the budget came from the job's `budget` field, sent to the gateway as
// `run_budget`. That field was set only by the New-agent form, falling back to the panel's `jobStallBudgetSeconds`
// (1800 by default). A QUEUE ROW had no budget field at all, so every SPAWN a turn wrote ran at 1800 seconds and work
// that genuinely needed longer just died and was re-issued.
//
// The row can name its own budget now, and so can a SPAWN line (`BUDGET <seconds>`). Both reach the job through the
// same field, and both are checked here: a budget that is not a positive number of seconds is refused by name at the
// door that was asked, with the value quoted, rather than silently becoming the default. The default stays the panel's
// own for any row and any line that names none, and the quiet window is not touched.
//
// Nothing here reads a file or a store: it is the number rule alone, so the queue schema, the SPAWN grammar and the
// job store cannot disagree about what a budget is.

/** The spawn form's own budget, and the panel's fallback when a card names none (lib/jobs.js `jobStallBudgetSeconds`). */
export const DEFAULT_RUN_BUDGET_SECONDS = 1800;

/**
 * A run's budget when the card states none, by the KIND of tree it works in (queue row 1116).
 *
 * MEASURED: six of seven turnover runs were past the 1800s global default (54m55s, 49m22s, 30m05s, 31m59s, 34m18s,
 * 61m), and the one that was reaped mid-command was a turnover row landing a feature. A turnover row is research
 * plus implementation plus tests plus a PR; it is never a thirty-minute job. So a kind carries its own default and
 * the global `jobStallBudgetSeconds` stays the reader's knob for a card that states no kind at all (or a kind this
 * table does not name), which is exactly the number every card got before this table existed.
 *
 * `review` is here for the rows that carry it; the three tree kinds (lib/branch-kind.js BRANCH_KINDS) are the rest.
 * A card that states its own budget never reaches this table - a stated budget wins (lib/jobs.js budgetSecondsFor).
 */
export const RUN_BUDGET_BY_KIND = Object.freeze({
  turnover: 5400,
  research: 5400,
  implementation: 3600,
  review: 3600,
});

/**
 * The budget for a kind, or `fallback` when the kind is unstated or one this table does not name. The fallback is
 * the caller's own number (the panel's `jobStallBudgetSeconds`), so an install that tuned it keeps that number for
 * every card whose kind says nothing.
 */
export function budgetSecondsForKind(kind, fallback = DEFAULT_RUN_BUDGET_SECONDS) {
  const key = String(kind ?? "").trim().toLowerCase();
  if (!key || !Object.hasOwn(RUN_BUDGET_BY_KIND, key)) return fallback;
  return RUN_BUDGET_BY_KIND[key];
}

/** The largest budget a card may name: 30 days. Not a policy on how long work takes - a guard against a typo
 * (`BUDGET 3600000000`) that would outlive the panel's own wall-clock cap and read as "no budget at all". */
export const MAX_RUN_BUDGET_SECONDS = 30 * 24 * 60 * 60;

/**
 * The number of seconds a stated budget really is, or null when it names none. A positive finite number, whole
 * seconds; a numeric string is accepted because every door here is HTTP or a hand-edited queue file, and both carry
 * numbers as text. Zero, a negative, a fraction below one second, a word and an absent value are all null - the
 * caller decides whether that is a refusal (a door that was asked) or "names none" (the row's schema).
 */
export function budgetSeconds(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const whole = Math.round(n);
  if (whole <= 0 || whole > MAX_RUN_BUDGET_SECONDS) return null;
  return whole;
}

/**
 * The sentence a refused budget is refused with: what was asked for, what a budget must be, and the fix. Empty string
 * when the value is a usable budget, so a caller can write `budgetRefusal(x) || budgetSeconds(x)`.
 */
export function budgetRefusal(value) {
  if (budgetSeconds(value) !== null) return "";
  const said = value === null || value === undefined || value === "" ? "(nothing)" : JSON.stringify(value);
  return `a run budget is a positive number of seconds (up to ${MAX_RUN_BUDGET_SECONDS}), not ${said} - give the row or the SPAWN line a whole number of seconds, or name none and the panel's ${DEFAULT_RUN_BUDGET_SECONDS}s default applies`;
}
