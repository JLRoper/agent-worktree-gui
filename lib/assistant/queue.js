// One assistant's own task queue: the work THAT assistant is carrying, and the place another assistant (or the
// reader) can put work, change who owns it, or take it away.
//
// The queue is a NEW store for every assistant, #1 included: state/assistants/<id>/queue.json. There is no legacy
// layer, because there never was a queue — #1's queue is not a key in assistant.json and never was, so there is
// nothing to migrate and no second place for the same list. A single assistant's queue is a small JSON document
// beside its charter and its settings, and a reader who opens the directory sees everything that assistant
// remembers in one place.
//
// A task is {id, title, detail, state, owner, createdBy, createdAt, startedAt, doneAt, doneBy, thread, threads[],
// threadTrees{}, project, worktree, files[], lane, laneAllow[], order, attempts, reason, hold, movedFrom[], runId,
// pipelineRun, waveId, abandoned}. `thread` is the FIRST agent that carried it and the legacy field
// every older queue file already speaks; `threads` is every agent that has carried it, first first, so a re-queued
// task keeps the console rows of the run that went before. `threadTrees` is the tree EACH of those threads ran in,
// `{ "<thread>": { path, project } }`, written at the link: `worktree` below moves with the newest run, so without it
// a stage run's tree is gone the moment the row moves. `runId` is the RUN the row is on NOW - the gateway's run
// id, or the panel's job id when the gateway gave none - and the running/stale verdict is derived from that run's
// status, because one thread can hold a dead attempt and a live retry at once (see the run section below). `state` is one of queued | running | parked | done. Everything else —
// stale, conflict — is DERIVED at read time from the job store and the scanned rows and is never written to the
// file: a running task whose thread stopped is still "running" on disk until the panel or the assistant decides
// what to do with it, and a queued task that touches a running task's files is still queued, just shown as skipped
// with the reason. Writing those flags would make a snapshot of the job store into state, and the next read would
// believe it after the run was gone.
//
// Two fields are new in this pass and both are about ORDER rather than autonomy. `hold` is the machine-readable half
// of a park ({kind, value, since}, see the hold section), and `lane` names the file two rows share so the digest can
// say which of them goes first. The panel renders that order; it never starts anything because of it.
//
// `laneAllow` is the ONE recorded exception to a lane. A lane is a refusal at the cut now (lib/spawn-check.js
// `laneRefusal`), not only an order in the digest: when another live job's row claims one of this row's files, a SPAWN
// for this row is refused. The exception names the file, the live holder row it was decided about, who allowed it, when
// and why, so a later reader can say who lifted the rule instead of finding a check that silently stopped firing.
//
// `order` is the READER's half of the same question: the place a card was dragged to, stored per task and applied as
// the tiebreak inside a state bucket (a bucket is the pane's running/queued/parked/done grouping, and it always wins
// over `order` — a dragged card cannot leave its section). It is optional, because every queue file written before
// the drag existed carries none: a row without one falls back to its id, which is the order the pane drew before.
//
// The cap is applied on the way IN and on the way OUT, exactly as ./store-file.js does for assistant.json: a cap
// that moves from one side to the other changes how much history a restart remembers, silently, in the one
// direction nobody notices until a restart reads less than the running process had. The rule here keeps the active
// work: when the file is over the cap the oldest DONE tasks go first, and only then the oldest active ones.
//
// This module owns the schema, the caps and the transitions. The Assistant owns the file path (resolved from its
// charter's directory) and the read-modify-write that journals and repaints; the route module owns HTTP. Nothing
// here touches the job store or git — the callers pass `isLive(thread)` and `rowFor(task)` in.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { reasonOf } from "./read.js";
import { jobTreePath } from "../job-trees.js";
import { tagOf } from "../tree-names.js";
// The file-claim comparison is shared with lib/spawn-check.js, which must not import this module back (this module
// imports the checks). One matcher, so the digest and the cut cannot disagree about what "the same file" means.
import { filesIntersect, intersectingFiles, normQueueFile } from "../queue-files.js";
// The lane predicate: ONE function decides whether another live row holds one of this row's files, and the same
// function writes the sentence the digest prints and the cut refuses with.
import { laneRefusal, liveRowHolders, sentenceOf } from "../spawn-check.js";

// The one fact that keeps this module's own clock off a row the DRIVER owns while its round is live: a round with a
// parent tree has no single branch to land until its assembly is on the record (lib/task-pipeline.js
// `roundOwesAssembly`, which `settleTasks` tests before it closes anything).
import { roundOwesAssembly } from "../task-pipeline.js";

export const QUEUE_VERSION = 1;
// What a task's marker means: ○ queued, ● running, ⏸ parked, ✓ done. `stale` and `conflict` are not states — they
// are what a reader is told about a task that is still in one of these four.
export const TASK_STATES = ["queued", "running", "parked", "done"];
export const TASK_OPEN = ["queued", "running", "parked"];
export const TASK_CAP = 200;
export const TASK_TITLE_MAX = 200;
export const TASK_DETAIL_MAX = 4000;
export const TASK_REASON_MAX = 600;
export const TASK_FILE_MAX = 300;
export const TASK_FILES_MAX = 40;
export const TASK_THREAD_MAX = 120;
export const TASK_THREADS_MAX = 20;
// The id of the RUN a row is on, not only the thread it is on. A gateway run id is `run_` and eight hex digits, and
// a store row the gateway never gave one carries the panel's own job id (eight hex) instead; the cap is generous so a
// hand-written file cannot paste a paragraph here, and short enough that the field stays an identifier.
export const TASK_RUN_MAX = 120;
export const MOVED_MAX = 20;
// A park's machine-readable half (see the hold section below) and the name of the lane a row shares with its peers.
// `permission` is the sixth kind: a row parked on a permission record (lib/remote-writes.js) that is waiting for the
// reader's answer. It is testable against the record's own state - pending holds the row, a deny or an expiry releases
// it - which is what lets an answered or abandoned card move the row instead of leaving it parked on nothing.
export const TASK_HOLD_KINDS = ["thread", "job", "task", "path", "permission", "manual"];
export const TASK_HOLD_VALUE_MAX = 300;
export const TASK_LANE_MAX = 200;
// A task's project is a NAME, not a path — the card's meta line has room for one short word beside the files, and a
// path there is what would push them off it. Long enough for a real directory name, short enough to never wrap alone.
export const TASK_PROJECT_MAX = 60;
// The wave a task belongs to (lib/waves.js): an OPAQUE id the task names, never a group joined by its path, branch or
// lane. The cap keeps it an identifier; a value beyond it is clipped, which leaves it unresolved rather than dropped.
export const TASK_WAVE_MAX = 120;
// The key of the turn line that filed a row: `<turn id>|<kind>|<index>`, which is a uuid8, a word and a small
// number — about forty characters. The cap is generous only so a hand-written file cannot paste a paragraph here.
export const TASK_CARRIED_KEY_MAX = 120;
// A recorded overlap exception: who allowed this row to share one file with ONE live holder row, when, and why. It is
// a list because one row can be allowed against more than one file (and, over time, more than one holder), and each
// entry names the holder it was decided about - an exception is a decision, not a blanket waiver.
export const TASK_LANE_ALLOW_MAX = 8;
export const TASK_LANE_ALLOW_BY_MAX = 80;
export const TASK_LANE_ALLOW_REASON_MAX = 200;
// The digest's own default, and the ceiling a hand-edited file cannot exceed. Both are assistant settings too
// (config.js's DEFAULTS), so the page and a preamble read the same numbers.
export const DIGEST_SIZE_DEFAULT = 5;
export const DIGEST_SIZE_MAX = 20;
export const SWEEP_EVERY_DEFAULT = 1;
export const SWEEP_EVERY_MAX = 20;

const clip = (s, n) => {
  const t = String(s ?? "");
  return t.length > n ? t.slice(0, n) : t;
};
const nowIso = (at) => new Date(at || Date.now()).toISOString();

/** Where one assistant's queue lives, relative to the state directory (beside its charter and settings). */
export const queueRelFor = (id) => path.join("assistants", String(id || ""), "queue.json");
/** The absolute file for one assistant's queue. */
export const queuePathOf = (stateDir, id) => path.join(String(stateDir || ""), queueRelFor(id));

// One comparable form for a file a task claims. The matcher lives in lib/queue-files.js because lib/spawn-check.js
// compares the same claims and cannot import this module back; these names stay exported here so every existing
// import site keeps reading them from the queue.
export { filesIntersect, intersectingFiles, normQueueFile };
const normQueueFiles = (list) => {
  const src = Array.isArray(list) ? list : String(list ?? "").split(/[,\n\r]+/);
  const out = [];
  const seen = new Set();
  for (const raw of src) {
    const file = normQueueFile(raw);
    if (!file || seen.has(file)) continue;
    seen.add(file);
    out.push(clip(file, TASK_FILE_MAX));
    if (out.length >= TASK_FILES_MAX) break;
  }
  return out;
};

// One recorded overlap exception, normalised. An entry without a file and a person who allowed it is dropped: the
// whole point of the record is that a later reader can say who lifted the lane rule and for which file. `holder` is
// the row the decision was made about; a hand-written entry may leave it out, and then it covers any holder on that
// file - which is weaker than one the panel records, not a second kind of rule.
export const normLaneAllows = (raw) => {
  const src = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
  const out = [];
  for (const entry of src) {
    if (!entry || typeof entry !== "object") continue;
    const file = normQueueFile(entry.file);
    const by = clip(String(entry.by || "").trim(), TASK_LANE_ALLOW_BY_MAX);
    if (!file || !by) continue;
    const holder = Number(entry.holder);
    out.push({
      file: clip(file, TASK_FILE_MAX),
      holder: Number.isFinite(holder) && holder > 0 ? holder : null,
      by,
      at: entry.at && Number.isFinite(Date.parse(String(entry.at))) ? new Date(String(entry.at)).toISOString() : null,
      reason: clip(String(entry.reason || "").trim(), TASK_LANE_ALLOW_REASON_MAX),
    });
    if (out.length >= TASK_LANE_ALLOW_MAX) break;
  }
  return out;
};

// The threads that have carried one task, FIRST one first. `thread` is the legacy field every older reader and every
// queue file written before `threads` existed still speaks, so it is always the first entry of the list — and a record
// with no `threads` at all reads as the one-element list its `thread` names. The CURRENT run is the LAST entry: a
// re-queued task picks up a second agent, and the one that went before stays on the record as the console row it was.
// Duplicates are dropped, because a task whose thread was re-edited must not grow a sub-row for the same agent twice.
const normThreads = (legacy, list) => {
  const out = [];
  const add = (v) => {
    const s = clip(String(v ?? "").trim(), TASK_THREAD_MAX);
    if (!s || out.includes(s)) return;
    out.push(s);
    // The cap keeps the NEWEST entry, never the first twenty. The last thread is the run carrying the task NOW
    // (`currentThread`), so a cap that refused it froze `currentThread` on the 20th for the rest of the row's life:
    // the 24-stage run recorded 24 threads on a row capped at 20, and 19 stage runs settled on `loop-20` — a job
    // that had already finished — while the worker those stages actually had was still running. The legacy FIRST
    // entry stays first (older readers speak it), so the entry dropped is the oldest of the LATER ones.
    if (out.length > TASK_THREADS_MAX) out.splice(1, 1);
  };
  add(legacy);
  for (const v of Array.isArray(list) ? list : []) add(v);
  return out;
};

/** Every agent that has carried one task, first first; the LAST entry is the run carrying it now. */
export const taskThreads = (t) => normThreads(t?.thread, t?.threads);

// WHICH TREE EACH AGENT RAN IN. A task keeps ONE `worktree`, and a later link moves it - a pipeline stage's run is
// cut in its own tree, and the moment the row moves the tree before it is gone. Without a record per thread the card
// cannot say where an agent worked, and the only other link (the job store) keeps 80 conversations, so a stage run
// from last week is untraceable. `{ "<thread>": { path, project } }` is written at the link, additive and keyed by the
// thread, and it is dropped for threads the record no longer carries - the map cannot outlive the list it describes.
// An entry with no path is dropped: a thread whose tree nobody wrote down has NOTHING recorded, which is a different
// answer from a path, and the card draws nothing rather than a guess.
const normThreadTrees = (value, threads) => {
  const src = value && typeof value === "object" && !Array.isArray(value) ? value : null;
  if (!src) return undefined;
  const known = new Set(threads);
  const out = {};
  for (const [thread, rec] of Object.entries(src)) {
    const th = String(thread ?? "").trim();
    if (!th || !known.has(th) || !rec || typeof rec !== "object") continue;
    const where = String(rec.path ?? "").trim();
    if (!where) continue;
    const project = normProject(rec.project);
    out[th] = project ? { path: where, project } : { path: where };
  }
  return Object.keys(out).length ? out : undefined;
};

/** The tree one task recorded for each of its threads, keyed by thread; absent when nothing was ever written. */
export const taskThreadTrees = (t) => normThreadTrees(t?.threadTrees, taskThreads(t));

/** The thread whose run carries the task NOW — the newest agent on the record, or null for a task nobody has run. */
export const currentThread = (t) => taskThreads(t).at(-1) || null;

// ---- the round a pipeline row is on ------------------------------------------------------------------------
//
// A row on a pipeline is not carried by one run. A ROUND carries it, one stage at a time, and each stage's worker is
// cut on its own thread with its own run: `pipelineRun.stageRuns[]` is that ledger, newest last, and the row's
// `threads[]` is every agent that has carried it, newest last too.
//
// The row's `runId` names the run of ONE link. When a stage settles and the driver moves the row on, the new stage
// starts a different run on a different thread; a reader that stops at `runId` then calls the row dead while its round
// is working on the later stage thread. That is how four rows (#48, #345, #260, #264) read as dead runs while their
// rounds were live on 2026-11-09, which invites a hand to cancel work that is running.
//
// So a pipeline row reads its liveness from the ROUND: every run the round names, newest first - the ledger's own
// `job` and `thread` per stage run, then the row's threads list - and the first one the store says is still going is
// the row's live job. The row's own thread (the legacy FIRST entry) is the last resort, used only when the round names
// nothing of its own: a row with no `pipelineRun` keeps exactly the answer it had before this section existed.

