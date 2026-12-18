// Events per second, kept as a SERIES instead of a lifetime average (queue row 1227).
//
// THE DEFECT. `/api/state` stats carried exactly two fields: `rowEvents` and `startedAt`, and `startedAt` is the
// PANEL'S BOOT. The only rate those two can answer is "row writes divided by the age of this process", so a reader
// who watched the number fall from above 4/s to about 2/s had nothing to compare it with: a panel bounce erased the
// curve, two readings from two instances measured different spans, and "is this time of day or a slower provider"
// was unanswerable by construction. The panel showed an average since boot and called it a rate.
//
// THE FIX. A bounded ring of samples, each one the counter read at a fixed cadence:
//
//   { startAt, at, seconds, events, eps, gapSeconds }
//
// `events` is the delta of the panel's own row counter over `seconds` (the ACTUAL elapsed time between two reads,
// not the nominal interval), and `eps` is that delta divided by that span. A sample is one integer read plus a few
// numbers - never a scan - so taking one a minute costs nothing. The ring keeps at most `limit` samples and drops
// the OLDEST when it overflows, so a panel that lives for a month still serves the same bounded payload.
//
// THE WINDOW. Each sample names the window IT covers (`startAt` to `at`, and `seconds`), and the payload names the
// window the whole series covers (`window.from`, `window.to`, `window.seconds`, plus `measuredSeconds` and
// `gapSeconds`). `current` is the newest sample ITSELF - not a second computation - so the number beside the
// series and the series cannot disagree: they are one object.
//
// THE COUNTER RESETS AT BOOT, SO A RESTART IS A GAP, NOT A NEGATIVE RATE. Every sample is persisted beside the
// other panel state, so a restart serves the history it recorded BEFORE it. The new process's counter starts at
// zero, so the first interval after a boot is not measurable: it re-bases on the new counter and marks the
// unmeasured span as `gapSeconds` on the next sample. A series older than `EPS_MAX_AGE_MS` is dropped on load
// rather than stretched across an absence nobody measured.
//
// WHAT THIS MODULE DOES NOT OWN. The counter. `readCount` is handed in (the panel passes `store.stats.rowEvents`),
// which keeps this file pure arithmetic over numbers and lets a test walk a whole day of samples with a virtual
// clock and no panel at all.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

/** One sample a minute, matching the row: "at least one hour of history at a resolution of one minute". */
export const EPS_INTERVAL_MS = 60_000;
/** One hour of samples at that cadence. The ring is bounded by COUNT, so a long-lived panel cannot grow it. */
export const EPS_LIMIT = 60;
/** The history file's shape. A version is here so a later change can refuse a shape it does not understand. */
export const EPS_VERSION = 1;
// A series older than two full windows is not loaded: stretching a two-hour-old line across the top of the chart
// would read as "the panel was quiet", when the truth is that nobody was measuring. Two windows keeps an hour of
// history available after an hour of downtime, and drops a weekend's shutdown honestly.
export const EPS_MAX_AGE_MS = 2 * 60 * 60 * 1000;
// A sample whose span is more than this many intervals is not a slow tick, it is a stopped panel: the interval is
// re-based and the span is recorded as a gap instead of smearing an unknown amount of work over it.
const GAP_INTERVALS = 5;

const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;
const iso = (ms) => new Date(ms).toISOString();

function parseSample(raw, { intervalMs }) {
  if (!raw || typeof raw !== "object") return null;
  const at = Date.parse(raw.at);
  const startAt = Date.parse(raw.startAt);
  const seconds = Number(raw.seconds);
  const events = Number(raw.events);
  const eps = Number(raw.eps);
  if (!Number.isFinite(at) || !Number.isFinite(startAt) || at <= startAt) return null;
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > (intervalMs / 1000) * GAP_INTERVALS) return null;
  if (!Number.isFinite(events) || events < 0) return null;
  if (!Number.isFinite(eps) || eps < 0) return null;
  const gapSeconds = Number(raw.gapSeconds);
  return {
    startAt: iso(startAt),
    at: iso(at),
    seconds: round6(seconds),
    events,
    eps: round6(eps),
    gapSeconds: Number.isFinite(gapSeconds) && gapSeconds > 0 ? round6(gapSeconds) : 0,
  };
}

function dirOf(file) {
  const text = String(file);
  const idx = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\"));
  return idx > 0 ? text.slice(0, idx) : ".";
}

/**
 * The ring. See the header for the contract; `payload()` is what `/api/state` serves under `stats.eps` and what
 * the header's sparkline draws.
 */
