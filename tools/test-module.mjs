#!/usr/bin/env node
// `npm run test:module <path>` - the tests that name or import ONE file, so a cut can be checked without the suite.
//
// WHY. `test:changed` answers "what did this whole diff touch", and for a broad diff the honest answer is most of
// the suite. A worker checking one cut - a helper it just wrote, a branch it just moved - wants the opposite: the
// few tests that read THAT file. Naming the file is the cheapest possible brief, and the selector already knows how
// to follow it: this command is the same mapping as `test:changed` with a one-file change set.
//
// A TEST FILE NAMED IS THE SET. `npm run test:module test/jobs.test.js` runs that test and nothing else: a reader who
// names a test has already said which one they mean, and the import rule has nothing to add (nothing imports a test).
// tools/test-select.mjs carries the same decision as its SELF rule, so a DIFF touching only a test selects that test
// too; this command keeps its own "named" wording for the one file the reader named.
//
// AN EMPTY SET IS A SENTENCE. A file no test names or imports answers so, and exits 0: a module with no test is a
// finding to say out loud, not a silent pass and not a failure of the command.
//
// WHY RELATIVE PATHS, AND WHY STILL A PACKER. `node --test` is given a set of files on ONE command line, and the
// platform refuses a line it cannot hold: Windows' CreateProcess ceiling is 32,767 characters for the whole line and
// spawnSync answers ENAMETOOLONG with nothing run at all. The batches lost that ceiling first (row 1199): absolute
// paths spent the worktree's own path length on every file, so a deep tree pushed the line over and `npm run
// test:batch1` printed `0.0s, exit 1` having started nothing. This command had the same shape one tool over - every
// argument built with path.join(root, file) - and a set that fits today is the shape that turns into a mystery exit
// 1 later, when the tree path grows or the set widens. So the same two changes: the files are passed RELATIVE to the
// repo root with `cwd` set to it, so a file argument is `test/foo.test.js` whatever the worktree is called, and the
// set is packed into as many `node --test` runs as the budget needs, by the same rule `test:changed` and the
// batches pack with (tools/test-runs.mjs `planRuns`). The tool prints the set's argv length, and each run's when it
// needed more than one, so a reader sees the number the ceiling is measured against rather than inferring it from a
// silence. A run that cannot start is reported by the name the platform gave it, never as a bare exit 1.
//
//   npm run test:module lib/jobs.js            # run what names or imports lib/jobs.js
//   npm run test:module lib/jobs.js --list     # print the set and the runs it would take, run nothing
//   npm run test:module jobs.js --list         # a bare name resolves when it is unique in the tree
//   npm run test:module lib/jobs.js --lanes 1  # one file at a time: narrower than the landing cap, and said so
//   npm run test:module lib/jobs.js --argv-limit 3000   # pack at a smaller budget (proof and tuning)
//   npm run test:module lib/jobs.js --root <another checkout>   # another tree (the tests use this)
//
// THE LANES ARE THE LANDING'S POOL'S NUMBER (row 1702). This command used to start `node --test` at the per-run rule
// with no cap and no ears: a worker running it beside a landing put the host back where row 1647 found it. The cap,
// the core count, the lanes a request resolves to and the line printed at the end of a run all come from
// tools/test-concurrency.mjs - the same import and the same line `test:changed` and `test:batch<N>` print - so
// `--lanes` narrows the cap, a wider request is clamped and said, and the run's own line quotes the cap it ran under.
//
// Exit codes: the run's own status; 2 for a path this tree does not have (or one that names more than one file); 0
// for a set that is empty.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { clampLine, poolCapLine, poolLine, testLanes, testPoolCap } from "./test-concurrency.mjs";
import { resolveTarget, selectTests } from "./test-select.mjs";
import { ARGV_LIMIT, planRuns } from "./test-runs.mjs";

// A CLI, NOT A TEST FILE (row 1702). tools/verify-landing.mjs matches every `test-*` script in this repository by
// name and runs it with `node --test`, which sets NODE_TEST_CONTEXT in the child. This command's body IS the run, so
// under that runner it must do nothing: without this line `node --test tools/test-module.mjs` called main() with no
// target, exited 2, and the landing receipt refused the landing with "tools/test-module.mjs FAILS (0 pass, 1 fail)".
// The file's real tests are test/test-module.test.js, and they run; the three runners defuse the rule the same way.
// The entry check matters: a test file IMPORTS this module inside a runner's child, and only the file the runner was
// pointed at may stand down.
const isEntryFile = () =>
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (process.env.NODE_TEST_CONTEXT && isEntryFile()) process.exit(0);

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The whole argv a run costs - the executable, every flag and every path, one space between each. This is the number
// the platform's ceiling is measured against; the sum of the paths alone leaves out the runner and its flags.
export function runArgvChars(cmd, args) {
  return [cmd, ...args].reduce((n, a) => n + String(a).length + 1, 0);
}

// The set for one target: a test named is the set, anything else is what names or imports it. `error` carries the
// refusal the caller prints, so the resolution rule reads the same whether a tree has the file or not.
export function moduleSet(root, target) {
  const resolved = resolveTarget(root, target);
  if (resolved.error) return { error: resolved.error, candidates: resolved.candidates || [] };
  const set = /^test\/(?:.+\.)?test\.js$/.test(resolved.file)
    ? [{ file: resolved.file, how: "named", because: "itself" }]
    : selectTests({ root, changed: [resolved.file] }).picked;
  return { file: resolved.file, set };
}

