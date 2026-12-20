// The changed-set gate's command line: a wide selection must become several `node --test` runs rather than one argv
// the platform refuses.
//
// WHY THIS IS A TEST. The failure it pins is quiet at a glance: the old runner printed the whole set, exited 1 and
// had started nothing, because spawnSync answered ENAMETOOLONG - 294 file paths are 42,813 characters on Windows
// against a 32,767 ceiling, and 150 files (21,789 characters) spawned fine. Nothing in the suite noticed, because
// the packing rule lived inside a script nobody can import. It lives in tools/test-runs.mjs now, and the wiring
// test at the end keeps tools/test-changed.mjs using it.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ARGV_LIMIT, argvChars, budgetVerdict, CEILING_20_MIN, estimateSeconds, humanDuration, planRuns, SECONDS_PER_FILE } from "../tools/test-runs.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 294 paths shaped exactly like the ones the tool builds: this tree's absolute root, test/, and a real file name.
// The row that opened this work measured 294 selected files on a wide diff, so the fixture is that count.
const WIDE = readdirSync(path.join(ROOT, "test"))
  .filter((f) => f.endsWith(".test.js"))
  .sort()
  .slice(0, 294)
  .map((f) => path.join(ROOT, "test", f));

test("the default budget leaves room under the platform ceiling", () => {
  assert.ok(WIDE.length >= 200, `the tree holds the files this fixture is shaped like (found ${WIDE.length})`);
  if (process.platform === "win32") {
    // CreateProcess refuses the whole line past 32,767 characters; the budget is below it on purpose.
    assert.ok(ARGV_LIMIT < 32767, `the budget ${ARGV_LIMIT} must fit the Windows ceiling of 32,767`);
  }
  assert.ok(ARGV_LIMIT >= 4000, `the budget ${ARGV_LIMIT} must hold more than a handful of paths`);
});

test("a 294-file selection that cannot be one command line is packed into runs that each fit", () => {
  const limit = 20000;
  const total = argvChars(WIDE);
  assert.ok(total > limit, `the fixture is wider than the limit it is packed against (${total} chars)`);
  const runs = planRuns(WIDE, { limit });
  assert.ok(runs.length > 1, `a set of ${total} chars must take more than one run under ${limit}`);
  for (const run of runs) {
    assert.ok(argvChars(run) <= limit, `a run of ${argvChars(run)} chars exceeds the ${limit} budget`);
    assert.ok(run.length > 0, "no run is empty");
  }
  const packed = runs.flat();
  assert.equal(packed.length, WIDE.length, "packing must not drop or duplicate a file");
  assert.deepEqual(packed, WIDE, "packing keeps the selector's order");
  assert.equal(new Set(packed).size, packed.length);
});

test("the same rule at the real budget: every run fits and the whole set is there", () => {
  const runs = planRuns(WIDE);
  for (const run of runs) assert.ok(argvChars(run) <= ARGV_LIMIT, `a run of ${argvChars(run)} chars exceeds ${ARGV_LIMIT}`);
  assert.deepEqual(runs.flat(), WIDE);
  if (argvChars(WIDE) > ARGV_LIMIT) assert.ok(runs.length > 1, "a set past the budget is split");
});

test("a small set is one run, which is the shape 150 files keep", () => {
  const small = WIDE.slice(0, 3);
  const runs = planRuns(small);
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0], small);
  assert.deepEqual(planRuns([]), []);
});

test("a single path longer than the budget is its own run, never dropped and never a loop", () => {
  const long = `test/${"x".repeat(80)}.test.js`;
  const runs = planRuns([long], { limit: 10 });
  assert.deepEqual(runs, [[long]]);
  const mixed = planRuns(["test/a.test.js", long, "test/b.test.js"], { limit: 10 });
  assert.deepEqual(mixed.flat(), ["test/a.test.js", long, "test/b.test.js"]);
  for (const run of mixed) assert.equal(run.length, 1);
});

test("test-changed runs the packed set and prints one summary and one exit code", () => {
  const source = readFileSync(path.join(ROOT, "tools", "test-changed.mjs"), "utf8");
  assert.match(source, /import \{[^}]*planRuns[^}]*\} from "\.\/test-runs\.mjs"/, "the tool uses the one packing rule");
  assert.match(source, /planRuns\(files, \{ limit: argvLimit \}\)/, "the run packs the set at its budget");
  // One summary line, one process.exit for the whole set: the exit code is a fact about every run.
  assert.match(source, /test:changed - \$\{files\.length\} file\(s\), \$\{batches\}/, "one summary across the batches");
  assert.equal((source.match(/process\.exit\(exit\)/g) || []).length, 1, "one exit for the whole set");
  assert.doesNotMatch(source, /\.\.\.files\]/, "the whole set is never handed to one spawn");
});

