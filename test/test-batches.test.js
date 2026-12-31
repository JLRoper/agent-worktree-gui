// The four-batch gate: every test file on disk belongs to exactly one batch, and each batch is a real
// `node --test --test-force-exit` run over its own files.
//
// WHY THIS IS A TEST AND NOT A COMMENT. A batch table a new file can be added to and not be seen by is the silent
// skip this whole change exists to prevent: a test/*.test.js nobody batches is a test the gate never runs, and
// nothing says so. That is also why the boundaries are NAMES and not index numbers: a file added between two
// boundaries is counted the moment it is written, and a file deleted cannot renumber the others into the wrong
// batch.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { BATCH_COUNT, BOUNDARIES, DEFAULT_CONCURRENCY, NO_FORCE_EXIT, batchCommand, noForceExitLine, planBatches, safeCommand, testFilesOnDisk } from "../tools/test-batches.mjs";
import { hostCores, testPoolCap } from "../tools/test-concurrency.mjs";
import { ARGV_LIMIT } from "../tools/test-runs.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));

test("there are four batches, numbered one to four, and the table names exactly three cuts", () => {
  assert.equal(BATCH_COUNT, 4);
  assert.equal(BOUNDARIES.length, BATCH_COUNT - 1);
  const plan = planBatches(ROOT);
  assert.equal(plan.length, BATCH_COUNT);
  assert.deepEqual(
    plan.map((b) => b.batch),
    [1, 2, 3, 4],
  );
});

test("every test file on disk belongs to exactly one batch", () => {
  const onDisk = testFilesOnDisk(ROOT);
  const plan = planBatches(ROOT);
  const batched = plan.flatMap((b) => b.files);
  // A file batched twice, or batched and not on disk, is the one failure a plain count cannot see.
  assert.equal(new Set(batched).size, batched.length, "a test file is batched more than once");
  assert.deepEqual(batched, onDisk, "the batches are not exactly the test files on disk, in filename order");
  assert.equal(batched.length, onDisk.length);
  const missing = onDisk.filter((f) => !batched.includes(f));
  assert.deepEqual(missing, [], "a test file on disk is in no batch");
  const ghosts = batched.filter((f) => !onDisk.includes(f));
  assert.deepEqual(ghosts, [], "a batch names a file this tree does not have");
});

test("a file added between two boundaries lands in exactly one batch, without editing the table", () => {
  // The table is checked against a fixture tree, so the claim is about the rule and not about today's file list.
  const plan = planBatches(ROOT, { files: ["test/a.test.js", "test/m.test.js", "test/z.test.js"] });
  const batched = plan.flatMap((b) => b.files);
  assert.deepEqual(batched, ["test/a.test.js", "test/m.test.js", "test/z.test.js"]);
  assert.equal(new Set(batched).size, 3);
});

test("the boundaries are strictly increasing filenames in test/*.test.js", () => {
  const sorted = [...BOUNDARIES].sort();
  assert.deepEqual(BOUNDARIES, sorted, "the cuts are not in filename order");
  assert.equal(new Set(BOUNDARIES).size, BOUNDARIES.length);
  for (const cut of BOUNDARIES) assert.match(cut, /^test\/[a-z0-9-]+\.test\.js$/);
});

test("each batch runs its forced files with --test-force-exit and its network files without", () => {
  const plan = planBatches(ROOT);
  for (const b of plan) {
    const forced = batchCommand(b.batch, plan);
    const safe = safeCommand(b.batch, plan);
    const wantForce = b.files.filter((f) => !NO_FORCE_EXIT.has(f));
    const wantSafe = b.files.filter((f) => NO_FORCE_EXIT.has(f));
    if (wantForce.length) {
      assert.equal(forced.skipped, undefined, `batch ${b.batch} has forced files but no command`);
      for (const run of forced.runs) assert.ok(run.args.includes("--test-force-exit"), `batch ${b.batch} does not force exit its forced half`);
      assert.deepEqual(forced.runs.flatMap((r) => r.files), wantForce, `batch ${b.batch} forced half is not exactly its files`);
    } else {
      assert.equal(forced.skipped, true, `batch ${b.batch} has no forced files but built a command`);
    }
    if (wantSafe.length) {
      assert.equal(safe.skipped, undefined, `batch ${b.batch} has network files but no command`);
      for (const run of safe.runs) assert.ok(!run.args.includes("--test-force-exit"), `batch ${b.batch} forces the network half`);
      assert.deepEqual(safe.runs.flatMap((r) => r.files), wantSafe, `batch ${b.batch} network half is not exactly its files`);
    } else {
      assert.equal(safe.skipped, true, `batch ${b.batch} has no network files but built a command`);
    }
    assert.deepEqual([...forced.files, ...safe.files].sort(), b.files, `batch ${b.batch} does not cover its own files`);
    assert.ok(forced.files.length + safe.files.length > 0, `batch ${b.batch} is empty`);
  }
});

