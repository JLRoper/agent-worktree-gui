#!/usr/bin/env node
// tools/test-batches.mjs - the gate a landing runs here: four bounded `node --test --test-force-exit` runs over
// test/*.test.js, split by filename, because the whole suite in one process does not finish on this machine.
//
// WHY SPLIT. Every landing pays for the full suite and the full suite does not answer: one run stalled at 91
// results with its log frozen for 17 minutes (a test-teardown leak held the worker, see
// docs/reports/npm-test-stall-2026-11-28.html), one died at HTTP 403 while a whole suite log was being grepped on
// the command line, and one turn lost 103 minutes to the wait. `--test-force-exit` fixes the teardown half - the
// runner stops a file's worker when its tests are done instead of waiting for handles a failed test left open - and
// four batches fix the rest: each run is bounded, so a gate reports a count and an exit code while a reader is
// still looking, and a red is visible in the batch that holds it rather than at the end of 40 minutes.
//
// WHY RELATIVE PATHS, AND WHY STILL A PACKER. `node --test` is given a batch's files on ONE command line, and the
// platform refuses a line it cannot hold: Windows' CreateProcess ceiling is 32,767 characters for the whole line and
// spawnSync answers ENAMETOOLONG with nothing run at all. Absolute paths spent the worktree's own path length on
// every one of 292 files - the turnover worktree this gate was measured in has a 91-character root, so batch 1's
// command line came to 36,284 characters (36,205 of them the 292 absolute paths, the rest the executable and flags)
// and `npm run test:batch1` printed `0.0s, exit 1` having started nothing (row 1199, and the `test:batch1 exits 1 in
// 0 seconds` noise around every landing that night). Two changes fix it and both are needed: the files are passed
// RELATIVE to the repo root with `cwd` set to it, so a file argument is `test/foo.test.js` whatever the worktree is
// called, and the list is packed into as many `node --test` runs as the budget needs (tools/test-runs.mjs, the one
// rule `test:changed` already packs with) so a deeper path, a longer test name or a wider bench cannot put the
// overrun back. The tool prints each run's argv length, so a reader sees the number the ceiling is measured against
// rather than inferring it from a 0.0 s exit.
//
// WHY BOUNDARIES ARE NAMES, NOT INDEXES. The table below is three filenames. A batch is every test file from its
// own lower cut (inclusive) to the next one (exclusive), in filename order, so a new test/*.test.js is counted by
// the batch its name falls in without anybody editing this file, and deleting a file cannot renumber the rest into
// the wrong batch. test/test-batches.test.js asserts the four batches tile the files on disk exactly once, which is
// what makes a silent skip (a test nobody runs) a red instead of a suspicion.
//
// WHY THESE THREE NAMES. A split by count alone put most of the slow files (whole git push sandboxes, panel boots,
// multi-second waits) in one batch and left that batch mostly waits, so the cuts were chosen from measured per-file
// cost: every test's own duration from a junit report, plus the spec log of a run that was cut off, attributed by
// test name. The four contiguous ranges are the ones whose simulated wall time was smallest - node starts a batch's
// files eight at a time in the order given, so a heavy file late in its batch waits behind everything before it.
// The measured numbers and every batch's own counts are in docs/reports/suite-batches-2026-11-29.html; the cost per
// file drifts, the property does not.
//
//   npm run test:batch1 .. npm run test:batch4   # one bounded run, its own files, force exit
//   npm run test:batches                         # all four in order, a table at the end, exit 1 if any failed
//   node tools/test-batches.mjs --list           # print the plan, run nothing
//   node tools/test-batches.mjs 2 --lanes 2      # one batch, two lanes (the landing cap is the ceiling)
//
// THE LANES ARE THE LANDING'S POOL'S NUMBER (row 1702). This gate used to open `--test-concurrency` from
// tools/test-concurrency.mjs on its own, with no cap and no ears: a worker running `test:batch<N>` beside a landing
// put the host back where row 1647 found it, and `--concurrency 6` was documented but never reached the argv. The cap,
// the core count, the lanes a request resolves to and the line printed at the end of a run all come from
// tools/test-concurrency.mjs now - the same import, the same numbers and the same shape `test:changed` and
// `test:module` print - so `--lanes` narrows the cap, a wider request is clamped and said, and one `--test-concurrency`
// is on both halves of a batch (the forced half and the files that cannot take `--test-force-exit`).
//
// An inherited red is NOT skipped or weakened: the batches run the tests as they are, and a batch's exit code is
// the runner's own. `npm run test:fast` (tools/test-changed.mjs) is the secondary, the tests a diff touches.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { clampLine, poolCapLine, poolLine, testLanes, testPoolCap } from "./test-concurrency.mjs";
import { NO_FORCE_EXIT } from "./test-force-exit.mjs";
import { ARGV_LIMIT, planRuns } from "./test-runs.mjs";

