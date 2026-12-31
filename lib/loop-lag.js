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
  // THE STACK OF THE HOLD (queue row 1758). A hold cannot be asked for its own stack: by the time the late tick runs,
  // the work that held the loop has returned, so `new Error().stack` there describes the tick and never the hold. The
  // one stack source that reaches INTO a stretch the loop cannot leave is V8's CPU profiler, whose sampler thread
  // interrupts the isolate and records the current frame chain - see createLoopStackSampler below. When one is wired,
  // every hold's evidence carries `frames`: a promise that resolves to { frames, chains, samples, partial } for the
  // hold's own window, or null when the sampler could not answer. Nothing about the count, the warning or the
  // classification changes; the evidence gains the one thing a phase name could not give - which code held the loop.
  stackSampler = null,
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
          // THE STACK IS ASKED FOR AT THE HOLD'S OWN INSTANTS, and it is asked for FIRST so the profiler is stopped
          // while the buffer still holds the window. `capture` is asynchronous (the profiler's stop is a message to
          // its own thread) and the promise rides the evidence; a sink that does not read it pays nothing but a
          // promise. A sampler that throws or a runtime without inspector leaves `frames` null and the hold is
          // recorded exactly as it was before this existed.
          let frames = null;
          if (stackSampler && typeof stackSampler.capture === "function") {
            try {
              frames = stackSampler.capture(monoExpected, monoAt);
            } catch {
              frames = null;
            }
          }
          onHold({ ...evidence, monoStart: monoExpected, monoEnd: monoAt, startedAt: new Date(at - delay).toISOString(), frames });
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
        // The stack sampler's own state (row 1758): whether it is armed, how many captures it answered and the last
        // window it read. Null means no sampler is wired - the hold is recorded as it always was.
        stack: stackSampler && typeof stackSampler.stats === "function" ? stackSampler.stats() : null,
        samples: count,
        currentMs: Math.round(currentMs),
        maxMs: Math.round(maxMs),
        maxMs1m: Math.round(maxIn(at - 60_000)),
        // THE LAST TEN SECONDS, WHICH IS THE WINDOW A DEADLINE MISS IS JUDGED ON (row 1758): lib/build-version.js asks
        // this before it blames the scan for a 1200 ms deadline, because a scan that was due while the loop was held is
        // not a slow scan. A one-minute maximum would credit a hold that had already ended.
        maxMs10s: Math.round(maxIn(at - 10_000)),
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

// ---- THE STACK OF A HOLD (queue row 1758) ------------------------------------------------------
//
// WHY THIS IS A PROFILER AND NOT A WRAPPER. Every other readout in this repo names work it already knows how to wrap:
// `syncTiming.measure` for a call somebody suspected, `mark` for an operation somebody expected. A hold that named
// nothing (a 710 ms pause whose worst phase covered 1 percent of it) is the shape that escapes all of them, and the
// answer cannot be guessed from a phase list: the phase that was open at the hold's start is often just the last
// short thing that happened to be running. What a reader needs is the frame chain the loop was in, and only a
// sampler that interrupts the running isolate can produce one - `new Error().stack` in the late tick describes the
// tick.
//
// SO THE SAMPLER IS V8'S OWN CPU PROFILER. `Profiler.start` on an in-process `node:inspector` Session arms a sampling
// thread that interrupts the isolate every `intervalUs` and records the frame chain it finds. That is why it can name
// a busy loop at all (a profiler that needed the loop's cooperation would be blocked by exactly the work it is meant
// to find). The profile is a list of samples with `timeDeltas` in microseconds from `startTime`, so a hold's window
// is read out of it by offset - no wall clock is trusted, and samples are attributed to the hold by the profiler's
// own clock.
//
// WHAT IT COSTS. Measured on this host (node 26.3.0, an idle process): 1.3 percent of one core at a 1000 us interval,
// ~176 bytes of heap per sample. Both are bounded by rotating the buffer: the profiler is stopped and restarted every
// `rotateMs` (10 s), so the armed buffer never holds more than one window - tens of thousands of samples, a couple of
// MB, discarded and replaced on every rotation.

// The frames a reader can act on: the app's own files, leaf first. A native frame (`(garbage collector)`, `(idle)`,
// `stringify` with no url), a node internal or an anonymous `(root)` says nothing about which file to open.
const STACK_SKIP_FUNCTIONS = new Set(["(root)", "(idle)", "(program)", "(garbage collector)", "(native)"]);
const STACK_PATH_MARKERS = /(?:^|\/)(lib|routes|public|test|tools|server\.js)(?:\/|$)/;