/** The round's own runs, newest first: `{stage, thread, job, status}` per stage ledger entry, then the row's later
 *  threads. Empty for a row that is on no pipeline, and for a row whose round cut no thread. */
export function roundRuns(t) {
  const run = t && typeof t.pipelineRun === "object" && !Array.isArray(t.pipelineRun) ? t.pipelineRun : null;
  if (!run) return [];
  const mine = taskThreads(t);
  const own = mine[0] || null; // the row's own thread: the legacy first entry, not a round cut
  const out = [];
  const add = (stage, thread, job, status) => {
    const st = String(stage ?? "").trim() || null;
    const th = String(thread ?? "").trim() || null;
    const jb = String(job ?? "").trim() || null;
    if (!th && !jb) return;
    if (jb && out.some((x) => x.job === jb)) return;
    if (th && out.some((x) => x.thread === th)) return;
    out.push({ stage: st, thread: th, job: jb, status: String(status ?? "").trim().toLowerCase() || null });
  };
  const entries = Array.isArray(run.stageRuns) ? run.stageRuns.filter((e) => e && typeof e === "object") : [];
  for (let i = entries.length - 1; i >= 0; i -= 1) add(entries[i].stage, entries[i].thread, entries[i].job, entries[i].status);
  for (const thread of mine.slice().reverse()) {
    if (!thread || thread === own) continue;
    add(null, thread, null, null);
  }
  return out;
}

/** The job one round entry names: its own `job` id first (the panel's job id or the gateway's run id), then the
 *  newest record on its thread. null when neither is in the store. */
function jobOfRoundRun(at, jobs) {
  const list = Array.isArray(jobs) ? jobs : [];
  const id = String(at?.job || "");
  if (id) {
    const hit = list.find((j) => j && (String(j.id || "") === id || String(j.runId || "") === id));
    if (hit) return hit;
  }
  const thread = String(at?.thread || "");
  if (!thread) return null;
  const onThread = list.filter((j) => j && String(j.thread || "") === thread);
  if (!onThread.length) return null;
  return onThread.slice().sort((a, b) => String(a.startedAt || "").localeCompare(String(b.startedAt || ""))).at(-1);
}

/**
 * What a pipeline row's ROUND says about its liveness, or null for a row the round names nothing for.
 *
 * Walks `roundRuns` newest first and answers with the first run still going: `live: true`, `by: "round"`, the job it
 * read, the stage and thread it stands on. When nothing the round names is going the round is SETTLED and the answer
 * says so (`live: false`), naming the newest stage and the status it ended with - never the row's original thread's
 * run, which is the sentence that made a live round look cancelled.
 *
 * `guessed` is true only when the answer came from a bare thread (the ledger named no job id for it): the same honesty
 * the tree and thread fallbacks carry. A ledger entry that names its job is evidence.
 */
export function roundLiveness(t, { jobs = null, isLive = () => false } = {}) {
  const runs = roundRuns(t);
  if (!runs.length) return null;
  const list = Array.isArray(jobs) ? jobs : null;
  for (const at of runs) {
    const run = jobOfRoundRun(at, list);
    const status = run ? String(run.status || "").toLowerCase() || null : null;
    const live = run ? liveRunStatus(status) : Boolean(at.thread) && safeIsLive(isLive, at.thread);
    if (!live) continue;
    const thread = at.thread || (run && String(run.thread || "")) || null;
    const id = run ? runIdOfJob(run) : null;
    const exact = Boolean(run) && Boolean(at.job) && (String(run.id || "") === at.job || String(run.runId || "") === at.job);
    return {
      by: "round",
      live: true,
      run,
      status,
      thread,
      stage: at.stage,
      job: id,
      why: at.stage
        ? `the round is live at stage ${at.stage}: ${id ? `run ${id} is ${status}` : `thread ${thread} has a live run`}${thread ? ` on thread ${thread}` : ""}`
        : `the round's thread ${thread} has a live run`,
      guessed: !exact,
    };
  }
  const newest = runs[0];
  const run = jobOfRoundRun(newest, list);
  const status = newest.status || (run ? String(run.status || "").toLowerCase() || null : null);
  const thread = newest.thread || (run && String(run.thread || "")) || null;
  const when = hhmm((run && (run.endedAt || run.startedAt)) || null);
  return {
    by: "round",
    live: false,
    run,
    status,
    thread,
    stage: newest.stage,
    job: run ? runIdOfJob(run) : null,
    why: newest.stage
      ? `the round is settled: stage ${newest.stage} ${status ? `ended ${status}${when ? ` ${when}` : ""}` : "names no live run"}${thread ? ` on thread ${thread}` : ""}`
      : `the round is settled: ${thread ? `thread ${thread} has no live run` : "it names no live run"}`,
    guessed: false,
  };
}

// ---- the run a row is on ---------------------------------------------------------------------------------
//
// A row used to carry a THREAD and nothing else, and a thread is not one run. A re-queued task's thread can hold a
// failed attempt and a live retry at the same time, so a liveness test that reads the slug cannot tell which of the
// two is going: it calls the row live while its own run is dead, and dead while a retry on that same thread is
// working. That is how four rows were once counted as in flight from their names rather than from evidence.
//
// So the row names the RUN: `runId`, written at the cut (`linkTaskRun`) and again at every resume, and its running and
// stale state is derived from THAT run's status in the job store. Two rows sharing a thread no longer share a verdict.
//
// A row with no run id - every queue file written before this field, a run the gateway refused before it had an id -
// keeps the old answer, but it is a GUESS and is marked as one (`by` is "tree" or "thread", never "run"): a live run
// standing in the row's own tree first, then a live run on its thread. The card prints the guess rather than passing
// it off as evidence, which is the whole difference between a name and a fact.
export const normRunId = (raw) => {
  const s = String(raw ?? "").trim();
  return s ? clip(s, TASK_RUN_MAX) : null;
};

/** The id a job is named by on a queue row: the gateway's run id, or the panel's job id when the gateway gave none. */
export const runIdOfJob = (job) => normRunId(job?.runId || job?.id);

