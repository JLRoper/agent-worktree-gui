// Drives the scans.
//
// One ticker, per-worktree due times, and the pool's per-worktree serialisation replace the
// old pair of racing timers (a 5s fast pass and a 60s full pass that happily scanned the
// same worktree at the same time and trampled each other's row).
//
// Cadence is adaptive. A row is polled at `worktreeSeconds` when it has a reason to move —
// a live session, an open-but-idle one, a dirty or untracked tree, unmerged work, or a
// verdict not yet computed — and at `dormantSeconds` when it is simply merged and clean.
// Re-reading 19 dormant trees every 5s was ~100 git processes per pass for no new
// information; this keeps the live ones sharp and lets the rest coast.
//
// Row lifetimes are decided by git, on every full pass. `git worktree list --porcelain` is read per
// project each time (see reconcile) and any row git no longer lists is dropped — the panel is
// not the only thing that removes a worktree, and a row deleted out-of-band used to live in memory for
// the life of the process. Never when that call failed or came back empty: a transient git hiccup must
// not blank the table. A row whose folder is still a checkout (it has a `.git` entry) but which git did
// not list keeps a two-pass rule, because that is the shape a hiccup takes; a row whose folder is gone,
// or is there with no `.git` any more, goes on the first pass — that is what a failed delete leaves
// behind, and waiting out a second pass is what kept its ghost on the board with no branch.
//
// The one exception is a row an agent is standing on. A tree that vanished from disk while a card is
// filed under it is kept as STALE (last seen at, path, reason) for `TREE_CACHE_STALE_KEEP_MS` instead of
// being dropped into the unattached list (lib/tree-cache.js): the panel's rule is that a card belongs to
// the tree it named until a scan has actually completed, never to the unattached bucket because a folder
// moved.
import { stat } from "node:fs/promises";
import path from "node:path";
import { worktreeList, isInsideProject } from "./project.js";
import { resolveBaseRef } from "./base-ref.js";
import { baseBranchesFrom } from "./base-branches.js";
import { hostIdFor, dialIntervalMs } from "./hosts.js";
import { gitIn } from "./scan.js";
import * as remoteStatus from "./remote-status.js";
import { TierBook, statSignal, TIER_BUCKETS, TIER_CHECK_SECONDS } from "./tiers.js";
import { heldBack, failed as hostFailed, answered as hostAnswered, looksLikeHostTrouble } from "./remote-backoff.js";
import {
  AUTH_NOTE_PREFIX,
  isAuthRefusal,
  heldFor as authHeldFor,
  failed as authFailed,
  answered as authAnswered,
  cleared as authCleared,
  failuresFor as authFailuresFor,
  refusalNote,
} from "./auth-hold.js";
import { log } from "./log.js";
import { SchedulerPasses } from "./scheduler-passes.js";
import { interactiveTraffic } from "./interactive-traffic.js";
import { ScanYieldGate } from "./scan-yield.js";
import { syncTiming } from "./sync-timing.js";

export { yieldToLoop, staggeredReads } from "./scheduler-lifecycle.js";

// How long a project's scan context is reused (see ctxFor).
const CTX_TTL_MS = 30_000;

// THE SMALLEST GAP BETWEEN TWO NEW DIALS TO ONE HOST, in ms, for a host whose record names no pace of its own. The
// fetch pass has always started its LANES a few hundred ms apart (`fetchStaggerMs`), but a lane is invisible to the
// host and a handshake is not: four lanes reaching one host are still four SSH connections in the same second, and
// 112 projects on git.sefl.com at fetchSeconds 1800 arrived as one burst - which a host that was already flapping
// reads as a brute-force attempt to the LAN sensor. 400 is the pace the lanes already used, now enforced between the
// DIALS themselves.
//
// 400 IS THE WRONG PACE FOR THE ONE HOST THAT RESETS (queue row 1081). 400 ms is about 150 new connections a minute;
// git.sefl.com takes about eighteen to twenty and then resets at the banner, so a 131-project sweep at 400 ms is a
// 52-second burst that is still cut (docs/reports/ssh-fetch-burst-2026-12-18). The pace is therefore PER HOST: a
// host's record in the host book may name `dialIntervalMs` (lib/hosts.js, hosts.seed.json ships 6000 for
// sefl-bitbucket - ten dials a minute, one 131-project sweep in 786 s inside the 1800 s cycle), and this constant is
// what every host that names none still gets. Hosts are resolved and paced independently, so the slow one never
// holds the fast one: `hostDialAt` holds one entry per key and a dial waits only on its own host's slot.
//
// `fetchHostIntervalMs` remains an install's fleet-wide pace for hosts that name none, `fetchRetryMs` the fallback
// for an install that tuned the old retry pause, and 0 turns the gate off. See hostDialInterval below for the order.
const HOST_DIAL_INTERVAL_MS = 400;

// A number of ms, or null when the value is not one. `null`/`undefined`/"" are "not set" rather than 0: 0 is a real
// answer (the gate is off) and a typo must not be read as one.
function asMs(value) {
  if (value === undefined || value === null || value === "") return null;
  const ms = Number(value);
  return Number.isFinite(ms) ? Math.max(0, ms) : null;
}

// THE PACE ONE HOST IS DIALLED AT, in ms (queue rows 1269 and 1081), keyed the way the gate is keyed: a host id, or
// `path:<project>` for a project no host record resolves. The order is most specific first:
//
//   1. the host's own `dialIntervalMs` from the host book - how many handshakes a host takes is a fact about that
//      host, and the seed ships it, so an existing install gets git.sefl.com's six seconds without editing anything;
//   2. `fetchHostIntervalMs`, the install's fleet-wide pace, for a host that names none;
//   3. `fetchRetryMs`, for an install that tuned the old retry pause before the gate existed;
//   4. 400 ms, the pace this module has always used.
//
// A host's own number BEATS the fleet-wide one on purpose: the flat 400 that config.example.json shipped was a copy of
// the default, not a statement that git.sefl.com should be dialled 150 times a minute, and letting it win would have
// left the host this row exists for exactly as it was. 0 at any step turns the gate off for that key.
export function hostDialInterval(hosts, cfg, key) {
  return dialIntervalMs(hosts, key) ?? asMs(cfg?.fetchHostIntervalMs) ?? asMs(cfg?.fetchRetryMs) ?? HOST_DIAL_INTERVAL_MS;
}