// THE PLAN, BEFORE THE RUN (row 1349). 318 files were started against a 45 minute budget, batch 1 produced 1,921
// results and batch 2 never began; the worker had no line to read that would have said so first. The estimate is a
// range from two measured sets, and the budget is judged on the pessimistic end, because a plan that only fits when
// the host is lucky is the plan discovered at the budget.
test("the plan's estimate is a range, and the budget is judged on the pessimistic end", () => {
  assert.deepEqual(SECONDS_PER_FILE, { fast: 6.8, slow: 11.6 }, "the two measured rates are the constant");
  const { low, high } = estimateSeconds(100);
  assert.equal(low, 680, "100 files at 6.8 s/file");
  assert.equal(high, 1160, "100 files at 11.6 s/file");
  assert.deepEqual(estimateSeconds(0), { low: 0, high: 0 });
  assert.deepEqual(estimateSeconds(-5), { low: 0, high: 0 }, "a negative count is no files, never a negative duration");

  assert.equal(budgetVerdict({ count: 10, budget: 2700 }).state, "fits");
  assert.equal(budgetVerdict({ count: 100, budget: 900 }).state, "close", "the fast end fits and the slow end does not");
  assert.equal(budgetVerdict({ count: 400, budget: 2700 }).state, "over");
  assert.equal(budgetVerdict({ count: 400, budget: 2700 }).high, 4640, "the high end is what refused it");

  assert.equal(humanDuration(45), "45 s");
  assert.equal(humanDuration(720), "12 min");
  assert.equal(humanDuration(3900), "65 min", "a set under ninety minutes is read in minutes");
  assert.equal(humanDuration(7200), "2 h", "and a whole number of hours carries no zero minutes");
  assert.equal(humanDuration(7500), "2 h 5 min");
  assert.equal(CEILING_20_MIN, 1200, "the twenty minute ceiling docs/agents/driving-the-board.md names");
});

test("test-changed prints the plan before it runs, and takes the two subset knobs", () => {
  const source = readFileSync(path.join(ROOT, "tools", "test-changed.mjs"), "utf8");
  assert.match(source, /budgetVerdict\(\{ count: files\.length, budget \}\)/, "the plan is judged against a budget");
  assert.match(source, /test:changed - the plan: \$\{files\.length\} file/, "the plan line names the count");
  assert.match(source, /about \$\{humanDuration\(verdict\.low\)\} to \$\{humanDuration\(verdict\.high\)\}/, "the estimate is a range, printed");
  assert.match(source, /CEILING_20_MIN/, "the twenty minute ceiling is reported as its own fact");
  // The main() body prints the plan and only then awaits the run: the `--list` exit is before the first spawn.
  const planAt = source.indexOf("test:changed - the plan:");
  const runAt = source.indexOf("await run(files);");
  assert.ok(planAt > 0 && runAt > planAt, "the plan is printed before the set is run");
  assert.ok(source.indexOf("if (listOnly) process.exit(0);") < runAt, "and `--list` leaves before anything runs");
  // The two knobs, each narrows the set and each says so.
  assert.match(source, /const only = onlyArg === null/, "`--only` keeps the rules a worker names");
  assert.match(source, /only\.includes\(p\.how\)/, "`--only` filters the picks by the rule that made them");
  assert.match(source, /left out by --without/, "`--without` prints the changed path it dropped");
  assert.match(source, /hubLimit: deep \? Number\.POSITIVE_INFINITY : HUB_FANOUT/, "`--deep` is the only way back to the unbounded walk");
});

// THE FOUR LEVERS, EACH WIRED TO THE MODULE THAT OWNS IT. The numbers are that module's business (and its own test's);
// what this pins is that this command cannot quietly go back to a literal concurrency, a run with no force-exit, a
// start on a host another killed run loaded, or a child that outlives a kill.
test("test-changed takes its concurrency, its force-exit split, its reap and its watcher from the shared modules", () => {
  const source = readFileSync(path.join(ROOT, "tools", "test-changed.mjs"), "utf8");
  assert.match(source, /from "\.\/test-concurrency\.mjs"/, "one concurrency rule");
  assert.match(source, /`--test-concurrency=\$\{concurrency\}`/, "the flag carries the computed number");
  assert.doesNotMatch(source, /"--test-concurrency=4"/, "the inherited literal is gone from the argv");
  assert.match(source, /from "\.\/test-force-exit\.mjs"/, "one force-exit rule");
  assert.match(source, /splitForceExit\(runs\[i\]\)/, "every batch is split by it");
  assert.match(source, /"--test-force-exit"/, "the forced half runs with the flag");
  assert.match(source, /from "\.\/test-processes\.mjs"/, "one process rule");
  assert.match(source, /reapOrphans\(\{ root/, "a killed run's leftovers are reaped before the set is chosen");
  assert.match(source, /"test-sentinel\.mjs"/, "a watcher is started beside each run");
  assert.match(source, /detached: true/, "the watcher has to be detached to survive the kill it guards against");
  assert.match(source, /windowsHide: true/, "no console window for the watcher or the runner");
});
