// The scheduler's passes: one project, one slice, the reconcile.
//
// Cut 2 of the two in docs/reports/module-separation-2026-11-28.html, entry 14 (lib/scheduler.js):
// source lines 1,079-1,535 of the base commit, moved verbatim. These were Scheduler's own methods,
// so they reach the instance as `this` from lib/scheduler.js's
// `class Scheduler extends SchedulerPasses` - no body was rewritten and no call site changed.
// The class extends SchedulerLifecycle for the helpers and the two readers the passes share.

import { stat, readdir } from "node:fs/promises";
import path from "node:path";
import { TREE_CACHE_STALE_KEEP_MS } from "./tree-cache.js";
import { projectMeta, projectWorktrees, isInsideProject } from "./project.js";
import { hasLinkedWorktrees } from "./linked-worktrees.js";
import { projectBoardSummary } from "./activity.js";
import { gitDirs } from "./tiers.js";
import { log } from "./log.js";
import { mapLimit } from "./map-limit.js";
import { turnoverBranchesOf } from "./project-turnover.js";
import { autoCleanupDue, autoCleanupSecondsFrom, readAutoCleanupStamps, writeAutoCleanupStamp } from "./auto-cleanup.js";
import { SchedulerLifecycle, norm } from "./scheduler-lifecycle.js";

// How many live rows the reconcile's drop pass tests between two turns of the loop. A live row costs a set lookup,
// so one turn for each of them was a queue round trip per row on a boot that boards hundreds; a row the listing did
// not carry still takes its own turn, because that is the half with two `stat` calls and the drop bookkeeping.
const RECONCILE_ROWS_PER_TURN = 25;

// HOW RECENT A PAIR'S CLAIM HAS TO BE FOR A PASS TO LEAVE ITS ROW ALONE (KEY-741984).
//
// Two readers read rows: the due clock (lib/scheduler-lifecycle.js `enqueueDue` -> `scanRow`) and a project pass
// (the row block in `fullPassProject` below). The pair's only claim is `lastFast`, and until now only the due clock
// read it: a pass walked its whole row block and read every row, including the row the tick had claimed in the same
// second. That is the same row read twice in one second, at two depths, for one answer - a duplicate git read on the
// read path whose whole cost is the number of processes it starts.
//
// One second is the window because it is the unit the two readers collide in: the tick claims a pair and dispatches it
// (the claim and the read are the same instant), a row read costs hundreds of milliseconds, and a pass that reaches the
// same row while that read is in flight or just landed has nothing of its own to add. Anything older than that is a
// claim whose read has settled, and the pass re-reading it is the pass doing its job.
const PASS_CLAIM_SECOND_MS = 1000;

// The newest signal a row carries. A cached row's `scannedAt` is the moment the placeholder was seeded, not a read:
// its `cachedAt` is when the tree was last actually read. A read row has lastCommit/lastEdit/scannedAt; a tree the
// reconcile just added has none of them and is genuinely new, so it sorts first.
function rowRecency(row) {
  let best = Number.NEGATIVE_INFINITY;
  const values = row.cached
    ? [row.cachedAt]
    : [row.lastCommit, row.lastEdit, row.scannedAt, row.cachedAt, row.activityAt];
  for (const value of values) {
    const at = Date.parse(value || "");
    if (Number.isFinite(at) && at > best) best = at;
  }
  return best === Number.NEGATIVE_INFINITY ? Number.POSITIVE_INFINITY : best;
}

function byRecencyNewestFirst(a, b) {
  const ra = rowRecency(a);
  const rb = rowRecency(b);
  if (ra === rb) return 0;
  return rb > ra ? 1 : -1;
}

// THE PASS THAT NOTHING WROTE (queue row 1713): what a completed pass hands the next one as "this is the project I
// read", and what the next one compares against before it decides to serve the board from that read.
//
// THE SIGNAL IS THE TIER GATE'S OWN (lib/tiers.js `statSignal`), read in a worker thread at ~10 ms a repo. It covers
// every write a change has to make for this board to notice: `.git/index` (a stage), `HEAD` and `logs/HEAD` (a commit,
// a checkout, a reset), `packed-refs` and `refs/heads` (a branch moved, created or deleted), and the newest file
// anywhere in the worktree (an edit - an edit made now is by definition the newest mtime in the tree, which is why the
// max is the right reading and a depth bound would not be). `.worktrees` is read one level deep by the same walk, so a
// tree touched, created or removed moves it too.
//
// THE TWO FACTS THE WALK CANNOT SEE are a linked worktree that appears or disappears without a branch of its own: a
// `git worktree add` at an existing branch writes only `.git/worktrees/<name>`, and a `git worktree remove` of a tree
// that did not hold the newest file leaves the max where it was. So the pair is read here as well - the count of
// entries in the admin directory and that directory's own mtime - which is two `stat`/`readdir` calls, off the loop.
const PASS_SIGNAL_KEYS = ["worktree", "index", "head", "logs", "packed", "refs", "adminTrees", "adminAt"];

async function linkedWorktreeSignal(repoPath) {
  try {
    const { gitdir } = gitDirs(repoPath);
    const admin = path.join(gitdir, "worktrees");
    const [entries, info] = await Promise.all([readdir(admin), stat(admin)]);
    return { adminTrees: entries.length, adminAt: Number(info.mtimeMs) || 0 };
  } catch {
    // No linked worktrees is the ordinary answer (a repo whose trees were never cut, or a repo that is gone): a stable
    // pair of zeros, which is a value a later read can still differ from.
    return { adminTrees: 0, adminAt: 0 };
  }
}

// Every key has to be present and equal. A missing key is not "unchanged": a signal this code cannot read is a reason
// to READ the project, never a reason to skip it.
function samePassSignal(before, after) {
  if (!before || !after) return false;
  for (const key of PASS_SIGNAL_KEYS) {
    if (!Object.hasOwn(before, key) || !Object.hasOwn(after, key)) return false;
    if ((Number(before[key]) || 0) !== (Number(after[key]) || 0)) return false;
  }
  return true;
}

export class SchedulerPasses extends SchedulerLifecycle {
  // ---- passes ------------------------------------------------------------------
  // The moment a pass that enumerated every project's tree list finished, in this process. It is what the page's one
  // row rule is gated on: a card may fall to the unattached list only after a completed scan, so a slow or failed
  // first pass can never be the reason an agent reads as unattached. The timestamp is monotonic for the process (a
  // later pass always wins), which is all the page needs.
  markScanComplete({ pass = "full", projects = 0 } = {}) {
    this.lastScanCompleteAt = new Date().toISOString();
    this.stats.lastScanCompleteAt = this.lastScanCompleteAt;
    this.stats.lastScanCompletePass = pass;
    this.stats.lastScanCompleteProjects = projects;
    try {
      this.onScanComplete?.({ at: this.lastScanCompleteAt, pass, projects });
    } catch (e) {
      log(`scan completion not recorded (${String((e && e.message) || e)})`);
    }
  }

  // How many cards are filed under one tree path, 0 when there is no answer. The scheduler keeps its own count so a
  // vanished tree can be kept for the agent standing on it; the hook is the panel's agent map, which is keyed the same
  // way `scanOne` reads it (`norm`).
  agentCountFor(rowPath) {
    try {
      const mine = this.panelAgents?.()?.get(norm(rowPath));
      return Number(mine?.total) || 0;
    } catch {
      return 0;
    }
  }

  // Cheap-only pass over every row (used by the Refresh now button). The reader asked for this pass, so its scans are
  // interactive: the traffic gate must not defer the work the request itself requested.
  async fastPass() {
    const t0 = Date.now();
    const projects = this.getProjects().filter((p) => this.isProjectVisible(p.name));
    for (const project of projects) {
      for (const row of this.store.rowsFor(project.name)) {
        if (this.pool.isBusy(row.path)) continue;
        this.lastFast.set(`${project.name}::${row.path}`, Date.now());
        void this.scanRow(project, row, { interactive: true });
      }
    }
    this.stats.fastPasses += 1;
    this.stats.lastFastMs = Date.now() - t0;
    this.stats.lastFastAt = new Date().toISOString();
    // A FAST pass re-reads the rows already on the board: it enumerates no project's tree list, so it must NOT mark the
    // list complete. `lastScanCompleteAt` is what lets the page call an agent unattached, and a cheap read cannot know
    // that a tree was cut or removed; only the full pass can. (Rows keep their cached flag until their own read lands.)
  }

