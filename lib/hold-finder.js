// THE PANEL'S OWN ACCOUNT OF EVERY HOLD, INCLUDING THE ONES ITS PHASE WRAPPER NEVER SAW (queue row 1661).
//
// A hold is a stretch where the panel's only thread did not run: the loop-lag sampler notices it when a scheduled tick
// arrives late, and `ms` is exactly how late. That sampler can also classify the gap (loop-pause, gc-pause,
// descheduled) and say what CPU it spent, but it cannot say which work held the thread - and the baseline measured
// holds of 4 to 9 seconds whose activity read "idle" and which the slow-phase log recorded NOT AT ALL, because the
// slow-phase log only keeps what `syncTiming.measure` wrapped.
//
// This module is the second reader of the same evidence. It records a hold on its own terms, without wrapping the code
// anybody suspects, and answers two questions per hold from intervals that have already CLOSED:
//
//   phase     the innermost synchronous phase that was open when the hold BEGAN, or null. A hold is detected by a
//             timer that fires after the blocking work returns, so the phase that caused it has ended by then; the
//             answer comes from `syncTiming.window`, which reads the closed intervals, not from what is open now.
//   covered   whether a synchronous phase overlapped ANY part of the hold, and how many milliseconds it covered.
//             Partial coverage is the interesting case: a hold that began inside a short phase and continued after it
//             ended is named at its start and mostly unexplained, and saying so is more useful than either lie.
//
// A hold of `findingMs` or more that nothing named is a FINDING, not a gap: it is counted, it is printed in the panel's
// own diagnostics (`GET /api/diagnostics` -> `holds`), and it writes ONE warning line naming the hold's start, its
// classification and the last named mark before it (`syncTiming.mark`), which is what an operation that nobody wrapped
// leaves behind. The gate this readout exists to carry is stated by its own shape: every hold at or over the threshold
// has to be named, and `gate.met` says whether that is true right now.
//
// EVERY HOLD IS IN EXACTLY ONE BUCKET (queue row 1845). The phase map used to be written only for the holds a phase had
// NAMED, so the panel's own answer to "where does the time go" was a map of 4 holds out of 173 and the other 169 - the
// majority, and exactly the ones nobody has attributed - were absent from it rather than counted as unknown. A summary
// that omits most of its population is worse than no summary, because it reads as complete. So a hold is placed once,
// in one of four kinds of bucket:
//
//   a phase bucket   the synchronous phase that explained the hold. The strong claim, and the one the gate reads.
//   a stack bucket   the function the sampled frames were in while the loop was held, keyed by function and file, so
//                    one function's call sites cluster instead of splitting. A profiler's name is a weaker claim than
//                    a phase's, and it is a name.
//   (unattributed)   nothing named it and no stack was asked for, or none came back.
//   (stack pending)  a stack was asked for and has not answered yet.
//
// The last two are buckets too, present from the first read with a count of 0: a bucket that is absent cannot be told
// from a bucket nobody thought to count. `coverage` carries the four counts, their sum, and whether that sum is the
// hold count, so the map can be seen to cover its population rather than assumed to.
//
// `named`, `unnamed` and `gate` keep the meaning they had: a hold is NAMED when a synchronous phase covered at least
// half of it. The gate asks whether the code can still name the holds it wraps; `coverage` asks whether the map
// accounts for every hold it recorded. A stack name answers the second question, not the first.
//
// Nothing here changes behaviour. It records, counts and prints; the hold still happens.
import { performance } from "node:perf_hooks";
import { logger } from "./log.js";

const RECENT_KEPT = 25;

// THE TWO BUCKETS THAT ARE NOT A NAME (queue row 1845). Their keys are parenthesised because a phase label from
// `syncTiming` and a frame from the profiler never read like this, so a real name cannot collide with a bucket whose
// whole meaning is "nothing named this".
const UNATTRIBUTED = "(unattributed)";
const PENDING = "(stack pending)";

