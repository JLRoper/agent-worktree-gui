// THE DEBOUNCED STORE WRITE, AND THE THREE THINGS THAT MAKE IT HONEST (queue row 1259).
//
// WHAT WAS MEASURED. Row 1255's worker found lib/jobs/persist.js arming a 700 ms debounced write with no unref: every
// store that accepted a write ended its process holding a timer and a queued write, and two tests were taught to
// stop the timer to get rid of the handle. Stopping the timer in a test does not fix the shape, it only stops
// measuring it: a panel that leaves inside the window - a restart, a crash, a supervisor closing its stdin - loses
// whatever the store had accepted, and nothing reports the loss.
//
// THE RULE THIS FILE PINS, one sentence: no write the store accepted may be dropped because the process ended inside
// the debounce window. Three tests, one per part of the fix:
//
//   1. STOPPED INSIDE THE WINDOW, ON PURPOSE. A panel is booted with a 30 second window (config.persistDebounceMs, so
//      "inside the window" is a band no test can fall out of by being slow), a route accepts a write, and the panel's
//      OWN shutdown is delivered by closing its stdin - the door PANEL_PARENT_WATCH_STDIN opens, which calls the same
//      shutdown(0) that SIGINT and SIGTERM do. The value is read back FROM DISK after the process is gone. Before the
//      stop, the same write is asserted to be WAITING: not in the file yet, and named by the store's own record on
//      GET /api/stats (`jobs.persist.pending`), which is the "visible while it waits" half of the row.
//   2. A CLEAN SHUTDOWN SAYS WHAT IT FLUSHED. The same stop, asserted on the two records it leaves: the panel's log
//      line naming the count of jobs it flushed, and the store's own file carrying `flushed: {reason, jobs, mode}`.
//   3. THE TIMER NO LONGER HOLDS A PROCESS OPEN. In this process, the armed timer reports hasRef() false. In a child
//      process, a store is armed with a write and the process is left to end on its own: it exits at once instead of
//      waiting the window out, and the write is still on disk afterwards because the exit hook flushes it. A ref'd
//      timer cannot pass this test - it would hold the child for the whole window by construction.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { Jobs } from "../lib/jobs.js";
import { boot, post, ROOT, stopBootedPanels } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const THREAD = "wtgui-persist-window";
const JOB_ID = "job-persist-window-1";
// A window wide enough that "inside it" is a decision and not a race: the row asks for a stop inside the window on
// purpose, and 30 seconds cannot be crossed by a slow boot, a slow HTTP call and a slow disk on this host.
const WINDOW_MS = 30_000;

// A store with one settled card on it, written before the panel boots. `ownerPath` is the value the route below
// takes back, so the file says which write landed without any other state being involved.
function seedStore(dir) {
  const logs = path.join(dir, "logs");
  mkdirSync(logs, { recursive: true });
  const storePath = path.join(logs, "jobs.json");
  const tree = path.join(dir, "repos", "tree-a");
  const job = {
    id: JOB_ID,
    thread: THREAD,
    turn: 1,
    status: "done",
    startedAt: "2026-12-18T00:00:00.000Z",
    endedAt: "2026-12-18T00:01:00.000Z",
    cwd: tree,
    ownerPath: tree,
    ownerPending: false,
    lines: [],
  };
  writeFileSync(storePath, JSON.stringify({ savedAt: "2026-12-18T00:01:00.000Z", jobs: [job] }), "utf8");
  return { storePath, job, tree };
}