// A job status whose turn is still going. The same list the page's own chip reads (public/queue-cards.js's
// QUEUE_LIVE), kept here because this module owns the verdict and the two must not drift.
const LIVE_RUN_STATUS = new Set(["running", "starting", "waiting", "waiting_for_approval", "queued"]);
const liveRunStatus = (status) => LIVE_RUN_STATUS.has(String(status || "").toLowerCase());
// The tree a run stands in, with the same precedence lib/jobs.js's `treeOfJob` uses: the tree that OWNS the agent
// first, because a run that has not been handed a directory yet still has an owner.
const normRunTree = (p) =>
  String(p ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
const runTreeOf = (j) => normRunTree(jobTreePath(j));

/** The run one row names, found in the job store by gateway run id, or by the panel's job id when that is what the
 * row was given. null for a row that names no run, and for one whose run the store no longer holds. */
export function runOfTask(t, jobs) {
  const id = normRunId(t?.runId);
  if (!id) return null;
  const list = Array.isArray(jobs) ? jobs : [];
  return list.find((j) => j && (String(j.runId || "") === id || String(j.id || "") === id)) || null;
}

/**
 * What a running row's run is doing — the one derivation the tab, the digest and the page's card share.
 *
 * `by` says where the answer came from, and it is the distinction this function exists for:
 *
 *   "run"    the row names a run and the store answered for it. `live` is that run's status and nothing else.
 *   "tree"   a live run stands in the row's tree path — a guess, marked `guessed`.
 *   "thread" no live run in the tree; the old answer, a live run on the row's thread — a guess as well.
 *   null     nothing to guess from (no run id the store can answer for, no thread, no tree), so nothing is claimed.
 *
 * A caller that hands no store at all cannot resolve a named run, so it gets the guessing answer and says so; every
 * caller in the panel passes `jobs`, which is what makes the run id evidence rather than decoration.
 *
 * @returns {{by: string|null, live: boolean|null, run: object|null, status: string|null, why: string, guessed: boolean}}
 */
export function runLiveness(t, { jobs = null, isLive = () => false } = {}) {
  const list = Array.isArray(jobs) ? jobs : null;
  const id = normRunId(t?.runId);
  if (id && list) {
    const run = runOfTask(t, list);
    if (!run) {
      // The run the row names is gone. On a pipeline row that is not the verdict: the round may be carrying the row
      // on a later stage thread, whose run the row never named.
      const round = roundLiveness(t, { jobs: list, isLive });
      if (round) return round;
      return {
        by: "run",
        live: false,
        run: null,
        status: null,
        why: `run ${id} is not in the run store — it ended and was trimmed, or this panel never held it`,
        guessed: false,
      };
    }
    const status = String(run.status || "").toLowerCase() || null;
    if (liveRunStatus(status)) return { by: "run", live: true, run, status, why: `run ${id} is ${status}`, guessed: false };
    // The named run has ENDED. A pipeline row's round is the answer, not that one link: the stage it moved to has its
    // own run on its own thread, and reading the dead link alone is what called four live rounds dead.
    const round = roundLiveness(t, { jobs: list, isLive });
    if (round) return round;
    const ended = hhmm(run.endedAt || run.startedAt);
    return {
      by: "run",
      live: false,
      run,
      status,
      why: `run ${id} ended ${status || "without a status"}${ended ? ` ${ended}` : ""} on thread ${run.thread || currentThread(t) || "(none)"}`,
      guessed: false,
    };
  }
  // No run id (or no store to read it against): the round's own ledger is better evidence than a guess from the tree
  // or from whichever thread happens to be newest, so it is asked before either.
  const round = roundLiveness(t, { jobs: list, isLive });
  if (round) return round;
  // The old answer, said as the guess it is.
  if (list && t?.worktree) {
    const want = normRunTree(t.worktree);
    const inTree = want ? list.find((j) => j && liveRunStatus(j.status) && runTreeOf(j) === want) || null : null;
    if (inTree) {
      return {
        by: "tree",
        live: true,
        run: inTree,
        status: String(inTree.status || "").toLowerCase() || null,
        why: `no run id on the row — guessed from its tree: run ${inTree.runId || inTree.id} on ${inTree.thread} is live there`,
        guessed: true,
      };
    }
  }
  const thread = currentThread(t);
  if (thread && safeIsLive(isLive, thread)) {
    return {
      by: "thread",
      live: true,
      run: null,
      status: null,
      why: `no run id on the row — guessed from its thread: ${thread} has a live run`,
      guessed: true,
    };
  }
  return {
    by: id ? null : thread ? "thread" : null,
    live: false,
    run: null,
    status: null,
    // The old sentence is kept for the old case, because a reader knows it; what is new is that the row says it is
    // GUESSING. A row that names a run never reaches here unless the caller had no store to read it against.
    why: id
      ? `run ${id} is named on the row, but there is no run store to read it against`
      : !thread
        ? "no thread recorded — nothing is running this task"
        : `that thread has no live run — and the row names no run id, so this is the old guess; the work stopped without being finished or re-queued`,
    guessed: Boolean(id) || Boolean(thread),
  };
}

// ---- holds: what a park is waiting on, in a form the panel can test --------------------------------------
//
// A park used to be a sentence. `reason` is written once, clipped to 100 characters in the digest, and nothing ever
// read it again: `settleTasks` returned early for every state that was not `running`, so a parked row could only
// leave `parked` by a hand. The sentence was usually a release condition — "the live resume run (…-396ea9) is
// working in the event-multi checkout, starts when it settles" — and the half that the clip ate was the thread name,
// which is the half a reader could act on. Three rows on the reader's board were parked for hours on conditions that
// had already stopped being true.
//
// `hold` is the testable half of the park: {kind, value, since}. `kind` says what to look at, `value` names it, and
// `since` is when the park was written (the digest says it out loud). The five kinds:
//
//   thread  a run on that thread (matched by full name, or by the six-hex tag a rename keeps) — true while it is live
//   job     one job id in the job store — true while that job is live
//   task    another row in the SAME queue (#60) — true until that row reads done
//   path    a file or directory — true while it exists (the panel never guesses where it went)
//   permission  one permission record id (lib/remote-writes.js) — true while the record is pending; a deny or an
//           expiry releases the row with the record's own reason, which is what makes a card the row's continuation
//   manual  nothing to test. "Needs a decision" is not a condition that becomes false, so a manual park is NEVER
//           released by the panel — not after a thousand sweeps. Only a hand moves it.
//
// No hold at all is a legitimate, permanent value and reads exactly like `manual`. The panel never invents a hold out
// of `reason`: the ten rows already on disk name threads, row ids and paths in prose, ambiguously, and a hold guessed
// wrong releases work somebody is still holding.
export function normHold(raw) {
  if (!raw || typeof raw !== "object") return null;
  const kind = String(raw.kind ?? "").trim().toLowerCase();
  if (!TASK_HOLD_KINDS.includes(kind)) return null;
  const value = clip(String(raw.value ?? "").trim(), TASK_HOLD_VALUE_MAX);
  // `manual` is the one kind that needs no value; every other kind names something, and a hold that names nothing
  // can never be tested — which is the defect, wearing a field.
  if (kind !== "manual" && !value) return null;
  const since = raw.since && Number.isFinite(Date.parse(String(raw.since))) ? new Date(String(raw.since)).toISOString() : null;
  return { kind, value, since };
}

/**
 * Whether a hold names something the panel can TEST, and so can end on its own.
 *
 * `manual` is the one kind with nothing to test (`holdState` answers `held: null`), and a park with NO hold is
 * the same decision in a shorter coat: nothing about either becomes false, so nothing ever releases the row and
 * no sweep can act on it. Every other kind names a thread, a job, a row or a path, and each of those can read
 * over. One definition, because `holdState` and the queue's open-row count must not drift apart.
 */
export const holdIsTestable = (hold) => {
  const h = normHold(hold);
  return Boolean(h && h.kind !== "manual");
};

/** The row id a `task` hold names, from `#60`, `60` or `60 ` — null when the value is not an id at all. */
export const holdTaskId = (value) => {
  const m = /^\s*#?\s*(\d+)\s*$/.exec(String(value ?? ""));
  return m ? Number(m[1]) : null;
};

const normLane = (raw) => {
  const s = String(raw ?? "").trim();
  return s ? clip(normQueueFile(s) || s.toLowerCase(), TASK_LANE_MAX) : null;
};

// The wave a task names, carried VERBATIM the way `pipelineRun` is: this module is not the wave store's reader, so a
// record naming a wave the store no longer holds (or one in another initiative) has to reach the window as it was
// written, and normalising a broken one to null here would silently put the task back in no wave - the one fallback
// the contract forbids. Absent means no wave; it does NOT mean the first wave, and nothing gets a default.
export const normWaveId = (raw) => {
  const s = String(raw ?? "");
  return s ? clip(s, TASK_WAVE_MAX) : null;
};

// A member ABANDONED for a named reason (lib/waves.js): a person's decision that the work will not land, recorded as
// the sentence that decided it. It is authored data, not a state: the queue's four states stay the queue's, and a
// bare `true` or an empty object is NOT an abandonment - an unnamed one is a status word, and a status word cannot
// close a wave gate. Accepts a string (the reason) or `{reason, at, by}`; anything else reads as none.
export const normAbandoned = (raw) => {
  if (raw == null || raw === false || raw === "") return null;
  const source = typeof raw === "string" ? { reason: raw } : raw && typeof raw === "object" ? raw : null;
  if (!source) return null;
  const reason = clip(String(source.reason ?? "").replace(/\s+/g, " ").trim(), TASK_REASON_MAX);
  if (!reason) return null;
  return {
    reason,
    at: source.at ? String(source.at) : null,
    by: String(source.by ?? "").trim() || null,
  };
};

// THE WAVE DRIVER'S DECISION, written on the row it read (lib/waves-driver.js). It is EVIDENCE, not state: no read
// derives a wave's state from it, and the one question it answers is "has this settle already started something", so
// a replayed settle, a restart or a second pass starts nothing twice. `job` is the settled job's id or run id, exactly
// as the driver was handed it, and the match on a replay is exact. `wave` is the wave whose settle was answered and
// `task` is the member the decision started (null when it started nothing).
//
// The vocabulary is closed and small: `start` (a member was started), `opened` (auto on opened the next wave),
// `done` (the wave closed on membership), `surfaced` (auto off: the next wave waits for a person), `empty` (the next
// wave holds no cards) and `refused` (a member was named and could not be started, with the reason).
export const WAVE_ADVANCE_ACTIONS = ["start", "opened", "done", "surfaced", "empty", "refused"];
export const normWaveAdvance = (raw) => {
  const a = raw && typeof raw === "object" ? raw : null;
  if (!a) return null;
  const action = WAVE_ADVANCE_ACTIONS.includes(String(a.action || "")) ? String(a.action) : null;
  const at = String(a.at || "").trim() ? String(a.at) : null;
  if (!action || !at) return null;
  const task = Number(a.task);
  return {
    at,
    by: clip(String(a.by || "").trim(), 80) || null,
    wave: normWaveId(a.wave),
    job: clip(String(a.job || "").trim(), TASK_RUN_MAX) || null,
    action,
    task: Number.isFinite(task) && task > 0 ? task : null,
    why: clip(String(a.why || "").replace(/\s+/g, " ").trim(), TASK_REASON_MAX),
  };
};

/** The stamp a row carries, normalised. A row that was never driven reads null, never a default decision. */
export const waveAdvanceOf = (task) => normWaveAdvance(task?.waveAdvance);

// A task's project, kept as the DIRECTORY NAME it names rather than the path a caller happened to have: the panel
// writes `agent-worktree-gui` at a cut, a script may post `C:/ProjectDevelopment/agent-worktree-gui`, and the card has
// room for the first. Both separators are split, because a Windows caller writes either; an empty value is null, which
// is exactly what a queue file written before this field reads as, so no file has to be migrated.
export const normProject = (raw) => {
  const leaf =
    String(raw ?? "")
      .trim()
      .replace(/\\/g, "/")
      .replace(/\/+$/, "")
      .split("/")
      .filter(Boolean)
      .pop() || "";
  return leaf ? clip(leaf, TASK_PROJECT_MAX) : null;
};

// The key of the turn line that filed a row (`<turn id>|queue|<index>`). It is an IDENTITY, not prose: trimmed and
// clipped, never derived from the title, because the title is the reader's to edit and a key that changed with it
// would let the same line file again. An absent key reads as null — "no key" — which is what every row filed by a
// reader or by a build before this field reads as, and a missing key is never a match for another missing key.
export const normCarriedKey = (raw) => {
  const s = String(raw ?? "").trim();
  return s ? clip(s, TASK_CARRIED_KEY_MAX) : null;
};

// ---- order: the reader's place for a row ----------------------------------------------------------------
// The pane already groups rows by state — running, then queued, then parked, then done — and that grouping is the
// first half of the sort, always. `order` is the second half, and it is the READER's: the place a card was dragged
// to. Both halves are needed, because a drag may only move a card inside its own group.
export const TASK_BUCKET = { running: 0, queued: 1, parked: 2, done: 3 };
// A stored order is a positive whole number. Anything else (a hand-edited string, a zero, a negative) reads as "no
// order", which is the same as a file written before the drag existed.
const normOrder = (raw) => {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
};
/** The number a row is sorted by: its own `order`, or its id when it has none — the order the pane always drew. */
export const orderOf = (t) => {
  const n = Number(t?.order);
  return Number.isFinite(n) && n > 0 ? n : Number(t?.id) || 0;
};
/** The one comparator: `order` first, id as the final tiebreak so two rows with the same order never shuffle. */
export const byQueueOrder = (a, b) => orderOf(a) - orderOf(b) || Number(a?.id) - Number(b?.id);

// A job status whose turn the panel is still holding. Kept local rather than imported from lib/jobs.js: this module
// is the queue's own schema and has never reached into the job store — the caller hands `jobs` in.
const HOLD_LIVE_STATUS = new Set(["running", "starting", "waiting"]);
const holdIsLiveStatus = (status) => HOLD_LIVE_STATUS.has(String(status || "").toLowerCase());
const hhmm = (at) => {
  const ms = Date.parse(String(at || ""));
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(11, 16) : null;
};
const safeIsLive = (isLive, thread) => {
  try {
    return Boolean(isLive(thread));
  } catch {
    return false;
  }
};
// A permission record's state, asked through whatever reader the caller has. null means this caller cannot tell, which
// the hold reports as `held: null` rather than guessing - a guess here releases a row somebody's card is still holding.
const safePermission = (read, id) => {
  try {
    const out = read(id);
    return out && typeof out === "object" ? out : null;
  } catch {
    return null;
  }
};
// A relative path hold is resolved against the task's own tree, because that is the directory the reader was looking
// at when they wrote it; an absolute one is taken as written.
const resolveHoldPath = (value, worktree) => {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (path.isAbsolute(raw) || /^[a-zA-Z]:[\\/]/.test(raw)) return raw.replace(/\\/g, "/");
  const base = String(worktree || "").trim();
  return base ? path.resolve(base, raw) : path.resolve(raw);
};

/**
 * Whether one hold still holds, judged from the facts the caller already has in hand.
 *
 * `held` is three-valued on purpose: true (still waiting), false (the thing it waits on is over — release the row),
 * and null (this caller cannot tell). A digest rendered from a read with no job store gets null for a thread or job
 * hold and says so instead of guessing; a settle always has `jobs` and `isLive`, so it always gets an answer.
 *
 * @returns {{kind: string, value: string, held: boolean|null, why: string, short: string}}
 */
export function holdState(hold, { isLive = () => false, jobs = null, tasks = [], task = null, permissionStatus = null } = {}) {
  const h = normHold(hold);
  const list = Array.isArray(jobs) ? jobs : null;
  const queue = Array.isArray(tasks) ? tasks : [];
  if (!holdIsTestable(h)) {
    return { kind: "manual", value: "", held: null, why: "nothing the panel can test", short: "(manual)" };
  }
  const value = h.value;
  const since = hhmm(h.since);
  // permission - a row parked on the card a cut's ask raised (lib/turnover-ask.js). The record IN PROCESS is the whole
  // of the hold: while it is pending the row waits, and once it is answered, denied or swept the row is released with
  // the reason the record gives. A caller with no reader to ask (a digest built from arguments alone) gets null.
  if (h.kind === "permission") {
    const read = typeof permissionStatus === "function" ? safePermission(permissionStatus, value) : null;
    const short = `on permission ${clip(value, 60)}`;
    if (!read) return { kind: "permission", value, held: null, why: "no permission store to read", short: `${short} (unchecked)` };
    if (read.pending) return { kind: "permission", value, held: true, why: `permission ${value} is waiting for an answer`, short: `${short} (waiting)` };
    if (read.expired) {
      const why = String(read.why || "").trim();
      return { kind: "permission", value, held: false, why: `permission ${value} expired${why ? `: ${why}` : " without an answer"}`, short: `${short} (expired)` };
    }
    if (String(read.choice || "") === "deny") {
      return { kind: "permission", value, held: false, why: `permission ${value} was denied${read.by ? ` by ${read.by}` : ""}`, short: `${short} (denied)` };
    }
    return { kind: "permission", value, held: false, why: `permission ${value} was answered ${String(read.choice || "").trim() || "yes"}`, short: `${short} (answered)` };
  }
  if (h.kind === "task") {
    const target = holdTaskId(value);
    const row = target ? queue.find((x) => Number(x?.id) === target) : null;
    if (!row) {
      return {
        kind: "task",
        value,
        held: false,
        why: `${target ? `#${target}` : value} is not in this queue`,
        short: `held by ${target ? `#${target}` : value} (not in this queue)`,
      };
    }
    const done = row.state === "done";
    return {
      kind: "task",
      value,
      held: !done,
      why: done ? `#${target} is done` : `#${target} is ${row.state}`,
      // The brief's own words: "parked held by #60 since 21:36".
      short: `held by #${target}${since ? ` since ${since}` : ""}${done ? " (done)" : ""}`,
    };
  }
  if (h.kind === "path") {
    const resolved = resolveHoldPath(value, task?.worktree);
    const there = Boolean(resolved) && existsSync(resolved);
    return {
      kind: "path",
      value,
      held: there,
      why: there ? `${value} exists` : `${value} is gone`,
      short: `on path ${clip(value, 120)} (${there ? "exists" : "gone"})`,
    };
  }
  if (h.kind === "job") {
    if (!list) return { kind: "job", value, held: null, why: "no job list to read", short: `on job ${clip(value, 60)} (unchecked)` };
    const job = list.find((j) => String(j?.id || "") === value || String(j?.runId || "") === value);
    if (!job) {
      return { kind: "job", value, held: false, why: `job ${value} is not in the job store`, short: `on job ${clip(value, 60)} (no such job)` };
    }
    if (holdIsLiveStatus(job.status)) return { kind: "job", value, held: true, why: `job ${value} is ${job.status}`, short: `on job ${clip(value, 60)} (live)` };
    const ended = hhmm(job.endedAt);
    return {
      kind: "job",
      value,
      held: false,
      why: `job ${value} ended ${String(job.status || "?")}${ended ? ` ${ended}` : ""}`,
      short: `on job ${clip(value, 60)} (ended${ended ? ` ${ended}` : ""})`,
    };
  }
  // thread — the name as the job store spells it, matched by full name first and then by the tag a rename keeps, so a
  // tree renamed by the panel does not release a hold on work that is still running.
  const tag = tagOf(value);
  const matches = (j) => {
    const name = String(j?.thread || "");
    if (name === value) return true;
    return Boolean(tag) && tagOf(name) === tag;
  };
  const short = tag || clip(value, 60);
  if (safeIsLive(isLive, value) || (list && list.some((j) => matches(j) && holdIsLiveStatus(j.status) && safeIsLive(isLive, j.thread)))) {
    return { kind: "thread", value, held: true, why: "is live", short: `on thread ${short} (live)` };
  }
  if (!list) return { kind: "thread", value, held: null, why: "no job list to read", short: `on thread ${short} (no live run)` };
  const runs = list.filter(matches).sort((a, b) => String(a?.startedAt || "").localeCompare(String(b?.startedAt || "")));
  const last = runs[runs.length - 1];
  if (!last) return { kind: "thread", value, held: null, why: `no run on record for ${value}`, short: `on thread ${short} (no run on record)` };
  const status = String(last.status || "?");
  // A run the store still calls live is live, whatever `isLive` said — the two answers disagree only while a card is
  // being reconciled, and the wrong one here parks a row on a run that is not there.
  if (holdIsLiveStatus(status)) return { kind: "thread", value, held: true, why: "is live", short: `on thread ${short} (live)` };
  const ended = hhmm(last.endedAt || last.startedAt);
  return {
    kind: "thread",
    value,
    held: false,
    why: `ended ${status}${ended ? ` ${ended}` : ""}`,
    short: `on thread ${short} (ended${ended ? ` ${ended}` : ""})`,
  };
}

/**
 * The stale half of a park the panel cannot test.
 *
 * A `manual` hold — or no hold at all — is never released by the panel, because "needs a decision" is not a condition
 * that becomes false. Its `reason` can still have become false: the prose usually names the row it waits for
 * ("blocked on #38 landing as PR #276"), and #38 reading done is exactly the fact that ended the wait. Nothing here
 * writes anything — a hold guessed out of prose is the defect this field replaced — but the digest can SAY the
 * sentence has gone stale, so a later turn does not wait on a fact the board already read.
 *
 * Only the FIRST id the sentence names is judged, and only when it is a row in THIS queue: "#38 (see PR #276)" must
 * not read stale because some task #276 happens to be done, and an id with no row in the queue says nothing about
 * the park.
 *
 * @returns {{task: number, state: string, why: string}|null}
 */
export function staleReason(task, tasks = []) {
  const t = task && typeof task === "object" ? task : null;
  if (!t || t.state !== "parked") return null;
  const hold = normHold(t.hold);
  if (hold && hold.kind !== "manual") return null;
  const m = /#\s*(\d+)/.exec(String(t.reason || ""));
  const id = m ? Number(m[1]) : null;
  if (!id) return null;
  const row = (Array.isArray(tasks) ? tasks : []).find((x) => Number(x?.id) === id);
  if (!row || row.state !== "done") return null;
  return { task: id, state: "done", why: `#${id} is done` };
}

/**
 * One task, normalised. A record without an id or a title is dropped rather than trusted: the file is hand-editable,
 * and a task nobody can name is a task nobody can act on. An unknown state falls back to `queued` — the only state
 * that asks for a decision.
 */
export function pickTask(raw) {
  const t = raw && typeof raw === "object" ? raw : null;
  if (!t) return null;
  const title = clip(String(t.title ?? "").trim(), TASK_TITLE_MAX);
  if (!title) return null;
  const id = Number.isFinite(Number(t.id)) && Number(t.id) > 0 ? Number(t.id) : null;
  if (!id) return null;
  const state = TASK_STATES.includes(String(t.state || "")) ? String(t.state) : "queued";
  const movedFrom = Array.isArray(t.movedFrom)
    ? t.movedFrom
        .filter((m) => m && typeof m === "object" && String(m.to || "").trim())
        .map((m) => ({
          from: String(m.from || "").trim() || null,
          to: String(m.to || "").trim(),
          by: String(m.by || "").trim() || null,
          at: m.at || null,
        }))
        .slice(-MOVED_MAX)
    : [];
  // One list, one legacy field: the record is written with `thread` FIRST (every older reader reads it) and the whole
  // run history behind it in `threads`. A hand-edited file that carries only one of the two still reads as both.
  const threads = normThreads(t.thread, t.threads);
  return {
    id,
    title,
    detail: clip(String(t.detail ?? ""), TASK_DETAIL_MAX),
    state,
    owner: String(t.owner || "").trim() || null,
    createdBy: String(t.createdBy || "").trim() || null,
    createdAt: t.createdAt || null,
    // The turn line that filed this row, when an assistant's QUEUE line did: `<turn id>|queue|<index>`. It is
    // written at file time and asked for by every later read of that line (see `addTask`), because the panel's
    // mark of which turns it has harvested is a 50-id window that ages out — and this does not. Absent on every
    // row a reader filed, and on every row written before the field existed, so no file has to be migrated.
    carriedKey: normCarriedKey(t.carriedKey),
    startedAt: t.startedAt || null,
    doneAt: t.doneAt || null,
    doneBy: String(t.doneBy || "").trim() || null,
    thread: threads[0] || null,
    threads,
    // The tree each of those threads ran in ({ "<thread>": { path, project } }), written at the link. Absent on
    // every row written before the field existed - which reads as "nothing recorded", never as a guessed tree.
    threadTrees: normThreadTrees(t.threadTrees, threads),
    // The RUN this row was last handed, written at the cut and at every resume (see the run section above). Absent on
    // every file written before the field existed, which reads as "no run id" - the guessing fallback, never a guess
    // passed off as evidence. A link with no id to give leaves whatever is here alone.
    runId: normRunId(t.runId),
    worktree: String(t.worktree || "").trim() || null,
    // The project the row is about, as a NAME. Absent on every file written before this field existed, which is why
    // the card DERIVES one from the worktree when it is missing and draws nothing when even that says nothing.
    project: normProject(t.project),
    files: normQueueFiles(t.files),
    // A lane is a NAME two rows share by claiming the same file (see `laneInfo`): a stored one is taken as written,
    // and an absent one is derived from the files at read time, so a queue file written before lanes existed still
    // orders correctly.
    lane: normLane(t.lane),
    // A recorded overlap exception (see `normLaneAllows` and lib/spawn-check.js `laneRefusal`): the file, the live
    // holder row the decision was made about, who allowed it, when and why. Absent on every row nobody allowed, and
    // an entry without a person's name is dropped - a waiver nobody signed is not a decision.
    laneAllow: normLaneAllows(t.laneAllow),
    // Where the reader dragged it. Absent on every file written before the pane had a drag; `orderOf` falls back to
    // the id for those, so an old queue keeps the order it always had.
    order: normOrder(t.order),
    attempts: Number.isFinite(Number(t.attempts)) ? Math.max(0, Number(t.attempts)) : 0,
    reason: clip(String(t.reason || ""), TASK_REASON_MAX),
    // The park's testable half. Absent (or `manual`) means the park is the reader's own and the panel never releases
    // it — that is a decision, not a missing value, so nothing here infers one from the reason.
    hold: normHold(t.hold),
    movedFrom,
    // The task's PIPELINE assignment (lib/task-pipeline.js): `{pipeline, stage, enteredAt}`, or null for "the assistant
    // decides". Carried VERBATIM, because this file is not the pipeline's reader: a record naming a pipeline the bundle
    // no longer holds has to reach the window as `unresolved`, and normalising a broken one to null here would silently
    // put the task back on the default path — the one fallback the contract forbids.
    pipelineRun: t.pipelineRun ?? null,
    // The WAVE this task belongs to (lib/waves.js), carried the same way: an opaque id, kept as written (an unknown one
    // reaches the window as unresolved, never dropped), and absent on every file that predates waves. Membership is
    // explicit, so this field is the ONLY link between a task and a wave - no path, branch or lane is read as one.
    waveId: normWaveId(t.waveId),
    // The abandonment a person recorded, with the reason it happened. A member the wave gate closes as abandoned
    // rather than done; absent on every row nobody abandoned, and an unnamed one normalises to none (see normAbandoned).
    abandoned: normAbandoned(t.abandoned),
    // The WAVE DRIVER's last decision for this row (see `normWaveAdvance`): written by the driver on the record it
    // read, never by a read. It is what makes a replayed settle start nothing twice, and the board draws nothing from
    // it - a decision is evidence, and the wave's own state is still derived on every read.
    waveAdvance: normWaveAdvance(t.waveAdvance),
  };
}

// The cap, applied identically on the way in and on the way out. Done work goes before live work: a queue's history
// is worth less than the task somebody is waiting on.
function capTasks(tasks = []) {
  const list = Array.isArray(tasks) ? tasks : [];
  if (list.length <= TASK_CAP) return list;
  const drop = new Set();
  const excess = list.length - TASK_CAP;
  for (const t of list) {
    if (drop.size >= excess) break;
    if (t.state === "done") drop.add(t.id);
  }
  for (const t of list) {
    if (drop.size >= excess) break;
    drop.add(t.id);
  }
  return list.filter((t) => !drop.has(t.id));
}

/**
 * Read one queue file into a snapshot. A missing file is a first boot, not an error. The nextId is DERIVED on load
 * rather than trusted: a hand-edited file must never be able to hand the same id out twice, which is the one property
 * the whole scheme rests on.
 *
 * KEPT UNTIL THE FILE CHANGES. A snapshot builds every assistant's queue, and it is rebuilt far more often than a
 * queue is written - measured 2026-11-24, the synchronous part of a snapshot build was dominated by these reads
 * (readQueueFile's own time plus the native read/openFileHandle frames it triggers): four queues of 0.4-0.5 MB each,
 * re-read, re-parsed and re-normalised on every build. A stat is ~40x cheaper than the read, so the parsed result is
 * kept against the file's mtime and size and dropped by writeQueueFile, which is the only writer this module owns.
 * A caller must treat the returned tasks as read-only: they are shared with the cache.
 * @returns {{found: boolean, error: string|null, tasks: object[], nextId: number}}
 */
const readCache = new Map(); // file -> { mtimeMs, size, result }
const READ_CACHE_CAP = 256;

export function readQueueFile(file) {
  if (!file) return { found: false, error: null, tasks: [], nextId: 1, stamp: "" };
  let stamp;
  try {
    const st = statSync(file);
    stamp = { mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    readCache.delete(file);
    return { found: false, error: null, tasks: [], nextId: 1, stamp: "" };
  }
  const hit = readCache.get(file);
  if (hit && hit.mtimeMs === stamp.mtimeMs && hit.size === stamp.size) return hit.result;
  let result;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.tasks) ? raw.tasks : [];
    const seen = new Set();
    const tasks = [];
    for (const r of list) {
      const t = pickTask(r);
      if (!t || seen.has(t.id)) continue;
      seen.add(t.id);
      tasks.push(t);
    }
    const capped = capTasks(tasks);
    const nextId = Math.max(
      Number(raw?.nextId) || 1,
      capped.reduce((n, t) => Math.max(n, Number(t.id) || 0), 0) + 1,
    );
    result = { found: true, error: null, tasks: capped, nextId };
  } catch (err) {
    // A broken file is cached too: re-parsing it on every build would cost the same as a good one and answer the same.
    result = { found: false, error: reasonOf(err), tasks: [], nextId: 1 };
  }
  // The stamp the page compares against its cached view: mtime+size as one string. It is written ONCE, on the parse that
  // this entry caches, so a cache hit answers with the stamp it was built from - and it moves on ANY writer's write,
  // which is the whole point of putting it in the payload (an assistant frame, /api/state) rather than a clock in the tab.
  result.stamp = `${stamp.mtimeMs}:${stamp.size}`;
  if (readCache.size >= READ_CACHE_CAP) readCache.delete(readCache.keys().next().value);
  readCache.set(file, { ...stamp, result });
  return result;
}

