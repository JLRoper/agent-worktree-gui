// The queue's RUN, HOLD and ORDER half: which run is carrying a row, what a park is waiting on, and the place the
// reader dragged its card to.
//
// The second and last cut of the module-separation card for lib/assistant/queue.js
// (docs/reports/module-separation-plan-2026-11-28.html, entry #12, measured at 3bb43694), taken on 1040083a, the file cut 1
// left behind (8ffa5724). The card's range is 220-1,015 and its own arithmetic moves 796 lines from it. Re-measured on
// this base, the movable span is 213-796: the section the card describes - the round, the run, the holds and the order
// - ends at `staleReason`'s closing brace, and the line the card ends on (1,015) is the "operations a caller may ask
// for" marker. Taking that marker as the end would also carry `pickTask`, `capTasks` and the store read and write
// (940-1,013 on the card's base), which the card's own "Left behind" line keeps in the parent - so the span ends
// where the holds end, and 584 lines move rather than 796.
//
// WHAT MOVED, byte-identical: the round (roundRuns, jobOfRoundRun, roundLiveness), the run (normRunId, runIdOfJob,
// normRunTree, runTreeOf, runOfTask, runLiveness), the holds (normHold, holdIsTestable, holdTaskId, normLane,
// normWaveId, normAbandoned, WAVE_ADVANCE_ACTIONS, normWaveAdvance, waveAdvanceOf, normProject, normCarriedKey,
// hhmm, safeIsLive, safePermission, resolveHoldPath, holdState, staleReason) and the order (TASK_BUCKET, normOrder,
// orderOf, byQueueOrder). The wave, project and carried-key normalisers sit between the holds and the order and are
// read by both the holds and the parent's `pickTask`, so they travel with the section they are written in.
//
// The public names are unchanged: 21 of them are exported here and re-exported by ./queue.js, so every import site
// and every test still reads the old path. Two names are new on this file's surface and are NOT re-exported -
// `normLane` and `normOrder` are private on the parent, and the parent's `pickTask` and `editTask` still read them.
//
// The two files import each other, as ./queue-read.js and ./queue.js already do: this file reads the caps, the thread
// helpers and `taskThreads` from the parent, and the parent reads the operations above back. Every read one makes of
// the other happens inside a function body after both modules are evaluated, so the cycle is inert (proved by
// importing each file first in a fresh process).
import { existsSync } from "node:fs";
import path from "node:path";
import { jobTreePath } from "../job-trees.js";
import { tagOf } from "../tree-names.js";
import { normQueueFile } from "../queue-files.js";
// The two helpers this file shares with the read model: `clip` trims a value to a cap, and the two status tests are
// the queue's own liveness vocabulary, which lives in ./queue-read.js since cut 1.
import { clip, holdIsLiveStatus, liveRunStatus } from "./queue-read.js";
// The parent keeps the schema, the caps, the store and the operations, and re-exports every public name this file
// took. What crosses back into it: `taskThreads` (the round's thread list), `currentThread` (the row's own thread)
// and the caps the normalisers apply.
import {
  TASK_CARRIED_KEY_MAX,
  TASK_HOLD_KINDS,
  TASK_HOLD_VALUE_MAX,
  TASK_LANE_MAX,
  TASK_PROJECT_MAX,
  TASK_REASON_MAX,
  TASK_RUN_MAX,
  TASK_WAVE_MAX,
  currentThread,
  taskThreads,
} from "./queue.js";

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
  const own = mine[0] || null; // the row's FIRST thread: the one it was cut on, not a round cut (the legacy `thread` now names the current one)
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
 * `manual` is the one kind with nothing to test (`holdState` answers `held: null`), and a park with NO hold
 * behaves the same way for RELEASE: nothing about either becomes false, so nothing ever releases the row. The
 * two are not the same for the queue's open-row count, though (lib/assistant/queue-ops.js `openQueueRows`):
 * `manual` is a person's explicit decision and is not open work, while a park that names no hold at all is a row
 * nothing will ever release and nobody recorded a decision for, so it counts as needing a person instead of
 * vanishing from the queue. One definition of testability, because `holdState` and the queue's checks must not
 * drift apart.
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
// writes `agent-worktree-gui` at a cut, a script may post the project's full path, and the card has room for the
// first. Both separators are split, because a Windows caller writes either; an empty value is null, which is exactly
// what a queue file written before this field reads as, so no file has to be migrated.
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
export const TASK_BUCKET = { running: 0, queued: 1, ready: 2, parked: 3, done: 4, abandoned: 5 };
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

// The two private helpers the operations that stay in ./queue.js still read: the lane normaliser and the stored-order
// normaliser, both used by `pickTask` and `editTask` there. They are exported here and imported back there, never
// re-exported, so the parent's public surface is unchanged.
export { normLane, normOrder };