// The host resetting a burst SSH handshake (kex, "Connection reset by peer", git's "Could not read from remote
// repository") is transient; an auth refusal is not. Only the former gets the one retry in maybeFetch.
function isTransientFetchError(err) {
  return /kex_exchange_identification|connection reset|could not read from remote repository|connection timed out|operation timed out|temporarily unavailable/i.test(
    String(err || ""),
  );
}

// How long a project waits before the freshness floor may OFFER it another full pass (see projectScanDue below). The
// floor's own age is `projectStaleSeconds` (900) and the pass cadence is `slowSeconds`, both minutes: this number is the
// floor's retry after a pass that did not run. It is short on purpose - the gate's own aging counts OFFERS, so a busy
// UI must still be able to lift its hold in tens of seconds - and the rotation in floorDue is what keeps the offer
// rate per project at one per round however small this number is.
const PASS_RETRY_SECONDS = 5;

// THE TICK, in ms: the one-second loop the scheduler installs (scheduler-lifecycle.js, start()). It is named here
// because the floor's ROUND is measured in these units - one tick may start `fullPassConcurrency` offers - and the
// heavy gate's claim lifetime is derived from that round (lib/scan-yield.js, claimLifetimeMs).
const FLOOR_TICK_MS = 1000;

export class Scheduler extends SchedulerPasses {
  constructor({ config, store, pool, registry = null, getProjects = null, panelAgents = null, panelThreads = null, onWorktreeSeen = null, hosts = null, listWorktrees = null, onRowRead = null, onProjectMeta = null, onScanComplete = null, pruneTurnover = null, checkTurnover = null, autoCleanup = null, traffic = interactiveTraffic, scanGate = null }) {
    // The lifecycle layer is a prototype layer, not a state holder: every field the instance reads is
    // still set here, and the base constructor has nothing to do. Required by `extends`, nothing else.
    super();
    this.config = config;
    this.store = store;
    this.pool = pool;
    // The interactive-traffic signal (lib/interactive-traffic.js): server.js marks every /api request except the
    // stream, and the admission gate below reads it. Injected like the pool and the completion hook, because a test
    // has to be able to say "a request is waiting" without opening a socket; absent, the process's own signal is used.
    this.traffic = traffic;
    // Which scans are heavy and how many may run at once (lib/scan-yield.js). Its own seam as well: a test can hand a
    // gate with a synthetic clock, or drive the real one through the injected traffic.
    this.scanGate = scanGate || new ScanYieldGate({ traffic: this.traffic, roundMs: () => this.floorRoundMs() });
    // Every successful read of one tree, after its row is in the store: the tree cache's own hook (server.js writes
    // `state/tree-cache.json` from it). Optional, and never allowed to fail a scan - a cache that cannot be written is
    // a slower first paint, not a broken board.
    this.onRowRead = onRowRead;
    this.onProjectMeta = onProjectMeta;
    // The moment a pass that enumerated every project's tree list finished. The page uses it for the one rule the
    // cache exists to keep: a card may fall to the unattached list only after a scan has actually completed.
    this.onScanComplete = onScanComplete;
    // THE TURNOVER REGISTRY'S OWN READER (lib/turnover-prune.js, wired in server.js). A project pass calls it with the
    // project; it reads the refs once, drops the entries whose branch is gone, and journals each drop. Optional: a
    // scheduler built by a test, or a panel with no writer, simply never prunes - and `turnoverPruneAt` is the age
    // guard, so a project is asked at most once per `turnoverPruneSeconds` however often its rows are re-read.
    this.pruneTurnover = pruneTurnover;
    this.turnoverPruneAt = new Map();
    // THE TURNOVER CHECK (lib/turnover-ref.js, wired in server.js, queue row 1217). A project pass calls it with the
    // project; it resolves every branch the project names (or the tip recorded for it) and stamps the answer the state
    // read presents. Its own age guard (`turnoverCheckSeconds`) is shorter than the prune's because its whole job is to
    // stop the board offering a branch that has just been deleted or renamed. Optional on the same terms as the prune.
    this.checkTurnover = checkTurnover;
    this.turnoverCheckAt = new Map();
    // THE AUTOMATIC CLEANUP PASS (lib/auto-cleanup.js, wired in server.js). A project pass calls it with the project;
    // it computes the landed+old plan and either applies it removals-only (`autoCleanup: true`) or journals what it
    // WOULD remove and acts on nothing. Optional for the same reason the prune is, and `autoCleanupAt` is the
    // in-process half of the once-a-day guard (the persisted half is state/auto-cleanup.json).
    this.autoCleanup = autoCleanup;
    this.autoCleanupAt = new Map();
    this.autoCleanupFile = config?.stateDir ? path.join(String(config.stateDir), "auto-cleanup.json") : "";
    this.autoCleanupStamps = null;
    // The listing behind discovery. A seam, not an abstraction: `git worktree list --porcelain` is the only source
    // of the row set, and a test has to be able to hand discovery a listing without a repository on disk.
    this.listWorktrees = listWorktrees || worktreeList;
    this.registry = registry;
    this.getProjects = getProjects || (() => config.projects || []);
    // Where each project's branches and PRs live (lib/hosts.js, the panel's hosts.json). Optional: a scheduler built without
    // it still scans, it just has no host mappings to link from — every cell then reads plain text with the reason.
    this.hosts = hosts;
    this.panelAgents = panelAgents;
    // Every worktree this scheduler ENUMERATES, once per listing: the naming ledger's seeding hook (server.js).
    // Called with the project and `{path, branch}` exactly as `git worktree list` answered, before the tree is
    // scanned or a row is written — a name is the panel's fact, not git's, and it has to be written down before
    // anything can ask whether the tree has one.
    this.onWorktreeSeen = onWorktreeSeen || null;
    // Threads the panel ran itself; those are counted by the agent chips and excluded from hermes evidence.
    this.panelThreads = panelThreads;
    this.lastRegistry = 0;
    this.lastLive = 0;
    // Set by markScanComplete: the moment this process last finished enumerating every project's tree list.
    this.lastScanCompleteAt = null;
    this.cfg = {
      worktreeSeconds: 5,
      // Liveness evidence gets its own fast tick: chips must appear and clear within seconds
      // even for a dormant worktree, which the cheaper git cadence cannot promise.
      liveSeconds: 5,
      // Unfinished-but-idle work (dirty / unmerged / not yet classified). Its own tier: reading it
      // at the live cadence is what made a 94-repo fleet permanently overdue.
      midSeconds: 30,
      dormantSeconds: 30,
      slowSeconds: 60,
      // How many projects may be in a full pass at the same time. A fleet of ~100 projects whose due
      // times all fall in the same tick started ~100 deep scans at once, and for the six or seven
      // seconds that took the box had no CPU left for the board's own requests - the periodic drag.
      fullPassConcurrency: 2,
      scanDeferRetryMs: 5000,
      // Re-walking scanRoots and probing every repo (`git worktree list` per project) is minutes of git
      // work for an answer that changes when a repo is created - its own, slower clock.
      registrySeconds: 900,
      fetchSeconds: 600,
      prCacheSeconds: 300,
      remoteCacheSeconds: 300,
      // The two-tier gate (lib/tiers.js). `tierDays` is the window that decides a repo is recent; a repo past
      // it is checked by ONE signal read per `tierBuckets`-minute rotation (`tierCheckSeconds` is
      // the length of one slice, so 60 x 60 s is the hour). Both are config keys so a test can run the gate on
      // a one-second rotation instead of waiting for the wall clock.
      tierDays: 7,
      tierBuckets: TIER_BUCKETS,
      tierCheckSeconds: TIER_CHECK_SECONDS,
      // THE FRESHNESS FLOOR. A project's rows may not be served forever from the last time something happened to
      // look at it: a recent-tier project whose rows were last READ longer ago than this is due for a full pass
      // whether or not a page reports it visible. Visibility chooses the FREQUENT cadence; it is not permission to
      // never read a project again — that gap is what served /api/state a row set scanned at 18:23 while five trees
      // cut in between had no row at all.
      projectStaleSeconds: 900,
      // THE PASS THAT NOTHING WROTE (queue row 1713). A project pass reconciles the fleet, and a project nothing has
      // written to since the last one answers every one of its reads the same way again. `passSkipSeconds` is the hard
      // bound on how long the scheduler may serve a project from its last pass on that evidence; the freshness floor
      // above is the other, and the smaller of the two wins. 0 turns the skip off and every pass reads as it always did.
      passSkipSeconds: 600,
      liveMinutes: 5,
      ...config,
    };
    this.timers = [];
    this.stopped = true;
    this.projectRunning = new Set();
    this.liveRunning = false;
    // "project::path" -> ms this row was last claimed for a read. Its due time is always
    // `lastFast + intervalFor(row)`, recomputed on each tick, so a tree that turns live is read on its new
    // 5s cadence at once instead of waiting out the window it had while its verdict was unknown. The
    // stagger lives in the seed (see dueAfter / enqueueDue), not in this number's arithmetic.
    this.lastFast = new Map(); // "project::path" -> ms of that row's last scan
    // "project::path" -> { at, value }: the context every row of a project is scanned with (see ctxFor).
    this.ctxCache = new Map();
    this.deferUntil = new Map();
    // The tier book is the registry's (it persists beside the projects cache and is what discovery stamps the
    // records from); a scheduler built without a registry - a test, a one-off probe - gets its own in memory.
    this.tiers = this.registry?.tiers || new TierBook({ buckets: this.cfg.tierBuckets, checkSeconds: this.cfg.tierCheckSeconds, days: this.cfg.tierDays });
    this.promoting = new Set(); // projects with a promotion in flight, so one pass cannot start two
    // Promotions are serialised: one runs, the rest wait here in arrival order. `promotingQueued` is the waiting
    // set (bounded by PROMOTION_QUEUE_MAX), `promotionChain` is the promise they queue on.
    this.promotingQueued = new Set();
    this.promotionChain = Promise.resolve();
    this.lastTierCheck = 0; // ms of the last slice-check tick (one per tierCheckSeconds)
    this.tierCheckAbort = null;
    this.tierSignal = statSignal;
    this.misses = new Map(); // "project::path" -> consecutive reconciles that did not list it
    this.lastProjectPass = new Map();
    // THE PASS THAT NOTHING WROTE (queue row 1713): "project" -> { at, signal }, the tier signal a completed pass
    // READ ITS ROWS AT. A later pass compares against it and, when every key is unchanged and the freshness floor
    // does not demand the read, serves the board from the rows the last pass left instead of paying for the pass.
    // Written only by a pass that actually read the project's rows; see `passIsUnchanged` (lib/scheduler-passes.js).
    this.lastPassRead = new Map();
    this.syncTiming = syncTiming;
    // Which projects the page says it can see, and when it said so. Only used when scanMode is "visible"; a report
    // older than VISIBLE_TTL_MS means no browser is watching, and the fleet is read as before rather than frozen.
    this.visible = new Set();
    this.visibleAt = 0;
    // When each project was last in a visibility report, so a repaint that momentarily drops a project does not
    // count as it "arriving" and re-queue its whole pass.
    this.visibleSeenAt = new Map();
    this.passesSeeded = false;
    this.lastFetch = new Map();
    // When each project's fetch last FAILED. A private HTTPS origin with no cached credential and a host that
    // resets fail on every pass; without this the boot paid for the same failure each time (2026-11-30).
    this.lastFetchFailed = new Map();
    // WHEN EACH HOST MAY NEXT BE DIALLED (queue row 1269): one entry per host, holding the earliest time that host's
    // next fetch dial may start. Per instance because a restart is a new pace; per host because one slow host must
    // never hold another. See dialGate below.
    this.hostDialAt = new Map();
    this.queuedFull = new Set();
    // Open only while the boot pass runs: the phase accumulator the boot's own timing report drains (see
    // `start`). Null in every other pass; a scheduler that is never started keeps it null forever.
    this.bootReport = null;
    this.stats = {
      ticks: 0,
      livenessPasses: 0,
      livenessTouched: 0,
      lastLiveMs: null,
      fastPasses: 0,
      fullPasses: 0,
      // THE PASS THAT NOTHING WROTE (queue row 1713): project passes served from the last pass's rows because the
      // tier signal says nothing has been written since. `fullPasses` keeps counting the passes that read, so the two
      // together are "how much of the sweep was real work".
      passSkipped: 0,
      rowScans: 0,
      fetches: 0,
      // THE FETCH PASS'S OWN BOOK (lib/remote-status.js, queue row 1246): how many passes have run, and how many
      // queue slots the reset backoff saved. `fetchSkips` is the number /api/build's `remotes.held[].skippedPasses`
      // adds up to: the row's second acceptance case reads it rather than inferring the skip from a log line.
      fetchPasses: 0,
      fetchSkips: 0,
      // The tier gate: how many repos it has stat-checked, how many it promoted, and the split the last pass
      // saw. Reported by /api/stats, which is where a reader checks that the old fleet is not being scanned.
      tierChecks: 0,
      tierPromotions: 0,
      tierParked: 0,
      // The SAME number as a live reading: how many of the projects this pass looked at are parked on the hourly
      // gate. `tierParked` above is the gate's own cumulative count of passes it refused, which reads 0 on a
      // visible-mode board because an old project is filtered out before the gate is ever reached. This is the
      // count a reader can trust for "how much is not being scanned right now".
      tierParkedNow: 0,
      tierRecent: 0,
      tierOld: 0,
      lastTierMs: null,
      lastTierAt: null,
      lastTickMs: null,
      lastTickAt: null,
      lastFastMs: null,
      lastFullMs: null,
      lastFastAt: null,
      lastFullAt: null,
      inFlight: 0,
      // The boot pass's own weight, as measured: { totalMs, projects, recentRead, rowsScanned, trees,
      // remoteAnswers, remoteAnswerMs, metaMs, reconcileMs, boardMs, rowsMs, perProject[top 20] }.
      lastBoot: null,
    };
    // The admission cycle (one per tick) and the last apply slice. Both are clocks for the traffic gate: a defer is
    // counted once per project per cycle (so a 30-row pass ages over ticks, not rows) and the apply loop may hold the
    // loop for one APPLY_SLICE_MS before it must yield.
    this.admitCycle = 0;
    this.applySliceAt = 0;
    // ONE APPLY AT A TIME. Every scan result's synchronous apply (store write + broadcast) and every liveness touch
    // joins this chain; the gate before each item hands a waiting request the loop. Without the chain, eight scans
    // settling together would each pass the gate in the same check phase and hold the loop as one batch again.
    this.applyChain = Promise.resolve();
    // THE FLOOR'S OWN BOOK (see floorDue / projectScanDue below): when each project was last OFFERED a full pass, how
    // many times it has been offered in this process, and the due set computed for one tick. Separate from
    // `lastProjectPass` because a pass the gate refuses resets that stamp to 0 on purpose, and this is the clock that
    // must survive it.
    this.passOfferAt = new Map();
    this.passOffers = new Map();
    this.floorCache = null;
  }

