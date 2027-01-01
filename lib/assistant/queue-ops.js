// The assistant's task queue: one assistant's queue file and the read-modify-write behind it, the queue view and
// the briefings the page and a turn read, the pipeline stages a queue row's run is driven through, queueMutate's
// QUEUE action, and the sweep that closes the row a settled run was carrying.
//
// The second of the module-separation card's four cuts for lib/assistant.js
// (docs/reports/module-separation-plan-2026-11-28.html, entry 4, measured at 3bb43694). The card gives this cut two
// ranges, 1,241-2,594 and 5,545-5,852, "one assistant's task queue, queueMutate, and the queue sweep", about 1,662
// lines, into lib/assistant/queue-ops.js. Re-measured on f9477880, this base, the two sections are the same blocks
// eight lines higher: the queue section runs from its own banner at 1,233 to queueMutate's closing brace at 2,586
// (1,354 lines), and the queue sweep from its banner at 5,537 to checkExit's closing brace at 5,843 (307 lines).
// With the one blank line the seam needs between them that is 1,662 lines of class body, the card's own count; the
// eight lines are growth above the queue section on the card's commit, and the card's 5,852 is the blank line after
// checkExit's brace.
//
// WHAT MOVED, byte for byte: queuePathOf, roundNames, writeQueue, queueContext, queueView, queueBriefing,
// crossQueueBriefing, queueDigestForTurn, queueDigestDue, sweepQueues and sweepQueuesPass; then the pipeline stages
// a queue row's run is driven through, which sit between the queue and queueMutate and are inside the card's
// contiguous range: readPipelinePin, advancePipelineTree, pipelineRowIn, treeFactsOf, cutPipelineTree,
// handOffFromTree, aggregatePipelineStage, assemblePipelineRound, discardAssemblyTree and releasePipelinePark; then
// queueMutate; then the queue sweep's own six: queueRowForJob, openQueueRows, fireQueueSweep, checkQueueIdle,
// checkCadence and checkExit. Two module-level names the sections read moved beside them, byte for byte, and are
// exported at the bottom: SETTLE_MEASURE_MS and isObject. lib/assistant.js imports both back, so each of them has
// one definition and no second copy to drift.
//
// HOW THE MOVE STAYS PURE: these are methods on Assistant and every one of them reads `this`. Written as free
// functions they would have to be rewritten, so the sections are a class here and the parent's `Assistant` extends
// it. The instance is the same object, every method resolves exactly as it did, and not one moved line is edited.
// The parent keeps the only name its importers read (`Assistant`); it gains the import of this class and the
// `extends` clause, and nothing else about it changes.
//
// The imports below are the module-level names the sections read, each taken from the same module it was imported
// from in lib/assistant.js. Nothing here imports lib/assistant.js, so the module graph stays acyclic and either file
// can be imported first.

import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import path from "node:path";
import { PRIMARY_ASSISTANT, findAssistant } from "../assistants.js";
import { SCOPE_PANEL, panelChildren } from "../child-tree.js";
import { commitsLine, completionEvidence, durationText, renderCompletionNotice, terminalKey, wordForStatus } from "../completion.js";
import { closeGate } from "../container-teardown.js";
import { jobTreePath } from "../job-trees.js";
// THE LANDING RECEIPT (queue row 1576): a done on a row that names a pull request is a claim about origin/main, so
// `state: "done"` refuses it without a green receipt and names the command that produces one. The rule is a pure
// function in lib/landing-receipt.js and the receipts live beside this panel's own store.
import { doneReceiptRefusal, readReceipts, repoKeyOfTree } from "../landing-receipt.js";
// The recorded overlap exception: one entry, one holder run, one file (lib/lane-allow.js). The door that writes it and
// the checks that read it compare the same identity set, so an accepted exception clears the refusal it was written for.
import { laneAllowCovers, laneAllowEntry } from "../lane-allow.js";
import { aggregateBranches } from "../pipeline-aggregate.js";
import { withTaskInitiatives } from "../initiative-task.js";
import { waveInitiativeId } from "../wave-initiative.js";
import { suggestWaves } from "../wave-suggest.js";
import { assembleStages, assemblyMessage, assemblyRecord } from "../pipeline-assembly.js";
import { readBundle } from "../pipeline-bundle.js";
import { aggregateMessage, aggregateRecord } from "../pipeline-fanout.js";
import { readStagePin } from "../pipeline-git-workers.js";
import { roundNameOf, stageTreeName } from "../stage-tree-name.js";
import { syncTiming } from "../sync-timing.js";
import { addTaskOnPipeline, assignTaskPipeline, clearTaskPipeline } from "../task-pipeline-assign.js";
import { DRIVE_FAULTS, capWakeLine, driveTaskPipelines, releaseCapPark, renderDecision, restampRoutePark, routingFingerprint } from "../task-pipeline-drive.js";
import { recordStageDecision, roundOwesAssembly, settleStageRun } from "../task-pipeline.js";
import { treeFactsWorkers } from "../tree-facts-workers.js";
import { rowTitle } from "../tree-slug.js";
import { pruneDeadTreeBindings, treeDirectoryExists } from "../queue-prune.js";
// THE COUNT A CAPPED ROW CARRIES (queue row 1625): the tree's own list, counted by the same function the strip draws.
import { todoCounts } from "../todos.js";
// WHAT EACH SESSION HAS ALREADY SPENT (queue row 1331): lib/jobs.js writes one entry per settled session, this read
// serves them on the row so a card keeps its total after its sessions are detached or pruned.
import { SESSION_SPEND_FILE, SessionSpendStore, sessionSpendFor } from "../session-usage.js";
import { AssistantBriefing } from "./briefing.js";
import { RULE_DEFS } from "./config.js";
import {
  TASK_HOLD_KINDS,
  TASK_OPEN,
  addTask,
  adoptTask,
  decorateTasks,
  deleteTask,
  editPatch,
  editRefusal,
  editTask,
  filedWaveId,
  intersectingFiles,
  isTaskState,
  normHold,
  normQueueFile,
  queueCounts,
  queueDigest,
  queuePathOf,
  readQueueFile,
  reassignTask,
  reorderTasks,
  requeueStale,
  resolveReviewPr,
  resolveSupersededBy,
  runLiveness,
  runOfTask,
  setTaskState,
  settleTasks,
  taskStateWord,
  taskThreads,
  writeQueueFile,
} from "./queue.js";
import { clip, endedAtMs, isLive, nameOf, newerTurn, normPath, reasonOf } from "./read.js";
import { baseMoved, judgeLanded, localCommit } from "./landed.js";
import { planSteers, withLoopSteer } from "../run-budget-steer.js";
import { buildChildrenIndex, childrenOf } from "./queue-read.js";
// THE TREE QUESTION'S CACHE FOR THE READ PATHS (queue row 1174): one answer per path per short TTL, shared by every
// read of this assistant's queues. The prune keeps its own one-pass memo below - it ACTS on the answer.
import { createTreeChecker } from "../tree-exists.js";
import { QUEUE_SWEEP_RULE } from "./wakes.js";
import { nextSweepMinutes, sweepBounds } from "./sweep-backoff.js";
import { WAKE_CLOCK_RULE, localDayOf, occurrenceOf, pickWakeTimes } from "./wake-times.js";

// How a sweep interval is said in a reason or a journal line: whole minutes stay whole, and a multiplied
// interval keeps one decimal rather than a float's tail (39.9, never 39.900000000000006).
const lookMinutes = (n) => String(Math.round(Number(n) * 10) / 10);

// The two module-level names the sections read, taken byte for byte from lib/assistant.js: the settle notice's
// measurement ceiling, and the plain-object test below it with the comment it carried there. Both are exported at
// the bottom and imported back by the parent, so each has one definition.
const SETTLE_MEASURE_MS = 30_000;

// A plain-object test, local to this module: the fan-out writes read `pipelineRun.trees` and `pipelineRun.fanout`,
// which a hand-edited queue file can carry as anything, so every reader has to answer "is this an object" the same way.
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// ONE FILE'S STAT AS THE SWEEP'S CHANGE SIGNAL (`sweepSignals` below): mtime+size as one string - the same pair
// `readQueueFile` (lib/assistant/queue.js) and `readBundle` (lib/pipeline-bundle.js) cache their parses on, so a
// stamp that stands still means those readers answer from the identical cached object, and the fingerprint built
// from it would come out byte-identical. A path that cannot be stat-ed - missing, or not a path - answers
// "missing", which is stable across passes while the file stays that way.
const fileStamp = (file) => {
  if (!file) return "";
  try {
    const st = statSync(file);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return "missing";
  }
};

// ONE STAT PER PATH PER READ, for the rows that name a tree. A tree repeats across rows (one tree, several rows that
// worked in it) and across a sweep's settle and prune, so the memo answers "is this directory still there" once. The
// reader is `lib/queue-prune.js treeDirectoryExists` - the same test the prune acts on, so a row drawn as gone and a
// row cleared are the same answer to the same question.
function treeChecker() {
  const memo = new Map();
  return (p) => {
    const key = String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    if (!memo.has(key)) memo.set(key, treeDirectoryExists(p));
    return memo.get(key);
  };
}

// A REFUSED NUMBER IS NOT A COLLISION (queue row 1120). Queue ids are per assistant by design: assistant-1's #1111,
// assistant-2's #1111 and assistant-3's #1111 are three different rows, and an id on a line names a row in the queue
// of the assistant carrying it out. The sentence a missing id used to get - "no task #1111 in Assistant #2's queue" -
// named neither the fact that the number exists in another queue nor the spelling that says which one, and Assistant
// #2 read it as proof of a collision: it adopted a keyless SPAWN and its row #1111 still reads thread null beside a
// live worker (job 72c717b2). So the refusal now names the owner when another queue carries the number - with the
// qualified spelling and both ways forward - and says plainly that NO queue carries it when that is the case, so an
// agent stops hunting a collision that does not exist. The lookup is one read-only pass over the other queues, made
// only when this queue has no such row, and it writes nothing.
function missingRowRefusal(store, rec, id) {
  const want = Number(id);
  const held = [];
  for (const a of Array.isArray(store?.assistants) ? store.assistants : []) {
    if (String(a.id) === String(rec?.id)) continue;
    let row = null;
    try {
      row = readQueueFile(store.queuePathOf(a)).tasks.find((t) => Number(t.id) === want) || null;
    } catch {
      /* an unreadable queue states nothing, which is not the same as holding the row */
    }
    if (row) held.push({ id: String(a.id), name: String(a.name || a.id) });
  }
  const mine = String(rec?.name || rec?.id || "this assistant");
  if (!held.length) {
    return {
      ok: false,
      error: `no task #${id} in any queue - no assistant carries that number, so there is no collision to resolve; file the row first (queue action add)`,
    };
  }
  if (held.length === 1) {
    const [one] = held;
    return {
      ok: false,
      error: `no task #${id} in ${mine}'s queue - ${one.name} carries #${id} in its own queue; file your own row first, or write ROW ${one.id}#${id} when the row you mean is that one`,
    };
  }
  const names = held.map((h) => h.name).join(" and ");
  const spellings = held.map((h) => h.id).join(" or ");
  return {
    ok: false,
    error: `no task #${id} in ${mine}'s queue - ${names} each carry their own #${id}; file your own row first, or write ROW <assistant>#${id} with ${spellings} when the row you mean is theirs`,
  };
}

// ---- THE WAVE A WRITE NAMES (queue row 1766) --------------------------------------------------------------
//
// WHY A NAMED WAVE THAT CANNOT BE ATTACHED REFUSES THE WRITE. The create path accepted a wave id, wrote the row even
// when the id named nothing the panel could find, and answered ok: the row carried an id that no wave's member list
// folds, so the wave under-reported its own members and could read ready or done while work filed for it was in
// flight. Queue row 1766 measured three rows filed with a wave id and reading `waveId: null` afterwards, which is the
// same lie in its other shape: a field accepted and dropped with no error.
//
// So a write that names a wave asks this question FIRST, and BOTH doors ask it - `add` and `edit` - so a row can
// neither be filed nor moved into a wave nobody can show. The answer is one sentence naming the id the caller sent, so
// a typo, a wave whose record was removed, and a panel with no wave store are told apart instead of looking like a
// silent success. `what` is what did NOT happen, so the sentence is true at both doors from one rule.
export function waveAttachRefusal(waveId, waves, { what = "the row was not written" } = {}) {
  const wanted = String(waveId ?? "").trim();
  if (!wanted) return null;
  if (!waves || typeof waves.waveById !== "function") {
    return `wave "${wanted}" cannot be attached: this panel has no wave store, so nothing here can say that wave exists - ${what}. Read the waves this panel holds with GET /api/waves, or send no wave`;
  }
  let found = null;
  try {
    found = waves.waveById(wanted);
  } catch (err) {
    return `wave "${wanted}" could not be read out of the panel's wave store (${reasonOf(err)}), so it was not attached - ${what}`;
  }
  if (found) return null;
  return `no wave "${wanted}" in this panel's wave store, so the id would be written onto a row no member list holds - ${what}. Read the ids with GET /api/waves, or send no wave and attach the row afterwards with the queue's edit door`;
}

// ---- THE QUEUE'S WARM HEAD (queue row 1615) ---------------------------------------------------------------
//
// The queue surface re-reads on every jobs frame and on a 4 s backstop, and the read it used to make was the whole
// store: GET /api/assistant/queue?assistantId=assistant-3 answered 1,066,122 bytes (872,774 of it the queue and
// 242,565 the assistant's own state), measured 2026-12-30. A queue is a WORKING LIST, so it has to be re-read - what
// it must not be is re-read in full to redraw 35 rows.
//
// So the read gains an OPTION, and the default is untouched: `queueView(id, ctx, { head: 30 })` answers the OPEN rows
// (queued, running, parked, ready) plus the newest `head` finished rows, with the store's own counts and stamp. Two
// things make it small without making it dishonest:
//
//   THE BODIES ARE DROPPED, NOT FAKED. `detail` (the prose the row was filed with), the tree history, the run ledger,
//   the SPAWN receipt and the steer records are what a card draws BEHIND its disclosure, and a row's disclosure fetches
//   its own record when it is opened (`?row=<id>`, and the row then carries every field again). Every field a card
//   draws ON the row - state, title, thread, run, tree, project, hold, reason, budget, the chips, the counts - is still
//   there, so a head row reads like the row it is.
//
//   ONLY THE ROWS THAT ARE SENT ARE DECORATED. `decorateTasks` resolves tree facts, agent rows, attempts and the lane
//   for every row it is handed, and it is the expensive half of the read; the head hands it the carried rows alone. The
//   COUNTS are still the whole store's: `queueCounts` is one pass over the raw rows plus the decorated ones, and the two
//   derived flags it counts (stale, conflict) belong to running and queued rows, which are open and therefore carried -
//   so a head's counts and a full read's counts are the same numbers, which is the one thing a truncated read must not
//   get wrong.
//
// The row carries `summary: true`, which is the only field invented here: it is what the pane reads to know that the
// row's own disclosure has to ask for the record before it can print it.
export const QUEUE_HEAD_DONE = 30;
export const QUEUE_HEAD_MAX = 200;

// WHAT A HEAD ROW DOES NOT CARRY. Named one per line on purpose: a field that grows a body adds itself here, and a
// field a card draws on the row is never on this list.
export const QUEUE_HEAD_DROP = Object.freeze([
  "detail", // the prose the task was filed with - the disclosure's own read fetches it
  "instanceReadback", // the fourth landing shape's four facts (queue row 1775) - a body, read by the done gate and by the row's own disclosure, never by a card
  "trees", // every tree the row passed through, newest last
  "threadTrees", // the tree each thread ran in (`agentRows` is the resolved copy the card draws)
  "threadRuns", // which run each thread was linked for
  "cut", // the SPAWN receipt: `{tree, branch, runId, thread, at}` or the refusal
  "runAttempts", // the attempt ledger, newest last
  "loopSteers", // one entry per repeated input the run was steered with
  "movedFrom", // every queue this row was handed between
  "panelSteer", // the one steer the panel gave the run carrying this row
  "selfLanded", // the row's own record that its PR landed while the run was still going
  "reviewWait", // the settle's last read of the PR a review row waits on
]);

// WHAT A HEAD ROW DOES CARRY: every field a card draws on the row, plus the derived words it prints, named one per
// line. THE PAIR IS THE CONTRACT (queue row 1667). The drop list above is what a head must NOT send; this list is what
// it MAY send - and a test in test/assistant-queue-head.test.js refuses a row carrying a field neither list names.
// The runtime still carries whatever the drop list leaves (so a field nobody classified is never lost from a card that
// draws it); the test is what turns that into a RED with the field's own name and the two lists to choose between,
// instead of a heavy body leaking into every 4 s poll without a word.
export const QUEUE_HEAD_KEEP = Object.freeze([
  "abandoned", // the abandonment a person recorded, with its reason
  "agentRows", // one line per thread: the tree, run and verdict a card's agent chips draw
  "attempts", // the count of attempts behind the row
  "budget", // the run's own budget notes
  "capRepair", // what a CAPPED row offers instead of a requeue
  "capped", // the run ended at its budget: the row's own word
  "carriedKey", // the row this one was handed in from, when it was carried
  "children", // the child trees cut from this row's feature
  "conflict", // the live rows this queued row collides with, and the files
  "createdAt",
  "createdBy",
  "deliverable", // what the row's work delivers (queue row 1775): "instance" or a repository row, the one word the done gate reads to pick its shape - a card may draw it, and it is a word, not a body
  "doneAt",
  "doneBy",
  "files", // the files the lane and the cut are judged on
  "guessed", // the liveness verdict came from a tree or thread, not a run id
  "hold",
  "holdState", // the hold's own verdict: what the drag obeys
  "id",
  "initiativeAttach", // the filing's permission answer
  "initiativeId",
  "initiatives", // the chips, resolved from the initiative store
  "initiativesWhy", // why the chips are empty, when they are
  "kind",
  "lane",
  "laneAllow",
  "laneAllowed", // an overlap exception: who allowed it, and which file
  "laneHead",
  "laneHeadId",
  "laneRefusal", // why the cut refuses this row's lane
  "live", // the row's own liveness
  "notice", // a settled notice rather than a task
  "order", // the reader's own order
  "owner",
  "pipelineRun", // the pipeline window's chip
  "project",
  "ready", // how long and how far behind, for a READY row
  "readyAt",
  "reason",
  "reviewPr",
  "row", // the tree row the card reads the branch, PR and project from
  "runBy", // which record the liveness verdict came from
  "runId",
  "runJob",
  "runStage",
  "runStatus",
  "runThread",
  "sessionSpend", // what the card's cost chip prints, after the sessions are gone
  "skipped", // the sentence a skipped row carries
  "stale",
  "staleReason",
  "staleRepair",
  "staleWhy",
  "startedAt",
  "state",
  "supersededBy", // the PR that carried the work when the row's own PR was closed unmerged (queue row 1779)
  "status",
  "stopped",
  "thread",
  "threads", // every agent that has carried the task
  "title",
  "treeHeld", // the live run holding this row's tree
  "waitingOn", // the lane peer a queued row waits behind, and the file
  "waveAdvance",
  "waveId",
  "worktree",
  "worktreeGone", // the tree this row names is gone from disk
]);

// A HEAD ROW'S BYTE BUDGET, and the second half of the same guard: one carried row may not cost more than this on the
// fixture the test pins (test/assistant-queue-head.test.js, whose rows carry the same prose and tree history a filed row
// does). A body leaked past the drop list adds hundreds of bytes to every row and blows it, with the row's own bytes in
// the message. It is a ceiling on the FIXTURE, not on a live row: the live panel's own 200 rows average 1,840 bytes and
// reach 4,544 (measured 2026-12-30, `agentRows` and `reason` at their longest), and a budget set above those would be no
// guard at all.
export const QUEUE_HEAD_ROW_BUDGET = 1400;

/** The fields a row carries that NEITHER list names: the red a new field makes, instead of a silent leak. */
export function queueHeadUnclassified(task = {}) {
  const out = [];
  for (const key of Object.keys(task || {})) {
    if (key === "summary") continue; // the head's own flag, added by queueHeadRow
    if (QUEUE_HEAD_DROP.includes(key) || QUEUE_HEAD_KEEP.includes(key)) continue;
    out.push(key);
  }
  return out;
}

/** One row as the warm head carries it: every field the card draws, none of the bodies, and the `summary` flag. */
export function queueHeadRow(task = {}) {
  const out = {};
  for (const [key, value] of Object.entries(task || {})) {
    if (QUEUE_HEAD_DROP.includes(key)) continue;
    out[key] = value;
  }
  out.summary = true;
  return out;
}

/** The ids a head keeps: every open row, and the newest `done` finished ones. "" for a row with no id. */
export function queueHeadKeep(tasks = [], done = QUEUE_HEAD_DONE) {
  const list = Array.isArray(tasks) ? tasks : [];
  const n = Math.max(0, Math.floor(Number(done) || 0));
  const finished = list
    .filter((t) => t && t.state === "done")
    .slice()
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, n);
  const keep = new Set();
  for (const t of list) if (t && t.state !== "done") keep.add(String(t.id));
  for (const t of finished) keep.add(String(t.id));
  return keep;
}

/** The rows a head carries, in the FILE's order: a read never re-orders what the pane is about to sort itself. */
export function queueHeadCarry(tasks = [], done = QUEUE_HEAD_DONE) {
  const list = Array.isArray(tasks) ? tasks : [];
  const keep = queueHeadKeep(list, done);
  return list.filter((t) => t && keep.has(String(t.id)));
}

/**
 * The list `queueCounts` is asked to count for a head: the DECORATED carried rows (which is where stale and conflict
 * are decided) plus every row the head did not carry (raw, which is all a state count needs). Same answer as counting
 * the fully decorated store, one decoration lighter.
 */
export function queueHeadCounted(all = [], carried = [], decorated = []) {
  const list = Array.isArray(all) ? all : [];
  const kept = new Set((Array.isArray(carried) ? carried : []).map((t) => String(t?.id)));
  return [...(Array.isArray(decorated) ? decorated : []), ...list.filter((t) => !kept.has(String(t?.id)))];
}

/**
 * How many finished rows a caller is asking the head for. Absent (no `head` in the options) is 0 - the full view. A
 * `head` with no number, or a number that is not positive, is the default page; a number above the ceiling is clamped
 * rather than refused, because the caller is asking for "the newest rows" and a bound is this read's own job.
 */
export function queueHeadCount(options = null) {
  if (!options || options.head === undefined || options.head === null || options.head === false) return 0;
  const raw = Math.floor(Number(options.head) || 0);
  const want = raw > 0 ? raw : QUEUE_HEAD_DONE;
  return Math.max(1, Math.min(want, QUEUE_HEAD_MAX));
}