// A CLI, NOT A TEST FILE (row 1702): tools/verify-landing.mjs matches every `test-*` script here and runs it with
// `node --test`, and this file would start a whole batch. Under the runner it does nothing, so the landing receipt
// reads the file as inert and runs the file's real tests (test/test-batches.test.js) instead. Only the file the
// runner was pointed at stands down - a test file imports this module inside a runner's child too.
const isEntryFile = () =>
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (process.env.NODE_TEST_CONTEXT && isEntryFile()) process.exit(0);

// The files that cannot take the flag, and the rule that decides which files take it, live in
// tools/test-force-exit.mjs: `test:changed` asks the same question of the same files, and a second copy of the
// answer would drift. How many there are is never written into a sentence here - it is read off the set and
// printed by noForceExitLine below, because an earlier pass of this block said "three" while the set held nine
// (row 1364). Re-exported here because this module's own test and its callers read it from here.
export { NO_FORCE_EXIT };

// The set's own size, as the line the plan printer writes. Derived from NO_FORCE_EXIT on every call, so the number
// a reader sees follows tools/test-force-exit.mjs whether it gains or loses an entry, with no edit to this file.
// The parameter exists so the test can prove that with sets of other sizes instead of editing the real list.
export function noForceExitLine(set = NO_FORCE_EXIT) {
  const names = set instanceof Set ? set : new Set(set || []);
  return (
    `test:batches - ${names.size} test file(s) run without --test-force-exit ` +
    "(the set is NO_FORCE_EXIT in tools/test-force-exit.mjs)"
  );
}

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const BATCH_COUNT = 4;
// The first file of batches 2, 3 and 4. Strictly increasing, filename order, and nothing else in this file has to
// change when a test is added or removed.
export const BOUNDARIES = [
  "test/interactive-traffic.test.js",
  "test/pipeline-import.test.js",
  "test/task-pipeline-pins.test.js",
];
// Files are separate processes and most of them wait on a child (a panel boot, a git push, a timer); the machine's
// own parallelism, capped at eight, keeps a batch's wall time inside its bound on a 16-core machine without turning
// it into a queue. This default is THE LANDING'S POOL CAP, not the per-run rule (rows 1647 and 1702): one lane per
// four logical cores, four on this host, which is the share a landing may take while other landings, the panel and
// every `server.js` a test boots are running. `--lanes` narrows it; nothing here can raise it above the cap.
export const DEFAULT_CONCURRENCY = testPoolCap();

export const slash = (p) => String(p).replace(/\\/g, "/");

// Every test file this repo's suite runs: test/*.test.js, the same set package.json's `test:full` script globs.
export function testFilesOnDisk(root = ROOT) {
  return readdirSync(path.join(root, "test"))
    .filter((f) => /\.test\.js$/.test(f))
    .map((f) => `test/${f}`)
    .sort();
}

// The four batches, each a contiguous range of the filename-ordered list. A name below the first cut is batch 1; a
// name at or above the last cut is batch 4. `files` is for the test's fixture, so the rule can be checked without
// depending on today's list.
export function planBatches(root = ROOT, { files = null, boundaries = BOUNDARIES } = {}) {
  const list = (files || testFilesOnDisk(root)).map(slash).slice().sort();
  const cuts = boundaries.map(slash);
  const plan = [];
  for (let i = 0; i < BATCH_COUNT; i += 1) {
    const from = i === 0 ? null : cuts[i - 1];
    const to = i === BATCH_COUNT - 1 ? null : cuts[i];
    const own = list.filter((f) => (from === null || f >= from) && (to === null || f < to));
    plan.push({ batch: i + 1, files: own, count: own.length, first: own[0] || null, last: own[own.length - 1] || null, from, to });
  }
  return plan;
}

// --test-force-exit on Node 26/Windows races the async close of every file NO_FORCE_EXIT names - the ones that
// close a raw HTTP server or the panel: libuv asserts `!(handle->flags & UV_HANDLE_CLOSING)` and a file whose tests
// all passed is reported failed (2026-11-30). Those files close their own handles and exit normally, so they run in
// the same batch WITHOUT the flag; every other file keeps it for the teardown-leak half. The set itself is in
// tools/test-force-exit.mjs, and `--list` prints how many it holds from the set itself (noForceExitLine above).

export function forceFiles(batch, plan = null, root = ROOT) {
  const batches = plan || planBatches(root);
  const chosen = batches.find((b) => b.batch === Number(batch));
  if (!chosen) throw new Error(`test:batches - there is no batch ${batch}; this gate has 1 to ${BATCH_COUNT}.`);
  return chosen.files.filter((f) => !NO_FORCE_EXIT.has(slash(f)));
}

