// Why the panel ever stops answering: event-loop lag, measured and attributed.
//
// The panel serves every request from ONE event loop, so a page that stops updating is the loop
// not running - a synchronous stretch anywhere (a scan's readdir burst, a snapshot stringify, a GC
// pause) delays every handler behind it. This module samples its own timer against the wall clock:
// a tick that arrives later than scheduled measures exactly how long the loop was held.
//
// A sample at or above `warnMs` is ONE stall, reported once - the next sample re-bases on the
// actual time, so a long hold does not spam the log every tick. The report carries an activity
// breadcrumb, which is a coarse label the passes set at their entry (`withActivity("discovery",
// fn)` or markActivity/markActivity("idle")). It identifies one overlapping active pass, not
// necessarily the cause of the stall. A stall between passes reads "idle".
//
// Wall clock vs monotonic clock: a tick can be late for two very different reasons. A real
// event-loop pause holds BOTH clocks together and usually has an active pass. A wall-clock jump
// (an NTP correction, a laptop clock reset) moves the wall clock far ahead while the monotonic
// clock barely advances.
//
// BUT BOTH CLOCKS AGREEING DOES NOT MEAN THE MACHINE SLEPT. The loop can be held by synchronous work
// (JSON, a big regex, a GC pause) with no activity breadcrumb, and it can also be starved of CPU while the
// machine is busy. The old rule - "both clocks advanced and the activity says idle, so it was a system
// sleep" - labelled 3,839 real stalls as sleeps in one day (measured 2026-11-21), and a sleep counted as a
// stall inflated the stall count and the rolling max after every resume. So CPU is the third clock: it is
// sampled at each tick and its delta over the gap says whether the loop was working. `maxMs` stays the raw
// worst wall delay (a suspend is included); the windows and `stalls` are not.
//
// WHICH CPU IS THE WHOLE QUESTION (queue row 1591). This sampler used to read `process.cpuUsage()`, which
// bills every thread in the process - and since 3.60.0 the panel's blocking reads run on worker threads (the
// process table in lib/pids-worker.js, the Hermes store in lib/hermes-activity-worker.js). A worker's burn
// therefore arrived in the panel's own number, so a tick held by anything else - a blocking syscall, a starved
// box - read `loop-pause` while the loop itself had spent no CPU, and the activity breadcrumb was blamed for
// it. The panel's loop is ONE thread, the one every route runs on, so the reading is that thread's own time
// (lib/activity.js `panelThreadCpuUsage`, `process.threadCpuUsage()`). Two readings are kept, and every
// report says which one `cpuMs`/`cpuPct` are:
//
//   cpuUsage          the PANEL's thread. This decides `loop-pause`; cpuMs and cpuPct carry it.
//   processCpuUsage   every thread in the process. It rides in the evidence as processCpuMs/processCpuPct,
//                     and it is the SLEEP's second condition: a long zero-CPU gap on this thread is a
//                     suspend only when nothing else in the process was working either.
//
// The labels keep the thresholds they always had; only the reading they judge changed:
//
//   loop-pause    THIS thread consumed real CPU (>= 25% of the gap, floor 100ms): sync JS or GC.
//   gc-pause      a GC observer's own time covers at least half the gap (when `gcMs` is wired).
//   descheduled   no real CPU on this thread - another thread had some, or a pass was active, or the gap is
//                 short: the panel's loop did not run. A worker thread, a blocking call or the OS held it.
//   system-sleep  no CPU on this thread AND none elsewhere in the process, activity idle, and a LONG gap (>= 15s).
//   clock-jump    the wall clock leapt ahead of the monotonic one.
//
// `stalls` counts loop-pause, gc-pause and descheduled - the panel was late. A system sleep is counted
// separately and is NOT a stall; `onStall` is not called for it (only `onPause`, which carries the
// evidence). Every report carries `cpuMs`/`cpuPct` (this thread), `processCpuMs`/`processCpuPct` (the
// process) and `cpuScope`, so a reader can judge the label.
//
// stats() answers what /api/diagnostics exposes: the current delay, the worst of the last minute
// and of the last ten, the last stall (with its activity) and the total count. Memory is bounded:
// samples older than the ten-minute window are dropped as new ones arrive.
//
// EVERY HOLD, NOT ONLY THE WARNED ONES (queue row 1661). `warnMs` is where a stall becomes a warning; it is not where
// the panel stops being able to answer. So the sampler also takes an `onHold` callback for EVERY delay at or over
// `holdMs` (500 ms by default), carrying the same evidence it classifies plus the monotonic instants the gap began and
// ended (`monoStart`, `monoEnd`) - the pair a hold finder needs to ask which synchronous phase was open when the loop
// stopped running. A clock jump and a system suspend are not holds (the loop never ran in one and was never held in the
// other), so neither reaches `onHold`; a `gc-pause`, a `loop-pause` and a `descheduled` gap all do. The stall count,
// the warned line and every rolling maximum keep their old meaning and their old threshold.

import { performance } from "node:perf_hooks";
import { panelThreadCpuUsage, panelThreadCpuScope } from "./activity.js";

