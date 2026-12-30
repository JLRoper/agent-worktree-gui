#!/usr/bin/env node
// `npm run test:changed` - the bounded validation an agent should run before a push.
//
// WHY THIS EXISTS. The most expensive thing a turn does on this machine is spawn a process: every test file is one
// `node` process, and the full suite is 591 of them. Measured on the panel's own logs, tool calls that ran a
// repo-wide command sat at the 300s terminal timeout and were retried - the five slowest terminal errors were 403s,
// 309s, 307s, 306s and 305s. A landing turn does not need 591 processes to answer "did I break what I touched"; it
// needs the files that NAME or IMPORT what changed.
//
// HOW THE SET IS CHOSEN. These tests are file-readers: a test slices the file it is about by its relative path
// (`public/app.js`, `lib/scheduler.js`) or imports it. So the set is every test whose text mentions a changed path -
// the same mapping the suite already encodes, read out of the tests themselves instead of a hand-kept table that
// would drift. The text match tries the repo-relative path and the bare file name, at least six characters.
//
// THE CHANGED TEST ITSELF IS IN THE SET. A test rarely writes its own path, so the text rule cannot see it, and
// nothing imports a test, so the import rule has nothing to walk: a diff touching only `test/settle-wake.test.js`
// selected an empty set, printed "no test names or imports any of them" and exited 0 - a green gate that never ran
// the test the diff changed (row 1339). The selector's SELF rule puts a changed test file in the set first, and its
// count is printed beside the other two, so a test-only diff is deliberately one file rather than accidentally none.
//
// ...and every test whose import chain REACHES a changed module, because a test of a module that imports the changed
// one never spells the changed path out. That rule was added on evidence: replayed against the last ten merged
// landings on origin/main, the text rule caught every DIRECT importer (0 missed in all ten - a direct import names
// the path) and missed second-order tests only, `test/pipeline-bench.test.js` for a change to lib/assistant.js and
// `test/agent-cleanup.test.js`, `test/verify-landed.test.js`, `test/worktree-release.test.js` for a change to
// lib/jobs.js. The replay table is docs/reports/focused-testing-replay-2026-11-09.md, and tools/test-select.mjs is
// the one mapping both this command and `test:module` use.
//
// WHAT IT IS NOT. It is not a gate and it does not replace the full suite before a landing: a change to a hub module
// reaches most of the suite by design (the widest here is 114 of 264 test files), and a change to `package.json` or
// `server.js` deserves the whole suite. `--list` prints the set so a turn can say what it ran, and an empty set is a
// sentence, not a silent pass.
//
// A VERSION LINE IS NOT A CHANGE (row 1377). Every landing carries a version bump, and 46 test files in this tree
// name `package.json`, so the bump alone selected all 46 - a four-file landing paid a gate of about 957 s for a
// movement no test can observe. The selector now reads WHAT changed: the changed file is set aside from the selection
// when the base's body and the body being landed are equal once `version` is removed (tools/package-json-change.mjs
// owns that comparison, and prints the sentence either way). A change to scripts, dependencies, devDependencies,
// engines, exports, files or bin still selects every reader, and so does any key this tree's tools have never heard
// of: the comparison is the whole object minus `version`, not a list of fields. Anything the rule cannot interpret -
// no base commit, an unparseable body, a state it cannot read - is a fallback to the old behaviour, because a false
// negative here is a hole in the gate.
//
// ONE SET, MORE THAN ONE RUN. A wide diff selects more file paths than one command line can hold - 294 files is
// 42,813 characters on Windows, whose ceiling is 32,767 for the whole line, and node refuses the spawn with
// ENAMETOOLONG. So the set is packed into runs that each fit (tools/test-runs.mjs) and every run is one
// `node --test`; the exit code and the summary are the whole set's, never the first run's. A red in any run is
// still a red after the later runs have answered, and a run that cannot start is reported by name.
//
// THE PLAN IS PRINTED BEFORE THE RUN, IN MINUTES (row 1349). The set, its three parts (the diff's own tests, by
// name, by import), the hubs the import walk refused to climb, the batches and an estimated wall clock all print
// before a single test process starts, and `--list` prints the same lines and runs nothing. The estimate is a
// range from two measured sets on this host (tools/test-runs.mjs), and the budget is judged on the pessimistic
// end. That is the difference row 1349 needed: 318 files were started and discovered at the budget, in batch 1,
// with batch 2 never reached, and a worker had no way to know before the run. Two knobs make a subset a choice
// rather than a guess: `--only self,text` narrows the set to the rules a worker believes in, and
// `--without <path>` leaves out a changed path they judge inert (a prompt-text edit in a hub module selects that
// hub's every consumer, which is honest about the import graph and wrong about that diff). Both are printed.
//
// WHAT MAKES A CLEAN RUN SLOW, and the four levers here (measured on this host in
// docs/reports/changed-suite-time-2.11.15.html):
//
//   1. FILE CONCURRENCY. The literal `--test-concurrency=4` was a leftover, not a measurement: this host is 16
//      logical cores and twelve of them idled for the whole run. The number comes from tools/test-concurrency.mjs
//      now - 8, the same bound the landing gate's four batches were measured at - and `--concurrency` overrides it.
//   2. A FILE THAT LINGERS. `node --test` waits for a file's process, not for its last test, so one file that
//      leaves a handle open holds its slot until the harness gives up: row 787 measured one at 99,975 ms after
//      five green tests. Every file that can take it now runs with `--test-force-exit` (tools/test-force-exit.mjs
//      holds the three that cannot on Node 26/Windows).
//   3. ORPHANS FROM A KILLED RUN. Windows has no process group, so the kill that ends a run leaves its descendants
//      alive; row 993 measured 39 of them, and the next seven tests failed as load flakes that pass alone. The run
//      now reaps them before it selects anything (tools/test-processes.mjs).
//   4. A KILLED RUN'S OWN CHILDREN. The same lack of a process group means nothing inside the run can clean up
//      after the run's death, so a detached watcher is started beside each `node --test` and kills its tree when
//      this process goes (tools/test-sentinel.mjs). A killed run takes its children with it.
//   5. A FILE WHOSE OWN TIME IS THE BOUND. Eight files at once is right for a suite that mostly waits, and wrong for
//      the two here whose own time is a large share of the child and test bounds they declare: both were measured red
//      under this concurrency and green alone, so each is given the host to itself, first and one at a time. The list
//      and the measurement beside each entry are the ALONE map below (row 1590).
//   6. TWO LANDINGS ON ONE HOST (row 1647). Every number above was measured for ONE landing, and a host that takes
//      eight lanes from one takes none from two: two landings overlapped on this 16 core host, their pools put
//      sixteen test processes on sixteen cores beside the panel, both landing parents and every panel a test boots -
//      the panel's own loop climbed into seconds, a ten minute landing took twenty, a child died as a libuv crash
//      (exit 3221226505) inside a batch whose file passed 15/15 alone, and three release numbers went to landings
//      that overlapped. So the pool has a CAP of its own, derived from this host's core count rather than guessed
//      (one lane per four logical cores, four here): two landings at once now share the eight lanes one used to take.
//      `--concurrency` may narrow the cap; a request ABOVE it is clamped and the clamp is printed, never obeyed. Every
//      run ends with the pool's own line - files selected, the cap, the lanes it used, the wall clock - so the next
//      concurrency question is answered by a number.
//
//   node tools/test-changed.mjs                 # vs origin/main, run what names the diff
//   node tools/test-changed.mjs --list          # print the set and the plan it would take, run nothing
//   node tools/test-changed.mjs --base HEAD~3   # a different base
//   node tools/test-changed.mjs --only self,text    # narrow the set to the rules a worker chooses
//   node tools/test-changed.mjs --without lib/jobs.js  # leave a changed path out (a prompt-text edit)
//   node tools/test-changed.mjs --deep          # climb the shared hubs too (the unbounded walk)
//   node tools/test-changed.mjs --budget 600    # judge the plan against a different ceiling, in seconds
//   node tools/test-changed.mjs --argv-limit 3000   # pack at a smaller command-line budget (proof and tuning)
//   node tools/test-changed.mjs --concurrency 2     # a NARROWER file concurrency; a wider one is clamped to the cap
//   node tools/test-changed.mjs --files test/a.test.js,test/b.test.js   # run exactly these - the set is named, not selected
//   node tools/test-changed.mjs --all           # the full suite (the same command as npm run test:full)
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { testConcurrency } from "./test-concurrency.mjs";
import { splitForceExit } from "./test-force-exit.mjs";
import { isAlive, killTree, reapOrphans } from "./test-processes.mjs";
import { changedPaths, HUB_FANOUT, selectTests } from "./test-select.mjs";
import { PACKAGE_JSON, versionOnlyPackageChange } from "./package-json-change.mjs";
import { ARGV_LIMIT, argvChars, budgetVerdict, CEILING_20_MIN, humanDuration, planRuns, SECONDS_PER_FILE } from "./test-runs.mjs";
import { landingGates } from "./landing-gates.mjs";