  // THE PASS ASKS WHAT THE ROW'S CLAIM SAYS BEFORE IT READS IT (KEY-741984).
  //
  // `lastFast` is the only claim a (project,row) pair has: the due clock writes it in the same breath as it puts the
  // row on the queue (`enqueueDue`, lib/scheduler-lifecycle.js), so a claim inside this second means a read of that row
  // is in flight or has just landed. A pass that reaches that row in that second would be the second reader of one row
  // in one second, for one answer.
  //
  // WHAT THIS IS NOT. It is not a skip for a row that is merely recent: the window is one second, so a row read five
  // seconds ago (or read by the previous pass) is still the pass's to read, and a row claimed LONGER ago - claimed and
  // then refused at the gate, the boot's branchless trees - is exactly the row a pass owes a read. A claim in the FUTURE
  // (`dueAfter` and `spreadDeferredRows` both stagger a claim forward) is not a dispatch at all, so it never holds a row.
  claimedThisSecond(projectName, rowPath, now = Date.now()) {
    const claim = this.lastFast.get(`${projectName}::${rowPath}`);
    if (!Number.isFinite(claim) || claim > now) return false;
    return now - claim < PASS_CLAIM_SECOND_MS;
  }

  // ONE ROW, FULLY READ, decorated with the project's remote heads and PR index - the sweep's own code path. Returns the
  // row it merged into the store (the ⟳ route hands it back to the page so the row repaints from the answer instead of
  // waiting for an event), or null when this tree is already being read or the read threw.
  async fullScan(project, rowPath, options = {}) {
    const key = `${project.name}::${rowPath}`;
    if (this.queuedFull.has(key) || this.pool.isBusy(rowPath)) return null;
    this.queuedFull.add(key);
    try {
      const answers = await this.remoteAnswers(project);
      return (await this.scanOne(project, rowPath, "full", answers.heads, answers.prs, answers.upstreams, answers.remoteRefs, {
        background: options.background === true,
        heavy: true,
        cycle: options.cycle ?? null,
      })) || null;
    } catch (e) {
      // A deferred scan is not a failed read; it is retried after a short backoff.
      if (e && e.code === "SCAN_QUEUE_DEFERRED") {
        this.deferRow(project.name, rowPath, Date.now(), e.retryMs, { touch: !e.yielded });
        return null;
      }
      this.store.markError(project.name, rowPath, e);
      return null;
    } finally {
      this.queuedFull.delete(key);
    }
  }

  // ONE PROJECT'S ROW FACTS (queue row 1288): every branch tip's count against the project's base refs, and the commit
  // date of every head the rows hold, read in ONE pool job before the block reads its rows. Each row's scan then pays
  // only its own `status` instead of `status` + `log -1` + `rev-list`.
  //
  // Best effort BY DESIGN. A pool with no `rowFacts` (a test, a bench), a queue refusal, a worker failure, a project
  // whose base ref does not resolve, or a block of fewer than two rows all leave the read exactly as it was - every row
  // asking git itself - because a batch that saves processes must never cost a row its read. A project with no base ref
  // but with heads still gets its DATES batched (they are half the saving and need no ref), and its counts stay per row.
  async rowFactsFor(project, rows) {
    if (!this.pool?.rowFacts || !Array.isArray(rows) || rows.length < 2) return null;
    try {
      const ctx = await this.ctxFor(project);
      // The refs a row's base candidates are qualified with (lib/base-branches.js `qualify`): the project's single base
      // ref, plus each named base branch under the resolved remote. A candidate outside this set is simply not batched:
      // its row asks git itself.
      const remote = String(ctx?.remote || "").trim();
      const qualify = (branch) => {
        const b = String(branch || "").trim();
        if (!b) return "";
        return !remote || b.startsWith(`${remote}/`) ? b : `${remote}/${b}`;
      };
      const refs = [...new Set([ctx?.remoteRef, ...(Array.isArray(ctx?.bases) ? ctx.bases.map((b) => qualify(b && b.branch)) : [])].filter(Boolean))];
      const branches = [...new Set(rows.map((r) => r && r.branch).filter(Boolean))];
      const heads = rows.map((r) => r && r.headFull).filter(Boolean);
      if (!branches.length && !heads.length) return null;
      const facts = await this.pool.rowFacts(project, { refs, branches, heads });
      const counts = facts && facts.counts ? Object.keys(facts.counts).length : 0;
      const dates = facts && facts.dates ? Object.keys(facts.dates).length : 0;
      return counts || dates ? facts : null;
    } catch (e) {
      log(`row facts for ${project.name} not batched (${String((e && e.message) || e).slice(0, 90)}) - each row reads its own git`);
      return null;
    }
  }

  // ONE ROW BOUND FOR EVERY GATED PASS, not one per project. The boot walks several projects at once, and the
  // per-project bound let a 55-row project cost 16.3 s (2026-11-30) while other lanes sat idle: four rows in total,
  // with the project lanes free to do their meta/reconcile work. A direct pass is not gated (the reader waits on it).
  //
  // THE PASS THAT NOTHING WROTE (queue row 1713). A periodic pass is the fleet's reconciliation, and for a project
  // nothing has written to since the last one every read it makes answers what that pass answered: the meta walk, the
  // reconcile, the turnover prune and check, the board summary, the remote answers and a full-depth read of every row.
  // Measured on this host 2026-12-31 at 85% host busy: one such pass over poc-guidelines (14 rows) costs 7.4-9.9 s of
  // wall and ~2,200 turns of the loop, and the same work is what the live panel's hold ring prints as `activity full
  // scan: <project>` - 126 holds in one hour, none of them attributable to a measured phase.
  //
  // So a periodic pass asks the tier gate's own signal first (`passSignal` above) and, when every key is the one the
  // last completed pass read, serves the board from the rows that pass left. What bounds it:
  //   * `projectScanDue` is asked FIRST. The freshness floor still reads a project whose rows have not been read inside
  //     `projectStaleSeconds`, whatever this signal says - that floor is the promise the board is not stale;
  //   * `passSkipSeconds` bounds the skip itself, so a mis-set floor cannot turn into an unbounded one;
  //   * a boot, a promotion and a fetch never skip: those callers are the process starting or the reader asking;
  //   * a project with no rows on the board never skips (there is nothing to serve);
  //   * a signal that fails to read is "not unchanged" - the pass runs exactly as it always did;
  //   * the turnover CHECK runs even on a skipped pass (queue row 1730): its subject is a worktree released or a branch
  //     deleted outside the panel, neither of which writes anything this signal reads, and it carries its own clock.
  // The rows themselves are still re-read on their own due clock (lib/scheduler-lifecycle.js `enqueueDue`), at seconds
  // to minutes; nothing here rates that clock down.
  async passSignal(project) {
    if (!project?.path) return null;
    try {
      const read = typeof this.tierSignal === "function" ? this.tierSignal : null;
      if (!read) return null;
      const [signal, extra] = await Promise.all([read(project.path), linkedWorktreeSignal(project.path)]);
      if (!signal || typeof signal !== "object") return null;
      return { ...signal, ...extra };
    } catch (e) {
      // Fail OPEN, always: a worker that timed out is a reason to read the project, never a reason to skip it.
      log(`pass signal for ${project.name} failed (${String((e && e.message) || e).slice(0, 90)}) - the pass reads as before`);
      return null;
    }
  }

