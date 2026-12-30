// THE JOB STORE'S WRITE HALF: the debounced snapshot, the fields it keeps, and the queued atomic write.
//
// Cut out of lib/jobs.js (row 644; the J2 seam named in docs/reports/jobs-tree-record-cut-2026-11-28.html) so the
// code that WRITES the store lands in a file of its own. The three blocks below are verbatim from lib/jobs.js at
// f7432d4c: the writer block (lines 128-184), KEEP_JOBS (line 211) and schedulePersist (lines 1500-1595).
// lib/jobs.js extends this class, so no caller changed and no `this.` was rewritten.
//
// WHY THIS HALF, AND WHY IT IS THE SMALLEST THAT COULD MOVE PURELY. J2 as a whole is 233 lines (load,
// schedulePersist, revive) and cannot be a pure move: `load()` writes the module-level `lineSeq` binding that
// `push()` and `revive()` also write, and an ESM import cannot be assigned. The write half has no such binding:
// everything it reads is `this.storePath`, `this.jobs`, `this.persistTimer`, KEEP_JOBS and writeFileQueued, all of
// which travel with it or are fields. So the writer moves and the restore half (load, revive) stays behind, still
// blocked on lineSeq.
//
// Single inheritance is the only kind JavaScript has: Jobs extends this class, and this class extends
// JobsTreeRecord so the three tree-record methods cut in J3 stay on the chain. Persistence does not call the tree
// record; the base is the chain, not a dependency of this code.
//
// THE DEBOUNCE IS HONEST NOW (queue row 1259). The 700 ms timer below was armed with no unref and nothing flushed on
// the way out, so a panel that left inside the window dropped whatever the store had accepted and nothing said so.
// The row's measurement found it at test teardown: every store that armed a write ended with a timer and a queued
// write pending. Three parts fix it, and the rule they satisfy is one sentence - no write the store accepted may be
// dropped because the process ended inside the debounce window:
//
//   1. THE TIMER IS UNREF'D. An armed write is never a reason for a process to stay alive, so a process with nothing
//      else to do exits at once instead of waiting the window out.
//   2. THE STORE KEEPS A RECORD OF THE WRITE IT IS HOLDING (`pendingPersist`, served by `persistState()`). A pending
//      write is a fact the store publishes - what snapshot is owed and since when - instead of a closure nobody can
//      see into, and the panel serves it on GET /api/stats as `jobs.persist`.
//   3. THE FLUSH IS SYNCHRONOUS ON EVERY PATH THAT ENDS THE PROCESS: `close()` from the panel's own shutdown, which
//      is where SIGINT and SIGTERM land, and a `process.once("exit")` hook this module installs for every ending
//      that never reaches it (a route's process.exit, a thrown boot, a signal the OS delivers with no listener -
//      Windows terminates the process for every signal, so there is nothing there to catch). The flush writes when a
//      debounce is armed OR a queued write is still in flight, records the act in the store's own file as
//      `flushed: {at, reason, jobs, mode}` and logs one line, so a clean shutdown SAYS that it flushed.
//
// WHY THE DEBOUNCE IS STILL A DEBOUNCE: the queued writer exists because a synchronous 1 MB write blocks every
// request that lands while it runs (see the note above `writeChains`). The window keeps those writes rare, the unref
// keeps the window harmless, and the one synchronous write is taken when nothing is waiting to be served.