// The defect row 1199 names: a file argument was path.join(root, file), so a 91-character worktree root spent 91
// characters on each of batch 1's 292 files and the spawn was refused before any test ran. A command line is now the
// same length whatever the tree is called, and every run fits the platform's budget - flags included, because the
// budget is measured against the whole line and not against the paths alone.
test("a file argument is relative to the repo root, and every run fits the argv budget", () => {
  const plan = planBatches(ROOT);
  for (const b of plan) {
    for (const command of [batchCommand(b.batch, plan), safeCommand(b.batch, plan)]) {
      if (command.skipped) continue;
      assert.equal(path.resolve(command.cwd), path.resolve(ROOT), `batch ${b.batch} does not run from the repo root`);
      for (const run of command.runs) {
        const files = run.args.filter((a) => a.endsWith(".test.js"));
        for (const f of files) assert.ok(!path.isAbsolute(f), `batch ${b.batch} hands node an absolute path: ${f}`);
        assert.ok(run.argvChars <= ARGV_LIMIT, `batch ${b.batch} builds a ${run.argvChars}-char argv over the ${ARGV_LIMIT} budget`);
      }
    }
  }
});

test("a deep worktree root adds nothing to the command line", () => {
  const plan = planBatches(ROOT);
  const shallow = batchCommand(1, plan, { root: ROOT });
  const deep = batchCommand(1, plan, { root: path.join(ROOT, "0123456789".repeat(40)) });
  assert.ok(deep.cwd.length > 400, "the fixture root is not deep enough to have failed before");
  assert.deepEqual(deep.runs.map((r) => r.args), shallow.runs.map((r) => r.args), "the root's length reached the argv");
  assert.equal(deep.argvChars, shallow.argvChars);
  assert.ok(deep.argvChars < ARGV_LIMIT, `a ${deep.argvChars}-char argv still exceeds the ${ARGV_LIMIT} budget`);
});

test("a batch past the budget is packed into more than one run, in its own order", () => {
  const files = Array.from({ length: 12 }, (_, i) => `test/aa-budgeted-file-${String(i).padStart(2, "0")}.test.js`);
  const plan = planBatches(ROOT, { files });
  const command = batchCommand(1, plan, { limit: 120 });
  assert.ok(command.runs.length > 1, "a set past the budget stayed in one run");
  assert.deepEqual(command.runs.flatMap((r) => r.files), files, "packing dropped or reordered a file");
  assert.equal(command.files.length, files.length);
  for (const run of command.runs) assert.ok(run.files.length >= 1, "a run was left empty");
});

test("package.json declares the four batches, the run-all and the diff's own tests", () => {
  const scripts = packageJson.scripts;
  for (const n of [1, 2, 3, 4]) {
    const cmd = scripts[`test:batch${n}`];
    assert.equal(typeof cmd, "string", `package.json has no test:batch${n}`);
    assert.match(cmd, /tools\/test-batches\.mjs/, `test:batch${n} does not run the batch runner`);
    assert.match(cmd, new RegExp(`(^|\\s)${n}(\\s|$)`), `test:batch${n} does not name batch ${n}`);
  }
  assert.equal(typeof scripts["test:batches"], "string", "package.json has no test:batches");
  assert.equal(typeof scripts["test:fast"], "string", "package.json has no test:fast");
  assert.match(scripts["test:fast"], /tools\/test-changed\.mjs/, "test:fast is not the diff's own tests");
});

// Row 1364: the line describing the no-force-exit set said "the three files" while tools/test-force-exit.mjs held
// nine, and nothing read that sentence, so it went stale in silence. The count is the set's own size now, and these
// assertions are what keep a typed number from coming back: each hands the message a set of a DIFFERENT size, so a
// literal fails here instead of drifting off the list it claims to describe.
const printedCount = (line) => {
  const m = /^test:batches - (\d+) test file\(s\) run without --test-force-exit/.exec(line);
  assert.ok(m, `the no-force-exit line does not read as one: ${line}`);
  return Number(m[1]);
};

