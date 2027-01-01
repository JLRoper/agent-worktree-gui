// The automatic cleanup pass's clock and its one sentence.
//
// THE SWITCH IS `autoCleanup` AND IT DEFAULTS OFF. With it off the pass still runs - once per project per day - and
// writes what it WOULD do to the journal, acting on nothing. That is the reader's own shape: they asked for the
// numbers before they asked for the act, and a key that defaulted on would remove worktrees on the first boot of an
// install that never opted in.
//
// THE CLOCK IS PERSISTED, not a Map in memory: a panel restarted three times in a morning must not run a full plan
// read of every project three times, and "once a day" is a wall-clock sentence a restart cannot reset. The file is one
// JSON object of project name -> ISO stamp under the panel's state directory; a missing or unreadable file reads as
// "never ran", which fails toward one extra read rather than toward never running at all.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** 24 hours: the pass's own cadence when `autoCleanupSeconds` is absent or unreadable. */
export const AUTO_CLEANUP_SECONDS = 86400;

/** One minute is the floor, so a test can drive the clock on seconds and a typo cannot spawn a pass per tick. */
export function autoCleanupSecondsFrom(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.max(60, n) : AUTO_CLEANUP_SECONDS;
}

/** Is this project's pass due? `lastAt` is an ISO stamp, a millisecond number, or 0 when it never ran. */
export function autoCleanupDue({ lastAt = 0, now = Date.now(), everySeconds = AUTO_CLEANUP_SECONDS } = {}) {
  const at = typeof lastAt === "string" ? Date.parse(lastAt) : Number(lastAt) || 0;
  const every = autoCleanupSecondsFrom(everySeconds) * 1000;
  return !Number.isFinite(at) || at <= 0 || now - at >= every;
}

/** The stamps file's contents: one object, never a throw. A corrupt file is "never ran", not a broken pass. */
export function readAutoCleanupStamps(file) {
  if (!file) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Write one project's stamp, atomically (tmp + rename), and answer the map it wrote. */
export function writeAutoCleanupStamp(file, project, at = new Date().toISOString()) {
  if (!file) return {};
  const stamps = readAutoCleanupStamps(file);
  stamps[String(project || "")] = String(at);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(stamps, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
  return stamps;
}

/**
 * The sentence the pass journals. `applied: false` is the default half: the numbers of a plan that was NOT acted on,
 * in the reader's own words ("would remove N"). The count is the plan's `droppable`, which is the `remove` verdict
 * count; the merge rows are named separately because a removals-only pass never runs them.
 */
export function autoCleanupLine({ project = "", plan = {}, applied = false, removed = 0 } = {}) {
  const name = String(project || "(no project)");
  const drop = Number(plan?.droppable) || 0;
  const total = Array.isArray(plan?.rows) ? plan.rows.length : 0;
  const merges = Number(plan?.counts?.merge) || 0;
  const floor = Number(plan?.olderThanHours) || 0;
  const scope = `${drop} of ${total} worktree${total === 1 ? "" : "s"} past the ${floor} h floor (landed, or stale and archived)`;
  const notRun = `${merges} merge row${merges === 1 ? "" : "s"} not run`;
  return applied
    ? `cleanup: ${name}: removals-only automatic pass removed ${Number(removed) || 0} (${scope}; ${notRun}) - autoCleanup is on`
    : `cleanup: ${name}: would remove ${drop} (${scope}; ${notRun}) - autoCleanup is off, nothing was touched`;
}