// A zero-CPU gap shorter than this is not called a sleep: the process was descheduled, which is a stall.
export const LOOP_SUSPEND_MIN_MS = 15_000;

let activity = "idle";
const active = [];

export function markActivity(label) {
  activity = label ? String(label) : "idle";
}

export function currentActivity() {
  return active.length ? active[active.length - 1].label : activity;
}

// Asynchronous passes can finish out of order. Remove the particular pass that settled rather
// than restoring a snapshot that might name a different pass which has already completed.
export async function withActivity(label, fn) {
  const token = { label: label ? String(label) : "idle" };
  active.push(token);
  try {
    return await fn();
  } finally {
    const index = active.indexOf(token);
    if (index !== -1) active.splice(index, 1);
  }
}

// Injectable now/mono/uptime/setTimer/clearTimer: tests drive a virtual clock, the panel takes
// the real ones. `mono` defaults to `now` so a test that only injects a virtual wall clock keeps
// the exact behaviour it had before this distinction existed (no false clock jumps).
export function createLoopLag({
  warnMs = 1000,
  sampleMs = 250,
  windowMs = 10 * 60_000,
  onStall = () => {},
  onPause = () => {},
  // Every delay at or over this reaches `onHold`, whatever the classification says (row 1661). 500 ms is the reader's
  // own floor for "the panel stopped answering", and it is deliberately below `warnMs` so a 600 ms hold is recorded
  // even when the stall warning keeps its one-second threshold.
  holdMs = 500,
  onHold = () => {},
  now = () => Date.now(),
  mono = null,
  uptime = () => process.uptime() * 1000,
  // THE PANEL'S OWN THREAD, in microseconds (node's process.cpuUsage shape). This is what tells a held loop
  // from a starved one: a synchronous block on this thread spends about the gap, while a worker thread's burn
  // or a blocking call spends none of it. Read through lib/activity.js so the panel has ONE definition of
  // which thread its loop is (queue row 1591).
  cpuUsage = () => panelThreadCpuUsage(),
  // EVERY THREAD IN THE PROCESS, in microseconds. A worker thread's burn lands here and not in `cpuUsage`,
  // which is the distinction this module used to miss: it decides nothing about `loop-pause`, it rides in the
  // evidence and it keeps a starved loop from being labelled a suspend.
  processCpuUsage = () => process.cpuUsage(),
  // Cumulative GC milliseconds, when the host can supply one (server.js wires a PerformanceObserver).
  // Null means "not measured" - the label then comes from CPU alone.
  gcMs = null,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
  getActivity = currentActivity,
} = {}) {
  const monotonic = mono || now;
  const cpuTotal = (u) => (Number(u?.user) || 0) + (Number(u?.system) || 0);
  const samples = []; // { at, ms } inside the last windowMs
  let timer = null;
  let expected = 0;
  let monoExpected = 0;
  let lastUptime = uptime();
  let lastCpu = cpuTotal(cpuUsage());
  let lastProcessCpu = cpuTotal(processCpuUsage());
  let lastGc = gcMs ? Number(gcMs()) || 0 : 0;
  let currentMs = 0;
  let maxMs = 0;
  let stalls = 0;
  let descheduled = 0;
  let gcPauses = 0;
  let count = 0;
  let lastStall = null;
  let clockJumps = 0;
  let systemSleeps = 0;
  let lastPause = null;

  function tick() {
    const at = now();
    const monoAt = monotonic();
    const upAt = uptime();
    const cpuAt = cpuTotal(cpuUsage());
    const processCpuAt = cpuTotal(processCpuUsage());
    const gcAt = gcMs ? Number(gcMs()) || 0 : 0;
    const delay = Math.max(0, at - expected);
    const monoMs = Math.max(0, monoAt - monoExpected);
    const uptimeMs = Math.max(0, upAt - lastUptime);
    const cpuMs = Math.max(0, (cpuAt - lastCpu) / 1000);
    const processCpuMs = Math.max(0, (processCpuAt - lastProcessCpu) / 1000);
    const gcDeltaMs = Math.max(0, gcAt - lastGc);
    lastCpu = cpuAt;
    lastProcessCpu = processCpuAt;
    lastGc = gcAt;
    currentMs = delay;
    count += 1;
    if (delay > maxMs) maxMs = delay;
    samples.push({ at, ms: delay });
    const cut = at - windowMs;
    while (samples.length && samples[0].at < cut) samples.shift();

    // THE FLOOR IS THE LOWER OF THE TWO THRESHOLDS: a hold is recorded from `holdMs`, a stall is warned from `warnMs`,
    // and both verdicts come from one classification of the same evidence.
    const floorMs = Math.min(warnMs, holdMs);
    if (delay >= floorMs) {
      // A wall clock that leapt far ahead of the monotonic clock is a clock adjustment, not a held loop.
      const clockJumped = delay - monoMs >= warnMs;
      const activity = getActivity();
      // The same floor this classifier has always used (25% of the gap, 100ms minimum) against the PANEL
      // thread's own CPU - so a busy worker thread cannot make a held tick read as the loop working.
      const worked = cpuMs >= Math.max(100, delay * 0.25);
      // The process ceiling is spent on one question: was anybody in this process working at all? A long,
      // idle, zero-CPU gap on this thread is a suspend only when the answer is no. When a worker thread was
      // burning, the loop was starved - a stall, and named `descheduled`, never a sleep.
      const elsewhereWorked = processCpuMs >= Math.max(100, delay * 0.25);
      let kind;
      if (clockJumped) kind = "clock-jump";
      else if (gcDeltaMs >= Math.max(50, delay * 0.5)) kind = "gc-pause";
      else if (worked) kind = "loop-pause";
      else if (activity !== "idle") kind = "descheduled";
      else if (delay >= LOOP_SUSPEND_MIN_MS && !elsewhereWorked) kind = "system-sleep";
      else kind = "descheduled";
      const evidence = {
        ms: delay,
        wallMs: delay,
        monoMs,
        uptimeMs,
        uptimeSeconds: Math.round(upAt / 1000),
        at,
        activity,
        kind,
        // `cpuScope` names what cpuMs/cpuPct measured: `thread` is the panel's own thread, `process` is a runtime
        // without process.threadCpuUsage, where the reading degrades to the whole process.
        cpuScope: panelThreadCpuScope(),
        cpuMs: Math.round(cpuMs),
        cpuPct: delay > 0 ? Math.round((cpuMs / delay) * 100) : 0,
        processCpuMs: Math.round(processCpuMs),
        processCpuPct: delay > 0 ? Math.round((processCpuMs / delay) * 100) : 0,
        gcMs: gcMs ? Math.round(gcDeltaMs) : null,
      };
      // EVERY HOLD, from `holdMs` up (row 1661), carrying the monotonic instants the gap covers: the tick was DUE at
      // `monoExpected` and ran at `monoAt`, so the loop was not running between them. A clock jump and a suspend are
      // not holds and are left out; a loop-pause, a gc-pause and a descheduled gap all reach the finder.
      if (delay >= holdMs && kind !== "clock-jump" && kind !== "system-sleep") {
        try {
          onHold({ ...evidence, monoStart: monoExpected, monoEnd: monoAt, startedAt: new Date(at - delay).toISOString() });
        } catch {
          /* a broken hold sink must not take the sampler down */
        }
      }
      if (delay >= warnMs) {
        if (kind === "clock-jump") {
          clockJumps += 1;
          lastPause = evidence;
          try {
            onPause(evidence);
          } catch {
            /* a broken reporter must not take the sampler down */
          }
        } else if (kind === "system-sleep") {
          // Not a stall: the machine was suspended, the panel's own loop was never held. Recorded, and
          // reported through onPause only, so the stall count means what it says. It is also kept OUT of the
          // rolling window: a three-hour suspend must not become "the worst delay of the last ten minutes"
          // after a resume.
          systemSleeps += 1;
          lastPause = evidence;
          if (samples.length && samples[samples.length - 1].at === at) samples.pop();
          try {
            onPause(evidence);
          } catch {
            /* a broken reporter must not take the sampler down */
          }
        } else {
          stalls += 1;
          if (kind === "descheduled") descheduled += 1;
          if (kind === "gc-pause") gcPauses += 1;
          lastStall = evidence;
          try {
            onStall(lastStall);
          } catch {
            /* a broken reporter must not take the sampler down */
          }
        }
      }
    }
    expected = at + sampleMs;
    monoExpected = monoAt + sampleMs;
    lastUptime = upAt;
    timer = setTimer(tick, sampleMs);
  }

  const maxIn = (since) => samples.reduce((m, s) => (s.at >= since && s.ms > m ? s.ms : m), 0);

  return {
    start() {
      if (timer) return;
      const at = now();
      expected = at + sampleMs;
      monoExpected = monotonic() + sampleMs;
      lastUptime = uptime();
      lastCpu = cpuTotal(cpuUsage());
      lastProcessCpu = cpuTotal(processCpuUsage());
      lastGc = gcMs ? Number(gcMs()) || 0 : 0;
      timer = setTimer(tick, sampleMs);
    },
    stop() {
      if (timer) clearTimer(timer);
      timer = null;
    },
    stats() {
      const at = now();
      return {
        sampleMs,
        warnMs,
        // The floor every hold is recorded from (row 1661), beside the stall warning's own threshold: a reader can see
        // that the finder watches below the warning rather than assuming it.
        holdMs,
        running: Boolean(timer),
        // Which CPU the samples judged (row 1591): `thread` is the panel's loop, `process` is every thread.
        cpuScope: panelThreadCpuScope(),
        samples: count,
        currentMs: Math.round(currentMs),
        maxMs: Math.round(maxMs),
        maxMs1m: Math.round(maxIn(at - 60_000)),
        maxMs10m: Math.round(maxIn(at - windowMs)),
        stalls,
        descheduled,
        gcPauses,
        lastStall,
        clockJumps,
        systemSleeps,
        lastPause,
      };
    },
  };
}

export const realMonotonicMs = () => performance.now();