/**
 * Write one queue file. Atomic — tmp + rename — like every other store in this panel: a crash mid-write leaves the
 * previous queue intact rather than a half-written one. The cap is applied here as well as on read.
 * @returns {object[]} the tasks actually written
 */
export function writeQueueFile(file, tasks = [], nextId = null) {
  const list = capTasks((Array.isArray(tasks) ? tasks : []).map(pickTask).filter(Boolean));
  const doc = {
    version: QUEUE_VERSION,
    nextId: Math.max(Number(nextId) || 1, list.reduce((n, t) => Math.max(n, Number(t.id) || 0), 0) + 1),
    tasks: list,
  };
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(doc, null, 1)}\n`, "utf8");
    renameSync(tmp, file);
    readCache.delete(file); // this module's own write is the one change the stat could miss within its timestamp resolution
  } catch (err) {
    const e = new Error(`could not write ${file}: ${reasonOf(err)}`);
    e.code = "queue-write-failed";
    throw e;
  }
  return list;
}

/** Read one assistant's queue straight from its state directory. */
export function readQueueFor(stateDir, id) {
  return readQueueFile(queuePathOf(stateDir, id));
}

/** Write one assistant's queue straight to its state directory. */
export function writeQueueFor(stateDir, id, tasks, nextId = null) {
  return writeQueueFile(queuePathOf(stateDir, id), tasks, nextId);
}

// ---- the operations a caller may ask for --------------------------------------------------------------

/**
 * Add one task. The title is the only required field; everything else defaults to "nothing known yet" — `project` and
 * `files` included, so a caller that knows only the work is still a valid caller. The task starts
 * `queued` whatever the caller says: work that is already running is set to running by `setTaskState`, through the
 * same door as everything else, so the startedAt stamp is never a caller's guess.
 *
 * `carriedKey` is the turn line this row stands for (`<turn id>|queue|<index>`), and a row that already carries it is
 * returned instead of a second one being pushed: a turn re-read after the panel's 50-id harvest mark aged out must
 * not file its line again. The key comes from the CALLER's argument and never from `input`, because the page posts
 * `input` and must not be able to claim a line this panel never carried.
 * @returns {{task: object, tasks: object[], nextId: number, duplicate?: boolean}}
 */
export function addTask(tasks, input = {}, { by = "reader", at = new Date(), nextId = null, carriedKey = null } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const title = clip(String(input.title ?? "").trim(), TASK_TITLE_MAX);
  if (!title) {
    const e = new Error("a task needs a title");
    e.code = "queue-title";
    throw e;
  }
  const base = Math.max(Number(nextId) || 1, list.reduce((n, t) => Math.max(n, Number(t.id) || 0), 0) + 1);
  const key = normCarriedKey(carriedKey);
  if (key) {
    const already = list.find((t) => t && normCarriedKey(t.carriedKey) === key);
    if (already) return { task: already, tasks: list, nextId: base, duplicate: true };
  }
  const task = pickTask({
    ...input,
    id: base,
    title,
    // Overwrites whatever `input` carried: the key is the caller's to give (see above), never the payload's.
    carriedKey: key,
    state: "queued",
    createdBy: by,
    createdAt: nowIso(at),
    startedAt: null,
    doneAt: null,
    doneBy: null,
    // A new row is on no run yet, and the id is evidence rather than a field a caller may claim: the cut and the
    // resume write it (`linkTaskRun`), never a payload from the page.
    runId: null,
    attempts: 0,
    reason: "",
    // A new row is on nobody's abandonment list: an abandonment is a person's later decision, recorded through the
    // edit door with the sentence that decided it, never a field a create payload claims.
    abandoned: null,
  });
  list.push(task);
  return { task, tasks: capTasks(list), nextId: base + 1 };
}

/**
 * Change the words or the claims of one task. Owner and state are NOT here: they are the two facts with a history
 * (`reassignTask` records movedFrom, `setTaskState` stamps startedAt/doneAt), and a patch that could set them would be
 * a second door with none of the bookkeeping.
 * @returns {{task: object, tasks: object[]}|null} null when no task has that id
 */
export function editTask(tasks, id, patch = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const i = list.findIndex((t) => Number(t.id) === Number(id));
  if (i < 0) return null;
  const t = list[i];
  const next = { ...t };
  if (patch.title !== undefined) {
    const title = clip(String(patch.title ?? "").trim(), TASK_TITLE_MAX);
    if (!title) {
      const e = new Error("a task needs a title");
      e.code = "queue-title";
      throw e;
    }
    next.title = title;
  }
  if (patch.detail !== undefined) next.detail = clip(String(patch.detail ?? ""), TASK_DETAIL_MAX);
  // `reason` is the sentence a row is read by - why it is parked, why it finished - and it belongs here with the other
  // prose. `setTaskState` writes it on a move, but a row that is NOT moving (a park whose condition is still true, a
  // done row whose closure sentence is wrong) had no door to correct it: `state` with the same state returns early and
  // `edit` did not carry the field. Set or CLEARED by `""`; absent leaves the row alone, like every field here.
  if (patch.reason !== undefined) next.reason = clip(String(patch.reason ?? ""), TASK_REASON_MAX);
  // A member abandoned for a named reason (lib/waves.js): set with `{reason, at, by}` or a bare string, cleared with
  // `null` or `""`. An unnamed value normalises to null, so the gate answers cannot tell rather than closing on a
  // status word. `undefined` leaves the row alone, like every field here.
  if (patch.abandoned !== undefined) next.abandoned = normAbandoned(patch.abandoned);
  // The WAVE this card belongs to (lib/waves.js). Membership is the task's own `waveId`, so this edit is the ONE door a
  // card joins a wave through: a wave record holds no member list, and a route that wrote one would be a second map of
  // a fact the queue already keeps. Normalised by the SAME `normWaveId` the schema uses, in the same three shapes every
  // field here takes: absent leaves the row where it is (an ordinary title edit cannot pull a card out of its wave),
  // and `null` or `""` clears it, which is also how a card LEAVES the wave it came from - there is no separate move and
  // no default wave. An id the store does not hold is written VERBATIM, never nulled or replaced by the first wave: the
  // lane folds only the waves it finds, so an unknown one leaves the card in no wave's member list until the record
  // exists, and the row still names it.
  if (patch.wave !== undefined) next.waveId = normWaveId(patch.wave);
  if (patch.files !== undefined) next.files = normQueueFiles(patch.files);
  // Set or CLEARED: an edit that names no project is how a row whose project was a guess goes back to "nothing known",
  // which is the same state a file written before the field reads. Absent from the patch leaves the row alone, so an
  // ordinary title edit cannot erase the project the cut wrote.
  if (patch.project !== undefined) next.project = normProject(patch.project);
  // `runId` is the RUN the row is on, and an edit is the door a row FILED after the fact takes to name it: a SPAWN's
  // cut writes the id through `linkTaskRun`, but a row filed by a reader, a script or a stage carries no run at all,
  // so without this branch the only way to attach one was to re-cut the task - and until then the row could only be
  // read through the tree/thread guess, never through the run it actually names. Normalised by the SAME `normRunId`
  // the schema uses, so a script's value is clipped exactly like one from the store. Set or CLEARED, like `project`:
  // `null` or `""` returns the row to the guessing fallback a file written before the field reads as, and `undefined`
  // leaves it alone so a title edit cannot erase the run the cut wrote. The state is NOT touched here - starting a
  // row stays `setTaskState`'s decision, and this field only says WHICH run a running row is.
  if (patch.runId !== undefined) next.runId = normRunId(patch.runId);
  if (patch.lane !== undefined) next.lane = normLane(patch.lane);
  // A recorded overlap exception (lib/spawn-check.js `laneRefusal`). Set with a list, cleared with `[]` or `null`;
  // absent leaves it alone, like every field here. The queue's own `allow-overlap` action is the door that writes it,
  // and this branch is what makes that write land in the file through the same schema every read uses.
  if (patch.laneAllow !== undefined) next.laneAllow = patch.laneAllow === null ? [] : normLaneAllows(patch.laneAllow);
  // `order` is here so a hand-written or scripted edit can place a row without sending a whole list; the pane itself
  // goes through `reorderTasks`, which is the one door that checks the list as a whole.
  if (patch.order !== undefined) next.order = normOrder(patch.order);
  if (patch.hold !== undefined) {
    // The hold travels on the row's own fields because the only other door into a task (`setTaskState`) is handed
    // `state` and `reason` and nothing else by the route and by the Assistant's `queueMutate`. So a caller that wants a
    // typed park writes the hold here and then asks for `parked`; `setTaskState` CLAIMS it: it refuses one that is
    // already false at that moment and stamps its `since`. Setting it on a row that is not parked is inert by design —
    // nothing reads a hold on a queued or running row, and the park is what makes it mean something.
    if (patch.hold === null || patch.hold === "") {
      next.hold = null;
    } else {
      const hold = normHold(patch.hold);
      if (!hold) {
        const e = new Error(`a hold needs a kind (${TASK_HOLD_KINDS.join(", ")}) and a value — got ${JSON.stringify(patch.hold)}`);
        e.code = "queue-hold";
        throw e;
      }
      next.hold = hold;
    }
  }
  if (patch.thread !== undefined) {
    // A new thread is APPENDED to the task's agents, never a replacement: the pane draws one sub-row per agent, and the
    // run that had it first is the record of how the work got here. `thread` stays the legacy FIRST entry, so an older
    // reader that knows only that field keeps seeing the same thread it always did. An empty value is ignored — a
    // thread is a fact about a run that happened, and an edit cannot un-happen it.
    next.threads = normThreads(t.thread, [...(t.threads || []), patch.thread]);
    next.thread = next.threads[0] || null;
  }
  if (patch.worktree !== undefined) next.worktree = String(patch.worktree || "").trim() || null;
  list[i] = next;
  return { task: next, tasks: list };
}

/**
 * Move one task to another state, stamping the timestamps the state owns. A transition to the state it is already in
 * changes nothing and is reported as such: a press that did nothing must not look like a press that did.
 *
 * A PARK is the one transition that carries a claim about the world, so it is the one that can be refused before it is
 * written. The hold comes from `hold` when the caller has one, and otherwise from the row itself (a hold set through
 * `editTask`, which is the only door a route has). A hold that is already false — the target row is done, the thread
 * has no live run and its run has ended, the job is over, the path is gone — is refused with the sentence naming the
 * part that is false: parking on it would write a row that can only release on the next sweep, which is the same as
 * not parking at all. A `manual` park (and no hold) is always allowed and never released by the panel.
 *
 * Re-parking a row that is already parked is allowed when the hold changes (that is how one of the six prose parks on
 * disk becomes a typed one), and when the HOLD IS THE SAME but the reason or the detail differs: a park is a condition
 * (the hold) plus evidence (the reason and the detail), and the evidence is the caller's to correct. That second half
 * was missing: the early return dropped the new reason and detail on the floor and answered "already parked", so the
 * sentence a parked row is judged by could never be rewritten (row 79). A prose-only re-park keeps the hold's original
 * `since` - the park did not move - and a park that names a different hold stamps the new one.
 * @returns {{task: object, tasks: object[], changed: boolean}}
 */
export function setTaskState(tasks, id, next, { by = "reader", reason = "", detail = undefined, at = new Date(), hold, isLive, jobs, permissionStatus } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const i = list.findIndex((t) => Number(t.id) === Number(id));
  if (i < 0) return null;
  const want = String(next || "").trim();
  if (!TASK_STATES.includes(want)) {
    const e = new Error(`unknown task state: ${want || "(none)"} — use ${TASK_STATES.join(", ")}`);
    e.code = "queue-state";
    throw e;
  }
  const t = list[i];
  // An explicit hold wins; otherwise the row's own is what the park is claiming. `undefined` and `null` both mean
  // "whatever the row already carries", which is what makes the two-step park work without a second call site.
  const explicit = hold === undefined ? t.hold : hold;
  const claimed = normHold(explicit);
  if (explicit != null && explicit !== "" && !claimed) {
    const e = new Error(`#${t.id} cannot be parked on that hold: it needs a kind (${TASK_HOLD_KINDS.join(", ")}) and a value`);
    e.code = "queue-hold";
    throw e;
  }
  const judged =
    want === "parked" && claimed && claimed.kind !== "manual"
      ? holdState(claimed, { isLive: typeof isLive === "function" ? isLive : () => false, jobs: jobs ?? null, tasks: list, task: t, permissionStatus })
      : null;
  if (t.state === want) {
    // Already there. For every state but `parked` this is a no-op; for a park, a DIFFERENT hold is a re-park and is
    // applied (and validated) like any other, because "parked on the wrong thing" is the defect this replaces. A park
    // whose hold is UNCHANGED but whose prose differs is a correction of the evidence, and is applied too: the reason
    // and the detail are what a reader acts on, and dropping them because the condition did not move is what made a
    // parked row's prose unrewritable (row 79).
    if (want !== "parked") return { task: t, tasks: list, changed: false };
    const same = (claimed?.kind || null) === (t.hold?.kind || null) && (claimed?.value || "") === (t.hold?.value || "");
    const prose = reason === "" || clip(String(reason || ""), TASK_REASON_MAX) === clip(String(t.reason || ""), TASK_REASON_MAX);
    const noted = detail === undefined || clip(String(detail ?? ""), TASK_DETAIL_MAX) === clip(String(t.detail ?? ""), TASK_DETAIL_MAX);
    if (same && prose && noted) return { task: t, tasks: list, changed: false };
  }
  if (want === "parked" && judged && judged.held === false) {
    const e = new Error(
      `cannot park #${t.id} on ${claimed.kind} ${claimed.value}: ${judged.why} — that hold is already false, so the row could only release on the next sweep`,
    );
    e.code = "queue-hold";
    throw e;
  }
  const atIso = nowIso(at);
  const updated = { ...t, state: want };
  if (want === "running") {
    updated.startedAt = t.startedAt || atIso;
    updated.doneAt = null;
    updated.doneBy = null;
    updated.reason = "";
    updated.hold = null;
  } else if (want === "done") {
    // `startedAt` is the RUN's clock: it is stamped by a start (the running transition above, and `linkTaskRun`) and
    // by nothing else. Backfilling it here with the done clock made a row closed by hand before it ever ran claim a
    // zero-length run (round 4: 0 s for jobs that took 20 m 21 s and 14 m 00 s). A row that never started finishes
    // with `startedAt: null`, which readers draw as unknown.
    updated.startedAt = t.startedAt || null;
    updated.doneAt = atIso;
    updated.doneBy = String(by || "reader");
    updated.reason = clip(String(reason || t.reason || ""), TASK_REASON_MAX);
    updated.hold = null;
  } else if (want === "parked") {
    updated.doneAt = null;
    updated.doneBy = null;
    updated.reason = clip(String(reason || t.reason || ""), TASK_REASON_MAX);
    if (detail !== undefined) updated.detail = clip(String(detail ?? ""), TASK_DETAIL_MAX);
    // The park stamps `since` when the hold MOVES; a park that keeps the same hold (a prose correction, a second press
    // on the same thing) keeps the clock it was parked on, because the row has been held since then, not since now.
    const kept = (claimed?.kind || null) === (t.hold?.kind || null) && (claimed?.value || "") === (t.hold?.value || "") && t.hold?.since;
    updated.hold = claimed ? { kind: claimed.kind, value: claimed.value, since: kept ? t.hold.since : atIso } : null;
  } else {
    // queued: a re-queued task starts clean. attempts is history and survives; the stamps belong to the last try, and
    // a hold belongs to the park it was written for — leaving it behind would make the next park inherit a stale one.
    updated.startedAt = null;
    updated.doneAt = null;
    updated.doneBy = null;
    updated.reason = clip(String(reason || ""), TASK_REASON_MAX);
    updated.hold = null;
  }
  list[i] = updated;
  return { task: updated, tasks: list, changed: true };
}