// ---- THE ARCHIVE'S OWN PAGES (queue row 1616) -------------------------------------------------------------
//
// THE HEAD PAID FOR THE FIRST PAINT AND LEFT THE EXPAND PATH ALONE. A head carries the newest 30 finished rows; a
// reader who wants the 165 under them had one control, and the only read behind it was a BIGGER HEAD - 60, 90, 200 -
// so walking to the bottom of a 200 row queue sent the whole queue again on every press (1.07 MB of it, measured on
// the live store 2026-12-30), and an 800 row queue could not reach the bottom at all past the 200 ceiling.
//
// SO THE ARCHIVE GETS ITS OWN PAGE. `?done=<n>&before=<cursor>` answers at most n finished rows - the done rows and the
// closed notices that count under `notice` - in the drawing fields only, with the store's own counts and how many older
// rows remain. Nothing else about the read changes: no `head`, no `assistant`, no digest, and the store's counts, so a
// page never reads as a smaller queue.
//
// THE CURSOR NAMES A ROW, AND ITS STAMP RIDES ALONG. The archive's order is the pane's own - id DESCENDING, the order
// the finished rows are drawn in - and an id is handed out once and never rewritten, while a stamp is rewritten by
// every settle. A stamp on its own also cannot cut a page boundary honestly: a bulk write gives several rows one stamp,
// so `stamp < before` would SKIP the rest of that group and `stamp <= before` would send part of it TWICE. The id cuts
// the page; the stamp rides in the cursor to name the row it stopped at, which is what makes two consecutive pages
// walk the archive with no gap and no repeat even when a row settles between them:
//
//   a row that settles gains no id, so it is either ABOVE the cursor (and the head's own page carries it, because it is
//   now one of the newest finished rows) or BELOW it (and a later page carries it, exactly once, because the next page
//   is asked for ids under the cursor and a row is only ever appended by an id the pane does not already hold).
//
// The cursor a caller should send is the one the read itself answered (`next`); a bare row id is accepted because it is
// the same cut without the stamp, and a bare stamp is refused with the sentence that says why.
export const QUEUE_PAGE_DONE = 30;
export const QUEUE_PAGE_MAX = 200;

/** A finished row's own stamp: when it was written to done, and the fields a hand-written row may carry instead. */
export function queueArchiveStamp(task = {}) {
  const t = task || {};
  return String(t.doneAt || t.readyAt || t.startedAt || t.createdAt || "");
}

/**
 * Whether a stamp is one this read could have printed: a timestamp, or nothing. The stamp in a cursor is a RECEIPT, not
 * the cut (the id cuts, see `parseQueueBefore`), but a receipt this read never issued is a sign the caller assembled a
 * cursor by hand or copied it from another queue - so a composite whose stamp is not a date is refused by name rather
 * than quietly cut at its id. A row whose own stamp is not a date (a hand-edited file) makes the cursor BELOW it a bare
 * id, so the read never prints a stamp it would then refuse.
 */
export function queueCursorStampOk(stamp = "") {
  const text = String(stamp ?? "").trim();
  if (!text) return true;
  return Number.isFinite(Date.parse(text));
}

/** The cursor that names one finished row: `<its stamp>~<its id>`, or the id alone for a row that carries no stamp. */
export function queuePageCursor(task = {}) {
  const id = Math.floor(Number(task?.id) || 0);
  if (!(id > 0)) return null;
  const stamp = queueArchiveStamp(task);
  return stamp && queueCursorStampOk(stamp) ? `${stamp}~${id}` : String(id);
}

/**
 * A `before=` value as a cursor. Two spellings are accepted and they are the same cut: the composite the read answered
 * (`2026-12-30T11:00:00.000Z~195`) and the row id alone (`195`). THE ID IS THE CUT; the stamp rides as the receipt that
 * makes a cursor readable in a URL and is never compared with the row it names - a row can be rewritten by a settle or
 * removed by the cap between two pages, and its id is still the row's own name. What the stamp IS checked for is the
 * shape this read issues: a bare stamp is refused, and so is a composite whose stamp is not a timestamp, because two rows
 * can share a stamp and a page may not split one, and a caller that guessed wrong would either skip a row or be sent it
 * twice. A queue whose file carried no id at all is never a page either.
 */
export function parseQueueBefore(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return { ok: true, id: null, stamp: "", raw: "" };
  const at = text.lastIndexOf("~");
  if (at >= 0) {
    const id = Math.floor(Number(text.slice(at + 1)) || 0);
    if (!(id > 0)) return { ok: false, raw: text, why: "the part after `~` is not a row id" };
    const stamp = text.slice(0, at);
    if (!queueCursorStampOk(stamp)) {
      return { ok: false, raw: text, why: `the part before \`~\` (${JSON.stringify(stamp)}) is not the row's stamp as this read prints one` };
    }
    return { ok: true, id, stamp, raw: text };
  }
  if (/^\d+$/.test(text)) return { ok: true, id: Number(text), stamp: "", raw: text };
  return { ok: false, raw: text, why: "it is neither a row id nor a `<stamp>~<id>` cursor" };
}

/** Every finished row, newest id first: the order the pane draws them in, and the order a page walks. */
export function queueArchiveRows(tasks = []) {
  return (Array.isArray(tasks) ? tasks : [])
    .filter((t) => t && t.state === "done")
    .slice()
    .sort((a, b) => Number(b.id) - Number(a.id));
}

/**
 * How many finished rows a caller is asking one page for. Absent is the default page (the read that asks for a page
 * always sends `done`), a number that is not positive is the default, and one above the ceiling is clamped rather than
 * refused - the caller is asking for "the next rows" and a bound is this read's own job, exactly as it is for a head.
 */
export function queuePageWanted(options = null) {
  const raw = Math.floor(Number(options?.done) || 0);
  const want = raw > 0 ? raw : QUEUE_PAGE_DONE;
  return Math.max(1, Math.min(want, QUEUE_PAGE_MAX));
}

/**
 * ONE PAGE: at most `done` finished rows under `before`, the cursor for the page below it, and how many rows remain.
 *
 *   remain  how many finished rows the store holds BELOW the last row this page carried - the number the pane's own
 *           "N older tasks not shown" line prints, so the caption and the next press cannot disagree.
 *   more    whether there is one. `more: false` with `next: null` is the last page, and it says so plainly rather than
 *           answering an empty page a caller has to interpret.
 *   ok      false with a sentence when `before` is not a cursor this read answered.
 */
export function queueArchiveSlice(tasks = [], options = null) {
  const asked = queuePageWanted(options);
  const before = parseQueueBefore(options?.before);
  if (!before.ok) {
    return {
      ok: false,
      asked,
      error: `before= is not a page cursor: ${JSON.stringify(before.raw)}${before.why ? ` (${before.why})` : ""} - send the cursor the page read answered (its \`next\`, written "<the row's stamp>~<its id>"), or a row id on its own; a stamp alone cannot cut a page, because two rows can share one and a page must not split one`,
    };
  }
  const archive = queueArchiveRows(tasks);
  const pool = before.id === null ? archive : archive.filter((t) => Number(t.id) < before.id);
  const page = pool.slice(0, asked);
  const last = page.length ? page[page.length - 1] : null;
  const below = last ? pool.filter((t) => Number(t.id) < Number(last.id)).length : 0;
  return {
    ok: true,
    asked,
    before: before.raw || null,
    tasks: page,
    // NOTHING UNDER THIS PAGE IS A `next` OF NULL, never the cursor of a row with nothing beneath it: a caller that
    // reads `next` alone must not be handed a page it would keep asking for.
    next: below > 0 ? queuePageCursor(last) : null,
    remain: below,
    more: below > 0,
  };
}

/**
 * The cursor BENEATH A HEAD, and how many finished rows are under it: what a head answer carries as `page`, so the
 * pane's first press asks the archive for exactly the row after the last one it is drawing and never has to invent a
 * cursor of its own. A head that carried no finished row (a queue with nothing finished) has no cursor and no page.
 */
export function queueArchiveHead(tasks = [], carried = []) {
  const archive = queueArchiveRows(tasks);
  const page = queueArchiveRows(carried);
  const last = page.length ? page[page.length - 1] : null;
  if (!last) return { next: null, remain: archive.length, more: archive.length > 0 };
  const below = archive.filter((t) => Number(t.id) < Number(last.id)).length;
  return { next: below > 0 ? queuePageCursor(last) : null, remain: below, more: below > 0 };
}

// The base class: AssistantQueueOps sits between Assistant and AssistantBriefing, so the briefing methods still
// resolve on the instance and every queue method keeps the same `this`.
export class AssistantQueueOps extends AssistantBriefing {
  // ---- one assistant's task queue ------------------------------------------------------------
  //
  // The queue is per assistant and lives BESIDE its settings and its charter: state/assistants/<id>/queue.json. #1 is
  // not special here — there was never a queue to migrate, so its file sits at the same path as everyone else's. The
  // schema, the transitions and the derived flags live in ./assistant/queue.js; this class owns WHERE the file is and
  // the read-modify-write that journals and repaints.

  /** Where one assistant's queue file lives. The state directory is `this.file`'s own — never the charter's dirname. */
  queuePathOf(record) {
    const rec = record || this.assistantRecord();
    if (!rec) return null;
    return queuePathOf(path.dirname(this.file), rec.id);
  }

  /**
   * THE SPEND STORE BESIDE THE QUEUES (queue row 1331): `state/session-spend.json`, one entry per session id. It sits
   * beside the queues rather than inside one assistant's folder because a card's figures and its sessions' records are
   * the same fact, and the writer (lib/jobs.js) knows only the state directory. One instance per process, built on the
   * first read; a test or a tool with no state directory gets a store with no file, which writes nothing.
   */
  sessionSpendBook() {
    if (!this._sessionSpendBook) {
      const dir = this.file ? path.dirname(this.file) : null;
      this._sessionSpendBook = new SessionSpendStore({
        file: dir ? path.join(dir, SESSION_SPEND_FILE) : null,
        log: (m) => this.onLog(String(m)),
      });
    }
    return this._sessionSpendBook;
  }

  /**
   * The queue FILE's own stamp - mtime+size, the same pair `readQueueFile` caches on - for one assistant. It is what the
   * page compares to decide whether the pane's cached view is old, so a queue that moves gets one read and an unchanged
   * one gets none, instead of a read per board frame or a twenty-second clock that let five running rows draw as two.
   * One stat: `readQueueFile` answers from its own stat cache, so this adds no parse and no read.
   */
  queueStampOf(id = PRIMARY_ASSISTANT) {
    const rec = this.assistantRecord(id);
    if (!rec) return "";
    return readQueueFile(this.queuePathOf(rec)).stamp || "";
  }

  /**
   * Every display name a round gives one of its trees, keyed by the normalised path a row carries
   * (lib/round-tree-names.js). A READ: snapshots and row events share one in-memory index. The index is primed at
   * boot, updated by local queue writes and refreshed off-thread for edits made outside the panel.
   */
  roundNames() {
    return this.roundNameIndex.names();
  }

  writeQueue(file, tasks, nextId) {
    const written = writeQueueFile(file, tasks, nextId);
    this.roundNameIndex.write(file, written);
    return written;
  }

  /**
   * THE TREE QUESTION THE READS ASK, cached (queue row 1174). `decorateTasks` asks "is this row's tree still on disk"
   * for every row the pane can draw; a fresh checker per call stat-ed every row that names a tree on every read, and
   * the page reads the list on every board tick. One checker per assistant means a path is stat-ed at most once per
   * `TREE_READ_TTL_MS`, whatever read asks for it, and the second decorate `queueView` runs for the digest is free.
   *
   * The prune's own `treeChecker()` below stays a per-pass memo: it decides a WRITE (a cleared binding), and a cached
   * `gone` from a minute ago is the wrong basis for one.
   */
  treeReadChecker() {
    if (!this._treeReadChecker) this._treeReadChecker = createTreeChecker();
    return this._treeReadChecker;
  }

  /**
   * THE UNFINISHED TODOS OF ONE TREE (queue row 1625): `{total, done, dropped, doing, open}` for the list the panel
   * keeps at that path, or null when there is no store to read. A tree with no list is `0 open` rather than null - the
   * store answered, and the answer was "nothing written down" - while a panel with no todo store at all is null, so the
   * card never claims a count nobody measured.
   */
  todoCountsAt(treePath, project = null) {
    if (!this.todos || typeof this.todos.keyFor !== "function") return null;
    // THE ROW'S PROJECT TRAVELS WITH THE PATH: a tree the scan has not listed yet resolves to no project by itself, and
    // the key it would then miss is the list the worker was actually handed.
    const key = this.todos.keyFor({ project: project || null, path: treePath });
    if (!key) return { total: 0, done: 0, dropped: 0, doing: 0, open: 0 };
    const rec = typeof this.todos.list === "function" ? this.todos.list(key) : null;
    if (!rec) return { total: 0, done: 0, dropped: 0, doing: 0, open: 0 };
    return todoCounts(rec.items || []);
  }

  /** Everything a queue read needs from the board: the runs by thread and the scanned row for a worktree. */
  queueContext() {
    const jobs = typeof this.jobs?.list === "function" ? this.jobs.list() : [];
    const rows = typeof this.getRows === "function" ? this.getRows() : [];
    const byPath = new Map();
    for (const r of rows) {
      const key = normPath(r?.path);
      if (key && !byPath.has(key)) byPath.set(key, r);
    }
    return {
      jobs,
      rows,
      isLive: (thread) => jobs.some((j) => String(j.thread || "") === String(thread || "") && isLive(j)),
      rowFor: (task) => {
        const key = normPath(task?.worktree);
        return key ? byPath.get(key) || null : null;
      },
      // A row parked on a permission record (lib/turnover-ask.js): the hold answers from the record's own state, so a
      // deny or an expiry releases the row on the next settle. The server injects the reader; no reader means the hold
      // reads `unchecked` rather than being guessed at.
      permissionStatus: (id) => {
        if (typeof this.permissionStatus !== "function") return null;
        const key = String(id || "").trim();
        return key ? this.permissionStatus(key) : null;
      },
    };
  }

  /**
   * The children reader every queue read shares: the scanned rows' recorded parents, the queue rows that name each
   * child's tree, and the job store for the thread that ran there. `tasks` is the set the caller already read - the
   * one queue for a tab, the whole board's claims for the sweep - so a container lists a child whose row lives in
   * another assistant's queue without a second file read. `landedFor` is the content proof, supplied only by the
   * settle; a read-only decorate leaves it null, which the child's entry says rather than guessing.
   */
  childrenReader(tasks, ctx, { landedFor = null } = {}) {
    const rows = Array.isArray(ctx?.rows) ? ctx.rows : [];
    const jobs = Array.isArray(ctx?.jobs) ? ctx.jobs : [];
    const index = buildChildrenIndex({ rows, jobs, tasks });
    return (task, row) => childrenOf(task, row, { rows, jobs, tasks, landedFor, index });
  }

  /**
   * THE VIEW A WRITE ANSWERS WITH (queue row 1675).
   *
   * A POST that changes ONE row used to answer the assistant's WHOLE store, because the pane caches what it is handed
   * and a write must not make it re-read: measured on the live store, a write's answer was 464,497 bytes against the
   * head read's 40,076 - eleven times the read the pane actually draws from, for a change that is one row. The pane
   * already draws a HEAD (`queueIsHead`, public/board/queue-detail.js), merges the archive pages it holds under it,
   * and keeps the older rows in their own record, so a head-shaped answer is the same answer the pane's own read
   * would have fetched - one press instead of one store.
   *
   * What a caller still gets: the row it wrote (`task`), the store's counts, the file's stamp (so the pane's
   * moved-stamp gate stays quiet), the archive cursor under the page (`page`), and every OPEN row - so a queued or
   * running row is never missing from the answer. What it no longer gets: every finished row's body, every finished
   * row, and the digest. A script that needs the whole store after a write reads `GET ?assistantId=<id>`, which is
   * the read that exists for it.
   */
  writeView(id) {
    return this.queueView(id, null, { head: QUEUE_HEAD_DONE });
  }