  // Is this pass served from the last one? Pure, so a test can ask it without a repository on disk.
  //
  // ONLY A BACKGROUND PASS IS EVER SKIPPED. `background: true` is the tick's periodic sweep (lib/scheduler-lifecycle.js
  // `startPass`); every other caller is a person or the process asking - a reader's Refresh, a promotion, a boot, the
  // fleet pass that enumerates the tree list - and those read, whatever the signal says.
  passIsUnchanged(project, { boot = false, promote = false, fetch = false, rows = true, background = false, signal = null } = {}, now = Date.now()) {
    if (!project?.name || !signal) return null;
    if (!background || boot || promote || fetch || !rows) return null;
    if (this.store.rowsFor(project.name).length === 0) return null;
    // THE FLOOR'S PASS IS NEVER SKIPPED. A project whose rows have gone unread past `projectStaleSeconds` is due a
    // read, and this is the whole reason a skip cannot hide a change for ever.
    //
    // THE QUESTION IS THE ROW-AGE ONE, asked of the class that owns it: `Scheduler` overrides `projectScanDue` with the
    // floor's own offer-fairness rule (one offer per project per `passRetrySeconds`), so asking `this.projectScanDue`
    // would answer "the floor has not chosen this project this second", which is not the bound. The bound is
    // `SchedulerLifecycle.projectScanDue`: have these rows gone unread too long.
    if (SchedulerLifecycle.prototype.projectScanDue.call(this, project, now)) return null;
    const last = this.lastPassRead?.get?.(project.name);
    if (!last || !last.signal) return null;
    const bound = Number(this.cfg?.passSkipSeconds ?? 600);
    if (!(bound > 0)) return null; // 0 (or a typo) turns the skip off: no bound, no skip
    if (now - (Number(last.at) || 0) > bound * 1000) return null;
    if (!samePassSignal(last.signal, signal)) return null;
    return { at: Number(last.at) || 0, ageMs: Math.max(0, now - (Number(last.at) || 0)) };
  }