/**
 * REPAIR a running row nothing is running: the action a STALE label owes a reader (row 570).
 *
 * STALE is a verdict, not a state - it is derived at read time, so no write can clear it. The row is stuck because the
 * file still says `running` while the run it named is gone (or it never named one), and the only doors out were the
 * generic Queue/Done presses, which do not say they repair anything. This transform performs the repair as ONE write:
 * the row goes to `queued` through `setTaskState` (which clears the stamps and the hold a park left), the dead `runId`
 * goes with it, and the reason records what was found. The THREAD history stays: `threads` is the record of what ran
 * and where, and erasing it would hide the very run the reader is being told about.
 *
 * `live` is REQUIRED to be false: a caller with no store cannot prove the row is stale, and a requeue of a live row
 * would take it away from the run that is working. `why` is the sentence the read derived (`staleWhy`), stored as the
 * reason so the next read says where it came from.
 *
 * @returns {{ok: true, task: object, tasks: object[], changed: boolean}|{ok: false, error: string}}
 */
export function requeueStale(tasks, id, { live = null, why = "", by = "reader", at = new Date() } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const t = list.find((row) => Number(row.id) === Number(id)) || null;
  if (!t) return { ok: false, error: `no task #${id} in this queue` };
  if (t.state !== "running") {
    return { ok: false, error: `#${t.id} is ${t.state}, not a running row - there is no stale run to repair` };
  }
  if (live !== false) {
    return {
      ok: false,
      error: `#${t.id} is still running${why ? ` (${why})` : ""} - a requeue would take a live row away from its run`,
    };
  }
  const reason = `requeued after a stale run: ${String(why || "").trim() || "nothing was running it"}`;
  const moved = setTaskState(list, t.id, "queued", { by, reason, at });
  if (!moved) return { ok: false, error: `no task #${t.id} in this queue` };
  // `runId` is the run the row is ON; a queued row is on none. Leaving the dead id behind would make the next Start
  // read the row as stale again from the same missing run, which is the defect this repair exists to end.
  const repaired = moved.tasks.map((row) => (Number(row.id) === Number(t.id) ? { ...row, runId: null } : row));
  const task = repaired.find((row) => Number(row.id) === Number(t.id)) || null;
  return { ok: true, task, tasks: repaired, changed: true };
}