  // What /api/diagnostics reports about the heavy-scan gate: deferred (every heavy attempt that stood aside), agedOut
  // (attempts that ran by the aging rule), heavyRunning (heavy scans holding one of the MAX_CONCURRENT_HEAVY slots).
  scanYieldStats() {
    return this.scanGate.stats();
  }

  // ONE ANSWER PER PROJECT PER HALF-MINUTE. `scanOne` asks this for EVERY row it reads, and the answer is a `git
  // remote` spawn (lib/base-ref.js) plus pure mapping of the project's own config. Measured 2026-11-25 with a stack
  // trace on `gitIn`: 95 of these in 40 seconds of an idle board, all on the main thread, because the row scans run in
  // pool workers but the context they are handed is built here. The TTL is short enough that a reader who renames a
  // remote sees the new base ref on the next scan, not on the next restart.
  async ctxFor(project) {
    // ONE RESOLUTION PER PROJECT PER HALF-MINUTE, AND ONE FOR A BURST. `scanOne` asks this for every row it reads, and
    // the answer begins with a `git remote` spawn (lib/base-ref.js). Measured 2026-11-25 with a stack trace on `gitIn`:
    // 95 of those in 25 seconds of an idle board, 38 of them for ONE project - the pool hands out a project's rows at
    // once, so every row missed a cache that was only filled when the first await returned. The cache therefore holds
    // the PROMISE, not the value: concurrent callers share one resolution, and the TTL starts when it was asked for.
    // Everything else in the context - the project's rows, the parents book - is read fresh, because those change as
    // trees are cut and a stale list would have a scan call another tree's files its own.
    const key = `${project?.name || ""}::${project?.path || ""}`;
    const now = Date.now();
    let base = this.ctxCache.get(key);
    if (!base || now - base.at >= CTX_TTL_MS) {
      const pending = resolveBaseRef(project, { pool: this.pool }).then(({ remote, remoteRef }) => ({ remote, remoteRef }));
      pending.catch(() => this.ctxCache.delete(key)); // a failed read must not pin the project to an answer
      base = { at: now, pending };
      this.ctxCache.set(key, base);
    }
    const { remote, remoteRef } = await base.pending;
    return {
      remoteRef,
      // The per-row half: this project's list of base branches with an environment label each, and the resolved
      // remote that qualifies them. `remoteRef` above stays the project's single base and is the last candidate,
      // so a project that names no list is measured exactly as it was before (lib/base-branches.js).
      remote,
      bases: baseBranchesFrom(project.baseBranches),
      mainBranch: project.mainBranch,
      liveMinutes: this.cfg.liveMinutes,
      // Every worktree of this project, so a scan can ignore files that actually belong to a nested
      // one: the parent's `git status` lists them, and they are not the parent's work.
      nested: this.store.rowsFor(project.name).map((r) => r.path),
      // Where each tree was cut from (lib/parents.js), as plain data because this context is postMessage'd into the
      // scan worker. The row carries it so the UNMERGED chip and the steward read the same answer as the board.
      parents: this.parents ? this.parents.rowsFor(project.name) : [],
    };
  }


