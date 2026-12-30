// Measure actual synchronous work rather than inferring blame from an overlapping async activity
// label. The wrapper preserves the wrapped function's return value and exceptions, and retains
// only bounded, static phase names and durations (never request bodies, paths or credentials).
//
// TWO READOUTS, AND THEY ANSWER DIFFERENT QUESTIONS (queue row 1641). `recent` is the slow-phase log: only phases at or
// over the threshold, the last 20, which is what a warning line is written from. `byPhase` is the distribution: every
// call, per phase, with a p95 and a max - because a target stated as \"construction p95 under 500 ms\" cannot be read off
// a log that only kept the ones slower than a threshold. The per-phase ring is bounded at 200 samples and the number of
// distinct phase names is whatever the source names (a handful), so the whole readout is a few kilobytes.
//
// A THIRD READOUT, AND IT ANSWERS THE QUESTION THE FIRST TWO CANNOT (queue row 1661). The ring above is a LOG OF THE
// PHASES THIS WRAPPER WATCHED, so a hold that no `measure` call contains is invisible to it - and the worst holds on
// this panel are exactly that shape. So every call now also leaves a bounded INTERVAL in `intervals` ({phase, from, to}
// on the monotonic clock), and `window(from, to)` answers, for a stretch of the loop's own time, which phase was OPEN
// when it began and how much of it any phase covered. A hold is detected after it ends, by a timer that fires late, so
// the phase that held the loop has already closed by then: the answer has to be read from closed intervals, never from
// what is open now. `mark(label)` is the other half of the same idea - a named breadcrumb with no interval, written
// where an operation starts, so a hold that begins inside work nobody wrapped still carries the name of the operation
// that had just started. Neither readout changes what a request does.
import { performance } from "node:perf_hooks";
import { logger } from "./log.js";

const PHASE_SAMPLES = 200;
// Closed intervals kept for the hold finder. A hold is matched against the intervals that were open when it began, so
// the ring only has to outlive the longest hold a reader would care about plus the timer that notices it; 400 covers a
// minute of ordinary phase traffic and costs a few tens of kilobytes.
const INTERVALS_KEPT = 400;
// Named marks kept. A mark is a point, not an interval, and the question asked of it is always "what was the most
// recent one before this instant", so a short ring is enough.
const MARKS_KEPT = 60;