/**
 * Link one task to the run a SPAWN just cut for it: the worker's thread, the worktree it runs in, `running` and the
 * startedAt stamp, written as ONE record. This is the write a SPAWN owes the queue row it named, and it is here
 * rather than in the caller because the two halves `editTask` (thread, worktree) and `setTaskState` (running) would
 * otherwise be two writes with a crash window between them — the row would name the thread while still reading
 * `queued`, which is the state the next digest has to guess about. One transform, one write, nothing left to edit.
 *
 * The thread is APPENDED to the task's agents, exactly as `editTask` does, so a re-run keeps the run that went
 * before; `thread` stays the legacy FIRST entry and the new one is the current agent. A task with no agent yet
 * takes it as both. `project` travels with the cut for the same reason `worktree` does — this is where the panel
 * learns it — and `startedAt` is the first start, like `setTaskState`'s running transition, with the hold of a
 * park this run releases cleared with the state.
 *
 * `runId` is the RUN this row is handed, and it is the half that makes the row's verdict evidence rather than a name:
 * two records can share one thread, and `runLiveness` reads THIS id's status. The cut and the resume both come
 * through here, so a row that was handed a live retry stops reading the dead attempt it named before.
 * @returns {{task: object, tasks: object[], changed: boolean}|null} null when no task has that id
 */
export function linkTaskRun(tasks, id, { thread = null, worktree = null, project = null, runId = null, at = new Date() } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const i = list.findIndex((t) => Number(t.id) === Number(id));
  if (i < 0) return null;
  const t = list[i];
  const thr = clip(String(thread ?? "").trim(), TASK_THREAD_MAX);
  const tree = String(worktree ?? "").trim();
  const name = normProject(project);
  const run = normRunId(runId);
  const next = { ...t };
  if (thr) {
    next.threads = normThreads(t.thread, [...(t.threads || []), thr]);
    next.thread = next.threads[0] || null;
    // WHICH TREE THIS AGENT RAN IN, written the one moment the panel knows all three: the thread, its worktree and
    // its project. `worktree` below moves with the newest link, so this is the only place the tree of an earlier
    // agent survives - and the card's agent line is what reads it (see `agentRowsFor`). A link with no tree to give
    // leaves whatever was recorded for this thread alone.
    if (tree) {
      const known = normThreadTrees(t.threadTrees, next.threads) || {};
      const prev = known[thr] || {};
      const project = name || prev.project || null;
      next.threadTrees = { ...known, [thr]: project ? { path: tree, project } : { path: tree } };
    }
  }
  // The RUN, not only the thread: a thread can hold a failed attempt and a live retry at once, and the row's stale
  // verdict is derived from this id's status (see `runLiveness`). A caller with no id to give - a store row the
  // gateway never admitted - leaves the old one in place rather than erasing it, exactly as `project` does.
  if (run) next.runId = run;
  if (tree) next.worktree = tree;
  // The cut is the ONE moment the panel knows which project this work is in, so the row is stamped here rather than
  // left to be derived from a tree path later. A caller with nothing to say leaves the field as it was.
  if (name) next.project = name;
  // A LINK FILLS FACTS; it is not a state transition. A row that is parked, or carries a hold, keeps its state, its
  // reason and its hold: the park was written while this spawn was being linked (the gate could not be read, the
  // worktree was in use), and writing `running` here erased the decision with no one left to re-read it. The spawn
  // that released the park did so through the park's own release path, which is what moves the row.
  const parkKept = t.state === "parked" || Boolean(normHold(t.hold));
  next.startedAt = t.startedAt || nowIso(at);
  if (!parkKept) {
    next.state = "running";
    next.doneAt = null;
    next.doneBy = null;
    next.reason = "";
    next.hold = null;
  }
  list[i] = next;
  return { task: next, tasks: list, changed: true };
}

/**
 * Hand one task to another owner. The move is recorded on the task (movedFrom) as well as in the journal: an assistant
 * reading its queue after a restart has to be able to see that the work came to it from somewhere, or it will treat
 * another assistant's half-done task as its own idea.
 *
 * This is the RECORD half of a Move. The record half alone was the whole of it once, and that was the defect: a task
 * handed to Assistant #2 kept sitting in Assistant #1's file with a new `owner` field, so the assistant it was moved to
 * never saw it and the one it left still carried it. The file half is `adoptTask` below — the caller records the move
 * here and then moves the record across, so the two cannot disagree about where the task lives.
 * @returns {{task: object, tasks: object[], changed: boolean}|null}
 */
export function reassignTask(tasks, id, owner, { by = "reader", at = new Date(), from = null } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const i = list.findIndex((t) => Number(t.id) === Number(id));
  if (i < 0) return null;
  const want = String(owner || "").trim();
  if (!want) {
    const e = new Error("reassigning a task needs an owner");
    e.code = "queue-owner";
    throw e;
  }
  const t = list[i];
  if (String(t.owner || "") === want) return { task: t, tasks: list, changed: false };
  const updated = {
    ...t,
    owner: want,
    // `from` is the queue the task was read out of, named by the caller that owns the file: a task added before it
    // carried an `owner` would otherwise record `from: null`, and a hand-over whose audit line cannot say where the
    // work came from is not a record of the move.
    movedFrom: [...t.movedFrom, { from: String(from || t.owner || "").trim() || null, to: want, by: String(by || "reader"), at: nowIso(at) }].slice(-MOVED_MAX),
  };
  list[i] = updated;
  return { task: updated, tasks: list, changed: true };
}

/**
 * Adopt a task into ANOTHER assistant's queue — the file half of a Move. The record comes in exactly as the owner's own
 * queue held it (state, thread, files, attempts and the `movedFrom` entry `reassignTask` just wrote all travel), with
 * one thing new: its id. Ids are per file and the target has never handed this one out, so the task enters under the
 * target's own `nextId` rather than colliding with a row that is already there.
 *
 * The task keeps its state on purpose: a running task handed over is still running, and a parked one is still blocked
 * for the reason it recorded. The move is about whose queue carries it, not about restarting it.
 * @returns {{task: object, tasks: object[], nextId: number, fromId: number}|null}
 */
export function adoptTask(tasks, task, { nextId = null } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const src = task && typeof task === "object" ? task : null;
  if (!src) return null;
  const base = Math.max(Number(nextId) || 1, list.reduce((n, t) => Math.max(n, Number(t.id) || 0), 0) + 1);
  // A `task` hold names a ROW in the queue it was written in, and ids are per file: #60 in Assistant #1's queue is not
  // #60 in #2's, so carrying the hold across would park the moved row on a stranger. Thread, job and path holds name
  // things outside the file and travel intact.
  const hold = src.hold && src.hold.kind === "task" ? null : src.hold;
  const copied = pickTask({ ...src, id: base, hold });
  // A record with no title is not a task (pickTask drops it), and filing one would put a nameless row in a queue whose
  // whole job is "what am I carrying".
  if (!copied) return null;
  list.push(copied);
  return { task: copied, tasks: capTasks(list), nextId: base + 1, fromId: Number(src.id) || null };
}

/** Remove one task. Deleting is a real delete: a removed task leaves no ghost in the digest. */
export function deleteTask(tasks, id) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const i = list.findIndex((t) => Number(t.id) === Number(id));
  if (i < 0) return null;
  const [task] = list.splice(i, 1);
  return { task, tasks: list };
}

/**
 * Put the queue in the READER's order — the whole visible id list, applied in one pass.
 *
 * This is the write half of the pane's drag, and it is deliberately one call over one list rather than "move task N
 * after task M": two single moves leave a moment where the queue is neither order, and a repaint in that moment
 * shows a list the reader never arranged. Every listed row gets `order` = its position (1-based); a row the caller
 * did not list keeps whatever it carried.
 *
 * Three refusals, each because the list describes something the pane cannot draw or the queue cannot honour:
 *
 *   - an id that is not in this queue, or the same id twice — the list is the queue, so it has to be that queue;
 *   - a list that crosses a state BUCKET (a queued row above a running one, a done row anywhere but last) — the pane
 *     groups by state first and the drag only moves a card inside its own group, so such a list is a caller's bug,
 *     not an order;
 *   - a queued row dragged above a row it HOLDS for (`hold.kind === "task"`, the target still open) — the blocked
 *     rule. A hold whose target is gone or done no longer holds, so it blocks nothing.
 *
 * The caller writes the returned array once (`writeQueueFile`), which is what makes the reorder atomic on disk.
 * @returns {{tasks: object[], order: number[], changed: boolean}}
 */
export function reorderTasks(tasks, ids) {
  const list = Array.isArray(tasks) ? tasks : [];
  const wanted = (Array.isArray(ids) ? ids : []).map((v) => Number(v));
  const refuse = (msg) => Object.assign(new Error(msg), { code: "queue-order" });
  if (!wanted.length) throw refuse("a reorder needs the full ordered id list");
  if (wanted.some((n) => !Number.isInteger(n) || n <= 0)) throw refuse(`a reorder names task ids — got ${JSON.stringify(ids)}`);
  if (new Set(wanted).size !== wanted.length) throw refuse("a reorder lists a task twice");
  const byId = new Map(list.map((t) => [Number(t.id), t]));
  for (const id of wanted) if (!byId.has(id)) throw refuse(`no task #${id} in this queue`);
  let bucket = -1;
  let prev = null;
  for (const id of wanted) {
    const t = byId.get(id);
    const b = TASK_BUCKET[t.state] ?? 9;
    if (b < bucket) throw refuse(`#${id} is ${t.state} — it cannot be listed after #${prev.id} (${prev.state})`);
    bucket = b;
    prev = t;
  }
  const pos = new Map(wanted.map((id, i) => [id, i]));
  for (const id of wanted) {
    const t = byId.get(id);
    if (t.state !== "queued" || t.hold?.kind !== "task") continue;
    const target = holdTaskId(t.hold.value);
    const held = target ? byId.get(target) : null;
    if (!held || held.state === "done") continue;
    if (pos.get(id) < pos.get(target)) throw refuse(`#${id} is held by #${target} — it cannot go above it`);
  }
  let changed = false;
  const next = list.map((t) => {
    const at = pos.has(Number(t.id)) ? pos.get(Number(t.id)) + 1 : t.order;
    if (!at || at === t.order) return t;
    changed = true;
    return { ...t, order: at };
  });
  return { tasks: next, order: wanted, changed };
}

// ---- what a reader (and a preamble) is shown ----------------------------------------------------------