export function safeFiles(batch, plan = null, root = ROOT) {
  const batches = plan || planBatches(root);
  const chosen = batches.find((b) => b.batch === Number(batch));
  if (!chosen) throw new Error(`test:batches - there is no batch ${batch}; this gate has 1 to ${BATCH_COUNT}.`);
  return chosen.files.filter((f) => NO_FORCE_EXIT.has(slash(f)));
}

// The whole argv a run costs - the executable, every flag and every path, one space between each. This is the number
// the platform's ceiling is measured against; the sum of the paths alone leaves out the runner and its flags.
export function runArgvChars(cmd, args) {
  return [cmd, ...args].reduce((n, a) => n + String(a).length + 1, 0);
}

// A batch half as the runs it takes: `node --test` over paths RELATIVE to the repo root, cwd the root, packed by
// tools/test-runs.mjs into as many runs as `limit` allows. `files` is the whole half and `runs` is what a caller
// spawns, so the plan a reader sees and the processes that start are the same list in the same order.
function buildRuns(files, { root, flags, limit }) {
  if (!files.length) return { cmd: process.execPath, cwd: root, files: [], runs: [], limit, argvChars: 0, skipped: true };
  const runs = planRuns(files, { limit }).map((chunk) => {
    const args = [...flags, ...chunk];
    return { cmd: process.execPath, args, cwd: root, files: chunk, argvChars: runArgvChars(process.execPath, args) };
  });
  return { cmd: process.execPath, cwd: root, files, runs, limit, argvChars: runs.reduce((n, r) => n + r.argvChars, 0) };
}

// The forced half of a batch: `node --test --test-force-exit` with every file that can take it.
export function batchCommand(batch, plan = null, { root = ROOT, concurrency = DEFAULT_CONCURRENCY, limit = ARGV_LIMIT } = {}) {
  const files = forceFiles(batch, plan, root);
  return buildRuns(files, { root, flags: ["--test", "--test-force-exit", `--test-concurrency=${concurrency}`], limit });
}

// The safe half: no force exit; a per-test timeout still bounds a genuinely stuck test, and the same lane count
// bounds the files that run at once. The lanes were missing here once (row 1702): this half started `node --test`
// with no `--test-concurrency` at all, so the nine files that cannot take `--test-force-exit` ran at node's own
// default concurrency - fifteen on this host - which is the cap walked around rather than read.
export function safeCommand(batch, plan = null, { root = ROOT, timeoutMs = 600000, concurrency = DEFAULT_CONCURRENCY, limit = ARGV_LIMIT } = {}) {
  const files = safeFiles(batch, plan, root);
  return buildRuns(files, { root, flags: ["--test", `--test-timeout=${timeoutMs}`, `--test-concurrency=${concurrency}`], limit });
}

// One spawn per packed run, sequentially. A run that cannot start is reported by the name the platform gave it: the
// defect this tool had was a `0.0 s, exit 1` with nothing on the line saying why, which read as a red suite.
function spawnRuns(batch, command) {
  let code = 0;
  for (let i = 0; i < command.runs.length; i += 1) {
    const run = command.runs[i];
    if (command.runs.length > 1) {
      console.log(`test:batch${batch} - run ${i + 1}/${command.runs.length}: ${run.files.length} file(s), ${run.argvChars} argv chars`);
    }
    const res = spawnSync(run.cmd, run.args, { cwd: run.cwd, stdio: "inherit" });
    if (res.error) {
      console.error(`test:batch${batch} - run ${i + 1} of ${command.runs.length} did not start: ${res.error.code || res.error.message}`);
      code = code || 1;
      continue;
    }
    code = code || (res.status ?? 1);
  }
  return code;
}

