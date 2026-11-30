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
