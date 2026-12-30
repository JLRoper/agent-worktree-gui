// Measure actual synchronous work rather than inferring blame from an overlapping async activity
// label. The wrapper preserves the wrapped function's return value and exceptions, and retains
// only bounded, static phase names and durations (never request bodies, paths or credentials).
//
// TWO READOUTS, AND THEY ANSWER DIFFERENT QUESTIONS (queue row 1641). `recent` is the slow-phase log: only phases at or
// over the threshold, the last 20, which is what a warning line is written from. `byPhase` is the distribution: every
// call, per phase, with a p95 and a max - because a target stated as "construction p95 under 500 ms" cannot be read off
// a log that only kept the ones slower than a threshold. The per-phase ring is bounded at 200 samples and the number of
// distinct phase names is whatever the source names (a handful), so the whole readout is a few kilobytes.
import { performance } from "node:perf_hooks";
import { logger } from "./log.js";

const PHASE_SAMPLES = 200;

export function createSyncTiming({ thresholdMs = 250, limit = 20, now = () => performance.now(),
  wallNow = () => Date.now(), warn = (...args) => logger.warn(...args) } = {}) {
  const threshold = Math.max(1, Number(thresholdMs) || 250);
  const cap = Math.max(1, Math.floor(Number(limit) || 20));
  const recent = [];
  const phases = new Map(); // name -> { count, maxMs, samples: number[] }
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

  return {
    measure(phase, fn) {
      const started = now();
      try {
        return fn();
      } finally {
        const ms = Math.max(0, now() - started);
        record(phase, ms);
        if (ms >= threshold) {
          const entry = { phase: String(phase), ms: Math.round(ms), at: new Date(wallNow()).toISOString() };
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
    note(phase, ms) {
      const value = Number(ms);
      if (!Number.isFinite(value) || value < 0) return;
      record(phase, value);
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
      return { thresholdMs: threshold, count, maxMs, recent: recent.map((entry) => ({ ...entry })), byPhase };
    },
  };
}

export const syncTiming = createSyncTiming();