  // ONE PASS OFFER PER PROJECT PER INTERVAL (queue row 1528).
  //
  // The freshness floor is `projectScanDue`: a recent project whose rows have not been READ for `projectStaleSeconds`
  // is due a pass. On a fleet where every project sits inside `tierDays` that list is the whole fleet, and the tick
  // starts at most `fullPassConcurrency` of it per second, always from the TOP of the project list. The pass decides
  // at its own admission whether it may run, and a refused pass resets its project's stamp to 0 so the floor offers it
  // again on the very next tick (lib/scheduler-passes.js, "a deferred pass is re-queued"). Those two rules together
  // are a hot loop: while the heavy gate's slots are held by the row scans of the projects already being read, every
  // pass attempt is refused, the refusal puts that project straight back at the head of the list, and the tick spends
  // both of its pass slots on the same first project(s) for ever. The sweep never reaches the rest of the fleet, and
  // every re-offer is that project's whole row block put on the scan queue again (measured 2026-12-24 on an
  // all-recent fleet: poc-guidelines, six trees, six enqueues inside one second, project after project).
  //
  // So the floor is served the way the row cadence already serves rows, by `tierSlots`: least recently OFFERED first,
  // and one offer per project per `passRetryMs`. The sweep therefore advances through the fleet whatever any one
  // project's gate answer is, and no project is offered twice inside an interval. Nothing here rates a scan down: an
  // admitted pass still reads every row at full depth, the gate keeps its two heavy slots, `slowSeconds` and
  // `projectStaleSeconds` keep their meaning, and the per-row cadence is untouched.
  passRetryMs() {
    const seconds = Number(this.cfg?.passRetrySeconds);
    const use = Number.isFinite(seconds) && seconds > 0 ? seconds : PASS_RETRY_SECONDS;
    return Math.max(1000, use * 1000);
  }

