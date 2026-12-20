// PER-TURN LATENCY: a run's own cadence between tool calls, and the time it spent waiting on a person (queue row 1256).
//
// THE DEFECT. Every rate this panel served was about somebody else. `stats.eps` is the PANEL's event rate (a fleet
// number, lib/eps-ring.js), `toolTimings` is each call's own duration, and `toolCallCount` is how many calls a turn
// made. None of them answers "is THIS turn slow between calls", which is what a stalled run looks like from the
// inside: a result landed, the model went quiet, and either it is thinking, or a tool is grinding, or a person is
// being waited on. Those three read identically on a card today.
//
// Measured on this board's own store before writing this (job f0c28764, 2026-12-18): a `patch` result at
// 08:15:32.459Z, `approval.request` at 08:15:36.650Z, the answer window expired at 08:25:38.241Z after 602 seconds,
// and the flagged `terminal` call's recorded duration was 0 ms. So the ten minutes the reader spent deciding were
// invisible twice over: not a gap the panel measured, and not a call duration the gateway reported. That is the
// number this module exists to make sayable ("waiting 6 min on an approval", not "slow").
//
// WHAT IS MEASURED. Per job, the interval from a tool RESULT (`tool.completed`) to the next tool CALL
// (`tool.started`): the model's own turn between calls. The ring keeps the last `TURN_GAP_LIMIT` of them, so a turn
// with 149 calls serves a bounded payload and the percentiles speak for the recent stretch, which is the question a
// reader is actually asking. Median and p95 are over the gaps a MODEL made.
//
// WAITING IS ITS OWN CATEGORY. An approval or a clarify is recorded as an episode from its request to its close, and
// a gap that OVERLAPS an episode is kept out of the cadence entirely and counted under the episode's name. The
// ordering is not assumed: this gateway publishes `tool.started` and then `approval.request` (17.0 s and 17.0 s on
// job f0c28764 above), so a wait can be inside a call rather than in a gap, and both shapes are reported. A person's
// six minutes is never thinking time, and thinking time is never inflated by a person's six minutes.
//
// TOO FEW SAMPLES IS AN ANSWER. Fewer than `TURN_GAP_MIN_SAMPLES` gaps is not a distribution: the median of two
// numbers is one of them, and a p95 of two numbers is the larger one wearing a name it has not earned. The payload
// then serves `medianMs: null`, `p95Ms: null`, `enough: false` and a sentence naming the count, so a card can say
// "too few samples" instead of printing a figure nobody should read.
//
// THE WINDOW IS NAMED. `window` carries the first gap's start, the last gap's end, the span in seconds and the sample
// count, so no percentile is ever served without the stretch it describes. `pending` names the gap that is open right
// now (a result with no call after it yet), which is the live form of the same measurement.
//
// THE BOARD'S OWN NUMBER IS THE SAME RULE, POOLED (queue row 1286). One job's ring is three or more gaps away from
// answering anything, which is honest per card and useless for the reader asking "is the provider slow right now":
// the board's header had only the panel's row-write rate, and a reader took it for model speed. `poolTurnLatency`
// below takes the LIVE runs' records - the same objects `turnLatencyPayload` reads - and pools the gaps they have
// closed into one median, one p95 and a count of the turns behind them. It is the same extraction
// (`turnGapSamples`), so the header figure and a card's figure can never come to rest on different samples, and it
// is computed once, by this module: the page only prints what the panel served.
//
// WHAT THIS MODULE DOES NOT OWN. The events. `lib/jobs.js` calls these functions at the four points it already
// handles (a tool result, a tool call, a park opening, a park closing), and the state lives on the job record so a
// restart keeps the window. Every function is arithmetic over plain objects, so a test can walk a whole turn with a
// virtual clock and no panel, no gateway and no timers.

import { isLiveJobStatus } from "./live-status.js";

/** The last 32 gaps: a bounded window of a turn's own cadence, newest kept when it overflows. */
export const TURN_GAP_LIMIT = 32;
/** Below this many gaps the payload states the count instead of a median and a p95: two numbers are not a shape. */
export const TURN_GAP_MIN_SAMPLES = 3;
/** The last 16 parks kept for the waiting block. A turn parks a handful of times, not a hundred. */
export const TURN_PARK_LIMIT = 16;
/** The two names a park can have. Anything else is a caller's bug and is read as an approval. */
export const PARK_KINDS = ["approval", "clarify"];

