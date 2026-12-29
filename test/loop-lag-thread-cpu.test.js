// WHOSE CPU IS IT? A fixture that runs the classifier over a REAL worker thread and a REAL hold of the panel's
// loop, both directions in one process (queue row 1591).
//
// lib/loop-lag.js used to decide `loop-pause` from `process.cpuUsage()`, which bills every thread in the process.
// Since 3.60.0 the panel's blocking reads run on worker threads, so a worker's burn arrived in the panel's own
// number: a tick held by a blocking call read `loop-pause` and the activity breadcrumb was blamed for it. The
// sampler now measures the PANEL's thread (`lib/activity.js` `panelThreadCpuUsage`).
//
// Unlike test/loop-lag.test.js, nothing here is injected: the timers are real, the worker threads are real, and
// the hold on the panel's thread is a real synchronous spawn (a CreateProcess wait - the loop cannot run and
// spends almost none of its own CPU doing it). The two samplers run side by side over the same window:
//
//   before  the classifier as 3.60.0 shipped it: `cpuUsage: () => process.cpuUsage()`
//   after   this tree's default: the panel thread's own CPU
//
// So the test pins the DIFFERENCE, not a magic number: the same held tick must read `loop-pause` on the old
// reading and `descheduled` on the new one.
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { createLoopLag, markActivity } from "../lib/loop-lag.js";

const SAMPLE_MS = 100;
const WARN_MS = 250;
const ACTIVITY = "full pass (boot)";

const BURNER = join(tmpdir(), `wag-loop-lag-burn-${process.pid}.mjs`);
writeFileSync(
  BURNER,
  [
    'import { parentPort } from "node:worker_threads";',
    "const end = Date.now() + 30000;",
    "let n = 0;",
    "while (Date.now() < end) n += Math.sqrt(n + 1);",
    "parentPort.postMessage(n > 0);",
    "",
  ].join("\n"),
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sampler({ processWide = false } = {}) {
  const stalls = [];
  const lag = createLoopLag({
    warnMs: WARN_MS,
    sampleMs: SAMPLE_MS,
    onStall: (evidence) => stalls.push(evidence),
    ...(processWide ? { cpuUsage: () => process.cpuUsage() } : {}),
  });
  return { lag, stalls };
}

// Both readings over ONE window: same clock, same ticks, same contention.
function startBoth() {
  const before = sampler({ processWide: true });
  const after = sampler();
  markActivity(ACTIVITY);
  before.lag.start();
  after.lag.start();
  return { before, after };
}

async function stopBoth({ before, after }) {
  before.lag.stop();
  after.lag.stop();
  markActivity();
  await sleep(50); // let any in-flight worker reply settle before the next case
}

// Hold the panel's thread for ~600ms without spending its CPU: the spawn is the wait, the child is the work.
function holdOnASpawn() {
  execFileSync(process.execPath, ["-e", "setTimeout(() => {}, 600)"], { stdio: "ignore", timeout: 30000 });
}

async function burners(count) {
  const workers = Array.from({ length: count }, () => new Worker(BURNER));
  await sleep(150); // let them start spinning before the window that matters
  return workers;
}

const stop = (workers) => Promise.all(workers.map((w) => w.terminate()));

test("a worker thread's CPU reads as no loop-pause, and the process-wide reading calls it one", async () => {
  const pair = startBoth();
  await sleep(250);
  const workers = await burners(3);
  holdOnASpawn(); // the panel's thread waits; the workers are burning the whole time
  await sleep(150);
  await stop(workers);
  await sleep(200);
  await stopBoth(pair);

  const b = pair.before.stalls;
  const a = pair.after.stalls;
  assert.ok(pair.before.lag.stats().samples >= 4, "the before sampler took samples");
  assert.ok(pair.after.lag.stats().samples >= 4, "the after sampler took samples");
  assert.equal(a.length, 1, "one held tick, reported once");
  assert.equal(a[0].kind, "descheduled", "the panel's thread spent nothing, so the loop was not working");
  assert.equal(a[0].cpuScope, "thread");
  assert.ok(a[0].cpuPct < 25, `the panel thread's share stays under the classifier's floor (${a[0].cpuPct}%)`);
  assert.ok(a[0].processCpuMs > a[0].cpuMs, "the workers' burn is still visible in the evidence");
  assert.equal(a[0].activity, ACTIVITY, "the breadcrumb is still carried - the label is what changed");

  assert.equal(b.length, 1, "the old reading saw the same one held tick");
  assert.equal(b[0].kind, "loop-pause", "and blamed it on the loop, because a worker's CPU was in the number");
  assert.ok(b[0].cpuPct > 25, `the process-wide share clears the floor the old reading judged (${b[0].cpuPct}%)`);
});

test("the panel's own loop actually blocked reads as a loop-pause", async () => {
  const pair = startBoth();
  await sleep(250);
  const end = Date.now() + 400;
  let n = 0;
  while (Date.now() < end) n += Math.sqrt(n + 1); // synchronous work ON the panel's thread
  await sleep(250);
  await stopBoth(pair);

  const a = pair.after.stalls;
  assert.equal(a.length, 1);
  assert.equal(a[0].kind, "loop-pause", "this thread burned the gap");
  assert.ok(a[0].cpuPct >= 50, `the panel thread's own share is most of the gap (${a[0].cpuPct}%)`);
  assert.equal(a[0].cpuScope, "thread");
  assert.ok(n > 0);
});

test("worker threads busy with the loop on time reads no lag at all", async () => {
  const pair = startBoth();
  await sleep(150);
  const workers = await burners(3);
  await sleep(600);
  await stop(workers);
  await sleep(150);
  const stats = pair.after.lag.stats();
  await stopBoth(pair);
  assert.ok(stats.samples >= 6, `the sampler kept ticking (${stats.samples} samples)`);
  assert.equal(stats.stalls, 0, "a busy worker thread is not a stall of the panel's loop");
  assert.equal(stats.descheduled, 0);
});