const clip = (text, max = 80) => {
  const s = String(text ?? "");
  return s.length > max ? `${s.slice(0, max)}...` : s;
};

// THE NAME A STACK GIVES A HOLD (queue row 1845). The sampler reports a chain leaf first, each frame as
// `name (file:line)` (`lib/loop-lag.js` `frameOf`), and the line number is what would split a bucket: one function
// called from two places, or from one place at two statements, is one answer to "where does the time go" and has to
// count as one bucket. So the key keeps the function and the file and drops the line.
function stackNameOf(answer) {
  const chain = answer && Array.isArray(answer.frames) && answer.frames.length
    ? answer.frames
    : answer && Array.isArray(answer.chains) && answer.chains[0] && Array.isArray(answer.chains[0].frames) && answer.chains[0].frames.length
      ? answer.chains[0].frames
      : [];
  if (!chain.length) return null;
  const leaf = String(chain[0] ?? "").trim().replace(/:\d+\)$/, ")");
  return leaf || null;
}

// AN ANSWER THAT NAMES SOMETHING: the profiler's own shape, tested once, so a stack handed in with the evidence and
// one that arrives as a promise cannot disagree about what an answer is.
function answerOf(value) {
  if (!value || typeof value !== "object") return null;
  if (!Array.isArray(value.frames) || !value.chains || !value.chains.length) return null;
  return value;
}

