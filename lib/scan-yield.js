// The scan side of the interactive-traffic signal: which scans are heavy enough that their batch must not run while
// the page is waiting, and how many of them may run at once.
//
// Measured 2026-11-29T00:15Z on the live panel: 87 projects, several repos at 16-20 s per scan, pool `inFlight=8` with
// 24 queued. When those scans settled, their applies ran to completion on the panel's one loop and held requests for
// 1.2-1.9 s (5-7 s for writes) with the activity breadcrumb reading "idle". The unit that defers is a row scan: a full
// read (the pass kind that reads rows) or any scan of a project whose last observed scan cost 2 s or more. A cheap
// fast scan keeps its cadence.
export const HEAVY_SCAN_MS = 2000;
// How long the loop must have been free of requests before a heavy scan may start. One request's own tail - the
// response finishing, the next poll not yet sent - is not quiet; 100 ms is below the page's poll interval and above
// the cost of treating "just answered" as idle.
export const ADMIT_QUIET_MS = 100;
// Measured: two 16-20 s scans finishing together already carried the apply batch that produced the 1.8-2.8 s stalls;
// beyond two, the queue simply moves the same work behind more concurrency. Heavy scans past this wait for a slot.
export const MAX_CONCURRENT_HEAVY = 2;
// A busy UI must not starve the board. Ten consecutive deferred ticks is ~10 s at the scheduler's 1 s tick: long
// enough that a reader's active burst is respected, short enough that a constantly-polled page cannot freeze a repo.
export const MAX_DEFERS = 10;
// If an aged project's row never comes back (dropped, renamed, its project removed), its priority claim must not keep
// younger heavy scans waiting forever. One minute is well past the point where the aged scan was due to be retried.
export const AGED_PRIORITY_MAX_MS = 60_000;

export class ScanYieldGate {
  constructor({
    traffic = null,
    now = () => Date.now(),
    heavyScanMs = HEAVY_SCAN_MS,
    admitQuietMs = ADMIT_QUIET_MS,
    maxConcurrentHeavy = MAX_CONCURRENT_HEAVY,
    maxDefers = MAX_DEFERS,
    agedPriorityMaxMs = AGED_PRIORITY_MAX_MS,
  } = {}) {
    this.traffic = traffic;
    this.now = now;
    this.heavyScanMs = Math.max(0, Number(heavyScanMs) || 0);
    this.admitQuietMs = Math.max(0, Number(admitQuietMs) || 0);
    this.maxConcurrentHeavy = Math.max(1, Math.floor(maxConcurrentHeavy) || 1);
    this.maxDefers = Math.max(1, Math.floor(maxDefers) || 1);
    this.agedPriorityMaxMs = Math.max(1, Number(agedPriorityMaxMs) || AGED_PRIORITY_MAX_MS);
    // project -> ms of its last completed scan (pool wait, worker, and apply: what the loop paid for it).
    this.costs = new Map();
    // project -> consecutive deferrals. Reset when a heavy scan for it is admitted.
    this.defers = new Map();
    // project -> the admission cycle its last counted defer belonged to. A full pass offers many rows in one tick;
    // without this a single tick would age the project after MAX_DEFERS rows and defeat the quiet window.
    this.lastDeferCycle = new Map();
    this.aged = new Set();
    this.agedAt = new Map();
    // FIFO of aged projects waiting for a heavy slot, so the oldest one wins the next slot rather than the first
    // project in the fleet's ordering taking every one.
    this.agedWaiting = new Set();
    this.heavyRunning = 0;
    this.deferred = 0;
    this.agedOut = 0;
  }

  // One completed scan's cost. Called by the scheduler after the row's result is applied.
  observe(project, ms) {
    const value = Number(ms);
    if (!project || !Number.isFinite(value) || value < 0) return;
    this.costs.set(project, value);
  }