  // THE FLOOR'S ROUND, in ms: the projects it sweeps divided by the offers one tick may start, times the tick. The
  // sweep is the list countTiers hands the tick (`stats.floorSweep`: recent, and visible in "visible" mode), the
  // offers are `fullPassConcurrency`, and the tick is `FLOOR_TICK_MS`. On this host 133 recent projects at 2 an offer
  // is 67 ticks, and the measured sweep of `floorDue` is 66 s per project.
  //
  // Never shorter than `passRetryMs`: the floor skips a project it offered inside that interval, so even a two-project
  // fleet's sweep takes five seconds (measured: a 6-project fleet is offered again after 5 s, not after its 3 ticks).
  //
  // The heavy gate reads this to size an aged claim (lib/scan-yield.js, claimLifetimeMs): a claim that expires before
  // the project's own next offer is pruned exactly when the offer arrives, so it can never be honoured. Nothing here
  // rates a scan; it is the clock the claim's lifetime is written against, and it is read at prune time so a fleet
  // that grows or shrinks moves the lifetime with it.
  floorRoundMs() {
    const swept = Math.max(0, Number(this.stats?.floorSweep) || Number(this.stats?.tierRecent) || 0);
    const cap = Math.max(1, Number(this.cfg?.fullPassConcurrency) || 1);
    return Math.max(this.passRetryMs(), Math.ceil(swept / cap) * FLOOR_TICK_MS);
  }

  // THE FLOOR'S LIST FOR ONE TICK: the recent projects whose rows are stale, minus the ones already being read and
  // the ones offered within the interval, least recently offered first, capped at the slots the tick has. Memoised on
  // `now` because the tick asks this once per project and the answer cannot change inside one tick.
  floorDue(now) {
    if (this.floorCache && this.floorCache.at === now) return this.floorCache.names;
    const cap = Math.max(1, Number(this.cfg?.fullPassConcurrency) || 1);
    const retry = this.passRetryMs();
    const candidates = [];
    for (const project of this.getProjects()) {
      const name = project?.name;
      if (!name || this.projectTier(project) !== "recent") continue;
      if (this.projectRunning.has(name)) continue; // already being read: no offer, and none of this tick's slots
      if (now - (this.passOfferAt.get(name) || 0) < retry) continue; // offered within the interval
      if (!super.projectScanDue(project, now)) continue; // its rows were read recently: the floor is quiet
      candidates.push(name);
    }
    // Least recently offered first: the project that has waited longest goes first, so the head of the project list
    // cannot take the tick's slots every time. Ties keep the project list's own order (sort is stable).
    candidates.sort((a, b) => (this.passOfferAt.get(a) || 0) - (this.passOfferAt.get(b) || 0));
    const names = new Set(candidates.slice(0, cap));
    this.floorCache = { at: now, names };
    return names;
  }

  // "Is this project due a pass right now?" The base answers the row-age question; this adds the floor's own fairness
  // rule, so a project the tick has just offered is not due again on the next tick however its pass ended.
  projectScanDue(project, now = Date.now()) {
    if (!super.projectScanDue(project, now)) return false;
    return this.floorDue(now).has(project?.name);
  }

  // A background pass IS the floor's offer: stamp it, count it, so the same project is not offered again inside the
  // interval and the count is what a report can read back; and put `lastProjectPass` back at the moment of the offer,
  // because the pass resets that stamp to 0 when the gate refuses it, which is what let the tick's slow clock start it
  // again as well.
  async fullPassProject(project, opts = {}) {
    if (opts.background !== true || !project?.name) return super.fullPassProject(project, opts);
    const now = Date.now();
    this.passOfferAt.set(project.name, now);
    this.passOffers.set(project.name, (this.passOffers.get(project.name) || 0) + 1);
    try {
      return await super.fullPassProject(project, opts);
    } finally {
      this.lastProjectPass.set(project.name, now);
    }
  }

