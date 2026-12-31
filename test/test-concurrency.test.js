// ONE LANE RULE, THREE RUNNERS (rows 1647 and 1702).
//
// WHY THIS IS A TEST. The cap that stopped a landing from starving this host was written inside
// tools/test-changed.mjs and read by that command alone: `test:batch<N>` and `test:module` opened their own
// concurrency, `test:batch<N>'s --concurrency was documented and then read twice out of `args` (the first read
// spliced it out, so the value reached the argv as `--test-concurrency=0`), and the files that cannot take
// `--test-force-exit` ran on a `node --test` with no lane bound at all - node's default, fifteen on this host. A
// worker running any of those beside a landing put the machine back where row 1647 found it: a libuv crash, exit
// 3221226505, in a batch whose file passed 15/15 alone.
//
// What this pins is the RULE and the SHARED LINE, not today's hardware: the cap is one lane per four logical cores,
// never below two, never above the per-run eight; a request may only narrow it and a wider one is clamped with the
// number it asked for still in the sentence; and all three commands print the same shape from the same function, so a
// worker beside a landing reads the same line the landing does.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CORES_PER_TEST_LANE,
  MAX_TEST_CONCURRENCY,
  MIN_TEST_LANES,
  clampLine,
  hostCores,
  poolCapLine,
  poolLine,
  testConcurrency,
  testLanes,
  testPoolCap,
} from "../tools/test-concurrency.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (name) => readFileSync(path.join(ROOT, "tools", name), "utf8");

test("the per-run rule is unchanged: eight, or the machine when it is smaller, and never zero", () => {
  assert.equal(testConcurrency(16), 8);
  assert.equal(testConcurrency(64), MAX_TEST_CONCURRENCY);
  assert.equal(testConcurrency(4), 4);
  assert.equal(testConcurrency(1), 1);
  // Junk and absence fall back to the host rather than to a divide-by-zero or a zero-file run.
  const host = testConcurrency();
  assert.ok(host >= 1 && host <= MAX_TEST_CONCURRENCY, `the host's own answer ${host} is outside 1..${MAX_TEST_CONCURRENCY}`);
  assert.equal(testConcurrency(0), host);
  assert.equal(testConcurrency("not a number"), host);
});

test("the landing's cap is one lane per four cores, never below two, never above the per-run rule", () => {
  assert.equal(CORES_PER_TEST_LANE, 4);
  assert.equal(MIN_TEST_LANES, 2);
  // This host: 16 logical cores, four lanes.
  assert.equal(testPoolCap(16), 4);
  assert.equal(testPoolCap(64), MAX_TEST_CONCURRENCY, "a huge host is still bounded by the per-run rule");
  assert.equal(testPoolCap(8), 2);
  // A host too small to divide still gets lanes rather than a serial run...
  assert.equal(testPoolCap(4), 2);
  assert.equal(testPoolCap(2), 2);
  // ...and a one-core host gets one, which is the only answer that cannot starve anything.
  assert.equal(testPoolCap(1), 1);
  assert.equal(testPoolCap(20), 5);
  // An odd count floors: seventeen cores is four lanes, not five and not three.
  assert.equal(testPoolCap(17), 4);
  assert.equal(hostCores(16.9), 16, "the core count is an integer");
});

test("a request may only narrow the cap, and a wider one is clamped with the ask kept", () => {
  // No request: the cap.
  const none = testLanes({ available: 16 });
  assert.deepEqual({ cores: none.cores, cap: none.cap, lanes: none.lanes, asked: none.asked, clamped: none.clamped }, {
    cores: 16,
    cap: 4,
    lanes: 4,
    asked: null,
    clamped: false,
  });
  // Narrower: honoured exactly, and not called a clamp.
  const narrow = testLanes({ asked: 1, available: 16 });
  assert.equal(narrow.lanes, 1);
  assert.equal(narrow.clamped, false);
  assert.equal(narrow.asked, 1);
  // The cap itself: honoured, not a clamp.
  const atCap = testLanes({ asked: 4, available: 16 });
  assert.equal(atCap.lanes, 4);
  assert.equal(atCap.clamped, false);
  // Wider: clamped, and the number that was asked for survives for the printed sentence.
  const wide = testLanes({ asked: 9, available: 16 });
  assert.equal(wide.lanes, 4);
  assert.equal(wide.clamped, true);
  assert.equal(wide.asked, 9);
  // A command line hands these in as strings.
  assert.equal(testLanes({ asked: "2", available: 16 }).lanes, 2);
  // Anything that is not a positive number is no request at all, not a zero-file run.
  for (const junk of [0, -3, "abc", "", null, undefined, true]) {
    assert.equal(testLanes({ asked: junk, available: 16 }).lanes, 4, `asked ${String(junk)} should fall back to the cap`);
    assert.equal(testLanes({ asked: junk, available: 16 }).clamped, false);
  }
});