// A FILE THAT NEEDS THE HOST TO ITSELF, AND WHY A NAMED LIST IS THE RULE (row 1590). `node --test` starts up to
// `testConcurrency()` files at once, which is right for a suite that mostly waits on a child: a slot is a wait, and
// eight waits cost less than eight cores. It is wrong for a file whose OWN time is most of the bound it carries.
// Two files here were measured red under this runner's concurrency and green alone, and their numbers are below.
//
// WHY NOT THE OTHER TWO RULES. Widening the file's own bound is the first candidate and this tool cannot do it: the
// 420 s is TEST_TIMEOUT_MS, declared inside test/land-version-collision.test.js, and the 240 s that killed a child is
// RUN_TIMEOUT_MS in that same file - the batch spawns `node --test` and cannot reach either number. Raising them to
// the measured batch's cost (709.7 s for four parallel land-pr files) would move the red rather than fix it, and a
// test whose own bound has to be raised to pass under the gate is a test the gate has stopped bounding. Capping
// parallelism by CPU count is the second candidate and it was MEASURED and refused: the same file hit its 420 s bound
// with FOUR files in parallel on a 16-core host, so a CPU-count cap (8 here) is above the concurrency that was
// measured red, and a cap low enough to be safe (1) turns a 116-file gate into a serial run. What is left is the
// honest one: the file whose measurement says it needs the machine gets the machine, one at a time and first, and
// every other file keeps the batch. Each entry is a measurement, never a category - the same rule
// tools/test-force-exit.mjs uses for the files that cannot take --test-force-exit - and it carries its own numbers so
// a later reader can re-run the measurement instead of trusting the list.
const ALONE = new Map([
  [
    "test/land-version-collision.test.js",
    {
      measured: 456,
      solo: "456 s alone on 2026-12-29 (227.6 s + 76.3 s + 152.2 s, 3 pass, exit 0)",
      red: "the 420 s per-test bound at four files in parallel, and a 240 s child bound (node status -1) in a 116-file batch",
    },
  ],
  [
    "test/clarify-reask.test.js",
    {
      measured: 4,
      solo: "4.3 s alone on 2026-12-29 (8 pass, 0 fail, exit 0)",
      red: "its burst case under eight-way load, 8 pass 0 fail alone",
    },
  ],
]);