  // A `-w` spawn created a worktree the panel has not seen yet. Add its row immediately and read it,
  // instead of waiting for the next discovery pass (slowSeconds can be minutes away) — otherwise the
  // agent sits in the unattached list while the tree it owns exists on disk.
  async adoptWorktree(projectName, worktreePath) {
    const project = this.getProjects().find((p) => p.name === projectName);
    if (!project || !worktreePath) return false;
    // The same membership rule discovery applies: a job from an earlier session can name a tree of this repository that
    // lives somewhere else on disk, and adopting it would put a row on the board that the scan would then drop again.
    if (!isInsideProject(project.path, worktreePath)) {
      log(`not adopting ${worktreePath} for ${project.name} — its path is outside ${project.path}`);
      return false;
    }
    const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const path = String(worktreePath).replace(/\\/g, "/").replace(/\/+$/, "");
    if (this.store.rowsFor(project.name).some((r) => norm(r.path) === norm(path))) return true;
    // A job from an earlier session can name a worktree that has since been deleted, and the panel's boot
    // replays those jobs: adopting one put a branchless "…" row on the board for a folder that is not there
    // (or for an empty leftover a held delete could not remove). Only a real worktree on disk is adopted —
    // a directory with a `.git` entry; discovery adds anything else.
    const realTree = await stat(`${path}/.git`).then(() => true).catch(() => false);
    if (!realTree) {
      log(`not adopting ${path} for ${project.name} — no worktree there`);
      return false;
    }
    // Adopted between discovery passes: the same record a scan would have written, unless the cut that made it
    // already did (the panel writes the cut down before `git worktree add`, so this is normally a no-op).
    try {
      this.onWorktreeSeen?.({ name: project.name, path: project.path }, { path });
    } catch {
      /* the board adopts either way; the next discovery pass is the retry */
    }
    this.store.putRow(project.name, { path, name: path.split("/").pop(), verdict: "…" }, "fast", { force: true });
    try {
      // A tree this panel just cut/filed is the reader's own action: its first read is interactive, never deferred.
      await this.scanRow(project, { path }, { interactive: true });
    } catch {
      /* the row exists either way; its first scan can fail and retry */
    }
    log(`adopted new worktree for ${project.name}: ${path}`);
    return true;
  }

  // THE PER-HOST DIAL GATE (queue rows 1269 and 1081). `hostDialAt` holds, per host, the earliest time that host's
  // next new dial may start. A call claims the slot AFTER that one and waits only when the slot it claimed is still
  // ahead, so:
  // a dial on a quiet host (no entry, or one long past) claims `now + interval` and returns with no timer at all; a
  // dial that arrives early claims the next free slot and awaits it, which spaces a burst into one dial per interval;
  // and the claim is written BEFORE the await, so two lanes reaching this in the same tick cannot both read the old
  // stamp and both dial. The map is keyed per host, so a dial whose git is slow - or whose lane is asleep in this
  // gate - never holds another host's dial, and each host keeps its OWN interval (hostDialInterval): git.sefl.com at
  // six seconds while github on the same pass is still dialled at four hundred milliseconds.
  // O(1) per dial, no polling, no scheduled work beyond the one await an early dial takes, and no process: the row's
  // overhead bar is one Map entry per host and an awaited delay.
  async dialGate(key) {
    const interval = hostDialInterval(this.hosts, this.cfg, key);
    if (!interval) return;
    const now = Date.now();
    const at = Math.max(now, this.hostDialAt.get(key) || 0);
    this.hostDialAt.set(key, at + interval);
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
  }