import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { open, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { JobsTreeRecord } from "./tree-record.js";

// One writer per file, off the event loop. A synchronous 1 MB write blocks every request that lands while
// it runs - and this machine's endpoint filter makes each write slower still - so the panel's own
// persistence is queued instead: calls for one path chain behind each other (the newest snapshot always
// lands last), and a failure is swallowed, exactly as the synchronous call sites swallowed theirs.
// Persistence here is a convenience, never load-bearing: see each call site's own comment.
const writeChains = new Map(); // file -> tail promise
let tmpSeq = 0;
// A reader can land in the middle of a write. A plain writeFile truncates the target and then fills it,
// so jobs.json was readable at exactly 1,048,576 bytes with its JSON cut mid-string, then at 0 bytes,
// then at 524,288 bytes, all inside one minute: any reader or restart inside that window got a fragment.
// So the payload goes to a temp file BESIDE the target, is flushed and fsynced, and is then renamed over
// it. A rename within one directory is atomic, so a reader sees the whole old file or the whole new one.
// Growth stays bounded by the count the caller keeps (KEEP_JOBS), never by a byte cap: a byte cap would
// silently drop the newest turn's tail instead of old conversations.
const RENAME_RETRY_MS = [0, 5, 15, 40, 100];
const RETRYABLE_RENAME = new Set(["EPERM", "EACCES", "EBUSY"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function atomicWrite(file, data, seq = 0) {
  // Same directory, so the rename is a move on one volume. The pid and a counter keep two writers (and a
  // temp file left by a crash) from claiming one name.
  const tmp = `${file}.${process.pid}-${(tmpSeq += 1)}.tmp`;
  let handle = null;
  let renamed = false;
  try {
    handle = await open(tmp, "w");
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = null;
    // Windows refuses a rename onto a target another process holds open without FILE_SHARE_DELETE (a
    // scanner, a copy, an editor) with EPERM or EBUSY rather than waiting. The window is milliseconds, so
    // the retry is what makes the swap reliable there; nothing else about the sequence changes.
    // A newer write has already reached the target: this snapshot is stale, so its rename is the one thing not done.
    // `renamed` stays false, which is what makes the finally below clear this write's own temp file.
    if ((landedSeq.get(file) || 0) > seq) return;
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(tmp, file);
        landedSeq.set(file, Math.max(landedSeq.get(file) || 0, seq));
        renamed = true;
        return;
      } catch (err) {
        if (attempt >= RENAME_RETRY_MS.length - 1 || !RETRYABLE_RENAME.has(err && err.code)) throw err;
        await sleep(RENAME_RETRY_MS[attempt + 1]);
      }
    }
  } finally {
    if (handle) await handle.close().catch(() => {});
    // A write that did not reach the rename leaves only its own temp file; the target is untouched, so the
    // reader keeps the last good store. Clear the temp file rather than letting it accumulate.
    if (!renamed) await unlink(tmp).catch(() => {});
  }
}
// WHICH WRITE IS NEWEST FOR A FILE (queue row 1259). The queued writer keeps two ASYNC writes in order by chaining
// them, but the synchronous flush writes outside that chain: a shutdown can land the newest snapshot while an older
// queued write is still waiting to rename itself over the target. Without an order the older snapshot would win the
// race and the write the store accepted last would be gone. Every write takes a number when it is taken, and a write
// that finds a HIGHER number already at the target drops its own rename: its bytes are a snapshot the newer one has
// moved past.
let writeSeq = 0;
const landedSeq = new Map(); // file -> number of the newest write that reached the target
const nextWriteSeq = () => (writeSeq += 1);
export function writeFileQueued(file, data) {
  const seq = nextWriteSeq();
  const tail = (writeChains.get(file) || Promise.resolve())
    .catch(() => {})
    .then(() => atomicWrite(file, data, seq))
    .catch(() => {});
  writeChains.set(file, tail);
  return tail;
}

export const KEEP_JOBS = 80; // persisted conversations, newest first

// THE SYNCHRONOUS HALF, FOR AN ENDING PROCESS. Same temp file beside the target, same fsync, same rename over it, so
// a reader sees the whole old store or the whole new one and never a truncated one. Nothing here awaits a tick: the
// process is on its way out and the exit event allows no asynchronous work. The rename retries are immediate rather
// than timed for the same reason - a scanner or a copy holding the target for a moment either yields now or the
// flush reports the failure it hit instead of sleeping through an ending.
const SYNC_RENAME_ATTEMPTS = 3;
function atomicWriteSync(file, data, seq = 0) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}-${(tmpSeq += 1)}.tmp`;
  let renamed = false;
  try {
    const handle = openSync(tmp, "w");
    try {
      writeFileSync(handle, data);
      fsyncSync(handle);
    } finally {
      closeSync(handle);
    }
    // A newer write already at the target means this snapshot is stale, the same rule the queued writer follows.
    if ((landedSeq.get(file) || 0) > seq) return;
    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(tmp, file);
        landedSeq.set(file, Math.max(landedSeq.get(file) || 0, seq));
        renamed = true;
        return;
      } catch (err) {
        if (attempt >= SYNC_RENAME_ATTEMPTS - 1 || !RETRYABLE_RENAME.has(err && err.code)) throw err;
      }
    }
  } finally {
    // A write that never reached the rename leaves only its own temp file; the target is untouched.
    if (!renamed) {
      try {
        unlinkSync(tmp);
      } catch {
        /* the temp file was never made, or is already gone */
      }
    }
  }
}

// The window a store waits out before its snapshot is written, when nothing widens it. lib/jobs.js reads
// `config.persistDebounceMs` into `this.persistDebounceMs` for the case a test cannot race: a proof that stops a
// process inside the window has to be inside it on purpose, not inside 700 ms of luck.
export const PERSIST_DEBOUNCE_MS = 700;

// THE SYNCHRONOUS WRITE, EXPORTED FOR A STORE THAT CANNOT WAIT FOR THE DEBOUNCE (queue row 1265). The run ledger
// (lib/jobs/run-ledger.js) records that a run was POSTED and must have that on disk before anything else can go
// wrong, so it takes this writer rather than the queued one. Same temp file, same fsync, same rename, same retry:
// one implementation of the atomic write, whether the caller is an ending process or a store in a hurry.
export function writeFileSyncAtomic(file, data) {
  return atomicWriteSync(file, data, nextWriteSeq());
}

// The stores in this process that owe a write, and the one exit hook that flushes them. A panel has one store; a test
// file can build a dozen, so the hook is installed once per process and walks this set instead of each store owning a
// listener nobody else can see.
const armedStores = new Set();
let exitFlushInstalled = false;

// EVERY ENDING THE PANEL'S OWN SHUTDOWN DOES NOT REACH: a route's process.exit, a thrown boot, an uncaught exception
// that exits, and a signal the OS delivers with no listener. The exit event allows no asynchronous work, so the flush
// it runs is the synchronous one. Installed on the first armed write, so a process that never persists anything
// carries no listener at all.
export function installPersistExitFlush() {
  if (exitFlushInstalled) return;
  exitFlushInstalled = true;
  process.once("exit", () => {
    flushArmedStoresSync("process exit");
  });
}

// Flush every store that owes a write, synchronously, answering one record per store. The exit hook calls it with
// "process exit"; a test, a tool or a drill can call it by name when it is ending a process on purpose.
export function flushArmedStoresSync(reason = "process exit") {
  const answers = [];
  for (const store of [...armedStores]) {
    try {
      // A store whose directory is gone is a sandbox a test has already removed: it is not resurrected on the way
      // out, and the record says so rather than making a folder nobody will ever read.
      answers.push(store.flushPersistSync(reason, { createDirectory: false }));
    } catch (err) {
      answers.push({ flushed: false, reason, error: String((err && err.message) || err) });
    }
  }
  return answers;
}

// The class lib/jobs.js extends. `schedulePersist` is the only method a call site reaches, exactly as it did before
// the cut: the debounce, the record of the write it holds, the snapshot and both writers (the queued one for a live
// process, the synchronous one for an ending one) are one piece of state.
export class JobsPersist extends JobsTreeRecord {
  // The window this store waits out. A number the config set wins; 700 ms otherwise.
  persistWindowMs() {
    const asked = Number(this.persistDebounceMs);
    return asked > 0 ? asked : PERSIST_DEBOUNCE_MS;
  }

  // A change the store has accepted. The snapshot is NOT taken here (a burst of events must not build eighty
  // snapshots), but the RECORD of the snapshot it owes is, so the store can say what is waiting before it lands.
  schedulePersist() {
    if (!this.storePath || this.closed) return;
    const since = this.pendingPersist ? this.pendingPersist.since : Date.now();
    this.pendingPersist = { at: new Date(since).toISOString(), since, jobs: this.jobs.size };
    // Whether the store's folder was there when this write was ACCEPTED, which is how the exit flush tells a store a
    // test has torn down (it was there, it is gone) from the first write of a process (it was never there yet).
    this.persistDirSeen = existsSync(path.dirname(this.storePath));
    armedStores.add(this);
    installPersistExitFlush();
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => this.writePersist(), this.persistWindowMs());
    // AN ARMED TIMER IS NEVER A REASON FOR A PROCESS TO STAY ALIVE (queue row 1259). Unref'ing it does not drop the
    // write: `close()` writes it when the panel shuts down, and the exit hook above writes it for every ending that
    // does not come through there. What the unref buys is the other half of the row - a process that wrote and had
    // nothing else to do exits at once instead of being held open by a store write nobody is waiting for.
    this.persistTimer.unref?.();
  }

  // The window elapsed: snapshot, queue the write, and forget the record of what was pending. The queued writer keeps
  // one writer per file, so a second change that lands while this write is in flight queues behind it and the newest
  // snapshot lands last.
  writePersist() {
    this.persistTimer = null;
    const pending = this.pendingPersist;
    this.pendingPersist = null;
    if (!this.storePath || this.closed) return null;
    const at = new Date();
    try {
      const jobs = this.storeJobs();
      const body = this.storeBody({ jobs });
      mkdirSync(path.dirname(this.storePath), { recursive: true });
      // A queued write is IN FLIGHT until its promise settles: an exit inside that window is the same loss as an exit
      // inside the debounce, so the flush below treats it the same way and writes the newest snapshot itself.
      this.persistInFlight = (Number(this.persistInFlight) || 0) + 1;
      const queued = writeFileQueued(this.storePath, body);
      this.lastWrite = {
        at: at.toISOString(),
        jobs: jobs.length,
        bytes: Buffer.byteLength(body),
        mode: "queued",
        reason: "debounce",
        waitedMs: pending ? at.getTime() - pending.since : null,
      };
      void queued.finally(() => {
        this.persistInFlight = Math.max(0, (Number(this.persistInFlight) || 0) - 1);
      });
      return queued;
    } catch {
      /* persistence is a convenience: never let it break a run */
      return null;
    }
  }

  // THE FLUSH A SHUTDOWN, A SIGNAL, A TEST'S TEARDOWN OR AN EXIT HOOK ASKS FOR. Synchronous on purpose: the process
  // (or the ending) does not wait for another tick. It writes when a debounce is armed OR a queued write is still in
  // flight, records the act in the store's own file as `flushed`, and answers the record it wrote - so a caller can
  // say what it flushed instead of hoping.
  flushPersistSync(reason = "explicit close", { createDirectory = true } = {}) {
    const inFlight = Number(this.persistInFlight) || 0;
    const owed = Boolean(this.persistTimer || this.pendingPersist || inFlight > 0);
    const at = new Date();
    const base = { at: at.toISOString(), reason, mode: "sync" };
    if (!this.storePath) return { ...base, flushed: false, why: "the store has no file" };
    if (!owed) return { ...base, flushed: false, why: "nothing was waiting" };
    const pending = this.pendingPersist;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    const started = Date.now();
    try {
      const jobs = this.storeJobs();
      // What is knowable BEFORE the write is what the file carries: a byte count and a duration cannot be inside the
      // bytes they measure. The answer and the log line add both once the rename has returned.
      const record = {
        ...base,
        flushed: true,
        jobs: jobs.length,
        waitedMs: pending ? at.getTime() - pending.since : null,
        queuedInFlight: inFlight,
      };
      const body = this.storeBody({ jobs, flushed: record });
      // A store that was written from a directory which has since been REMOVED is a sandbox a test has already torn
      // down: the ending does not make the folder again. A store whose directory was never there yet - the first write
      // of a process - is a real write, and the folder is made for it.
      if (!createDirectory && this.persistDirSeen && !existsSync(path.dirname(this.storePath))) {
        const skipped = { ...base, flushed: false, why: "the store's directory is gone" };
        this.pendingPersist = null;
        this.lastFlush = skipped;
        return skipped;
      }
      atomicWriteSync(this.storePath, body, nextWriteSeq());
      record.bytes = Buffer.byteLength(body);
      record.ms = Date.now() - started;
      this.pendingPersist = null;
      this.lastFlush = record;
      this.lastWrite = { at: record.at, jobs: record.jobs, bytes: record.bytes, mode: "sync", reason };
      // A clean shutdown RECORDS that it flushed: one line on the panel's own log, beside the record in the file.
      if (typeof this.onLog === "function") {
        this.onLog(`jobs store: flushed a pending write of ${record.jobs} job(s) on ${reason} (${record.bytes} bytes, ${record.ms}ms)`);
      }
      return record;
    } catch (err) {
      this.lastFlush = { ...base, flushed: false, error: String((err && err.message) || err) };
      return this.lastFlush;
    }
  }

  // AN EXPLICIT CLOSE: flush, then refuse to arm again. This is the method the panel's shutdown calls, and the one a
  // test's teardown calls; a store an event reaches after it is closed is a store whose process is ending, so the
  // write is counted and the state says so rather than arming a timer nobody will live to see fire.
  close(reason = "explicit close") {
    const answer = this.flushPersistSync(reason);
    this.closed = true;
    this.closedAt = new Date().toISOString();
    this.closedReason = reason;
    armedStores.delete(this);
    return answer;
  }

  // THE STORE'S OWN RECORD OF ITS WRITER, which is what the row asks a pending write to be visible in: the window it
  // waits out, whether a timer is armed, the snapshot it is holding (and for how long), any queued write still in
  // flight, and the last write and last flush with the reason each names itself. GET /api/stats serves it.
  persistState() {
    const now = Date.now();
    return {
      file: this.storePath || null,
      debounceMs: this.persistWindowMs(),
      armed: Boolean(this.persistTimer),
      pending: this.pendingPersist
        ? {
            at: this.pendingPersist.at,
            since: this.pendingPersist.since,
            waitingMs: Math.max(0, now - this.pendingPersist.since),
            jobs: this.pendingPersist.jobs,
          }
        : null,
      inFlight: Number(this.persistInFlight) || 0,
      lastWrite: this.lastWrite || null,
      lastFlush: this.lastFlush || null,
      closed: Boolean(this.closed),
      closedAt: this.closedAt || null,
      closedReason: this.closedReason || null,
    };
  }

  // The bytes a write puts on disk: the snapshot, the moment, and the record of the last flush if there was one. The
  // flush record rides in the file so the fact survives the process that made it (a later queued write carries the
  // same record rather than dropping it).
  storeBody({ flushed = this.lastFlush, jobs = this.storeJobs() } = {}) {
    return JSON.stringify({ savedAt: new Date().toISOString(), jobs, flushed: flushed || null }, null, 0);
  }

  // The snapshot: newest first, capped at KEEP_JOBS, with every field a restart has to put back on a card.
  storeJobs() {

    const jobs = [...this.jobs.values()]
      .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
      .slice(0, KEEP_JOBS)
      .map((j) => ({
        id: j.id, thread: j.thread, turn: j.turn, reply: j.reply, existing: j.existing, revived: Boolean(j.revived),
        // The assistant's own turn, so the settle wake can still tell it from a worker's after a restart.
        assistant: Boolean(j.assistant),
        // A run that deletes its session when it settles (queue row 783): the flag has to survive a restart, or a
        // panel that came back mid-run would settle it into an ordinary job and leave the session it was meant
        // to remove. `ephemeralRetired` is the record of the act, kept so a second finalise cannot send it twice.
        ephemeral: j.ephemeral === true,
        ephemeralRetired: j.ephemeralRetired || null,
        prompt: j.prompt, cwd: j.cwd, worktree: j.worktree, worktreePath: j.worktreePath,
        // Ownership has to survive a restart: without these, every agent came back "unattached"
        // after a reload even though it was created and is still running in a worktree.
        ownerPath: j.ownerPath || null,
        ownerPending: Boolean(j.ownerPending),
        projectPath: j.projectPath || null,
        // Survives a restart like the ownership facts above: a turn that was refused a clarify call
        // is still that turn once the panel is back.
        clarifyUnavailable: Boolean(j.clarifyUnavailable),
        runId: j.runId || null,
        // The last event this panel printed. A re-attached card resumes from it instead of replaying the
        // run's whole transcript under the one the reader already has.
        lastSeq: Number.isInteger(j.lastSeq) ? j.lastSeq : null,
        // How many events this panel has taken off the run, and when the last one arrived (queue row 1022).
        // Live fields used to die with the process: a re-attached card read `events 0, lastEvent null` while
        // its console held lines from before the restart, and the reaper measured its quiet window from the
        // restart rather than from the run's last event. Both survive here now, so the card's pulse and the
        // reaper's clock say what this panel has SEEN of the run, not what it has seen since boot.
        eventCount: Number.isInteger(j.eventCount) ? j.eventCount : 0,
        lastEventAt: Number(j.lastEventAt) > 0 ? Number(j.lastEventAt) : null,
        // Which gateway process accepted this run, so the next boot can tell a run the current gateway still
        // has from one issued to a process that is gone. Survives a restart like the run id itself.
        gatewayPid: j.gatewayPid ?? null,
        gatewayStart: j.gatewayStart ?? null,
        // THE PROFILE AND BASE THAT SERVED THE RUN (queue row 1027): `{profile, base, refused}`, no key in it.
        // Persisted so a card a restart brought back still names its own door - and still POLLS its own door,
        // because `doorFor` reads this record rather than the panel's default listener.
        gateway: j.gateway || null,
        approvalDone: j.approvalDone || null,
        questionDone: j.questionDone || null,
        sessionId: j.sessionId, status: j.status, exitCode: j.exitCode, fatal: j.fatal,
        // Why this turn is in a different session from the thread it belongs to. Without it a reload turns a
        // replaced-session repair back into an ordinary turn and the card stops saying what happened.
        sessionReplaced: j.sessionReplaced || null,
        // What the run left behind: the word it ended on, the notice built from it, and the facts that
        // notice is made of. Persisted because the panel can be restarted between a worker finishing and
        // the wake that reports it.
        outcome: j.outcome || null,
        termination: j.termination || null,
        // WHAT THE READER'S OWN STOP DID (queue row 1546): the record the queue's settle reads to tell a card the
        // reader stopped from one a gateway restart cancelled. It has to outlive the process, because the restart
        // this record protects against is the very event that would otherwise erase it and let the settle re-queue
        // a row somebody had just stopped.
        stopped: j.stopped || null,
        branch: j.branch || null,
        baseSha: j.baseSha || null,
        // Where this tree stood in a pipeline when the store was last written. The durable record is the tree's
        // (lib/pipelines.js), and this copy is what a card whose tree book has gone missing can still draw.
        pipeline: j.pipeline || null,
        finalMessage: j.finalMessage || null,
        // A steer the gateway handed back is an unsent draft the reader still means to send: it outlives a
        // restart, or the card comes back with an empty box and the text is gone for good.
        pendingSteer: j.pendingSteer || null,
        // The DELIVER note is FIRED ONCE per message: a second `measureTree` over the same final message (the
        // re-read after a rename, the reconcile a restart runs) must not record its lines twice. Cheap insurance
        // rather than load-bearing - a settled job is never re-measured at boot.
        deliverHarvested: Boolean(j.deliverHarvested),
        tree: j.tree || null,
        completion: j.completion || null,
        startedAt: j.startedAt, endedAt: j.endedAt, model: j.model, reasoningEffort: j.reasoningEffort ?? null, yolo: j.yolo,
        budget: j.budget, maxTurns: j.maxTurns, tokens: j.tokens, error: j.error,
        // The failure's KIND outlives the process that wrote it, for the same reason the sentence does: a card a
        // restart brought back must still say whether a rule refused the cut or the disk failed to make it
        // (lib/cut-refusal.js). Both are null on a run that did not fail.
        errorKind: j.errorKind || null, errorCode: j.errorCode || null,
        // A 404 on this card's run survives the process that learned it: without this a reload would put
        // the re-attach chip back on a card whose run is provably gone, and every press would be a wasted question.
        runGone: Boolean(j.runGone),
        // A restored live card is owed one question to the gateway. Persisted so a second death before the
        // answer does not turn the card into a plain running one that nothing is waiting to settle.
        awaitingGateway: Boolean(j.awaitingGateway),
        // ...and the answer it did not get, so a card that is still unresolved after a second restart can still
        // say why (queue row 1207). `{at, verdict, http, error}`, or null once a real answer replaced it.
        liveness: j.liveness || null,
        // The stats row survives a restart: it is the only record of where the context stood.
        stats: j.stats || null,
        // What the reaper wrote when it stopped this turn, and what the compaction trigger asked the
        // gateway. Both outlive the process that acted: a reaped card must still say it was reaped, and a
        // crossing already asked must not be asked again by the boot that follows.
        reaped: j.reaped || null,
        // The hold the gateway's own word put on a reap (queue row 1022): a live run whose status kept moving
        // after the panel lost its event stream. Persisted so a card that survives a restart still says the
        // reaper stood down and why, instead of looking like a run nobody judged.
        reapHeld: j.reapHeld || null,
        // The park on an unserved gateway profile (queue row 1030): a hold survives the process, so a card that
        // outlives a panel restart still says its profile is not served and still releases on the served set.
        profileHold: j.profileHold || null,
        // The commit a reap or a lost run wrote in its tree (queue row 899): the reader's proof that the files
        // the run left were saved, surviving the process that saved them.
        salvage: j.salvage || null,
        // What the run's answer salvage decided (lib/jobs.js recordRunAnswer): appended, or refused because the
        // record already carried the words, and why. Persisted so the case is visible next time - a column of
        // these is what an investigator reads to see how often a turn's answer arrived twice.
        answerSalvage: j.answerSalvage || null,
        // A turn whose stream was reset at line 0 (lib/jobs.js resetRunStream): when, why, and how many streamed
        // lines were let go. The other half of the same investigation.
        streamReset: j.streamReset || null,
        compaction: j.compaction || null,
        durationMs: j.durationMs, lines: (j.lines || []).slice(-120),
        // The produced-files list has to survive a restart too: it is the only way back to a
        // document the agent wrote three sessions ago.
        artifacts: j.artifacts || [],
        // What the reader attached to this turn: links on the card, while the gateway got the paths
        // inside the prompt text.
        attachments: j.attachments || [],
        // What caused this turn (a subagent delivery) and whether its results were already delivered back. Both
        // have to survive a restart: without them the chip disappears and the offer comes back.
        origin: j.origin || null,
        collected: j.collected || null,
        // How many results this turn has recorded for each tool. A fold note names its result by that count
        // (see withResultRow), so a restart that restarted the count at zero would hand the reader a note
        // pointing at another result's row.
        resultRows: j.resultRows || null,
        // The per-call tool durations. This is the field a slow-call investigation reads first; without it the
        // only per-call timing on this host was a wall-clock stamp taken inside each call by hand.
        toolTimings: j.toolTimings || null,
        // How many tool calls the turn has made (queue row 1121). `toolTimings` above is trimmed to its cap, so a
        // long turn's list stops growing; this counter is what the turn head reads, and a restart that lost it
        // would fall back to that trimmed list and quietly shrink the figure on the card.
        toolCallCount: Number.isInteger(j.toolCallCount) ? j.toolCallCount : null,
        // THE THREE CLOCKS SURVIVE THE PROCESS (queue row 1636): the run's own last activity (`workerAt`, dated by the
        // gateway's own event stamp) and the name of its last event, so a card restored after a bounce still says when
        // the WORKER last did something and whether that last thing was a completed tool result. Without them a
        // restored card would date the worker by its arrival stamps - the panel's own hearing - which is the field this
        // row separated out. `countFrom` keeps the rebuild's own record (it is what makes the count a floor rather than
        // a total after a truncated replay) and `childProbe` the last child probe the reaper took, so the stall read is
        // answerable on the first paint of a restored card instead of after a reap pass.
        workerAt: Number.isFinite(Number(j.workerAt)) ? Number(j.workerAt) : null,
        lastEventName: j.lastEventName ? String(j.lastEventName) : null,
        countFrom: j.countFrom && typeof j.countFrom === "object" ? j.countFrom : null,
        childProbe: j.childProbe && typeof j.childProbe === "object" ? j.childProbe : null,
        // THE TOOL-CALL CAP'S RECORD (queue row 1625): `{hit, calls, cap}` when this run ended at its budget. It is
        // persisted for the same reason the counter above is - a restart that lost it would read the card as a normal
        // finish and turn a half-done turn into finished work on the board.
        cap: j.cap && typeof j.cap === "object" ? j.cap : null,
        // The turn's own cadence (queue row 1256): the bounded gap ring and the park waits survive a restart, so
        // a card restored after a bounce still states the median and the p95 the run earned. The live half
        // (`gapFrom`, `parkOpen`) is not here on purpose: a clock reading from a dead process would time the
        // panel's own downtime as the turn's silence.
        gapRecords: j.gapRecords || null,
        parkWaits: j.parkWaits || null,
      }));
    return jobs;
  }
}