// The set as the runs it takes: `node --test` over paths RELATIVE to `root`, cwd the root, packed by
// tools/test-runs.mjs into as many runs as `limit` allows. `files` is the whole set and `runs` is what a caller
// spawns, so the plan a reader sees and the processes that start are the same list in the same order.
export function moduleCommand(files, { root = ROOT, concurrency = testPoolCap(), limit = ARGV_LIMIT } = {}) {
  if (!files.length) return { cmd: process.execPath, cwd: root, files: [], runs: [], limit, argvChars: 0, skipped: true };
  const flags = ["--test", `--test-concurrency=${concurrency}`];
  const runs = planRuns(files, { limit }).map((chunk) => {
    const args = [...flags, ...chunk];
    return { cmd: process.execPath, args, cwd: root, files: chunk, argvChars: runArgvChars(process.execPath, args) };
  });
  return { cmd: process.execPath, cwd: root, files, runs, limit, argvChars: runs.reduce((n, r) => n + r.argvChars, 0) };
}

// One spawn per packed run, sequentially. A run that cannot start is reported by the name the platform gave it: a
// bare `exit 1` with nothing on the line saying why reads as a red suite that never ran.
function spawnRuns(command) {
  let code = 0;
  for (let i = 0; i < command.runs.length; i += 1) {
    const run = command.runs[i];
    if (command.runs.length > 1) {
      console.log(`test:module - run ${i + 1}/${command.runs.length}: ${run.files.length} file(s), ${run.argvChars} argv chars`);
    }
    const res = spawnSync(run.cmd, run.args, { cwd: run.cwd, stdio: "inherit" });
    if (res.error) {
      console.error(`test:module - run ${i + 1} of ${command.runs.length} did not start: ${res.error.code || res.error.message}`);
      code = code || 1;
      continue;
    }
    code = code || (res.status ?? 1);
  }
  return code;
}

export function main(argv) {
  const args = argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    if (i === -1) return null;
    const value = args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : null;
    if (value) args.splice(i, 2);
    else args.splice(i, 1);
    return value ?? true;
  };

  const listOnly = flag("--list") === true;
  const rootArg = flag("--root");
  const limitArg = flag("--argv-limit");
  // ONE LANES DECISION (row 1702): `--lanes` is what all three runners take, `--concurrency` is accepted because it
  // is what this command and `test:changed` documented, and the answer - cap, cores, lanes, clamp - comes from
  // tools/test-concurrency.mjs so this run and a landing beside it cannot disagree about how many files may start.
  const lanesArg = flag("--lanes");
  const concurrencyArg = flag("--concurrency");
  const pool = testLanes({ asked: lanesArg !== null ? lanesArg : concurrencyArg });
  const limit = typeof limitArg === "string" && Number(limitArg) > 0 ? Number(limitArg) : ARGV_LIMIT;
  const root = typeof rootArg === "string" && rootArg ? path.resolve(rootArg) : ROOT;
  const target = args.find((a) => !a.startsWith("--"));

  if (!target) {
    console.error("test:module - name one file or module: npm run test:module <path> [--lanes <n>] [--list] [--argv-limit <n>] [--root <dir>]");
    return 2;
  }

  const chosen = moduleSet(root, target);
  if (chosen.error) {
    console.error(`test:module - ${chosen.error}.`);
    for (const c of chosen.candidates || []) console.error(`  ${c}`);
    if (!(chosen.candidates || []).length) console.error("  give a path this tree has, relative to its root, or a bare file name that is unique in it.");
    return 2;
  }

  const set = chosen.set;
  console.log(`test:module - ${chosen.file}: ${set.length} test file${set.length === 1 ? "" : "s"} name or import it.`);
  for (const { file, how, because } of set) {
    console.log(`  ${file}  (${how === "named" ? "named" : how === "import" ? "imports" : "names"} ${because})`);
  }
  if (!set.length) {
    console.log("test:module - nothing in test/ names or imports it. That is a finding, not a pass: say so in the report.");
    return 0;
  }

  const command = moduleCommand(set.map((s) => s.file), { root, limit, concurrency: pool.lanes });
  console.log(
    `test:module - the set is ${command.argvChars} argv chars in ${command.runs.length} run${command.runs.length === 1 ? "" : "s"} ` +
      `within ${limit}, relative paths from the repo root`,
  );
  // The cap in force, from the same function the run's own line uses, so `--list` and a run cannot disagree.
  console.log(poolCapLine({ label: "test:module", cap: pool.cap, cores: pool.cores, lanes: pool.lanes }));
  if (pool.clamped) console.log(clampLine({ label: "test:module", asked: pool.asked, cap: pool.cap, cores: pool.cores }));
  if (listOnly) return 0;

  const started = Date.now();
  const code = spawnRuns(command);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`test:module - ${set.length} file(s), ${command.argvChars} argv chars, ${command.runs.length} run${command.runs.length === 1 ? "" : "s"}, ${seconds}s, exit ${code}`);
  // THE SAME POOL LINE THE LANDING PRINTS (rows 1647 and 1702).
  console.log(poolLine({ label: "test:module", files: set.length, cap: pool.cap, cores: pool.cores, lanes: pool.lanes, asked: pool.asked, seconds, exit: code }));
  return code;
}

// An import (the test) must not run the set; only the command line does.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exit(main(process.argv));
}