  async maybeFetch(project, force = false) {
    if (!project.remote) return; // local-only repo: nothing to fetch
    // Negative means "never fetch on a timer": the Fetch remotes button still works.
    if (this.cfg.fetchSeconds < 0 && !force) return;
    const age = Date.now() - (this.lastFetch.get(project.path) || 0);
    const want = force ? this.cfg.fetchSeconds >= 0 : this.cfg.fetchSeconds === 0 || age >= this.cfg.fetchSeconds * 1000;
    if (!want) return;
    // A REFUSED KEY IS HELD PER PROJECT, not per host (lib/auth-hold.js, queue row 1268): two consecutive auth
    // refusals and THIS project stops being dialled on a doubling cooldown, while every other project on the same
    // host is still fetched. The hold is judged before the cadence and before the host hold, and the note it writes
    // is the row's own explanation of why the project is stale.
    //
    // The note is also the hold's OFF switch: a note that is gone or no longer the refusal sentence is a person
    // saying "try again". The book starts over and the cadence cooldown is dropped with it, so that pass is the probe.
    // A store that cannot read the note (a bare test double) has no opinion, so the hold simply stands.
    const canReadNote = typeof this.store.fetchNoteFor === "function";
    const note = canReadNote ? String(this.store.fetchNoteFor(project.name) || "") : "";
    if (canReadNote && authFailuresFor(project.path) > 0 && !note.startsWith(AUTH_NOTE_PREFIX)) {
      authCleared(project.path);
      this.lastFetchFailed.delete(project.path);
    }
    const refusal = !force ? authHeldFor(project.path) : false;
    if (refusal) {
      this.stats.fetchSkips += 1;
      const text = refusalNote(refusal);
      // Only when the sentence changes: this pass runs every thirty seconds, and the minutes left move once a minute.
      if (text !== note) this.store.patchProject(project.name, { fetchNote: text });
      return;
    }
    // A host that is not answering is not dialled again (lib/remote-backoff.js) — the same hold the PR
    // reads keep. The reader's own Fetch button (`force`) still goes through: a deliberate act is the probe.
    // The id comes from the hosts mapping (2026-11-09): `project.host` is not a field the registry sets,
    // so keying on it left the fetch path outside the hold — and outside the recovery — entirely.
    const hostId = hostIdFor(this.hosts, project);
    const hold = hostId && !force ? heldBack(hostId) : false;
    if (hold) {
      this.store.patchProject(project.name, { fetchNote: `fetch held back: the host is not answering (${Math.max(1, Math.round(hold.ms / 60000))} min left)` });
      return;
    }
    // THE REMOTE'S OWN BACKOFF (lib/remote-status.js, queue row 1246). A remote that answered a connection reset or a
    // kex failure is skipped for the next N passes, and its failure count and reason ride on /api/build. The reader's
    // own Fetch button (`force`) still probes: a deliberate act is the probe, exactly as it is for the host hold.
    const resetHold = !force ? remoteStatus.heldFor(project.path) : false;
    if (resetHold) {
      this.stats.fetchSkips += 1;
      remoteStatus.skipped(project.path);
      this.store.patchProject(project.name, {
        fetchNote: `fetch skipped: ${resetHold.failures} failed fetch(es), ${resetHold.reason} (${resetHold.left} pass(es) left)`,
      });
      return;
    }
    // 20 s, not 180: a remote that cannot be reached is not worth stalling the pass for. gitIn also
    // disables every interactive prompt, so the common case (private repo, no cached credential) fails
    // in well under a second instead of blocking on a hidden password prompt.
    //
    // A project whose fetch failed is not dialled again on the timer until the cadence has passed: the auth
    // failure and the reset host were retried every pass. The reader's Fetch button (`force`) still probes.
    const cooldownMs = this.cfg.fetchSeconds > 0 ? this.cfg.fetchSeconds * 1000 : 10 * 60_000;
    const failedAt = this.lastFetchFailed.get(project.path) || 0;
    // The cooldown is for the failures the pass book does NOT hold (an auth refusal, a renamed repo): it keeps them
    // from being retried every pass. A remote that answered a RESET is on the book above, and its window is counted in
    // PASSES - a 10-minute cooldown on top of a 6-pass window would mean the probe never comes due at all (the passes
    // are minutes apart and the cooldown always outlives them), so the book is the only clock for that shape.
    if (!force && failedAt && remoteStatus.failuresFor(project.path) === 0 && Date.now() - failedAt < cooldownMs) return;
    // The SEFL remotes are SSH; a checkout whose origin was left in the HTTPS form must still fetch (the rewrite
    // lib/jobs.js tells a worker to make). git's insteadOf does it for this one call without touching the reader's
    // git config, and the other hosts' HTTPS remotes are untouched.
    const fetchOnce = () =>
      (this.gitIn || gitIn)(
        project.path,
        ["-c", "url.git@git.sefl.com:.insteadOf=https://git.sefl.com/scm/", "fetch", project.remote, "--prune", "--no-tags"],
        20000,
      );
    // THE HOST THIS DIAL IS CHARGED TO (queue row 1269): `hostIdFor` is the panel's one host identity, the same
    // helper the host hold above and every PR read use, and it derives a host from the project's own remoteUrl when
    // no hosts file names it - which is how the fleet's 112 git.sefl.com projects resolve to `sefl-bitbucket`. A
    // project with no resolvable host keys on its own path: the gate has no evidence two such projects share a host,
    // and inventing one would be worse than leaving them unpaced.
    const dialKey = hostId || `path:${project.path}`;
    await this.dialGate(dialKey);
    let r = await fetchOnce();
    // A reset during the handshake (the boot fetch opens several SSH connections at once) is worth one retry:
    // the host usually answers the same repo a second later. The failure is still recorded when the retry fails.
    //
    // NOT FOR A REMOTE THE BOOK ALREADY HOLDS (lib/remote-status.js): this attempt was the probe that came due, and a
    // second one right behind it is the doubling the backoff exists to stop. The first failure a remote ever makes
    // still gets its retry, which is what keeps a burst reset from holding a good repo out for six passes.
    // NOT FOR AN AUTH REFUSAL either (lib/auth-hold.js): git prints "Could not read from remote repository" under a
    // refused key as well, and that token IS in the transient list, so the retry used to turn one refusal into two
    // handshakes a second apart. A refusal is the account's answer, not a handshake that was cut.
    //
    // THE RETRY IS A NEW DIAL, so it takes the host's next slot through the same gate (queue row 1269): it is spaced
    // by the host's own pace instead of firing on a fixed sleep that ignores what else is dialling the same host.
    // `fetchRetryMs` is now the gate's fallback interval, not a separate pause. The retry itself stays - it is what
    // keeps a one-off handshake reset from holding a good repo out for six passes.
    if (!r.ok && !isAuthRefusal(r.err) && remoteStatus.failuresFor(project.path) === 0 && isTransientFetchError(r.err)) {
      await this.dialGate(dialKey);
      r = await fetchOnce();
    }
    if (r.ok) {
      if (hostId) hostAnswered(hostId);
      remoteStatus.answered(project.path);
      authAnswered(project.path);
      this.lastFetchFailed.delete(project.path);
      this.lastFetch.set(project.path, Date.now());
      this.stats.fetches += 1;
      this.store.patchProject(project.name, { fetchedAt: new Date(this.lastFetch.get(project.path)).toISOString(), fetchNote: null });
      log(`fetched ${project.remote} for ${project.name}`);
    } else {
      if (hostId && looksLikeHostTrouble(r.err)) hostFailed(hostId, r.err);
      this.lastFetchFailed.set(project.path, Date.now());
      // A reset or a kex failure is the shape that repeats, and it is the one this book holds: the remote is skipped
      // for the next N passes and named with its count on /api/build. Any other failure (a 404, a renamed repo) is
      // recorded on the project and retried on the cadence, because a hold would hide a fixable mistake instead of
      // saving a handshake.
      //
      // AN AUTH REFUSAL IS NEITHER (lib/auth-hold.js): it is a property of the ACCOUNT, it will not heal on the
      // cadence, and the second consecutive one holds THIS project on the host hold's own doubling rule. The host is
      // not held: every other project on it is still fetched, which is what keeps a refused key from muting a fleet.
      if (isAuthRefusal(r.err)) {
        const refused = authFailed(project.path, { remote: project.remote, reason: r.err });
        this.store.patchProject(project.name, {
          fetchNote: refusalNote({ failures: refused.failures, ms: refused.holdMs, why: refused.why }),
        });
      } else if (remoteStatus.isResetShape(r.err)) {
        // The consecutive-refusal chain is broken by a different answer: this project's own book starts over while
        // the reset book takes the hold it is owed.
        authCleared(project.path, "a reset handshake answered instead of a refusal");
        const held = remoteStatus.failed(project.path, { remote: project.remote, reason: String(r.err || "").slice(0, 200) });
        this.store.patchProject(project.name, {
          fetchNote: `fetch failed: ${r.err || "unknown error"} (${held.failures} failure(s); the next ${held.window} fetch pass(es) skip it)`,
        });
        log(`fetch failed for ${project.name}: ${String(r.err || "unknown").slice(0, 160)} - this remote is skipped for the next ${held.window} pass(es) (failure ${held.failures})`);
      } else {
        authCleared(project.path, "a different failure answered instead of a refusal");
        this.store.patchProject(project.name, { fetchNote: `fetch failed: ${r.err || "unknown error"}` });
        log(`fetch failed for ${project.name}: ${r.err || "unknown"}`);
      }
    }
  }