// One panel, one accepted write, and the store read back from disk after the panel's own shutdown has finished.
async function stopInsideTheWindow(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-persist-window-"));
  const { storePath, job } = seedStore(dir);
  const panel = await boot({ dir, config: { jobsFile: storePath, persistDebounceMs: WINDOW_MS } });
  t.after(async () => {
    await panel.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  // THE WRITE THE STORE ACCEPTS: the card's owner is taken back. `setOwner` writes the record and arms the debounce,
  // so this is one accepted change and nothing else.
  const answer = await post(panel.base, "/api/jobs/attach", { body: { thread: THREAD, detach: true } });
  assert.equal(answer.status, 200, `the attach was accepted: ${answer.text}`);

  // STILL INSIDE THE WINDOW. The store's own record says the write is waiting, and the file on disk does not have it
  // yet: the debounce is a real wait, not a label.
  const stats = await (await fetch(`${panel.base}/api/stats`)).json();
  assert.equal(stats.jobs.persist.armed, true, "a debounce is armed after the write");
  assert.equal(stats.jobs.persist.debounceMs, WINDOW_MS, "the window the config named is the window in force");
  assert.equal(stats.jobs.persist.pending?.jobs, 1, "the record names the snapshot it is holding");
  assert.ok(stats.jobs.persist.pending.waitingMs >= 0, "the record says how long it has waited");
  const beforeStop = JSON.parse(readFileSync(storePath, "utf8"));
  assert.equal(beforeStop.jobs[0].ownerPath, job.ownerPath, "the write has not landed yet: the file still has the owner");
  assert.equal(beforeStop.flushed, undefined, "no flush has been recorded by the first write");

  // THE STOP, INSIDE THE WINDOW AND THROUGH THE PANEL'S OWN DOOR. Closing stdin is what the panel's supervisor does,
  // and PANEL_PARENT_WATCH_STDIN routes it to shutdown(0) - the same function the signal handlers call.
  panel.stdin.end();
  const exit = await panel.waitExit(20_000);
  assert.ok(exit, "the panel exited on its own shutdown rather than being killed");

  return { dir, storePath, panel, exit };
}

test("a write accepted before a deliberate stop inside the window is on disk after the stop", async (t) => {
  const { storePath, panel } = await stopInsideTheWindow(t);
  const saved = JSON.parse(readFileSync(storePath, "utf8"));
  assert.equal(saved.jobs[0].ownerPath, null, "the value the store accepted inside the window is on disk after the stop");
  assert.equal(saved.flushed?.reason, "shutdown", "the file says which ending wrote it");
  assert.match(panel.log(), /shutting down \(exit 0\)/, "the panel reached its own shutdown, not a kill");
});

test("a clean shutdown records that it flushed a pending write", async (t) => {
  const { storePath, panel } = await stopInsideTheWindow(t);
  // The store's own file carries the act: the reason, the count and the mode it wrote in.
  const saved = JSON.parse(readFileSync(storePath, "utf8"));
  assert.equal(saved.flushed?.flushed, true, "the flush record says a write was flushed");
  assert.equal(saved.flushed?.jobs, 1, "the flush record names the one job it wrote");
  assert.equal(saved.flushed?.mode, "sync", "the flush wrote synchronously, which is what makes it survive the exit");
  assert.equal(saved.flushed?.queuedInFlight, 0, "nothing was still queued behind it");
  // ...and the panel's own log says the same thing in words, beside the record it just wrote.
  assert.match(
    panel.log(),
    /jobs store: flushed a pending write of 1 job\(s\) on shutdown \(\d+ bytes, \d+ms\)/,
    "the shutdown log names the pending write it flushed, its bytes and how long the write took",
  );
});

test("the armed debounce no longer holds a handle open, and the write still lands", async (t) => {
  // ---- in this process: the timer is armed and unref'd, and the store publishes what it is holding.
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-persist-unref-"));
  const storePath = path.join(dir, "logs", "jobs.json");
  const jobs = new Jobs({ config: { jobsFile: storePath, defaultCwd: dir }, onEvent: () => {}, onLog: () => {} });
  t.after(() => {
    jobs.close("test teardown");
    for (const interval of [jobs.titleSweep, jobs.approvalSweep, jobs.ownerSweep, jobs.clarifySweep, jobs.approvalReconcile]) clearInterval(interval);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  jobs.jobs.set(JOB_ID, {
    id: JOB_ID,
    thread: THREAD,
    status: "done",
    startedAt: "2026-12-18T00:00:00.000Z",
    ownerPath: null,
    lines: [],
  });
  jobs.schedulePersist();
  assert.ok(jobs.persistTimer, "the debounce is armed");
  assert.equal(jobs.persistTimer.hasRef(), false, "the armed timer does not hold this process open");
  assert.equal(jobs.persistState().pending?.jobs, 1, "the store names the write it is holding while it waits");

  // ---- in a child: a store with an accepted write and nothing else to do ends at once, and the write is on disk
  // afterwards. A ref'd timer cannot pass this: it would hold the child for the whole 700 ms window.
  const probe = path.join(dir, "probe.mjs");
  const probeStore = path.join(dir, "probe-logs", "jobs.json");
  writeFileSync(
    probe,
    [
      'import fs from "node:fs";',
      `import { Jobs } from ${JSON.stringify(pathToFileURL(path.join(ROOT, "lib", "jobs.js")).href)};`,
      `const jobs = new Jobs({ config: { jobsFile: ${JSON.stringify(probeStore.replace(/\\/g, "/"))}, defaultCwd: ${JSON.stringify(dir.replace(/\\/g, "/"))} }, onEvent: () => {}, onLog: () => {} });`,
      `jobs.jobs.set("probe-inside-the-window", { id: "probe-inside-the-window", thread: "probe", status: "done", startedAt: "2026-12-18T00:00:00.000Z", lines: [] });`,
      "let armedAt = 0;",
      'process.on("exit", () => { fs.writeSync(1, `PROBE_EXIT ${Date.now() - armedAt}\\n`); });',
      "armedAt = Date.now();",
      "jobs.schedulePersist();",
      'fs.writeSync(1, "PROBE_ARMED\\n");',
      "// Nothing is kept alive here on purpose: no interval, no socket, no await. The store write is the only thing",
      "// the process was doing, and the timer it armed is not allowed to be a reason to stay.",
      "",
    ].join("\n"),
    "utf8",
  );
  const child = spawn(process.execPath, [probe], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  const code = await new Promise((done) => child.on("exit", (status) => done(status)));
  assert.equal(code, 0, `the probe exited cleanly: ${out}`);
  assert.match(out, /PROBE_ARMED/, `the probe armed a write: ${out}`);
  const elapsed = Number((out.match(/PROBE_EXIT (\d+)/) || [])[1]);
  assert.ok(Number.isFinite(elapsed), `the probe reported when it exited: ${out}`);
  assert.ok(elapsed < 500, `the process exited at once instead of waiting the 700 ms window out (it took ${elapsed}ms)`);

  // AND THE WRITE THE CHILD ACCEPTED IS NOT LOST: the exit hook flushed it.
  const saved = JSON.parse(readFileSync(probeStore, "utf8"));
  assert.equal(saved.jobs.length, 1, "the child's accepted write reached the disk");
  assert.equal(saved.jobs[0].id, "probe-inside-the-window");
  assert.equal(saved.flushed?.reason, "process exit", "the file says the exit hook is what wrote it");
});