  /**
   * One assistant's queue, decorated and counted. A read: nothing is written and nothing is journalled. The tab and
   * the preamble both come through here, so a task reads the same in both places — a second decoration with its own
   * rules is how the tab and the digest start disagreeing about which task is stale.
   */
  queueView(id = PRIMARY_ASSISTANT, context = null, options = null) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    if (out.error) this.onLog(`assistant: could not read ${file} (${out.error}) — ${rec.name}'s queue reads empty this time`);
    // ONE CONTEXT PER READER, NOT PER QUEUE. `queueContext()` summarises every job (`jobs.list()`) and indexes every
    // row; the GET below asks for EVERY assistant's queue, so a panel with four of them built that same summary four
    // times per request - measured 2026-11-25 in a real browser: /api/assistant/queue at 373 KB and 5.5s, the slowest
    // call the page made in 25 seconds of idle polling. A caller that already has a context passes it in.
    const ctx = context || this.queueContext();
    // THE WARM HEAD IS AN OPTION, NEVER THE DEFAULT (queue row 1615). A caller that asks for it gets the open rows and
    // the newest page of finished ones, light; every existing caller - the element, the pipeline window, the waves
    // driver, every script - passes no options and reads the whole queue exactly as it did.
    const head = queueHeadCount(options);
    // The rows the decoration runs over: the whole store for a full view, the carried page for a head.
    const carried = head ? queueHeadCarry(out.tasks, head) : out.tasks;
    // `jobs` rides in as well as `isLive`: a row names its RUN now, and the running/stale verdict is that run's status,
    // not the thread's. Without the store a row with a run id could only be guessed at, and the tab would disagree with
    // the digest about which row is live.
    const tasks = withTaskInitiatives(
      decorateTasks(carried, {
        isLive: ctx.isLive,
        rowFor: ctx.rowFor,
        jobs: ctx.jobs,
        permissionStatus: ctx.permissionStatus,
        childrenFor: this.childrenReader(carried, ctx),
        treeExists: this.treeReadChecker(),
        // THE UNFINISHED TODOS A CAPPED ROW CARRIES (queue row 1625): the count on the card is the tree's own list, read
        // through the same store the strip draws, so a manager deciding whether to press Continue sees what is left.
        todoCountsOf: (treePath, project) => this.todoCountsAt(treePath, project),
      }),
      // THE TASK'S INITIATIVE, resolved from the store the Initiatives tab writes (lib/initiative-task.js): the queue
      // chip reads it off the task the way the pipeline chip reads `pipelineRun`, so the pane needs no second read and
      // cannot disagree with the tab. A panel with no store stamps the reason instead of an empty list. The wave store
      // rides along so a row that carries only its `waveId` (written before the write door stored the initiative) still
      // draws its chip: the wave names the initiative, and row 992 is exactly that case.
      this.initiatives,
      this.waves,
    );
    // THE SPEND EACH CARD KEEPS AFTER ITS SESSIONS ARE GONE (queue row 1331). The chip's figures are read out of the
    // gateway's store by session id, so a cleaned-up or detached session takes its figure with it; lib/jobs.js writes
    // one entry per session to state/session-spend.json as turns settle, and the row carries the entries for its own
    // card here. ONE read of the store per view, not one per row: the snapshot is taken once and filtered in memory.
    const spend = this.sessionSpendBook();
    const spendRows = spend.snapshot();
    const tasksWithSpend = tasks.map((task) => {
      const recorded = sessionSpendFor(spendRows, rec.id, task && task.id);
      return recorded.length ? { ...task, sessionSpend: recorded } : task;
    });
    const s = this.settingsFor(rec.id);
    return {
      assistantId: rec.id,
      name: rec.name,
      thread: rec.threadId,
      file: String(file).replace(/\\/g, "/"),
      found: out.found,
      error: out.error || null,
      // The file's own mtime+size, as the read that built this view saw it. The page keeps it beside the view and
      // compares it with `assistantList`'s `queueStamp` on every paint: a queue that moved is re-read, one that did not
      // is not. A view with no stamp (the file is not there) is "" - which is "no evidence", never "unchanged".
      stamp: out.stamp || "",
      // A HEAD SAYS WHAT IT LEFT OUT, in two numbers the pane prints instead of guessing: the page of finished rows it
      // carries (`head`) and how many it actually carried (`done`, which is under `head` when the queue holds less).
      // The counts below are still the whole store's, so a truncated list never reads as a smaller queue.
      ...(head ? { head, done: tasksWithSpend.filter((t) => t && t.state === "done").length } : {}),
      // ...AND WHERE THE ARCHIVE UNDER IT BEGINS (queue row 1616): the cursor for the first page below this one, and
      // how many finished rows are under it. The pane's press sends this cursor back, so neither the page nor the pane
      // has to decide which row the boundary sits on.
      ...(head ? { page: queueArchiveHead(out.tasks, carried) } : {}),
      tasks: head ? tasksWithSpend.map(queueHeadRow) : tasksWithSpend,
      // THE COUNTS ARE THE STORE'S OWN, never the page's: for a head they are counted over the decorated carried rows
      // plus the raw ones it left out, which is the same set of states and the same two derived flags a full read
      // counts (see `queueHeadCounted`).
      counts: queueCounts(head ? queueHeadCounted(out.tasks, carried, tasksWithSpend) : tasksWithSpend),
      // The digest is the preamble's, built over every row (queueDigest). A head is a pane's paint and no turn reads it,
      // so a head builds none - which is a third of the read's own work on a 200 row queue.
      digest: head ? [] : queueDigest(tasksWithSpend, { size: s.queueDigestSize, decorated: true, label: "Your task queue", by: rec.id }),
    };
  }

  /**
   * ONE PAGE OF THE ARCHIVE, APPENDED TO THE OPEN SET (queue rows 1616 and 1649).
   *
   * `?done=<n>` asks for a page of the archive, and the archive is what sits UNDER the open rows: answering the page
   * alone replaced the queue with it, so every queued and running row vanished and the newest rows were cut with them
   * (measured 2026-12-30 on the live store: `?assistantId=assistant-3` answered 200 rows with its open rows listed,
   * `&done=500` answered 187 rows, none of them open, newest id 1638 where the store held 1648). A manager asking "what
   * is open" with the second URL was told nothing was. So the page is the OPEN rows - all of them, whatever `done` and
   * whatever `before` say - and then the page, in the file's order for the open rows and the archive's own order for the
   * page. `before` cuts only the ARCHIVE; it never cuts an open row.
   *
   * A TRUNCATED ANSWER SAYS SO IN ITS OWN FIELDS (queue row 1649): `total` is the store's own row count and `truncated`
   * is "this answer carries fewer rows than the store holds". It is the one read that can be smaller than the queue
   * without lying about it: `done` larger than the archive with no `before` carries every row and reads
   * `truncated: false`, and a page carries its part and reads `truncated: true` with the open rows intact.
   *
   * It is shaped like the head and for the same reasons: no assistant state (the board's frames carry that), no digest
   * (no turn reads a pane's paint), a row is `queueHeadRow` - every field a card draws, none of the bodies, and
   * `summary: true` so the row's fold asks for its own record - and the counts are counted over the DECORATED page plus
   * the raw rows it did not carry, which is the whole store's numbers one decoration lighter.
   *
   * `{ ok: false, error }` is a `before=` that is not a cursor this read answered; the route answers it 400 with the
   * same sentence rather than quietly starting from the top, which would be a page the caller did not ask for.
   */
  queuePageView(id = PRIMARY_ASSISTANT, options = null, context = null) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    if (out.error) this.onLog(`assistant: could not read ${file} (${out.error}) - ${rec.name}'s queue reads empty this time`);
    const slice = queueArchiveSlice(out.tasks, options);
    if (slice.ok === false) return { ok: false, error: slice.error };
    const ctx = context || this.queueContext();
    // THE OPEN SET IS CARRIED, NEVER REPLACED (queue row 1649). It goes through the same decoration as the page, with
    // the same readers the head uses (`todoCountsOf` included), so an open row reads the same here as it does in a head
    // or a full read - that is what makes "the open rows are identical" true of the row, not only of its id.
    const openRows = out.tasks.filter((t) => t && t.state !== "done");
    const counted = [...openRows, ...slice.tasks];
    const decorated = withTaskInitiatives(
      decorateTasks(counted, {
        isLive: ctx.isLive,
        rowFor: ctx.rowFor,
        jobs: ctx.jobs,
        permissionStatus: ctx.permissionStatus,
        childrenFor: this.childrenReader(counted, ctx),
        treeExists: this.treeReadChecker(),
        todoCountsOf: (treePath, project) => this.todoCountsAt(treePath, project),
      }),
      this.initiatives,
      this.waves,
    );
    const spendRows = this.sessionSpendBook().snapshot();
    const withSpend = decorated.map((task) => {
      const recorded = sessionSpendFor(spendRows, rec.id, task && task.id);
      return recorded.length ? { ...task, sessionSpend: recorded } : task;
    });
    const onPage = new Set(slice.tasks.map((t) => String(t && t.id)));
    const pageRows = withSpend.filter((t) => onPage.has(String(t && t.id)));
    return {
      ok: true,
      assistantId: rec.id,
      name: rec.name,
      thread: rec.threadId,
      file: String(file).replace(/\\/g, "/"),
      found: out.found,
      error: out.error || null,
      stamp: out.stamp || "",
      // WHAT THE STORE HOLDS, AND WHETHER THIS ANSWER IS ALL OF IT (queue row 1649). Two fields, because a page that
      // draws 35 of 200 rows has to say so where a caller reads it, not only in `page.remain` under it.
      total: out.tasks.length,
      truncated: withSpend.length < out.tasks.length,
      // THE PAGE SAYS WHAT IT IS AND WHERE THE NEXT ONE BEGINS. `done` is how many rows it actually carried (under
      // `asked` when the archive ran out), `more: false` with `next: null` is the last page, and `remain` is what the
      // store still holds below it - the same number the pane's "N older tasks not shown" line prints.
      page: {
        done: pageRows.length,
        asked: slice.asked,
        before: slice.before,
        next: slice.next,
        remain: slice.remain,
        more: slice.more,
      },
      // THE OPEN ROWS FIRST, THEN THE PAGE (queue row 1649). `counted` is already that order, so the shipped list is the
      // decorated one as it stands: a read never re-orders what the pane is about to sort itself, and it never drops a
      // row it did not page for.
      tasks: withSpend.map(queueHeadRow),
      counts: queueCounts(queueHeadCounted(out.tasks, counted, withSpend)),
    };
  }

  /**
   * ONE ROW, IN FULL, for the disclosure a head row cannot print (queue row 1615): `detail` is exactly the field the
   * head drops, and the rest of the bodies (the tree history, the run ledger, the SPAWN receipt) come with it. Same
   * decoration as `queueView`, over one row, so a row opened from a head and a row opened from a full read draw the
   * same card. `null` for an id this queue does not carry - the caller names the queue it read, as every read here does.
   */
  queueRowView(id = PRIMARY_ASSISTANT, taskId = null, context = null) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    const task = out.tasks.find((t) => Number(t.id) === Number(taskId)) || null;
    if (!task) return null;
    const ctx = context || this.queueContext();
    const tasks = withTaskInitiatives(
      decorateTasks([task], { isLive: ctx.isLive, rowFor: ctx.rowFor, jobs: ctx.jobs, permissionStatus: ctx.permissionStatus, childrenFor: this.childrenReader([task], ctx), treeExists: this.treeReadChecker() }),
      this.initiatives,
      this.waves,
    );
    const spendRows = this.sessionSpendBook().snapshot();
    const withSpend = tasks.map((row) => {
      const recorded = sessionSpendFor(spendRows, rec.id, row && row.id);
      return recorded.length ? { ...row, sessionSpend: recorded } : row;
    });
    return {
      assistantId: rec.id,
      name: rec.name,
      thread: rec.threadId,
      file: String(file).replace(/\\/g, "/"),
      found: out.found,
      error: out.error || null,
      stamp: out.stamp || "",
      // The store's counts, from one decorated row and the rest read raw - the same arithmetic a head uses, so the
      // pane's caption does not move when a row is opened.
      counts: queueCounts(queueHeadCounted(out.tasks, [task], withSpend)),
      tasks: withSpend,
    };
  }

  /**
   * EVERY QUEUE ROW THE PANEL CAN SEE, flattened, for the one read that has to judge a wave's membership and its
   * project: the wave suggestion (lib/wave-suggest.js). Raw rows, not the decorated view: the ranking reads `waveId`,
   * `state`, `files`, `project`, `worktree` and `threadTrees`, all of which are the file's own fields, and the
   * decoration per assistant would cost a jobs summary per queue for facts nothing here asks.
   *
   * A queue that cannot be read contributes nothing, exactly as it does to the wave lane (routes/waves.js
   * `queueRows`): one unreadable file must not fail a suggestion for another assistant's row.
   */
  queueBoardTasks() {
    const out = [];
    for (const rec of Array.isArray(this.assistants) ? this.assistants : []) {
      if (!rec || !rec.id) continue;
      let read = null;
      try {
        read = readQueueFile(this.queuePathOf(rec));
      } catch {
        read = null;
      }
      for (const task of Array.isArray(read?.tasks) ? read.tasks : []) out.push(task);
    }
    return out;
  }

  /**
   * The candidate waves and initiatives for ONE row, as the no wave chip asks for them. A read: nothing is written,
   * and the row's own `waveId` is untouched - the chip shows what the row could join, and the reader's press is the
   * only write.
   */
  queueSuggestFor(id = PRIMARY_ASSISTANT, taskId = null) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const out = readQueueFile(this.queuePathOf(rec));
    const task = out.tasks.find((t) => Number(t.id) === Number(taskId)) || null;
    if (!task) return { ok: false, error: `no task #${taskId} in ${rec.name}'s queue` };
    return {
      ok: true,
      taskId: task.id,
      title: task.title,
      suggest: suggestWaves({ task, waves: this.waves, initiatives: this.initiatives, tasks: this.queueBoardTasks() }),
    };
  }

  /**
   * The compact queue digest a wake's preamble carries. Empty when the assistant's queue is empty. The digest's own
   * first line is the header ("Your task queue (N queued ...)"), so this adds the blank line and nothing else — a
   * second label above it read as two headings over one list.
   */
  queueBriefing(id = PRIMARY_ASSISTANT) {
    const view = this.queueView(id);
    if (!view.digest.length) return [];
    return ["", ...view.digest];
  }

  /**
   * The Assistant Director's half of the preamble: EVERY assistant's queue, plus the three conditions the job
   * exists to find, already computed. A director that had to open six files (or six tabs) to learn which queue holds
   * the dead run would spend its turn reading instead of routing, and the panel's own preamble is the only carrier
   * a turn has.
   *
   * The rows are the SAME decorated digest the owning assistant reads (`queueDigest` + `decorateTasks`), so a row
   * cannot read `LIVE` here and `STALE` on its own tab. Each assistant's block names its role and what it holds, and
   * a queue with no open rows is SAID rather than omitted: "empty" is a fact the director is asked to check.
   *
   * The signals are deliberately short and de-duplicated by the digest's own facts — one line per condition, naming
   * the queue, the row and the evidence. The director still has to judge; the briefing does not decide for it.
   */
  crossQueueBriefing(selfId = PRIMARY_ASSISTANT) {
    const ctx = this.queueContext();
    const now = this.nowMs();
    const lines = ["", "Every assistant's queue (the whole panel, not only your own):"];
    const signals = [];
    for (const rec of this.roster()) {
      const who = String(rec.id || PRIMARY_ASSISTANT);
      const roleName = this.roleNameOf(rec) || "Assistant";
      const own = who === String(selfId) ? " (your own)" : "";
      const out = readQueueFile(this.queuePathOf(rec));
      if (out.error) {
        lines.push(`- ${rec.name} — ${roleName}${own}: its queue could not be read (${clip(out.error, 160)}) — treat it as unknown, not empty.`);
        continue;
      }
      const decorated = decorateTasks(out.tasks, {
        isLive: ctx.isLive,
        rowFor: ctx.rowFor,
        jobs: ctx.jobs,
        permissionStatus: ctx.permissionStatus,
        childrenFor: this.childrenReader(out.tasks, ctx),
        treeExists: this.treeReadChecker(),
      });
      const digest = queueDigest(decorated, {
        // A queue digest is a summary, not the file: eight queued rows per assistant is enough to route by, and the
        // owning assistant reads its own queue in full on its own turn.
        size: 8,
        decorated: true,
        label: `${rec.name} — ${roleName}${own}`,
        by: rec.id,
      });
      if (!digest.length) {
        lines.push(`- ${rec.name} — ${roleName}${own}: queue empty (0 open rows).`);
        continue;
      }
      lines.push(...digest);
      const open = decorated.filter((t) => t.state !== "done");
      // Which projects and trees this assistant is holding. A row's tree is in the digest; its PROJECT is the word
      // that makes a queue comparable to the board, and this is where the director reads it.
      const holds = [];
      for (const t of open) {
        const place = String(t.project || "").trim() || String(t.worktree || "").trim();
        if (place && !holds.includes(place)) holds.push(place);
      }
      if (holds.length) lines.push(`  holds: ${holds.slice(0, 8).map((h) => clip(h, 100)).join(", ")}${holds.length > 8 ? ` … +${holds.length - 8}` : ""}`);
      for (const t of open) {
        if (t.state === "running" && t.stale) {
          signals.push(`- ${rec.name} #${t.id} — running, but ${t.staleWhy || "its thread has no live run"} (tree ${clip(t.worktree || "none", 80)}): the run died.`);
        }
        if (t.state === "parked") {
          const since = Date.parse(String(t.hold?.since || ""));
          const age = Number.isFinite(since) ? Math.max(0, Math.round((now - since) / 60_000)) : null;
          if (age !== null && age >= 60) {
            signals.push(`- ${rec.name} #${t.id} — parked ${age} min on ${t.hold?.kind || "a manual hold"}${t.hold?.value ? ` ${clip(t.hold.value, 60)}` : ""}${t.reason ? `: ${clip(t.reason, 100)}` : ""}.`);
          }
        }
        if (t.state === "queued" && !t.conflict && !t.waitingOn) {
          signals.push(`- ${rec.name} #${t.id} — queued and startable${t.project ? ` in ${clip(t.project, 40)}` : ""}: ${clip(t.title, 100)}.`);
        }
      }
    }
    lines.push("", "Signals for this pass (judge each one, do not re-read it as a to-do list):");
    lines.push(
      ...(signals.length
        ? signals.slice(0, 24)
        : ["- none: every open row is live, validly held, or cleanly queued."]),
    );
    if (signals.length > 24) lines.push(`- … and ${signals.length - 24} more: the queues above carry them.`);
    return lines;
  }

  /**
   * Whether THIS turn carries the queue digest. A wake is gated by `queueSweepEveryNWakes`; a turn the reader asked for
   * always carries it, because the person waiting for an answer should not be told the queue is not due yet. The gate
   * counts wakes only, so a reader's message neither spends nor resets the count.
   */
  queueDigestForTurn(id = PRIMARY_ASSISTANT, origin = null) {
    if (origin?.kind !== "assistant-wake") return true;
    return this.queueDigestDue(id);
  }

  /**
   * Whether this wake should carry the digest. `queueSweepEveryNWakes` is the knob: 2 (the default) means one wake
   * in two, 1 means every wake, N means one wake in N. Only wakes count — a reader's own message is not a sweep, and
   * the person asking a question should not be told to wait for one.
   */
  queueDigestDue(id = PRIMARY_ASSISTANT) {
    const s = this.settingsFor(id);
    const n = Math.max(1, Math.min(20, Number(s.queueSweepEveryNWakes) || 2));
    const key = String(this.assistantRecord(id)?.id || id);
    const tick = (this.queueWakeTicks.get(key) || 0) + 1;
    this.queueWakeTicks.set(key, tick);
    return n === 1 || tick % n === 0;
  }

  // The board's turn gate used to live here: `boardForTurn` sent a full digest on four kinds of turn and a one-line
  // marker on every other sweep. The digest is an append-only tail now (see `digest` further down, and
  // lib/assistant/digest-tail.js): one small message per turn, a state token per item, and no text for a row that
  // has not moved. There is nothing left for a gate to save, so the gate is gone and every turn appends one message.

  /**
   * Eager completion on the sentry's clock. Every running task whose thread has no live run is settled by the facts
   * the board already holds: a landed tree becomes done by "panel"; a failed run goes back to queued with attempts+1
   * and the reason; a done-but-unmerged run stays running and STALE for the assistant to judge. A task nobody is
   * running is never invented into a completion.
   *
   * A task ON a pipeline is driven here first (lib/task-pipeline-drive.js): its stage's run settles the STAGE, the
   * row is written forward to the next one, and — when the reader has allowed unattended starts — the front row's
   * stage is started as a turn. The settle below still judges every row it always judged, which is what keeps a row
   * with no pipeline on exactly the path it had before the driver existed.
   */
  sweepQueues() {
    if (this.queueSweepPending) {
      if (!this.queueSweepNext) {
        this.queueSweepNext = this.queueSweepPending.then(
          () => { this.queueSweepNext = null; return this.sweepQueues(); },
          (err) => { this.queueSweepNext = null; throw err; },
        );
      }
      return this.queueSweepNext;
    }
    const cache = new Map();
    const run = () => {
      try {
        return this.sweepQueuesPass(cache);
      } catch (err) {
        if (!err || !err.treeFactsPending) throw err;
        return err.treeFactsPending.then(run);
      }
    };
    const result = run();
    if (!result || typeof result.then !== "function") return result;
    const pending = Promise.resolve(result).finally(() => { if (this.queueSweepPending === pending) this.queueSweepPending = null; });
    this.queueSweepPending = pending;
    return pending;
  }

  /**
   * THE SWEEP'S CHANGE SIGNALS, all cheap to read and together covering every mutation path that can alter the
   * replay fingerprint: the queue files' own stamps (the same stat pair `readQueueFile` cached its parse on,
   * carried on the reads this pass just made), the bundle file's stat, the spawn setting each queue is judged
   * by, and the two in-memory stores' write counters - `revision` on the job store (lib/jobs.js) and
   * `generation` on the row store (lib/store.js, injected as `getRowsVersion`). A store that cannot vouch for
   * its own writes - a test's fake jobs, a host that wired no counter - answers null, and a null signal is
   * never reused: the pass rebuilds exactly as it did before the memo existed.
   */
  sweepSignals(queues) {
    const jobsRevision = this.jobs && Number.isInteger(this.jobs.revision) ? this.jobs.revision : null;
    const rowsGeneration = typeof this.getRowsVersion === "function" ? this.getRowsVersion() : null;
    if (jobsRevision === null || rowsGeneration === null) return null;
    return [
      queues.map(({ file, out }) => `${file}=${out.stamp}`).join(","),
      fileStamp(this.config.pipelineBundleFile),
      queues.map(({ rec }) => `${rec.id}:${this.settingsFor(rec.id).spawn}`).join(","),
      `jobs:${jobsRevision}`,
      `rows:${rowsGeneration}`,
    ].join("|");
  }

  sweepQueuesPass(factsCache) {
    // One read of the bundle for the whole pass: every queue is driven against the same file the window draws from,
    // and a reader who re-exports it while the panel runs gets the new graph on the next tick. A refused bundle is
    // passed as null, which the driver reports as `unresolved` — never as "the assistant decides".
    const source = syncTiming.measure("pipeline bundle read", () => readBundle(this.config.pipelineBundleFile));
    const bundle = source.ok ? source.bundle : null;
    const at = new Date(this.nowMs());
    // Every queue is READ before any is driven: a tree is a directory on the disk, and the claim on it is global
    // (lib/task-pipeline-drive.js §3.5), so one row's start has to see the other queue's rows too.
    const queues = syncTiming.measure("pipeline queue reads", () => {
      const found = [];
      for (const rec of this.assistants) {
        const file = this.queuePathOf(rec);
        const out = readQueueFile(file);
        if (out.found) found.push({ rec, file, out });
      }
      return found;
    });
    const claims = queues.flatMap((q) => q.out.tasks);
    // A worker read suspends and replays the driver. Never carry Git facts across a change to
    // the queues or job lifecycle that the driver is deciding about.
    //
    // THE SNAPSHOT BEHIND THAT FINGERPRINT IS REBUILT ONLY WHEN THE WORLD MOVED. Measured on the panel's own
    // log (2026-12-19): the fingerprint is a multi-megabyte JSON.stringify over the parsed pipeline bundle and
    // every job and row, and `queueContext()` reads every job and row into a fresh snapshot - a replay of this
    // pass paid for both again, on a box whose event loop was already stalled. The signals above answer "would
    // the fingerprint come out byte-identical to the last pass's" for a fraction of that cost: when they all
    // stand still, the last pass's `ctx` and `basis` are reused verbatim - no `queueContext()` call, no
    // stringify - and the comparison below sees the identical string and keeps the cached facts, exactly as a
    // rebuild that changed nothing would have. The bundle and queue reads still run every pass: they are
    // stat-cached, and they are where the signals' stamps come from.
    const signal = this.sweepSignals(queues);
    const memo = this._sweepMemo;
    const reuse = signal !== null && memo && memo.signal === signal;
    const ctx = reuse ? memo.ctx : syncTiming.measure("pipeline job and row snapshot", () => this.queueContext());
    const basis = reuse
      ? memo.basis
      : syncTiming.measure("pipeline replay fingerprint", () => JSON.stringify({
        queues: queues.map(({ file, out }) => [file, out.nextId, out.tasks]),
        bundle: source,
        settings: queues.map(({ rec }) => [rec.id, this.settingsFor(rec.id).spawn]),
        jobs: ctx.jobs.map((job) => [job.id, job.thread, job.status, job.startedAt, job.endedAt, job.finalMessage, job.summary, job.lastLine]),
        rows: ctx.rows.map((row) => [row?.path, row?.verdict, row?.verdictHead, row?.verdictStale, row?.head, row?.behind, row?.remoteBranch, row?.parent, row?.parentSha, row?.pr?.state, row?.pr?.number, row?.pr?.headRefOid, row?.pr?.mergeable, row?.prLast?.number]),
      }));
    if (!reuse && signal !== null) this._sweepMemo = { signal, ctx, basis };
    if (factsCache.basis !== basis) {
      factsCache.clear();
      factsCache.basis = basis;
      factsCache.observations = new Map();
      factsCache.reads = new Map();
      factsCache.validated = false;
      factsCache.validationRetries = 0;
    }
    const observe = (kind, key, value) => {
      const observed = factsCache.observations;
      const id = `${kind}:${key}`;
      const snapshot = JSON.stringify(value);
      if (observed.has(id) && observed.get(id) !== snapshot && factsCache.size) {
        factsCache.clear();
        observed.clear();
        factsCache.reads.clear();
        factsCache.validated = false;
        throw { treeFactsPending: Promise.resolve() };
      }
      observed.set(id, snapshot);
      return value;
    };
    // Read only the trees a stage is about to start or settle on. A quiet pass costs no subprocess at all (§7.3);
    // cached readings are confirmed before the completed pass writes anything.
    const treeOf = (treePath) => {
      const key = String(treePath || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      if (!key) return null;
      if (factsCache.has(key)) return factsCache.get(key);
      const read = () => this.treeFactsOf(treePath);
      factsCache.reads.set(key, read);
      factsCache.validated = false;
      throw { treeFactsPending: read().then((facts) => factsCache.set(key, facts)) };
    };
    const pinReader = (operation, args) => {
      const key = `pin:${JSON.stringify([operation, args])}`;
      if (factsCache.has(key)) return factsCache.get(key);
      const read = () => this.readPipelinePin(operation, args);
      factsCache.reads.set(key, read);
      factsCache.validated = false;
      throw { treeFactsPending: read().then((value) => factsCache.set(key, value)) };
    };
    // THE LOCAL COMMIT a research row's settle reads (lib/assistant/landed.js): the commits its branch holds that its
    // parent does not, by cherry and tree equality. The settle is synchronous, so the same read-once-and-replay shape
    // the tree facts use applies: a missing read is thrown back to the sweep, which restarts the pass with it cached.
    const localCommitReader = (task) => {
      const key = `localcommit:${normPath(task?.worktree)}`;
      if (factsCache.has(key)) return factsCache.get(key);
      const read = () => localCommit({ tree: task?.worktree || null });
      factsCache.reads.set(key, read);
      factsCache.validated = false;
      throw { treeFactsPending: read().then((value) => factsCache.set(key, value)) };
    };
    // THE REVIEWED PR a review row waits on, read through the PR field the scan already stamped with lib/project.js
    // `prFor`: a board row whose PR number matches and whose PR page names the ref's owner/repo. No second `gh` call
    // and no second PR read - the settle asks the board what the board already knows, and a PR no row carries reads
    // as no answer, which never closes the row.
    const reviewPrReader = (ref) => {
      const owner = String(ref?.owner || "").toLowerCase();
      const repo = String(ref?.repo || "").toLowerCase();
      const hit = (ctx.rows || []).find((r) => {
        if (!r || !r.pr || Number(r.pr.number) !== Number(ref?.number)) return false;
        const url = String(r.prUrl || "").toLowerCase();
        if (!url) return false;
        return url.includes(`/${owner}/${repo}/`) || url.includes(`/projects/${owner}/repos/${repo}/`);
      });
      const value = hit
        ? { number: Number(hit.pr.number), state: String(hit.pr.state || "").toUpperCase() || null, headSha: String(hit.head || "").trim() || null }
        : null;
      return observe("reviewpr", String(ref?.ref || ""), value);
    };
    // ONE ASYNC READ, cached per pass and replayed by the sweep: the shape the local-commit reader already uses, named
    // once for the three readers a close now needs (a child's content, the base's move, the stale PR's re-read).
    const readOnce = (kind, key, read) => {
      const id = `${kind}:${key}`;
      if (factsCache.has(id)) return factsCache.get(id);
      factsCache.reads.set(id, read);
      factsCache.validated = false;
      throw { treeFactsPending: read().then((value) => factsCache.set(id, value)) };
    };
    // WHETHER A TREE'S WORK IS IN ITS PARENT BY CONTENT (landed.js `judgeLanded`: ancestor, identical tree, then
    // cherry patch-id - never an ahead-by-N count) AND THAT PARENT'S BRANCH IS ON THE REMOTE. Both halves are required:
    // a parent that only exists on this box can be the only copy of the child's work, so it is not a landing.
    const treeLandedReader = ({ tree, branch, parentBranch, parentOnRemote }) =>
      readOnce("treelanded", `${normPath(tree)}|${branch}|${parentBranch}`, async () => {
        const proof = await judgeLanded({ tree, branch, base: parentBranch, pr: null });
        const landed = Boolean(proof.landed && parentOnRemote === true);
        return { landed, parentOnRemote, why: String(proof.why || "") };
      });
    const childLandedFor = (task, row) => {
      const parent = String(row?.parent || "").trim();
      if (!parent) return { landed: false, parentOnRemote: null, why: "no parent branch is recorded for the tree" };
      return treeLandedReader({ tree: row?.path, branch: row?.branch, parentBranch: parent, parentOnRemote: String(row?.remoteBranch || "") === "exists" });
    };
    // THE CHILDREN OF THE CONTAINER, each judged by content against the row's OWN tree. `childrenOf` carries the
    // thread and state for the display; `landed` is the proof the close gate reads.
    const childrenFor = this.childrenReader(claims, ctx, {
      landedFor: ({ child, row }) =>
        treeLandedReader({ tree: child?.path, branch: child?.branch, parentBranch: row?.branch, parentOnRemote: String(row?.remoteBranch || "") === "exists" }),
    });
    // THE STALE MERGED VERDICT'S RE-READ. Only asked when the row's stamped verdict head no longer matches its tip; a
    // number the row or its last PR carries is what the host is asked for, and no number is no read.
    const prReadFor = (task, row) => {
      const number = Number(row?.pr?.number || row?.prLast?.number);
      if (!Number.isFinite(number) || number <= 0 || typeof this.readPr !== "function") return null;
      return readOnce("prread", `${number}|${row?.head || ""}`, async () => {
        const out = await this.readPr({ number, project: row?.project || task?.project || null, task, row });
        if (!out || out.ok !== true || !out.pr) return null;
        return {
          number,
          state: String(out.pr.state || "").toUpperCase() || null,
          headSha: String(out.pr.headRefOid || "").trim() || null,
          mergeable: String(out.pr.mergeable || "").toUpperCase() || null,
          mergeStateStatus: String(out.pr.mergeStateStatus || "").toUpperCase() || null,
        };
      });
    };
    // HAS THE BASE MOVED PAST THE CUT POINT? The cut book's sha is the point, the row's own base ref is the base (a
    // fleet project may measure dev, not main), and an unrecorded cut point answers `moved: null` - never a close.
    const baseMovedFor = (task, row) => {
      const cut = String(row?.parentSha || "").trim();
      if (!row?.path || !cut) return { moved: null, why: "the cut point is not recorded, so the base cannot be proved to have moved past it" };
      return readOnce("basemoved", `${normPath(row.path)}|${cut}`, () => baseMoved({ tree: row.path, base: row.baseRef || null, cutSha: cut }));
    };
    let wrote = 0;
    // THE TREE QUESTION, ONE STAT PER PATH PER PASS (see treeChecker): the prune below reads it for every row that
    // names a tree; a pass with nothing to clear costs one failed stat per distinct path.
    const treeExists = treeChecker();
    // Finish all fact reads before writing any queue. A pending read restarts the pass with fresh queue and job state.
    const prepared = queues.map(({ rec, file, out }) => {
      const settings = this.settingsFor(rec.id);
      const driven = driveTaskPipelines(out.tasks, {
        bundle,
        jobs: ctx.jobs,
        isLive: ctx.isLive,
        at,
        // The reader's own switch: `auto` is the one that says "start it at once", and `ask`/`off` are the two that
        // say a person decides. The driver advances a settled row either way; it only STARTS one when this is true.
        unattended: String(settings.spawn || "") === "auto",
        claims,
        treeOf,
        pinReader,
        // …and the panel's wait book, because a stage whose run was cut is HELD there: the timer reads that settle and
        // the driver is the fallback (lib/task-pipeline-drive.js rule 2a). A store built by a test has no book, which is
        // exactly "no hold" — the driver then behaves as it did before the hold existed.
        waitFor: (treePath) => observe("wait", treePath, typeof this.jobs?.waitRecordFor === "function" ? (this.jobs.waitRecordFor(treePath) || {}).pipelineWait || null : null),
        // …and the panel's last READ of the pull request at that tree's stage. The timer is the reader; this is the
        // same stamped fact (lib/jobs.js `reviewReadFor`), so a stage whose exit is the reviewer's answer leaves by the
        // edge the read chose - and a DECLINED pull request ends the walk instead of entering the stage after it.
        reviewOf: ({ tree, stage, run }) => {
          const context = { pipeline: (run && run.pipeline) || null, enteredAt: (run && run.enteredAt) || null };
          const value = typeof this.jobs?.reviewReadFor === "function" ? this.jobs.reviewReadFor(tree, stage && stage.id, context) : null;
          return observe("review", JSON.stringify([tree, stage && stage.id, context]), value);
        },
      });
      const { tasks, changed: settled } = settleTasks(driven.tasks, {
        jobs: ctx.jobs,
        rowFor: ctx.rowFor,
        isLive: ctx.isLive,
        permissionStatus: ctx.permissionStatus,
        at,
        by: "panel",
        // The reads the settle cannot make itself (it is synchronous and owns no git): a research row's local commit,
        // the PR a review row waits on, the stale MERGED verdict's re-read, the base's move past the cut point, an
        // implementation child's content in its parent, and the children a container owns. Each is cached per pass and
        // replayed by the sweep when missing.
        localCommitFor: localCommitReader,
        reviewPrFor: reviewPrReader,
        prReadFor,
        baseMovedFor,
        childLandedFor,
        childrenFor,
      });
      // THE DEAD BINDING, cleared in the same pass that settles the row (lib/queue-prune.js). It runs AFTER the settle
      // because a settle can requeue a row (clearing its run) and a row that is still live must not lose its tree to
      // this pass: the liveness test reads the job store, not the row's state word. The rows come back unchanged when
      // nothing was dead, and the pass writes only when something was.
      const pruned = pruneDeadTreeBindings(tasks, { treeExists, isLive: ctx.isLive, jobs: ctx.jobs, at });
      return { rec, file, out, driven, tasks: pruned.tasks, settled, pruned: pruned.dropped };
    });
    if (factsCache.reads.size && !factsCache.validated) {
      // A Git checkout can change while another read is pending without changing a queue or job. Confirm all reads
      // once more before applying the prepared pass. Keep the batches bounded by the worker pools' concurrency.
      const reads = [...factsCache.reads];
      const validate = async () => {
        let changed = false;
        for (let i = 0; i < reads.length; i += 2) {
          const batch = reads.slice(i, i + 2);
          const values = await Promise.all(batch.map(([, read]) => read()));
          if (batch.some(([key], j) => JSON.stringify(factsCache.get(key)) !== JSON.stringify(values[j]))) changed = true;
        }
        if (changed) {
          factsCache.validationRetries += 1;
          if (factsCache.validationRetries > 3) throw new Error("pipeline Git facts kept changing during the sweep");
          factsCache.clear();
          factsCache.reads.clear();
          factsCache.observations.clear();
        } else {
          factsCache.validated = true;
        }
      };
      throw { treeFactsPending: validate() };
    }
    for (const { rec, file, out, driven, tasks, settled, pruned } of prepared) {
      const changed = [...driven.changed, ...settled];
      // A pass that only ASKS for a start still has to write: the request is recorded on the row (`startingAt`) and
      // the stage run's entry beside it, and the next pass reads them there rather than starting the same stage twice.
      // A pass that only SETTLED a stage run — the last stage, or a verdict that ended the loop — writes too: the
      // ledger entry is the record of that run, and a row the settle then judges on its own is read from this file.
      // A pass that only CLEARED a dead binding writes as well: the file is where the reader's next read comes from.
      if (changed.length || driven.starts.length || (Array.isArray(driven.settled) && driven.settled.length) || pruned.length) {
        try {
          this.writeQueue(file, tasks, out.nextId);
        } catch (err) {
          this.onLog(`assistant: could not settle ${file} (${reasonOf(err)})`);
          continue;
        }
        // THE PRUNE'S OWN JOURNAL LINE, one per row, after the write answered: the old path is the evidence, and the
        // reader's queue record is where it survives. Kind `queue`: it is a row event like the settle's lines.
        for (const d of pruned) {
          this.journalAdd(
            "queue",
            null,
            `#${d.id} ${clip(d.title, 90)} - its worktree ${clip(normPath(d.path), 160)} is gone: the binding was cleared and the path kept in the row's reason`,
          );
        }
        for (const c of changed) {
          const what = c.stage
            ? `${c.from} → ${c.to} at ${c.stage}`
            : c.to === "done"
              ? "done"
              : c.code === "review-wait"
                ? "still running, waiting on the reviewed PR"
                : "back in the queue";
          // The review wait is not the panel doing something TO the row: it is the row saying what it is waiting on,
          // and the "by the panel" tail that fits a settle does not fit a wait.
          const line =
            c.code === "review-wait"
              ? `#${c.id} ${clip(c.title, 90)} — ${what}: ${c.why}`
              : `#${c.id} ${clip(c.title, 90)} — ${what} by the panel: ${c.why}`;
          this.journalAdd("queue", c.thread, line);
        }
        // A CAP PARK WAKES THE READER. It is the one stop with no world-state behind it, so instead of the row waiting,
        // silent, for a person to send `pipeline-release {release: "cap"}`, the reader's own assistant is handed ONE
        // line: the cap, what each stage's visit count was, and the verdict the gate read on the way in. The row still
        // parks — the panel does not quietly extend a bound it just enforced — and the release stays the answer.
        // `pipelinecap` is an EVENT rule (not in SWEEP_WAKE_RULES), so the hour's budget cannot drop it.
        for (const c of changed) {
          if (c.code !== DRIVE_FAULTS.CAP) continue;
          const capped = tasks.find((t) => Number(t.id) === Number(c.id)) || null;
          const cappedRun = isObject(capped && capped.pipelineRun) ? capped.pipelineRun : null;
          const wait = isObject(cappedRun && cappedRun.waitingFor) ? cappedRun.waitingFor : null;
          const line = capWakeLine({
            id: c.id,
            title: c.title,
            pipeline: cappedRun ? cappedRun.pipeline : null,
            stage: c.stage,
            edge: wait ? wait.edge : null,
            limit: wait ? wait.limit : null,
            used: wait ? wait.used : 0,
            visits: wait ? wait.visits : null,
            verdict: wait ? wait.verdict : null,
          });
          const sent = this.wake(line, null, "pipelinecap", { assistantId: rec.id });
          if (sent && sent.queued) this.journalAdd("pipeline-cap", null, `#${c.id} ${clip(c.title, 90)} — the reader was woken: ${line}`);
        }
        wrote += changed.length;
      }
      // The CUT comes before any start, and is its own step (§3.2): the assistant cuts the tree, writes the path on
      // the row and journals it; the next pass finds the tree and asks for the stage's worker. A cut with no start is
      // a row with a tree and no thread — visible, named by `pipelineRun.tree`, and re-startable.
      for (const request of driven.ensureTree) {
        // One cut per row and stage in flight. The sweep is faster than `git worktree add`, so a second pass that sees
        // the same request must not cut a second directory: the in-process claim covers the window, and a restart in
        // the middle of it is the orphan the design names and cannot close (§7.1).
        const key = `${rec.id}:${request.taskId}:${request.stage}`;
        this.cuttingTrees = this.cuttingTrees instanceof Set ? this.cuttingTrees : new Set();
        if (this.cuttingTrees.has(key)) continue;
        this.cuttingTrees.add(key);
        Promise.resolve()
          .then(() => this.cutPipelineTree(rec.id, request))
          .catch((err) => this.onLog(`assistant: could not cut a tree for #${request.taskId} (${reasonOf(err)})`))
          .finally(() => this.cuttingTrees.delete(key));
      }
      // A fan-out's aggregate: the join's tree is already cut and the lanes are pinned, so the one merge is performed
      // here, before any worker for that stage is asked for. Its refusal parks the row with the conflicting paths.
      for (const request of driven.aggregates) {
        const key = `${rec.id}:${request.taskId}:${request.stage}:aggregate`;
        this.cuttingTrees = this.cuttingTrees instanceof Set ? this.cuttingTrees : new Set();
        if (this.cuttingTrees.has(key)) continue;
        this.cuttingTrees.add(key);
        Promise.resolve()
          .then(() => this.aggregatePipelineStage(rec.id, request))
          .catch((err) => this.onLog(`assistant: could not aggregate #${request.taskId} (${reasonOf(err)})`))
          .finally(() => this.cuttingTrees.delete(key));
      }
      // A per-stage round's assembly: the pipeline is over and its stage commits sit on their own branches. One
      // branch is cut from the round's frozen parent and every stage is picked onto it, so the landing step has one
      // branch. Its refusal parks the row with the paths two stages changed on the same lines.
      for (const request of driven.assemblies || []) {
        const key = `${rec.id}:${request.taskId}:${request.stage}:assembly`;
        this.cuttingTrees = this.cuttingTrees instanceof Set ? this.cuttingTrees : new Set();
        if (this.cuttingTrees.has(key)) continue;
        this.cuttingTrees.add(key);
        Promise.resolve()
          .then(() => this.assemblePipelineRound(rec.id, request))
          .catch((err) => this.onLog(`assistant: could not assemble #${request.taskId} (${reasonOf(err)})`))
          .finally(() => this.cuttingTrees.delete(key));
      }
      // The starts come AFTER the write: the row has to read as the stage it is being started in before the cut
      // links a thread to it, or the link would land on the stage it just left.
      for (const start of driven.starts) {
        this.journalAdd("pipeline", null, `#${start.taskId} ${clip(start.title, 90)} — starting ${start.stage} (${start.position} of ${start.count}) of ${start.pipeline} in ${start.target}${start.visit > 1 ? ` — visit ${start.visit}` : ""}`);
        Promise.resolve()
          .then(() =>
            this.startSpawn(
              {
                target: start.target,
                existing: true,
                project: start.project,
                prompt: start.prompt,
                taskId: start.taskId,
                assistantId: rec.id,
                // The landing the stage's artifact earns, carried from the driver to the run body: `local` for a
                // stage with no pull request to open, `pr` for one that lands by PR. It rides the spec, not the
                // prompt, so the spawner stays ignorant of stage semantics and `lib/jobs.js` renders one paragraph.
                remoteWrite: start.remoteWrite || null,
                // The branch the stage runs in, so the paragraph can name the ref to commit on (a run in a tree the
                // panel did not cut in this call has no `j.branch` of its own until the tree is measured).
                branch: (start.tree && start.tree.branch) || null,
              },
              { source: "pipeline", assistantId: rec.id },
            ),
          )
          .catch((err) => {
            const reason = `starting ${start.stage} (${start.position} of ${start.count}) of ${start.pipeline} failed — ${reasonOf(err)}`;
            // A stage that cannot be started is a decision, not a retry: the row parks with the sentence, and the
            // next tick does not ask for the same worker again.
            const parked = this.parkPipelineStart(rec.id, start.taskId, { stage: start.stage, reason });
            if (!parked) this.journalAdd("pipeline-failed", null, `#${start.taskId} ${start.stage} of ${start.pipeline} — ${reasonOf(err)}: nothing was started, and the row still reads queued`);
          });
      }
      for (const note of driven.notes) {
        // A start that is in flight is a state, not a fault: it is on the row and the next tick reads it there, so it
        // is not written to the panel's log every few seconds while the spawner catches up.
        if (note.code === DRIVE_FAULTS.STARTING) continue;
        this.onLog(`assistant: pipeline #${note.id} — ${note.code}: ${note.reason}`);
      }
    }
    if (wrote) this.emit();
    return wrote;
  }

  /**
   * THE THREE STEERS A LIVE RUN IS OWED (lib/run-budget-steer.js): stop when the row's PR has already landed the work,
   * one "what is owed" when the run is past its budget with nothing committed, and one about a tool call it has repeated
   * three times with the same input (row #1108). The panel's fifteen-second sweep calls this, which is the watchdog pass
   * the rules were written for: one pass after the PR reads MERGED is enough, a run that is still committing is never
   * touched, and a poll loop is steered on the pass that sees it rather than when a person notices.
   *
   * It writes ONLY when a steer landed or a row recorded that it landed itself, and it hands the text to
   * `this.jobs.steer` - the same call POST /api/jobs/steer makes - so the worker sees one message on its own turn and
   * the panel never starts a second run on the same files. A steer the gateway will not take yet (a run parked on an
   * approval, a turn past its last tool boundary) is NOT recorded as given: the next pass tries again, and the row
   * never claims a message nobody got. The loop rule's record is per run and input (`loopSteers`), so the same repeated
   * call is steered once and the wake lib/loop-wake.js raised for it is untouched.
   *
   * @returns {Promise<Array<{taskId: number, kind: string, runId: string, ok: boolean, why?: string}>>} what it judged
   */
  async steerLiveRuns() {
    const at = this.nowMs();
    const ctx = this.queueContext();
    const done = [];
    let any = false;
    for (const rec of this.assistants || []) {
      const file = this.queuePathOf(rec);
      const out = readQueueFile(file);
      if (!out.found) continue;
      const plans = planSteers({
        tasks: out.tasks,
        rowFor: ctx.rowFor,
        // The queue's ONE answer to "which run is carrying this row", so this pass and the settle cannot disagree.
        jobFor: (task) => runOfTask(task, ctx.jobs),
        now: at,
      });
      if (!plans.length) continue;
      const byId = new Map(plans.map((p) => [Number(p.taskId), p]));
      // The landing fact is written whether or not the steer can land: the PR DID merge, and a row that knows it must
      // say so even while its run is parked on something the gateway will not interrupt.
      const tasks = out.tasks.map((task) => {
        const plan = byId.get(Number(task.id));
        return plan && plan.selfLanded ? { ...task, selfLanded: plan.selfLanded } : task;
      });
      let changedHere = plans.some((p) => p.selfLanded);
      for (const plan of plans) {
        const task = tasks.find((t) => Number(t.id) === Number(plan.taskId)) || null;
        const title = clip(String(task?.title || ""), 90);
        const result = await this.jobs.steer(plan.jobId, plan.text);
        if (!result || !result.ok) {
          const why = String((result && (result.error || result.reason)) || "the steer was refused");
          this.onLog(`assistant: #${plan.taskId} could not be steered (${plan.kind}): ${clip(why, 200)}`);
          done.push({ taskId: plan.taskId, kind: plan.kind, runId: plan.runId, ok: false, why });
          continue;
        }
        const where = tasks.findIndex((t) => Number(t.id) === Number(plan.taskId));
        if (where >= 0) {
          // A loop steer (row #1108) is recorded per INPUT, in its own list, so it cannot consume the once-per-run
          // record the merged stop and the budget steer rely on: a looping run that is later landed on still gets its
          // stop. The merged and budget records keep the one-per-run field they have always used.
          tasks[where] = plan.kind === "loop" ? withLoopSteer(tasks[where], plan.record) : { ...tasks[where], panelSteer: plan.record };
        }
        const what =
          plan.kind === "merged"
            ? "its pull request reads MERGED: the row landed itself and the run was steered to stop and report"
            : plan.kind === "loop"
              ? `it called ${plan.record.tool} ${plan.record.count} times with the same input: the run was steered once to read it once, kill it, or run it in the foreground`
              : plan.kind === "cap"
                ? `it reached its tool-call reserve (${plan.record.calls} of ${plan.record.cap} calls, ${plan.record.left} left for its close): the run was steered once to write the close before the cap cuts the transcript`
                : `past its ${Math.round((plan.record.budgetSeconds || 0) / 60)} minute budget with no commit in 30 minutes: the run was steered once with what is owed`;
        this.journalAdd("queue", null, `#${plan.taskId} ${title} - ${what}`);
        done.push({ taskId: plan.taskId, kind: plan.kind, runId: plan.runId, ok: true });
        changedHere = true;
      }
      if (!changedHere) continue;
      any = true;
      try {
        this.writeQueue(file, tasks, out.nextId);
      } catch (err) {
        this.onLog(`assistant: could not write the steer records into ${file} (${reasonOf(err)})`);
      }
    }
    if (any) this.emit();
    return done;
  }

  readPipelinePin(operation, args) {
    return readStagePin(operation, args);
  }

  /**
   * The ONE advance the panel's timer owns: a pipeline row held in the wait book on a stage whose run has settled.
   * `lib/jobs.js` `sweepPipelineWaits` clears the hold and calls this; the queue's own tick calls the same driver and is
   * the fallback (rule 2a of lib/task-pipeline-drive.js). Both doors are safe because reading a settle is idempotent:
   * the driver writes its decision on the stage run it read, so a second pass over an advanced row does nothing.
   *
   * The answer is what the SWEEP needs to say: did the row move, where to, and (when it did not) the driver's own reason.
   * A tree with no row is a refusal — never a silent success — because a hold naming a tree nobody works in is a record a
   * person has to fix, not a tick that quietly deletes it.
   * @returns {Promise<{ok: boolean, moved?: boolean, from?: string|null, to?: string|null, state?: string, why?: string|null, error?: string}>}
   */
  async advancePipelineTree(tree) {
    const key = normPath(tree);
    if (!key) return { ok: false, error: "the hold names no tree to advance" };
    const before = this.pipelineRowIn(key);
    if (!before) return { ok: false, error: `no queue row works in ${tree}` };
    await this.sweepQueues();
    const after = this.pipelineRowIn(key);
    if (!after) return { ok: true, moved: true, from: before.pipelineRun ? before.pipelineRun.stage : null, to: null, state: "gone" };
    const from = before.pipelineRun ? before.pipelineRun.stage : null;
    const to = after.pipelineRun ? after.pipelineRun.stage : null;
    const moved = to !== from || String(after.state || "") !== String(before.state || "");
    return { ok: true, moved, from, to, state: after.state || null, why: after.reason || null, taskId: after.id };
  }

  /** The row that works in one normalised tree, from whichever queue holds it. A read: nothing is written or journalled. */
  pipelineRowIn(key) {
    if (!key) return null;
    for (const rec of this.assistants || []) {
      const out = readQueueFile(this.queuePathOf(rec));
      if (!out.found) continue;
      const hit = (out.tasks || []).find((t) => normPath(t?.worktree) === key || normPath(t?.pipelineRun?.tree?.path) === key);
      if (hit) return hit;
    }
    return null;
  }

  /**
   * The HEAD, branch and dirty count of one tree, for the INPUTS block a stage's prompt carries (§5.2 rule 4). A
   * read: it never resets, stashes or cleans — the dirty state is the work the next stage was hired to finish. Cached
   * per pass by the caller, because one tree can be asked about twice in a sweep and `git status` is the cost.
   *
   * `commit` is the FULL sha: the driver pins a stage's handoff to it, and an abbreviated sha is a display form that
   * could name two commits. `head` stays the short one the block prints.
   * @returns {Promise<{head: string, commit?: string, branch: string, dirty: number}|null>} null when git cannot answer (not a repo, no HEAD)
   */
  async treeFactsOf(treePath, cache = null) {
    const key = String(treePath || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    if (!key) return null;
    if (cache && cache.has(key)) return cache.get(key);
    const facts = await treeFactsWorkers.run(treePath);
    if (cache) cache.set(key, facts);
    return facts;
  }

  /**
   * Cut the one tree a pipeline row works in, before any stage starts (§3.2). The driver asks (`ensureTree`); this
   * performs it through the job store's own `makeWorktree`, writes `pipelineRun.tree` on the row, and journals it. No
   * worker is started here: the next pass finds the tree and asks for the stage's start, which is why every stage start
   * is `existing: true` — one code path, whether it is the first stage or the tenth.
   *
   * A cut that fails parks the row with the cut's own sentence: the row is not left queued to be re-cut on the next
   * tick, and the failure is a decision a person can read. A host with no cutter (a Jobs built by a test) journals and
   * leaves the row as it is — the row stays `queued` at its stage, which is visible and recoverable.
   * @returns {Promise<object|null>} the row carrying its new tree, or null
   */
  async cutPipelineTree(who, { taskId, pipeline = null, stage = null, prompt = "", project = null, base = null, parent = null, role = "row", plans = null, branches = null, stageName = null, position = null, visit = null } = {}) {
    const rec = this.assistantRecord(who);
    if (!rec) return null;
    const id = Number(taskId);
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    const task = out.tasks.find((t) => Number(t.id) === id) || null;
    if (!task || task.state !== "queued") return null;
    const run = task.pipelineRun;
    if (!run || (stage && String(run.stage || "") !== String(stage))) return null; // the row moved while the cut was pending
    if (typeof this.jobs?.makeWorktree !== "function") {
      this.journalAdd("pipeline-failed", null, `#${id} ${stage || run.stage} — this host has no tree cutter, so the stage waits in the project it names`);
      return null;
    }
    const target = this.resolveProject(project || task.project);
    if (!target) {
      const reason = `#${id} is on ${run.pipeline} · ${run.stage} and names project ${JSON.stringify(String(project || task.project || ""))}, which the registry does not hold — there is nowhere to cut its tree`;
      return this.parkPipelineStart(who, id, { stage: run.stage, reason });
    }
    const stageId = String(stage || run.stage || "").trim() || null;
    // A fan-out's cut names its BASE. `role` says what the tree is for: `lane`, `join` and a chain `stage` are
    // workspace-per-stage, and `row`/`fork` keep the row's one tree. A `from` that does not resolve is git's own error
    // and parks the row below. `parent` is the branch the commit came from — recorded on the tree even when the cut is
    // pinned to a sha, because the worktree chart nests a stage tree under that branch's row (lib/parents.js).
    const roundParent = String(parent ?? "").trim() || null;
    const title = rowTitle(task);
    const at = () => new Date(this.nowMs()).toISOString();
    const recordedRound = isObject(run.round) ? run.round : null;
    // THE ROUND'S PARENT TREE, cut before the round's first stage and only then: a real worktree on
    // `.worktrees/<task-slug>-<tag>` (branch `wtgui/<task-slug>-<tag>`), cut from origin/main. It is the branch every
    // stage child is cut from and the branch the assembly lands on, so a round has ONE line of descent a reader can
    // follow in the chart instead of N stage trees hanging off the checkout. A block (a fan-out) is excluded: its
    // join tree is the landing branch, and a parent tree nothing reads would be a directory nobody works in.
    let round = recordedRound;
    if (!round && !String(base ?? "").trim() && !plans) {
      const chosen = roundNameOf(null, { title, tag: randomUUID().slice(0, 6) });
      const named = stageTreeName(chosen, null, 1);
      let root;
      try {
        // `remote` is the ref it is CUT from (`origin/main`). NO `parent` is named: the round is not cut from a local
        // branch, so its cut records no chart parent and the round's row draws BESIDE main, with its stage trees
        // under it (docs/task-pipeline.md). Naming `main` here is what nested every round under the checkout's row.
        root = await this.jobs.makeWorktree(target.path, title, { project: target.name, name: named, remote: "main", round: true });
      } catch (err) {
        const reason = `cutting the round's parent tree for ${run.pipeline} · ${run.stage} in ${target.name} failed - ${reasonOf(err)}: nothing was started, and the row stays at its stage`;
        return this.parkPipelineStart(who, id, { stage: run.stage, reason });
      }
      const sha = root.startSha || (await this.treeFactsOf(root.path) || {}).commit || null;
      const current = readQueueFile(file).tasks.find((t) => Number(t.id) === id);
      if (!current || current.state !== "queued" || JSON.stringify(current.pipelineRun) !== JSON.stringify(run)) {
        this.journalAdd("pipeline-failed", null, `#${id} changed while its round parent was being cut; the tree at ${root.path} was left unchanged and is not attached to the row`);
        return null;
      }
      round = { parentPath: root.path, parent: root.branch, slug: chosen.slug, tag: chosen.tag, base: root.startRef || null, sha, display: named.display, at: at(), by: "panel" };
      this.journalAdd(
        "pipeline",
        null,
        `#${id} ${clip(title, 90)} - round parent tree cut at ${root.path} (branch ${root.branch}) from ${root.startRef || "the checkout"}, no worker started`,
      );
    }
    // THE STAGE'S OWN TREE, cut from the round's branch tip: one name for the whole round (lib/stage-tree-name.js),
    // so the directory says which stage and which visit it is, and a re-run of this visit asks for the same one.
    const name = round && (round.slug || round.tag) ? stageTreeName(round, { id: stageId, name: stageName || stageId, position }, visit ?? 1) : null;
    let made;
    try {
      made = await this.jobs.makeWorktree(target.path, title, {
        project: target.name,
        // The tree's name comes from the ROW, never the stage prompt's prose (lib/tree-slug.js `rowTitle`). A named
        // round still wins inside makeWorktree; this is the no-round case, which used to name the tree from `title`.
        title: rowTitle(task),
        from: round ? round.parent : base || null,
        parent: round ? round.parent : roundParent,
        name,
        round: false,
        // THE PIPELINE'S OWN CUT (row 1147). A stage's tree is the panel's workspace, not a person's SPAWN: it records
        // no kind, and it asks no kind question even when it carries no base - the first lane of a fan-out that starts
        // at a pipeline has none, because its cut is what supplies the block's base. Without this flag that one cut
        // read as a plain SPAWN and was refused `kind-missing`, parking the row before its first lane ran.
        stageCut: true,
      });
    } catch (err) {
      const reason = `cutting ${role === "lane" ? "a lane tree" : role === "join" ? "the aggregate tree" : role === "stage" ? "a stage tree" : "a tree"} for ${run.pipeline} · ${run.stage} in ${target.name} failed — ${reasonOf(err)}: nothing was started, and the row stays at its stage`;
      return this.parkPipelineStart(who, id, { stage: run.stage, reason });
    }
    // Re-read after the cut: it took a moment, and the row may have moved (a reader assigned another stage, a requeue
    // changed the attempt). The tree is written only on the row this cut was asked for.
    const now = readQueueFile(file);
    const fresh = now.tasks.find((t) => Number(t.id) === id) || null;
    if (!fresh || fresh.state !== "queued") return null;
    const freshRun = fresh.pipelineRun;
    if (!freshRun || (stage && String(freshRun.stage || "") !== String(stage))) return null;
    const tree = { path: made.path, branch: made.branch, startSha: made.startSha || null, parent: made.parentName || null, parentPath: (round && round.parentPath) || null, cutAt: at(), by: "panel", ...(name ? { display: name.display, tag: name.tag, position: name.position, stageName: name.stageName } : {}) };
    // EVERY stage tree is recorded under its stage id, including the first one (`row`) and a fan-out's `fork`: that map
    // is what a later pass reads to know this stage already has its workspace, and what `treeClaims` reads to keep two
    // rows out of one directory.
    const trees = stageId ? { ...(isObject(freshRun.trees) ? freshRun.trees : {}), [stageId]: tree } : freshRun.trees;
    // The base is the ONE fact about a block that cannot be derived from the bundle, so it is stored at the first cut:
    // the cut's own start sha (a pipeline-start fan-out's first lane supplies it) or the fork's settled commit.
    const fanout = plans
      ? {
          base: String((freshRun.fanout && freshRun.fanout.base) || made.startSha || base || "").trim() || null,
          fork: plans.fork || null,
          lanes: Array.isArray(plans.lanes) ? plans.lanes : [],
          join: plans.join || null,
        }
      : freshRun.fanout;
    // THE ROUND, recorded at the run's FIRST cut and never again: the parent tree this round was cut from, its branch,
    // and the commit it resolved to. Every later stage tree is cut from that branch, and the assembly lands on it, so a
    // commit that lands on origin/main after the round began cannot reach any tree of this round.
    //
    // Two cuts still record the round WITHOUT a parent tree, exactly as before it existed: a fan-out's fork (the block
    // has its own base and its join tree is the landing branch) and a cut whose start ref was a sha. Neither has an
    // assembly to land on the parent tree, so neither cuts one.
    const legacyRound = round || (made.startSha ? { parent: roundParent || made.parentName || null, sha: made.startSha, at: at(), by: "panel" } : null);
    const keptRound = isObject(freshRun.round) ? freshRun.round : legacyRound;
    // The row's landing branch. For a round with a parent tree it IS that tree - the branch the assembly lands on and
    // the one the landing step pushes. A fan-out's join keeps its aggregate, and a row's first tree keeps its own.
    const rowTree = keptRound && keptRound.parentPath
      ? {
          path: keptRound.parentPath,
          branch: keptRound.parent,
          startSha: keptRound.sha || null,
          parent: keptRound.base || null,
          display: keptRound.display || null,
          cutAt: keptRound.at || null,
          by: "panel",
        }
      : tree;
    const nextRun = {
      ...freshRun,
      // A stage's own tree is never promoted to the row's landing branch (lib/pipeline-fanout.js rule 5): the round's
      // parent tree is, and a fan-out's aggregate is, and a row's first tree is when there is neither.
      ...(keptRound && keptRound.parentPath ? { tree: rowTree } : role === "join" || role === "row" || role === "fork" ? { tree } : {}),
      ...(trees ? { trees } : {}),
      ...(fanout ? { fanout } : {}),
      ...(keptRound ? { round: keptRound } : {}),
    };
    const next = now.tasks.map((t) => (Number(t.id) === id ? { ...t, pipelineRun: nextRun } : t));
    try {
      this.writeQueue(file, next, now.nextId);
    } catch (err) {
      this.onLog(`assistant: could not write the tree for #${id} (${reasonOf(err)}) — the cut stands and the row does not name it`);
      return null;
    }
    const kind = role === "lane" ? "lane tree" : role === "join" ? "aggregate tree" : role === "stage" ? "stage tree" : "tree";
    this.journalAdd(
      "pipeline",
      null,
      `#${id} ${clip(fresh.title, 90)} — ${kind} cut at ${tree.path} (branch ${tree.branch})${base ? ` from base ${String(base).slice(0, 12)}` : ""}, no worker started`,
    );
    this.emit();
    const written = { ...fresh, pipelineRun: nextRun };
    // The join's tree is cut and then merged in the same step: the aggregate is what makes its workspace, and a worker
    // must never see the tree before its inputs are in it (lib/pipeline-fanout.js rule 4).
    if (role === "join") {
      const aggregated = this.aggregatePipelineStage(who, { taskId: id, stage: stageId, tree: tree.path, base: nextRun.fanout ? nextRun.fanout.base : base, branches });
      // The merge is recorded, so the join's start is the same handoff: ask for it now, not on a timer.
      if (aggregated) this.handOffFromTree(id);
      return aggregated || written;
    }
    this.handOffFromTree(id);
    return written;
  }

  /**
   * THE HANDOFF AT THE CUT'S END. The round-6 fix fires at the run's END — a settle stamps the hold and calls the
   * sweep at once — and nothing fired at the CUT's end, so after `git worktree add` the first stage waited for the next
   * queue tick. Round 6 measured 0.853 s because the panel was idle; round 7 measured 3 m 04.5 s, because a panel
   * restart was queued two seconds after the cut and the boot's blocking project sweep held the event loop (the
   * account is docs/reports/cut-to-first-stage-2026-11-09.md).
   *
   * Asking here removes the structural half: the tree is written on the row, the row is queued, and the pass below has
   * everything it needs. The sweep is idempotent (a stage start already asked for is guarded by `startingAt`), so a
   * handoff that finds nothing to start costs one read and changes nothing.
   */
  handOffFromTree(taskId) {
    try {
      const result = this.sweepQueues();
      if (result && typeof result.then === "function") result.catch((err) => this.onLog(`assistant: the stage whose tree was just cut (#${taskId}) was not started here — the next sweep will ask again: ${reasonOf(err)}`));
    } catch (err) {
      // A handoff that fails is not a lost row: the marker is written and the next tick asks again. Saying so is what
      // keeps a silent 3-minute wait from looking like the panel having nothing to do.
      this.onLog(`assistant: the stage whose tree was just cut (#${taskId}) was not started here — the next sweep will ask again: ${reasonOf(err)}`);
    }
  }

  /**
   * Perform the ONE merge a fan-out owes (lib/pipeline-fanout.js rule 4): pre-flight every lane over the object
   * database, then one octopus commit in the aggregate tree. Answers the row it wrote, or the parked row.
   *
   * A conflict is a PARK, not a retry: two lanes wrote the same path, which is exactly what the model forbids, and a
   * person decides which one is right. Nothing is merged when the pre-flight refuses — the "half-merged tree" this
   * step exists to prevent. Stage branches are local only: this never pushes and names no remote.
   * @returns {object|null} the row carrying `merge`, or the parked row
   */
  aggregatePipelineStage(who, { taskId, stage = null, tree = null, base = null, branches = null } = {}) {
    const rec = this.assistantRecord(who);
    if (!rec || !tree) return null;
    const id = Number(taskId);
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    const task = out.tasks.find((t) => Number(t.id) === id) || null;
    if (!task) return null;
    const run = task.pipelineRun;
    if (!run) return null;
    const stageId = String(stage || run.stage || "").trim();
    if (!stageId || String(run.stage || "") !== stageId) return null; // the row moved while the cut was pending
    const lanes = Array.isArray(branches) ? branches : [];
    const at = new Date(this.nowMs()).toISOString();
    const result = aggregateBranches({
      tree,
      base,
      branches: lanes,
      message: aggregateMessage({ id: run.pipeline }, { join: stageId }, lanes, base),
      at,
    });
    if (!result.ok) {
      // One renderer for the sentence: the row's reason, the journal line and the stage run read the same facts, and a
      // conflict's paths are IN those facts (the driver's `renderDecision` prints them).
      const fact = {
        kind: "aggregate",
        base: base || null,
        tree,
        branches: lanes.map((b) => ({ stage: b.stage, branch: b.branch, commit: b.commit })),
        conflicts: result.conflicts || [],
        reason: result.reason || null,
        stage: stageId,
        pipeline: run.pipeline,
      };
      return this.parkPipelineStart(who, id, {
        stage: stageId,
        reason: renderDecision(fact),
        code: result.code || DRIVE_FAULTS.CONFLICT,
        fact,
      });
    }
    const merge = aggregateRecord({ commit: result.commit, base, branches: lanes, at, tree: { path: tree }, verified: Boolean(result.verified) });
    const settled = settleStageRun({ ...task }, { stage: stageId, merge });
    const next = out.tasks.map((t) => (Number(t.id) === id ? settled : t));
    try {
      this.writeQueue(file, next, out.nextId);
    } catch (err) {
      this.onLog(`assistant: could not write the aggregate for #${id} (${reasonOf(err)}) — the merge stands and the row does not name it`);
      return null;
    }
    this.journalAdd(
      "pipeline",
      null,
      `#${id} ${clip(task.title, 90)} — ${result.alreadyMerged ? "aggregate already in place" : `aggregate merged ${String(result.commit || "").slice(0, 12)}`} for ${stageId}: ${lanes.length} stage branch${lanes.length === 1 ? "" : "es"} (${lanes.map((b) => b.stage).join(", ")})${result.verified ? ", pre-flight tree verified" : ""}`,
    );
    this.emit();
    return settled;
  }

  /**
   * Perform the ONE branch a finished per-stage round owes (lib/pipeline-assembly.js): cut a worktree at the round's
   * frozen parent, cherry-pick every stage run's commit in visit order, write `pipelineRun.assembly` and promote the
   * branch to the row's `tree` - so the landing step has ONE branch to push and merge instead of the first stage's
   * tree plus siblings nothing merges. Answers the row it wrote, or the parked row.
   *
   * A conflict is a PARK: two stages changed the same lines of one path, and the documented rule (the later stage wins
   * a shared path) stops where git stops. Nothing is picked onto a branch that would be left half-built - the
   * assembler aborts the pick, and the directory and its branch are removed rather than left as an orphan. Stage
   * branches are local only: this never pushes and names no remote.
   * @returns {object|null} the row carrying `assembly`, or the parked row
   */
  async assemblePipelineRound(who, { taskId, stage = null, base = null, parent = null, parentPath = null, stages = null, title = null, project = null } = {}) {
    const rec = this.assistantRecord(who);
    if (!rec) return null;
    const id = Number(taskId);
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    const task = out.tasks.find((t) => Number(t.id) === id) || null;
    const run = isObject(task && task.pipelineRun) ? task.pipelineRun : null;
    const roundRecord = isObject(run && run.round) ? run.round : null;
    const baseSha = String(base ?? "").trim();
    const entries = Array.isArray(stages) ? stages : [];
    // HOW MANY COMMITS A ROUND OWES ITS BRANCH, read from the same fact the plan reads (lib/task-pipeline-drive.js
    // `assemblyPlanOf`): a round with a PARENT TREE needs one entry, because the parent tree is the branch that lands
    // and a single stage's own branch is not. A record written before the parent tree existed keeps the older rule,
    // where the first stage's own tree WAS the landing branch, so one entry there is the whole round and is no request.
    const minimum = String((roundRecord && roundRecord.parentPath) || "").trim() ? 1 : 2;
    if (!task || !run || !baseSha || entries.length < minimum) return null;
    const stageId = String(stage || run.stage || "").trim() || null;
    // ONE assembly per round. The record on the row is the proof it happened; a second branch for the same frozen
    // parent would be a second landing candidate for work that already has one (the same rule the fan-out's merge
    // record carries).
    if (isObject(run.assembly) && String(run.assembly.base || "") === baseSha && String(run.assembly.commit || "")) return task;

    const park = (why, { code = DRIVE_FAULTS.ASSEMBLY, fact = null } = {}) => {
      const now = readQueueFile(file);
      const fresh = now.tasks.find((t) => Number(t.id) === id) || null;
      if (!fresh || fresh.state !== task.state || JSON.stringify(fresh.pipelineRun) !== JSON.stringify(run)) return null;
      const parked = setTaskState(now.tasks, id, "parked", { by: "panel", at: new Date(this.nowMs()), reason: why, hold: { kind: "manual" } });
      if (!parked) return null;
      const decision = {
        by: "panel",
        trigger: "assembly",
        code,
        at: new Date(this.nowMs()).toISOString(),
        fact: isObject(fact) ? { ...fact, reason: why } : { kind: "assembly", base: baseSha, reason: why, stage: stageId, pipeline: run.pipeline },
        reason: why,
      };
      const decided = recordStageDecision(parked.task, decision);
      const tasks = parked.tasks.map((t) => (Number(t.id) === id ? decided : t));
      try {
        this.writeQueue(file, tasks, now.nextId);
      } catch (err) {
        this.onLog(`assistant: could not park #${id} after a refused assembly (${reasonOf(err)})`);
        return null;
      }
      this.journalAdd("queue", null, `#${id} ${clip(fresh.title, 90)} — parked by the panel: ${why}`);
      this.emit();
      return decided;
    };

    if (typeof this.jobs?.makeWorktree !== "function") {
      this.journalAdd("pipeline-failed", null, `#${id} ${stageId || "assembly"} — this host has no tree cutter, so the round's ${entries.length} stage branches stay unassembled and the row waits at its last stage`);
      return null;
    }
    const target = this.resolveProject(project || task.project);
    if (!target) {
      return park(`#${id} is on ${run.pipeline} and names project ${JSON.stringify(String(project || task.project || ""))}, which the registry does not hold — there is nowhere to cut the round's assembly branch`);
    }
    const parentBranch = String(parent ?? "").trim() || null;
    // THE ROUND'S PARENT TREE IS THE ASSEMBLY'S TREE. A round cut its parent from origin/main before its first stage
    // (lib/stage-tree-name.js names it); that tree is still at the round's frozen parent, on the branch every stage was
    // cut from, and it is where the stage commits are picked - no second cut, and the branch that lands is the one the
    // round began on. A record written before the parent tree existed (`no round.parentPath`) keeps the old cut.
    const ownsTree = String(parentPath ?? (roundRecord && roundRecord.parentPath) ?? "").trim() || null;
    let made;
    if (ownsTree) {
      const facts = await this.treeFactsOf(ownsTree);
      const current = readQueueFile(file).tasks.find((t) => Number(t.id) === id);
      if (!current || current.state !== task.state || JSON.stringify(current.pipelineRun) !== JSON.stringify(run)) return null;
      if (!facts) {
        return park(
          `the round's parent tree ${ownsTree} is not there any more: the stage commits have nowhere to be picked onto, and a fresh branch here would be a second landing candidate for one round`,
          { fact: { kind: "assembly", base: baseSha, branch: parentBranch, tree: ownsTree, stages: entries.map((entry) => ({ stage: entry.stage, visit: entry.visit, branch: entry.branch || null, commit: entry.commit })), conflicts: [], reason: null, stage: stageId, pipeline: run.pipeline } },
        );
      }
      made = { path: ownsTree, branch: facts.branch || parentBranch, startSha: baseSha, owned: true };
    } else {
      try {
        made = await this.jobs.makeWorktree(target.path, String(title || task.title || "").trim(), { project: target.name, title: rowTitle(task), from: baseSha, parent: parentBranch });
      } catch (err) {
        const fact = { kind: "assembly", base: baseSha, branch: null, tree: null, stages: entries.map((entry) => ({ stage: entry.stage, visit: entry.visit, branch: entry.branch || null, commit: entry.commit })), conflicts: [], reason: null, stage: stageId, pipeline: run.pipeline };
        return park(`cutting the assembly branch for ${run.pipeline} · ${stageId || "?"} in ${target.name} failed - ${reasonOf(err)}: nothing was assembled, and the stage branches are unchanged`, { fact });
      }
    }
    const at = new Date(this.nowMs()).toISOString();
    const result = assembleStages({ tree: made.path, base: baseSha, stages: entries, message: assemblyMessage({ id: run.pipeline }, entries, baseSha), at });
    if (!result.ok) {
      // The assembler aborted the stopped pick, so the worktree is back at the round's parent and clean. A tree this
      // step CUT for the assembly is removed rather than left as a cut nobody's record names; the round's own parent
      // tree is never removed - it is the row's landing branch, and the park names it.
      if (!made.owned) await this.discardAssemblyTree(target.path, made);
      const fact = {
        kind: "assembly",
        base: baseSha,
        branch: made.branch,
        tree: made.path,
        stages: entries.map((entry) => ({ stage: entry.stage, visit: entry.visit, branch: entry.branch || null, commit: entry.commit })),
        conflictStage: result.stage || null,
        conflicts: result.conflicts || [],
        reason: result.reason || null,
        stage: stageId,
        pipeline: run.pipeline,
      };
      return park(renderDecision(fact), { code: result.code || DRIVE_FAULTS.ASSEMBLY, fact });
    }

    const record = assemblyRecord({
      commit: result.commit,
      base: baseSha,
      branch: made.branch,
      path: made.path,
      stages: result.stages,
      skipped: result.skipped,
      verified: result.verified,
      paths: result.paths,
      at,
    });
    const treeRecord = { path: made.path, branch: made.branch, startSha: baseSha, parent: parentBranch, cutAt: at, by: "panel" };
    // Re-read after the picks: they took a moment, and the row may have moved. The assembly is written only on the row
    // that still holds the round it was asked for.
    const now = readQueueFile(file);
    const fresh = now.tasks.find((t) => Number(t.id) === id) || null;
    if (!fresh || !isObject(fresh.pipelineRun)) return null;
    const nextRun = { ...fresh.pipelineRun, tree: treeRecord, assembly: record };
    // `worktree` follows the branch that lands: the row's PR verdict (and any landing turn) is read from the tree the
    // work is actually on, which is no longer the last stage's own.
    const next = now.tasks.map((t) => (Number(t.id) === id ? { ...t, worktree: made.path, pipelineRun: nextRun } : t));
    try {
      this.writeQueue(file, next, now.nextId);
    } catch (err) {
      this.onLog(`assistant: could not write the assembly for #${id} (${reasonOf(err)}) — the branch stands and the row does not name it`);
      return null;
    }
    this.journalAdd(
      "pipeline",
      null,
      `#${id} ${clip(fresh.title, 90)} — assembly ${String(result.commit || "").slice(0, 12)} on ${made.branch}: ${result.stages.length} stage commit${result.stages.length === 1 ? "" : "s"} of ${run.pipeline} picked in visit order (${result.stages.map((entry) => entry.stage).join(", ")}) from ${baseSha.slice(0, 12)}${result.verified ? ", every stage's paths verified" : ""}${result.skipped.length ? `, ${result.skipped.length} stage${result.skipped.length === 1 ? "" : "s"} skipped (${result.skipped.map((entry) => entry.stage).join(", ")})` : ""} — the branch that lands`,
    );
    this.emit();
    this.handOffFromTree(id);
    return { ...fresh, worktree: made.path, pipelineRun: nextRun };
  }

  /**
   * Remove an assembly worktree whose picks were refused. Best effort and never fatal: the park carries the reason and
   * the paths, so a directory that survived is a directory a person can inspect rather than a row that cannot be read.
   */
  async discardAssemblyTree(repoDir, made) {
    const treePath = isObject(made) && String(made.path || "").trim();
    const branch = isObject(made) && String(made.branch || "").trim();
    if (!treePath) return;
    const run = (args) => panelChildren.exec(SCOPE_PANEL, "git", ["-C", repoDir, ...args], { encoding: "utf8", timeout: 60_000, windowsHide: true });
    try {
      await run(["worktree", "remove", "--force", treePath]);
    } catch (err) {
      this.onLog(`assistant: the refused assembly tree ${treePath} could not be removed (${reasonOf(err)}) — it is left for a look`);
      return;
    }
    if (!branch) return;
    try {
      await run(["branch", "-D", branch]);
    } catch (err) {
      this.onLog(`assistant: the refused assembly branch ${branch} could not be deleted (${reasonOf(err)})`);
    }
  }

  /**
   * The two parks a stage can hold that only the READER can release (§6.4). `cap` resets the loop edge's crossing
   * count — without it a requeue re-parks on the very next pass, because the count is compared as `used + 1 > limit`
   * and a requeue never touches it. `route` re-stamps the routing fingerprint at the current stage, acknowledging a
   * deliberate re-export row by row. Both write a reader decision on the stage run and return the row to `queued`.
   * The write itself is `queueMutate`'s `pipeline-release` action, so the file, the journal and the repaint stay in
   * one place.
   * @returns {{ok: boolean, task?: object, reason?: string, error?: string}}
   */
  releasePipelinePark(who, { id, release = "cap", route = null } = {}) {
    try {
      return this.queueMutate(who, "pipeline-release", { id, release, route }, { by: "reader" });
    } catch (err) {
      return { ok: false, error: reasonOf(err) };
    }
  }

  /**
   * One write to one assistant's queue. The route module asks; this owns the file, the journal and the repaint, so
   * there is one place a task changes rather than a route and a tab each editing a JSON file. An unknown action is a
   * refusal, not a silent no-op. `notice` is the caller's argument for the one filing that is not work (queue row
   * 1387): the collision flow's filing sets it and no route or payload can.
   */
  queueMutate(id = PRIMARY_ASSISTANT, action = "", payload = {}, { by = "reader", carriedKey = null, notice = false } = {}) {
    const rec = this.assistantRecord(id);
    if (!rec) throw Object.assign(new Error(`no such assistant: ${id}`), { code: "assistant-unknown" });
    const file = this.queuePathOf(rec);
    const out = readQueueFile(file);
    // The operations in ./assistant/queue.js are PURE — each returns the array it changed — so every branch below
    // has to adopt that return value. Writing `tasks` without doing so silently discards the change: the file would
    // be rewritten byte-identical and the route would answer "ok" for an edit nobody kept.
    let tasks = out.tasks.slice();
    let nextId = out.nextId;
    let result = null;
    let line = "";
    // A Move writes TWO files, so the tail needs the target's own pre-move snapshot: a failed source write has to put
    // the target back exactly as it was, or the task is in both queues (or neither) and the answer says nothing about it.
    let movedTo = null;
    let moveTarget = null;
    // The note a done owes when it lands through its superseding PR (queue row 1779): empty for every other write.
    let landedNote = "";
    switch (String(action || "")) {
      case "add": {
        // A ROW FILED WITH A WAVE IS FILED ATTACHED, OR IT IS NOT FILED (queue row 1766). The wave is read under BOTH
        // names the panel's doors spell - `wave`, the field the edit door takes and the digest's one-press payload
        // prints, and `waveId`, the field the row stores - and an id the wave store does not hold refuses the add BY
        // NAME with nothing created. The old door answered ok: over a row carrying a wave id no member list folds,
        // which makes its wave under-report its own members and read ready or done while work for it is in flight.
        let filedWave = null;
        try {
          filedWave = filedWaveId(payload);
        } catch (err) {
          return { ok: false, error: String((err && err.message) || err) };
        }
        const waveWhy = waveAttachRefusal(filedWave, this.waves, { what: "the row was not filed" });
        if (waveWhy) return { ok: false, error: waveWhy };
        // The one id both names resolve to is what the create ops are handed, so the row is written with one field
        // however the caller spelled it, and `wave` cannot fall through a schema that has no such column.
        const filing = filedWave ? { ...payload, waveId: filedWave } : payload;
        // A row can be FILED ONTO A STAGE. `add` used to write the row and `pipeline` write the stage, which was two
        // acts on the round-7 row 38 m 38 s apart, with a crash between them leaving a queued row that names no stage
        // and no stamp to prove the gap. One call now does both, and `createdAt` and `enteredAt` are the same instant
        // because both are stamped from this call's clock: one row, one write, one journal line.
        //
        // A stage that arrives with NO pipeline is the same one-act door, answered with a refusal: `addTaskOnPipeline`
        // refuses it before a row is minted, because a stage is only a stage of a named pipeline and the old path would
        // have dropped it on the floor while answering ok.
        const onStage = String(payload.pipeline || "").trim() || String(payload.stage || "").trim();
        const added = onStage
          ? addTaskOnPipeline(tasks, filing, {
              by,
              at: new Date(this.nowMs()),
              nextId,
              carriedKey,
              // A panel-filed notice travels the same way on either door (queue row 1387): the flag is the CALLER's.
              notice,
              source: readBundle(this.config.pipelineBundleFile),
              pipeline: payload.pipeline,
              stage: payload.stage,
            })
          : addTask(tasks, filing, { by, nextId, carriedKey, notice });
        // The row already stands for this turn line: the line was carried out once and is being carried again by a
        // re-read of an aged-out turn. Nothing is written and nothing is journalled as an add — the caller says why
        // in its own terms, and the row it names is returned so the answer points at the work that exists.
        if (added.duplicate) return { ok: true, action, duplicate: true, task: added.task, queue: this.writeView(rec.id) };
        tasks = added.tasks;
        result = added.task;
        nextId = added.nextId;
        // The journal line says the stage when there is one, so a reader of the log sees the filing and the stage as
        // ONE act rather than two lines a crash could sit between.
        const filed = result.pipelineRun;
        line = `added #${result.id} ${clip(result.title, 90)}${
          isObject(filed) ? ` on ${String(filed.pipeline || "").trim()} · ${String(filed.stage || "").trim()}` : ""
        }`;
        break;
      }
      case "edit": {
        // THE FIELDS THE DOOR OWNS, AND NOTHING ELSE (queue row 1201). The POST's envelope is stripped here so the
        // field list `editTask` refuses against is the door's own: a payload naming `threads`, `members` or `state`
        // is refused BY NAME with the door that writes it, instead of answered 200 over a write that never happened.
        // The refusal is ANSWERED rather than thrown, so the route's own 400 carries it and no transport code has to
        // learn a new code for one door.
        const patch = editPatch(payload);
        const refused = editRefusal(patch);
        if (refused) return { ok: false, error: `${refused.reason} - ${refused.remedy}` };
        // A `reviewPr` IN ANY OF ITS THREE SPELLINGS IS RESOLVED HERE, BEFORE THE PURE WRITE (queue row 1749). A bare
        // number borrows the row's own repository, read from the row's tree; a `<owner>/<repo>#<n>` ref and a PR URL
        // carry their own. A value that cannot be resolved is ANSWERED 400 by name with the row untouched - measured
        // on row 1735, where `reviewPr: 1835` answered ok and the row still read `reviewPr None` on the next read.
        let fields = patch;
        // THE ROW'S OWN REPOSITORY, READ ONLY WHEN A FIELD NEEDS IT (queue row 1812): the one the CUT recorded on the
        // row, else the one its tree is a clone of, memoised so both fields below share one read and a title edit pays
        // nothing at all (the tree read is a `git config` child process). The record comes first because it survives
        // the tree - a settled or reaped worktree answers nothing - and it is the panel's own knowledge, not the
        // caller's.
        let rowRepo;
        const repoFor = () => {
          if (rowRepo !== undefined) return rowRepo;
          const target = tasks.find((t) => Number(t.id) === Number(payload.id)) || null;
          rowRepo = target?.repo || repoKeyOfTree(target?.worktree);
          return rowRepo;
        };
        if (patch.reviewPr !== undefined) {
          const resolved = resolveReviewPr(patch.reviewPr, { repo: repoFor() });
          if (!resolved.ok) return { ok: false, error: resolved.error };
          fields = { ...fields, reviewPr: resolved.ref };
        }
        // A `supersededBy` IN ANY OF ITS SPELLINGS IS RESOLVED THE SAME WAY (queue row 1812): a bare number borrows the
        // row's own repository and is stored as `<owner>/<repo>#<n>`, which is the evidence a later done reads without
        // needing the tree; a ref or a URL carries its own. A value that names no PR is answered 400 by name.
        if (patch.supersededBy !== undefined) {
          const resolved = resolveSupersededBy(patch.supersededBy, { repo: repoFor() });
          if (!resolved.ok) return { ok: false, error: resolved.error };
          fields = { ...fields, supersededBy: resolved.ref };
        }
        // THE SAME RULE AT THE EDIT DOOR (queue row 1766), so both doors answer one way: a wave the store does not
        // hold is refused BY NAME here too, and the row is left exactly as it was. `null` and `""` still take the card
        // out of its wave - that is not a wave being named, it is one being left - and an edit that does not mention
        // `wave` at all never asks this question.
        const waveWhy = waveAttachRefusal(patch.wave, this.waves, { what: `#${payload.id} was not changed` });
        if (waveWhy) return { ok: false, error: waveWhy };
        const edited = editTask(tasks, payload.id, fields);
        if (!edited) return missingRowRefusal(this, rec, payload.id);
        tasks = edited.tasks;
        result = edited.task;
        // THE STORED VALUE IS REPORTED BACK (queue row 1749): a caller that sent a bare number gets the ref that was
        // written, so the answer and the file can never disagree about what the row records.
        line = `edited #${result.id} ${clip(result.title, 90)}${
          patch.reviewPr !== undefined ? ` - reviewPr ${result.reviewPr ?? "(cleared)"}` : ""
        }${patch.supersededBy !== undefined ? ` - supersededBy ${result.supersededBy ?? "(cleared)"}` : ""}`;
        break;
      }
      case "note": {
        // A ROW'S PROSE WITH NO STATE MOVE: the reason it is read by and the detail it carries. `edit` could always
        // rewrite the detail, but the reason - the sentence a park is judged by, and the one a done row is closed with -
        // had no door at all, and `note`, `detail`, `append` and `park` all answered 400 `unknown queue action` (row
        // 79). So a parked row's prose could not be corrected without re-parking it, and a re-park with the same hold
        // was a no-op that dropped the new words anyway.
        //
        // `append: true` extends the detail by a line instead of replacing it: the row's history is often the thing
        // being corrected ("still waiting, checked again at 14:10"), and a caller should not have to resend the whole
        // record to add to it.
        const target = tasks.find((t) => Number(t.id) === Number(payload.id)) || null;
        if (!target) return missingRowRefusal(this, rec, payload.id);
        const said = payload.detail === undefined ? undefined : String(payload.detail ?? "");
        const noted = editTask(tasks, payload.id, {
          reason: payload.reason,
          detail: said === undefined || payload.append !== true ? said : said.trim() ? `${String(target.detail || "").trim()}\n${said}`.trim() : target.detail,
        });
        if (!noted) return missingRowRefusal(this, rec, payload.id);
        tasks = noted.tasks;
        result = noted.task;
        line = `noted on #${result.id} ${clip(result.title, 90)}`;
        break;
      }
      case "state": {
        // A LIVE ROUND'S ROW IS THE DRIVER'S (docs/task-pipeline.md, "What the last stage does, and what stays open").
        // A round with a parent tree lands from ONE assembled branch, and until that branch is on the record the row
        // holds N stage branches and no branch a landing step could push. A `done` written here would close it on a
        // single stage's verdict - measured as row 51 of the 2026-11-09 round report, where the assistant's own turn
        // closed a one-stage round whose only commit was on the stage tree. The driver asks for the assembly first and
        // settles the row itself; `parked` is still there for a round that has to stop instead.
        if (String(payload.state || "").trim() === "done") {
          const closing = tasks.find((t) => Number(t.id) === Number(payload.id)) || null;
          if (closing && roundOwesAssembly(closing)) {
            const on = String(closing.pipelineRun?.round?.parent || "").trim() || "its parent tree";
            return {
              ok: false,
              error: `#${closing.id} is a live round: its stage branches are not assembled onto ${on} yet, so a done write would close a row with nothing to land - the driver settles it after the assembly, and a round that has to stop is parked, not closed`,
            };
          }
          // THE CONTAINER GATE. A row's tree that still has a labelled container RUNNING is not finished: the
          // container holds a port and a process the panel cannot reap, and a closed row is the point at which nobody
          // looks again. The close is refused by name, with the route that removes them, unless the reason names
          // every one and says why it is kept. The read is synchronous (this door writes synchronously) and it fails
          // OPEN: a docker that cannot answer must never stop a reader closing a row.
          if (closing) {
            const blocked = closeGate({
              task: closing,
              reason: String(payload.reason || closing.reason || ""),
              log: this.onLog,
            });
            if (blocked) return { ok: false, error: blocked };
          }
          // THE LANDING RECEIPT (queue row 1576). A done on a row that names a pull request is a claim about
          // origin/main - the row says a PR landed, which is a statement about the commit main carries - and until
          // now the only evidence for it was the words in the row. The verifier (tools/verify-landing.mjs) re-reads
          // the merge, compares every touched blob at main with the branch tip's, runs the touched tests in a clean
          // worktree of main and judges the touched report pages; its receipt is what this door reads. Fail closed:
          // a row that names a PR with no receipt is refused, a red receipt is refused, and the sentence carries the
          // one command that produces a green one. A write that NAMES THE READER is never refused (the board is the
          // reader's own), and a row that names no PR is untouched - a research row landing nothing closes normally.
          if (closing) {
            const receipts = this.file ? readReceipts(path.dirname(this.file)) : [];
            // THE ROW'S OWN REPOSITORY, so a receipt for another repository's PR of the same number is never read as
            // covering this one (queue row 1563). The one the CUT RECORDED comes first (queue row 1812) - it survives
            // the tree, which a settled or reaped worktree cannot answer for - then the row's tree; a row with neither
            // falls back to the tool's own refusal, which names the ambiguity rather than picking a receipt for the
            // reader.
            const refused = doneReceiptRefusal({ row: closing, by, receipts, repo: closing.repo || repoKeyOfTree(closing.worktree) });
            if (refused && refused.ok === false) return refused;
            // A DONE THAT LANDS BY ITS SUPERSEDING PR (queue row 1779): the row's own PR is closed and can never carry
            // a post-merge receipt, and its `supersededBy` is green. The close is allowed and the note that names BOTH
            // numbers is written into the row's detail below, so the record says it was rebuilt and by which PR.
            if (refused && refused.ok === true) landedNote = String(refused.note || "").trim();
          }
        }
        // A typed hold has to reach `setTaskState` or the park is written blind: the route used to hand over `by` and
        // `reason` alone, so `hold` was dropped between the POST and the file and a row parked on a thread read back
        // with no hold at all — the same row the sweep then never tests, because there is nothing to test.
        //
        // Three shapes, and they mean different things: ABSENT keeps whatever the row already carries (the two-step
        // park `edit` then `state` depends on it); `null`/`""` clears; anything else is normalized here and refused
        // with a sentence rather than silently stored as nothing.
        let hold;
        if (payload.hold !== undefined) {
          hold = payload.hold === null || payload.hold === "" ? null : normHold(payload.hold);
          if (payload.hold !== null && payload.hold !== "" && !hold) {
            const e = new Error(`a hold needs a kind (${TASK_HOLD_KINDS.join(", ")}) and a value — got ${JSON.stringify(payload.hold)}`);
            e.code = "queue-hold";
            throw e;
          }
        }
        // A `thread` or `job` hold is TESTED before the park is written (a hold already false is refused), and that
        // test reads the board: with no `isLive`/`jobs` it would run against an empty store and call every live run
        // dead. `task` and `path` holds are judged from the queue and the filesystem, so they need nothing from here.
        const ctx = hold && (hold.kind === "thread" || hold.kind === "job") ? this.queueContext() : null;
        const moved = setTaskState(tasks, payload.id, payload.state, {
          by,
          reason: payload.reason,
          // `detail` travels with the reason: a park is a condition (the hold) plus evidence (the reason and the
          // detail), and the route used to drop the evidence on the floor - a re-park on the same hold answered
          // "already parked" and changed neither field, so a parked row's prose could not be corrected (row 79).
          ...(payload.detail === undefined ? {} : { detail: String(payload.detail ?? "") }),
          hold,
          ...(ctx ? { isLive: ctx.isLive, jobs: ctx.jobs } : {}),
        });
        if (!moved) return missingRowRefusal(this, rec, payload.id);
        tasks = moved.tasks;
        result = moved.task;
        // THE SUPERSEDED LANDING IS WRITTEN INTO THE ROW'S RECORD (queue row 1779). The close was allowed by a green
        // receipt for the PR that carried the work, not the one the row names, and the two numbers are the whole
        // point: the note goes into the row's detail in the SAME write, so a later reader sees that the row was
        // rebuilt and which PR landed it, and the journal line carries the same sentence.
        if (landedNote) {
          const current = tasks.find((t) => Number(t.id) === Number(result.id)) || null;
          const detail = `${String(current?.detail || "").trim()}\n\n${landedNote}`.trim();
          const withNote = editTask(tasks, result.id, { detail });
          if (withNote) {
            tasks = withNote.tasks;
            result = withNote.task;
          }
        }
        line = moved.changed
          ? `#${result.id} ${clip(result.title, 90)} → ${result.state}${result.hold ? ` on ${result.hold.kind} ${result.hold.value}` : ""}${landedNote ? ` - ${landedNote}` : ""}`
          : `#${result.id} was already ${result.state}`;
        break;
      }
      case "requeue": {
        // REPAIR A STALE ROW (row 570). The row's file still says `running` while the run it named is gone, or it
        // never named one - the STALE verdict the read derives. A general `state: "queued"` would do the state move
        // but not the repair: it leaves the dead runId on the row, so the next Start reads stale again from the same
        // missing run, and it does not refuse a LIVE row. This door is the one the stale row says it offers, and it
        // is judged against the store before anything is written.
        const target = tasks.find((t) => Number(t.id) === Number(payload.id)) || null;
        if (!target) return { ok: false, error: `no task #${payload.id} in ${rec.name}'s queue` };
        if (target.state !== "running") {
          return { ok: false, error: `#${target.id} is ${target.state}, not a running row - there is no stale run to repair` };
        }
        const ctx = this.queueContext();
        const liveness = runLiveness(target, { jobs: ctx.jobs, isLive: ctx.isLive });
        if (liveness.live === true) {
          return { ok: false, error: `#${target.id} is still running (${liveness.why}) - a requeue would take a live row away from its run` };
        }
        const repaired = requeueStale(tasks, target.id, { live: false, why: liveness.why, by, at: new Date(this.nowMs()) });
        if (!repaired.ok) return { ok: false, error: repaired.error };
        tasks = repaired.tasks;
        result = repaired.task;
        line = `#${result.id} requeued (was stale: ${clip(liveness.why, 120)})`;
        break;
      }
      case "reassign": {
        const owner = String(payload.owner || payload.to || "").trim();
        // An EXACT lookup, not assistantRecord(): that one falls back to Assistant #1 for an id it does not know, so a
        // typo in a Move would file the task into #1's queue and report success.
        const target = findAssistant(this.assistants, owner);
        if (!target) return { ok: false, error: `no such assistant: ${owner || "(none)"}` };
        // A Move hands the task to ANOTHER assistant's queue: the record leaves this file and enters the target's with
        // an id that file has never used. Recording only a new owner left the task sitting in the queue whose page it
        // was created on, so the assistant it was "moved to" never saw it and the one it left still carried it.
        if (target.id === rec.id) {
          return { ok: false, error: `${rec.name} already carries #${payload.id} — Move hands it to a different assistant` };
        }
        // `from: rec.id` — the queue this file belongs to — so the record names both ends of the hand-over even for a
        // task that was filed before it carried an owner.
        const moved = reassignTask(tasks, payload.id, target.id, { by, from: rec.id });
        if (!moved) return { ok: false, error: `no task #${payload.id} in ${rec.name}'s queue` };
        const targetFile = this.queuePathOf(target);
        const targetOut = readQueueFile(targetFile);
        const adopted = adoptTask(targetOut.tasks, moved.task, { nextId: targetOut.nextId });
        if (!adopted) return { ok: false, error: `#${payload.id} could not be filed in ${target.name}'s queue` };
        // The target is written FIRST: if that write fails, nothing has moved and the source file is untouched.
        try {
          this.writeQueue(targetFile, adopted.tasks, adopted.nextId);
        } catch (err) {
          return { ok: false, error: String((err && err.message) || err) };
        }
        moveTarget = { file: targetFile, tasks: targetOut.tasks, nextId: targetOut.nextId };
        movedTo = target;
        tasks = tasks.filter((t) => Number(t.id) !== Number(payload.id));
        result = adopted.task;
        line = `#${moved.task.id} ${clip(moved.task.title, 90)} moved to ${target.name} as #${result.id}`;
        break;
      }
      case "pipeline": {
        // Putting a task on a pipeline, moving its stage, or clearing it back to assistant-decides. The bundle is read
        // HERE, per write, from the same `config.pipelineBundleFile` the window reads: a reader who re-exported it while
        // the panel runs assigns against the file they can see, and a bundle that is missing refuses the write with a
        // sentence rather than filing a stage nothing can resolve.
        if (payload.clear === true) {
          const cleared = clearTaskPipeline(tasks, payload.id);
          if (!cleared) return { ok: false, error: `no task #${payload.id} in ${rec.name}'s queue` };
          tasks = cleared.tasks;
          result = cleared.task;
          line = cleared.changed
            ? `#${result.id} ${clip(result.title, 90)} cleared to assistant-decides — the default path`
            : `#${result.id} was already on the default path`;
          break;
        }
        const assigned = assignTaskPipeline(tasks, payload.id, {
          pipeline: payload.pipeline,
          stage: payload.stage,
          source: readBundle(this.config.pipelineBundleFile),
          at: new Date(this.nowMs()),
        });
        if (!assigned) return { ok: false, error: `no task #${payload.id} in ${rec.name}'s queue` };
        tasks = assigned.tasks;
        result = assigned.task;
        line = assigned.changed
          ? `#${result.id} ${clip(result.title, 90)} → pipeline ${result.pipelineRun.pipeline} at ${result.pipelineRun.stage} (entered ${result.pipelineRun.enteredAt})`
          : `#${result.id} was already on ${result.pipelineRun.pipeline} at ${result.pipelineRun.stage} — the stamp was not rewritten`;
        break;
      }
      case "pipeline-release": {
        // The two releases a stage park can need (§6.4), both the reader's: a CAP park is otherwise unreleasable — a
        // requeue alone leaves `crossings[edge]` where it was, and the next pass compares `used + 1 > limit` and
        // re-parks in one tick. A ROUTE park is released by re-stamping the fingerprint at the stage the row is in.
        const task = tasks.find((t) => Number(t.id) === Number(payload.id)) || null;
        if (!task) return { ok: false, error: `no task #${payload.id} in ${rec.name}'s queue` };
        if (!task.pipelineRun) return { ok: false, error: `#${task.id} is not on a pipeline — there is no stage park to release` };
        const at = new Date(this.nowMs());
        const release = String(payload.release || "cap");
        let released = null;
        if (release === "cap") {
          released = releaseCapPark(task, { at: at.toISOString() });
        } else if (release === "route") {
          const source = readBundle(this.config.pipelineBundleFile);
          const bundle = source.ok ? source.bundle : null;
          const pipeline = bundle ? (bundle.pipelines || []).find((p) => p.id === String(task.pipelineRun.pipeline || "")) : null;
          const fingerprint = String(payload.route || "").trim() || (pipeline ? routingFingerprint(pipeline) : null);
          if (!fingerprint) return { ok: false, error: `#${task.id}'s pipeline cannot be read from the bundle, so there is no fingerprint to re-stamp` };
          released = restampRoutePark(task, { route: fingerprint, at: at.toISOString() });
        } else {
          return { ok: false, error: `unknown release ${JSON.stringify(release)} — use cap or route` };
        }
        if (!released) return { ok: false, error: `#${task.id} is not parked on a ${release} the panel can release` };
        const queued = setTaskState(tasks, task.id, "queued", { by, reason: released.reason, at });
        if (!queued) return { ok: false, error: `#${task.id} could not be returned to queued` };
        // `released.task` carries the reset count and the decision; `queued.task` carries the state. One write, both.
        tasks = queued.tasks.map((t) => (Number(t.id) === Number(task.id) ? { ...t, pipelineRun: released.task.pipelineRun } : t));
        result = tasks.find((t) => Number(t.id) === Number(task.id)) || null;
        line = `#${task.id} ${clip(task.title, 90)} — ${released.reason}`;
        break;
      }
      case "delete": {
        const gone = deleteTask(tasks, payload.id);
        if (!gone) return { ok: false, error: `no task #${payload.id} in ${rec.name}'s queue` };
        tasks = gone.tasks;
        result = gone.task;
        line = `deleted #${result.id} ${clip(result.title, 90)}`;
        break;
      }
      case "reorder": {
        // The pane's drag: the WHOLE list as the reader arranged it, applied here and written once below. A refusal
        // (an id that is not in this queue, a list that crosses a state bucket, a row dragged above the row it holds
        // for) throws with `queue-order`, so the route answers 400 with the sentence and the file is untouched.
        const moved = reorderTasks(tasks, payload.ids ?? payload.order);
        tasks = moved.tasks;
        result = null;
        line = moved.changed
          ? `reordered ${moved.order.length} rows: ${moved.order.slice(0, 12).map((n) => `#${n}`).join(", ")}${moved.order.length > 12 ? " …" : ""}`
          : `the order did not move (${moved.order.length} rows)`;
        break;
      }
      case "allow-overlap": {
        // The ONE door a lane refusal is opened through, and it records a decision rather than muting a check: the
        // file, the live holder row the decision was about, who allowed it, when and why. The holder is resolved HERE,
        // from the same `taskLaneHolders` the cut reads, because an exception for a run that is not there would be a
        // licence with no obstacle - it would silently apply to the next unrelated row that claims the file.
        //
        // ONE ENTRY COVERS A HOLDER RUN (queue row 1306), not one row of it. A batched run holds several rows, so the
        // entry carries every name that run is known by (`lib/lane-allow.js` `holderRuns`) and the checks compare
        // against that set; five entries, one per row, was a decision the check could still refuse. Re-asking for the
        // same run and file REPLACES its entry rather than adding a duplicate, and a decision about a DIFFERENT run on
        // the same file is left standing, because dropping it would revoke something nobody re-decided.
        const target = tasks.find((t) => Number(t.id) === Number(payload.id)) || null;
        if (!target) return { ok: false, error: `no task #${payload.id} in ${rec.name}'s queue` };
        const file = normQueueFile(payload.file);
        if (!file) {
          return { ok: false, error: "an overlap exception needs file=<the claimed path the other row holds>" };
        }
        if (!intersectingFiles(target.files, [file]).length) {
          return {
            ok: false,
            error: `#${target.id} does not claim ${file} - an overlap exception can only allow a file the row itself claims (its files: ${target.files.join(", ") || "none"})`,
          };
        }
        const holdersOnFile = this.taskLaneHolders(tasks, target).filter((h) => h.files.some((f) => intersectingFiles([f], [file]).length));
        if (payload.clear === true) {
          const rest = (target.laneAllow || []).filter((a) => !intersectingFiles([a.file], [file]).length);
          if (rest.length === (target.laneAllow || []).length) {
            return { ok: false, error: `#${target.id} carries no recorded overlap on ${file}` };
          }
          tasks = tasks.map((t) => (Number(t.id) === Number(target.id) ? { ...t, laneAllow: rest } : t));
          result = tasks.find((t) => Number(t.id) === Number(target.id)) || null;
          line = `#${target.id} - the overlap on ${file} is no longer allowed`;
          break;
        }
        if (!holdersOnFile.length) {
          return {
            ok: false,
            error: `no live run holds ${file} against #${target.id} right now - there is no overlap to allow, and recording one for a run that is not there would apply to a later row nobody decided about`,
          };
        }
        const softHolder = (a, h) => laneAllowCovers(a, h, file);
        const wanted = String(payload.holder ?? "").trim();
        const namesHolder = (h) =>
          wanted &&
          (String(h.id) === wanted || [h.jobId, ...(Array.isArray(h.runs) ? h.runs : [])].filter(Boolean).map(String).includes(wanted));
        // WHICH HOLDER the decision is about. A caller who names one (a row id, the gateway's run id or the panel's job
        // id - any name the check itself prints) means that run; a caller who names none means the one the check would
        // refuse on, which is the first holder this row has no entry for. Falling back to the first live holder always
        // - the old behaviour - re-decided about a run the reader had already decided about.
        const holder = wanted
          ? holdersOnFile.find(namesHolder) || null
          : holdersOnFile.find((h) => !(target.laneAllow || []).some((a) => softHolder(a, h))) || holdersOnFile[0];
        if (!holder) {
          const liveNow = holdersOnFile.map((h) => `#${h.id}${h.jobId ? ` (job ${h.jobId})` : ""}`).join(", ");
          return {
            ok: false,
            error: `no live holder of ${file} on #${target.id} is ${wanted} - the holders right now are ${liveNow}`,
          };
        }
        const who = String(by || "").trim() || "reader";
        const at = new Date(this.nowMs()).toISOString();
        const entry = laneAllowEntry({
          file,
          holder,
          by: who,
          at,
          reason: String(payload.reason || "").trim(),
        });
        if (!entry) return { ok: false, error: `an overlap exception needs a file and a person who allowed it` };
        // Replace only the entries this decision already covers (the same run, the same file); a different run's
        // decision on that file stays.
        const rest = (target.laneAllow || []).filter((a) => !laneAllowCovers(a, holder, file));
        tasks = tasks.map((t) => (Number(t.id) === Number(target.id) ? { ...t, laneAllow: [...rest, entry] } : t));
        result = tasks.find((t) => Number(t.id) === Number(target.id)) || null;
        const runNames = [...new Set(entry.runs)].join(" / ");
        line = `#${target.id} may overlap the run on ${file} (#${holder.id}${runNames ? `, job ${runNames}` : ""}) - allowed by ${who}: one entry covers every row that run holds${entry.reason ? `, reason: ${clip(entry.reason, 120)}` : ""}`;
        break;
      }
      default:
        return { ok: false, error: `unknown queue action: ${action || "(none)"}` };
    }
    // A CARD FILED OR MOVED WITH A WAVE CARRIES THAT WAVE'S INITIATIVE (queue row 992). The wave record is the only
    // place the panel knows which initiative a wave belongs to, and the row is where the chip reads it, so the write
    // that sets `waveId` resolves the initiative in the SAME write: a later read draws the chip without needing the
    // wave store, and a row moved off its wave has the field cleared rather than left pointing at the old piece of
    // work. A wave the store does not hold writes null - absence, never a guessed initiative. An edit that does not
    // touch `wave` leaves the field exactly as it is, the same three shapes every field in that door takes.
    if (result && (action === "add" || (action === "edit" && payload.wave !== undefined))) {
      const initiativeId = waveInitiativeId(result.waveId, this.waves);
      result = { ...result, initiativeId };
      tasks = tasks.map((t) => (Number(t.id) === Number(result.id) ? result : t));
    }
    try {
      this.writeQueue(file, tasks, nextId);
    } catch (err) {
      // The task is already in the target's file; take it back out so a Move is all-or-nothing rather than a row that
      // exists in two queues and is counted twice.
      if (moveTarget) {
        try {
          this.writeQueue(moveTarget.file, moveTarget.tasks, moveTarget.nextId);
        } catch {
          /* the answer below is the failure the caller acts on; a rollback that failed leaves a visible duplicate */
        }
      }
      return { ok: false, error: String((err && err.message) || err) };
    }
    this.journalAdd("queue", rec.threadId, `${rec.name}: ${line} — by ${by}`);
    if (movedTo) this.journalAdd("queue", movedTo.threadId, `${movedTo.name}: #${result.id} ${clip(result.title, 90)} arrived from ${rec.name} — by ${by}`);
    this.emit();
    // A ROW THAT NAMES A WAVE IS FILED ON THAT WAVE'S INITIATIVE (queue row 994), in the same act that sets or moves its
    // wave membership: the tree it carries (when it has one) goes into the card's Projects section, and the assistant
    // whose queue it lives in goes into the Assistants section. `add` may file a row straight into a wave, `edit` is the
    // one door membership moves through, and `reassign` hands the same row to another assistant, which is a second owner
    // for the same piece of work. A title edit, a state change or a reorder re-files nothing. BEST EFFORT: the queue
    // write stands whatever the map says, and the filer journals a refusal rather than throwing into the caller.
    if (result && String(result.waveId || "").trim() && (action === "add" || action === "reassign" || (action === "edit" && payload.wave !== undefined))) {
      try {
        this.fileCutOnWaveInitiative(by, result, result.worktree || null, {
          assistant: movedTo ? movedTo.id : rec.id,
          branch: String(result.row?.branch || ""),
        });
      } catch (err) {
        this.onLog?.(`queue: #${result.id} names a wave, but the initiative map could not be written (${String((err && err.message) || err)})`);
      }
    }
    // THE OFFER AT FILE TIME (queue row 1243). A row filed with NO wave is offered the candidate waves and
    // initiatives for its project, ranked in lib/wave-suggest.js, and NOTHING is applied by it: the row is already
    // written with exactly the `waveId` the caller sent - which is null here - and this read does not touch the file.
    // A suggestion that matches nothing answers with `said`, the sentence that says so. Best effort: a store that
    // throws must not turn a filed row into a failed one, so the failure is journalled and the answer carries no
    // offer rather than an error over a write that succeeded.
    let suggest = null;
    if (action === "add" && result && !String(result.waveId || "").trim()) {
      try {
        suggest = suggestWaves({ task: result, waves: this.waves, initiatives: this.initiatives, tasks: this.queueBoardTasks() });
      } catch (err) {
        this.onLog?.(`queue: #${result.id} was filed, but its wave candidates could not be read (${String((err && err.message) || err)})`);
      }
    }
    // `movedTo` is the target's queue view: the page caches it in one answer instead of re-reading a pane the reader is
    // not looking at, and a script can prove where the task landed without a second request.
    return { ok: true, action, task: result, queue: this.writeView(rec.id), ...(suggest ? { suggest } : {}), ...(movedTo ? { movedTo: this.writeView(movedTo.id) } : {}) };
  }

  // ---- the queue sweep ------------------------------------------------------------------------
  //
  // A finished run answers two different questions and used to answer only the first: `settle` asks "is this
  // branch ready to land", and nothing asked "does the row that run carried now read true". So a worker could end
  // `done` under a row still reading `running`, and a queued row's work could land under a row nobody closed, until
  // a person read the tab. These four methods are the queue's half: whose row a settled run was carrying, the
  // sweep that settle owes, and the failsafe for the row nothing will ever settle.

  /**
   * The row of THIS assistant's queue a run was carrying, or null. The link is the THREAD the cut wrote
   * (`linkTaskRun`): `threads` holds every agent that has carried the row, so a re-queued row whose latest run is
   * this one still answers, and the worktree is the fallback for a row whose thread the store has since forgotten
   * (a tree re-run on a new thread is still the same row). A row already `done` answers null: its work has been
   * closed by someone, and waking the assistant to sweep a queue that no longer holds it is noise.
   */
  queueRowForJob(who, job) {
    if (!job) return null;
    const rec = this.assistantRecord(who);
    if (!rec) return null;
    let out = null;
    try {
      out = readQueueFile(this.queuePathOf(rec));
    } catch {
      return null; // a queue that cannot be read is not evidence that a row exists
    }
    const open = (out.tasks || []).filter((t) => String(t.state || "") !== "done");
    if (!open.length) return null;
    const thread = String(job.thread || "").trim();
    if (thread) {
      const byThread = open.find((t) => taskThreads(t).includes(thread));
      if (byThread) return byThread;
    }
    const tree = normPath(jobTreePath(job));
    return tree ? open.find((t) => normPath(t.worktree) === tree) || null : null;
  }

  /**
   * The rows of one assistant's queue that still need a person (queued, running or parked). A read.
   *
   * A `manual` PARK IS A DECISION, NOT WORK. `manual` is the one hold with nothing the panel can test (`queue.js`
   * `holdState`): no thread, job, row or path becomes false, so nothing will ever end it and no sweep can act on
   * it. Counting it as open made the idle failsafe and the queue's own look fire every `queueIdleMinutes` on a
   * queue whose only rows were the reader's parks, each turn spending a run to answer that the queue is clean.
   *
   * A PARK THAT NAMES NOTHING IS THE OTHER CASE, and it used to be read as the same one. A row parked with no hold
   * at all has no release condition either, but nobody recorded that the park was a decision: it will sit there
   * forever and no sweep can unpark it, so the only way it is ever read is to count it as needing a person. Row
   * 1020 measured 23 such parks folding a queue to empty, so its owner was never woken at all. A park that NAMES
   * something (a blocker row, a thread, a job, a path) stays open too: that is the row a sweep can still unpark,
   * which is the half of the four checks a park exists for.
   */
  openQueueRows(who) {
    const rec = this.assistantRecord(who);
    if (!rec) return [];
    try {
      return (readQueueFile(this.queuePathOf(rec)).tasks || []).filter((t) => {
        const state = String(t.state || "");
        if (state === "done") return false;
        if (state !== "parked") return true;
        // `manual` is the reader's own permanent park and the one hold that is not open work. A hold that names
        // nothing testable (absent, empty, or an unknown kind) is a park whose release condition nobody wrote
        // down, so it counts as a row that needs a person rather than disappearing from the queue's count.
        const hold = normHold(t.hold);
        return !hold || hold.kind !== "manual";
      });
    } catch {
      return [];
    }
  }

  /**
   * The sweep one settle owes: a run that carried a row of this assistant's queue ended `done`. One sweep per
   * settle, keyed on the settle's JOB ID — not on the terminal key, because the row asked for the job id and a
   * re-emitted card (its tree measurement, a title landing, a reload) must not read as a second finish.
   *
   * A `failed` run is not this rule's: it has the `exited` assessment, and the row is judged there (or by the idle
   * failsafe once the failure has stopped anything from running). The run's final message is NOT restated here —
   * the settle notice in the same turn carries it, and a sweep that repeats a 16 KB payload is a turn spent
   * reading rather than sweeping.
   */
  fireQueueSweep(job, who = PRIMARY_ASSISTANT) {
    if (!job?.id) return null;
    const key = `${who}|${job.id}`;
    if (this.queueSweepSeen.has(key)) return null;
    const task = this.queueRowForJob(who, job);
    if (!task) return null;
    this.queueSweepSeen.add(key);
    if (this.queueSweepSeen.size > 400) this.queueSweepSeen = new Set([...this.queueSweepSeen].slice(-200));
    const payload = job.completion || null;
    const word = payload?.word || wordForStatus(job.status);
    return this.fired(QUEUE_SWEEP_RULE, `settle|${key}`, {
      thread: job.thread,
      turnId: job.id,
      job,
      title: `#${task.id} ${clip(task.title, 70)} — the run on its row settled`,
      detail: `${nameOf(job)} ended ${word}; ${payload ? commitsLine(payload) : "commits not measured"} — sweep the queue`,
      evidence: [
        { label: `#${task.id}`, value: clip(`${task.state} · ${task.title}`, 140) },
        ...(payload ? completionEvidence(payload).slice(0, 3) : []),
      ],
      severity: "info",
      // Whose news this is: the run's own assistant. Its rule level, its wake, its queue.
      assistantId: who,
      // THE RUN this card is about, and the kind of event: the same pair a watch's finished card carries, so one
      // settle that a watch is also reporting is one card (row 1088). Keyed on the JOB ID, not the terminal key -
      // the row asked for the job id, and the settle's own re-emits must read as the same finish.
      event: { runId: job.id, kind: "finish" },
    });
  }

  /**
   * The idle failsafe, on the sentry's clock. `settle` can only fire when something ENDS; this is for the board
   * that has gone quiet with work left on it — a blocked row whose blocker closed somewhere else, a SPAWN line
   * that never became a run, a row whose worker died before the panel saw it. For each assistant: no live run of
   * its own for `queueIdleMinutes` (default 30) AND a queue that still holds an open row is one sweep, and the
   * clock restarts so the cadence is N minutes rather than every pass.
   *
   * Three facts this method exists to keep:
   *   - a run that IS live is the clock. The failsafe cannot open a second turn on a thread that already has one,
   *     and a board with a worker going has not gone quiet;
   *   - 0 turns the TIMER off (the settle trigger is the rule's level, not this clock), and an assistant whose
   *     queue has nothing open is not woken to be told it is empty — the clock resets instead;
   *   - it is an EVENT, not a sweep (`queueIdleMinutes` is not in `SWEEP_WAKE_RULES`), so the hourly wake budget
   *     cannot drop the one notice whose whole job is to happen when nothing else does.
   *
   * `now` and `list` are parameters so a test can drive it at a chosen instant and with a chosen board, exactly as
   * `evaluate` takes its own clock.
   */
  checkQueueIdle(now = Date.now(), list = null) {
    const minutes = Math.max(0, Number(this.settings.queueIdleMinutes) || 0);
    if (!minutes) return null; // 0 is "the timer is off"
    let jobs = list;
    if (!jobs) {
      try {
        jobs = this.jobs.list() || [];
      } catch {
        jobs = [];
      }
    }
    // Which assistant each live run belongs to, asked once per pass: `assistantIdForJob` reads the owner store, and
    // a per-assistant loop over every card would ask it once per card per assistant.
    const live = jobs.filter(isLive).map((j) => this.assistantIdForJob(j) || PRIMARY_ASSISTANT);
    const out = [];
    for (const rec of this.roster()) {
      const who = String(rec.id || PRIMARY_ASSISTANT);
      if (!this.settingsFor(who).enabled) continue;
      if (live.includes(who)) {
        // A live run is the clock: the moment it is seen, the window starts again from it.
        this.queueIdleAt.set(who, now);
        continue;
      }
      if (!this.queueIdleAt.has(who)) this.queueIdleAt.set(who, this.bootedAt);
      const since = this.queueIdleAt.get(who);
      const bounds = sweepBounds(this.profileOf(who));
      // Gate the idle failsafe against the backed-off sweep interval (never below `queueIdleMinutes`) so a 30m idle
      // window cannot reset `queueIdleAt` and prevent `checkCadence()`'s exponential backoff (30m -> 180m) from firing.
      const waitMinutes = Math.max(minutes, this.sweepMinutesFor(who, bounds));
      if (now - since < waitMinutes * 60_000) continue;
      const open = this.openQueueRows(who);
      // The window is taken either way: a queue with nothing open is not "quiet with work left", and waking on it
      // every N minutes would be a timer for a tab that is already correct.
      this.queueIdleAt.set(who, now);
      if (!open.length) continue;
      // THE NOTICE'S OWN READ (queue row 1832). The gate above is the sweep's rule for "does this queue need a look",
      // and it is deliberately NOT this notice's arithmetic: it counts every row that is not `done`, so a row a person
      // ABANDONED hours ago was open work to it, and a row PARKED on a hold was one more row that should have been
      // running. Both were printed, and the one alarm whose job is to catch a genuinely idle assistant read "21 rows
      // still open" at a queue holding 19 or 20 parks with a reason on each, naming #1810 and #1814 after both had
      // read abandoned. So the counts and the ids below are the DIGEST's read of the same file: `queueCounts` is the
      // function the digest's own header prints (lib/assistant/queue-read.js `queueDigest`), over the same
      // `readQueueFile` every other read of this queue goes through. In this notice:
      //   OPEN    a row that can actually run: queued or running, and never parked.
      //   PARKED  counted on its own line, and never listed as open work.
      //   CLOSED  done or abandoned: in no list at all, not open, not parked, not counted.
      //   READY   the panel's own "PR ready to land" verdict: no run can start it and it is not parked either, so it is
      //           named apart. A queue of ready rows is work waiting on a landing, never a queue that is clean.
      let list = [];
      try {
        list = readQueueFile(this.queuePathOf(rec)).tasks || [];
      } catch {
        list = []; // the gate already read this file; a file that cannot be read is not evidence that a row exists
      }
      // The numbers are the digest's own (`queueCounts`); the ids are the same word test over the same list, so a
      // count and its list cannot disagree about which rows they are about.
      const counts = queueCounts(list);
      const wordOf = (t) => taskStateWord(t?.state);
      const openRows = list.filter((t) => wordOf(t) === "queued" || wordOf(t) === "running");
      const readyRows = list.filter((t) => wordOf(t) === "ready");
      const parkedRows = list.filter((t) => wordOf(t) === "parked");
      // A word outside the six is quarantined, not closed (queue row 1784): named so the reader can move it, and in no
      // state's count on this line.
      const unknownRows = list.filter((t) => !isTaskState(wordOf(t)));
      const rowCount = (n) => `${n} row${n === 1 ? "" : "s"}`;
      const idList = (rows) =>
        `${rows.slice(0, 12).map((t) => `#${t.id}`).join(", ")}${rows.length > 12 ? ` and ${rows.length - 12} more` : ""}`;
      // What a parked row waits on, in the card's own words: the hold's kind and what it names, else the reason the
      // reader wrote, else the plain fact that nothing is recorded - a park with no release condition is worth seeing.
      const parkWhy = (t) => {
        const hold = normHold(t?.hold);
        if (hold?.value) return `${hold.kind} ${hold.value}`;
        if (hold) return hold.kind;
        return String(t?.reason || "").trim() ? clip(String(t.reason).trim(), 60) : "no hold and no reason recorded";
      };
      const parkedClause = counts.parked ? `${rowCount(counts.parked)} ${counts.parked === 1 ? "is" : "are"} parked` : "";
      const readyClause = counts.ready ? `${rowCount(counts.ready)} ready to land` : "";
      // THE HEADLINE SAYS WHICH SHAPE THIS QUEUE IS IN. A row that can run takes the alarm the rule has always raised
      // ("N rows still open"), with the parks stated beside it and never inside that count. When nothing can run, the
      // headline says exactly that and names what holds the queue: "nothing can run: N rows are parked".
      const shapes = [parkedClause, readyClause].filter(Boolean);
      const title = openRows.length
        ? `nothing has run for ${minutes} min - ${rowCount(openRows.length)} still open${shapes.length ? ` · ${shapes.join(" · ")}` : ""}`
        : `nothing has run for ${minutes} min - nothing can run: ${shapes.join(" · ") || "no queued, running or parked row"}`;
      const detail = [
        `no live run of ${rec.name || who} for ${minutes} mi${minutes === 1 ? "nute" : "nutes"}`,
        openRows.length
          ? `its queue holds ${idList(openRows)} - open work, so sweep it before the board goes any quieter`
          : "nothing is queued and nothing is running",
        counts.parked
          ? `${rowCount(counts.parked)} parked and counted apart, never as open work: ${idList(parkedRows)}`
          : "",
        counts.ready ? `${rowCount(counts.ready)} ready to land: ${idList(readyRows)}` : "",
        unknownRows.length
          ? `${rowCount(unknownRows.length)} in a state the queue does not know: ${unknownRows
              .slice(0, 8)
              .map((t) => `#${t.id} "${wordOf(t)}"`)
              .join(", ")}`
          : "",
      ]
        .filter(Boolean)
        .join("; ");
      const alert = this.fired(QUEUE_SWEEP_RULE, `idle|${who}|${new Date(now).toISOString()}`, {
        thread: rec.threadId || null,
        title,
        detail,
        evidence: [
          ...openRows.slice(0, 8).map((t) => ({ label: `#${t.id}`, value: clip(`${t.state} · ${t.title}`, 140) })),
          ...parkedRows
            .slice(0, 8)
            .map((t) => ({ label: `#${t.id}`, value: clip(`parked · ${t.title} · ${parkWhy(t)}`, 140) })),
          ...readyRows.slice(0, 4).map((t) => ({ label: `#${t.id}`, value: clip(`ready · ${t.title}`, 140) })),
          ...unknownRows.slice(0, 4).map((t) => ({ label: `#${t.id}`, value: clip(`${wordOf(t)} · ${t.title}`, 140) })),
        ].slice(0, 12),
        severity: "info",
        assistantId: who,
      });
      if (alert) {
        // Advance the shared sweep backoff ledger when the failsafe delivers a look so the next pass backs off cleanly
        // instead of stalling on the floor forever.
        this.settleSweepInterval(who, bounds, now, rec);
        out.push(alert);
      }
    }
    return out.length ? (out.length > 1 ? out : out[0]) : null;
  }

  /**
   * The standing wake, on the sentry's own clock. Two things can supply an assistant's interval: its profile's
   * `wakeEveryMinutes` (the Assistant Director's twenty minutes, and the job of READING every queue whether or not
   * one holds anything), and the queue itself. The interval lives in the profile (lib/assistant/profile.js) and this
   * method is the only reader of it, so there is no second timer to drift from the sentry or to survive an assistant
   * that was removed.
   *
   * A NON-EMPTY QUEUE IS ITS OWN CADENCE. A queue sweep used to be armed only by a run SETTLING, and a settle is a
   * door that opens only when something ends: an assistant that holds a queued row and has nothing of its own
   * running (never woken yet, or every run already over) had nothing to open it, so the row was never read. The
   * queue is therefore a clock of its own: an open row gives the assistant its sweep's floor (30 minutes with
   * nothing stored, lib/assistant/sweep-backoff.js), and the wake carries the queuesweep rule, so the four checks
   * come with it.
   *
   * Facts this method keeps:
   *   - a live turn of that assistant IS the clock: the cadence cannot open a second turn on a thread that has one,
   *     and the moment it is seen the window starts again from it;
   *   - 0 is off for the STANDING look, and an assistant that has never been given a number is not woken to be told
   *     nothing is happening. It does not silence the queue's own look, because a queue with work in it must never
   *     have no clock at all;
   *   - the clock resets when the wake goes out, so the cadence is every N minutes rather than every pass;
   *   - the queue file is read only once the window has elapsed, so the sentry's five-second pass costs nothing
   *     between looks.
   *
   * `now` is a parameter so a test can drive it at a chosen instant, exactly as `checkQueueIdle` takes its own clock.
   */
  checkCadence(now = this.nowMs()) {
    const out = [];
    for (const rec of this.roster()) {
      const who = String(rec.id || PRIMARY_ASSISTANT);
      const profile = this.profileOf(who);
      const every = Number(profile.wakeEveryMinutes) || 0;
      if (!this.settingsFor(who).enabled) continue;
      // THE SWEEP'S CADENCE as this assistant has it (lib/assistant/sweep-backoff.js): with nothing stored the
      // floor is 30 minutes and the ceiling is 180, a deliberately stored value wins, and the interval that
      // follows a look is decided by that look's three-valued outcome - started returns to the floor, handled
      // leaves the interval unchanged, and only an idle look multiplies by the backoff.
      const bounds = sweepBounds(profile);
      const interval = this.sweepMinutesFor(who, bounds);
      if (this.assistantLive(who, now)) {
        // A turn is running: it is this assistant's own look, in progress. Both clocks start again from its end.
        // A record that still carries `running` but has said nothing past the bound is NOT a turn
        // (lib/stale-record.js, and `assistantLive` is where that rule is read), so a corpse cannot hold this
        // clock at zero for ever - the defect measured on 2026-12-25/26.
        this.cadenceAt.set(who, now);
        this.queueIdleAt.set(who, now);
        continue;
      }
      if (every) {
        if (!this.cadenceAt.has(who)) this.cadenceAt.set(who, this.bootedAt);
        // THE WINDOW IS THE READER'S NUMBER, NOT THE SWEEP'S INTERVAL. `wakeEveryMinutes` is the standing look's own
        // cadence ("0 is off for the STANDING look"), and the sweep interval belongs to the OTHER branch below - the
        // queue's own look, whose floor and backoff are the file's. This compared `now - cadenceAt` against the sweep
        // interval instead, so an assistant whose profile says twenty minutes waited the sweep's thirty-minute floor:
        // `test/assistant-director.test.js` ("19 is early, 21 is due") failed on a clean tree with nothing else
        // running, measured for row 1142. The three uses below are the same number on purpose: the gate, the sentence
        // the reader gets, and the interval the wake records.
        if (now - this.cadenceAt.get(who) < every * 60_000) continue;
        // The interval that follows this look is the three-valued outcome of the LAST one (started / handled /
        // idle), measured before this wake goes out.
        this.settleSweepInterval(who, bounds, now, rec);
        this.cadenceAt.set(who, now);
        const reason =
          `[cadence] the ${lookMinutes(every)}-minute look - read every assistant's queue before anything else: a running row with no live job, ` +
          `a row parked past an hour, and a queued row nobody has started are the three to act on`;
        const sent = this.wake(reason, null, "cadence", { assistantId: who, exact: true });
        // A refused wake (switched off in between, or a budget the reader set to 0) is not a delivery, so it must
        // not be recorded as one. The clock still moved: the next pass is the next attempt, not a burst of retries.
        if (sent?.queued) {
          this.journalAdd("cadence", rec.threadId || null, `${lookMinutes(every)}-minute look queued for ${rec.name || who}`);
          out.push({ assistantId: who, minutes: Math.round(every * 10) / 10 });
        }
        continue;
      }
      // THE QUEUE'S OWN LOOK, for an assistant with no standing interval. It shares `queueIdleAt` with the idle
      // failsafe deliberately: both answer "when did this queue last get read", both take the window before
      // reading, and the one that reaches it first is the turn - so a queue with the failsafe on is not swept
      // twice, and the sentry's five-second pass reads no queue file between looks.
      const minutes = interval;
      if (!this.queueIdleAt.has(who)) this.queueIdleAt.set(who, this.bootedAt);
      if (now - this.queueIdleAt.get(who) < minutes * 60_000) continue;
      this.queueIdleAt.set(who, now);
      const open = this.openQueueRows(who);
      if (!open.length) continue;
      // The queue's look is the queuesweep rule's, so the reader's own level for that rule decides the wake: a
      // sweep left at `alert` stays an alert on the board rather than becoming a turn every half hour.
      // `queuesweep` is an EVENT - it is not in SWEEP_WAKE_RULES - so the hourly budget cannot refuse the one wake
      // a stuck queue depends on.
      const level = this.settingsFor(who).rules[QUEUE_SWEEP_RULE] || RULE_DEFS[QUEUE_SWEEP_RULE]?.default || "wake";
      if (level !== "wake" && level !== "act") continue;
      // The same measurement the standing look takes: the previous sweep's three-valued outcome decides the interval.
      this.settleSweepInterval(who, bounds, now, rec);
      const rows = open.slice(0, 6).map((t) => `#${t.id} ${t.state}`);
      const more = open.length > rows.length ? ` and ${open.length - rows.length} more` : "";
      const reason =
        `[cadence] the queue's own look - ${open.length} row${open.length === 1 ? "" : "s"} open (${rows.join(", ")}${more}) ` +
        `and nothing of ${rec.name || who}'s running, so no settle will wake it: a queued row nobody has started is the one to act on`;
      const sent = this.wake(reason, null, QUEUE_SWEEP_RULE, { assistantId: who });
      if (sent?.queued) {
        this.journalAdd("cadence", rec.threadId || null, `the queue's own look queued for ${rec.name || who} (${open.length} open)`);
        out.push({ assistantId: who, minutes: Math.round(minutes * 10) / 10, queue: open.length });
      }
    }
    return out.length ? (out.length > 1 ? out : out[0]) : null;
  }

  /**
   * THE DAILY CLOCK, on the sentry's own clock (queue row 1112). For each assistant whose profile carries
   * `wakeTimes` - local wall-clock "HH:MM" strings, at most six - this is the pass that delivers the look the
   * reader asked for: at (or after) each stored time, once per local calendar day, the assistant's sweep
   * interval is written back to its FLOOR and a look at its queue goes out with a reason of its own.
   *
   * The four facts this method exists to keep:
   *
   *   - THE FLOOR, NOT A MULTIPLICATION. `bounds.min` is written into `sweepInterval` directly - the same
   *     interval a sweep that STARTED work leaves in force (`nextSweepMinutes`' `started` arm) - because that
   *     is the whole point of the morning look: a backoff that grew overnight is put back on the floor;
   *   - CATCH UP EXACTLY ONCE. The test is "today's occurrence is past and unrecorded", never "the minute
   *     matches": a panel that was down at 06:30, or an assistant that was mid-turn, delivers the look at the
   *     next tick - once, never in a burst - and a restart at 06:31 still delivers the 06:30 look, which is
   *     what the reader wants from a morning sweep;
   *   - NEVER DURING A TURN. A live run of that assistant means the pending look WAITS: nothing is recorded
   *     and no clock is touched (`checkCadence`'s live branch owns the two clocks while a turn is in flight),
   *     so the occurrence survives the turn instead of being swallowed by it;
   *   - AN EVENT, NEVER A RULE LEVEL. The wake carries `WAKE_CLOCK_RULE`, which is deliberately not in
   *     `SWEEP_WAKE_RULES`, and the wake path is called directly rather than through the rules table: neither
   *     the hour's budget nor a reader's rule level can refuse the one look a day the reader asked for. The
   *     journal line says "the 06:30 look", so the board shows why a sweep ran early.
   *
   * `now` is a parameter so a test can drive it at a chosen instant, exactly as `checkCadence` takes its own clock.
   */
  checkWakeTimes(now = this.nowMs()) {
    const out = [];
    const day = localDayOf(now);
    for (const rec of this.roster()) {
      const who = String(rec.id || PRIMARY_ASSISTANT);
      if (!this.settingsFor(who).enabled) continue;
      const profile = this.profileOf(who);
      const times = pickWakeTimes(profile.wakeTimes);
      if (!times.length) continue;
      // A turn is running: the occurrence stays unrecorded and the clocks are left alone, so the pending look is
      // delivered at the next tick - the one that runs once that turn has ended. A record that reads `running` but
      // has said nothing past the bound is not a turn (lib/stale-record.js), so a corpse cannot swallow the clock.
      if (this.assistantLive(who, now)) continue;
      const bounds = sweepBounds(profile);
      for (const time of times) {
        if (now < occurrenceOf(now, time)) continue; // today's occurrence is still ahead
        const key = `${who}|${time}`;
        if (this.wakeTimesFired.get(key) === day) continue; // it has already fired today
        // (a) the morning look puts the backoff back on the floor: the same interval a sweep that STARTED work
        // leaves in force. Written before the wake, so the next look runs on the floor whether or not the turn
        // itself starts one.
        this.sweepInterval.set(who, bounds.min);
        const reason =
          `[clock] the ${time} look - the daily clock put ${rec.name || who}'s sweep interval back on its floor ` +
          `(${lookMinutes(bounds.min)} min), and its queue is read now - once a day, catching up if the panel ` +
          `or the assistant was busy at that minute`;
        // (b) the look itself, under its own event rule (see the method comment).
        const sent = this.wake(reason, null, WAKE_CLOCK_RULE, { assistantId: who, exact: true });
        // (c) the day is recorded only for a look that was actually accepted into the wake queue: a refused wake
        // is not a delivery, so the occurrence stays unrecorded and the next tick retries it - the catch-up
        // discipline `checkCadence` states in the same words.
        if (sent?.queued) {
          this.wakeTimesFired.set(key, day);
          this.journalAdd(
            "cadence",
            rec.threadId || null,
            `${rec.name || who}: the ${time} look - the sweep is back at its floor (${lookMinutes(bounds.min)} min), and the queue is read now`,
          );
          out.push({ assistantId: who, minutes: Math.round(bounds.min * 10) / 10, wakeTime: time });
        }
      }
    }
    return out.length ? (out.length > 1 ? out : out[0]) : null;
  }

  /**
   * The interval one assistant's sweep is running on right now: what the last decision left in force, clamped into
   * the bounds the file holds today. An assistant with no entry is on its floor, which is why a fresh process (and
   * a fresh install) starts exactly where today's cadence starts.
   */
  sweepMinutesFor(who, bounds) {
    const held = Number(this.sweepInterval.get(who));
    const base = Number.isFinite(held) && held > 0 ? held : bounds.min;
    return Math.min(bounds.max, Math.max(bounds.min, base));
  }

  /** Every row of one assistant's queue, read for the sweep's own measurement. A queue that cannot be read answers none. */
  queueRowsOf(who) {
    const rec = this.assistantRecord(who);
    if (!rec) return [];
    try {
      return readQueueFile(this.queuePathOf(rec)).tasks || [];
    } catch {
      return [];
    }
  }

  /**
   * What the queue looked like when a sweep went out: the rows already running, the STATE OF EVERY OPEN ROW, and
   * the parked questions this assistant had open, plus the instant it went. The next look is classified by
   * comparing against this record, which is why it carries the states and not only the running ids: "did the look
   * handle something" and "was a question answered" are read off the difference, never inferred from timestamps.
   */
  sweepMarkOf(who, now = this.nowMs()) {
    const running = [];
    const open = {};
    for (const t of this.queueRowsOf(who)) {
      const id = Number(t.id);
      if (!Number.isFinite(id)) continue;
      const state = String(t.state || "");
      if (state === "running") running.push(id);
      if (TASK_OPEN.includes(state)) open[id] = state;
    }
    return { at: now, running, open, questions: this.sweepQuestionsOf(who) };
  }

  /**
   * The parked questions THIS assistant had open when the mark was taken, by alert id. Recording them is how
   * "was a question answered" is compared later rather than guessed: a question that was open at the mark and
   * reads `answered` now is one the look answered.
   */
  sweepQuestionsOf(who) {
    const mine = String(who || "");
    return (Array.isArray(this.alerts) ? this.alerts : [])
      .filter((a) => a && a.parked === true && String(a.status || "") === "open")
      .filter((a) => (String(a.assistantId || "").trim() || PRIMARY_ASSISTANT) === mine)
      .map((a) => String(a.id || ""))
      .filter(Boolean);
  }

  /**
   * Whether the last sweep STARTED anything, which is the strongest outcome the next interval is computed from.
   *
   * Two signals, because a start leaves two marks: a row that was not running when the sweep went out is running
   * now (a worker cut on it), or a row carries a `startedAt` after that instant (`linkTaskRun` stamps one when a
   * run is linked onto a row that was already in flight). A look that settled, parked or requeued a row started
   * nothing and is judged by `sweepHandledSince` below instead: it is not the quiet look the backoff is for.
   */
  sweepStartedSince(who, now = this.nowMs()) {
    const mark = this.sweepMark.get(who);
    if (!mark) return false;
    const before = new Set(Array.isArray(mark.running) ? mark.running : []);
    return this.queueRowsOf(who).some((t) => {
      const id = Number(t.id);
      if (String(t.state || "") === "running" && !before.has(id)) return true;
      const started = Date.parse(String(t.startedAt || ""));
      return Number.isFinite(started) && started > mark.at;
    });
  }

  /**
   * Whether the last sweep HANDLED anything: no row started, but one changed state (a finished row was settled, a
   * row was parked or unparked, a stale row was requeued, a row moved away), or a worker's question that was open
   * at the mark reads `answered` now. The mark carries the state of every open row beside its questions, so this
   * is a comparison of two recorded looks rather than an inference from `startedAt` timestamps.
   */
  sweepHandledSince(who) {
    const mark = this.sweepMark.get(who);
    if (!mark) return false;
    const before = mark.open && typeof mark.open === "object" ? mark.open : {};
    const nowStates = new Map();
    for (const t of this.queueRowsOf(who)) {
      const id = Number(t.id);
      if (Number.isFinite(id)) nowStates.set(id, String(t.state || ""));
    }
    for (const [rawId, was] of Object.entries(before)) {
      const id = Number(rawId);
      if (!nowStates.has(id)) return true; // the row moved away or was removed: the queue is not the one the mark recorded
      if (nowStates.get(id) !== was) return true; // settled, parked, unparked, requeued
    }
    const openQuestions = Array.isArray(mark.questions) ? mark.questions : [];
    return openQuestions.some((id) => {
      const a = (Array.isArray(this.alerts) ? this.alerts : []).find((x) => x && String(x.id || "") === String(id));
      return Boolean(a) && String(a.status || "") === "answered";
    });
  }

  /**
   * The three-valued outcome of the look the mark was taken for, in the order the cases exclude each other:
   * STARTED (a row went running) beats HANDLED (a row changed state, or a question was answered) beats IDLE (the
   * queue read clean and nothing moved). Only IDLE multiplies the interval: STARTED returns it to the floor and
   * HANDLED leaves it exactly where it was.
   */
  sweepOutcomeSince(who, now = this.nowMs()) {
    if (!this.sweepMark.has(who)) return "idle";
    if (this.sweepStartedSince(who, now)) return "started";
    if (this.sweepHandledSince(who)) return "handled";
    return "idle";
  }

  /**
   * Decide the interval that follows the sweep which is due now, from the three-valued OUTCOME of the previous
   * one, and take the mark this sweep will be measured by. A sweep that STARTED work puts the cadence back on its
   * floor, one that HANDLED work leaves the interval unchanged, and only one that found nothing at all multiplies
   * the interval by the backoff and clamps it at the ceiling. Nothing is decided when no earlier sweep exists: the
   * first look of a process is on the floor, exactly as it always was.
   */
  settleSweepInterval(who, bounds, now = this.nowMs(), rec = null) {
    const from = this.sweepMinutesFor(who, bounds);
    // The FIRST look of a process decides nothing: there is no earlier sweep to judge, so the interval it leaves in
    // force is the one it ran on. Only a mark (taken below) makes the next look measurable, which is also why a fresh
    // process starts on the floor even with a backoff stored.
    const measured = this.sweepMark.has(who);
    const outcome = measured ? this.sweepOutcomeSince(who, now) : null;
    const to = measured ? nextSweepMinutes(from, bounds, { outcome }) : from;
    this.sweepInterval.set(who, to);
    this.sweepMark.set(who, this.sweepMarkOf(who, now));
    // The line says WHICH of the three the look was, with the minutes it left in force, so a reader can see why
    // the next look is 30 or 120 minutes away. Every measured look journals one: the unchanged case is exactly the
    // one the reader asked to be able to tell apart from a multiplication.
    if (measured && rec) {
      const name = rec.name || who;
      const line =
        outcome === "started"
          ? `${name}: the sweep started work - the interval is back at its floor (${lookMinutes(to)} min)`
          : outcome === "handled"
            ? `${name}: the sweep handled work and started nothing - the interval is unchanged (${lookMinutes(to)} min)`
            : `${name}: the sweep found nothing to start - the interval is now ${lookMinutes(to)} min (ceiling ${lookMinutes(bounds.max)})`;
      this.journalAdd("cadence", rec.threadId || null, line);
    }
    return { from, to, outcome, started: outcome === "started" };
  }

  /**
   * THE READER SPOKE, AND THAT IS ALL IT IS: A RESET. A message from the reader puts the sweep's interval back on
   * its floor, so the queue sweep goes to the minimum time window - and it schedules NOTHING (reader correction
   * 2026-12-15, row 1110). There is no extra wake, no sweep behind the answer and no second turn: the send that
   * used to sit here is what "the user is currently waking up the assistant after every time I speak" was made
   * of. The next sweep is the ordinary cadence look, one floor window away, exactly as if the reader had stayed
   * silent.
   *
   * Both clocks still move to the message, and that is part of the reset rather than a second effect: the queue's
   * own look and the standing cadence both count from here, so the reset lands one floor window away and the
   * message itself fires nothing early. The mark is dropped for the same reason it always was: the next look is
   * measured from where the reader left the queue, not from the last sweep the backoff was doubting.
   */
  readerSpoke(id = PRIMARY_ASSISTANT, now = this.nowMs()) {
    const rec = this.assistantRecord(id);
    if (!rec) return null;
    const who = rec.id;
    const profile = this.profileOf(who);
    const bounds = sweepBounds(profile);
    this.sweepInterval.set(who, bounds.min);
    this.sweepMark.delete(who);
    this.cadenceAt.set(who, now);
    this.queueIdleAt.set(who, now);
    this.journalAdd(
      "cadence",
      rec.threadId || null,
      `${rec.name || who}: the reader spoke - the sweep is back at its floor (${lookMinutes(bounds.min)} min), and nothing runs behind this answer`,
    );
    return { assistantId: who, floorMinutes: bounds.min, queued: false };
  }


  // A run that settled `failed`: the card's EXITED chip. This is the `exited` rule's detector, and it is a
  // STATUS check on the run the store holds — never a read of the page's DOM — so it works with the float closed,
  // after a reload and on a panel whose browser is not running at all.
  //
  // The transition is one terminal key: a failed card is re-emitted as its tree is measured, as a title lands and
  // on every reload, and `exitSeen` keeps all of those to the first sighting. A newer run on the same thread is a
  // repair that took the failure over: the card's EXITED is then history, and the repair's own end is what gets
  // reported. The threshold (`exitedSeconds`, default 30) is measured from the run's own `endedAt` — not from when
  // this process noticed it — so a restart does not restart the clock; the tree measurement is given the settle's
  // own ceiling before the notice is built from what is there. `0` wakes on the transition itself.
  checkExit(job, now = Date.now(), list = null) {
    if (!job || String(job.status || "") !== "failed") return null;
    const who = this.assistantIdForJob(job) || PRIMARY_ASSISTANT;
    if (!this.settingsFor(who).enabled) return null;
    if (this.isOwnRun(job)) return null;
    const key = terminalKey(job);
    if (!key || this.exitSeen.has(key)) return null;
    const ended = endedAtMs(job);
    if (!ended || ended < this.bootedAt) return null;
    // A newer run on the thread is a repair. It may be live (a repair turn on its way) or already finished; either
    // way the EXITED card is no longer the thread's latest word.
    let others = list;
    if (!others) {
      try {
        others = this.jobs.list() || [];
      } catch {
        others = [];
      }
    }
    let latest = null;
    for (const other of others) {
      if (!other || other.thread !== job.thread || other.id === job.id) continue;
      if (!newerTurn(other, job)) continue;
      if (!latest || newerTurn(other, latest)) latest = other;
    }
    if (latest) {
      this.exitSeen.add(key);
      return null;
    }
    // The tree facts are part of the notice; wait for the measurement, with the same ceiling the settle uses.
    if (job.tree?.pending && now - Number(job.tree.at || ended) < SETTLE_MEASURE_MS) return null;
    if (now - ended < Math.max(0, Number(this.settings.exitedSeconds) || 0) * 1000) return null;
    this.exitSeen.add(key);
    const payload = job.completion || null;
    const exitedFor = durationText(now - ended) || "a moment";
    const reason = payload?.reason ? `${payload.reason} — ` : "";
    return this.fired("exited", key, {
      thread: job.thread,
      turnId: job.id,
      job,
      title: `${nameOf(job)} is EXITED`,
      detail: `${reason}${exitedFor} at EXITED · ${payload ? commitsLine(payload) : "commits not measured"}`,
      evidence: [
        { label: "EXITED", value: `${exitedFor} (threshold ${this.settings.exitedSeconds}s)` },
        ...completionEvidence(payload),
      ],
      severity: "warn",
      notice: payload ? renderCompletionNotice(payload) : "",
      // One run's terminal result is one wake: a watch that already woke the assistant about this finish leaves
      // this alert filed and journalled, not a second turn.
      terminal: { thread: job.thread, key },
      forceWake: true,
    });
  }
}

export { SETTLE_MEASURE_MS, isObject };