export function createHoldFinder({
  thresholdMs = 500,
  findingMs = 500,
  limit = RECENT_KEPT,
  phases = null,
  marks = null,
  now = () => Date.now(),
  mono = () => performance.now(),
  warn = (...args) => logger.warn(...args),
  onFinding = null,
} = {}) {
  const threshold = Math.max(1, Number(thresholdMs) || 500);
  const findingAt = Math.max(threshold, Number(findingMs) || threshold);
  const cap = Math.max(1, Math.floor(Number(limit) || RECENT_KEPT));
  const recent = [];
  const byPhase = new Map();
  let count = 0;
  let maxMs = 0;
  let findings = 0;
  let namedCount = 0;
  let unnamedCount = 0;
  let stacked = 0;

  // THE ONE PLACE A BUCKET IS MADE (queue row 1845). `source` is what the bucket's name came from, and it is read by
  // `coverage` rather than left for a caller to infer from the key.
  function bucketOf(key, source) {
    let entry = byPhase.get(key);
    if (!entry) {
      entry = {
        key,
        source,
        n: 0,
        maxMs: 0,
        // THE ONE BUCKET THAT CAN SHRINK KEEPS ITS OWN MEMBERS. A pending hold leaves here exactly once, when its
        // stack answers or fails, and a max it cannot recompute after that removal would be a stale number presented
        // as a measured one: so pending holds the millisecond values it is carrying and reads n and maxMs off them.
        // Every other bucket only grows, and two counters are enough.
        held: source === "pending" ? [] : null,
      };
      byPhase.set(key, entry);
    }
    return entry;
  }

  function put(hold, key, source) {
    const entry = bucketOf(key, source);
    entry.n += 1;
    entry.maxMs = Math.max(entry.maxMs, hold.ms);
    if (entry.held) entry.held.push(hold.ms);
    hold.bucket = key;
  }

  // THE DELETE ON WRITE (queue row 1845): a pending hold is taken OUT of the pending bucket before it is put in any
  // other one, so the two never count it at once and the buckets sum to the hold count at every instant. A hold that
  // is not pending refuses the lift, which is what makes the move idempotent when an answer resolves twice or a
  // reporter throws inside the handler.
  function lift(hold) {
    const entry = byPhase.get(hold.bucket);
    if (!entry || !entry.held) return false;
    const at = entry.held.indexOf(hold.ms);
    if (at < 0) return false;
    entry.held.splice(at, 1);
    entry.n = entry.held.length;
    entry.maxMs = entry.held.reduce((max, ms) => Math.max(max, ms), 0);
    return true;
  }

  function move(hold, key, source) {
    if (!lift(hold)) return false;
    put(hold, key, source);
    return true;
  }

  // THE NAME A NAMED HOLD CARRIES, exactly as the previous shape keyed it: the phase open at the hold's start, else the
  // first phase that overlapped it, else "?" - a phase whose name never reached us, which is a name we could not read
  // rather than no name at all.
  function phaseNameOf(hold) {
    return String(hold.phase || (hold.covering[0] && hold.covering[0].phase) || "?");
  }

  function lineFor(hold) {
    const touched = hold.phase || (hold.covering[0] && hold.covering[0].phase) || null;
    const where = hold.named
      ? `phase ${touched || "?"} (${hold.coveragePct}% of it)`
      : touched
        ? `no phase (${touched} touched ${hold.coveragePct}% of it)`
        : "no synchronous phase";
    const mark = hold.mark ? `, last mark ${clip(hold.mark.label, 40)} ${hold.mark.beforeMs}ms before` : "";
    const verdict = hold.finding ? " - FINDING" : "";
    return `loop hold ${Math.round(hold.ms)}ms at ${hold.startedAt}: ${where} (${hold.kind || "unclassified"}, activity ${hold.activity || "?"}, cpu ${hold.cpuPct ?? "?"}%)${mark}${verdict}`;
  }

  // THE SECOND LINE, FOR THE HOLDS THE FIRST ONE COULD NOT NAME (queue row 1758). A phase name answers "which wrapped
  // call was open"; the frame chain answers "which code was running", which is the question a hold of unknown shape
  // leaves a reader with. It is written a few milliseconds after the hold line, because the profiler has to be stopped
  // and read before its samples can be named, and it says how many samples the window held so a chain found once is
  // not read as the whole story.
  function frameLine(hold, stack) {
    const top = (stack.chains && stack.chains[0]) || null;
    const chain = (stack.frames || []).join(" <- ");
    const windowMs = stack.window && Number.isFinite(Number(stack.window.windowMs)) ? Number(stack.window.windowMs) : Math.round(hold.ms);
    const tail = stack.partial ? "; partial: the profile began inside the hold so this names its tail" : "";
    const idle = Number(stack.idle) > 0 ? `; ${stack.idle} in idle or native code` : "";
    // THE WINNER'S OWN SAMPLE COUNT, because one sample of a chain is not the same claim as a hundred: a hold that is
    // mostly `idle` samples with one app frame caught in it is the host holding the process, not that function holding
    // the loop, and the count is what lets a reader tell them apart.
    const weight = top ? `${top.samples} of ${stack.samples} sample(s)` : `${stack.samples} sample(s)`;
    return `loop hold ${Math.round(hold.ms)}ms at ${hold.startedAt} - held by ${chain || "(no app frame in the window)"} (${weight} of the ${windowMs} ms window${idle}${tail})`;
  }

  // THE TWO BUCKETS EVERY HOLD CAN FALL BACK TO EXIST BEFORE ANY HOLD DOES (queue row 1845). A bucket that is absent
  // from the payload cannot be told from one nobody thought to count, so an empty panel answers "0 unattributed, 0
  // waiting" instead of answering nothing at all.
  bucketOf(UNATTRIBUTED, "none");
  bucketOf(PENDING, "pending");

  return {
    // One hold, from the loop-lag sampler. `monoStart`/`monoEnd` are the monotonic clock (`performance.now()` in the
    // panel), the same clock `syncTiming.measure` stamps, so the window query lines up with the phase intervals.
    observe(evidence = {}) {
      const ms = Number(evidence.ms);
      if (!Number.isFinite(ms) || ms < threshold) return null;
      const monoEndExact = Number.isFinite(Number(evidence.monoEnd)) ? Number(evidence.monoEnd) : Number(mono());
      const monoStartExact = Number.isFinite(Number(evidence.monoStart)) ? Number(evidence.monoStart) : monoEndExact - ms;
      // The window is queried on the EXACT instants, never the rounded ones: a phase that began 0.4 ms after the hold's
      // start is inside it, and rounding the start down would make that phase invisible to `openAtStart`.
      const coverage = phases && typeof phases.window === "function"
        ? phases.window(monoStartExact, monoEndExact)
        : { openAtStart: null, covered: false, coverageMs: 0, overlapping: [] };
      const mark = marks && typeof marks.markBefore === "function" ? marks.markBefore(monoStartExact) : null;
      const markTail = marks && typeof marks.marksBefore === "function" ? marks.marksBefore(monoStartExact, 3) : (mark ? [mark] : []);
      const coverageMs = Math.max(0, Math.min(ms, Number(coverage.coverageMs) || 0));
      const hold = {
        ms: Math.round(ms),
        at: new Date(Number(evidence.at) || now()).toISOString(),
        startedAt: new Date((Number(evidence.at) || now()) - ms).toISOString(),
        monoStart: Math.round(monoStartExact),
        monoEnd: Math.round(monoEndExact),
        phase: coverage.openAtStart || null,
        covered: Boolean(coverage.covered),
        coverageMs: Math.round(coverageMs),
        coveragePct: ms > 0 ? Math.round((coverageMs / ms) * 100) : 0,
        covering: coverage.overlapping || [],
        // NAMED MEANS THE PHASE EXPLAINED THE HOLD, NOT THAT IT TOUCHED IT (row 1661). A phase that covered 5 ms of a
        // 4,219 ms hold was open at the hold's start and is not what held the loop; counting it as a name is exactly the
        // vacuous pass this finder exists to stop. Half the hold is the line: at or over it the phase is the
        // explanation, under it the hold is unnamed and the coverage is reported beside it as a partial fact.
        named: coverageMs >= ms / 2,
        activity: evidence.activity ?? null,
        kind: evidence.kind ?? null,
        cpuMs: evidence.cpuMs ?? null,
        cpuPct: evidence.cpuPct ?? null,
        processCpuMs: evidence.processCpuMs ?? null,
        processCpuPct: evidence.processCpuPct ?? null,
        gcMs: evidence.gcMs ?? null,
        mark: mark ? { label: mark.label, wall: mark.wall, beforeMs: mark.beforeMs } : null,
        marks: markTail.map((m) => ({ label: m.label, wall: m.wall, beforeMs: m.beforeMs })),
        // THE FRAMES, WHEN A SAMPLER WAS ASKED (row 1758). `null` is "no sampler wired"; `[]` is "asked, no answer
        // yet"; an array with names is the chain that held the loop, filled in a few milliseconds later.
        frames: null,
        stack: null,
        // THE BUCKET THIS HOLD WAS COUNTED IN (row 1845), named here so a reader of `recent` can see where each hold
        // went instead of reconstructing it from the map. A hold moves out of `(stack pending)` and this follows it.
        bucket: null,
        finding: false,
        line: "",
      };
      hold.finding = hold.ms >= findingAt && !hold.named;
      hold.line = lineFor(hold);
      const answered = answerOf(evidence.stack);
      const pending = !answered && evidence.frames && typeof evidence.frames.then === "function" ? evidence.frames : null;
      const stackName = answered ? stackNameOf(answered) : null;
      // ONE BUCKET PER HOLD, DECIDED HERE (row 1845). The phase is the strong claim and comes first; a hold the phase
      // could not name takes its stack's name; a hold whose stack is still in flight is pending, never absent; and a
      // hold nothing asked about is unattributed, counted and printed. There is no fifth exit from this if-chain, which
      // is the property the map's sum is asserted against.
      if (hold.named) put(hold, phaseNameOf(hold), "phase");
      else if (stackName) put(hold, stackName, "stack");
      else if (pending) put(hold, PENDING, "pending");
      else put(hold, UNATTRIBUTED, "none");
      if (answered) {
        hold.stack = answered;
        hold.frames = answered.frames;
        stacked += 1;
        try { warn(frameLine(hold, answered)); } catch { /* a broken reporter must not take the finder down */ }
      }
      if (pending) {
        hold.frames = [];
        Promise.resolve(pending)
          .then((value) => {
            const answer = answerOf(value);
            if (!answer) {
              // AN ANSWER THAT NAMES NOTHING IS NOT A NAME: a profiler that saw only idle samples has answered the
              // question, and the answer is that nothing in JS held the loop. The hold leaves pending for the explicit
              // unattributed bucket rather than staying pending forever or disappearing.
              move(hold, UNATTRIBUTED, "none");
              return;
            }
            hold.stack = answer;
            hold.frames = answer.frames;
            stacked += 1;
            const name = stackNameOf(answer);
            if (name) move(hold, name, "stack");
            else move(hold, UNATTRIBUTED, "none");
            try { warn(frameLine(hold, answer)); } catch { /* a broken reporter must not take the finder down */ }
          })
          .catch(() => {
            // A SAMPLER THAT COULD NOT ANSWER LEAVES A COUNTED HOLD, NOT A LOST ONE (row 1845): the same move to
            // unattributed, so a failing profiler shows up as a number in the map instead of as an absence.
            move(hold, UNATTRIBUTED, "none");
          });
      }
      count += 1;
      maxMs = Math.max(maxMs, hold.ms);
      if (hold.named) {
        namedCount += 1;
      } else {
        unnamedCount += 1;
      }
      recent.push(hold);
      if (recent.length > cap) recent.shift();
      if (hold.finding) {
        findings += 1;
        try { warn(hold.line); } catch { /* a broken reporter must not take the finder down */ }
        try { if (typeof onFinding === "function") onFinding(hold); } catch { /* as above */ }
      }
      return hold;
    },
    stats() {
      const phasesOut = {};
      // THE COVERAGE, COUNTED FROM THE SAME MAP THE READER IS HANDED (row 1845): every hold is in exactly one bucket, so
      // `sum` is the hold count and `complete` is the statement that the summary covers its whole population. A reader
      // who does not trust the map can put the two numbers against each other instead of assuming.
      const coverage = { holds: count, byPhase: 0, byStack: 0, unattributed: 0, pending: 0, sum: 0, complete: false };
      for (const [name, entry] of byPhase) {
        phasesOut[name] = { n: entry.n, maxMs: Math.round(entry.maxMs), source: entry.source };
        coverage.sum += entry.n;
        if (entry.source === "phase") coverage.byPhase += entry.n;
        else if (entry.source === "stack") coverage.byStack += entry.n;
        else if (entry.source === "pending") coverage.pending += entry.n;
        else coverage.unattributed += entry.n;
      }
      coverage.complete = coverage.sum === coverage.holds;
      const holds = count;
      return {
        thresholdMs: threshold,
        findingMs: findingAt,
        count: holds,
        maxMs: Math.round(maxMs),
        named: namedCount,
        unnamed: unnamedCount,
        findings,
        // HOW MANY HOLDS THE STACK ANSWERED (row 1758). Beside `unnamed`, because it is the number that turns an
        // unnamed hold from a mystery into a file and a line - and 0 says the sampler is not wired or is failing. It
        // counts ANSWERS; `coverage.byStack` counts the holds an answer actually named.
        stacked,
        byPhase: phasesOut,
        // HOW MUCH OF THE POPULATION THE MAP ACCOUNTS FOR (row 1845). The four bucket counts, their sum, and whether
        // that sum is the hold count, so "where does the time go" carries its own coverage.
        coverage,
        // THE GATE THIS READOUT CARRIES: every hold at or over the threshold is named, and nothing over a second
        // happened unnamed. `met` is the whole statement, so a reader does not have to recompute it from counters.
        gate: { thresholdMs: threshold, holds, named: namedCount, unnamed: unnamedCount, met: holds === 0 || unnamedCount === 0 },
        recent: recent.map((hold) => ({ ...hold, covering: hold.covering.map((c) => ({ ...c })), mark: hold.mark ? { ...hold.mark } : null, marks: (hold.marks || []).map((m) => ({ ...m })) })),
      };
    },
  };
}
