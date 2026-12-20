// The platform's command-line ceiling, and the packing that keeps a wide test selection under it.
//
// WHY THIS MODULE EXISTS. `node --test` is given ONE argv, and the operating system refuses a command line it
// cannot hold: Windows' CreateProcess ceiling is 32,767 characters for the whole line, and spawnSync answers
// ENAMETOOLONG with nothing run at all. Measured for row 798 on 2026-11-30: the changed-set gate picked 294 test
// files on a wide diff and built one argv of 42,813 characters, so `npm run test:changed` exited 1 having started
// nothing, while the same gate on 150 files (21,789 characters) spawned fine. The fix is not a smaller set - the
// set is the honest answer to "which tests does this diff reach" - it is more than one `node --test` run, each
// under the ceiling, with the exit code and the summary belonging to the whole set rather than to the first run.
//
// WHY A BUDGET AND NOT THE EXACT CEILING. spawnSync's command line also carries the executable path, the runner
// flags and whatever quoting the platform adds; a budget leaves room for those three instead of measuring them
// per platform, and the headroom is what keeps a path with a space in it from turning a fitting run into a refusal.
export const ARGV_LIMIT = process.platform === "win32" ? 30000 : 200000;

// What a file list costs on the command line: each path plus the space before it.
export function argvChars(files) {
  let total = 0;
  for (const file of files) total += String(file).length + 1;
  return total;
}

// The files packed, in the order given, into runs that each fit `limit`. Greedy is the whole algorithm: the order
// only decides which files share one process, and a single file longer than the limit still lands in a run of its
// own rather than being dropped or looping forever - a run that cannot start is then reported by name, not hidden.
export function planRuns(files, { limit = ARGV_LIMIT } = {}) {
  const runs = [];
  let current = [];
  let used = 0;
  for (const file of files) {
    const cost = String(file).length + 1;
    if (current.length && used + cost > limit) {
      runs.push(current);
      current = [];
      used = 0;
    }
    current.push(file);
    used += cost;
  }
  if (current.length) runs.push(current);
  return runs;
}

// WHAT A SET COSTS IN WALL CLOCK, so a worker can read the plan before the run instead of finding out at the budget
// (row 1349: 318 files were started against a 45 minute budget, batch 1 produced 1,921 results and batch 2 never
// began). Two measurements on this host are the constant, and they differ by which files the set held, so the
// estimate is a RANGE and the pessimistic end is what a budget is judged against:
//
//   108 files in 735 s  = 6.8 s/file   (row 1343, one batch, exit 0)
//    46 files in 532 s  = 11.6 s/file  (row 1343, the whole diff, exit 0)
//
// A file is one `node` process; the per-file rate falls as a set grows because the startup cost overlaps across the
// concurrency, which is why the fast end is the batch measurement and the slow end the small-set one. The rate is
// also a property of WHICH files and of what else the host is doing: this gate's own 10 file set measured 266.6 s
// and then 485.0 s (26.6 and 48.5 s/file) on a host running other workers, against the same files the row 1343
// rates call 11.6. So the plan prints its estimate as a range measured on a quiet host, and says it is a floor.
export const SECONDS_PER_FILE = { fast: 6.8, slow: 11.6 };

// The ceiling a worker is actually cancelled by: docs/agents/driving-the-board.md says a suite run past twenty
// minutes is cancelled and answers nothing, so a plan under a turn's 45 minute budget can still be unaffordable.
export const CEILING_20_MIN = 1200;

// The estimate for `count` files, in seconds, as a range.
export function estimateSeconds(count, { fast = SECONDS_PER_FILE.fast, slow = SECONDS_PER_FILE.slow } = {}) {
  const n = Math.max(0, Number(count) || 0);
  return { low: Math.round(n * fast), high: Math.round(n * slow) };
}

// A duration a reader can read: 45 s, 12 min, 1 h 5 min. Rounded, because the estimate is a range anyway.
export function humanDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 90) return `${s} s`;
  const minutes = Math.round(s / 60);
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

// The budget verdict for a plan, in the three states a worker has to tell apart: the whole range fits, only the fast
// end fits, or neither does. The pessimistic end decides "fits", because a plan that only fits when the host is
// lucky is the plan that is discovered at the budget.
export function budgetVerdict({ count, budget, fast, slow } = {}) {
  const { low, high } = estimateSeconds(count, { fast, slow });
  if (high <= budget) return { low, high, state: "fits" };
  if (low <= budget) return { low, high, state: "close" };
  return { low, high, state: "over" };
}
