// THE LOOP'S TREE: a repeated call with a write between its cycles is progress, not a loop (queue row 1184).
//
// WHAT THIS FILE IS THE CONTRACT FOR. Measured twice in one night. At 09:49 the loop detector raised on a real
// loop - twelve identical patches with nothing written - and the steer that followed was right. At 10:28 it
// raised again on the ordinary red-green rhythm: "terminal node --test test/orphan-containers.test.js then
// execute_code" repeated three times, while six files under the run's tree had been modified and the test file
// itself written a minute before the notice. The notice said "nothing written or committed since the loop began"
// about a tree that had just been written, and it cost a steer.
//
// The two fixtures are the row's own acceptance, built on REAL directories so the evidence is a real mtime read:
//
//   A. the same test invocation repeated, with a file written between the cycles -> raises NOTHING;
//   B. the same invocation repeated, with no write -> raises, and the notice says which evidence it used
//      ("tree quiet since <time>").
//
// Plus the row's own cycle shape (A -> B -> A -> B -> A -> B), the reset that still climbs back over the
// threshold, and the three ways a stamp is refused so a notice can never be raised before the tree is read.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LOOP_TREE_TRUST_MS, loopWakesOf } from "../lib/loop-wake.js";
import { LOOP_TREE_READ_MS, loopTreeWrite, stampLoopTrees } from "../lib/assistant/loop-watch.js";
import { planSteers } from "../lib/run-budget-steer.js";

const NOW = Date.parse("2026-12-17T10:28:00.000Z");
const MINUTE = 60_000;
const at = (ms) => new Date(NOW - ms).toISOString();

const call = (tool, input, ms, glyph = "🔧") => ({ kind: "tool", text: `${glyph} ${tool} · ${input}`, at: NOW - ms });
const testCall = (ms) => call("terminal", "node --test test/orphan-containers.test.js", ms, "💻");
const readCall = (ms) => call("read_file", "test/orphan-containers.test.js", ms);

// Three occurrences of one test invocation with a read between them: the shape the row measured, and the one that
// raises as a REPEAT (three identical calls) at the shipped threshold of three.
const repeatConsole = () => [testCall(180_000), readCall(179_000), testCall(120_000), readCall(119_000), testCall(60_000)];

// A -> B -> A -> B -> A -> B, where neither call reaches the repeat bar on its own: the row's "2-call cycle".
const cycleConsole = () => [
  testCall(180_000),
  call("execute_code", "python tools/red-green.py", 179_000, "🐍"),
  testCall(120_000),
  call("execute_code", "python tools/red-green.py", 119_000, "🐍"),
  testCall(60_000),
  call("execute_code", "python tools/red-green.py", 59_000, "🐍"),
];

/** A real tree: one file written ten minutes before the run's console starts, and optionally the test file written
 *  again between two cycles. Nothing here is a mock - the reader walks the folder. */
async function tree(t, { writeBetweenAt = null } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wtgui-loop-tree-"));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(path.join(root, "lib"), { recursive: true });
  await mkdir(path.join(root, "test"), { recursive: true });
  const base = path.join(root, "lib", "orphan-containers.js");
  await writeFile(base, "export const containers = [];\n");
  const old = new Date(NOW - 10 * MINUTE);
  await utimes(base, old, old);
  if (writeBetweenAt !== null) {
    const file = path.join(root, "test", "orphan-containers.test.js");
    await writeFile(file, "// red, then green\n");
    const when = new Date(NOW - writeBetweenAt);
    await utimes(file, when, when);
  }
  return root;
}

const jobOf = (root, lines, over = {}) => ({
  id: "job_1184",
  runId: "run_1184",
  thread: "wtgui-row-1184-loop-fa6bb2",
  status: "running",
  startedAt: at(20 * MINUTE),
  worktreePath: root,
  lines,
  ...over,
});

/** The production path: read the tree with the real reader, stamp it on the job, then ask the wake. */
async function wakesWithRealTree(job, limit) {
  job.treeWrite = await loopTreeWrite(job, { now: NOW });
  return loopWakesOf(job, job.lines, limit, { now: NOW });
}

test("A. a repeated test invocation with a write between its cycles raises nothing", async (t) => {
  const root = await tree(t, { writeBetweenAt: 150_000 }); // after the first cycle, before the second
  const job = jobOf(root, repeatConsole());
  assert.equal(await loopTreeWrite(job, { now: NOW }).then((s) => s.path.endsWith("orphan-containers.test.js")), true, "the fixture's write is the newest file the reader sees");
  const wakes = await wakesWithRealTree(job, 3);
  assert.deepEqual(wakes, [], "a repeat with a write between its calls is progress, not a loop");

  // The same console, the same tree, and the SAME reader: nothing about the console changed. Only the tree did,
  // which is the fact the notice was missing.
  const quiet = jobOf(await tree(t), repeatConsole());
  assert.equal((await wakesWithRealTree(quiet, 3)).length, 1, "the same console on a tree that did not move still raises");
});