export function createSyncTiming({ thresholdMs = 250, limit = 20, now = () => performance.now(),
  wallNow = () => Date.now(), warn = (...args) => logger.warn(...args),
  intervalsKept = INTERVALS_KEPT, marksKept = MARKS_KEPT } = {}) {
  const threshold = Math.max(1, Number(thresholdMs) || 250);
  const cap = Math.max(1, Math.floor(Number(limit) || 20));
  const intervalCap = Math.max(1, Math.floor(Number(intervalsKept) || INTERVALS_KEPT));
  const markCap = Math.max(1, Math.floor(Number(marksKept) || MARKS_KEPT));
  const recent = [];
  const phases = new Map(); // name -> { count, maxMs, samples: number[] }
  const intervals = []; // { phase, from, to } on the monotonic clock, closed
  const marks = []; // { label, at, wall } on the monotonic and wall clocks
  let count = 0;
  let maxMs = 0;

  function record(phase, ms) {
    const name = String(phase);
    let entry = phases.get(name);
    if (!entry) {
      entry = { count: 0, maxMs: 0, samples: [] };
      phases.set(name, entry);
    }
    entry.count += 1;
    const rounded = Math.round(ms);
    if (rounded > entry.maxMs) entry.maxMs = rounded;
    entry.samples.push(rounded);
    if (entry.samples.length > PHASE_SAMPLES) entry.samples.shift();
  }

  function percentile(samples, q) {
    if (!samples.length) return null;
    const sorted = [...samples].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
    return sorted[index];
  }

  // Marks written at or before `at`, newest first. Kept a plain function so the returned object's methods can share it
  // without depending on `this` (a caller may destructure `markBefore`).
  function marksBefore(at, limit = 3) {
    const instant = Number(at);
    const out = [];
    for (let i = marks.length - 1; i >= 0 && out.length < Math.max(1, limit); i -= 1) {
      if (marks[i].at <= instant) out.push({ label: marks[i].label, wall: marks[i].wall, beforeMs: Math.round(instant - marks[i].at) });
    }
    return out;
  }

  return {
    measure(phase, fn) {
      const started = now();
      const name = String(phase);
      try {
        return fn();
      } finally {
        const ended = now();
        const ms = Math.max(0, ended - started);
        // THE INTERVAL, kept whatever the duration: a hold that begins inside a short phase and continues after it has
        // ended is only explainable if the short phase's own span is on record (row 1661).
        intervals.push({ phase: name, from: started, to: ended });
        if (intervals.length > intervalCap) intervals.shift();
        record(name, ms);
        if (ms >= threshold) {
          const entry = { phase: name, ms: Math.round(ms), at: new Date(wallNow()).toISOString() };
          count += 1;
          maxMs = Math.max(maxMs, entry.ms);
          recent.push(entry);
          if (recent.length > cap) recent.shift();
          try { warn(`slow synchronous phase: ${entry.phase} took ${entry.ms}ms`); } catch { /* diagnostics must not break the request */ }
        }
      }
    },
    // A PHASE MEASURED OUTSIDE THIS WRAPPER (queue row 1641). The async build spans yields, so no single `measure`
    // call can hold it - the caller times it and hands the milliseconds in. Recorded into the same ring and the same
    // byPhase readout, so a p95 covers both kinds of phase and a reader does not have to know which path produced it.
    // There is NO interval for a noted phase (nobody told us when it began), so the hold finder never credits one.
    note(phase, ms) {
      const value = Number(ms);
      if (!Number.isFinite(value) || value < 0) return;
      record(phase, value);
    },
    // A NAMED BREADCRUMB, with no span: `mark(\"collision sweep\")` at the top of a burst names the operation a hold
    // began inside, without claiming the burst was measured or that it covered the hold (row 1661).
    mark(label) {
      const text = String(label ?? "").slice(0, 80);
      if (!text) return;
      marks.push({ label: text, at: now(), wall: new Date(wallNow()).toISOString() });
      if (marks.length > markCap) marks.shift();
    },
    // The most recent mark written at or before `at` (monotonic), and how long before the caller's instant it landed.
    markBefore(at) {
      const list = marksBefore(at, 1);
      return list.length ? list[0] : null;
    },
    // The marks written at or before `at` (monotonic), newest first, at most `limit`. A hold records the tail, not one
    // name: the operation that held the loop and the request that happened to be in flight leave two different marks,
    // and a reader needs both to tell them apart (row 1661).
    marksBefore(at, limit = 3) {
      return marksBefore(at, limit);
    },
    // WHAT WAS OPEN WHEN A STRETCH OF THE LOOP BEGAN, AND HOW MUCH OF IT ANY PHASE COVERED. `from`/`to` are monotonic
    // milliseconds (the same clock `measure` stamps). `openAtStart` is the innermost phase whose interval contains the
    // start instant; `covered` is true when at least one closed phase overlapped the stretch at all, and `coverageMs`
    // is the union of those overlaps (nested phases count once). `overlapping` is bounded to the eight largest.
    window(from, to) {
      const lo = Math.min(Number(from), Number(to));
      const hi = Math.max(Number(from), Number(to));
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) {
        return { openAtStart: null, covered: false, coverageMs: 0, overlapping: [] };
      }
      let openAtStart = null;
      let openFrom = -Infinity;
      const hits = [];
      for (const iv of intervals) {
        if (iv.to <= lo || iv.from >= hi) continue;
        const overlapMs = Math.max(0, Math.min(hi, iv.to) - Math.max(lo, iv.from));
        if (iv.from <= lo && iv.to > lo && iv.from >= openFrom) {
          openAtStart = iv.phase;
          openFrom = iv.from;
        }
        hits.push({ from: Math.max(lo, iv.from), to: Math.min(hi, iv.to), phase: iv.phase, ms: Math.round(iv.to - iv.from), overlapMs });
      }
      // The union, so a phase nested inside another is not counted twice.
      const spans = hits.map((h) => [h.from, h.to]).sort((a, b) => a[0] - b[0]);
      let coverageMs = 0;
      let cursorStart = null;
      let cursorEnd = null;
      for (const [a, b] of spans) {
        if (cursorStart === null) { cursorStart = a; cursorEnd = b; continue; }
        if (a <= cursorEnd) { cursorEnd = Math.max(cursorEnd, b); continue; }
        coverageMs += cursorEnd - cursorStart;
        cursorStart = a;
        cursorEnd = b;
      }
      if (cursorStart !== null) coverageMs += cursorEnd - cursorStart;
      hits.sort((a, b) => b.overlapMs - a.overlapMs);
      return {
        openAtStart,
        covered: coverageMs > 0,
        coverageMs: Math.round(coverageMs),
        overlapping: hits.slice(0, 8).map((h) => ({ phase: h.phase, ms: h.ms, overlapMs: Math.round(h.overlapMs) })),
      };
    },
    stats() {
      const byPhase = {};
      for (const [name, entry] of phases) {
        byPhase[name] = {
          count: entry.count,
          p50Ms: percentile(entry.samples, 0.5),
          p95Ms: percentile(entry.samples, 0.95),
          maxMs: entry.maxMs,
        };
      }
      return { thresholdMs: threshold, count, maxMs, recent: recent.map((entry) => ({ ...entry })), byPhase, intervals: intervals.length };
    },
  };
}

export const syncTiming = createSyncTiming();
