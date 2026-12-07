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
//   node tools/test-batches.mjs 2 --concurrency 6   # one batch, a different parallelism
//
// An inherited red is NOT skipped or weakened: the batches run the tests as they are, and a batch's exit code is
// the runner's own. `npm run test:fast` (tools/test-changed.mjs) is the secondary, the tests a diff touches.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { testConcurrency } from "./test-concurrency.mjs";
import { NO_FORCE_EXIT } from "./test-force-exit.mjs";

// The three files that cannot take the flag, and the rule that decides which files take it, live in
// tools/test-force-exit.mjs: `test:changed` asks the same question of the same files, and a second copy of the
// answer would drift. Re-exported here because this module's own test and its callers read it from here.
export { NO_FORCE_EXIT };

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
// it into a queue. The number lives in tools/test-concurrency.mjs so this gate, `test:changed` and `test:module`
// cannot disagree about it.
export const DEFAULT_CONCURRENCY = testConcurrency();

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

// --test-force-exit on Node 26/Windows races the async close of the three files that close a raw HTTP server or the
// panel: libuv asserts `!(handle->flags & UV_HANDLE_CLOSING)` and a file whose tests all passed is reported failed
// (2026-11-30). Those files close their own handles and exit normally, so they run in the same batch WITHOUT the
// flag; every other file keeps it for the teardown-leak half. The set itself is in tools/test-force-exit.mjs.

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

// The forced half of a batch: `node --test --test-force-exit` with every file that can take it.
export function batchCommand(batch, plan = null, { root = ROOT, concurrency = DEFAULT_CONCURRENCY } = {}) {
  const files = forceFiles(batch, plan, root);
  if (!files.length) return { cmd: process.execPath, args: ["--test"], cwd: root, files: [], skipped: true };
  return {
    cmd: process.execPath,
    args: ["--test", "--test-force-exit", `--test-concurrency=${concurrency}`, ...files.map((f) => path.join(root, f))],
    cwd: root,
    files,
  };
}

// The safe half: no force exit; a per-test timeout still bounds a genuinely stuck test.
export function safeCommand(batch, plan = null, { root = ROOT, timeoutMs = 600000 } = {}) {
  const files = safeFiles(batch, plan, root);
  if (!files.length) return { cmd: process.execPath, args: ["--test"], cwd: root, files: [], skipped: true };
  return {
    cmd: process.execPath,
    args: ["--test", `--test-timeout=${timeoutMs}`, ...files.map((f) => path.join(root, f))],
    cwd: root,
    files,
  };
}

function runBatch(batch, plan, concurrency) {
  const b = plan.find((x) => x.batch === Number(batch));
  const started = Date.now();
  let code = 0;
  const force = batchCommand(batch, plan, { concurrency });
  if (!force.skipped) {
    console.log(`test:batch${batch} - ${force.files.length} file(s) with --test-force-exit --test-concurrency=${concurrency}`);
    const res = spawnSync(force.cmd, force.args, { cwd: force.cwd, stdio: "inherit" });
    code = code || (res.status ?? 1);
  }
  const safe = safeCommand(batch, plan);
  if (!safe.skipped) {
    console.log(`test:batch${batch} - ${safe.files.length} file(s) without force exit (they close their own handles)`);
    const res = spawnSync(safe.cmd, safe.args, { cwd: safe.cwd, stdio: "inherit" });
    code = code || (res.status ?? 1);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`test:batch${batch} - ${b.count} file(s), ${seconds}s, exit ${code}`);
  return { batch: Number(batch), count: b.count, seconds: Number(seconds), code };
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
  const concurrency = Number(flag("--concurrency")) > 0 ? Number(flag("--concurrency")) : DEFAULT_CONCURRENCY;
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
    for (const b of plan) console.log(`  batch ${b.batch}: ${b.count} file(s), ${b.first} .. ${b.last}`);
    return 0;
  }

  if (target === "all") {
    const runs = [];
    for (const b of plan) runs.push(runBatch(b.batch, plan, concurrency));
    console.log(`test:batches - ${runs.length} batches, ${total} files:`);
    for (const r of runs) console.log(`  batch ${r.batch}: ${r.count} file(s), ${r.seconds}s, exit ${r.code}`);
    const worst = runs.reduce((a, b) => (b.seconds > a.seconds ? b : a), runs[0]);
    console.log(`test:batches - slowest batch ${worst.batch} at ${worst.seconds}s; exit ${runs.some((r) => r.code) ? 1 : 0}`);
    return runs.some((r) => r.code) ? 1 : 0;
  }

  const n = Number(target);
  if (!Number.isInteger(n) || n < 1 || n > BATCH_COUNT) {
    console.error(`test:batches - name 1 to ${BATCH_COUNT}, or all. Got ${target}.`);
    return 2;
  }
  return runBatch(n, plan, concurrency).code;
}

// An import (the test) must not run the suite; only the command line does.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exit(main(process.argv));
}