test("the pool line is one shape, and only the label in front of it names the command", () => {
  const shared = { files: 42, cap: 4, cores: 16, lanes: 4, seconds: 61.25, exit: 0 };
  const changed = poolLine({ label: "test:changed", ...shared });
  const batch = poolLine({ label: "test:batch2", ...shared });
  const module = poolLine({ label: "test:module", ...shared });
  // The line row 1647 established, to the character: the same fields, in the same order.
  assert.equal(changed, "test:changed - the landing's pool: 42 file(s) selected, cap 4 lane(s) on 16 core(s), 4 at a time, 61.3s wall, exit 0");
  assert.equal(batch.slice("test:batch2".length), changed.slice("test:changed".length), "the batch line is not the same shape");
  assert.equal(module.slice("test:module".length), changed.slice("test:changed".length), "the module line is not the same shape");
  for (const line of [changed, batch, module]) {
    assert.match(line, /the landing's pool: \d+ file\(s\) selected, cap \d+ lane\(s\) on \d+ core\(s\)/, "the cap is not on the line");
    assert.match(line, /, \d+ at a time, \d+\.\ds wall, exit \d+$/, "the lanes, the wall clock and the exit are not on the line");
  }
  // A clamped request says both numbers, and a plain one says nothing extra.
  const clamped = poolLine({ label: "test:module", ...shared, asked: 16 });
  assert.match(clamped, /cap 4 lane\(s\) on 16 core\(s\) \(asked 16, clamped to 4\), 4 at a time/);
  assert.doesNotMatch(changed, /clamped/);
  // An exit that is not zero is carried, not smoothed.
  assert.match(poolLine({ label: "test:batch4", ...shared, exit: 1 }), /exit 1$/);
});

test("the clamp sentence and the plan line are written once too", () => {
  const clamp = clampLine({ label: "test:batch3", asked: 16, cap: 4, cores: 16 });
  assert.match(clamp, /^test:batch3 - the request for 16 lane\(s\) is above the landing cap on 16 core\(s\), 4;/);
  assert.match(clamp, /CLAMPED to 4 rather than obeyed/, "a clamp that is not said out loud is the defect this row is about");
  const plan = poolCapLine({ label: "test:module", cap: 4, cores: 16, lanes: 2 });
  assert.match(plan, /the landing's pool: cap 4 lane\(s\) on 16 core\(s\) \(one lane per 4 cores\), this run uses 2 at a time/);
});

// THE WIRING: three commands, one import, no local copy of the rule. A source pin is the honest test here because
// the numbers are this module's own business (tested above) and what the callers must not do is keep a second answer:
// a local CORES_PER_TEST_LANE, a literal --test-concurrency, or a spawn that never hears the cap at all.
test("all three runners take their lanes from this module and print its line", () => {
  const changed = source("test-changed.mjs");
  const batches = source("test-batches.mjs");
  const module = source("test-module.mjs");

  for (const [name, text] of [["test-changed.mjs", changed], ["test-batches.mjs", batches], ["test-module.mjs", module]]) {
    assert.match(text, /from "\.\/test-concurrency\.mjs"/, `${name} does not import the one lane rule`);
    assert.match(text, /testLanes\(/, `${name} does not resolve its lanes through the shared decision`);
    assert.match(text, /poolLine\(/, `${name} does not print the shared pool line`);
    assert.match(text, /clampLine\(/, `${name} does not say a clamped request out loud`);
    assert.doesNotMatch(text, /const CORES_PER_TEST_LANE\s*=/, `${name} keeps its own copy of the cores-per-lane rule`);
    assert.doesNotMatch(text, /const MIN_TEST_LANES\s*=/, `${name} keeps its own copy of the minimum lane rule`);
    assert.doesNotMatch(text, /"--test-concurrency=\d+"/, `${name} still writes a literal lane count`);
  }

  // The label is the only difference between the three printed lines.
  assert.match(changed, /poolLine\(\{ label: "test:changed"/);
  assert.match(batches, /poolLine\(\{ label: `test:batch\$\{batch\}`/);
  assert.match(module, /poolLine\(\{ label: "test:module"/);

  // The batches' two halves both carry the lanes: the forced half always did, and the half that cannot take
  // --test-force-exit used to start at node's own default concurrency (the cap walked around).
  assert.match(batches, /flags: \["--test", "--test-force-exit", `--test-concurrency=\$\{concurrency\}`\]/);
  assert.match(batches, /flags: \["--test", `--test-timeout=\$\{timeoutMs\}`, `--test-concurrency=\$\{concurrency\}`\]/);
  // And the flag is read once: the double read is what made `--concurrency 6` reach the argv as a zero.
  assert.equal((batches.match(/flag\("--concurrency"\)/g) || []).length, 1, "test-batches reads --concurrency more than once");
  assert.equal((batches.match(/flag\("--lanes"\)/g) || []).length, 1, "test-batches reads --lanes more than once");
  assert.equal((module.match(/flag\("--concurrency"\)/g) || []).length, 1, "test-module reads --concurrency more than once");
  assert.equal((module.match(/flag\("--lanes"\)/g) || []).length, 1, "test-module reads --lanes more than once");
});