  // WHAT THE QUEUE COSTS AT THE HOSTS' OWN PACE, in ms (queue row 1081): one interval per dial, summed per host. The
  // sum and not the slowest host, because a lane dials one repo at a time and two hosts sharing four lanes are never
  // fully independent - and over-estimating only means the pass is ALLOWED the time, since it ends the moment the
  // queue is empty. One Map entry per host and one walk of a queue the pass has already built, so the budget costs no
  // more than the gate it describes.
  pacedQueueMs(queue) {
    const perKey = new Map();
    for (const project of queue) {
      const key = hostIdFor(this.hosts, project) || `path:${project.path}`;
      perKey.set(key, (perKey.get(key) || 0) + hostDialInterval(this.hosts, this.cfg, key));
    }
    let total = 0;
    for (const ms of perKey.values()) total += ms;
    return total;
  }

  // THE PASS BUDGET (queue row 1081): the larger of the configured `fetchPassSeconds` and what the queue costs at the
  // hosts' own pace, never past the fetch cycle that made the queue due. N dials need N-1 intervals, so the paced sum
  // already carries one interval of margin over the tightest chain the gate can run.
  passBudgetMs(queue) {
    const pacedMs = this.pacedQueueMs(queue);
    const configuredMs = Math.max(5, Number(this.cfg.fetchPassSeconds) || 60) * 1000;
    const cycleMs = this.cfg.fetchSeconds > 0 ? this.cfg.fetchSeconds * 1000 : Infinity;
    return Math.min(Math.max(configuredMs, pacedMs), cycleMs);
  }

  async fetchPass({ force = false } = {}) {
    // One pass at a time, a few remotes in flight, and never more than that: 96 projects fetched one
    // after another is minutes of process spawning while the board is being used. Fetches are
    // independent of each other, so a small fan-out finishes far sooner and keeps the event loop
    // responsive between them.
    if (this.fetching) return;
    this.fetching = true;
    // THE PASS THE REMOTE BOOK COUNTS (lib/remote-status.js): a backoff window is N PASSES, not N minutes, so the
    // pass number is opened here and every hold is judged against it.
    this.stats.fetchPasses += 1;
    remoteStatus.openPass();
    try {
      const queue = this.getProjects().filter((p) => {
        if (!p.remote) return false;
        if (force) return true;
        // A REMOTE ON THE RESET BACKOFF IS NOT QUEUED: the slot goes to a repo that may answer, and the skip is
        // counted so /api/build can name what the window cost. The reader's Fetch button (`force`) probes everything.
        const resetHold = remoteStatus.heldFor(p.path);
        if (resetHold) {
          remoteStatus.skipped(p.path);
          this.stats.fetchSkips += 1;
          return false;
        }
        // A repo on the hourly gate is not fetched on the timer either: a fetch is a git process per repo and
        // rewrites the very .git paths the gate watches, so the fleet's old half would wake itself every ten
        // minutes. The explicit Fetch button (`force`) is the reader's own act and still covers every project.
        if (this.projectTier(p) !== "recent") return false;
        if (this.cfg.fetchSeconds < 0) return false;
        // The same failure cooldown maybeFetch enforces, applied before a queue slot is spent on it - and, like
        // maybeFetch, not to a remote the pass book holds: its window is counted in passes, and a time cooldown on
        // top of it would keep the probe from ever coming due.
        const failedAt = this.lastFetchFailed.get(p.path) || 0;
        const cooldownMs = this.cfg.fetchSeconds > 0 ? this.cfg.fetchSeconds * 1000 : 10 * 60_000;
        if (failedAt && remoteStatus.failuresFor(p.path) === 0 && Date.now() - failedAt < cooldownMs) return false;
        const age = Date.now() - (this.lastFetch.get(p.path) || 0);
        return this.cfg.fetchSeconds === 0 || age >= this.cfg.fetchSeconds * 1000;
      });
      const fanout = Math.max(1, Math.min(4, Number(this.cfg.fetchConcurrency) || 4));
      // The fleet's SSH host resets a burst of simultaneous handshakes (2026-12-02: eleven repos reset in one
      // boot fetch pass). Start the lanes a few hundred ms apart instead of in the same tick; each lane then keeps
      // its own pace. `fetchStaggerMs: 0` restores the old simultaneous start.
      const staggerMs = Math.max(0, Number(this.cfg.fetchStaggerMs ?? 400) || 0);
      // THE PASS BUDGET IS SIZED BY THE QUEUE AND THE HOSTS' PACE (queue row 1081, see passBudgetMs). The deadline's
      // job is to stop a pass spawning git for a fleet this box cannot work through - not to cut off the middle of a
      // sweep the hosts' own pacing already made legitimate: at six seconds a dial, 131 projects on git.sefl.com need
      // 786 s, and the flat 60 s budget would have fetched ten of them and left 121 undialled, with no later pass to
      // pick them up.
      const stopAt = Date.now() + this.passBudgetMs(queue);
      let next = 0;
      const worker = async (index) => {
        if (staggerMs && index > 0) await new Promise((resolve) => setTimeout(resolve, index * staggerMs));
        while (next < queue.length && Date.now() < stopAt) {
          const project = queue[next++];
          await this.maybeFetch(project, force);
        }
      };
      await Promise.all(Array.from({ length: Math.min(fanout, queue.length) }, (_, index) => worker(index)));
    } finally {
      this.fetching = false;
    }
  }
}




