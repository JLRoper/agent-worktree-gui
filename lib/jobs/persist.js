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

import { mkdirSync } from "node:fs";
import { open, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { JobsTreeRecord } from "./tree-record.js";

// One writer per file, off the event loop. A synchronous 1 MB write blocks every request that lands while
// it runs — and this machine's endpoint filter makes each write slower still — so the panel's own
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
async function atomicWrite(file, data) {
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
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(tmp, file);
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
export function writeFileQueued(file, data) {
  const tail = (writeChains.get(file) || Promise.resolve())
    .catch(() => {})
    .then(() => atomicWrite(file, data))
    .catch(() => {});
  writeChains.set(file, tail);
  return tail;
}

export const KEEP_JOBS = 80; // persisted conversations, newest first

// The class lib/jobs.js extends. schedulePersist is the only method: the debounce, the snapshot and the write are
// one piece of state, and every call site reaches it as `this.schedulePersist()` exactly as it did before.
export class JobsPersist extends JobsTreeRecord {
  schedulePersist() {
    if (!this.storePath || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      try {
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
            // rather than load-bearing — a settled job is never re-measured at boot.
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
            // The turn's own cadence (queue row 1256): the bounded gap ring and the park waits survive a restart, so
            // a card restored after a bounce still states the median and the p95 the run earned. The live half
            // (`gapFrom`, `parkOpen`) is not here on purpose: a clock reading from a dead process would time the
            // panel's own downtime as the turn's silence.
            gapRecords: j.gapRecords || null,
            parkWaits: j.parkWaits || null,
          }));
        mkdirSync(path.dirname(this.storePath), { recursive: true });
        writeFileQueued(this.storePath, JSON.stringify({ savedAt: new Date().toISOString(), jobs }, null, 0));
      } catch {
        /* persistence is a convenience: never let it break a run */
      }
    }, 700);
  }
}