  async fullPassProject(project, { fetch = false, rows = true, promote = false, boot = false, background = false, cycle = null } = {}) {
    if (this.projectRunning.has(project.name)) return;
    // THE GATE. An old-tier repo is mapped ONCE - the pass that has to create the rows the board draws for
    // it, which a cold process needs and no later pass does - and from then on it is not read at all. Every
    // refresh pass (the slow clock, `Refresh`, the pass the Fetch button chains) walks the whole fleet, and
    // without this guard each of them re-read 160 repositories whose entire meaning is that nothing has
    // happened in them: `git worktree list`, the project meta, the remote answers and one scan per row, per
    // repo, per pass. That is the spawn pressure, and the tier's hourly stat check is what replaces it.
    //
    // The two ways past the guard are the reader opening the project and the stat check promoting it, and
    // both arrive here through `promoteProject` with `promote: true`. Nothing on this path may re-derive a
    // tier: a refresh cannot make an old repo recent, whatever it would have found. Only the probe that a
    // promotion runs reads a commit date, and that is what puts a repo back on the scan cadence.
    const tier = this.projectTier(project);
    const knownRows = this.store.rowsFor(project.name).length;
    // An old repo with rows is parked; one with no rows is mapped ONCE, so the board gets the rows it draws for
    // it. A checkout with no linked worktrees has nothing that mapping could create - and the 2026-12-03 boot
    // spent a git spawn on 87 of them on every restart. Skip those outright; the hourly stat gate still promotes
    // a repo that moves, and a reader opening it still reads it.
    if (!promote && tier === "old" && (knownRows > 0 || hasLinkedWorktrees(project.path) === false)) {
      this.stats.tierParked += 1;
      return;
    }
    this.projectRunning.add(project.name);
    const t0 = Date.now();
    // Boot timing (see `start`): one entry per project the boot pass walks, with its phase split. The
    // report is null outside the boot pass, so every accumulation below costs one object check in normal passes.
    const bootReport = boot ? this.bootReport : null;
    const bootEntry = bootReport
      ? { name: project.name, tier: this.projectTier(project), ms: 0, metaMs: 0, reconcileMs: 0, boardMs: 0, remoteMs: 0, rowsMs: 0, rows: 0, trees: 0, remotePending: 0, parkedMs: 0, remoteLanded: false }
      : null;
    if (bootReport) {
      bootReport.projects += 1;
      bootReport.perProject.push(bootEntry);
    }
    // A periodic pass that reads rows is ONE heavy unit: its rows run as part of this admission, so the pass keeps
    // its full depth and the cap counts passes, not the rows a pass happens to contain. A deferred pass is re-queued
    // by resetting its last stamp to 0: the freshness floor starts it again on the next tick.
    let passAdmission = null;
    try {
      // THE PASS THAT NOTHING WROTE (queue row 1713). Asked before the first read, so a pass that decides to serve the
      // board from the last one costs one stat signature and nothing else. See `passIsUnchanged` above for the bounds.
      const signal = boot || promote || fetch || !rows || !background ? null : await this.passSignal(project);
      const unchanged = this.passIsUnchanged(project, { boot, promote, fetch, rows, background, signal }, t0);
      if (unchanged) {
        this.stats.passSkipped += 1;
        this.stats.lastPassSkippedAt = new Date().toISOString();
        this.stats.lastPassSkippedProject = project.name;
        // Info, not warn: a skip is the scheduler doing its job. The row carries the project, the age of the read it
        // served, and the pass it saved, so a reader can tell a quiet fleet from a broken one.
        log(`pass skipped: ${project.name} - nothing has written to it since the pass read it ${Math.round(unchanged.ageMs / 1000)}s ago`);
        // A SKIP IS NOT PERMISSION TO STOP LOOKING (queue row 1730). The signal above is a store-and-checkout pair, and
        // the turnover check's subject is neither: a worktree released (`git worktree remove`) or a branch deleted
        // writes nothing the signal reads, and its own ref read is cached for TURNOVER_REF_CACHE_MS, so the ONE pass
        // the removal moved was answered from the cache and every pass after it is skipped - a released container then
        // reads `live` for ever, which is the defect row 1478 exists to prevent. The check has its own clock
        // (`turnoverCheckSeconds`) and costs one ref read when it is due, so a skipped pass asks it and skips the rest.
        await this.checkTurnoverRefs(project);
        return;
      }
      // A PHASE BOUNDARY IS A CHUNK BOUNDARY (lib/boot-budget.js). Each phase below - the fetch, the meta walk, the
      // reconcile, the turnover reads, the rows - is a different kind of work, and the pass hands the loop back
      // between them whatever this slice has spent, so a project whose phases are each short still cannot hold the
      // loop across all of them. Cheap when nothing is waiting: one macrotask turn.
      await this.passBudget().take({ force: true });
      if (fetch) await this.maybeFetch(project, true);

      // A cached boot reads no rows for a project whose board already holds them: the tree cache seeded them, the
      // boot paints them, and the tick fills the backlog behind the page (live rows first). A project with no rows -
      // a new tree, a fresh state - keeps the normal read so the board cannot open empty. `bootMode: "full"` restores
      // the old read.
      const bootCached = boot && this.cfg.bootMode === "cached" && this.store.rowsFor(project.name).length > 0;
      const readRows = !bootCached && (rows || (boot && tier === "recent"));
      if (background && readRows && this.scanGate?.admit) {
        passAdmission = this.scanGate.admit(project.name, { heavy: true, cycle });
        if (!passAdmission.ok) {
          this.lastProjectPass.set(project.name, 0);
          return;
        }
      }
      // The pass's only network reads are the remote answers, and only the read block consumes them, so start
      // them here and they overlap the spawn-heavy meta walk instead of queueing their round trips behind it:
      // the first measured boot spent 22s under `remoteAnswers` across 17 recent projects, most of it a wait no
      // lane was doing anything else in (2026-11-13, 73.8s boot). The block awaits THIS promise, so the
      // answers, the rows built from them and the cadences derived from the rows are the ones the pass always
      // produced - only the network's overlap with the mapping is new. Started after the fetch step, so a fetch
      // pass still asks the remote after its fetch, as it always did. A pass that never reaches the block (an
      // exception) leaves the promise settling unawaited; the no-op catch keeps that path from an unhandled
      // rejection. Nothing is awaited early here - only started.
      let answerWarmup = null;
      if (readRows) {
        answerWarmup = this.remoteAnswers(project);
        answerWarmup.catch(() => {});
      }

      // Project meta and the worktree registry are the two spawn-heavy reads on this path, and both now run in a
      // pool worker: a `CreateProcess` blocks the loop that starts it, so leaving them here is what made /api/state
      // answer in seconds while the fleet was mapped. A scheduler built without a pool (a probe, a test) keeps the
      // in-process read, and a pool job that fails falls back to it rather than losing the project's pass.
      let mapped = null;
      const tMeta = Date.now();
      // A cached boot pays no meta on the critical path: the last full pass's remote tip and the rows the board
      // already holds are enough to open it, and one tick per project refreshes both behind the page (refreshBootMeta).
      // A project with no cached meta, or a cached tip older than bootMetaMaxAgeSeconds, keeps the full read — the
      // header must not guess, and an aged entry falls back exactly like a missing one.
      const cached = boot && this.cfg.bootMeta !== "full" ? this.store.projects?.get?.(project.name) : null;
      const maxAgeMs = Math.max(0, Number(this.cfg.bootMetaMaxAgeSeconds ?? 86400) || 0) * 1000;
      const cachedAt = cached?.metaAt ? Date.parse(cached.metaAt) : NaN;
      const cachedFresh = Number.isFinite(cachedAt) && (!maxAgeMs || Date.now() - cachedAt <= maxAgeMs);
      const useCached = Boolean(cached && cached.remoteRef && cached.remoteTip && cachedFresh);
      if (useCached) {
        mapped = {
          meta: {
            remoteRef: cached.remoteRef,
            hasRemote: cached.hasRemote,
            remoteTip: cached.remoteTip,
            remoteTipSubject: cached.remoteTipSubject,
            remoteTipDate: cached.remoteTipDate,
            localMain: cached.localMain,
            mainAhead: cached.mainAhead,
            mainBehind: cached.mainBehind,
          },
          trees: this.store.rowsFor(project.name).map((row) => ({ path: row.path, branch: row.branch })),
        };
        (this.metaStale ||= new Set()).add(project.name);
      } else {
        try {
          mapped = this.pool?.meta ? await this.pool.meta(project) : { meta: await projectMeta(project), trees: null };
        } catch (e) {
          log(`worktree meta for ${project.name} in the pool failed (${String((e && e.message) || e).slice(0, 90)}) — reading it here`);
          mapped = { meta: await projectMeta(project), trees: null };
        }
      }
      if (useCached) {
        this.store.patchProject(project.name, mapped.meta);
      } else {
        this.store.patchProject(project.name, { ...mapped.meta, metaAt: new Date().toISOString() });
        // Persist the meta through the tree cache so the next restart can take the cached path.
        this.onProjectMeta?.();
      }
      if (bootEntry) {
        bootEntry.metaMs = Date.now() - tMeta;
        bootReport.metaMs += bootEntry.metaMs;
      }

      // The coordination board lives at the checkout root, not per worktree, so its claim is a project-level
      // statement (per-worktree evidence is the session store and the declared dev port). NOT on the boot: the
      // read includes a whole process table (`tasklist`, lib/activity.js runningPids), which took 10.6s under the
      // boot's own load and held every project's pass behind it (measured 2026-11-23: 30.4s boot, board
      // 10,565ms). `boardPass` fills it straight after the boot pass, so the header's claim lands seconds later
      // instead of holding the first paint.
      if (!boot) {
        try {
          this.store.patchProject(project.name, { board: await projectBoardSummary(project.path) });
        } catch {
          /* board is optional */
        }
      }

      // Reconcile on EVERY full pass, not only on the slow discovery clock. `dropRow` is called by the paths the
      // panel itself drives (the ✕, a rename that moved the directory), so a worktree removed out-of-band — a
      // merge agent's `git worktree remove`, a worker cleaning up in its own shell — left its row in this Map for
      // the life of the process: on the board it read as a worktree with no branch and a verdict from days ago.
      // `git worktree list --porcelain` is git's own registry and the only authority, and it is the same call
      // discovery makes, so a pass that already reads it hands the answer over instead of paying for it twice.
      await this.passBudget().take({ force: true });
      const tReconcile = Date.now();
      const reconciled = await this.reconcile(project, mapped.trees);
      if (bootEntry) {
        bootEntry.reconcileMs = Date.now() - tReconcile;
        bootReport.reconcileMs += bootEntry.reconcileMs;
        bootEntry.trees = reconciled.listed || 0;
        bootReport.trees += bootEntry.trees;
      }
      if (!reconciled.ok) log(`worktree reconcile for ${project.name}: keeping rows (${reconciled.why})`);

      // THE TURNOVER REGISTRY, on the project's own clock. Nothing in the panel ever removed an entry whose branch was
      // deleted, so the list grew dead names (measured 2026-12-04: 85 of 203 entries resolved nowhere) and the cut and
      // the chip kept offering them. The read is one `for-each-ref` per project per `turnoverPruneSeconds` (300 by
      // default), it fails CLOSED (a failed read prunes nothing), and every drop is journalled by the writer. It runs
      // before the rows are read so this pass's chip already draws the pruned list.
      //
      // NOT ON THE BOOT (queue row 1246). The prune and the check below are two MAIN-THREAD git spawns per project,
      // and on this host a spawn holds the loop for 0.6-4.7 s under the endpoint filter (lib/project.js:89): on every
      // restart the guards are cold, so all 41 projects are due, both reads ran, and the boot pass paid the whole
      // fleet's worth of spawn blocks in the minute after the board opened (measured 06:21: 18 stalls totalling
      // 33.6 s, worst 3274 ms, with 34 requests waiting through them). Both are registry hygiene whose answer the
      // board does not paint, so they move to the project's ordinary pass, which the tick starts on its own cadence:
      // the chip can read stale for that long, and in exchange the minute after a restart is the board's. Not a
      // yield, a removal: a spawn cannot be chunked, only kept off the boot.
      if (!boot) {
        await this.passBudget().take({ force: true });
        await this.pruneProjectTurnover(project);
      }

      // THE TURNOVER CHECK, on its own shorter clock (queue row 1217). The prune above decides which NAMES stay in the
      // registry; this decides what the board may OFFER: every entry is resolved against the refs (or against the tip
      // lib/turnover-tips.js recorded for it), a renamed branch is followed and an absent one is reported with the sha
      // it used to carry. The two share one `for-each-ref` when they run in the same pass. It runs after the prune so
      // the list it resolves is the one the prune just kept, and before the rows are read for the same reason. Off the
      // boot, for the same spawn-blocking reason as the prune above.
      if (!boot) {
        await this.passBudget().take({ force: true });
        await this.checkTurnoverRefs(project);
      }

      // THE AUTOMATIC CLEANUP, a day long and OFF by default. Not on the boot: a plan reads every tree of the project
      // (status, rev-list, cherry, log), and the boot's job is to open the board. The pass journals "would remove N"
      // unless the reader set `autoCleanup: true`, in which case it applies the same plan removals-only.
      if (!boot) await this.autoCleanupProject(project);

      // `rows: false` is the boot pass in "visible" mode: it maps what exists (projects, worktrees, headers) and
      // leaves the per-row git reads to the page's first visibility report. Those rows still carry their last-known
      // values, and the ones on screen are read within a second of the page saying so. A RECENT project's rows are
      // read even then (`boot`): the board must open with the projects that matter read, not mapped and waiting for
      // a page that may never report them.
      if (readRows) {
        if (bootReport) bootReport.recentRead += 1;
        // A boot does NOT wait for the remote answers before reading its rows. `ls-remote` and the PR index are
        // the only network reads on this path, and a host that is slow or in backoff held them for 30-38s per
        // project (measured 2026-11-22: optym-transmission-multi remote 33.2s, sales-territory-poc 38.0s, their
        // rows 43.3s and 38.5s behind them). Nothing a row's first paint needs comes from the network: status,
        // branch and commit counts are local, and a fast put keeps the verdict the last full read classified
        // (lib/store.js putRow). The answers decorate these rows when they land - see the block after the read -
        // so a remote that is down costs the branch cell its link for a moment, not the board its first paint.
        //
        // A boot also reads at "fast" depth. The pass exists to open the board; verdict, cherry patch-ids and
        // diffstat are what a full scan classifies, and a row whose commit count moved is marked `verdictStale`
        // by putRow, which puts it on `midSeconds` and has `scanRow` escalate it to a full scan on its next tick.
        // The depth therefore costs the board nothing it does not catch up on within 90s.
        const depth = boot ? "fast" : "full";
        const answers = boot ? null : await answerWarmup;
        // THE ANSWERS ARE IN HAND ON A PERIODIC PASS, so a note a boot left while it could not wait is no longer true.
        if (!boot) this.clearRemotePending(project);
        await this.passBudget().take({ force: true });
        const tRows = Date.now();
        let read = 0;
        const scanned = [];
        const allRows = this.store.rowsFor(project.name);
        // A boot opens the board; the worktrees the reader is on are the ones it must read now. A project with
        // ninety worktrees does not get ninety reads before the first paint: the newest ten (bootRowsPerProject)
        // are read here, and `dueAfter` below leaves the rest due on the tick's cadence, where the same pool and
        // the same four-per-project gate read them behind the page instead of in front of it. Only a recent-tier
        // project is capped: an old repo's no-row pass exists to create ALL its rows, and the tick does not read
        // old-tier projects.
        let rowsToRead = allRows;
        let deferredRows = 0;
        if (boot && tier === "recent") {
          const cap = Math.max(0, Number(this.cfg.bootRowsPerProject ?? 10) || 0);
          if (cap > 0 && allRows.length > cap) {
            rowsToRead = [...allRows].sort(byRecencyNewestFirst).slice(0, cap);
            deferredRows = allRows.length - rowsToRead.length;
          }
        }
        if (deferredRows && bootReport) {
          bootReport.rowsDeferred = (bootReport.rowsDeferred || 0) + deferredRows;
          if (bootEntry) bootEntry.rowsDeferred = deferredRows;
        }
        // THE PROJECT'S SHARED ROW FACTS, ONCE (queue row 1288). Every row of this project needs two numbers that are
        // properties of its refs rather than of its working tree: the count against its base, and its commit's date.
        // Read per row they were a `rev-list` and a `log -1` each - two thirds of a fast scan's processes - so the
        // block reads them once for the project here and hands the answer to every row below. It is inside the row
        // phase's clock on purpose: this is the row read's own bill, and a batch that is not paid for by the rows it
        // serves is not a saving. Null (a pool with no `rowFacts`, a refusal, a failure, one row) means every row
        // reads its own git, exactly as before.
        const rowFacts = await this.rowFactsFor(project, rowsToRead);
        // A pass that populates the board (a background tick or the boot) is ONE heavy unit to the gate, but its rows
        // still ran all at once: seven trees of ai-development-factory at 6.2 s each saturated the loop on 2026-11-29
        // (the static bundle scan missed its 1.2 s deadline three times). Four rows PER PROJECT — the scan queue's
        // maxPerProject and this map — so a 55-row project costs ~8 s instead of 16, and the project lanes stay fast.
        const gated = background || boot;
        await mapLimit(rowsToRead, gated ? 4 : rowsToRead.length, async (r) => {
          // One row is one chunk: the scan itself awaits in the pool, and the store write that follows it takes the
          // pass's turn here, so a project's ten rows are ten chunks and never one hold.
          await this.passBudget().take();
          // THE PASS DOES NOT READ A ROW THE DUE CLOCK HAS JUST CLAIMED (KEY-741984). The claim is the pair's own record
          // - `lastFast`, written by `enqueueDue` at the instant it dispatches the row - and a pass used to read its
          // whole block without ever asking. A row claimed inside this second is being read right now (or was read in
          // this same second), so the pass's read would be a second git read of one row, for an answer already on its
          // way. The row is left to that read; a claim older than a second is a settled one and the pass reads it as it
          // always did. Nothing is lost by the skip: the row was read, and the next pass will read it again.
          // A PROMOTION IS EXEMPT FROM THAT CLAIM. `lastFast` cannot tell a read that is IN FLIGHT from one that has
          // just LANDED: `enqueueDue` writes it as it dispatches, every pass writes it after it reads a row, and
          // `promoteNow` stamps every row of the repo it just promoted. On the promotion path the claim it would
          // defer to was therefore written by a read that has already finished, and there is no other reader behind
          // it: an old repo's rows are refused by `enqueueDue` outright and `promoteNow` parks them again when the
          // probe finds it still old, so skipping here does not defer the read to the due clock, it CANCELS it - and
          // the section the reader just opened answers with rows no pass read. The exemption costs at most one
          // duplicate read of one repo's rows, on a click or a stat promotion; it never rides a refresh pass over
          // the fleet, which is the waste this guard exists to stop. (Telling a dispatch apart from a finished read
          // would need a second mark on the pair; this is the narrow half of that, and it keeps one book.)
          if (!promote && this.claimedThisSecond(project.name, r.path)) {
            this.stats.passHeld = (this.stats.passHeld || 0) + 1;
            return;
          }
          try {
            const merged = await this.scanOne(project, r.path, depth, answers?.heads, answers?.prs, answers?.upstreams, answers?.remoteRefs, {
              ...(boot ? { deferRemote: true } : {}),
              batch: rowFacts,
            });
            if (merged) scanned.push(merged);
            // Stamp the row as read. Without this the first tick after boot sees every row as
            // never-scanned and re-enqueues the whole fleet the pass just read -- a redundant
            // burst that leaves the board stale exactly when it finally came up.
            this.lastFast.set(`${project.name}::${r.path}`, Date.now());
            this.stats.rowScans += 1;
            read += 1;
          } catch (e) {
            // A deferred scan is not a failed read: park it for a short backoff. Do not
            // stamp lastFast (it was never read) and do not write an ERROR verdict.
            if (e && e.code === "SCAN_QUEUE_DEFERRED") {
              this.deferRow(project.name, r.path, Date.now(), e.retryMs, { touch: !e.yielded });
              return;
            }
            this.store.markError(project.name, r.path, e);
          }
        });
        // Hand the page a partial board as soon as this boot project has rows: the server's one early snapshot,
        // instead of silence until the full pass ends (2026-11-30 trace: the page was idle 89 % of the 37 s boot).
        if (boot && read > 0) this.onBootSlice?.();
        if (bootReport) {
          bootReport.rowsScanned += read;
          bootReport.rowsMs += Date.now() - tRows;
          if (bootEntry) {
            bootEntry.rowsMs = Date.now() - tRows;
            bootEntry.rows = read;
          }
        }
        // THE BOARD DRAWS, THE ANSWER FOLLOWS (queue row 1283). The rows above were read with whatever the remote had
        // said and never waited for it; a row whose answers were still out carries `remotePending` and its branch cell
        // says which read is running, on which host, under which ceiling - so the first paint is honest AND complete.
        // The answers decorate those rows when they land, and the project's note leaves with them. Nothing here is
        // awaited: a project whose remote is slow or held costs its own branch cell a moment, never the board its first
        // paint, and a project whose remote answered quickly decorates on its own promise, not behind a slow one.
        //
        // `remoteMs` in the boot report is the answers' own duration, recorded only while the report is still open, so
        // a boot that no longer waits cannot report a wait it did not do.
        if (boot && answerWarmup) {
          const pendingRows = scanned.filter((row) => row && row.remotePending === true).length;
          if (pendingRows) {
            if (bootEntry) bootEntry.remotePending = pendingRows;
            this.noteRemotePending(project);
          }
          const tAnswers = Date.now();
          void answerWarmup
            .then(async (a) => {
              await this.decorateReadRows(project, scanned, a);
              this.clearRemotePending(project);
              if (bootReport && this.bootReport === bootReport) {
                bootReport.remoteAnswers += 1;
                bootReport.remoteAnswerMs += Date.now() - tAnswers;
                if (bootEntry) {
                  bootEntry.remoteMs = Date.now() - tAnswers;
                  bootEntry.remoteLanded = true;
                }
              }
            })
            .catch((e) => {
              // The answer never came (a timeout the read recorded, a host on its hold). The note is now WRONG - the
              // panel is not waiting on this project any more - and the branch cell keeps the record's own sentence.
              this.clearRemotePending(project);
              log(`remote answers for ${project.name} did not decorate its rows (${String((e && e.message) || e).slice(0, 90)})`);
            });
        }
        // The pass read every row within the same few seconds, which would put a tier back in lockstep;
        // hand each one its own slot now that the verdicts (and so the cadences) are in.
        this.dueAfter(project.name, this.store.rowsFor(project.name));
        // The boot's deferred rows are due on the tick's cadence, but the tick pulls everything due at once: 218 rows
        // in the first seconds filled the pool behind the boot (15 s queue waits, 12.8 s scans). Give them their own
        // slots over bootBacklogSeconds so the page keeps the loop first; the traffic gate still yields each scan.
        if (deferredRows && boot) {
          const backlog = Math.max(0, Number(this.cfg.bootBacklogSeconds ?? 120) || 0);
          if (backlog) this.spreadDeferredRows(project.name, allRows, rowsToRead, backlog);
        }
        // THE SCAN STAMP. A pass that READ this project's rows is the project's own scan: /api/state carries it, and
        // the freshness floor compares against it. A map-only pass leaves it alone on purpose — otherwise a boot in
        // visible mode would stamp a project it never read.
        this.store.patchProject(project.name, { lastScanAt: new Date().toISOString() });
        // THE SIGNAL THIS PASS READ AT (queue row 1713). Recorded only by a pass that read the rows, and only when the
        // read succeeded: it is the answer a LATER pass compares against to decide the project needs no pass at all.
        // The value is the one taken BEFORE this pass read anything, which is the conservative direction - a write
        // during the pass moves the signal again, so the next pass finds a difference and runs.
        if (signal) this.lastPassRead.set(project.name, { at: Date.now(), signal });
      } else if (bootCached) {
        // The rows are already on the board (the tree cache seeded them). The tick reads them over the backlog; the
        // boot's own critical path stays mapping, the cached meta and the first paint.
        const allRows = this.store.rowsFor(project.name);
        if (allRows.length) {
          if (bootReport) {
            bootReport.rowsDeferred = (bootReport.rowsDeferred || 0) + allRows.length;
            if (bootEntry) bootEntry.rowsDeferred = allRows.length;
          }
          const backlog = Math.max(0, Number(this.cfg.bootBacklogSeconds ?? 120) || 0);
          if (backlog) this.spreadDeferredRows(project.name, allRows, [], backlog);
        }
        // THE CACHED BOOT IS THIS PROJECT'S BOOT SCAN. The tree cache seeded its rows and the backlog above is what
        // reads them, so stamping lastScanAt here is what keeps the tick's freshness floor (projectScanDue) from
        // firing a full re-read of every recent repo in the seconds right after boot — the burst that made a restart
        // feel slow. The floor still runs on its own cadence (projectStaleSeconds) once the backlog has had the rows.
        this.store.patchProject(project.name, { lastScanAt: new Date().toISOString() });
      }
      this.stats.fullPasses += 1;
      this.stats.lastFullMs = Date.now() - t0;
      this.stats.lastFullAt = new Date().toISOString();
      // THE PASS ITSELF IN THE LEDGER (queue row 1713). A pass spans many awaits, so no `measure` call can hold it -
      // `note` is the documented shape for exactly that (lib/sync-timing.js): the caller times it and hands the
      // milliseconds in, and the ledger keeps the distribution. Diagnostics then carries how long the panel's passes
      // take, with the sample count, without a probe; the phase the hold finder can credit is `activity full scan`,
      // written per row apply in lib/scheduler-lifecycle.js.
      this.syncTiming?.note?.("activity full scan (pass)", Date.now() - t0);
    } catch (e) {
      this.store.patchProject(project.name, { error: String((e && e.message) || e) });
    } finally {
      this.scanGate?.finish?.(passAdmission);
      this.projectRunning.delete(project.name);
      if (bootEntry) bootEntry.ms = Date.now() - t0;
    }
  }