function runBatch(batch, plan, pool) {
  const b = plan.find((x) => x.batch === Number(batch));
  const concurrency = pool.lanes;
  const started = Date.now();
  let code = 0;
  const force = batchCommand(batch, plan, { concurrency });
  if (!force.skipped) {
    console.log(
      `test:batch${batch} - ${force.files.length} file(s) with --test-force-exit --test-concurrency=${concurrency}: ` +
        `${force.argvChars} argv chars in ${force.runs.length} run(s), relative paths from the repo root (budget ${force.limit})`,
    );
    code = code || spawnRuns(batch, force);
  }
  const safe = safeCommand(batch, plan, { concurrency });
  if (!safe.skipped) {
    console.log(
      `test:batch${batch} - ${safe.files.length} file(s) without force exit (they close their own handles), ` +
        `--test-concurrency=${concurrency}: ${safe.argvChars} argv chars in ${safe.runs.length} run(s) (budget ${safe.limit})`,
    );
    code = code || spawnRuns(batch, safe);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const chars = (force.argvChars || 0) + (safe.argvChars || 0);
  console.log(`test:batch${batch} - ${b.count} file(s), ${chars} argv chars, ${seconds}s, exit ${code}`);
  // THE SAME POOL LINE THE LANDING PRINTS (rows 1647 and 1702), from the same function in the same module: a worker
  // running this gate beside a landing can read the cap, the lanes and the wall clock off its own output.
  console.log(poolLine({ label: `test:batch${batch}`, files: b.count, cap: pool.cap, cores: pool.cores, lanes: concurrency, asked: pool.asked, seconds, exit: code }));
  return { batch: Number(batch), count: b.count, argvChars: chars, seconds: Number(seconds), code };
}

function main(argv) {
  const args = argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    if (i === -1) return null;
    const value = args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : null;
    if (value) args.splice(i, 2);
    else args.splice(i, 1);
    return value ?? true;
  };
  // ONE LANES DECISION, READ ONCE (row 1702). `--concurrency` used to be read twice - the first read spliced it out
  // of `args`, so the second answered null and `--concurrency 6` reached the argv as `--test-concurrency=0`. Both
  // names are read once now, `--lanes` is what all three runners take, and the answer comes from the shared module.
  const lanesArg = flag("--lanes");
  const concurrencyArg = flag("--concurrency");
  const pool = testLanes({ asked: lanesArg !== null ? lanesArg : concurrencyArg });
  const listOnly = flag("--list") === true;
  const printFiles = flag("--print-files") === true;
  const target = args.find((a) => !a.startsWith("--")) || "1";

  const plan = planBatches(ROOT);
  const total = plan.reduce((n, b) => n + b.count, 0);

  // A batch's own file list, one per line, so a shell can hand it to a different reporter or a different runner.
  if (printFiles) {
    const n = Number(target);
    const b = plan.find((x) => x.batch === n);
    if (!b) {
      console.error(`test:batches - there is no batch ${target}; this gate has 1 to ${BATCH_COUNT}.`);
      return 2;
    }
    for (const f of b.files) console.log(f);
    return 0;
  }

  if (listOnly) {
    console.log(`test:batches - ${total} test files in ${BATCH_COUNT} batches, in filename order:`);
    console.log(noForceExitLine());
    // The cap in force, in the same words the run's own line uses, so a plan and a run cannot disagree.
    console.log(poolCapLine({ label: "test:batches", cap: pool.cap, cores: pool.cores, lanes: pool.lanes }));
    if (pool.clamped) console.log(clampLine({ label: "test:batches", asked: pool.asked, cap: pool.cap, cores: pool.cores }));
    for (const b of plan) {
      const forced = batchCommand(b.batch, plan, { concurrency: pool.lanes });
      const safe = safeCommand(b.batch, plan, { concurrency: pool.lanes });
      const runs = (forced.runs || []).length + (safe.runs || []).length;
      const chars = (forced.argvChars || 0) + (safe.argvChars || 0);
      console.log(`  batch ${b.batch}: ${b.count} file(s), ${runs} run(s), ${chars} argv chars, ${b.first} .. ${b.last}`);
    }
    return 0;
  }

  // A WIDER REQUEST IS CLAMPED AND SAID BEFORE ANY FILE STARTS, the same sentence `test:changed` and `test:module`
  // print, so a worker who asked for eight lanes sees four and why.
  if (pool.clamped) console.log(clampLine({ label: "test:batches", asked: pool.asked, cap: pool.cap, cores: pool.cores }));

  if (target === "all") {
    const runs = [];
    const started = Date.now();
    for (const b of plan) runs.push(runBatch(b.batch, plan, pool));
    const seconds = Number(((Date.now() - started) / 1000).toFixed(1));
    console.log(`test:batches - ${runs.length} batches, ${total} files:`);
    for (const r of runs) console.log(`  batch ${r.batch}: ${r.count} file(s), ${r.seconds}s, exit ${r.code}`);
    const worst = runs.reduce((a, b) => (b.seconds > a.seconds ? b : a), runs[0]);
    console.log(`test:batches - slowest batch ${worst.batch} at ${worst.seconds}s; exit ${runs.some((r) => r.code) ? 1 : 0}`);
    console.log(poolLine({ label: "test:batches", files: total, cap: pool.cap, cores: pool.cores, lanes: pool.lanes, asked: pool.asked, seconds, exit: runs.some((r) => r.code) ? 1 : 0 }));
    return runs.some((r) => r.code) ? 1 : 0;
  }

  const n = Number(target);
  if (!Number.isInteger(n) || n < 1 || n > BATCH_COUNT) {
    console.error(`test:batches - name 1 to ${BATCH_COUNT}, or all. Got ${target}.`);
    return 2;
  }
  return runBatch(n, plan, pool).code;
}

// An import (the test) must not run the suite; only the command line does.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exit(main(process.argv));
}
