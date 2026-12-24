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
// A busy UI must not starve the board. This is now the SECONDS a project may be held, not a count of refusals: the
// gate ages a project out when its hold has lasted `MAX_DEFERS * 1000` ms. It used to count refusals, which read as
// ten seconds while a refused project was re-offered every tick and reads as ten rounds of the fleet once the
// freshness floor offers each project at most once per round - measured 2026-12-24, a busy panel on 133 projects
// aged 0 of 133 in 120 s, about 11 minutes to age one out. A clock is what the sentence always claimed.
export const MAX_DEFERS = 10;
// HOW LONG AN AGED CLAIM LIVES. This is the FLOOR of that lifetime, not the lifetime itself: a claim can only be
// collected by its project's own next offer, and on a wide fleet that offer is one ROUND away, so a claim that
// expires before the round completes can never be honoured - it is pruned and the project starts its hold over.
// Measured on this tree's own floor: a 133-project fleet at `fullPassConcurrency` 2 is offered again after 66 s,
// and the fixed minute pruned the claim 6 s before the offer that would have collected it (agedOut 0 while the gate
// refused 1800 attempts). The lifetime is therefore `AGED_CLAIM_ROUNDS` rounds of the floor, as the scheduler
// measures them (`roundMs`, lib/scheduler.js floorRoundMs), and never less than this floor. One round is the wait
// for the claim's collecting offer; the second covers the case where the heavy cap was full at that instant, so the
// claim survives to the offer after it instead of the project starting over. A SMALL FLEET KEEPS THIS NUMBER
// EXACTLY: 6 projects at 2 an offer is a 3 s round, two rounds is 6 s, and 6 s is shorter than a minute - so a
// stale claim still dies at a minute there, not at a bigger number the fleet does not need.
export const AGED_PRIORITY_MAX_MS = 60_000;
// The claim outlives the round that scheduled it by this many rounds (see AGED_PRIORITY_MAX_MS).
export const AGED_CLAIM_ROUNDS = 2;