  // A cached boot leaves the header's remote tip as old as the last pass. Refresh one stale project's meta per tick
  // (the pool reserves the meta slot), so the boot pays no meta on its critical path and the header catches up in
  // the minutes after the page opens. The rows are left to their own cadence.
  async refreshBootMeta() {
    if (!this.metaStale || !this.metaStale.size || this.metaRefreshBusy) return;
    const name = this.metaStale.values().next().value;
    const project = (this.getProjects ? this.getProjects() : this.registry?.projects || []).find((p) => p.name === name);
    if (!project) {
      this.metaStale.delete(name);
      return;
    }
    this.metaRefreshBusy = true;
    try {
      const mapped = this.pool?.meta ? await this.pool.meta(project) : { meta: await projectMeta(project), trees: null };
      this.store.patchProject(project.name, { ...mapped.meta, metaAt: new Date().toISOString() });
      this.onProjectMeta?.();
      await this.reconcile(project, mapped.trees);
      this.metaStale.delete(name);
    } catch (e) {
      log(`cached meta refresh for ${project.name} failed (${String((e && e.message) || e).slice(0, 90)})`);
      // Drop it: a failed refresh must not hold every other header behind itself. The next full pass (or boot) retries.
      this.metaStale.delete(name);
    } finally {
      this.metaRefreshBusy = false;
    }
  }

