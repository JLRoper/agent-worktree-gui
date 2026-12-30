// THE PANEL'S OWN ACCOUNT OF EVERY HOLD, INCLUDING THE ONES ITS PHASE WRAPPER NEVER SAW (queue row 1661).
//
// A hold is a stretch where the panel's only thread did not run: the loop-lag sampler notices it when a scheduled tick
// arrives late, and `ms` is exactly how late. That sampler can also classify the gap (loop-pause, gc-pause,
// descheduled) and say what CPU it spent, but it cannot say which work held the thread - and the baseline measured
// holds of 4 to 9 seconds whose activity read \"idle\" and which the slow-phase log recorded NOT AT ALL, because the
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
// Nothing here changes behaviour. It records, counts and prints; the hold still happens.
import { performance } from "node:perf_hooks";
import { logger } from "./log.js";

const RECENT_KEPT = 25;

const clip = (text, max = 80) => {
  const s = String(text ?? "");
  return s.length > max ? `${s.slice(0, max)}...` : s;
};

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

  function nameOf(phase) {
    const key = String(phase);
    let entry = byPhase.get(key);
    if (!entry) {
      entry = { n: 0, maxMs: 0 };
      byPhase.set(key, entry);
    }
    entry.n += 1;
    entry.maxMs = Math.max(entry.maxMs, 0);
    return entry;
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
        finding: false,
        line: "",
      };
      hold.finding = hold.ms >= findingAt && !hold.named;
      hold.line = lineFor(hold);
      count += 1;
      maxMs = Math.max(maxMs, hold.ms);
      if (hold.named) {
        namedCount += 1;
        const entry = nameOf(hold.phase || (hold.covering[0] && hold.covering[0].phase) || "?");
        entry.maxMs = Math.max(entry.maxMs, hold.ms);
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
      for (const [name, entry] of byPhase) phasesOut[name] = { n: entry.n, maxMs: entry.maxMs };
      const holds = count;
      return {
        thresholdMs: threshold,
        findingMs: findingAt,
        count: holds,
        maxMs: Math.round(maxMs),
        named: namedCount,
        unnamed: unnamedCount,
        findings,
        byPhase: phasesOut,
        // THE GATE THIS READOUT CARRIES: every hold at or over the threshold is named, and nothing over a second
        // happened unnamed. `met` is the whole statement, so a reader does not have to recompute it from counters.
        gate: { thresholdMs: threshold, holds, named: namedCount, unnamed: unnamedCount, met: holds === 0 || unnamedCount === 0 },
        recent: recent.map((hold) => ({ ...hold, covering: hold.covering.map((c) => ({ ...c })), mark: hold.mark ? { ...hold.mark } : null, marks: (hold.marks || []).map((m) => ({ ...m })) })),
      };
    },
  };
}