export class ScanYieldGate {
  constructor({
    traffic = null,
    now = () => Date.now(),
    heavyScanMs = HEAVY_SCAN_MS,
    admitQuietMs = ADMIT_QUIET_MS,
    maxConcurrentHeavy = MAX_CONCURRENT_HEAVY,
    maxDefers = MAX_DEFERS,
    agedPriorityMaxMs = AGED_PRIORITY_MAX_MS,
    roundMs = null,
  } = {}) {
    this.traffic = traffic;
    this.now = now;
    this.heavyScanMs = Math.max(0, Number(heavyScanMs) || 0);
    this.admitQuietMs = Math.max(0, Number(admitQuietMs) || 0);
    this.maxConcurrentHeavy = Math.max(1, Math.floor(maxConcurrentHeavy) || 1);
    this.maxDefers = Math.max(1, Math.floor(maxDefers) || 1);
    this.agedPriorityMaxMs = Math.max(1, Number(agedPriorityMaxMs) || AGED_PRIORITY_MAX_MS);
    // How long one sweep of the floor's offers takes, in ms: a number, a function (the scheduler's fleet changes
    // under it), or null when nothing knows it and the base is the whole lifetime.
    this.roundMs = roundMs;
    // project -> ms of its last completed scan (pool wait, worker, and apply: what the loop paid for it).
    this.costs = new Map();
    // project -> consecutive deferrals. Reset when a heavy scan for it is admitted. This is a DIAGNOSTIC now (how
    // many offers a project was refused while held), not the aging rule: the rule below is a clock.
    this.defers = new Map();
    // project -> the admission cycle its last counted defer belonged to, so one tick's rows count one refusal.
    this.lastDeferCycle = new Map();
    // project -> when its current hold STARTED, i.e. the first refusal of its current streak. Cleared when an
    // admission succeeds. This stamp is the aging rule: `now - holdSince >= maxDefers * 1000` ages the project out,
    // so ten seconds of hold is ten seconds whether the floor offers that project once per tick or once per round.
    this.holdSince = new Map();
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

  // The round the floor's offers come round on, in ms, as the scheduler measures it, or 0 when nothing knows it.
  roundLengthMs() {
    const value = typeof this.roundMs === "function" ? this.roundMs() : this.roundMs;
    const ms = Number(value);
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }

  // How long an aged claim may live: `AGED_CLAIM_ROUNDS` rounds of the floor, never less than the base. One round is
  // the wait for the claim's own collecting offer - a claim shorter than that is pruned before it can be honoured -
  // and the second round is the retry when the heavy cap was full at that instant. Read at prune time, so a claim
  // written under a small fleet's short round inherits a long one only when the fleet has actually grown.
  claimLifetimeMs() {
    return Math.max(this.agedPriorityMaxMs, Math.ceil(this.roundLengthMs()) * AGED_CLAIM_ROUNDS);
  }

  // An aged project whose claim has outlived its lifetime no longer holds the priority lane: its row never came back
  // (dropped, renamed, its project removed) and the claim must not keep younger heavy scans waiting. On a small
  // fleet that lifetime is still the base minute; on a wide fleet it is the rounds of the fleet instead.
  pruneAged(now) {
    const life = this.claimLifetimeMs();
    for (const project of [...this.agedWaiting]) {
      if (now - (this.agedAt.get(project) || 0) <= life) continue;
      this.agedWaiting.delete(project);
      this.aged.delete(project);
      this.agedAt.delete(project);
      this.defers.delete(project);
      this.lastDeferCycle.delete(project);
      this.holdSince.delete(project);
    }
  }

  // How long a project may be held before its hold is lifted. `maxDefers` names the seconds; the constant keeps its
  // name because the settings and the stats carry it, and ten of them is the ten seconds the rule always claimed.
  agingHoldMs() {
    return this.maxDefers * 1000;
  }

  // Has this project been held long enough to age out? The stamp is dropped on expiry so a project ages ONCE per
  // streak: a project that is promoted and then refused again by the cap starts a fresh hold.
  holdExpired(project, now) {
    if (!this.holdSince.has(project)) return false;
    const since = this.holdSince.get(project);
    if (now - since < this.agingHoldMs()) return false;
    this.holdSince.delete(project);
    return true;
  }

  // Count one deferral. `cycle` is the scheduler tick (or pass) the attempt belongs to; one count per project per
  // cycle is what makes `defers` mean "offers refused", not "rows in one batch". The first refusal of a streak is
  // also the start of the hold - that stamp, not the count, is what ages the project out.
  defer(project, reason, cycle = null) {
    this.deferred += 1;
    if (!this.holdSince.has(project)) this.holdSince.set(project, this.now());
    const last = this.lastDeferCycle.get(project);
    if (cycle == null || last !== cycle) {
      this.lastDeferCycle.set(project, cycle);
      this.defers.set(project, (this.defers.get(project) || 0) + 1);
    }
    return { ok: false, heavy: true, reason };
  }

  // May a scan start now? `heavy` is the caller's classification (the scheduler adds the project's observed cost for
  // fast scans and true for full reads). A light scan is always admitted and never takes a heavy slot.
  //
  // A project whose hold has lasted `agingHoldMs()` is aged on the way in: the gate can only act when it is asked, and
  // the ask is the offer, so the promotion belongs here rather than in `defer` (where the count used to do it). It
  // costs nothing on a quiet UI - no refusal ever stamps a hold - and it cannot outrun the offer rate: a project is
  // aged at the first offer at least ten seconds after its first refusal, which on a wide fleet is one round later.
  //
  // The hard invariant: `heavyRunning` never exceeds `maxConcurrentHeavy`, aged or not. Aging lifts the traffic hold;
  // it does not lift the cap - the aged project instead goes to the front of the slot queue, so a busy UI can delay
  // it by at most the running scans' own duration, never indefinitely.
  admit(project = "", { heavy = false, cycle = null } = {}) {
    if (!heavy) return { ok: true, heavy: false, reason: null };
    const now = this.now();
    this.pruneAged(now);
    if (!this.aged.has(project) && this.holdExpired(project, now)) {
      this.aged.add(project);
      this.agedAt.set(project, now);
      this.agedWaiting.add(project);
    }
    const isAged = this.aged.has(project);
    if (isAged) this.agedWaiting.add(project);
    else if (this.agedWaiting.size) return this.defer(project, "aged", cycle);
    if (this.heavyRunning >= this.maxConcurrentHeavy) return this.defer(project, "cap", cycle);
    if (!isAged && !this.quiet()) return this.defer(project, "traffic", cycle);
    this.heavyRunning += 1;
    this.defers.delete(project);
    this.lastDeferCycle.delete(project);
    this.holdSince.delete(project);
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
      // The claim's own arithmetic, so a diagnostics read can see the relationship instead of the constant: the round
      // the floor sweeps in and the lifetime a claim gets from it.
      roundMs: this.roundLengthMs(),
      agedClaimMs: this.claimLifetimeMs(),
    };
  }
}