  // THE PROJECT'S OWN SENTENCE WHILE A REMOTE READ IS OUT (queue row 1283): the boot draws this project's rows from
  // the store and does not wait for the network, so the project record says what it is waiting for instead of leaving
  // the reader to guess from a branch cell. Cleared when the answers land, when the read fails, and by the next
  // periodic pass that has the answers in hand.
  noteRemotePending(project) {
    const note = this.remotePendingSentence(project);
    if (this.store.projects.get(project.name)?.remoteNote === note) return;
    this.store.patchProject(project.name, { remoteNote: note });
  }

  clearRemotePending(project) {
    if (!this.store.projects.get(project.name)?.remoteNote) return;
    this.store.patchProject(project.name, { remoteNote: null });
  }

  // Boot-deferred rows: one slot each over the backlog window instead of all due on the first tick. `lastFast` is
  // set so `enqueueDue`'s cadence gate sees each row due at its own offset; `nextReadAt` carries the same moment to
  // the page. The read rows keep the slots `dueAfter` gave them.
  spreadDeferredRows(projectName, allRows, readRows, seconds) {
    const read = new Set(readRows.map((row) => row.path));
    const deferred = allRows
      .filter((row) => !read.has(row.path))
      // Live rows first: the page is watching those trees. The rest follow by the newest signal.
      .sort((a, b) => Number(Boolean(b.live)) - Number(Boolean(a.live)) || byRecencyNewestFirst(a, b));
    if (!deferred.length) return;
    const now = Date.now();
    const gap = Math.max(1, Math.floor((Math.max(1, Number(seconds) || 1) * 1000) / deferred.length));
    deferred.forEach((row, index) => {
      const key = `${projectName}::${row.path}`;
      const offset = (index + 1) * gap;
      this.lastFast.set(key, now - this.intervalFor(row) * 1000 + offset);
      const nextReadAt = new Date(now + offset).toISOString();
      if (row.nextReadAt !== nextReadAt) this.store.touch(projectName, row.path, { nextReadAt });
    });
  }

  async fullPass({ fetch = false, rows = true, boot = false } = {}) {
    // Bounded parallelism, not a serial await: 94 projects at ~5s each is an eight-minute boot when
    // done one at a time, and that whole window is the board showing stale rows. Wider than this
    // and boot competes with the row scans for git.
    const projects = this.getProjects();
    const span = Math.max(1000, this.cfg.slowSeconds * 1000);
    const seedNow = Date.now();
    for (const project of projects) {
      if (!this.lastProjectPass.has(project.name)) {
        this.lastProjectPass.set(project.name, seedNow - Math.floor(Math.random() * span));
      }
    }
    // The boot used to walk two projects at a time to bound the burst; the row bound above is global now, so the
    // project lanes stay fast (their meta/reconcile work is light) and the 37 s boot shrinks with the row bound.
    const width = Math.max(1, Math.min(Number(this.cfg.threads) || 4, 8));
    let next = 0;
    const lane = async () => {
      while (next < projects.length) {
        const project = projects[next++];
        try {
          await this.fullPassProject(project, { fetch, rows, boot });
        } catch (err) {
          log(`full pass failed for ${project.name}: ${(err && err.message) || err}`);
        }
        // One project's pass still starts several child processes; give a pending HTTP
        // request a macrotask turn before the next project's spawn burst begins. Forced, because a project boundary is
        // a chunk boundary whatever this slice has spent: two short projects must not share one turn.
        await this.passBudget().take({ force: true });
      }
    };
    await Promise.all(Array.from({ length: width }, lane));
    // Every project's tree list has now been enumerated by this pass, whatever each row's own read answered. The page
    // reads this as "a scan has completed", which is the only thing that may move a card to the unattached list.
    this.markScanComplete({ pass: "full", projects: projects.length });
  }

