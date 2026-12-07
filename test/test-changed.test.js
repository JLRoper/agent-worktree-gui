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

import { ARGV_LIMIT, argvChars, planRuns } from "../tools/test-runs.mjs";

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