test("the no-force-exit line prints the set's own size, not a number typed into it", () => {
  assert.equal(printedCount(noForceExitLine(new Set(["test/a.test.js"]))), 1);
  const four = new Set(["test/a.test.js", "test/b.test.js", "test/c.test.js", "test/d.test.js"]);
  assert.equal(printedCount(noForceExitLine(four)), 4);
  // An entry added, and an entry removed: the printed number follows both with no edit to tools/test-batches.mjs.
  assert.equal(printedCount(noForceExitLine(new Set([...NO_FORCE_EXIT, "test/an-entry-a-later-row-adds.test.js"]))), NO_FORCE_EXIT.size + 1);
  assert.equal(printedCount(noForceExitLine(new Set([...NO_FORCE_EXIT].slice(1)))), NO_FORCE_EXIT.size - 1);
  // And the line a reader actually gets is the real set's size.
  assert.equal(printedCount(noForceExitLine()), NO_FORCE_EXIT.size, "the default line is not the real set's size");
});

// THE LANES ARE THE LANDING'S CAP, ON BOTH HALVES (rows 1647 and 1702). This gate used to open its own
// `--test-concurrency` at the per-run rule with no cap: a worker running `test:batch<N>` beside a landing put the
// host back where row 1647 found it. The forced half carried the flag, the half that cannot take
// `--test-force-exit` carried NO `--test-concurrency` at all - so those files ran at node's own default
// concurrency, fifteen on this host - and `--concurrency` was read twice, the first read splicing it out of `args`,
// which is how a documented `--concurrency 6` reached the argv as a zero. Everything below is read off the module
// and the plan, never written into the test as a host number.
test("both halves of every batch run at the landing's cap, and a narrower request is honoured", () => {
  const cap = testPoolCap();
  assert.equal(DEFAULT_CONCURRENCY, cap, "the batch gate's default is the landing's cap, not the per-run rule");
  const plan = planBatches(ROOT);
  for (const b of plan) {
    for (const command of [batchCommand(b.batch, plan), safeCommand(b.batch, plan)]) {
      if (command.skipped) continue;
      for (const run of command.runs) {
        assert.ok(run.args.includes(`--test-concurrency=${cap}`), `batch ${b.batch}'s argv does not carry the cap ${cap}`);
      }
    }
    // A request under the cap is the number the run uses, on both halves.
    const one = batchCommand(b.batch, plan, { concurrency: 1 });
    if (!one.skipped) for (const run of one.runs) assert.ok(run.args.includes("--test-concurrency=1"), "a narrower batch request is not honoured");
    const oneSafe = safeCommand(b.batch, plan, { concurrency: 1 });
    if (!oneSafe.skipped) for (const run of oneSafe.runs) assert.ok(run.args.includes("--test-concurrency=1"), "a narrower request is not honoured on the safe half");
  }
});

// The CLI's own line, on real output: the cap and the core count, `--lanes` narrowing it, and a wider request
// clamped with both numbers said out loud. `--list` runs nothing, so this is cheap and it is still the command a
// worker types.
test("--list prints the cap in force, honours --lanes, and says a clamped request out loud", () => {
  const cap = testPoolCap();
  const cores = hostCores();
  // NODE_TEST_CONTEXT is dropped on purpose: this test runs INSIDE `node --test`, and the command now stands down
  // when a runner's child holds that variable (a CLI, not a test file - row 1702). The command is spawned as the
  // command line here, so its environment is cleaned the same way test/test-module.test.js's harness cleans its own.
  const run = (extra) => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath, [path.join(ROOT, "tools", "test-batches.mjs"), "--list", ...extra], { encoding: "utf8", timeout: 120_000, windowsHide: true, env });
  };
  const plain = run([]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.ok(
    plain.stdout.includes(`test:batches - the landing's pool: cap ${cap} lane(s) on ${cores} core(s) (one lane per 4 cores), this run uses ${cap} at a time`),
    `the plan does not print the cap in force:\n${plain.stdout}`,
  );
  const one = run(["--lanes", "1"]);
  assert.ok(one.stdout.includes(`this run uses 1 at a time`), `--lanes 1 is not honoured:\n${one.stdout}`);
  assert.doesNotMatch(one.stdout, /CLAMPED/, "one lane is under the cap and is not a clamp");
  const wide = run(["--lanes", String(cap + 5)]);
  assert.ok(
    wide.stdout.includes(`the request for ${cap + 5} lane(s) is above the landing cap on ${cores} core(s), ${cap}; CLAMPED to ${cap}`),
    `a wider request is not said out loud:\n${wide.stdout}`,
  );
  // The old spelling still means lanes, and it is read once: a documented `--concurrency 1` is one lane, not zero.
  const legacy = run(["--concurrency", "1"]);
  assert.ok(legacy.stdout.includes("this run uses 1 at a time"), `--concurrency 1 did not resolve to one lane:\n${legacy.stdout}`);
});