// THE TREE a live run holds, for a row: the one fact a SPAWN needs about a tree that the row's state word does not
// say. Same comparison lib/jobs.js `liveJobsInTree` makes (a path key, live statuses only), kept here on the two
// facts the caller hands in (`jobs`, `worktree`); the row's OWN run is left out by run id and by thread, because
// that run is the row running, not somebody else holding its tree.
const normTreeKey = (p) =>
  String(p ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
function treeHolder(tree, jobs, { runId = null, thread = null } = {}) {
  const at = normTreeKey(tree);
  if (!at || !Array.isArray(jobs)) return null;
  const held = jobs.find(
    (j) =>
      j &&
      holdIsLiveStatus(j.status) &&
      String(j.id || "") !== String(runId || "") &&
      String(j.thread || "") !== String(thread || "") &&
      normTreeKey(jobTreePath(j)) === at,
  );
  return held ? { id: held.id, thread: held.thread || null, status: held.status } : null;
}

/**
 * The tasks with their DERIVED flags, without touching the file. Two rules:
 *
 *   stale    a task marked running whose thread has no live run in the job store. The run is gone; the task is not
 *            running any more, whatever the file says. A task with no thread at all is stale too — nothing is running
 *            it and nothing ever will until somebody gives it one.
 *   conflict a queued task whose files touch a running task's files. It is skipped with the reason, in the digest and
 *            on the tab: starting it would put two workers in one file. The blocker's own title and id travel with the
 *            reason, so the assistant can decide which one waits.
 *
 * A parked row also carries its hold's verdict (`holdState`), and the open rows carry their lane (see `laneInfo`).
 * Both are computed here rather than in the digest so the tab, the preamble and a script read the same answer.
 *
 * `rowFor(task)` returns the scanned row for the task's worktree (or null), so a running task can carry its PR verdict
 * without a second git read. A task with no worktree carries no row. `jobs` is optional: the route's read hands in
 * `isLive` and `rowFor` and no job list, and a hold whose verdict needs the store then reads `null` (honest) rather
 * than a guess. The settle always has the store, and that is the pass that acts.
 */
export function decorateTasks(tasks, { isLive = () => false, rowFor = () => null, jobs = null, permissionStatus = null } = {}) {
  const list = Array.isArray(tasks) ? tasks : [];
  // Two passes on purpose: the stale flag belongs to a running task, and a queued task's conflict report names the
  // blockers' staleness. Computing both in one map would need the map's own half-built output as input — so the
  // running tasks are decorated FIRST and the queued ones judge against those decorated records. A stale blocker is
  // named as stale in the skip reason, because "files in use by #4" and "files in use by #4 (stale)" ask a reader for
  // two different decisions: wait, or take the work over.
  const running = list.filter((t) => t.state === "running").map((t) => runningFlag(t, { isLive, rowFor, jobs }));
  const out = list.map((t) => {
    if (t.state === "running") return running.find((r) => r.id === t.id) || runningFlag(t, { isLive, rowFor, jobs });
    const o = { ...t, files: [...t.files] };
    // The row's own project is the fallback a card uses when the task itself does not name one: a task with no
    // worktree (queued, never cut) is still about a project when its row knows.
    const facts = rowFacts(t.worktree ? rowFor(t) : null, t.worktree);
    if (facts) o.row = facts;
    withAgentRows(o, t, rowFor);
    if (t.state === "queued" && t.files.length) {
      // THE LANE, decided by the same predicate the cut refuses with (lib/spawn-check.js `laneRefusal`). Before this,
      // the digest skipped a row whenever a running row touched its files - including a STALE running row whose run
      // had ended - while the cut refused only a live worker on the ROW or a live run in the TREE. A shared file was
      // neither, so the digest printed SKIP and the pre-flight answered ok:true for the same row. Now both read
      // `liveRowHolders` + `laneRefusal`: a holder is another row a live job is working, and the sentence built here
      // is the sentence the cut throws.
      const holders = liveRowHolders({
        task: o,
        rows: running,
        liveness: (r) =>
          r.stale
            ? { live: false }
            : {
                live: true,
                thread: currentThread(r),
                // A round's live job is the one the round's ledger names; a plain row's is the run it NAMES. The row's
                // own id is not a run id, so it is never used as one: an unnamed run is named by its thread instead.
                jobId: r.runBy === "round" && r.runJob ? r.runJob : normRunId(r.runId),
                status: r.runStatus || "running",
              },
      });
      const lane = holders.length ? laneRefusal({ task: o, holders }) : null;
      if (lane && lane.allowed !== true) {
        o.conflict = {
          with: holders.map((h) => ({ id: h.id, title: h.title || "", thread: h.thread, job: h.jobId || null, stale: Boolean(running.find((r) => r.id === h.id)?.stale) })),
          files: [...new Set(holders.flatMap((h) => h.files.map(normQueueFile)))],
        };
        o.skipped = sentenceOf(lane);
        o.laneRefusal = { code: lane.code, holder: lane.holder, files: lane.files };
      } else if (lane) {
        // A recorded exception is not a SKIP and not a silence: the row may start, and the digest says who allowed the
        // overlap and which file, because a waiver nobody can read later is the same as no record at all.
        o.laneAllowed = { holder: lane.holder, files: lane.files, allow: lane.allow };
      }
    }
    // THE TREE a live run holds. A row's state word says what the ROW is doing; it does not say that a SPAWN naming
    // that tree would be refused, which is the fact the assistant needs before it writes the line (lib/jobs.js
    // refuses a second cut in a held tree). The row's own run is not a holder - it is the row running - so it is
    // left out by run id and by thread, and the digest's LIVE half already reports it.
    if (Array.isArray(jobs)) {
      const held = treeHolder(t.worktree, jobs, {
        runId: t.state === "running" ? t.runId : null,
        // Only a RUNNING row's own thread is excluded: on a queued row a live run on its thread is the leftover
        // attempt that would make a SPAWN carrying its id refused, which is exactly the fact worth naming.
        thread: t.state === "running" ? currentThread(t) : null,
      });
      if (held) o.treeHeld = held;
    }
    return o;
  });
  for (const t of out) {
    // A hold is judged on every row that CARRIES one, not only on a park: a queued row's `task` hold is the rule the
    // pane's drag obeys ("cannot go above the row it holds for"), and the tab reads the same verdict the digest does.
    if (t.hold) t.holdState = holdState(t.hold, { isLive, jobs, tasks: list, task: t, permissionStatus });
    // …and a park the panel cannot TEST is judged one step further, so the digest can say its prose has gone stale.
    // This is a DERIVED field only: `settleTasks` still refuses to touch such a row, and nothing here writes.
    const stale = staleReason(t, list);
    if (stale) t.staleReason = stale;
  }
  return laneInfo(out);
}

/**
 * Order the rows that claim a common file, without starting anything.
 *
 * Two rows that claim ANY file in common are in one LANE, named by a file they share: `lib/assistant.js`. The lane is
 * the CONNECTED SET of rows under the file rule (`filesIntersect`), not one row's head file: A and B share x, B and C
 * share y, so A, B and C are one lane even though A and C share nothing. Membership by a single lane name would drop C
 * out of the order - and a row outside the lane is a row nobody is told to wait for - which is exactly how two workers
 * reached the same file while the digest was printing an order that did not name either of them.
 *
 * A lane is ordered by id, and a row whose run is LIVE heads it: it is already going, and calling a queued row with a
 * lower id "the head" would tell the live row to wait for a start that has not happened. With no live member the head is
 * the lowest id, as before. Every QUEUED member with a live peer reads `waitingOn`, carrying the FILE it shares with
 * that peer (and the peer's id), so the sentence names the file the two rows actually collide on - which is often not
 * the lane's own name. Starting either row now would put two workers in that file, which is the same rule the conflict
 * flag states, said as an order rather than as a warning.
 *
 * Only a QUEUED or RUNNING row takes part. A parked row is not a candidate to go first - it is waiting for somebody to
 * release it - so it neither heads a lane nor is ordered behind one; saying "after #2" about a row that will not start
 * until a reader acts is a worse answer than saying nothing.
 *
 * The lane is derived, not stored, unless a row carries its own (`lane` on the file), which still names the lane for
 * every member of its connected set: a queue file written before lanes existed still orders correctly, and there is one
 * fewer fact to keep in step. Nothing here changes a state or an id - the panel renders the order and the assistant
 * decides what to start.
 */
function laneInfo(rows) {
  const open = rows
    .filter((t) => t.state === "queued" || t.state === "running")
    .slice()
    .sort((a, b) => Number(a.id) - Number(b.id));
  if (open.length < 2) return rows;
  // A UNION-FIND over every claimed file, so "same lane" is exactly "reaches another member through shared files".
  const parent = new Map(open.map((t) => [t, t]));
  const rootOf = (t) => {
    let at = t;
    while (parent.get(at) !== at) at = parent.get(at);
    return at;
  };
  const label = new Map(); // root -> the lowest path the set shares, used when no member names a lane
  const join = (a, b, shared) => {
    const ra = rootOf(a);
    const rb = rootOf(b);
    const best = [label.get(ra), label.get(rb), ...shared].filter(Boolean).sort()[0] || null;
    if (ra === rb) {
      label.set(ra, best);
      return;
    }
    parent.set(rb, ra);
    label.set(ra, best);
  };
  for (let i = 0; i < open.length; i += 1) {
    for (let j = i + 1; j < open.length; j += 1) {
      const shared = intersectingFiles(open[i].files, open[j].files).map(normQueueFile).sort();
      if (shared.length) join(open[i], open[j], shared);
    }
  }
  const groups = new Map();
  for (const t of open) {
    const root = rootOf(t);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(t);
  }
  for (const members of groups.values()) {
    // One row alone in a connected set has nothing to be ordered against, so it is left exactly as it was.
    if (members.length < 2) continue;
    // A row that carries its own lane name still names the set (the lowest id that carries one wins, so every member
    // agrees); otherwise the lowest path the set shares is the name.
    const carried = (members.find((t) => String(t.lane || "").trim()) || {}).lane;
    const lane = String(carried || "").trim() || label.get(rootOf(members[0])) || intersectingFiles(members[0].files, members[1].files).map(normQueueFile).sort()[0];
    if (!lane) continue;
    // The LIVE members are already going, so the lowest-id one heads the lane; a queued row with a lower id is behind
    // it whatever the ids say. No live member: the lowest id heads it, as it always did.
    const live = members.filter((t) => t.state === "running" && t.stale !== true);
    const head = (live.length ? live : members)[0];
    for (const t of members) {
      t.lane = lane;
      t.laneHead = t.id === head.id;
      t.laneHeadId = head.id;
      delete t.waitingOn;
      if (t.state !== "queued") continue;
      // A recorded exception lifts the WAIT on the file it names, not the order and not the other files: a row allowed
      // to overlap on one file is still held by a live peer on any other file it claims.
      const covered = Array.isArray(t.laneAllowed?.files) ? t.laneAllowed.files : [];
      const uncovered = (files) => files.filter((f) => !covered.some((c) => normQueueFile(c) === normQueueFile(f)));
      const holder = live.find((m) => m !== t && uncovered(intersectingFiles(t.files, m.files)).length);
      if (!holder) continue;
      // The file named is the first this row shares with the holder that no record covers - the one that stops it.
      const file = uncovered(intersectingFiles(t.files, holder.files)).map(normQueueFile).sort()[0] || null;
      t.waitingOn = { id: Number(holder.id), lane, file };
    }
  }
  return rows;
}

// One scanned row, reduced to the facts a CARD draws. `project` and `branchKindLabel` ride along because the per-agent
// line needs them (see `agentRowsFor`), and the queue pane's meta line already reads `project` when the task itself
// names none.
function rowFacts(row, fallbackPath = null) {
  if (!row) return null;
  return {
    path: row.path || fallbackPath || null,
    branch: row.branch || null,
    project: String(row.project || "").trim() || null,
    verdict: row.verdict || null,
    ahead: Number.isFinite(Number(row.ahead)) ? Number(row.ahead) : null,
    pr: row.pr && typeof row.pr === "object" ? { number: row.pr.number || null, state: row.pr.state || null } : null,
    kind: row.branchKind || null,
    kindLabel: row.branchKindLabel || null,
  };
}

// THE TREE EACH AGENT RAN IN, in the order of `threads`, as the card's agent lines read it. One entry per thread: the
// project and the landed verdict of THAT thread's tree, or null where the queue recorded no tree (every row written
// before `threadTrees` existed, and a thread linked by hand). A tree the board no longer scans still keeps the project
// the link wrote and says nothing about the landing - absence is drawn as absence, never as the task's own verdict.
function agentRowsFor(t, rowFor = () => null) {
  const trees = taskThreadTrees(t) || {};
  return taskThreads(t).map((thread) => {
    const rec = trees[thread];
    if (!rec || !rec.path) return null;
    const facts = rowFacts(rowFor({ worktree: rec.path }), rec.path);
    return {
      thread,
      path: rec.path,
      project: (facts && facts.project) || rec.project || null,
      verdict: facts ? facts.verdict : null,
      pr: facts ? facts.pr : null,
      kind: facts ? facts.kind : null,
      kindLabel: facts ? facts.kindLabel : null,
    };
  });
}

// Attach the per-agent facts only when at least one thread has a tree: a queue of 600 rows must not carry 600 arrays
// of nulls, and an empty answer is the same answer the card draws nothing for.
function withAgentRows(out, t, rowFor) {
  const rows = agentRowsFor(t, rowFor);
  if (rows.some(Boolean)) out.agentRows = rows;
  return out;
}

/** One running task with its run's liveness and its row's PR verdict - the half a queued task's conflict names. */
function runningFlag(t, { isLive = () => false, rowFor = () => null, jobs = null } = {}) {
  const out = { ...t, files: [...t.files] };
  const row = t.worktree ? rowFor(t) : null;
  const facts = rowFacts(row, t.worktree);
  if (facts) out.row = facts;
  withAgentRows(out, t, rowFor);
  // The RUN the row names decides: a thread can hold a dead attempt and a live retry at once, and judging the row by
  // the slug is how a row whose own run failed read "running" because a second record on that thread was going.
  // A PIPELINE row's round decides instead when the run it names has ended: the stage it moved to has its own run on
  // its own thread, and the round's ledger names it (`runBy` "round", with the stage and thread it read).
  // With no run id the old answer stands, but it is marked as the guess it is (`runBy` "tree"/"thread", `guessed`),
  // so the card can say where the verdict came from instead of passing a guess off as evidence.
  const liveness = runLiveness(t, { jobs, isLive });
  out.runBy = liveness.by;
  out.runStatus = liveness.status;
  if (liveness.by === "round") {
    out.runStage = liveness.stage || null;
    out.runThread = liveness.thread || null;
    out.runJob = liveness.job || null;
  }
  if (liveness.guessed) out.guessed = true;
  if (liveness.live !== true) {
    out.stale = true;
    out.staleWhy = liveness.why;
    // THE REPAIR THE LABEL OWES (row 570). STALE is derived, so no write of ours can clear it; the row needs a door.
    // `requeue` is that door: one POST clears the dead run, marks the row queued and starts nothing. The route, its
    // label and the sentence that says what pressing it DOES travel on the row, so the tab, the digest and a script
    // read one description and cannot drift from the action that is actually offered.
    out.staleRepair = {
      action: "requeue",
      label: "Requeue",
      why: String(liveness.why || ""),
      does: "clears the dead run and its STALE label, marks the row queued and starts nothing; press Start or SPAWN it when you want it to run again",
      route: `POST /api/assistant/queue {"action":"requeue","id":${Number(t.id)}}`,
    };
  }
  return out;
}

/** Counts by state, plus the derived halves a header line wants. */
export function queueCounts(tasks = []) {
  const list = Array.isArray(tasks) ? tasks : [];
  const out = { total: list.length, queued: 0, running: 0, parked: 0, done: 0, stale: 0, conflict: 0 };
  for (const t of list) {
    if (out[t.state] !== undefined) out[t.state] += 1;
    if (t.stale) out.stale += 1;
    if (t.conflict) out.conflict += 1;
  }
  return out;
}

const markerOf = (t) => (t.state === "done" ? "✓" : t.state === "parked" ? "⏸" : t.state === "running" ? "●" : "○");

// Every digest line carries the same five facts, in the same order, so a turn can compare two tasks without
// re-reading the sentence: the state, the thread that runs it, the worktree it works in, what its PR reads, and
// the reason it is not going. A line that leaves one out is a line the model guesses at, and the guess it makes
// is "nothing is running this" — which is how a second worker lands on the same files.
function taskFacts(t) {
  const now = currentThread(t);
  const earlier = taskThreads(t).length - (now ? 1 : 0);
  // The current agent is the one the next turn has to look at (its console, its `TO`), so it is the one named; the
  // count says the task has been carried before, without spending five lines on agents that already ended.
  const thread = now ? `${now}${earlier ? ` (+${earlier} earlier)` : ""}` : "(none)";
  // The RUN the row is on, beside the thread it is on: the id is what a turn quotes to /api/jobs when it wants the
  // evidence for a row rather than the name it happens to carry. Absent rows say nothing rather than "(guessing)",
  // which the row's own LIVE/STALE half already says.
  const run = t.state === "running" && normRunId(t?.runId) ? ` · run ${clip(normRunId(t.runId), 60)}` : "";
  const tree = t.worktree ? String(t.worktree).replace(/\\/g, "/") : "(none)";
  const state = String(t.row?.pr?.state || "").trim().toUpperCase();
  const number = t.row?.pr?.number;
  // The PR read is the PR's own state, not the row's verdict: a row whose only PR is CLOSED has no PR to
  // name, and "PR MERGED (3 commits) #607" for it was a claim about a merge that never happened. OPEN and
  // MERGED are the two states a row may name (the same pair lib/project.js `prFor` hands it), so a dead PR
  // reads `none` even when the branch is still remembered as MERGED by the scan.
  const pr = state === "OPEN" || state === "MERGED" ? `PR ${clip(state, 60)}${number ? ` #${number}` : ""}` : "PR none";
  return ` · thread ${thread}${run} · tree ${clip(tree, 120)} · ${pr}`;
}

/**
 * The compact digest the preamble carries. Exactly the brief's list: the top `size` queued tasks, every running task
 * with its thread, and every stale one — which is every running task whose thread is gone, already in that list and
 * marked there. Parked work is listed too, because a parked task is blocked and the one thing worth saying about it is
 * why; done work is a count in the header only. An empty queue returns [] — a preamble that says "you have no queue"
 * on every turn is a preamble nobody reads.
 *
 * Every line carries the same five facts — state, thread, worktree, PR state, and the reason it is not going — so a
 * turn can compare two tasks without re-reading the sentence, and a live thread says LIVE rather than leaving the
 * reader to infer it from the absence of STALE.
 *
 * Two additions, each placed where a clip cannot take what matters:
 *
 *   the HOLD  `- ⏸ #45 parked on thread 396ea9 (ended 22:43) · …` — FIRST, ahead of the title and the free-text reason,
 *             both of which are clipped (90 and 100 characters). The old line put the reason last, so the half that got
 *             cut was the thread name — the only part anybody could act on. A park with no hold says
 *             `parked (manual)`: it is a decision, and it never releases by itself.
 *   the LANE  on a queued row that claims a file another open row claims: ` · lane lib/x.js (head)` for the one that
 *             goes first, ` · waiting on #12 (lane lib/x.js)` behind a live peer, carrying the file the pair actually
 *             collide on when it is not the lane's own name (`(lane lib/x.js on lib/y.js)`). Appended last on the line,
 *             after the skip reason, so the facts that were already there keep their order.
 *   the BLOCK the state's own word does not say. A PARKED line ends ` · PARKED, and a SPAWN carrying this id is refused
 *             until it is unparked: <reason>`, a LIVE one ends ` · LIVE, and a SPAWN into its tree is refused until this
 *             run ends`, and a row whose tree another live run holds carries ` · TREE HELD by job <id> on thread <t> - a
 *             SPAWN into it is refused until that run ends`. Before this, a line said what the row WAS and left the
 *             author to discover the refusal at the cut, which is how a SPAWN naming parked row 184 was refused after
 *             the reader had already been told the run started.
 */
export function queueDigest(tasks, { size = DIGEST_SIZE_DEFAULT, isLive = () => false, rowFor = () => null, jobs = null, permissionStatus = null, label = "Your task queue" } = {}) {
  const list = decorateTasks(tasks, { isLive, rowFor, jobs, permissionStatus });
  if (!list.length) return [];
  const n = Math.max(1, Math.min(DIGEST_SIZE_MAX, Number(size) || DIGEST_SIZE_DEFAULT));
  const c = queueCounts(list);
  const lines = [
    `${label} (${c.queued} queued · ${c.running} running${c.stale ? `, ${c.stale} stale` : ""} · ${c.parked} parked · ${c.done} done):`,
  ];
  const queued = list.filter((t) => t.state === "queued").sort(byQueueOrder);
  for (const t of queued.slice(0, n)) {
    const who = t.owner ? ` · owner ${t.owner}` : "";
    const files = t.files.length ? ` · files ${t.files.slice(0, 4).join(", ")}${t.files.length > 4 ? "…" : ""}` : "";
    const skip = t.conflict ? ` · SKIP: ${t.skipped}` : "";
    lines.push(`- ○ #${t.id} queued · ${clip(t.title, 90)}${taskFacts(t)}${who}${files}${skip}${allowedNote(t)}${heldNote(t)}${laneNote(t)}`);
  }
  if (queued.length > n) lines.push(`- … and ${queued.length - n} more queued — open the Queue tab to see them`);
  for (const t of list.filter((x) => x.state === "running").sort(byQueueOrder)) {
    // LIVE is said out loud rather than left to the absence of STALE: a turn that has to infer liveness from a
    // missing word reads a live thread as one it may start again. It also says what that LIVE blocks - a SPAWN into
    // the tree the run holds is refused by lib/jobs.js, and a reader planning the next line needs that in the same
    // sentence as the state, not one refusal later.
    const live = t.stale ? ` · STALE: ${t.staleWhy}` : " · LIVE, and a SPAWN into its tree is refused until this run ends";
    // A STALE label without a door is a dead end (row 570): the repair the row carries is named, with the route that
    // performs it and the sentence that says what it does, so the assistant's next turn can act on the fact it was
    // just told rather than reading the row as unusable.
    const repair = t.stale && t.staleRepair ? ` · REPAIR: ${t.staleRepair.label} (${t.staleRepair.route}) - ${t.staleRepair.does}` : "";
    const files = t.files.length ? ` · files ${t.files.slice(0, 4).join(", ")}${t.files.length > 4 ? "…" : ""}` : "";
    lines.push(`- ● #${t.id} running · ${clip(t.title, 90)}${taskFacts(t)}${files}${live}${repair}${heldNote(t)}${laneNote(t)}`);
  }
  for (const t of list.filter((x) => x.state === "parked").sort(byQueueOrder)) {
    lines.push(
      `- ⏸ #${t.id} parked${holdNote(t)} · ${clip(t.title, 90)}${taskFacts(t)} · PARKED, and a SPAWN carrying this id is refused until it is unparked: ${t.reason ? clip(t.reason, 100) : "no reason recorded"}`,
    );
  }
  return lines;
}

/** What a state BLOCKS, on a row whose tree a live run holds. `LIVE` and `PARKED` say what the row is doing; this
 * says that a line naming that tree would be refused, and by which run, which is the half an author can act on. */
function heldNote(t) {
  if (!t.treeHeld) return "";
  const thread = t.treeHeld.thread ? ` on thread ${t.treeHeld.thread}` : "";
  return ` · TREE HELD by job ${t.treeHeld.id}${thread} - a SPAWN into it is refused until that run ends`;
}

/** The hold, said first, before the title and the reason can be clipped. A manual park says so; a manual park whose
 * prose names a row that is already done says the reason is stale instead, because nothing will ever release it for
 * that row. */
function holdNote(t) {
  const testable = t.holdState && t.holdState.kind !== "manual";
  if (!testable && t.staleReason) return ` (manual, stale reason: ${t.staleReason.why})`;
  return ` ${t.holdState?.short || (t.hold ? holdState(t.hold).short : "(manual)")}`;
}

/** The lane, said last: the head goes first, and a queued row behind a live head is waiting on it. A recorded overlap
 * exception removes the wait (see laneInfo), and the note it prints instead is `allowedNote`, ahead of this one. */
function laneNote(t) {
  if (!t.lane) return "";
  // A WAIT comes before the head claim: a row that shares a file with a live peer is told to wait even when its id is
  // the lowest in its lane, and naming it "the head" over that would be the false order this lane exists to stop. The
  // file is named when it is not the lane's own name, because the pair may collide on a file behind the one the lane
  // is named for.
  if (t.waitingOn) {
    const found = String(t.waitingOn.file || "").trim();
    const on = found && normQueueFile(found) !== normQueueFile(t.lane) ? ` on ${found}` : "";
    return ` · waiting on #${t.waitingOn.id} (lane ${t.lane}${on})`;
  }
  if (t.laneHead) return ` · lane ${t.lane} (head)`;
  if (t.laneAllowed) return "";
  // A running or parked row behind the head is already where it is; only a queued one is being asked to wait.
  if (t.state !== "queued") return "";
  return ` · lane ${t.lane} after #${t.laneHeadId}`;
}

/** The recorded exception, on the row it was written for: who allowed it, which file, and the holder it names. It is
 * NOT a SKIP - the row may start - so it is the only lane sentence such a row carries. */
function allowedNote(t) {
  if (!t.laneAllowed) return "";
  const by = t.laneAllowed.allow?.by || "someone";
  const files = Array.isArray(t.laneAllowed.files) ? t.laneAllowed.files.join(", ") : "";
  return ` · LANE ALLOWED by ${by} on ${files} (overlaps #${t.laneAllowed.holder?.id})`;
}

const FAILED_STATUS = new Set(["failed", "error", "exited", "interrupted", "stopped"]);

/**
 * Eager completion, on the panel's own clock. A running task whose thread has no live run is settled by the facts the
 * board already holds, without asking the assistant:
 *
 *   - the thread's last run ended `done` AND the task's tree reads MERGED (or it has no tree to land) — the work is
 *     finished and landed. Mark it done, doneBy "panel", and leave it in place greyed: the row is the record that the
 *     panel saw it land, not a task that vanished.
 *   - the thread's last run ended failed (or interrupted/stopped) — the attempt did not land. Put it back in the
 *     queue with attempts+1 and the reason, so the next turn knows what went wrong and how many times.
 *   - the thread's last run ended done but its PR does NOT read MERGED — leave it running and STALE. That is the
 *     assistant's judgement to make: land it, fix it, or re-queue it. The panel does not guess, and it does not hide
 *     the phantom either.
 *
 * A PARKED row is settled the same way, by its HOLD, which is the half of the park the panel can test: a hold on a
 * thread or job that is no longer live and whose run has ended, on a row that reads done, or on a path that is gone, is
 * over — the row goes back to `queued` with `hold ended: <kind> <value> — <evidence>` as its reason, so the next turn
 * reads why it is back and starts it. A park with no hold (or `manual`) is never touched: "needs a decision" is not a
 * condition that becomes false, and inventing a TTL for it would release work somebody is still holding. Nothing here
 * wakes anybody — a settle already does, and the row is in the digest either way.
 *
 * A task with no thread, or a thread the job store no longer holds at all, is left alone and reads stale. Nothing here
 * invents a completion from silence.
 * @returns {{tasks: object[], changed: object[]}}
 */
export function settleTasks(tasks, { jobs = [], rowFor = () => null, isLive = () => false, permissionStatus = null, at = new Date(), by = "panel" } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const changed = [];
  const next = list.map((t) => {
    if (t.state === "parked") {
      if (!t.hold || t.hold.kind === "manual") return t;
      const judged = holdState(t.hold, { isLive, jobs, tasks: list, task: t, permissionStatus });
      if (judged.held !== false) return t;
      const target = t.hold.kind === "task" ? `#${holdTaskId(t.hold.value) ?? t.hold.value}` : t.hold.value;
      // A permission hold's `why` already names the record and the answer it got ("permission rw_x expired: ..."), so
      // prefixing the kind and the id again would read "permission rw_x - permission rw_x". One sentence, the record's.
      const why = t.hold.kind === "permission" ? `hold ended: ${judged.why}` : `hold ended: ${t.hold.kind} ${target} — ${judged.why}`;
      changed.push({ id: t.id, title: t.title, thread: t.thread, from: "parked", to: "queued", why });
      return { ...t, state: "queued", hold: null, startedAt: null, doneAt: null, doneBy: null, reason: clip(why, TASK_REASON_MAX) };
    }
    // The settle is about the run carrying the task NOW. When the row NAMES its run, that run is the one whose ending
    // settles it — a live retry on the same thread must not keep a row alive whose own run has failed, and a failed
    // attempt on that thread must not settle a row whose retry is the one going. The thread's last run is the fallback
    // only for a row that names no run (or whose run the store has trimmed, where the thread is all the evidence left).
    //
    // A PIPELINE row is settled by its ROUND for the same reason its liveness is read from it: the run the row names
    // may be the stage that just ended while the stage it moved to is working on a later thread. Settling on the named
    // link alone would requeue (or close) a row whose round is still going, so a live round answers first, and the
    // round's own job is the status the settle reads when it is not.
    if (t.state !== "running") return t;
    const round = roundLiveness(t, { jobs, isLive });
    if (round && round.live === true) return t;
    const thread = currentThread(t);
    const named = runOfTask(t, jobs);
    const runs = thread ? jobs.filter((j) => String(j.thread || "") === thread).sort((a, b) => String(a.startedAt || "").localeCompare(String(b.startedAt || ""))) : [];
    const last = (round && round.run) || named || runs[runs.length - 1];
    if (!last) return t;
    if (liveRunStatus(last.status)) return t;
    // …and the thread's own liveness is asked only when the thread is what the row was judged by: with a named run,
    // another record's live turn says nothing about whether THIS row's run ended.
    if (!named && !round && thread && isLive(thread)) return t;
    const status = String((round && round.status) || last.status || "").toLowerCase();
    if (status === "done") {
      // A LIVE ROUND IS THE DRIVER'S (docs/task-pipeline.md, "What the last stage does, and what stays open"). Its
      // stages are on their own branches until the assembly puts them on the round's parent tree, and a MERGED PR on
      // one stage tree is not that branch: closing the row here would settle a round that has nothing to land. The
      // driver asks for the assembly first and takes the ordinary end afterwards.
      if (roundOwesAssembly(t)) return t;
      const row = t.worktree ? rowFor(t) : null;
      const verdict = String(row?.verdict || "");
      const merged = !t.worktree || /^MERGED/i.test(verdict);
      if (!merged) return t;
      const why = t.worktree ? `PR reads ${clip(verdict, 80)}` : "the thread settled done with no tree to land";
      changed.push({ id: t.id, title: t.title, thread: t.thread, from: "running", to: "done", why });
      return { ...t, state: "done", doneAt: nowIso(at), doneBy: String(by || "panel"), reason: clip(why, TASK_REASON_MAX) };
    }
    if (FAILED_STATUS.has(status)) {
      const detail = clip(String(last.finalMessage || last.summary || last.lastLine || ""), 220);
      const why = `the run ended ${status}${detail ? `: ${detail}` : " with no final message"}`;
      changed.push({ id: t.id, title: t.title, thread: t.thread, from: "running", to: "queued", why });
      return { ...t, state: "queued", startedAt: null, doneAt: null, doneBy: null, attempts: t.attempts + 1, reason: clip(why, TASK_REASON_MAX) };
    }
    return t;
  });
  return { tasks: next, changed };
}


// ---- the HTTP surface ---------------------------------------------------------------------------------
//
// The routes for this prefix live in routes/assistant-queue.js now (step 8 of docs/reports/module-map-2026-11-07.html:
// one route prefix per file, mounted from a table in server.js). The handler was lifted verbatim and still takes the
// transport helpers from the composition root, so the split costs this module nothing: the schema, the transitions and
// the file all stay here, and a test drives the adapter with stubs exactly as it drove it from this file.