/** The repo-relative-ish name of a profiled url: `lib/http/respond.js` from any absolute path holding it. */
export function frameFileOf(url) {
  const raw = String(url || "").replace(/^file:\/\//, "").replace(/\\/g, "/");
  if (!raw) return "";
  const marker = raw.match(STACK_PATH_MARKERS);
  if (marker && typeof marker.index === "number") return raw.slice(marker.index).replace(/^\//, "");
  const parts = raw.split("/").filter(Boolean);
  return parts.slice(-2).join("/");
}

function frameOf(callFrame) {
  if (!callFrame) return null;
  const name = String(callFrame.functionName || "");
  const url = String(callFrame.url || "");
  if (!url || url.startsWith("node:") || STACK_SKIP_FUNCTIONS.has(name)) return null;
  const file = frameFileOf(url);
  if (!file) return null;
  const line = Number(callFrame.lineNumber);
  const where = Number.isFinite(line) && line >= 0 ? `${file}:${line + 1}` : file;
  return `${name || "(anonymous)"} (${where})`;
}

/**
 * The frame chains inside one stretch of a V8 CPU profile.
 *
 * `fromMs`/`toMs` are offsets from the profile's own start (`profile.startTime`), the same clock `timeDeltas` counts
 * in. Every sample in the window contributes its chain of app frames, leaf first, up to `depth`; identical chains are
 * counted together and the `top` biggest are returned. `samples` is how many samples the window held, so a reader can
 * tell a chain found once from the chain that held the loop for a second.
 */
export function framesInWindow(profile, { fromMs = -Infinity, toMs = Infinity, depth = 4, top = 5 } = {}) {
  const nodes = new Map();
  for (const node of profile?.nodes || []) nodes.set(node.id, node);
  const samples = profile?.samples || [];
  const deltas = profile?.timeDeltas || [];
  const chains = new Map();
  let inWindow = 0;
  let idle = 0;
  let offset = 0;
  for (let i = 0; i < samples.length; i += 1) {
    // `timeDeltas[i]` is the gap from the previous sample (microseconds), so the running sum is this sample's own
    // offset from the profile's start.
    offset += (Number(deltas[i]) || 0) / 1000;
    if (offset < fromMs || offset > toMs) continue;
    inWindow += 1;
    const frames = [];
    let node = nodes.get(samples[i]);
    let guard = 0;
    while (node && frames.length < depth && guard < 500) {
      guard += 1;
      const frame = frameOf(node.callFrame);
      if (frame) frames.push(frame);
      node = node.parent ? nodes.get(node.parent) : null;
    }
    const key = frames.join(" <- ");
    if (!key) {
      // A sample with no app frame is IDLE OR NATIVE, not a chain: `(idle)`, `(program)`, a GC's own frames. Counting it
      // as a chain with no frames would make the idle count read zero and the line say "no app frame" without saying
      // what was there instead.
      idle += 1;
      continue;
    }
    const entry = chains.get(key) || { frames, samples: 0 };
    entry.samples += 1;
    chains.set(key, entry);
  }
  const ranked = [...chains.values()].sort((a, b) => b.samples - a.samples).slice(0, Math.max(1, Number(top) || 5));
  // HOW MANY SAMPLES THE LOOP WAS NOT IN JS FOR. A window of a `descheduled` hold is mostly `(idle)` and `(program)`
  // samples, and a reader has to be able to tell "the profiler saw nothing it could name" from "there was nothing
  // running to name": the first is a sampler defect, the second is the host holding the process.
  return { samples: inWindow, idle, frames: ranked[0] ? ranked[0].frames : [], chains: ranked };
}

// `node:inspector` is loaded lazily: a runtime built without the inspector (`--without-inspector`, some embedders)
// must not fail this module's import, only leave the sampler unavailable.
async function connectInspector() {
  const { Session } = await import("node:inspector");
  const session = new Session();
  session.connect();
  return {
    post(method, params = {}) {
      return new Promise((resolve, reject) => {
        session.post(method, params, (error, result) => {
          if (error) reject(error instanceof Error ? error : new Error(String((error && error.message) || error)));
          else resolve(result || {});
        });
      });
    },
    disconnect() {
      try {
        session.disconnect();
      } catch {
        /* an already-closed session is not a failure */
      }
    },
  };
}

/**
 * A stack source for the hold finder: V8's CPU profiler, armed, rotated, and readable by window.
 *
 * `connect` is injectable so a test drives it with a fake session and a fake clock; the panel takes `connectInspector`.
 * `capture(fromMono, toMono)` answers a promise of `{ frames, chains, samples, partial }` - `frames` is the chain that
 * held the loop longest, `partial` is true when the armed profile began after the hold did (a rotation that landed
 * inside the hold), in which case the frames describe its tail and nothing about the head is claimed.
 */
export function createLoopStackSampler({
  intervalUs = 1000,
  rotateMs = 10_000,
  depth = 4,
  top = 5,
  mono = () => performance.now(),
  connect = null,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
} = {}) {
  const rotateEvery = Math.max(1000, Number(rotateMs) || 10_000);
  let session = null;
  let startedMono = 0;
  let timer = null;
  let busy = false;
  let available = true;
  let lastError = null;
  let captures = 0;
  let answered = 0;
  let last = null;
  let lastWindow = null;
  let profileSamples = 0;

  const post = async (method, params) => {
    if (!session) throw new Error("the stack sampler is not armed");
    return session.post(method, params || {});
  };

  async function arm() {
    if (session) return true;
    const factory = typeof connect === "function" ? connect : connectInspector;
    const opened = await factory();
    session = opened;
    await post("Profiler.enable", {});
    await post("Profiler.setSamplingInterval", { interval: Math.max(100, Math.round(Number(intervalUs) || 1000)) });
    await post("Profiler.start", {});
    startedMono = mono();
    return true;
  }

  function scheduleRotation() {
    if (timer || rotateEvery <= 0) return;
    timer = setTimer(() => {
      timer = null;
      void rotate();
    }, rotateEvery);
    timer?.unref?.();
  }

  async function rotate() {
    if (!session || busy) {
      scheduleRotation();
      return;
    }
    busy = true;
    try {
      // The buffer is DISCARDED, not kept: the window a hold needs is the last few hundred milliseconds, and the
      // whole point of the rotation is that the armed profile never grows past one.
      const dropped = await post("Profiler.stop", {});
      profileSamples = Array.isArray(dropped?.profile?.samples) ? dropped.profile.samples.length : 0;
      await post("Profiler.start", {});
      startedMono = mono();
    } catch (error) {
      available = false;
      lastError = String((error && error.message) || error);
    } finally {
      busy = false;
      scheduleRotation();
    }
  }

  return {
    async start() {
      if (!available) return false;
      try {
        await arm();
        scheduleRotation();
        return true;
      } catch (error) {
        available = false;
        lastError = String((error && error.message) || error);
        return false;
      }
    },
    /**
     * The frames of the stretch `fromMono`..`toMono` (the monotonic clock the loop-lag sampler stamps holds with).
     * One capture at a time: a second hold that arrives while a capture is in flight is answered `null` rather than
     * queueing behind it, because the profile it would ask about is the one being stopped right now.
     */
    capture(fromMono, toMono) {
      if (!available) return Promise.resolve(null);
      if (busy) return Promise.resolve(null);
      busy = true;
      captures += 1;
      return (async () => {
        try {
          if (!session) await arm();
          const ended = await post("Profiler.stop", {});
          const profile = ended?.profile || { nodes: [], samples: [], timeDeltas: [], startTime: 0, endTime: 0 };
          profileSamples = Array.isArray(profile.samples) ? profile.samples.length : 0;
          const from = Number(fromMono) - startedMono;
          const to = Math.max(from, Number(toMono) - startedMono);
          const found = framesInWindow(profile, { fromMs: from, toMs: to, depth, top });
          lastWindow = {
            fromMs: Math.round(from),
            toMs: Math.round(to),
            windowMs: Math.round(Math.max(0, to - from)),
            profileMs: Math.round((Number(profile.endTime) - Number(profile.startTime)) / 1000),
            profileSamples,
            samples: found.samples,
          };
          await post("Profiler.start", {});
          startedMono = mono();
          answered += 1;
          last = found;
          return { ...found, partial: from < 0, window: lastWindow };
        } catch (error) {
          available = false;
          lastError = String((error && error.message) || error);
          return null;
        } finally {
          busy = false;
        }
      })();
    },
    stats() {
      return {
        armed: Boolean(session),
        available,
        intervalUs: Math.round(Number(intervalUs) || 1000),
        rotateMs: rotateEvery,
        captures,
        answered,
        profileSamples,
        window: lastWindow,
        frames: last ? last.frames : null,
        error: lastError,
      };
    },
    async stop() {
      if (timer) clearTimer(timer);
      timer = null;
      if (!session) return;
      try {
        await post("Profiler.stop", {});
      } catch {
        /* stopping an armed profiler is best effort */
      }
      try {
        session.disconnect();
      } catch {
        /* as above */
      }
      session = null;
    },
  };
}

