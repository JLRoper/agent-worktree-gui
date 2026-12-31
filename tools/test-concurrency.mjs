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
//
// THE TWO NUMBERS, AND WHY THERE ARE TWO (rows 1647 and 1702). `MAX_TEST_CONCURRENCY` is what ONE RUN may take on a
// host that is otherwise idle. A LANDING does not get the host: landings overlap on this machine, the panel keeps
// its own loop, every landing has a parent, and a test file can boot a `server.js`. So a landing's own share is
// ONE LANE PER FOUR LOGICAL CORES - four on this 16 core host - which makes two landings at once cost the eight
// lanes one landing used to take. Row 1647 measured what happens without it: two landings overlapped, their pools
// put sixteen test processes on sixteen cores, a ten minute landing took twenty, and a child died as a libuv crash
// (exit 3221226505) inside a batch whose file then passed 15/15 alone. The share is never above the per-run rule.
//
// ONE CALLER, TWO HOLES (row 1702). The cap stopped at `test:changed`: `test:batch<N>` and `test:module` opened
// their own concurrency, never read the cap, and ignored an explicit request on `test:batch<N>`, so a worker running
// one of them beside a landing put the host back where row 1647 found it. Everything a runner needs is exported
// here and imported by all three: the core count read, the cap, the lanes a request resolves to, and the two lines
// each runner prints - so a cores-per-lane change is one edit, and three commands cannot disagree about how many
// files they may start at once.
import os from "node:os";

// The per-run rule: what one `node --test` may start when nothing else is running.
export const MAX_TEST_CONCURRENCY = 8;

// The landing's share of the host, in logical cores per lane. Four cores per lane on this 16 core host, and the
// number is a measurement rather than a preference (row 1647, above).
export const CORES_PER_TEST_LANE = 4;

// A host too small to divide still gets lanes rather than a serial run: two on a four core machine, one on one core.
export const MIN_TEST_LANES = 2;

// THE CORE COUNT, READ ONCE, HERE. Every caller asks this module rather than reading `os` itself, so the cap a
// request is judged against and the core count printed beside it are the same number by construction.
// `available` is injectable: the tests drive this with fixtures instead of the machine they happen to run on.
export function hostCores(available = null) {
  let cores = Number(available);
  if (!Number.isFinite(cores) || cores < 1) {
    cores = Number(typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length);
  }
  if (!Number.isFinite(cores) || cores < 1) return 1;
  return Math.floor(cores);
}

// The per-run rule as a number: eight, or the machine's own parallelism when that is smaller.
export function testConcurrency(available = null) {
  return Math.max(1, Math.min(MAX_TEST_CONCURRENCY, hostCores(available)));
}

// THE LANDING'S POOL CAP: one lane per CORES_PER_TEST_LANE cores, never below MIN_TEST_LANES, never above the
// per-run rule. This is the number every runner in this tree may not exceed, and the number they all print.
export function testPoolCap(available = null) {
  const cores = hostCores(available);
  const share = Math.max(MIN_TEST_LANES, Math.floor(cores / CORES_PER_TEST_LANE));
  return Math.max(1, Math.min(testConcurrency(cores), share));
}

// THE LANES A REQUEST RESOLVES TO, ONE DECISION FOR ALL THREE RUNNERS. No request means the cap; a request may only
// NARROW it, and a wider one is clamped rather than obeyed - with `clamped` and `asked` returned so the caller can
// say so on its own line instead of silently running at a different number than the worker typed.
export function testLanes({ asked = null, available = null } = {}) {
  const cores = hostCores(available);
  const cap = testPoolCap(cores);
  const wanted =
    typeof asked === "boolean" || asked === null || asked === undefined || asked === ""
      ? Number.NaN
      : Math.floor(Number(asked));
  const requested = Number.isFinite(wanted) && wanted > 0 ? wanted : null;
  const lanes = requested === null ? cap : Math.min(requested, cap);
  return { cores, cap, asked: requested, lanes, clamped: requested !== null && requested > cap };
}

// THE LINE EVERY RUNNER ENDS WITH, WRITTEN ONCE. Files selected, the cap this host allows, the lanes the run
// actually used, its wall clock and its exit. Three commands print this same shape - only the label in front of it
// names which one ran - so the next concurrency question is answered by a number, whichever command asked it.
export function poolLine({ label, files = 0, cap, cores, lanes, asked = null, seconds, exit = 0 }) {
  const clamp = asked !== null && asked !== undefined && asked > cap ? ` (asked ${asked}, clamped to ${cap})` : "";
  return (
    `${label} - the landing's pool: ${files} file(s) selected, cap ${cap} lane(s) on ${cores} core(s)${clamp}, ` +
    `${lanes} at a time, ${Number(seconds).toFixed(1)}s wall, exit ${exit}`
  );
}

// A REQUEST ABOVE THE CAP IS SAID OUT LOUD, not just applied: silence here is the shape that let a worker ask for
// sixteen lanes, get four, and report nothing. Written once so all three runners refuse a wider request in the same
// words.
export function clampLine({ label, asked, cap, cores }) {
  return (
    `${label} - the request for ${asked} lane(s) is above the landing cap on ${cores} core(s), ${cap}; ` +
    `CLAMPED to ${cap} rather than obeyed, so a landing cannot saturate the host`
  );
}

// THE CAP IN FORCE, for a caller that is printing a plan and running nothing (`--list`): the same two numbers the
// run's own line carries, in the same order, so a list and a run cannot disagree about them either.
export function poolCapLine({ label, cap, cores, lanes }) {
  return (
    `${label} - the landing's pool: cap ${cap} lane(s) on ${cores} core(s) (one lane per ${CORES_PER_TEST_LANE} ` +
    `cores), this run uses ${lanes} at a time`
  );
}
