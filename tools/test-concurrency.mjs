// HOW MANY TEST FILES RUN AT ONCE, IN ONE PLACE, BECAUSE THE ANSWER WAS WRITTEN FOUR TIMES AND THREE WERE WRONG.
//
// WHY 4 WAS WRONG. `tools/test-changed.mjs` and `tools/test-module.mjs` both started `node --test` with a literal
// `--test-concurrency=4`; this host is 16 logical cores, and the four-file bound left twelve of them idle for the
// whole run. The number was not a measurement, it was a leftover: nobody had asked this machine what it can do.
//
// WHY 8 IS NOT A GUESS EITHER. This is not a pure-CPU suite. A test file here boots a panel, pushes to a git
// sandbox, or waits on a child server, so a slot is mostly a wait and the CPU is not the limit. `tools/test-batches.mjs`
// already runs the landing gate at 8 for exactly that reason, chosen from measured per-batch wall times
// (docs/reports/batched-gate-times-2026-11-29.html), and 8 is the number the observed runs keep coming back to.
// Above 8 the heavy files start sharing cores with their own `server.js` children and the waits stop being waits.
//
// THE RULE. Eight, or the machine's own parallelism when that is smaller: a four-core host gets four, and a
// one-core host gets one, so the same code cannot turn a laptop into a hundred processes. The cap is exported so a
// test can assert the rule without depending on today's hardware.
import os from "node:os";

export const MAX_TEST_CONCURRENCY = 8;

// `available` is injectable: the test drives this with fixtures instead of the machine it happens to run on.
export function testConcurrency(available = null) {
  let cores = Number(available);
  if (!Number.isFinite(cores) || cores < 1) {
    cores = Number(typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length);
  }
  if (!Number.isFinite(cores) || cores < 1) return 1;
  return Math.max(1, Math.min(MAX_TEST_CONCURRENCY, Math.floor(cores)));
}