// THE LANDING'S POOL CAP, ONE NUMBER IN THIS ONE PLACE (row 1647). `tools/test-concurrency.mjs` answers how many
// lanes ONE landing may use on this host, and eight is that answer. It is not the answer to what the host can take: a
// lane here is not a core's worth of CPU (a test file boots a panel, pushes to a git sandbox or waits on a child
// server), and landings overlap. So a landing's own share is ONE LANE PER FOUR LOGICAL CORES - four on this 16 core
// host - which makes two landings at once cost the eight lanes one landing used to take, and leaves the rest for the
// panel, for the landing parents and for every `server.js` a test boots. The share is never above the per-run rule.
const CORES_PER_TEST_LANE = 4;

// A host too small to divide still gets lanes rather than a serial run: two on a four core machine, one on one core.
const MIN_TEST_LANES = 2;

// `available` is injectable so the rule can be read off a fixture instead of the machine that runs it; the pool takes
// its answer from the host, never from a number written at a call site.
function landingPoolCap(available = null) {
  let cores = Number(available);
  if (!Number.isFinite(cores) || cores < 1) {
    cores = Number(typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length);
  }
  if (!Number.isFinite(cores) || cores < 1) return 1;
  const share = Math.max(MIN_TEST_LANES, Math.floor(cores / CORES_PER_TEST_LANE));
  return Math.max(1, Math.min(testConcurrency(Math.floor(cores)), share));
}

// The repo-relative key a file is decided by, in the shape tools/test-force-exit.mjs uses: an absolute path under
// this root becomes `test/foo.test.js` whatever the worktree is called.
const repoPath = (file) => {
  const key = String(file).replace(/\\/g, "/");
  const at = key.lastIndexOf("test/");
  return at >= 0 ? key.slice(at) : key;
};

// The set, split by that list. `packed` is what planRuns sees, so an alone file is never in a batch's argv, and
// `alone` is run one at a time before it.
function splitAlone(files) {
  const alone = [];
  const packed = [];
  for (const file of files) (ALONE.has(repoPath(file)) ? alone : packed).push(file);
  return { alone, packed };
}

const args = process.argv.slice(2);
const has = (flag) => {
  const i = args.indexOf(flag);
  if (i === -1) return null;
  const value = args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : null;
  if (value) args.splice(i, 2);
  else args.splice(i, 1);
  return value ?? true;
};
const listOnly = has("--list") === true;
const all = has("--all") === true;
const base = has("--base") || "origin/main";
const limitArg = has("--argv-limit");
const argvLimit = typeof limitArg === "string" && Number(limitArg) > 0 ? Number(limitArg) : ARGV_LIMIT;
const concurrencyArg = has("--concurrency");
const cores = Number(typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length) || 1;
// THE CAP IS THE POOL'S ANSWER AND A REQUEST MAY ONLY NARROW IT (row 1647): `--concurrency` above the host's share is
// clamped to it and the clamp is printed, so a landing can never ask for the lanes that would saturate the machine.
const poolCap = landingPoolCap(cores);
const askedLanes = typeof concurrencyArg === "string" && Number(concurrencyArg) > 0 ? Math.floor(Number(concurrencyArg)) : null;
const clamped = askedLanes !== null && askedLanes > poolCap;
const concurrency = askedLanes === null ? poolCap : Math.min(askedLanes, poolCap);