  // Make the store's rows match git's own registry, both ways, from ONE `git worktree list --porcelain`.
  //
  //   - a worktree git lists and the store does not know is ADDED, so a tree cut out-of-band shows up on the pass
  //     after it appears rather than on the slow discovery clock;
  //   - a row whose path git does not list is DROPPED, through store.dropRow, which emits the same `type:"drop"`
  //     event the client already handles — the row leaves every open board without a full re-read.
  //
  // A row is only ever re-added from a listing read NOW. Nothing here consults a cached path list (this.misses,
  // lastFast, or the discovery cache): a deleted tree that a stale list still mentions would otherwise come back
  // as a branchless row, which is the ghost this replaces.
  //
  // A listing that FAILED, or came back empty while rows exist, is not evidence that trees are gone: every row is
  // kept and the project's note says why. A listing that SUCCEEDED without a path is evidence — but a row whose
  // folder still has a `.git` entry keeps the two-pass rule, because that is the shape a git hiccup takes; a row
  // whose folder is gone, or is there with no `.git` any more, goes on the first pass (that is what a failed
  // delete leaves behind, and waiting out a second pass is what kept its ghost on the board).
  //
  // The ONE row a successful listing does not drop is the row an agent is standing on: a tree that vanished from disk
  // with a card filed under it is marked STALE (last seen at, path) and kept for the retention window, because a card
  // belongs to the tree it named and never to the unattached list on the strength of a folder that moved.

  // ONE PROJECT'S TURNOVER PRUNE, age-guarded. `this.pruneTurnover(project)` is server.js's adapter over
  // lib/turnover-prune.js: it reads the refs and writes through `setProjectTurnover`, the one writer of the registry.
  // A project that names no turnover branch costs no git process and no log line; a project asked less than
  // `turnoverPruneSeconds` ago is skipped, so a fast cadence cannot turn the guard into a spawn per pass. The stamp is
  // taken BEFORE the read, because a slow or unreachable repository must not stack a second prune behind the first.
  async pruneProjectTurnover(project) {
    if (!project || typeof this.pruneTurnover !== "function") return null;
    if (!turnoverBranchesOf(project).length) return null;
    const every = Math.max(60, Number(this.cfg?.turnoverPruneSeconds ?? 300) || 300) * 1000;
    const now = Date.now();
    const last = this.turnoverPruneAt.get(project.name) || 0;
    if (last && now - last < every) return null;
    this.turnoverPruneAt.set(project.name, now);
    let out = null;
    try {
      out = await this.pruneTurnover(project);
    } catch (err) {
      log(`turnover prune for ${project.name} failed: ${String((err && err.message) || err).slice(0, 140)}`);
      return null;
    }
    if (out && out.ok === false) log(`turnover prune for ${project.name} did nothing this pass: ${String(out.why || "").slice(0, 160)}`);
    return out;
  }

  // ONE PROJECT'S TURNOVER CHECK, age-guarded the way the prune is but on a shorter clock. `this.checkTurnover(project)`
  // is server.js's adapter over lib/turnover-ref.js: it resolves every entry the project names and stamps the answer
  // the snapshot presents. A project that names no branch costs nothing; a project asked less than
  // `turnoverCheckSeconds` (30 by default) ago is skipped. The stamp is taken BEFORE the read, because a slow or
  // unreachable repository must not stack a second check behind the first.
  async checkTurnoverRefs(project) {
    if (!project || typeof this.checkTurnover !== "function") return null;
    // A PROJECT THAT NAMES NO BRANCH STILL GETS ONE READ (queue row 1783). The card's chip prints how many local heads
    // have no worktree, and this check derives that split from the refs it reads (server.js `checkTurnoverRefs` stamps
    // it as `turnoverRef.split`). So the guard is "names nothing AND has never been stamped": the first pass pays the
    // one ref read, and the stamp it leaves is what the next pass finds. A project that names nothing therefore costs
    // one spawn after a restart, not one per clock tick - which is what this guard was written for.
    if (!turnoverBranchesOf(project).length && project?.turnoverRef?.split) return null;
    const every = Math.max(10, Number(this.cfg?.turnoverCheckSeconds ?? 30) || 30) * 1000;
    const now = Date.now();
    const last = this.turnoverCheckAt.get(project.name) || 0;
    if (last && now - last < every) return null;
    this.turnoverCheckAt.set(project.name, now);
    let out = null;
    try {
      out = await this.checkTurnover(project);
    } catch (err) {
      log(`turnover check for ${project.name} failed: ${String((err && err.message) || err).slice(0, 140)}`);
      return null;
    }
    if (out && out.ok === false) log(`turnover check for ${project.name} did nothing this pass: ${String(out.why || "").slice(0, 160)}`);
    return out;
  }

  // ONE PROJECT'S AUTOMATIC CLEANUP PASS, age-guarded the way the turnover prune is. `this.autoCleanup(project)` is
  // server.js's adapter over lib/cleanup-run.js: it computes the landed+old plan and either applies it removals-only
  // or journals "would remove N" and acts on nothing. The stamp is PERSISTED (state/auto-cleanup.json), so a restart
  // cannot re-run a day's pass; it is taken BEFORE the read, because a slow repository must not stack a second pass
  // behind the first, and it is also kept in memory so a state directory that cannot be written is not re-asked on
  // every tick.
  async autoCleanupProject(project) {
    if (!project || typeof this.autoCleanup !== "function") return null;
    const every = autoCleanupSecondsFrom(this.cfg?.autoCleanupSeconds);
    const file = this.autoCleanupFile || "";
    if (file && !this.autoCleanupStamps) this.autoCleanupStamps = readAutoCleanupStamps(file);
    const persisted = file ? Date.parse(this.autoCleanupStamps?.[project.name] || "") || 0 : 0;
    const lastAt = Math.max(persisted, this.autoCleanupAt.get(project.name) || 0);
    if (!autoCleanupDue({ lastAt, now: Date.now(), everySeconds: every })) return null;
    const at = new Date().toISOString();
    this.autoCleanupAt.set(project.name, Date.now());
    if (file) {
      try {
        this.autoCleanupStamps = writeAutoCleanupStamp(file, project.name, at);
      } catch (e) {
        log(`automatic cleanup: could not stamp ${project.name} (${String((e && e.message) || e).slice(0, 120)}) - the in-memory stamp keeps it to once a day`);
      }
    }
    let out = null;
    try {
      out = await this.autoCleanup(project);
    } catch (err) {
      log(`automatic cleanup for ${project.name} failed: ${String((err && err.message) || err).slice(0, 140)}`);
      return null;
    }
    if (out && out.ok === false) log(`automatic cleanup for ${project.name} did nothing this pass: ${String(out.why || "").slice(0, 160)}`);
    return out;
  }

  // THE LISTING THE RECONCILE CONSUMES, OFF THE LOOP. `git worktree list --porcelain` is the one git read the
  // reconcile makes on its own, and a `CreateProcess` blocks the loop that starts it (0.6-4.7 s under this machine's
  // endpoint filter, lib/project.js). The pool already runs the project's meta AND its worktree list in one worker
  // (lib/pool.js `meta`), and a pass that got that answer hands it to `reconcile` as `prelisted`; this is the path for
  // every caller with no list - a meta job that failed and fell back, `refreshBootMeta`, a reconcile driven on its own.
  // One reserved slot per project, the meta's own admission; a refused or retired job falls back to the injected reader
  // rather than leaving the board on a listing it does not have (that fallback is the only path that still spawns on
  // the loop, and it is the pool's own refusal, not the normal shape).
  async listTrees(project) {
    if (this.pool?.list) {
      try {
        const got = await this.pool.list(project);
        const trees = Array.isArray(got) ? got : got?.trees;
        if (Array.isArray(trees)) return trees;
      } catch {
        /* a refused or retired job: read here rather than keep rows on a listing we do not have */
      }
    }
    return this.listWorktrees(project.path);
  }