const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;
const iso = (ms) => new Date(ms).toISOString();

/** A finite non-negative number, or null: every field this module stores is a clock reading or a duration. */
function duration(value) {
  // `Number(null)` is 0 and `Number("")` is 0, which would read as a clock reading at the epoch. An absent value is
  // absent, not the beginning of 1970.
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function kindOf(value) {
  return PARK_KINDS.includes(String(value)) ? String(value) : "approval";
}

/** The middle of a sorted list: the one element, or the mean of the two, rounded to a whole millisecond. */
export function medianOf(sorted) {
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Nearest-rank percentile: the smallest value at or above which `p` percent of the samples lie. Written out here
 * rather than interpolated, because the p95 of a turn's gaps is read as "the slow tail", and an interpolated number
 * between two real gaps is a duration no call ever took.
 */
export function percentileOf(sorted, p) {
  if (!sorted.length) return null;
  const rank = Math.ceil((Number(p) / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

/**
 * A TOOL RESULT LANDED: open the gap that the NEXT call will close. One slot, because a gap is measured from the
 * newest result: a turn cannot be between two calls twice at the same moment.
 */
export function noteToolResult(j, at = Date.now()) {
  if (!j) return null;
  const ms = duration(at);
  if (ms === null) return null;
  j.gapFrom = ms;
  return j.gapFrom;
}

/** Append one gap record to the bounded ring, dropping the OLDEST past the bound. */
function pushGap(j, record) {
  const list = Array.isArray(j.gapRecords) ? j.gapRecords : (j.gapRecords = []);
  list.push(record);
  if (list.length > TURN_GAP_LIMIT) list.splice(0, list.length - TURN_GAP_LIMIT);
  return record;
}

/**
 * A TOOL CALL STARTED: close the pending gap, if there is one. Returns the record written, or null when there was no
 * gap to close (the turn's first call, or a call whose result this panel never saw).
 *
 * The kind is decided by the park episodes that OVERLAP the gap, never by where the park was raised: this gateway
 * stamps `tool.started` before `approval.request`, so an approval requested while a call is in flight produces a gap
 * of a few seconds and a park of ten minutes, and the two must not be confused with each other.
 */
export function noteToolCall(j, at = Date.now()) {
  if (!j) return null;
  const to = duration(at);
  const from = duration(j.gapFrom);
  j.gapFrom = null;
  if (to === null || from === null || to <= from) return null;
  const overlap = parkOverlap(j, from, to);
  return pushGap(j, {
    from: iso(from),
    at: iso(to),
    ms: Math.round(to - from),
    waitMs: Math.round(overlap.ms),
    kind: overlap.ms > 0 ? overlap.kind : "thinking",
  });
}

/**
 * A park opened (an approval or a clarify the run is waiting on a person for). The clock starts at the request's own
 * instant when the gateway names one, so a replayed event does not shorten a wait it was late to.
 *
 * One park is open at a time. A park of ANOTHER kind opening closes the first: the run cannot be waiting on a
 * question and an approval simultaneously, and a slot that held both would count one of them twice.
 */
export function openPark(j, kind, at = Date.now()) {
  if (!j) return null;
  const ms = duration(at);
  if (ms === null) return null;
  const next = kindOf(kind);
  if (j.parkOpen && j.parkOpen.kind !== next) closePark(j, ms);
  if (j.parkOpen) return j.parkOpen;
  j.parkOpen = { kind: next, from: ms };
  return j.parkOpen;
}

/** Close the open park and record how long the person had it. Returns the record, or null when nothing was open. */
export function closePark(j, at = Date.now()) {
  if (!j || !j.parkOpen) return null;
  const ms = duration(at);
  const open = j.parkOpen;
  if (ms === null) return null;
  j.parkOpen = null;
  if (ms <= open.from) return null;
  const record = { kind: open.kind, from: iso(open.from), at: iso(ms), ms: Math.round(ms - open.from) };
  const list = Array.isArray(j.parkWaits) ? j.parkWaits : (j.parkWaits = []);
  list.push(record);
  if (list.length > TURN_PARK_LIMIT) list.splice(0, list.length - TURN_PARK_LIMIT);
  return record;
}

/**
 * Close the open park once the job no longer holds one: `j.approval` and `j.question` are the two fields the panel
 * paints and the panel clears them on every path that ends a park (the gateway's own `approval.responded` and
 * `clarify.settled`, the reader's answer, an expiry, a run that ends). Watching those two fields is what keeps this
 * to ONE call site in the panel: a park that is gone is a park that closed, whatever closed it.
 */
export function closeParkIfGone(j, at = Date.now()) {
  if (!j || !j.parkOpen) return null;
  if (j.parkOpen.kind === "approval" && j.approval) return null;
  if (j.parkOpen.kind === "clarify" && j.question) return null;
  return closePark(j, at);
}

/**
 * The parked time inside [from, to], merged per kind so two records of the same park cannot count a second twice.
 * The kind reported is the one that held the larger share, so a gap that spans an approval and then a question is
 * named for the longer wait.
 */
function parkOverlap(j, from, to) {
  const byKind = { approval: [], clarify: [] };
  const add = (kind, a, b) => {
    const start = Math.max(from, Number(a));
    const end = Math.min(to, Number(b));
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) byKind[kindOf(kind)].push([start, end]);
  };
  for (const w of Array.isArray(j.parkWaits) ? j.parkWaits : []) {
    if (!w) continue;
    add(w.kind, Date.parse(w.from), Date.parse(w.at));
  }
  if (j.parkOpen) add(j.parkOpen.kind, j.parkOpen.from, to);
  let ms = 0;
  let kind = "thinking";
  let best = 0;
  for (const name of PARK_KINDS) {
    const spans = byKind[name].sort((a, b) => a[0] - b[0]);
    let held = 0;
    let cur = null;
    for (const [a, b] of spans) {
      if (!cur) cur = [a, b];
      else if (a <= cur[1]) cur[1] = Math.max(cur[1], b);
      else {
        held += cur[1] - cur[0];
        cur = [a, b];
      }
    }
    if (cur) held += cur[1] - cur[0];
    if (held > 0) ms += held;
    if (held > best) {
      best = held;
      kind = name;
    }
  }
  return { ms, kind };
}

/** One waiting entry: what that kind cost, how often, and how many gaps it kept out of the cadence. */
function waitingEntry(kind, waits, excluded) {
  const mine = waits.filter((w) => w && kindOf(w.kind) === kind && Number.isFinite(Number(w.ms)));
  const durations = mine.map((w) => Number(w.ms));
  return {
    samples: durations.length,
    totalMs: durations.reduce((sum, n) => sum + n, 0),
    longestMs: durations.length ? Math.max(...durations) : null,
    lastMs: durations.length ? mine[mine.length - 1].ms : null,
    // The gaps this kind KEPT OUT of the median and the p95, so the exclusion and the category are one fact.
    excludedGaps: excluded[kind] || 0,
    openMs: 0,
    open: false,
  };
}

/**
 * The completed turn gaps a job's record holds, in milliseconds and sorted: the samples the median and the p95 rest
 * on, for ONE job (the card's chip) and for the board's pooled figure alike. One extraction, so a later change to
 * what counts as a gap moves both figures together instead of drifting one of them.
 */
export function turnGapSamples(j, bound = TURN_GAP_LIMIT) {
  const limit = Math.max(1, Math.floor(Number(bound) || TURN_GAP_LIMIT));
  return (Array.isArray(j?.gapRecords) ? j.gapRecords : [])
    .slice(-limit)
    .filter((g) => g && g.kind === "thinking" && Number.isFinite(Number(g.ms)) && Number(g.ms) >= 0)
    .map((g) => Math.round(Number(g.ms)))
    .sort((a, b) => a - b);
}

/**
 * The job record's `turnLatency`. Everything below is derived from `j.gapRecords` and `j.parkWaits` alone (plus the
 * open park and gap for the live fields), so the payload and the stored records cannot disagree, and a test can build
 * a job object by hand and read exactly what the panel would serve.
 */
export function turnLatencyPayload(j, { limit = TURN_GAP_LIMIT, minSamples = TURN_GAP_MIN_SAMPLES, now = Date.now() } = {}) {
  const bound = Math.max(1, Math.floor(Number(limit) || TURN_GAP_LIMIT));
  const needed = Math.max(1, Math.floor(Number(minSamples) || TURN_GAP_MIN_SAMPLES));
  const clock = duration(now) ?? Date.now();
  const gaps = (Array.isArray(j?.gapRecords) ? j.gapRecords : []).slice(-bound);
  const waits = (Array.isArray(j?.parkWaits) ? j.parkWaits : []).slice(-TURN_PARK_LIMIT);

  // THE CADENCE: the gaps no person was inside. A gap that overlapped a park is excluded here and counted below.
  const thinking = turnGapSamples(j, bound);
  const excluded = { approval: 0, clarify: 0 };
  for (const g of gaps) {
    if (g && (g.kind === "approval" || g.kind === "clarify")) excluded[g.kind] += 1;
  }
  const enough = thinking.length >= needed;
  const cadence = {
    samples: thinking.length,
    medianMs: enough ? medianOf(thinking) : null,
    p95Ms: enough ? percentileOf(thinking, 95) : null,
    maxMs: enough ? thinking[thinking.length - 1] : null,
    enough,
    // THE SENTENCE A CARD PRINTS INSTEAD OF A NUMBER. Null once there are enough samples to answer honestly.
    note: enough ? null : `${thinking.length} of ${needed} samples - no median or p95 yet`,
    excluded,
  };

  const first = gaps[0] || null;
  const last = gaps[gaps.length - 1] || null;
  const window = first && last
    ? {
        from: first.from,
        to: last.at,
        seconds: round6((Date.parse(last.at) - Date.parse(first.from)) / 1000),
        samples: gaps.length,
      }
    : null;

  // THE LIVE PARK: still open at `now`, so a card can say "waiting 6 min on an approval" while it waits rather
  // than after somebody answered.
  const waiting = {
    approval: waitingEntry("approval", waits, excluded),
    clarify: waitingEntry("clarify", waits, excluded),
  };
  if (j?.parkOpen) {
    const kind = kindOf(j.parkOpen.kind);
    const openMs = Math.max(0, clock - Number(j.parkOpen.from));
    waiting[kind] = { ...waiting[kind], openMs, open: true };
  }

  // THE GAP THAT IS OPEN RIGHT NOW: a result with no call after it yet. This is the same measurement as a gap, at
  // the moment a reader is looking, and the honest way to say "no call for six minutes".
  const pendingFrom = duration(j?.gapFrom);
  const pending = pendingFrom !== null && clock >= pendingFrom
    ? { from: iso(pendingFrom), seconds: round6((clock - pendingFrom) / 1000), waiting: j?.parkOpen ? kindOf(j.parkOpen.kind) : null }
    : null;

  return { limit: bound, minSamples: needed, window, cadence, waiting, pending };
}

/**
 * THE BOARD'S PROVIDER PACE, POOLED OVER THE LIVE RUNS (queue row 1286). The header used to print one number - the
 * panel's row-write rate - and a reader read it as model speed: it counts `store.stats.rowEvents` (lib/eps-ring.js),
 * which is the panel writing its own rows, and a boot re-writing the board inflates its average. This is the other
 * question, answered from the same measurement the cards carry.
 *
 * The input is the store's LIVE records (`Jobs#runningJobs()`), which is the very list the page holds: the pool is
 * served beside the jobs it was computed from, so the header figure and the cards cannot disagree. A settled turn is
 * not in it: its gaps are history, and the reader is asking about the pace now.
 *
 * Below `TURN_GAP_MIN_SAMPLES` pooled gaps the answer is a SENTENCE, never a zero and never a blank: a median of two
 * numbers is one of them, and "0s" reads as instant. `turns` is how many runs contributed a gap (the count the
 * header shows), `live` is how many live runs the pool looked at, and `samples` is the number of gaps pooled.
 */
export function poolTurnLatency(jobs, { minSamples = TURN_GAP_MIN_SAMPLES, limit = TURN_GAP_LIMIT } = {}) {
  const needed = Math.max(1, Math.floor(Number(minSamples) || TURN_GAP_MIN_SAMPLES));
  const list = Array.isArray(jobs) ? jobs : jobs && typeof jobs === "object" ? [...jobs] : [];
  const pooled = [];
  let live = 0;
  let turns = 0;
  for (const j of list) {
    if (!j || !isLiveJobStatus(j.status)) continue;
    live += 1;
    const samples = turnGapSamples(j, limit);
    if (!samples.length) continue;
    turns += 1;
    for (const ms of samples) pooled.push(ms);
  }
  pooled.sort((a, b) => a - b);
  const enough = pooled.length >= needed;
  return {
    minSamples: needed,
    limit: Math.max(1, Math.floor(Number(limit) || TURN_GAP_LIMIT)),
    live,
    turns,
    samples: pooled.length,
    medianMs: enough ? medianOf(pooled) : null,
    p95Ms: enough ? percentileOf(pooled, 95) : null,
    maxMs: enough ? pooled[pooled.length - 1] : null,
    enough,
    // THE SENTENCE THE HEADER PRINTS INSTEAD OF A NUMBER. Null once there are enough gaps to answer honestly.
    note: enough ? null : pooled.length ? `${pooled.length} of ${needed} samples - no median or p95 yet` : "no completed turns in the window yet",
  };
}

/**
 * THE POOL'S SAMPLES, WITH THE INSTANT EACH GAP CLOSED (queue row 1315). `poolTurnLatency` above answers from the
 * live runs and throws the timestamps away, which is why the answer cannot survive a restart: the gaps themselves
 * are on disk in `jobs.json`, but by the time a boot reads them the cards are `unknown` and the pool never sees
 * them. These two functions are the persistence half and change nothing about what the figures MEAN:
 *
 *   poolGapSamples(jobs)   the same `kind === "thinking"` gaps, at the same bound, carrying `at` and `turn` so they
 *                          can be stored and aged. A settled turn contributes here, which is exactly the point:
 *                          the reader is asking what the pace WAS, and after a bounce that is all there is.
 *   poolFromSamples(list)  the identical answer `poolTurnLatency` builds, computed from already-collected samples
 *                          through the same `medianOf` / `percentileOf`, so a restored pool and a live pool print
 *                          the same number for the same gaps and cannot drift into two definitions.
 */
export function poolGapSamples(jobs, { limit = TURN_GAP_LIMIT } = {}) {
  const bound = Math.max(1, Math.floor(Number(limit) || TURN_GAP_LIMIT));
  const list = Array.isArray(jobs) ? jobs : jobs && typeof jobs === "object" ? [...jobs] : [];
  const out = [];
  for (const j of list) {
    if (!j) continue;
    const turn = j.id == null ? (j.runId == null ? null : String(j.runId)) : String(j.id);
    const records = Array.isArray(j.gapRecords) ? j.gapRecords.slice(-bound) : [];
    for (const g of records) {
      if (!g || g.kind !== "thinking") continue;
      const ms = Number(g.ms);
      const at = Date.parse(g.at);
      if (!Number.isFinite(ms) || ms < 0 || !Number.isFinite(at)) continue;
      out.push({ at: new Date(at).toISOString(), ms: Math.round(ms), turn });
    }
  }
  out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return out;
}

/** The same answer `poolTurnLatency` builds, from samples that were already collected (live, restored, or both). */
export function poolFromSamples(samples, { minSamples = TURN_GAP_MIN_SAMPLES, limit = TURN_GAP_LIMIT } = {}) {
  const needed = Math.max(1, Math.floor(Number(minSamples) || TURN_GAP_MIN_SAMPLES));
  const list = Array.isArray(samples) ? samples : [];
  const turns = new Set();
  const pooled = [];
  for (const s of list) {
    const ms = Number(s && s.ms);
    if (!Number.isFinite(ms) || ms < 0) continue;
    pooled.push(Math.round(ms));
    if (s.turn != null) turns.add(String(s.turn));
  }
  pooled.sort((a, b) => a - b);
  const enough = pooled.length >= needed;
  return {
    minSamples: needed,
    limit: Math.max(1, Math.floor(Number(limit) || TURN_GAP_LIMIT)),
    live: 0,
    turns: turns.size,
    samples: pooled.length,
    medianMs: enough ? medianOf(pooled) : null,
    p95Ms: enough ? percentileOf(pooled, 95) : null,
    maxMs: enough ? pooled[pooled.length - 1] : null,
    enough,
    note: enough ? null : pooled.length ? `${pooled.length} of ${needed} samples - no median or p95 yet` : "no completed turns in the window yet",
  };
}
