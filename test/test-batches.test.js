// The four-batch gate: every test file on disk belongs to exactly one batch, and each batch is a real
// `node --test --test-force-exit` run over its own files.
//
// WHY THIS IS A TEST AND NOT A COMMENT. A batch table a new file can be added to and not be seen by is the silent
// skip this whole change exists to prevent: a test/*.test.js nobody batches is a test the gate never runs, and
// nothing says so. That is also why the boundaries are NAMES and not index numbers: a file added between two
// boundaries is counted the moment it is written, and a file deleted cannot renumber the others into the wrong
// batch.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { BATCH_COUNT, BOUNDARIES, batchCommand, planBatches, testFilesOnDisk } from "../tools/test-batches.mjs";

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

test("each batch runs node --test --test-force-exit with exactly its own files", () => {
  const plan = planBatches(ROOT);
  for (const b of plan) {
    const run = batchCommand(b.batch, plan);
    assert.equal(run.cmd, process.execPath);
    assert.equal(run.args[0], "--test");
    assert.ok(run.args.includes("--test-force-exit"), `batch ${b.batch} does not force exit`);
    const files = run.args.filter((a) => a.endsWith(".test.js"));
    assert.deepEqual(
      files.map((f) => f.replace(/\\/g, "/").replace(`${ROOT.replace(/\\/g, "/")}/`, "")),
      b.files,
      `batch ${b.batch} does not run exactly its own files`,
    );
    // An empty batch would be a gate that reads green and ran nothing.
    assert.ok(b.files.length > 0, `batch ${b.batch} is empty`);
  }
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