  async reconcile(project, prelisted = null) {
    let listed = null;
    try {
      // The pool's meta job already asked git for this list; a second `worktree list` for the same pass is a
      // spawn this pass does not need. A caller with no list (or a test's injected reader) reads it here - in a
      // worker when there is a pool (`listTrees`), on this thread only when the pool refused the job.
      listed = prelisted || (await this.listTrees(project));
    } catch (e) {
      const why = `worktree list failed (${String((e && e.message) || e).slice(0, 90)})`;
      this.store.patchProject(project.name, { discoveryNote: `${why} — keeping rows` });
      return { ok: false, why, listed: 0, added: 0, dropped: 0 };
    }
    // `git worktree list` answers for the REPOSITORY, not for this project: every tree cut from the same repo is in
    // that answer wherever it sits on disk (a lander's comparison trees under a scratch folder are worktrees of this
    // repo exactly as `.worktrees/…` is). The board draws the trees this project OWNS — its own checkout and the
    // worktrees inside it — and nothing else. EXCLUDED, not drawn-and-marked: a row is what the merge, rename and
    // delete controls hang off, what `safe to remove` counts and what the header's UNMERGED arithmetic runs over, so
    // a row for a tree outside the project is a row whose every control is refused or wrong. The count rides on the
    // project record (`outsideTrees`, in /api/state) and is logged when it changes, so the exclusion is inspectable
    // rather than silent.
    const { kept, outside } = projectWorktrees(project.path, Array.isArray(listed) ? listed : []);
    const trees = kept.filter((w) => w && w.path);
    const wts = trees.map((w) => w.path);
    const outsideBefore = Number(this.store.projects.get(project.name)?.outsideTrees) || 0;
    if (outside.length !== outsideBefore) {
      log(
        outside.length
          ? `${project.name}: ${outside.length} worktree(s) of this repository sit outside ${project.path} — not boarded: ${outside.map((w) => w.path).join(", ")}`
          : `${project.name}: no worktrees outside ${project.path} any more`,
      );
    }

    const held = this.store.rowsFor(project.name).length;
    if (!wts.length && held) {
      const why = `worktree list came back empty — keeping ${held} row(s)`;
      this.store.patchProject(project.name, { discoveryNote: why });
      return { ok: false, why, listed: 0, added: 0, dropped: 0 };
    }

    const live = new Set(wts.map(norm));
    let added = 0;
    // One pass over the rows builds the membership set the loop asked per tree before (`rowsFor().some()` per
    // tree was the same scan repeated for every worktree).
    const have = new Set(this.store.rowsFor(project.name).map((r) => norm(r.path)));
    // THE NAMING RECORD AND THE ROW, ONE TURN PER TREE. Every tree this pass enumerated is named before its own row
    // is written - the naming record for a tree the panel has never seen is written here (server.js seeds it under
    // the name it was found with), so a tree that predates the ledger cannot reach the automatic rename as "unnamed".
    // The turn between them was a second queue round trip per tree for a store write of a few hundred bytes: on a
    // boot that boards four hundred trees with a page connected, that was four hundred extra turns, and each turn is
    // a chance for whatever holds the loop to be waited on again. The budget still says when the loop is owed a turn,
    // and the work between two turns here stays a store write and a naming record.
    //
    // Boarding a fleet this size is hundreds of rows of synchronous bookkeeping - the log line, the store write,
    // its change detection - and a boot does it for the whole fleet at once: the 2026-11-13 21:04 boot (threads
    // 4) read as three loop-pauses (1.6s, 1.2s, 4.7s), each sitting exactly on the biggest projects' first
    // boarding. Yield on a time budget so a burst can never hold the timer: ~100ms of work, then one turn.
    //
    // The budget is the PASS's own (lib/boot-budget.js), not a clock local to this loop: a waiting request gets a
    // turn between trees even inside the window, and a boot reports every turn it took here as `boot.slices`.
    const keepLoop = () => this.passBudget().take();
    // Every entry the listing carried is named, outside trees included - that is what the hook did when the naming
    // loop was its own pass over `listed` - and only a tree this project owns is boarded.
    const keptKeys = new Set(wts.map(norm));
    for (const w of Array.isArray(listed) ? listed : []) {
      if (!w || !w.path) continue;
      await keepLoop();
      try {
        this.onWorktreeSeen?.(project, w);
      } catch (err) {
        log(`naming hook failed for ${project.name}: ${String((err && err.message) || err)}`);
      }
      if (!keptKeys.has(norm(w.path))) continue;
      if (have.has(norm(w.path))) continue;
      log(`new worktree detected: ${w.path}`);
      // THE BRANCH THE LISTING ALREADY NAMES. This placeholder row is on the board before its own scan runs, and the
      // delete route's lock guard reads `row.branch` to ask whether the branch is locked. A placeholder without it
      // answered the lock question with null, and a tree cut on a locked branch after the lock could be deleted
      // (test/worktree-lifecycle.test.js's branch-scope case). `git worktree list` named the branch in the same read
      // that found the tree, so there is nothing to wait for.
      this.store.putRow(project.name, { path: w.path.replace(/\\/g, "/"), name: w.path.split(/[\\/]/).pop(), branch: w.branch || null, verdict: "…" }, "fast", { force: true });
      added += 1;
    }

    let dropped = 0;
    let seenRows = 0;
    for (const r of this.store.rowsFor(project.name)) {
      const key = `${project.name}::${r.path}`;
      if (live.has(norm(r.path))) {
        // A live row is a set lookup and at most one Map delete, so it is not worth a queue round trip each: one turn
        // per RECONCILE_ROWS_PER_TURN of them keeps the pass chunked without paying a turn per row. A row the listing
        // did not carry is the expensive half (two `stat` calls and the drop bookkeeping) and takes its turn first.
        this.misses.delete(key);
        if ((seenRows += 1) % RECONCILE_ROWS_PER_TURN !== 0) continue;
        await keepLoop();
        continue;
      }
      await keepLoop();
      // A row whose path is outside the project root is not this project's tree at all. git answered a successful
      // listing and the row is not in the set the board draws, so it needs neither a second opinion nor the two-pass
      // grace: that grace is for a git hiccup about a tree the project still owns. Dropped on the FIRST pass, which
      // is what takes the trees an earlier build boarded off the page in one discovery instead of two.
      const outsideRow = !isInsideProject(project.path, r.path);
      const onDisk = await stat(r.path).then(() => true).catch(() => false);
      const isTree = onDisk && (await stat(path.join(r.path, ".git")).then(() => true).catch(() => false));
      const gone = !isTree;
      // A CACHED row is the row the first paint was drawn from, and one listing is not a reason to take an agent's
      // tree away from it: the only things that end a cached row are its own successful read (which replaces it in
      // place, same key) or the disk, which renders it stale below. Nothing here runs before the row was ever read.
      if (r.cached) {
        if (gone && !outsideRow) {
          log(`cached worktree vanished before its first read - stale, not unattached: ${r.path}`);
          this.store.markStale(project.name, r.path, {
            reason: onDisk ? "the folder is no longer a worktree" : "the folder is gone from disk",
            lastSeenAt: r.cachedAt || r.scannedAt || null,
          });
        }
        continue;
      }
      // A row already STALE keeps its reason for the retention window (lib/tree-cache.js), then leaves. It is not
      // re-tested against the listing's misses: the tree is gone and the row says so, and a tree that comes back is
      // cleared by its own successful scan rather than by a discovery pass.
      if (r.stale) {
        const seen = Date.parse(r.stale.lastSeenAt || "") || 0;
        if (gone && !outsideRow && (!seen || Date.now() - seen > TREE_CACHE_STALE_KEEP_MS)) {
          log(`worktree stale past its keep window (${r.stale.reason}): ${r.path}`);
          this.store.dropRow(project.name, r.path);
          dropped += 1;
        }
        continue;
      }
      const n = gone || outsideRow ? 2 : (this.misses.get(key) || 0) + 1;
      this.misses.set(key, n);
      if (n >= 2) {
        // An agent still owns this tree. A tree that vanished from disk while its agent is on the board is kept as
        // STALE - last seen at, path - so the card stays under its row with the reason instead of jumping to the
        // unattached list. This is the tree cache's rule applied to a live board, and it is why the row is not
        // dropped on the same pass that noticed the folder was gone.
        const agents = this.agentCountFor(r.path);
        if (gone && !outsideRow && agents > 0) {
          log(`worktree gone, kept stale for ${agents} agent(s): ${r.path}`);
          this.store.markStale(project.name, r.path, {
            reason: onDisk ? "the folder is no longer a worktree" : "the folder is gone from disk",
            lastSeenAt: r.scannedAt || null,
          });
          this.misses.delete(key);
          continue;
        }
        log(
          `worktree gone (${outsideRow ? `its path is outside ${project.path}` : gone ? (onDisk ? "its folder is no longer a worktree" : "its folder is gone") : `absent from ${n} consecutive listings`}): ${r.path}`,
        );
        this.misses.delete(key);
        this.lastFast.delete(key);
        this.store.dropRow(project.name, r.path);
        dropped += 1;
      } else {
        log(`worktree not listed this pass (1/2) — keeping: ${r.path}`);
      }
    }
    this.store.patchProject(project.name, { discoveryNote: null, outsideTrees: outside.length });
    return { ok: true, why: "", listed: wts.length, added, dropped };
  }
}