  // The classification for a row scan: a full read is heavy by kind; a fast one only once the project has shown a
  // scan at or above HEAVY_SCAN_MS.
  isHeavy(project) {
    return (this.costs.get(project) || 0) >= this.heavyScanMs;
  }

  quiet() {
    if (!this.traffic) return true;
    if (typeof this.traffic.quietFor === "function") return this.traffic.quietFor(this.admitQuietMs);
    return this.traffic.hasPending ? !this.traffic.hasPending() : true;
  }

  // An aged project that has not been seen for a scan in a minute no longer holds the priority lane.
  pruneAged(now) {
    for (const project of [...this.agedWaiting]) {
      if (now - (this.agedAt.get(project) || 0) <= this.agedPriorityMaxMs) continue;
      this.agedWaiting.delete(project);
      this.aged.delete(project);
      this.agedAt.delete(project);
      this.defers.delete(project);
      this.lastDeferCycle.delete(project);
    }
  }

  // Count one deferral. `cycle` is the scheduler tick (or pass) the attempt belongs to; one count per project per
  // cycle is what makes MAX_DEFERS mean "ticks", not "rows in one batch".
  defer(project, reason, cycle = null) {
    this.deferred += 1;
    const last = this.lastDeferCycle.get(project);
    if (cycle == null || last !== cycle) {
      this.lastDeferCycle.set(project, cycle);
      const count = (this.defers.get(project) || 0) + 1;
      this.defers.set(project, count);
      if (count >= this.maxDefers && !this.aged.has(project)) {
        this.aged.add(project);
        this.agedAt.set(project, this.now());
        this.agedWaiting.add(project);
      }
    }
    return { ok: false, heavy: true, reason };
  }

  // May a scan start now? `heavy` is the caller's classification (the scheduler adds the project's observed cost for
  // fast scans and true for full reads). A light scan is always admitted and never takes a heavy slot.
  //
  // The hard invariant: `heavyRunning` never exceeds `maxConcurrentHeavy`, aged or not. Aging lifts the traffic hold;
  // it does not lift the cap - the aged project instead goes to the front of the slot queue, so a busy UI can delay
  // it by at most the running scans' own duration, never indefinitely.
  admit(project = "", { heavy = false, cycle = null } = {}) {
    if (!heavy) return { ok: true, heavy: false, reason: null };
    const now = this.now();
    this.pruneAged(now);
    const isAged = this.aged.has(project);
    if (isAged) this.agedWaiting.add(project);
    else if (this.agedWaiting.size) return this.defer(project, "aged", cycle);
    if (this.heavyRunning >= this.maxConcurrentHeavy) return this.defer(project, "cap", cycle);
    if (!isAged && !this.quiet()) return this.defer(project, "traffic", cycle);
    this.heavyRunning += 1;
    this.defers.delete(project);
    this.lastDeferCycle.delete(project);
    if (isAged) {
      this.agedOut += 1;
      this.aged.delete(project);
      this.agedAt.delete(project);
      this.agedWaiting.delete(project);
    }
    return { ok: true, heavy: true, reason: null };
  }

  // Release the slot a successful admit took. A refused admission never incremented it; `ok` keeps a caller's
  // unconditional finally (a project pass that returns early) from decrementing a slot it never held.
  finish(admission) {
    if (admission?.ok && admission.heavy) this.heavyRunning = Math.max(0, this.heavyRunning - 1);
  }

  stats() {
    let heavyProjects = 0;
    for (const ms of this.costs.values()) if (ms >= this.heavyScanMs) heavyProjects += 1;
    return {
      deferred: this.deferred,
      agedOut: this.agedOut,
      heavyRunning: this.heavyRunning,
      heavyProjects,
      maxConcurrentHeavy: this.maxConcurrentHeavy,
      heavyScanMs: this.heavyScanMs,
      admitQuietMs: this.admitQuietMs,
      maxDefers: this.maxDefers,
    };
  }
}