export function createEpsRing({
  limit = EPS_LIMIT,
  intervalMs = EPS_INTERVAL_MS,
  file = null,
  readCount = () => 0,
  onChange = () => {},
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
  log = () => {},
} = {}) {
  const bound = Math.max(1, Math.floor(Number(limit) || EPS_LIMIT));
  const span = Math.max(1000, Math.floor(Number(intervalMs) || EPS_INTERVAL_MS));
  let samples = [];
  let baseline = null; // { events, at } - the counter and moment the NEXT sample measures from
  let pendingGapSeconds = 0; // an unmeasured span that ended at the current baseline
  let timer = null;
  let started = false;

  const newestAt = () => (samples.length ? Date.parse(samples[samples.length - 1].at) : 0);

  function trim() {
    while (samples.length > bound) samples.shift();
  }

  function payload() {
    const first = samples[0] || null;
    const last = samples[samples.length - 1] || null;
    const covers = first && last
      ? {
          from: first.startAt,
          to: last.at,
          seconds: round6((Date.parse(last.at) - Date.parse(first.startAt)) / 1000),
          measuredSeconds: round6(samples.reduce((sum, s) => sum + s.seconds, 0)),
          gapSeconds: round6(samples.reduce((sum, s) => sum + (s.gapSeconds || 0), 0)),
          samples: samples.length,
        }
      : null;
    return {
      intervalSeconds: span / 1000,
      limit: bound,
      samples: samples.map((s) => ({ ...s })),
      window: covers,
      // THE SAME SAMPLE the series ends with, so "the current number" is not a second answer to the same question.
      current: last ? { ...last } : null,
    };
  }

  function publish() {
    const out = payload();
    try {
      onChange(out);
    } catch (err) {
      // A listener that breaks must not take the sampler down: the ring is the history, the listener is a reader.
      log(`eps ring: onChange threw - ${String((err && err.message) || err)}`);
    }
    return out;
  }

  function save() {
    if (!file) return false;
    try {
      mkdirSync(dirOf(file), { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ version: EPS_VERSION, intervalSeconds: span / 1000, samples })}\n`, "utf8");
      renameSync(tmp, file);
      return true;
    } catch (err) {
      // A history that cannot be written is a lost curve after the next restart, not a reason to stop measuring.
      log(`eps ring: history at ${file} could not be written - ${String((err && err.message) || err)}`);
      return false;
    }
  }

  function schedule() {
    if (timer) clearTimer(timer);
    timer = setTimer(tick, span);
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  /** The counter's value now, with no rate attached: a boot re-bases here and the cadence starts. */
  function start({ events = readCount(), at = now() } = {}) {
    baseline = { events: Number(events) || 0, at: Number(at) };
    // A restart is a gap: the counter began again at zero and this process measured none of the time since the
    // last stored sample. Mark it, so the line breaks instead of claiming a rate over the panel's downtime.
    const last = newestAt();
    if (last && baseline.at > last) {
      const gap = (baseline.at - last) / 1000;
      if (gap > (span / 1000) * 1.25) pendingGapSeconds = gap;
    }
    started = true;
    publish();
    if (!timer) schedule();
    return payload();
  }

  /**
   * Take one sample from the counter. Returns the sample, or null when this interval cannot be measured (no
   * baseline yet, a counter that went backwards, or a span so long the panel was not running).
   */
  function sample({ events = readCount(), at = now() } = {}) {
    const count = Number(events);
    const atMs = Number(at);
    if (!Number.isFinite(count) || !Number.isFinite(atMs)) return null;
    if (!baseline) {
      baseline = { events: count, at: atMs };
      return null;
    }
    const seconds = (atMs - baseline.at) / 1000;
    if (!(seconds > 0)) return null;
    const delta = count - baseline.events;
    if (delta < 0 || seconds > (span / 1000) * GAP_INTERVALS) {
      // The counter moved backwards, or the panel was gone for whole intervals: neither is a rate. Re-base and
      // carry the unmeasured span onto the next real interval, so the series shows a break at the right place.
      pendingGapSeconds += seconds;
      baseline = { events: count, at: atMs };
      return null;
    }
    const record = {
      startAt: iso(baseline.at),
      at: iso(atMs),
      seconds: round6(seconds),
      events: delta,
      eps: round6(delta / seconds),
      gapSeconds: pendingGapSeconds > 0 ? round6(pendingGapSeconds) : 0,
    };
    pendingGapSeconds = 0;
    samples.push(record);
    trim();
    baseline = { events: count, at: atMs };
    save();
    publish();
    return record;
  }

  function tick() {
    timer = null;
    if (!started) return;
    try {
      sample({ events: readCount(), at: now() });
    } catch (err) {
      log(`eps ring: sample failed - ${String((err && err.message) || err)}`);
    }
    if (started) schedule();
  }

  /** Read the history this panel wrote before it stopped. Nothing is measured here; it is a file read at boot. */
  function load() {
    if (!file) return { loaded: 0, dropped: 0 };
    let doc = null;
    try {
      if (!existsSync(file)) return { loaded: 0, dropped: 0 };
      doc = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      log(`eps ring: history at ${file} could not be read - ${String((err && err.message) || err)}`);
      return { loaded: 0, dropped: 0 };
    }
    if (!doc || doc.version !== EPS_VERSION || !Array.isArray(doc.samples)) {
      log(`eps ring: history at ${file} is not version ${EPS_VERSION} - starting a new series`);
      return { loaded: 0, dropped: 0 };
    }
    const cutoff = now() - EPS_MAX_AGE_MS;
    const kept = [];
    let dropped = 0;
    for (const raw of doc.samples) {
      const parsed = parseSample(raw, { intervalMs: span });
      if (!parsed || Date.parse(parsed.at) < cutoff) {
        dropped += 1;
        continue;
      }
      kept.push(parsed);
    }
    samples = kept.slice(-bound);
    return { loaded: samples.length, dropped: dropped + Math.max(0, kept.length - samples.length) };
  }

  function stop() {
    started = false;
    if (timer) clearTimer(timer);
    timer = null;
  }

  return {
    load,
    save,
    start,
    sample,
    payload,
    stop,
    /** The raw records, for a test: the payload is the contract, this is the machine. */
    records: () => samples.map((s) => ({ ...s })),
    isStarted: () => started,
  };
}