test("B. the same invocation repeated with no write raises, and the notice says which evidence it used", async (t) => {
  const root = await tree(t);
  const job = jobOf(root, repeatConsole());
  const wakes = await wakesWithRealTree(job, 3);
  assert.equal(wakes.length, 1, "one repeated call, one wake");

  const wake = wakes[0];
  assert.equal(wake.title, "terminal called 3× with the same input", "the count is the current streak");
  assert.equal(wake.count, 3);
  assert.match(wake.detail, /tree quiet since 2026-12-17T10:25:00\.000Z/, "the notice names the instant the tree has been quiet since");
  assert.match(wake.detail, /nothing written or committed since the loop began/, "and the console evidence it always carried");

  const labels = wake.evidence.map((e) => e.label);
  assert.deepEqual(labels, ["tool", "repeats", "argument", "tree", "since the loop began"], "the alert carries the tree read");
  const treeRow = wake.evidence.find((e) => e.label === "tree");
  assert.match(treeRow.value, /the run's tree is quiet: nothing under it has been written since 2026-12-17T10:25:00\.000Z/, "the tree row states the read");
  assert.match(treeRow.value, /2026-12-17T10:18:00\.000Z/, "and the newest write it measured");
  assert.match(treeRow.value, /orphan-containers\.js/, "with the file it found");
});

test("B2. the row's own cycle shape: a 2-call cycle with a write between the cycles raises nothing", async (t) => {
  // The shipped wake threshold is read from the console, and a cycle is only reached when no single call repeats
  // enough on its own. Five is a reader's setting inside the allowed [2, 12]; the cycle decision is the same one.
  const moved = jobOf(await tree(t, { writeBetweenAt: 150_000 }), cycleConsole());
  assert.deepEqual(await wakesWithRealTree(moved, 5), [], "the row's exact notice shape, on a tree that was written between the cycles");

  const still = jobOf(await tree(t), cycleConsole());
  const wakes = await wakesWithRealTree(still, 5);
  assert.equal(wakes.length, 1, "the same cycle on a tree that has not moved still raises");
  assert.equal(wakes[0].title, "2-call cycle repeated 3×", "the cycle is named by its chain length");
  assert.equal(wakes[0].count, 3);
  assert.match(wakes[0].detail, /tree quiet since 2026-12-17T10:25:00\.000Z/, "and it names the tree evidence too");
});

test("C. a write inside the repeat resets the count, and the streak can still climb back over the bar", async (t) => {
  // Five test calls; the tree is written after the second. The count restarts at that write: four calls since,
  // which is over the bar of three, so the notice fires AND says where the count restarted.
  const lines = [testCall(240_000), testCall(180_000), testCall(120_000), testCall(60_000), testCall(10_000)];
  const job = jobOf(await tree(t, { writeBetweenAt: 210_000 }), lines);
  const wakes = await wakesWithRealTree(job, 3);
  assert.equal(wakes.length, 1, "four calls since the write are still a loop");
  assert.equal(wakes[0].count, 4, "the count is taken after the write, not from the beginning of the console");
  assert.match(wakes[0].detail, /tree moved 2026-12-17T10:24:30\.000Z, quiet since 2026-12-17T10:25:00\.000Z/, "the notice names the write and the restart");
  const treeRow = wakes[0].evidence.find((e) => e.label === "tree");
  assert.match(treeRow.value, /the count restarted there/, "and the evidence row says the count restarted");
});

test("C2. the same tree fact suppresses the loop STEER, so a false wake cannot come back as a false steer", async (t) => {
  const task = { id: 1184, title: "a row", state: "running", runId: "run_1184", budget: null, startedAt: at(20 * MINUTE), panelSteer: null, loopSteers: [] };
  const steerOf = (job) => planSteers({ tasks: [task], rowFor: () => null, jobFor: () => job, now: NOW });

  const moved = jobOf(await tree(t, { writeBetweenAt: 150_000 }), repeatConsole());
  await wakesWithRealTree(moved, 3);
  assert.deepEqual(steerOf(moved), [], "a repeat with a write between its calls steers nobody");

  const still = jobOf(await tree(t), repeatConsole());
  await wakesWithRealTree(still, 3);
  const steers = steerOf(still);
  assert.equal(steers.length, 1, "the quiet tree still steers the run");
  assert.equal(steers[0].kind, "loop");
  assert.match(steers[0].text, /terminal/);
  assert.match(steers[0].text, /3 times/);
});

test("D. no notice is raised before the tree has been read", async (t) => {
  const root = await tree(t);
  const lines = repeatConsole();

  // 1. No stamp at all: the sweep has not read this run yet, so the pass defers instead of judging the console.
  const bare = jobOf(root, lines);
  assert.deepEqual(loopWakesOf(bare, lines, 3, { now: NOW }), [], "a run whose tree has not been read is deferred");

  // 2. A stamp older than the trust window: reads have stopped, so the tree may have moved since.
  const stale = jobOf(root, lines, {
    treeWrite: { tree: root, path: path.join(root, "lib", "orphan-containers.js"), mtimeMs: NOW - 10 * MINUTE, checkedAtMs: NOW - LOOP_TREE_TRUST_MS - 1 },
  });
  assert.deepEqual(loopWakesOf(stale, lines, 3, { now: NOW }), [], "a stale read is not evidence");

  // 3. A WRITE call in the console after the read: whatever the stamp says, the tree may have moved since it.
  const afterWrite = jobOf(root, [...lines, call("patch", path.join(root, "lib", "orphan-containers.js"), -5_000)], {
    treeWrite: { tree: root, path: path.join(root, "lib", "orphan-containers.js"), mtimeMs: NOW - 10 * MINUTE, checkedAtMs: NOW - 6_000 },
  });
  assert.deepEqual(loopWakesOf(afterWrite, afterWrite.lines, 3, { now: NOW }), [], "a write after the read defers the notice");

  // 4. And a fresh stamp on the same tree is what lets the notice through, which is the reader actually working.
  const fresh = jobOf(root, lines, {
    treeWrite: { tree: root, path: path.join(root, "lib", "orphan-containers.js"), mtimeMs: NOW - 10 * MINUTE, checkedAtMs: NOW - 1_000 },
  });
  assert.equal(loopWakesOf(fresh, lines, 3, { now: NOW }).length, 1, "a fresh read is the evidence the notice rests on");
});

test("E. the sweep reads only a run whose console shows a repeat, once per window, and stamps what it read", async (t) => {
  assert.ok(LOOP_TREE_READ_MS < LOOP_TREE_TRUST_MS, "a read lands inside the window a notice trusts");
  const root = await tree(t);
  const reads = [];
  const read = async (dir) => {
    reads.push(dir);
    return { newest: { path: path.join(dir, "lib", "orphan-containers.js"), mtimeMs: NOW - 10 * MINUTE }, fresh: null, walked: 1, truncated: false };
  };

  const looping = jobOf(root, repeatConsole());
  const single = jobOf(root, [testCall(60_000)], { id: "job_single" });
  const fresh = jobOf(root, repeatConsole(), {
    id: "job_fresh",
    treeWrite: { tree: root, path: path.join(root, "lib", "orphan-containers.js"), mtimeMs: NOW - 10 * MINUTE, checkedAtMs: NOW - 1_000 },
  });
  const stamped = await stampLoopTrees([looping, single, fresh], { now: NOW, read });

  assert.deepEqual(stamped.map((j) => j.id), ["job_1184"], "only the run with a repeat and no fresh stamp is walked");
  assert.equal(reads.length, 1, "one walk, not one per live run");
  assert.equal(reads[0].replace(/\\/g, "/"), root.replace(/\\/g, "/"), "and it read the run's own tree");
  assert.equal(looping.treeWrite.path.endsWith("orphan-containers.js"), true, "the stamp names the newest file");
  assert.equal(looping.treeWrite.mtimeMs, NOW - 10 * MINUTE, "and its mtime");

  // Inside the read window the same run costs nothing, and a second pass stamps nothing.
  assert.deepEqual(await stampLoopTrees([looping], { now: NOW + 1_000, read }), [], "a stamp inside the window is reused");
  assert.equal(reads.length, 1);

  // An unreadable tree is a FACT, never a quiet one: the stamp carries the error and no mtime.
  const gone = jobOf(path.join(root, "not-a-tree"), repeatConsole(), { id: "job_gone" });
  await stampLoopTrees([gone], { now: NOW, read });
  assert.equal(gone.treeWrite.mtimeMs, null);
  assert.match(gone.treeWrite.error, /not a directory/i);
  const wake = loopWakesOf(gone, gone.lines, 3, { now: NOW });
  assert.equal(wake.length, 1, "an unreadable tree falls back to the console, it does not silence the notice");
  assert.match(wake[0].detail, /tree unreadable/, "and the notice says the tree was not read");
});