// THE TWO KNOBS THAT MAKE A SUBSET A CHOICE (row 1349). `--only` keeps the picks one of the selector's rules made,
// and `--without` leaves a changed path out of the diff the selector reads. Both narrow the set and both say so in
// the printed plan, so the run a worker gets is the run the plan named.
const KINDS = ["self", "text", "import"];
const onlyArg = has("--only");
const only = onlyArg === null ? null : (typeof onlyArg === "string" ? onlyArg.split(",").map((s) => s.trim()).filter(Boolean) : [...KINDS]);
for (const kind of only || []) {
  if (!KINDS.includes(kind)) {
    console.log(`test:changed - --only ${only.join(",")} names an unknown part "${kind}"; the parts are ${KINDS.join(", ")}.`);
    process.exit(2);
  }
}
const without = [];
for (let again = has("--without"); again !== null; again = has("--without")) {
  if (typeof again === "string") without.push(again.trim().replace(/^\.\//, ""));
}
// A SET NAMED, NOT SELECTED (row 1590). The selector answers "which tests does this diff reach", and a proof of the
// batch's own shape needs a set no diff on this branch produces - a change to tools/land-pr.mjs is not in this
// branch's diff, so nothing here selects the four land-pr files. `--files` runs the paths it names through the same
// plan, the same alone rule and the same one summary, and says on its line that the diff and the selector were not
// read: a named set proves the runner, and it is never a claim about the gate's set.
const named = [];
for (let again = has("--files"); again !== null; again = has("--files")) {
  if (typeof again !== "string") {
    console.log("test:changed - --files needs a comma-separated list of test files, e.g. --files test/land-pr.test.js. Nothing was run.");
    process.exit(2);
  }
  named.push(...again.split(",").map((s) => s.trim().replace(/^\.\//, "")).filter(Boolean));
}
const deep = has("--deep") === true;
const budgetArg = has("--budget");
const budget = typeof budgetArg === "string" && Number(budgetArg) > 0 ? Number(budgetArg) : 2700;

// The ceiling is the budget a worker's turn runs under, and it is a number rather than a sentence because the
// plan is judged against it before anything starts. 2,700 s is the forty-five minutes rows 1339 and 1349 were
// given; a run past the twenty minutes docs/agents/driving-the-board.md names answers nothing at all, so a plan
// inside 2,700 s can still be past the ceiling that matters. `--budget` is how a worker says which one applies.
const root = path.resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const SENTINEL = path.join(root, "tools", "test-sentinel.mjs");

// The pid of the `node --test` child in flight, so a signal that reaches this process takes the tree down now rather
// than waiting for the watcher's next tick. A SIGKILL never reaches a handler, which is what the watcher is for.
let activeChild = null;
const stopNow = () => {
  if (activeChild) killTree(activeChild);
  process.exit(1);
};
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, stopNow);

const git = (...rest) => {
  try {
    return execFileSync("git", rest, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

// The pass a killed run's leftovers get before this one starts: thirty-nine of them made seven tests look red on a
// loaded host, and none of them are this run's business. A probe that cannot answer kills nothing.
const reaped = reapOrphans({ root, log: (line) => console.log(line) });
if (reaped.killed.length) {
  console.log(`test:changed - reaped ${reaped.killed.length} orphaned test process(es) from an earlier killed run`);
}

// ...AND THE PANELS THOSE RUNNERS STARTED. `reapOrphans` takes test runners, not the `server.js` children they started,
// and a sandbox panel keeps a port, a temp board and a share of the CPU for as long as it lives. `test:full` has always
// reaped them first; a focused run did not, and row 1142's measurement found sixty-nine dead sandbox directories and
// their survivors on this host with one run of the suite. The reaper only kills what it can prove (an old
// sandbox.json, a dead pid, and a live process whose own port and start time agree), so a run beside this one is not a
// candidate.
//
// NOT `--quiet`. That flag silences the sweep's own summary line, and the summary is the only place the count appears,
// so a quiet sweep would reap correctly and the run would have nothing to say about it. Its stdout is captured here and
// never reaches the console; this line is the one the reader sees.
const PANEL_REAPER = path.join(root, "tools", "reap-test-panels.mjs");
if (!process.env.WTGUI_TEST_SKIP_REAP) {
  try {
    const out = String(
      execFileSync(process.execPath, [PANEL_REAPER], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 120_000 }),
    ).trim();
    const removed = /dead sandbox dir\(s\) removed \((\d+)\)/.exec(out);
    if (removed && Number(removed[1]) > 0) console.log(`test:changed - reaped ${removed[1]} dead sandbox(es) a killed run left behind`);
    const reapedPanels = (out.match(/^reaped pid /gm) || []).length;
    if (reapedPanels > 0) console.log(`test:changed - reaped ${reapedPanels} sandbox panel(s) a killed run left behind`);
  } catch {
    /* a sweep that cannot answer reaps nothing, and is never the run's red */
  }
}

// THE LANDING GATES, BEFORE ANY TEST IS SELECTED (row 1280, row 1474, row 1497, row 1506, row 1508, row 1682). Seven
// checks, eight readings, and none of them reads the TEST selection: the selection rule cannot reach a subject that is
// the tree rather than one changed file - a changed sheet is named by no test unless that test happens to spell its
// file name, a doc that adds a path is named by none, a version anchor is named by none either, the queue card's cost
// row is drawn by a harness that nothing selected, a test pin left grepping a file a cut emptied is read by no test but
// its own, and a page that drifts into a shape a provider's content filter refuses is read by no test at all. Left to
// the selection, a receipt-less rule edit or an unrecorded absolute path was found by whichever later landing ran the
// gate by hand - which is how row 1218's .deliver-pop edits stayed red on main, row 1273's two records stopped the next
// push, row 1506's session-cost gate ran no check at all for weeks, row 1507's six stale pins sat behind a cut, and
// row 1682's shapes gate let a page add a hit and meet it only in a later red on main. They run here instead, whatever
// the diff selects, and they are the SAME checks a push meets: tools/absolute-paths.mjs is what .githooks/pre-push runs
// on the commit; the css split is read as BOTH its halves, its PIN (the sheets on disk against tools/css-split-pin.txt,
// the claim that nothing moved since it was written) and its ORIGIN (what `verify:css-split --stream` reads, a rule edit
// with no ACCEPTED_EDITS receipt); the anchor gate is tools/verify-version-tags.mjs read on both refs; the session-cost
// gate is tools/verify-session-cost.mjs, the queue card's session row and tally drawn from the shipped renderer; the
// stale-source-pin scan is tools/stale-source-pins.mjs, every test/*.test.js tokenized and each source binding resolved
// to the files it reads; and the shapes gate is tools/docs-shape-scan.mjs read over the change's own pages, refusing
// only a hit this change adds. The pin half takes the origin half's own measurement of the sheets, so the split is one
// scan of the files and two readings of it. A red stops the run before a test file starts, because the fix belongs in
// the commit being made, not after it. The set's last line is its total wall clock beside each check's own number, so
// the cost of a gate is read rather than guessed.
const gates = landingGates({ root, base });
console.log("test:changed - the landing gates, on this working tree:");
for (const l of gates.lines) console.log(`  ${l}`);
if (!gates.ok) {
  console.log(
    "test:changed - the landing gates refused above. A rule edit needs an ACCEPTED_EDITS receipt in " +
      "tools/verify-css-split.mjs; a sheet that moved since the pin was written needs the pin re-measured with " +
      "`node tools/verify-css-split.mjs --pin` and committed beside the sheets; a path a reader cannot open needs an " +
      "entry in tools/absolute-paths.allow; a version anchor needs its tag, or a class: allowed pin with a " +
      "written reason in tools/version-tags-pins.json, in the commit that makes the change - a pin of class: repair " +
      "is a failure, not a pass; a check the queue card's harness fails needs the page global named on it " +
      "(node tools/verify-session-cost.mjs prints the failing check and the name to hand in); a test pin whose " +
      "literal no file its binding reads carries needs the binding pointed at the file that carries the code now " +
      "(node tools/stale-source-pins.mjs names the test, the line and the file that has it); and a page shape this " +
      "change adds (the docs-shapes line names the page, the line and the masked text) needs the value rewritten so " +
      "it stops matching, or an entry in tools/docs-shape-baseline.json with the reason it stays - a shape the base " +
      "already carries never refuses here. No test file was run.",
  );
  process.exit(1);
}

// A NAMED SET RUNS HERE, BEFORE THE DIFF IS READ (row 1590). It is the path a proof of this runner's own shape takes:
// the same plan line, the same alone rule, the same one summary, with the set taken from the command line instead of
// from a diff. A path this tree does not hold, or a file that is not a test file, is refused by name before anything
// starts - a named set that silently ran nothing would read as a green gate.
if (named.length) {
  if (all) {
    console.log("test:changed - --files names a set and --all is the whole suite; name one of them.");
    process.exit(2);
  }
  const unique = [...new Set(named)];
  const missing = unique.filter((p) => !existsSync(path.join(root, p)));
  const notTests = unique.filter((p) => p.endsWith(".test.js") === false);
  if (missing.length || notTests.length) {
    if (missing.length) console.log(`test:changed - --files names ${missing.length} path(s) this tree does not hold: ${missing.join(", ")}`);
    if (notTests.length) console.log(`test:changed - --files names ${notTests.length} path(s) that are not a test file: ${notTests.join(", ")}`);
    console.log("  a named set is a test file under test/, e.g. test/land-pr.test.js. Nothing was run.");
    process.exit(2);
  }
  const namedFiles = unique.map((p) => path.join(root, p));
  console.log(`test:changed - ${namedFiles.length} file(s) named by --files; the diff and the selector were not read:`);
  for (const p of unique) console.log(`  ${p}`);
  printPlan(namedFiles);
  if (listOnly) process.exit(0);
  await run(namedFiles);
}

if (all) {
  const tests = readdirSync(path.join(root, "test")).filter((f) => f.endsWith(".test.js")).sort();
  await run(tests.map((f) => path.join(root, "test", f)));
}

// The diff a push would carry: committed since the merge base, plus whatever is staged or dirty in the tree. The
// second half matters because a turn usually asks this question BEFORE it commits. The parsing rule (status column,
// `old -> new` for a rename) lives in the selector beside the rules that read its answer, so both commands see one
// list of paths.
const mergeBase = git("merge-base", base, "HEAD") || base;
const changed = new Set(
  changedPaths([git("diff", "--name-only", mergeBase), git("diff", "--name-only", "--cached"), git("status", "--porcelain")]),
);

if (!changed.size) {
  console.log(`test:changed - no diff against ${base}; nothing to run.`);
  process.exit(0);
}

// The mapping itself lives in tools/test-select.mjs: the changed test itself, then the text mention, then the import
// chain. One call, so this command and `test:module` cannot disagree about what "the set" means. `--deep` restores
// the unbounded walk for a reader who wants to see what the hub guard took out; `--without` narrows the diff first,
// so the selector never hears about a changed path the worker judged inert.
const leftOut = [...changed].filter((p) => without.some((w) => p === w || p.endsWith(`/${w}`)));
for (const p of leftOut) changed.delete(p);
if (leftOut.length) {
  console.log(`test:changed - ${leftOut.length} changed path${leftOut.length === 1 ? "" : "s"} left out by --without: ${leftOut.join(", ")}`);
}

// A VERSION BUMP IS NOT A CHANGE TO ANYTHING A TEST READS (row 1377). 46 test files in this tree name package.json,
// and every landing carries a version bump, so the version line alone used to select all 46: a four-file landing paid
// a gate of about 957 s for a movement no test can observe. The rule (tools/package-json-change.mjs) is that the
// changed file is the SAME change when the base's body and the body being landed are equal once `version` is removed.
// Anything it cannot interpret - no base, an unparseable body, a state it cannot read - keeps package.json in the
// set, because a false negative here is a hole in the gate. A real change to scripts, dependencies, engines,
// exports, files, bin, or any key this file has never heard of still selects every reader, exactly as it did.
const packageJson = changed.has(PACKAGE_JSON) ? versionOnlyPackageChange({ root, base: mergeBase, git }) : null;
const forSelection = [...changed];
if (packageJson) {
  if (packageJson.inert) {
    const at = forSelection.indexOf(PACKAGE_JSON);
    if (at !== -1) forSelection.splice(at, 1);
    console.log(`test:changed - ${PACKAGE_JSON} is in the diff but ${packageJson.reason}, so it selects nothing by itself;`);
    console.log("  a change to scripts, dependencies, engines, exports, files or bin would select every test that names it.");
  } else {
    console.log(`test:changed - ${PACKAGE_JSON} changed beyond its version (${packageJson.reason}); every test that names it is selected.`);
  }
}

const { picked, cut } = selectTests({
  root,
  changed: forSelection,
  hubLimit: deep ? Number.POSITIVE_INFINITY : HUB_FANOUT,
});

// The picks as the plan will run them: `--only` keeps the rules a worker names and reports the rest.
const chosen = only === null ? picked : picked.filter((p) => only.includes(p.how));
const counts = { self: 0, text: 0, import: 0 };
for (const { how } of chosen) counts[how] += 1;
const bySelf = counts.self;
const byText = counts.text;
const byImport = counts.import;

const shown = new Set(changed);
console.log(`test:changed - ${shown.size} changed file${shown.size === 1 ? "" : "s"} against ${base}:`);
for (const p of [...shown].sort().slice(0, 20)) console.log(`  ${p}`);
if (shown.size > 20) console.log(`  ... and ${shown.size - 20} more`);
if (!chosen.length) {
  const narrowed = only === null ? "" : ` with --only ${only.join(",")}`;
  console.log(`test:changed - no test names or imports any of them${narrowed}. That is a sentence, not a pass: run npm run test:full if the change is broad.`);
  process.exit(0);
}
const parts = [`${byText} by name`, `${byImport} by import`];
if (bySelf) parts.unshift(`${bySelf} is the diff's own test${bySelf === 1 ? "" : "s"}`);
console.log(
  `test:changed - ${chosen.length} test file${chosen.length === 1 ? "" : "s"} selected (${parts.join(", ")}):`,
);
for (const { file, how, because } of chosen) {
  console.log(`  ${file}  (${how === "self" ? "is" : how === "import" ? "imports" : "names"} ${because})`);
}
if (only !== null && chosen.length !== picked.length) {
  const dropped = picked.length - chosen.length;
  const kept = KINDS.filter((k) => only.includes(k)).join(",");
  console.log(`test:changed - --only ${kept} left ${dropped} pick${dropped === 1 ? "" : "s"} out of the set`);
}

// THE HUBS THE WALK DID NOT CLIMB. A module this many test files import directly is shared, and a change beneath it
// cannot be answered by running all of its consumers (row 1349: one leaf reached 332 test files that way). Printed
// by name and by fan-out, because a cut nobody can see reads exactly like a diff that reached nothing.
if (cut.length) {
  console.log(
    `test:changed - the import walk stopped at ${cut.length} shared hub${cut.length === 1 ? "" : "s"} ` +
      `(${HUB_FANOUT} or more test files import one directly; --deep climbs them):`,
  );
  for (const hub of [...cut].sort((a, b) => b.tests - a.tests || a.module.localeCompare(b.module))) {
    console.log(`  ${hub.module}  (${hub.tests} test file${hub.tests === 1 ? "" : "s"} import it directly)`);
  }
}

const files = chosen.map((p) => path.join(root, p.file));
// THE PLAN, THE ALONE FILES AND THE BUDGET, IN ONE PLACE, BEFORE ANY TEST STARTS (rows 1349 and 1590): the printed
// plan is the run that follows, for a selected set and for a set named with --files.
printPlan(files);
if (listOnly) process.exit(0);
await run(files);

// THE PLAN, IN MINUTES, BEFORE ANY TEST STARTS (row 1349), and the files that run alone (row 1590). A worker reads
// this and decides; the alternative, which row 1349 measured, is finding out at the budget with the later batches
// never started. The estimate is the PACKED set's, at the rate tools/test-runs.mjs measured; an alone file's own
// measured cost is printed as its own fact rather than folded into a rate that was never measured on it.
function printPlan(files) {
  const { alone, packed } = splitAlone(files);
  const runs = planRuns(packed, { limit: argvLimit });
  const batches = runs.length + alone.length;
  console.log(
    `test:changed - the set is ${files.length} file${files.length === 1 ? "" : "s"}: ${packed.length} packed into ` +
      `${runs.length} run${runs.length === 1 ? "" : "s"} (${argvChars(packed)} argv chars within ${argvLimit})` +
      (alone.length ? ` and ${alone.length} run alone` : ""),
  );
  if (alone.length) {
    const total = alone.reduce((n, f) => n + (ALONE.get(repoPath(f)).measured || 0), 0);
    console.log(
      `test:changed - ${alone.length} file${alone.length === 1 ? "" : "s"} run ALONE, one at a time with the host to itself, ` +
        `before the batch (${humanDuration(total)} measured; that cost is outside the estimate below):`,
    );
    for (const file of alone) console.log(`  ${repoPath(file)}  (${ALONE.get(repoPath(file)).solo})`);
  }
  const verdict = budgetVerdict({ count: packed.length, budget });
  const range = `about ${humanDuration(verdict.low)} to ${humanDuration(verdict.high)} at ${SECONDS_PER_FILE.fast} to ${SECONDS_PER_FILE.slow} s/file`;
  const state =
    verdict.state === "fits"
      ? `fits the ${humanDuration(budget)} budget`
      : verdict.state === "close"
        ? `is close: the fast end fits the ${humanDuration(budget)} budget and the slow end does not`
        : `is OVER the ${humanDuration(budget)} budget`;
  console.log(
    `test:changed - the plan: ${files.length} file${files.length === 1 ? "" : "s"} in ${batches} batch${batches === 1 ? "" : "es"} ` +
      `(${[...runs.map((r) => r.length), ...alone.map(() => "1 alone")].join(" + ")}), ${range}: ${state}`,
  );
  if (verdict.state !== "fits") {
    console.log(
      "test:changed - narrow it knowingly: --only self,text keeps the rules you believe in, --without <changed path> drops one " +
        "you judge inert, --budget <seconds> states your own ceiling, or npm run test:module <file> runs one file's set. " +
        "The rate is a property of the set as much as of the count (this gate's own 10 file set measured 485 s on this host, " +
        "48.5 s/file, against the 11.6 above), so read the estimate as a floor on a loaded host, not as a promise.",
    );
  }
  // The second ceiling, and the one a worker is actually cancelled by: a suite run past twenty minutes answers nothing
  // (docs/agents/driving-the-board.md). A plan judged against a 45 minute turn budget can still be past this one, and
  // a worker should hear that now, not at the cancellation.
  if (verdict.low + alone.reduce((n, f) => n + (ALONE.get(repoPath(f)).measured || 0), 0) > CEILING_20_MIN) {
    console.log(
      `test:changed - even the fast end is past the ${humanDuration(CEILING_20_MIN)} ceiling a cancelled suite run answers nothing at; ` +
        "the set is honest, the run is not affordable. Narrow it or run the full suite deliberately.",
    );
  }
  console.log(
    `test:changed - ${concurrency} file(s) at a time on ${cores} core(s), this host's landing cap ${poolCap} ` +
      `(one lane per ${CORES_PER_TEST_LANE} cores); ` +
      (alone.length ? `${alone.length} alone file(s) at 1; ` : "") +
      "--test-force-exit on every file that can take it",
  );
  // A REQUEST ABOVE THE CAP IS CLAMPED AND SAID, NOT OBEYED (row 1647). Silence here would be a landing that asked for
  // sixteen lanes, got four, and reported nothing - the exact shape that let two landings saturate this host.
  if (clamped) {
    console.log(
      `test:changed - --concurrency ${askedLanes} asked for ${askedLanes} lane(s) and the landing cap on ${cores} core(s) is ` +
        `${poolCap}; CLAMPED to ${poolCap} rather than obeyed, so a landing cannot saturate the host`,
    );
  }
}

// One `node --test` run, waited on by promise so the watcher can be released when it ends. The watcher is the piece
// that survives this process: it is detached on purpose, because a watcher inside the tree is killed by the same
// kill that removed the runner, and then nothing is left to take the tree down. `lanes` is the run's own concurrency:
// an alone file is given 1, so its children are not sharing the host with seven sibling files (row 1590).
function runOne(batch, forceExit, lanes = concurrency) {
  return new Promise((resolve) => {
    const argv = ["--test", `--test-concurrency=${lanes}`, "--test-timeout=600000", ...(forceExit ? ["--test-force-exit"] : []), ...batch];
    const child = spawn(process.execPath, argv, { cwd: root, stdio: "inherit", windowsHide: true });
    if (!child.pid) {
      console.log(`test:changed - a run of ${batch.length} file(s) did not start`);
      resolve(1);
      return;
    }
    activeChild = child.pid;
    const guard = spawn(
      process.execPath,
      [SENTINEL, "--parent", String(process.pid), "--up", String(process.ppid), "--target", String(child.pid), "--root", root],
      {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      },
    );
    guard.unref();
    // A watcher that cannot start must not take the run down with it: the run is the reader's, the watcher is a
    // safety net, and its failure is the run's noise, not its red.
    guard.on("error", () => {});
    const release = () => {
      activeChild = null;
      try {
        process.kill(guard.pid);
      } catch {
        /* the watcher saw the target go and left on its own */
      }
    };
    child.on("error", (e) => {
      release();
      console.log(`test:changed - a run of ${batch.length} file(s) did not start: ${e.code || e.message}`);
      resolve(1);
    });
    child.on("exit", (code, signal) => {
      release();
      resolve(signal ? 1 : (code ?? 1));
    });
  });
}

async function run(files) {
  const started = Date.now();
  const { alone, packed } = splitAlone(files);
  const runs = planRuns(packed, { limit: argvLimit });
  const batchCount = runs.length + alone.length;
  let failed = 0;
  let exit = 0;
  // THE ALONE FILES FIRST, ONE AT A TIME (row 1590). First, because the file whose own measurement says it needs the
  // machine should get the quietest host this run will have, and because a run cancelled at the twenty minute ceiling
  // has then already paid the file that cannot survive a shared one. One at a time at one lane is the whole fix: the
  // file that answers in 456 s alone took 709.7 s and a 420 s red when three other land-pr files shared the host.
  for (const file of alone) {
    // The shell that started this run is the reader's hand on it, exactly as in the batch below.
    if (!isAlive(process.ppid)) {
      console.log("test:changed - the shell that started this run is gone; stopping before the alone files.");
      process.exit(exit || 1);
    }
    const name = repoPath(file);
    console.log(`test:changed - alone: ${name} (${ALONE.get(name).solo}), with the host to itself at 1 lane`);
    const { forced, safe } = splitForceExit([file]);
    const parts = [
      { batch: forced, forceExit: true },
      { batch: safe, forceExit: false },
    ];
    for (const part of parts) {
      if (!part.batch.length) continue;
      const code = await runOne(part.batch, part.forceExit, 1);
      if (code !== 0) {
        failed += 1;
        if (!exit) exit = code;
      }
    }
  }
  for (let i = 0; i < runs.length; i += 1) {
    // The shell that started this run is the reader's hand on it. When it is gone - a terminal call timed out, a turn
    // ended - nobody is left to read this output or act on the exit code, and the watcher is already taking the batch
    // down; stopping here is what makes the whole tree go with one kill instead of a run of doomed batches.
    if (!isAlive(process.ppid)) {
      console.log(`test:changed - the shell that started this run is gone; stopping after ${i} batch${i === 1 ? "" : "es"}.`);
      process.exit(exit || 1);
    }
    if (batchCount > 1) {
      console.log(`test:changed - batch ${alone.length + i + 1}/${batchCount}: ${runs[i].length} file(s), ${argvChars(runs[i])} argv chars`);
    }
    // The forced half first: it is the bulk of every batch, and the three files that cannot take the flag are
    // leaves whose own cost is small. Two runs, one exit code and one summary - the summary is the set's.
    const { forced, safe } = splitForceExit(runs[i]);
    const parts = [
      { batch: forced, forceExit: true },
      { batch: safe, forceExit: false },
    ];
    for (const part of parts) {
      if (!part.batch.length) continue;
      if (!part.forceExit) {
        console.log(`test:changed - ${part.batch.length} file(s) in this batch run without --test-force-exit (they close their own handles)`);
      }
      const code = await runOne(part.batch, part.forceExit);
      if (code !== 0) {
        failed += 1;
        if (!exit) exit = code;
      }
    }
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const batches = `${batchCount} batch${batchCount === 1 ? "" : "es"}`;
  const red = failed ? `, ${failed} failed` : "";
  console.log(`test:changed - ${files.length} file(s), ${batches}${red}, ${seconds}s, exit ${exit}`);
  // THE POOL'S OWN LINE, ONE PER LANDING RUN (row 1647): files selected, the cap this host allows, the lanes the run
  // actually used and its wall clock. That is the whole of the next concurrency question, and it is a number here
  // rather than a feeling in a later brief.
  console.log(
    `test:changed - the landing's pool: ${files.length} file(s) selected, cap ${poolCap} lane(s) on ${cores} core(s)` +
      `${clamped ? ` (--concurrency ${askedLanes} clamped to ${poolCap})` : ""}, ${concurrency} at a time, ${seconds}s wall, exit ${exit}`,
  );
  process.exit(exit);
}
