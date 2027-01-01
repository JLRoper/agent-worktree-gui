// The checks a SPAWN meets at the cut, in ONE place, so the pre-flight route and the cut itself cannot disagree.
//
// A SPAWN line is a claim about the future, and until now the panel only answered it after the line was written:
// on 2026-11-21 a SPAWN naming parked row 184 was refused with "task #184 is parked" AFTER the assistant had
// already told the reader the run had started, and the same evening two SPAWNs went into trees that still held
// somebody else's unlanded commits. The refusal was right both times and arrived too late. GET
// /api/assistant/spawn-check asks the same questions before the line is written, and this module is where those
// questions live, so the route's answer is the cut's answer by construction rather than by a copy that can drift.
//
// Three checks, and each is the SAME function the cut refuses with:
//
//   row   the id the line names - a row that does not exist in this assistant's queue, a row in another
//         assistant's queue, a row that finished, a PARKED row (a park is a hold somebody put there, and a SPAWN
//         is not the thing that releases it), or a row whose run is still live. `rowRefusal` is the body of
//         Assistant#spawnTaskRefusal, and lib/assistant.js calls it for the cut.
//   hold  the tree the line names - a live run standing in it. `heldTreeRefusal` is the sentence lib/jobs.js
//         `create` refuses a second cut on, over the holder `liveJobsInTree` already found.
//   work  the tree still holds work of its own: commits its branch carries that the base does not, or uncommitted
//         files. This one is NOT a refusal - the cut allows it, may even reuse that tree on purpose (see
//         lib/spawn-reuse.js), and a turnover landing stands on its own container - but it is reported, because a
//         worker put into a tree nobody has landed is how two SPAWNs ended up editing the same unlanded work. It
//         carries `allowed: true`, the marker every other note in this module carries (`tree_reissue`, `tree_landed`,
//         `lane_allowed`, `stage_review`), so a caller classifies it by the note marker rather than by comparing its
//         code - the one unlanded-work answer is a FACT the author reads, never the obstacle that stops the cut.
//
// Every refusal names the FIX as well as the obstacle: the queue action that unparks the row, the job id and
// thread to wait for, the branch and commit count to land. A reason with no remedy reads as a dead end, and the
// assistant that could only say "task #184 is parked" to the reader had no way to say what would unstick it.
//
// Everything here is pure: rows and job summaries in, an answer out. Nothing here starts anything, writes anything
// or grants anything; the route that calls it is as read-only as this module.
//
// A FIFTH check answers the second half of queue row 401: a tree FIT to take a new worker. The 2026-11-28 defect
// was a plain SPAWN that reused `.worktrees/row-677-...` - a weeks-old tree (base 7a8227c5, main at db287788) with
// three uncommitted PNGs - so the worker started on top of nobody's committed work and would have committed onto a
// dead branch. `treeFitnessRefusal` is that answer, and it refuses on ONE fact: a base that main has left far behind.
//
// A DIRTY TREE WARNS, IT DOES NOT REFUSE (queue row 989, reader's direction 2026-12-05). Refusing every tree with
// uncommitted files forbade the one thing that recovers a killed run: starting the next worker where the last one
// stopped. So uncommitted files are a WARNING that names them (`dirtyTreeWarning`, `allowed: true`), the SPAWN
// proceeds when no live run holds the tree, and the worker is briefed to read what is there before it overwrites
// anything. The one-live-agent refusal is untouched (`heldTreeRefusal` below), because two workers in one tree is
// still two workers on the same files. `jobs.create` calls `treeFitnessRefusal` for a named existing tree (SPAWN IN)
// and `lib/spawn-reuse.js` skips a STALE tree instead of recommending it, so a plain SPAWN cuts fresh.
//
// A FOURTH check was added for the defect row 293 names: the lane. The digest derives a lane at read time and prints
// "SKIP: files in use by #286" for a queued row whose file another row's live job holds, while the cut only refused a
// ROW with a live worker or a TREE a live run stood in - a shared file was neither, so GET /api/assistant/spawn-check
// answered ok:true for a row the digest was printing SKIP for, and two workers reached public/style.css on
// 2026-11-24. `liveRowHolders` finds the live rows that claim this row's files, and `laneRefusal` is the ONE sentence
// both the digest and the cut use: the digest prints `SKIP: <that sentence>` and the cut throws exactly it.
// `heldTreeRefusal` is untouched - the lane is a second check beside the per-tree guard, never a replacement.
//
// EVERY CLAIMED FILE, NOT THE ROW'S HEAD FILE (queue row 483). `liveRowHolders` intersects the WHOLE files array of
// this row with the WHOLE files array of each candidate holder (`lib/queue-files.js` `intersectingFiles` over the sets),
// and the refusal names every file the two share. A row that claims `public/app.js, public/index.html, public/console.css`
// is refused when a live peer holds the second and third even if it is the only row holding the first: a check that
// matched one file per row would let the two rows start together and collide on the files behind it, which is the case
// this board kept filing as a collision notice after the fact. The lane's ORDER (lib/assistant/queue.js `laneInfo`) is
// derived from the same whole sets, so a row is never outside the order for the file that actually holds it.
//
// A ROW'S LIVE RUN IS NOT ONLY ITS STORED THREAD (queue row 771), AND THE LINKAGE IS WRITTEN AT THE CUT (queue row
// 926). The row check looked for a live job on `currentThread(task)` alone, so a row whose stored thread pointed at a
// dead run read idle while a live run worked that same row under another thread or run id, and a SPAWN cut a duplicate
// landing tree. A second instance was measured on 2026-12-04: a SPAWN created a job and the panel bounced before the
// harvest linked the row, so the row still read queued with no thread, a fresh cut had no tree to collide on, and the
// re-issue cut a second tree for one job.
//
// `liveRunOfRow` is the lookup the row check uses now, in four places, strongest first:
//
//   1. the run the row NAMES (`runId`, matched by the gateway's run id or the panel's job id);
//   2. the row the JOB says its cut was for (`queueRow`, stamped by lib/jobs/job-record.js in the same write that
//      creates the job and before the run is posted, so a bounce between the cut and the harvest cannot hide it);
//   3. a live job on any of the row's threads (`threads[]` holds every agent that has carried the row);
//   4. a live job whose PROMPT carries a SPAWN line naming the row (lib/assistant/actions.js `spawnLineRowIds`).
//
// Prose is still not an identity (queue row 866). The fourth place reads the SPAWN grammar, never a number in a
// sentence: a sweep turn that lists forty rows claims none of them, so it matches nothing, while a prompt that is the
// SPAWN line for this row is the claim that created the job. Every answer names the place that matched
// (`row check fired: matched via ...`), so a reader can tell this check from the thread and tree checks whose
// sentences say "that thread" and "the worktree".
import { spawnLineRowIds } from "./assistant/actions.js";
import { isLiveJobStatus, owesLivenessAnswer } from "./live-status.js";
// The run's own directory is the one answer to "which tree is this job in" (lib/job-trees.js), imported rather than
// guessed from `worktreePath || cwd`: a card filed on a parent row once made a live tree invisible to the cut lane.
import { jobTreePath } from "./job-trees.js";
import { intersectingFiles, normQueueFile, sameProjectKey } from "./queue-files.js";
// ONE reading of a recorded overlap exception, shared with the digest, the row lane, the cut's tree lane and the
// allow-overlap door that writes it (lib/lane-allow.js). The holder identity is a SET of run names, because one run
// has two on this panel and a batched run holds several rows (queue row 1306).
import { holderRuns, laneAllowCovers } from "./lane-allow.js";
// What a tree HOLDS is the collision detector's own measurement (dirty, untracked and committed files), imported
// rather than re-derived, so the lane at the cut and the collision card that follows it cannot disagree about which
// files a live tree is touching.
import { touchedOf } from "./collision-detect.js";


export const CHECK_ROW = "row";
export const CHECK_HOLD = "hold";
export const CHECK_WORK = "work";
export const CHECK_LANE = "lane";
export const CHECK_TREE = "tree";
export const CHECK_CAP = "cap";

// WHICH SOURCE ANSWERED A TREE'S LIVENESS QUESTION (queue row 1265). Two sources can answer it, and on 2026-12-18
// the panel asked only the first: the job store said the tree was free, and the runs API would have said a run was
// still executing there. The words are exported so the refusal, the pre-flight's `liveness` block and the panel's
// own tests spell the answer the same way, and so no reader has to infer the source from a sentence.
export const HOLDER_SOURCE_JOB_STORE = "job store";
export const HOLDER_SOURCE_RUNS_API = "runs API";
/** The one object a caller reads when it wants both words: `HOLDER_SOURCE.RUNS_API`, and so on. */
export const HOLDER_SOURCE = Object.freeze({ JOB_STORE: HOLDER_SOURCE_JOB_STORE, RUNS_API: HOLDER_SOURCE_RUNS_API });

// THE CAPS (the reader's numbers, 2026-12-01). A turnover branch is a container for a FEATURE, not a parking lot:
// past three live children nobody can read which tree carries what, and every fourth cut makes the next landing a
// question of arithmetic. One assistant is capped for the same reason at the other scale - four live trees is all a
// reader can hold at once, and the fifth is the one that gets forgotten.
//
// THE COMPILED NUMBER IS THE DEFAULT, and the reader can move it without a rebuild (queue row 936): Settings > Board
// writes config.json's `treeCapPerAssistant` and `treeCapPerBranch`, and `treeCapOrDefault` is the one reading of
// them, shared by the settings route, the boot and the cut. A stored value that is not a whole number inside the
// range falls back to the compiled default rather than to 0: a typo must never stop every cut, and it must never
// remove the cap either. The settings route refuses such a value BY NAME instead of storing it, so this fallback is
// for a hand-edited file only.
//
// A FALLBACK NOBODY REPORTS IS A CAP THAT MOVED BY ITSELF (queue row 1230). The reader stored 6, a hand edit or a
// config.json resolved from another directory left the panel applying the compiled 4, and every cut after it was
// refused at four with no line anywhere saying whose number was not used. So the fallback stays - a typo must not
// stop every cut - and the boot says so instead: `treeCapReading` names the file it read, the value it rejected and
// the number actually in force, and /api/state serves that record beside the caps. A cap that changes because a
// file moved is the defect; a cap that changes and says so is a setting.
export const TREE_CAP_PER_BRANCH = 3;
export const TREE_CAP_PER_ASSISTANT = 4;
export const TREE_CAP_MIN = 1;
export const TREE_CAP_MAX = 20;

/** The stored cap as a whole number inside the range, or null when it is not one. */
export function treeCapSettingOf(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && !value.trim()) return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < TREE_CAP_MIN || n > TREE_CAP_MAX) return null;
  return n;
}

/** The cap in force: the stored number when it is valid, else the compiled default. */
export function treeCapOrDefault(value, fallback = TREE_CAP_PER_ASSISTANT) {
  const stored = treeCapSettingOf(value);
  if (stored !== null) return stored;
  return treeCapSettingOf(fallback) ?? TREE_CAP_PER_ASSISTANT;
}

/**
 * ONE STORED CAP, AS THE FILE OFFERED IT AND AS IT IS IN FORCE (queue row 1230).
 *
 * `treeCapOrDefault` answers the number a cut applies and nothing else, which is right for the cut and useless for
 * the reader: it cannot say which file the number came from or that the file said something else. This is the
 * boot's reading, and it carries four facts in one record - which file and source the number came from (`file`,
 * `source`), what the file held (`stored`), what a cut will actually apply (`inForce`), and, when those disagree,
 * the one sentence that says so (`warning`).
 *
 *   KEY ABSENT      a panel that never set a cap: the default is the file's own answer, so nothing is reported.
 *   KEY REJECTED    a whole number from 1 to 20 only. Anything else (a typo, a string, 0, 99) is named with the
 *                   file and the value, and the compiled default stands in its place.
 *   FILE UNREADABLE the same defect one level up, so it is reported the same way: `present: false`, and the warning
 *                   names the file and the read error. A stored 6 that is not in force is exactly what a reader must
 *                   not have to discover from a refusal quoting 4.
 *
 * @returns {{key:string, file:string, source:string, present:boolean, stored:*, inForce:number, accepted:boolean, rejected:*, warning:string|null}}
 */
export function treeCapReading({
  key = "treeCapPerAssistant",
  value,
  fallback = TREE_CAP_PER_ASSISTANT,
  file = "",
  source = "",
  present = true,
  readError = null,
} = {}) {
  const inForce = treeCapOrDefault(value, fallback);
  const where = String(file ?? "").trim() || "config.json";
  const base = { key, file: where, source: String(source ?? "").trim(), present: present !== false, inForce };
  if (present === false) {
    return {
      ...base,
      stored: null,
      accepted: false,
      rejected: null,
      warning:
        `${where} could not be read${readError ? ` (${readError})` : ""}, so ${key} is NOT in force: ` +
        `the compiled default ${inForce} applies until that file answers`,
    };
  }
  const stored = treeCapSettingOf(value);
  if (stored !== null) return { ...base, stored, accepted: true, rejected: null, warning: null };
  if (value === undefined) return { ...base, stored: null, accepted: true, rejected: null, warning: null };
  return {
    ...base,
    stored: null,
    accepted: false,
    rejected: value,
    warning:
      `${where} says ${key} ${JSON.stringify(value)}, which is not a whole number from ${TREE_CAP_MIN} to ${TREE_CAP_MAX} - ` +
      `the compiled default ${inForce} is in force instead, so correct that value in the file or set the cap from Settings > Board`,
  };
}

/** The same record after a save this panel made itself: the value is accepted because this route wrote it. */
export function treeCapAccepted(reading, value) {
  const n = treeCapSettingOf(value);
  if (n === null) return reading || null;
  return { ...(reading || {}), stored: n, inForce: n, accepted: true, rejected: null, warning: null };
}

// The places the ROW check can find its live run, named the way the row detail names them: the row's own stored run,
// the row the job says its cut was for, a thread the row has carried, or a SPAWN line in a run's prompt. A number in
// prose is NOT one of them (queue row 866): a sweep turn that lists forty rows by number is a running job whose text
// names every one of them, and reading that as "this row is live" refused the rows it was reporting on.
const ROW_CHECK_VIA = {
  row: "the row's stored run",
  cut: "the cut that carries this row",
  thread: "a thread the row has carried",
  prompt: "a SPAWN line in a run's prompt",
};

// How far a tree's base may trail the project's main before the cut calls it STALE. This is a judgement, so it is
// written down once rather than tuned inside a caller. The board lands 20+ commits a day, so a tree cut this morning
// is a handful behind by the evening and that is normal; a tree nobody has touched since a previous week is
// thousands behind and starting a worker there is how three children were cut onto a dead branch. Fifty commits
// clears the same-day drift and still catches every weeks-old tree the reader hit.
export const TRIVIAL_BEHIND = 50;

// A check's answer is `null` when nothing is wrong, else { check, code, reason, remedy }. The reason is the
// obstacle in the panel's own words (lowercase, no final stop, so it reads inside a longer sentence); the remedy
// is the fix as a sentence of its own.
const commitsOf = (n) => `${n} unlanded commit${n === 1 ? "" : "s"}`;

const plain = (text, max) => {
  const value = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return value.length > max ? `${value.slice(0, max - 3)}...` : value;
};

const treeLabel = (tree) =>
  String(tree ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .trim() || "that tree";

/** The one sentence a thrown refusal uses, so the cut and the route read the same words. */
export function sentenceOf(check) {
  if (!check) return "";
  const reason = String(check.reason || "")
    .trim()
    .replace(/\.$/, "");
  const remedy = String(check.remedy || "").trim();
  if (!reason) return remedy;
  if (!remedy) return `${reason}.`;
  return `${reason}. ${/\.$/.test(remedy) ? remedy : `${remedy}.`}`;
}

/** The run a row check names, said only the parts that exist: a live job can answer with no thread at all. */
const liveWhere = (job, thread) => {
  const id = String(job?.id ?? "").trim() || "a run";
  const at = String(thread ?? "").trim();
  const status = String(job?.status ?? "").trim();
  return `job ${id}${at ? ` on thread ${at}` : ""}${status ? `, ${status}` : ""}`;
};

/**
 * The row a SPAWN names, refused in the line's own terms. `thread` and `live` are what the caller found on the
 * row's current thread (the live job, or null); `otherName`/`otherRow` are the OTHER assistant whose queue holds the
 * id when this one does not, and `others` is every such queue (`[{id, name, task}]`). An id is a number in ONE
 * assistant's queue, so a refusal names the row AND the tree that queue records - two assistants' queues reuse #860,
 * and a sentence that named only the other assistant left its tree (and the work already in it) invisible.
 * `via` is the evidence the lookup found the run through (`row`, `cut`, `thread` or `prompt`), and it is named in
 * the sentence as well as carried on the answer so a reader can tell the row check from the thread and tree checks.
 * `rowToken` says the line spelled the row as `ROW <id>` rather than as a leading task id: the obstacle is the same
 * row, the sentence is worded in the token the author wrote, and the remedy names that token - because the two forms
 * are different acts (a campaign key versus a link only) and a fix that named the other one would be the wrong edit.
 * `arm` is the run-scoped arm's evidence (lib/arm-state.js `armQueueFacts`): when this panel is an arm whose queue
 * holds NO rows while the live store holds some for the same assistant, the refusal names the arm rather than saying
 * the row does not exist (queue row 1650, code `task-missing-arm`).
 * @returns {{check:string, code:string, reason:string, remedy:string, via?:string}|null}
 */
export function rowRefusal({ tasks = [], taskId, assistantName = "", otherName = null, otherRow = null, others = null, thread = null, live = null, via = null, rowToken = false, arm = null } = {}) {
  const id = Number(taskId);
  if (!Number.isFinite(id) || id <= 0) return null;
  const subject = rowToken ? `ROW #${id}` : `task #${id}`;
  const task = (Array.isArray(tasks) ? tasks : []).find((t) => Number(t.id) === id) || null;
  if (!task) {
    // AN EMPTY ARM IS NOT A MISSING ROW (queue row 1650). A run's turns are served by a panel instance of their own
    // whose assistant state starts as a scaffold, and on 2026-12-30 three SPAWN lines naming row 1648 were answered
    // `no task #1648 ...` while the live store held that row and the reader could see it. A row check that finds
    // nothing on an arm holding NO rows at all says exactly that: the arm, the store it is an arm of, and the count
    // that store holds for the same assistant. Naming the row missing when the arm is empty sends its author hunting a
    // typo that is not there; the refusal owes them the one fact that decides their next act.
    if (arm && arm.arm === true && Number(arm.armTasks) === 0 && Number(arm.liveTasks) > 0) {
      const armWhere = String(arm.armFile || "").replace(/\\/g, "/");
      const liveWhere = String(arm.liveFile || "").replace(/\\/g, "/");
      const why = arm.seedSource && arm.seedSource !== "default" ? `, and this arm was left empty on purpose (${arm.seedSource})` : "";
      return {
        check: CHECK_ROW,
        code: "task-missing-arm",
        reason: `${subject} is not in ${assistantName}'s queue ON THIS RUN'S ARM - the arm at ${armWhere} holds 0 rows while the live store at ${liveWhere} holds ${arm.liveTasks} for ${assistantName}${why}; the row exists in the live store and this panel cannot see it`,
        remedy: `cut the SPAWN on the live panel (the one whose queue holds those ${arm.liveTasks} rows), or restart this run's arm so its boot seeds the live store into ${armWhere}`,
      };
    }
    const every = (Array.isArray(others) ? others : []).filter((h) => h && h.task);
    const tree = (row) => String(row?.worktree || "").trim() || "no tree";
    // A CLOSED ROW IN ANOTHER QUEUE CONTENDS FOR NOTHING (queue row 1369). Measured 2026-12-21: #1366, #1367, #1369
    // and #1370 each named a live row in the asking assistant's queue AND a done row in Assistant #2's, and the check
    // answered "names a row in more than one other queue", printing the finished row as a contender. An id is
    // ambiguous only when two OPEN rows would both answer to it; a `done` row there is history, and the row the line
    // means is the open one.
    const held = every.filter((h) => !rowIsClosed(h.task));
    const closed = every.filter((h) => rowIsClosed(h.task));
    if (held.length > 1) {
      // TWO OPEN QUEUES NAME THE SAME NUMBER: say both, with both trees. Taking one silently is what cut a tree that
      // another assistant's row already held (measured 2026-12-02), so the ambiguity is the refusal itself.
      return {
        check: CHECK_ROW,
        code: "task-foreign",
        reason: `${subject} names a row in more than one other queue - ${held.map((h) => `#${id} in ${h.name}'s queue (tree ${tree(h.task)})`).join(" and ")} - not ${assistantName}'s, and an id names a row in the queue of the assistant carrying the line out`,
        remedy: `write the SPAWN on the thread of the assistant whose row it is, or file the row here first (queue action add), or move the row you mean over first (queue action reassign to ${assistantName})${rowToken ? `, or drop ROW ${id} if the line should link no row` : ""}`,
      };
    }
    const only = held.length === 1 ? held[0] : null;
    if (only || otherName) {
      const name = only?.name || otherName;
      const row = only?.task || otherRow || null;
      return {
        check: CHECK_ROW,
        code: "task-foreign",
        reason: `${subject} is in ${name}'s queue, not ${assistantName}'s - that queue's row #${id} names the tree ${tree(row)}; an id names a row in the queue of the assistant carrying the line out`,
        remedy: `write the SPAWN on ${name}'s thread, or move the row over first (queue action reassign to ${assistantName})${rowToken ? `, or drop ROW ${id} if the line should link no row` : ""}`,
      };
    }
    const doneElsewhere = closed.length
      ? ` - #${id} in ${closed.map((h) => `${h.name}'s queue`).join(" and ")} reads done, so it contends for nothing and is not the row this line means`
      : "";
    return {
      check: CHECK_ROW,
      code: "task-missing",
      reason: `no task #${id} in ${assistantName}'s queue - a SPAWN can only link a row that exists there${doneElsewhere}`,
      remedy: rowToken
        ? `file the row first (queue action add), or drop ROW ${id} if the line should link no row`
        : `file the row first (queue action add), or write the SPAWN without #${id} if it is meant to stand alone`,
    };
  }
  if (task.state === "done") {
    return {
      check: CHECK_ROW,
      code: "task-done",
      reason: `${subject} is done (${plain(task.title, 60)}) - a finished task is not started again`,
      remedy: `requeue it first (queue action state queued with a reason) if the work really has to run again${rowToken ? `, or drop ROW ${id} if the cut answers no row` : ""}`,
    };
  }
  if (task.state === "parked") {
    return {
      check: CHECK_ROW,
      code: "task-parked",
      reason: `${subject} is parked${task.reason ? ` (${plain(task.reason, 100)})` : ""} - a park is a hold, and a SPAWN is not the thing that releases it`,
      remedy: `unpark it first: queue action state queued with a reason, then write the SPAWN`,
    };
  }
  if (live) {
    const matched = via ? ROW_CHECK_VIA[via] || null : null;
    const where = liveWhere(live, thread);
    return {
      check: CHECK_ROW,
      code: "task-live",
      ...(via ? { via } : {}),
      reason: `${subject} already has a live run (${where}) - a second dispatch would put two workers on the same files${matched ? ` (row check fired: matched via ${matched})` : ""}`,
      remedy: `wait for job ${String(live.id ?? "").trim() || "that run"}${String(thread ?? "").trim() ? ` on thread ${thread}` : ""} to end, or steer it`,
    };
  }
  return null;
}

// The threads that have carried one task, the row's legacy `thread` first and then `threads[]`. This is the queue's
// own list (lib/assistant/queue.js `taskThreads`) without importing the queue: spawn-check stays a leaf that the
// route, the cut and the digest can read without dragging the store in.
const rowThreads = (task) => {
  const out = [];
  const add = (v) => {
    const s = String(v ?? "").trim();
    if (s && !out.includes(s)) out.push(s);
  };
  add(task?.thread);
  for (const t of Array.isArray(task?.threads) ? task.threads : []) add(t);
  return out;
};

// A NUMBER IN PROSE IS NOT AN IDENTITY (queue row 866). `promptNamesRow` used to be the row check's third place to
// look for a live run, and it refused row #862 twice on 2026-12-01: the assistant's own sweep turn names every row it
// is reporting on, so the sweep that was WRITING about a row blocked the cut that would carry it out. That function is
// still gone. What replaced it is narrower: `spawnLineRowIds` reads the SPAWN grammar in a prompt, so a line that
// CLAIMS a row matches and a sentence that merely mentions one does not (queue row 926).

/**
 * EVERY live run that names one row, strongest first - the list `liveRunOfRow` is the first of.
 *
 * The four places are measured separately because the panel writes the linkage in four different writes and any
 * one of them can be the only one that exists: the row's own `runId`, the job's `queueRow` stamp, a thread the row
 * has carried, and a SPAWN line in a run's prompt. A row can be named by MORE than one of them at once - a
 * re-issued run beside the previous one that has not settled - and the DEAD verdict is then per RUN, not per row:
 * the caller has to be able to ask about each run the row check could read, or a dead run standing in front of a
 * live one would make the whole row look dead. That is why this is a list and `liveRunOfRow` below is its head.
 *
 * Pure: a row and job summaries in, the answer out. `isLive` defaults to the panel's live-status vocabulary plus a
 * job parked on an approval, which is the predicate every caller in the panel already passes.
 * @returns {Array<{by:string, via:string, job:object, thread:string|null, status:string|null, runId:string|null}>}
 */
export function liveRunsOfRow({ task = null, jobs = [], isLive = null, sameQueue = null } = {}) {
  if (!task) return [];
  const list = (Array.isArray(jobs) ? jobs : []).filter(Boolean);
  if (!list.length) return [];
  const live =
    typeof isLive === "function" ? isLive : (j) => Boolean(j) && (isLiveJobStatus(j.status) || Boolean(j.approval));
  const VIA = { run: "row", cut: "cut", thread: "thread", prompt: "prompt" };
  const mine = typeof sameQueue === "function" ? sameQueue : () => false;
  const hit = (job, by) => ({
    by,
    via: VIA[by],
    job,
    thread: String(job?.thread ?? "").trim() || null,
    status: String(job?.status ?? "").trim().toLowerCase() || null,
    runId: String(job?.runId ?? "").trim() || null,
  });
  const out = [];
  const seen = new Set();
  const add = (job, by) => {
    const key = String(job?.id || job?.runId || "").trim() || `${by}:${out.length}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(hit(job, by));
  };
  // 1. The run the row names, while the store still says it is going.
  const named = String(task.runId ?? "").trim();
  if (named) {
    const run = list.find((j) => String(j.runId || "") === named || String(j.id || "") === named) || null;
    if (run && live(run)) add(run, "run");
  }
  const id = Number(task?.id);
  // 2. The cut's own stamp: this job was created for this row, in the write that created it, so no harvest is needed
  // for the check to see it. The candidate is matched ONLY if it belongs to this row's queue.
  if (Number.isFinite(id) && id > 0) {
    for (const j of list) if (live(j) && Number(j.queueRow) > 0 && Number(j.queueRow) === id && mine(j)) add(j, "cut");
  }
  // 3. A live job on any thread that has carried the row.
  const threads = rowThreads(task);
  if (threads.length) {
    for (const j of list) if (live(j) && threads.includes(String(j.thread || "").trim())) add(j, "thread");
  }
  // 4. A prompt that CARRIES the row in a SPAWN line, never one that merely names it in prose.
  if (Number.isFinite(id) && id > 0) {
    for (const j of list) if (live(j) && mine(j) && spawnLineRowIds(j.prompt).includes(id)) add(j, "prompt");
  }
  return out;
}

/**
 * The run carrying a row NOW, from the panel's own records rather than from the row's stored thread alone. In order:
 *
 *   1. the run the row NAMES (`runId`, matched by the gateway's run id or the panel's job id) while it is live;
 *   2. the row a JOB says its cut was for (`queueRow`, stamped by lib/jobs/job-record.js in the same write that
 *      creates the job, before the run is posted) - this is the linkage that exists even when the row itself has
 *      never been linked, which is the window queue row 926 measured: a cut, a panel bounce, and a row still
 *      reading queued with no thread while its job was alive;
 *   3. a live job on ANY of the row's threads: `threads[]` holds every agent that has carried the row, and an older
 *      link can still be the one working while the newest link's run has ended;
 *   4. a live job whose PROMPT carries a SPAWN line naming the row, read through the grammar and never by the number
 *      in a sentence, so the sweep exemption above still holds.
 *
 * `sameQueue(job)` scopes places 2 and 4 to the assistant whose queue holds the row: an id is a number in ONE
 * assistant's queue, and another assistant's job cut for its own #926 is not this #926's run. Without the predicate
 * those two places answer nothing, because an unscoped match would revive the cross-assistant bug the id scoping
 * exists for.
 *
 * `by` says which place answered (`run`, `cut`, `thread` or `prompt`) and `via` names the same evidence in the row
 * detail's vocabulary (`row`, `cut`, `thread`, `prompt`) for the refusal sentence. `null` means no live run names
 * this row in the job store, which is what lets the row start.
 *
 * THE LIST BESIDE THIS ONE (`liveRunsOfRow`) is every run the same four places answer, so a caller holding the runs
 * API's DEAD verdicts can walk past a dead run to the live one behind it instead of reading the row as idle.
 *
 * Pure: a row and job summaries in, one answer out. `isLive` defaults to the panel's live-status vocabulary plus a
 * job parked on an approval, which is the predicate every caller in the panel already passes.
 * @returns {{by:string, via:string, job:object, thread:string|null, status:string|null, runId:string|null}|null}
 */
export function liveRunOfRow({ task = null, jobs = [], isLive = null, sameQueue = null } = {}) {
  return liveRunsOfRow({ task, jobs, isLive, sameQueue })[0] || null;
}

/**
 * The tree a SPAWN names, held by a live run. `holder` is a job summary (id, thread, status), the one
 * `liveJobsInTree` finds for this path at the cut. `branch`/`commits` are the scanned row's own facts when the
 * caller has them; they are added as evidence, never as a second decision.
 * @returns {{check:string, code:string, reason:string, remedy:string}|null}
 */
export function heldTreeRefusal({ tree = "", holder = null, branch = null, commits = 0 } = {}) {
  if (!holder || !holder.id) return null;
  const count = Number(commits) || 0;
  const unlanded = branch && count > 0 ? `, and its branch ${branch} also carries ${commitsOf(count)}` : "";
  return {
    check: CHECK_HOLD,
    code: "tree_busy",
    reason: `the worktree ${treeLabel(tree)} already has a live run (${holder.id} on thread ${holder.thread}, ${holder.status}) - a second worker in that tree would edit the same files${unlanded}`,
    remedy: `wait for job ${holder.id} on thread ${holder.thread} to end, steer it, or name a free tree`,
  };
}

/**
 * AN IMPLEMENTATION SPAWN WHOSE RESOLVED TREE IS THE REPOSITORY ROOT (queue row 1799).
 *
 * The shape the role text forbids and the code allowed: an implementation run standing IN the project's own checkout.
 * An implementation is landing work - its branch is merged, or a pull request is opened for it - and the checkout is
 * not a tree the panel cut: there is no branch of its own to land, so the work would land on the base branch itself,
 * while the row reads as though a tree had been cut for it.
 *
 * It is a CHECK rather than a line in the spawner so the pre-flight route and the cut answer with one sentence, and it
 * names the tree by path and the project, then states the two shapes that DO land (the feature's container, or a child
 * of its turnover branch). `kind` is the word the LINE stated (or the tree's own recorded kind, when the caller has
 * read it): a tree at the root of a project the line says nothing about is not refused here, because silence is not a
 * claim.
 *
 * Pure: a path, a project and a word in, one answer out.
 * @returns {{check:string, code:string, reason:string, remedy:string}|null}
 */
export function rootTreeRefusal({ tree = "", project = "", projectPath = "", kind = "", branch = null } = {}) {
  const at = normPathKey(tree);
  const root = normPathKey(projectPath);
  const said = String(kind ?? "").trim().toLowerCase();
  if (!at || !root || at !== root) return null;
  if (said !== "implementation") return null;
  const named = String(project ?? "").trim() || "this project";
  const on = String(branch ?? "").trim();
  return {
    check: CHECK_TREE,
    code: "implementation-in-root",
    tree: String(tree ?? "").replace(/\\/g, "/").replace(/\/+$/, ""),
    reason:
      `the worktree ${treeLabel(tree)} IS the repository root of ${named}${on ? ` (the checkout stands on ${on})` : ""}, ` +
      `and this line says \`KIND implementation\` - an implementation run is landing work, so it cannot stand in the project's ` +
      `own checkout: there is no branch of its own to land, and its commits would go onto ${on || "the base branch"} itself`,
    remedy:
      `cut the feature's container with \`SPAWN KIND turnover ${named}\`, or a child of its turnover branch with ` +
      `\`SPAWN FROM <turnover branch> KIND implementation ${named}\`, and start the work in that tree`,
  };
}

/**
 * The rows a LIVE job is working, whose files this row also claims. `liveness(row)` answers `{live, thread, jobId,
 * status, runs}` for another row; the caller supplies it because the queue reads liveness from its run record and the
 * cut reads it from the job store, and both feed the ONE predicate below rather than judging the overlap themselves.
 *
 * A row is a candidate only while it reads `running`: a queued or parked row claims a file it is not yet in, and the
 * conflict the digest prints is about the run that is in it. A row whose run has ended is not a holder either, which
 * is the half that lets the row start once the holder settles.
 *
 * IT IS ALSO ONLY A CANDIDATE IN THE SAME PROJECT (queue row 1306). A claimed path means nothing without the
 * repository it lives in: `docs` in agent-worktree-gui and `docs` in ruleset-multi are two directories in two
 * checkouts, and a row in one was refused against a live run writing the other. `project` is the asking row's own
 * project (`task.project` when the caller passes none), and `sameProjectKey` compares a short name with a checkout
 * path; a row that states no project keeps the old path-only answer, because silence is not evidence of a different
 * repository.
 * @returns {Array<{id:number, title:string|null, thread:string|null, jobId:string|null, runs:string[], status:string|null, files:string[]}>}
 */
export function liveRowHolders({ task = null, rows = [], liveness = null, project = null } = {}) {
  const files = Array.isArray(task?.files) ? task.files : [];
  if (!files.length) return [];
  const laneProject = String(project ?? task?.project ?? "").trim();
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.state !== "running" || Number(row.id) === Number(task.id)) continue;
    if (laneProject && !sameProjectKey(laneProject, row.project)) continue;
    const live =
      typeof liveness === "function"
        ? liveness(row)
        : { live: row.stale !== true, thread: row.thread || null, jobId: row.runId || null, status: null };
    if (!live || live.live !== true) continue;
    // The files are taken from THIS row's claim (`files`), because that is the spelling the author wrote and the digest
    // prints. `intersectingFiles` returns the first list's entries, so the digest and the cut name the same string.
    const shared = intersectingFiles(files, row.files);
    if (!shared.length) continue;
    out.push({
      id: Number(row.id),
      title: String(row.title || "").trim() || null,
      thread: String(live.thread || row.thread || "").trim() || null,
      jobId: String(live.jobId || row.runId || "").trim() || null,
      // EVERY NAME OF THE HOLDER'S RUN, so an exception written against any one of them covers this row (see
      // lib/lane-allow.js): the gateway's `run_...`, the panel's job id, and the id the row itself recorded.
      runs: holderRuns({
        runs: [live.runs, live.runId, live.panelId].flat().filter(Boolean),
        runId: live.runId || null,
        jobId: live.jobId || row.runId || null,
      }),
      status: String(live.status || "").trim() || null,
      files: shared,
    });
  }
  return out.sort((a, b) => Number(a.id) - Number(b.id));
}

/** The run a holder is on, said the same way in the digest and in the cut. */
const holderRun = (holder) => {
  const job = String(holder?.runId || holder?.jobId || "").trim();
  const thread = String(holder?.thread || "").trim();
  const status = String(holder?.status || "").trim();
  const state = status ? `, ${status}` : "";
  if (job && thread) return `job ${job} on thread ${thread}${state}`;
  if (job) return `job ${job}${state}`;
  if (thread) return `thread ${thread}${state}`;
  return `a live run${state}`;
};

const fileNames = (files) =>
  [...new Set((Array.isArray(files) ? files : []).map((f) => String(f ?? "").trim()).filter(Boolean))].join(", ");

// The two places a cut's file set comes from (lib/cut-receipt.js `cutFileSources`), in the words a reader can act on.
const SOURCE_LABEL = { row: "the row's files field", brief: "the brief prose" };
const sourcePhrase = (sources) =>
  (Array.isArray(sources) ? sources : [])
    .map((source) => SOURCE_LABEL[String(source ?? "").trim()] || "")
    .filter(Boolean)
    .join(" and ");

/**
 * The held files, each followed by the source that named it: "lib/a.js (from the brief prose), lib/b.js (from the
 * row's files field)". A holder with no `fileSources` gets the plain list, which is what every caller saw before.
 */
function fileNamesWithSource(files, fileSources) {
  const list = [...new Set((Array.isArray(files) ? files : []).map((f) => String(f ?? "").trim()).filter(Boolean))];
  const map = fileSources && typeof fileSources === "object" ? fileSources : null;
  if (!map) return list.join(", ");
  return list
    .map((file) => {
      const phrase = sourcePhrase(map[file]);
      return phrase ? `${file} (from ${phrase})` : file;
    })
    .join(", ");
}

/**
 * The recorded exception that covers one shared file for one holder, or null. The comparison is lib/lane-allow.js's,
 * so the row lane, the cut's tree lane and the door that wrote the entry cannot read it three different ways.
 */
const allowCovers = (allows, holder, file) =>
  (Array.isArray(allows) ? allows : []).find((a) => laneAllowCovers(a, holder, file)) || null;

/**
 * The lane: another LIVE job's row claims one of this row's files.
 *
 * This is the ONE predicate. `Assistant#taskRowCheck` calls it for the pre-flight route AND for the cut, so both
 * answer from it; `decorateTasks` calls the same function to build the digest's `skipped` sentence, so the digest's
 * `SKIP:` and the cut's refusal are one sentence and spawn-check cannot answer ok where the digest says SKIP.
 *
 * The refusal names the holder row, the file and THIS row, in the same shape `heldTreeRefusal` names a tree. A
 * recorded exception (`laneAllow` on this row) does NOT stop the overlap being reported: it is returned as
 * `{code: "lane_allowed", allowed: true}` - a note, never a refusal - naming who allowed it and which file. The
 * caller decides what to do with a note (`spawnCheck` sets `ok: true` and carries it in reason/remedy, exactly as it
 * carries the unlanded-tree note).
 *
 * One exception covers ONE HOLDER RUN and one file (queue row 1306). An exception written against a run does not
 * license an overlap with a different run, and one for public/style.css does not license lib/assistant.js: that is
 * what makes the record a decision rather than a blanket waiver. What it DOES cover is every row that one run holds -
 * a batched run is one worker, and five entries for five of its rows was a decision the check could never satisfy.
 * @returns {{check:string, code:string, reason:string, remedy:string, allowed?:boolean}|null}
 */
export function laneRefusal({ task = null, holders = [], allows = null } = {}) {
  const list = (Array.isArray(holders) ? holders : []).filter((h) => h && h.id && Array.isArray(h.files) && h.files.length);
  if (!list.length) return null;
  const id = Number(task?.id) || null;
  const row = id ? `#${id}` : "this row";
  const exceptions = Array.isArray(allows) ? allows : Array.isArray(task?.laneAllow) ? task.laneAllow : [];
  let allowed = null;
  for (const holder of list) {
    const files = [...new Set(holder.files.map((f) => String(f ?? "").trim()).filter(Boolean))];
    const held = files.filter((file) => !allowCovers(exceptions, holder, file));
    if (held.length) {
      const names = fileNames(held);
      const one = held.length === 1;
      const wait = holder.jobId ? `job ${holder.jobId}` : holder.thread ? `thread ${holder.thread}` : "that run";
      return {
        check: CHECK_LANE,
        code: "file_busy",
        holder: { id: holder.id, thread: holder.thread || null, jobId: holder.jobId || null, status: holder.status || null },
        files: held,
        reason: `files in use by #${holder.id} (${holderRun(holder)}) - ${row} also claims ${names}, so starting it would put two workers in ${one ? "that file" : "those files"}`,
        remedy: `wait for ${wait} to end and land ${row}, or record an explicit overlap first (queue action allow-overlap, which stores who allowed it and the file)`,
      };
    }
    if (!allowed) {
      const allow = allowCovers(exceptions, holder, files[0]);
      allowed = {
        check: CHECK_LANE,
        code: "lane_allowed",
        allowed: true,
        holder: { id: holder.id, thread: holder.thread || null, jobId: holder.jobId || null, status: holder.status || null },
        files,
        allow: {
          file: allow?.file || normQueueFile(files[0]),
          by: allow?.by || null,
          at: allow?.at || null,
          reason: allow?.reason || null,
          holder: allow && allow.holder !== undefined ? allow.holder : holder.id,
        },
        reason: `files in use by #${holder.id} (${holderRun(holder)}) - the overlap with ${row} on ${fileNames(files)} was allowed by ${allow?.by || "nobody named"}${allow?.at ? ` at ${allow.at}` : ""}${allow?.reason ? `: ${plain(allow.reason, 80)}` : ""}`,
        remedy: `nothing to do: the overlap is recorded on ${row}; clear it with queue action allow-overlap, clear true, file ${allow?.file || files[0]}`,
      };
    }
  }
  return allowed;
}

const normPathKey = (p) =>
  String(p ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();

/**
 * THE LANE AT THE CUT (queue row 866): the files a cut will touch, against the files a LIVE TREE already holds.
 *
 * The lane above compares two ROWS' claims, which answers only when both rows declare their files. A cut is usually
 * made before anybody has written the files down, and tonight's three collision cards were the after-the-fact version
 * of the same overlap: two live trees touched one file, and the board learned about it when both had already written.
 * This asks the question BEFORE the second tree exists - what does this cut say it will touch, and which live tree
 * already holds any of it - so the answer is a refusal with the existing tree in its remedy rather than a card after
 * the fact.
 *
 * LIVENESS IS A RUN FACT (queue row 899). The board row's `live` is a HINT, set from a person's session, a file edit
 * or the panel's agent registry, and the registry keeps a record for a run that has already been reaped. On
 * 2026-12-03 three cuts were refused by a dead tree whose row still read `live: true` minutes after its run was
 * gone. So the row is only a candidate while a RUN in that tree says so: `jobs` supplies the store's summaries, the
 * holder is the run whose own directory is this tree (lib/job-trees.js), and its status must be LIVE_JOB_STATUS.
 * `deadRunIds` is the gateway's own verdict, fetched by the caller (`lib/jobs.js runStateOf`), and a run it calls
 * dead holds nothing either. A tree whose holder is interrupted, unknown or gone holds no files.
 *
 * `files` is the cut's computed set (`lib/cut-receipt.js` `cutFiles`: the row's claim and every repo path the brief
 * names, less the paths a prohibition names). `rows` are the board's scanned rows; `touchedOf` is the same
 * measurement the collision detector makes, so "holds" means the same thing here as it does there (dirty, untracked,
 * and the files the tree's own commits change). `sources` maps a file to the sources that named it, which the
 * refusal repeats so its reader knows whether to change the row's claim or the brief.
 *
 * One exception, and it is the recorded one: a `laneAllow` entry covering this file and this holder makes the overlap
 * a NOTE rather than a refusal, exactly as it does for the row lane. Nothing else lets the cut through.
 * @returns {Array<{path:string, branch:string|null, thread:string|null, jobId:string|null, runId:string|null, status:string|null, files:string[], allowed?:boolean}>}
 */
export function liveTreeHolders({ files = [], rows = [], jobs = [], project = null, taskId = null, allows = null, isLive = null, deadRunIds = null, sources = null } = {}) {
  const want = [...new Set((Array.isArray(files) ? files : []).map((f) => String(f ?? "").trim()).filter(Boolean))];
  if (!want.length) return [];
  // WHICH SOURCE NAMED EACH FILE (queue row 1092). The cut's set arrives from two places - the row's `files` field
  // and the brief's prose (`lib/cut-receipt.js` `cutFileSources`) - and a refusal that does not say which one to
  // change sends the next caller back to rewrite a brief that was never the problem. The map is passed straight
  // through onto the holder, so `treeLaneRefusal` can name it; a caller with no map gets the old answer unchanged.
  const sourceOf = sources && typeof sources === "object" ? (file) => {
    const found = sources[file];
    return Array.isArray(found) ? found.filter(Boolean) : [];
  } : null;
  const root = project?.path ? normPathKey(project.path) : "";
  const projectName = String(project?.name || "").trim();
  const live = typeof isLive === "function" ? isLive : (j) => Boolean(j) && isLiveJobStatus(j.status);
  const dead = deadRunIds instanceof Set ? deadRunIds : new Set();
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.live !== true || !row.path) continue;
    if (Number(row.id) > 0 && Number(row.id) === Number(taskId)) continue;
    // KEYED BY (PROJECT, PATH), never by path alone (queue row 1306): a tree of another project is a different
    // checkout with its own `docs/`, and no cut of this project can collide with it. A row that names no project
    // keeps the path guard below, which is the conservative answer.
    if (projectName && row.project && !sameProjectKey(projectName, row.project)) continue;
    if (root) {
      const at = normPathKey(row.path);
      // A live run in the project's OWN checkout is still a live tree this cut would share files with; a tree of
      // another project (a comparison tree under a scratch root) is not this project's business.
      if (at !== root && !at.startsWith(`${root}/`)) continue;
    }
    // THE RUN, NOT THE REGISTRY'S HINT. A row with no live run in it holds nothing, however its card reads.
    const holder = liveRunInTree({ row, jobs, isLive: live });
    if (!holder) continue;
    const runId = String(holder.runId || "").trim();
    if (runId && dead.has(runId)) continue;
    const touch = touchedOf(row).all;
    if (!touch.length) continue;
    const shared = intersectingFiles(want, touch);
    if (!shared.length) continue;
    // THE HOLDER THE SECOND FILTER SEES IS THIS ONE: `treeLaneRefusal` re-filters the same files against the same
    // entry, so the object it is handed must carry the identity the matcher reads (`id`, and every name of the run).
    // It used to be pushed WITHOUT the row id, and the second filter therefore re-refused what this one had allowed.
    const ident = {
      id: Number(row.id) > 0 ? Number(row.id) : null,
      path: String(row.path),
      branch: String(row.branch || "").trim() || null,
      thread: String(holder.thread || row.thread || "").trim() || null,
      jobId: String(holder.id || "").trim() || null,
      runId: runId || null,
      // The gateway's run id and the panel's own job id are two names for this one run, and a batched run holds
      // several rows: an exception against any name of it covers every row it holds.
      runs: holderRuns({ runId: runId || null, jobId: String(holder.id || "").trim() || null }),
      status: String(holder.status || "").trim().toLowerCase() || null,
    };
    const held = shared.filter((file) => !treeAllowCovers(allows, ident, file));
    const named = held.length ? held : shared;
    out.push({
      ...ident,
      files: named,
      ...(sourceOf ? { fileSources: Object.fromEntries(named.map((file) => [file, sourceOf(file)])) } : {}),
      ...(held.length ? {} : { allowed: true }),
    });
  }
  // Oldest row first, so the sentence a reader sees is the same one on every read of the same board.
  return out.sort((a, b) => normPathKey(a.path).localeCompare(normPathKey(b.path)));
}

/**
 * The live RUN standing in one tree, from the job store's own summaries, or null.
 *
 * The row's recorded run id is asked first (a card can share a tree with a settled sibling), then any run whose own
 * directory is this tree. Only a status in LIVE_JOB_STATUS answers; anything else - interrupted, failed, done, a
 * record with no status at all - is a settled turn and holds nothing. Pure: rows and summaries in, one answer out.
 */
export function liveRunInTree({ row = null, jobs = [], isLive = null } = {}) {
  const at = normPathKey(row?.path);
  if (!at) return null;
  const live = typeof isLive === "function" ? isLive : (j) => Boolean(j) && isLiveJobStatus(j.status);
  const inTree = (Array.isArray(jobs) ? jobs : []).filter((j) => j && normPathKey(jobTreePath(j)) === at);
  const named = String(row?.runId || "").trim();
  if (named) {
    const byName = inTree.find((j) => String(j.id || "") === named || String(j.runId || "") === named) || null;
    if (byName && live(byName)) return byName;
  }
  return inTree.find((j) => live(j)) || null;
}

/**
 * Whether a recorded overlap covers one file for one live tree. The comparison is lib/lane-allow.js's - the same one
 * the row lane and the allow-overlap door use - and the tree carries the row id and every name of its run, so an
 * entry written from either lane's holder view covers it.
 */
function treeAllowCovers(allows, tree, file) {
  return (Array.isArray(allows) ? allows : []).some((a) => laneAllowCovers(a, tree, file));
}

/**
 * The refusal a live tree's held files earn at the cut. The remedy is the whole point: the tree that already holds the
 * file is OFFERED, because starting in it is the answer when the cut is the same job, and landing it is the answer when
 * it is not. A cut that cannot say either is refused rather than cut beside the first one.
 *
 * THE SENTENCE NAMES ITS SOURCE (queue row 1092): each held file says whether the row's `files` field or the brief's
 * prose named it, because the next caller's remedy depends on which one to change. A holder that carries no
 * `fileSources` gets the plain file list the sentence has always used.
 * @returns {{check:string, code:string, reason:string, remedy:string, tree:object, files:string[], allowed?:boolean}|null}
 */
export function treeLaneRefusal({ task = null, holders = [], allows = null } = {}) {
  const list = (Array.isArray(holders) ? holders : []).filter((h) => h && h.path && Array.isArray(h.files) && h.files.length);
  if (!list.length) return null;
  const exceptions = Array.isArray(allows) ? allows : Array.isArray(task?.laneAllow) ? task.laneAllow : [];
  const row = Number(task?.id) > 0 ? `#${Number(task.id)}` : "this cut";
  let allowedNote = null;
  for (const holder of list) {
    const held = holder.files.filter((file) => !treeAllowCovers(exceptions, holder, file));
    if (held.length) {
      const names = fileNamesWithSource(held, holder.fileSources);
      const where = `${holder.path}${holder.branch ? ` (${holder.branch})` : ""}`;
      const wait = holder.thread ? `thread ${holder.thread}` : "that run";
      return {
        check: CHECK_LANE,
        code: "tree_file_busy",
        tree: { path: holder.path, branch: holder.branch || null, thread: holder.thread || null },
        files: held,
        reason: `the cut ${row} would touch ${names}, and the live tree ${where} already holds ${held.length === 1 ? "it" : "them"}${holder.thread ? ` (thread ${holder.thread} is working there)` : ""} - a second tree there would put two workers in ${held.length === 1 ? "one file" : "the same files"}`,
        remedy: `start in ${holder.path} (SPAWN IN ${holder.path}) if this is the same job, or wait for ${wait} to end and land ${holder.branch || "its branch"} first, then cut`,
      };
    }
    if (!allowedNote) {
      allowedNote = {
        check: CHECK_LANE,
        code: "tree_file_allowed",
        allowed: true,
        tree: { path: holder.path, branch: holder.branch || null, thread: holder.thread || null },
        files: holder.files,
        reason: `the cut ${row} would touch ${fileNames(holder.files)}, which the live tree ${holder.path} holds - the overlap was recorded, so the cut carries on`,
        remedy: `nothing to do: the overlap is recorded on ${row}`,
      };
    }
  }
  return allowedNote;
}


// ---- THE CAPS ----------------------------------------------------------------------------------------------------
//
// Two counts, measured at the cut from the board's own records, and ONE refusal when either is at its limit:
//
//   branch       the live child trees of the turnover branch this cut would join, from the scanned rows' `parent`
//                (lib/parents.js records where a tree was cut from). A branch is a feature container, and a fourth
//                child under it is where "which tree carries this?" stops having an answer.
//   assistant    the distinct tree paths the assistant already holds live, from the job store's own summaries (a
//                run's tree is `worktreePath`/`ownerPath`/`cwd`, the same order the cut receipt reads). One run per
//                tree means this is also the count of workers the assistant is watching.
//
// The HOLDER is where the sentence gets its names: the live job in that tree when the store has one (job, thread,
// run), and the tree's own path and branch when it does not - a scanned row can be live for a few minutes after the
// run that made it settled, and a refusal that named no run then would be a dead end.
//
// THE COUNT IS A FLOOR WHILE THE PANEL IS STILL RESOLVING RUNS (queue row 1230). A restored card whose run nobody has
// answered for yet is not live, so `list` below does not count it - and during a boot that is every restored run for
// the seconds re-attachment takes. Measured on this panel: four live runs read `unknown` at 03:52:23Z and all four
// were `running` again inside the minute. So the not-yet-answered cards travel beside the holders in
// `branchResolving`/`assistantResolving`, and a refusal can say which number is a fact and which one is still moving.

const shortRef = (ref) =>
  String(ref ?? "")
    .trim()
    .replace(/^refs\/heads\//, "")
    .replace(/^origin\//, "");

const jobTreeOf = (job) => String(job?.worktreePath || job?.ownerPath || job?.cwd || "").trim();

/**
 * The two counts the caps are measured on, with the runs that hold each tree.
 *
 * @param {object} input
 * @param {Array} input.rows        the board's scanned rows (`live`, `path`, `branch`, `parent`)
 * @param {Array} input.jobs        the job store's summaries (`status`, `assistantId`, `worktreePath`, `thread`, `runId`)
 * @param {object|null} input.project  the project the cut names, for scoping paths
 * @param {string} input.branch     the turnover branch this cut would be a child of ("" when none is known)
 * @param {string|null} input.assistantId  whose cap to measure
 * @param {string|number|null} input.taskId  the row being cut, never counted as its own holder
 * @param {string[]} input.excludePaths  trees this cut would REUSE, which are not trees it would add
 * @returns {{branch:string, branchHolders:Array, branchResolving:Array, assistantId:string|null, assistantHolders:Array, assistantResolving:Array}}
 */
export function liveTreeCaps({ rows = [], jobs = [], project = null, branch = "", assistantId = null, taskId = null, excludePaths = [] } = {}) {
  const root = project?.path ? normPathKey(project.path) : "";
  const inside = (at) => Boolean(at) && (!root || at === root || at.startsWith(`${root}/`));
  // A tree this cut would REUSE is not a tree it would add: the row's own recorded tree and the trees its phrase names
  // are left out of both counts (lib/spawn-reuse.js `reuseKeyPaths` computes the same set at the spawner).
  const excluded = new Set((Array.isArray(excludePaths) ? excludePaths : []).map((p) => normPathKey(p)).filter(Boolean));
  const list = Array.isArray(jobs) ? jobs.filter((j) => j && isLiveJobStatus(j.status)) : [];
  // The cards the panel has asked the gateway about and not been answered for yet (lib/live-status.js
  // `owesLivenessAnswer`). They are neither live nor settled, so they hold no slot here - they are the REASON a slot
  // may be missing from both counts, and a live one is already in `list`, so only the non-live ones are kept.
  const pending = (Array.isArray(jobs) ? jobs : []).filter((j) => owesLivenessAnswer(j) && !isLiveJobStatus(j.status));
  const runAt = (path) => {
    const key = normPathKey(path);
    return key ? list.find((j) => normPathKey(jobTreeOf(j)) === key) || null : null;
  };
  // A not-yet-answered card in the same shape as a holder, marked `pending` so no reader mistakes it for a fact. It
  // names no run it can vouch for (the run id is the one being asked about) and no status beyond the store's word.
  const pendingHolder = (job, key) => ({
    path: String(jobTreeOf(job)).replace(/\\/g, "/").replace(/\/+$/, ""),
    branch: String(job.branch || "").trim() || null,
    thread: String(job.thread || "").trim() || null,
    runId: String(job.runId || "").trim() || null,
    jobId: String(job.id || "").trim() || null,
    status: String(job.status || "").trim() || null,
    pending: true,
    key,
  });
  const want = shortRef(branch);
  const branchHolders = [];
  if (want) {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || row.live !== true || !row.path) continue;
      if (Number(row.id) > 0 && Number(row.id) === Number(taskId)) continue;
      if (!inside(normPathKey(row.path))) continue;
      if (excluded.has(normPathKey(row.path))) continue;
      if (shortRef(row.parent) !== want) continue;
      // A live row with no living run in it occupies no slot (queue row 899): the branch cap counts WORKERS on the
      // branch, and a reaped run's card is not one. `runAt` reads the store's own live set.
      const run = runAt(row.path);
      if (!run) continue;
      branchHolders.push({
        path: String(row.path),
        branch: String(row.branch || "").trim() || null,
        thread: String(run?.thread || row.thread || "").trim() || null,
        runId: String(run?.runId || "").trim() || null,
        jobId: String(run?.id || "").trim() || null,
        status: String(run?.status || "").trim() || null,
      });
    }
  }
  const assistantHolders = [];
  const who = String(assistantId ?? "").trim();
  if (who) {
    const seen = new Set();
    for (const job of list) {
      if (String(job.assistantId || "").trim() !== who) continue;
      // The assistant's own board-reading turn runs in no tree of its own, and a run in the project's own checkout is
      // the reader's tree rather than one the panel cut. Neither is a live tree to count.
      if (job.assistant === true || job.baseCheckout === true) continue;
      const at = String(job.worktreePath || job.ownerPath || "").trim();
      const key = normPathKey(at);
      if (!key || seen.has(key) || excluded.has(key)) continue;
      // PER ASSISTANT, not per project: the assistant cap is the limit wherever they stand, so a fifth cut in another
      // repository is the same fourth tree and is refused the same way.
      seen.add(key);
      assistantHolders.push({
        path: String(at).replace(/\\/g, "/").replace(/\/+$/, ""),
        branch: String(job.branch || "").trim() || null,
        thread: String(job.thread || "").trim() || null,
        runId: String(job.runId || "").trim() || null,
        jobId: String(job.id || "").trim() || null,
        status: String(job.status || "").trim() || null,
      });
    }
  }
  // The same two counts over the cards that OWE an answer, kept apart from the holders because the difference is the
  // whole point: a holder is a tree a cut is measured against, a resolving card is one it cannot be measured against.
  const branchResolving = [];
  const branchSettled = new Set(branchHolders.map((h) => normPathKey(h.path)));
  if (want) {
    for (const job of pending) {
      const key = normPathKey(jobTreeOf(job));
      if (!key || !inside(key) || excluded.has(key) || branchSettled.has(key)) continue;
      if (shortRef(job.branch) !== want) continue;
      branchSettled.add(key);
      branchResolving.push(pendingHolder(job, "branch"));
    }
  }
  const assistantResolving = [];
  const assistantSettled = new Set(assistantHolders.map((h) => normPathKey(h.path)));
  if (who) {
    for (const job of pending) {
      if (String(job.assistantId || "").trim() !== who) continue;
      if (job.assistant === true || job.baseCheckout === true) continue;
      const key = normPathKey(jobTreeOf(job));
      if (!key || assistantSettled.has(key) || excluded.has(key)) continue;
      assistantSettled.add(key);
      assistantResolving.push(pendingHolder(job, "assistant"));
    }
  }
  // Oldest path first, so the same board prints the same sentence on every read.
  const order = (a, b) => normPathKey(a.path).localeCompare(normPathKey(b.path));
  return {
    branch: want ? shortRef(branch) : "",
    branchHolders: branchHolders.sort(order),
    branchResolving: branchResolving.sort(order),
    assistantId: who || null,
    assistantHolders: assistantHolders.sort(order),
    assistantResolving: assistantResolving.sort(order),
  };
}

// The run that holds one tree, in the words the refusal lists: run, job, thread and status, each only when it exists.
// A `pending` holder is a card the panel has ASKED about and not been answered for, so its run is named as the
// question rather than as a fact: calling it "run_abc, running" would be the panel claiming a liveness nobody told it.
const capHolder = (holder) => {
  const bits = [];
  if (holder?.runId) bits.push(`run ${holder.runId}`);
  if (holder?.jobId) bits.push(`job ${holder.jobId}`);
  if (holder?.thread) bits.push(`thread ${holder.thread}`);
  if (holder?.status) bits.push(holder.pending ? `${holder.status} (not answered yet)` : holder.status);
  return bits.join(", ") || (holder?.pending ? "a run the panel has not been answered for" : "a live run");
};
const capWhere = (holder) => `${holder.path}${holder.branch ? ` (${holder.branch})` : ""} - ${capHolder(holder)}`;
const capList = (holders) => holders.map(capWhere).join("; ");

/**
 * THE REFUSAL a cut earns when a cap is saturated. The BRANCH cap is asked first because it is the narrower fact and
 * its remedy is the one that ends the wait (a child that lands frees the branch); the ASSISTANT cap follows, with a
 * remedy about the assistant's own trees. Either way the sentence names the cap that fired, the count, the branch or
 * assistant, and every tree that holds the cap - "the cap is full" with no names is a dead end, and the run ids are
 * what let the assistant wait on the right one.
 *
 * The two limits are the numbers IN FORCE (`treeCapOrDefault` over config.json's two keys), so the sentence quotes
 * what the cut actually applied: a reader who raised the assistant cap to five reads "the cap is 5 live trees per
 * assistant", never the compiled default. `limit` on the returned object is the number that fired.
 *
 * THE COUNT IS NOT A FACT WHILE THE PANEL IS STILL RESOLVING RUNS (queue row 1230). `branchResolving` and
 * `assistantResolving` are the cards that owe the gateway an answer (`liveTreeCaps`): each one may be a live tree the
 * count above does not hold. The cut is refused when the count PLUS those cards would reach the cap - because then the
 * truth may already be at it, and a short hold costs seconds where a seventh tree costs a landing. The refusal says
 * `tree_cap_*_resolving` rather than quoting the cap as though the count were complete: "the panel is still resolving
 * runs" is the reason, and the cheaper answer is always to wait for the re-attach to finish.
 *
 * @returns {{check:string, code:string, cap:string, limit:number, branch?:string, assistantId?:string, holders:Array, pending?:Array, reason:string, remedy:string}|null}
 */
export function treeCapRefusal({
  task = null,
  branch = "",
  branchHolders = [],
  assistantId = null,
  assistantHolders = [],
  branchLimit = TREE_CAP_PER_BRANCH,
  assistantLimit = TREE_CAP_PER_ASSISTANT,
  branchResolving = [],
  assistantResolving = [],
} = {}) {
  const branchCap = treeCapOrDefault(branchLimit, TREE_CAP_PER_BRANCH);
  const assistantCap = treeCapOrDefault(assistantLimit, TREE_CAP_PER_ASSISTANT);
  // A KEYLESS cut reads "the cut would be ..." rather than the doubled "the cut this cut would be", and the
  // REMEDY is the same sentence for both: a cap is not a function of the row token (queue row 1051).
  const row = Number(task?.id) > 0 ? `#${Number(task.id)}` : "";
  if (branch && Array.isArray(branchHolders) && branchHolders.length >= branchCap) {
    return {
      check: CHECK_CAP,
      code: "tree_cap_branch",
      cap: "branch",
      limit: branchCap,
      branch,
      holders: branchHolders,
      reason:
        `the branch cap fired: the cut${row ? ` ${row}` : ""} would be the ${branchHolders.length + 1}th live child tree of the turnover branch ` +
        `${branch}, and the cap is ${branchCap === 3 ? "three" : branchCap} live child trees per turnover branch - ` +
        `${branchHolders.length} live tree${branchHolders.length === 1 ? "" : "s"} already hold${branchHolders.length === 1 ? "s" : ""} it: ${capList(branchHolders)}`,
      remedy:
        `land or settle one of those trees first (a child that lands leaves the branch), or put this work in one of them ` +
        "(SPAWN IN <tree>), then re-issue the line - it stays queued, and nothing was cut",
    };
  }
  const who = String(assistantId ?? "").trim();
  if (who && Array.isArray(assistantHolders) && assistantHolders.length >= assistantCap) {
    return {
      check: CHECK_CAP,
      code: "tree_cap_assistant",
      cap: "assistant",
      limit: assistantCap,
      assistantId: who,
      holders: assistantHolders,
      reason:
        `the assistant cap fired: the cut${row ? ` ${row}` : ""} would be ${who}'s ${assistantHolders.length + 1}th live tree, and the cap is ` +
        `${assistantCap} live trees per assistant - ${who} already holds ${assistantHolders.length}: ${capList(assistantHolders)}`,
      remedy:
        `land or settle one of those trees first, or hand one of them to another assistant, then re-issue the line - it stays ` +
        `queued, and nothing was cut`,
    };
  }
  // AND THE PARTIAL COUNT LAST. Reaching here means neither count is AT its cap, so a cut is only refused for the
  // window when the count plus the runs nobody has answered for could reach it: the true number is somewhere between
  // the two, and landing a tree this panel cannot count yet is the one mistake a hold prevents.
  const resolveRemedy =
    `re-issue the line in a few seconds, once the panel has finished re-attaching its runs - it stays queued, and nothing was cut`;
  if (branch && branchResolving.length && branchHolders.length + branchResolving.length >= branchCap) {
    const held = branchHolders.length + branchResolving.length;
    return {
      check: CHECK_CAP,
      code: "tree_cap_branch_resolving",
      cap: "branch",
      limit: branchCap,
      branch,
      holders: [...branchHolders, ...branchResolving],
      pending: branchResolving,
      reason:
        `the panel is still resolving runs: ${branchHolders.length} live child tree${branchHolders.length === 1 ? "" : "s"} of the turnover ` +
        `branch ${branch} ${branchHolders.length === 1 ? "is" : "are"} counted, and ${branchResolving.length} more ` +
        `(${capList(branchResolving)}) ${branchResolving.length === 1 ? "may be" : "may all be"} live trees the panel has not been answered ` +
        `for yet - so the cut${row ? ` ${row}` : ""} would be the ${held + 1}th child of a branch capped at ${branchCap}, measured against a count that is still moving`,
      remedy: resolveRemedy,
    };
  }
  if (who && assistantResolving.length && assistantHolders.length + assistantResolving.length >= assistantCap) {
    const held = assistantHolders.length + assistantResolving.length;
    return {
      check: CHECK_CAP,
      code: "tree_cap_assistant_resolving",
      cap: "assistant",
      limit: assistantCap,
      assistantId: who,
      holders: [...assistantHolders, ...assistantResolving],
      pending: assistantResolving,
      reason:
        `the panel is still resolving runs: ${who} holds ${assistantHolders.length} live tree${assistantHolders.length === 1 ? "" : "s"} this panel can ` +
        `count, and ${assistantResolving.length} restored run${assistantResolving.length === 1 ? "" : "s"} ` +
        `(${capList(assistantResolving)}) ${assistantResolving.length === 1 ? "may be" : "may all be"} live trees it has not been answered for yet - ` +
        `so the cut${row ? ` ${row}` : ""} would be the ${held + 1}th tree under a cap of ${assistantCap} live trees per assistant, measured against a count that is still moving`,
      remedy: resolveRemedy,
    };
  }
  return null;
}


/**
 * The tree holds work of its own. Not a refusal: the cut allows it and may reuse the tree deliberately, and a
 * turnover row lands ON the container it owns. It is reported so the author knows what a worker would be standing
 * in before the line is written, and it names the branch and how many commits, which is the only way to say which
 * work has to land first.
 *
 * `allowed: true` is the note marker, not decoration: every refusal in this module is an object with no `allowed`
 * field, and every note carries it, so the pre-flight's one classifier (`lib/assistant.js` `isRefusal`) reads the
 * marker instead of a list of codes that a later check could fall outside of. The one fact that DOES still refuse a
 * tree lives next door in `treeFitnessRefusal` (a base main has left far behind); uncommitted files are a WARNING
 * there (`dirtyTreeWarning`) and are quoted here only as evidence beside the commits.
 * @returns {{check:string, code:string, allowed:boolean, reason:string, remedy:string}|null}
 */
export function heldTreeWork({ path = "", branch = null, commits = 0, dirty = 0, mainBranch = "main" } = {}) {
  const count = Number(commits) || 0;
  const files = Number(dirty) || 0;
  if (count <= 0 && files <= 0) return null;
  const parts = [];
  if (count > 0) parts.push(`its branch ${branch || "(detached)"} carries ${commitsOf(count)} that ${mainBranch} does not have`);
  if (files > 0) parts.push(`${files} uncommitted file${files === 1 ? "" : "s"}`);
  const fix =
    count > 0
      ? `land ${branch || "that branch"} first, or start the worker here and tell its brief the branch already carries ${commitsOf(count)} that ${mainBranch} does not have - a worker here stands on work nobody has landed`
      : `start the worker here and tell its brief to read those files before it overwrites anything - a resume in a dirty tree is allowed, and the files stay`;
  return {
    check: CHECK_WORK,
    code: "tree-unlanded",
    allowed: true,
    reason: `the tree ${treeLabel(path)} still holds work of its own: ${parts.join(", and ")}`,
    remedy: fix,
  };
}

/**
 * The tree a NEW worker would start in, refused by name when it is not fit for one.
 *
 * ONE fact refuses it, measured at the cut (lib/jobs.js `treeFitness`) rather than guessed from a board card:
 *
 *   behind  how many commits the project's main has that the tree's HEAD does not. A tree cut this morning is a few
 *           behind and that is normal; one nobody has touched since a previous week is thousands behind, and a
 *           worker there commits onto a branch main left long ago.
 *
 * `dirty` and `ahead` do NOT refuse (queue row 989). A dirty tree with no live run is where an interrupted run
 * stopped, and starting the next worker there is how its work is picked up: `dirtyTreeWarning` reports the files by
 * name and the cut carries on. `ahead` is quoted here only as evidence when the stale half already refused, because
 * "1 uncommitted file" is not the whole picture of a tree that also carries seventy commits nobody has landed.
 *
 * `null` means it may start, which now includes every dirty tree that is not stale.
 * @returns {{check:string, code:string, reason:string, remedy:string}|null}
 */
export function treeFitnessRefusal({ path = "", branch = null, dirty = 0, behind = null, ahead = null, main = "main", mainRef = null } = {}) {
  const files = Number(dirty) || 0;
  const lag = Number(behind);
  const landed = Number(ahead);
  // A base main has left far behind is the only refusal left here. A tree git could not measure (`behind` not a
  // number) is never called stale on a guess.
  const stale = Number.isFinite(lag) && lag > TRIVIAL_BEHIND;
  if (!stale) return null;
  const base = String(mainRef || main || "main").trim() || "main";
  const what = [];
  if (files > 0) what.push(`${files} uncommitted file${files === 1 ? "" : "s"} (nothing has committed them)`);
  if (Number.isFinite(landed) && landed > 0) what.push(`its branch ${branch || "(unnamed)"} carries ${commitsOf(landed)} that ${base} does not have`);
  what.push(`it trails ${base} by ${lag.toLocaleString("en-US")} commits`);
  return {
    check: CHECK_TREE,
    code: "tree_stale",
    reason: `the worktree ${treeLabel(path)} is too far behind ${base} to take a new worker: ${what.join(", and ")}`,
    remedy: `cut a FRESH tree from current ${base} (write the SPAWN without IN), or land the branch and cut from it`,
  };
}

/**
 * TWO REASONS THE CUT GIVES THAT THIS MODULE DID NOT SPEAK (queue row 1764).
 *
 * On 2026-12-31 two SPAWNs died eleven and seventeen seconds apart with no tree, no commit and no final message.
 * `GET /api/assistant/spawn-check?task=1726&assistantId=assistant-2` had answered `ok: true` with no reason a
 * minute earlier, and the CUT then refused the line with "the feature's turnover branch
 * `20261231_1114_KEY-741984_aiProviderSharedDb` has already landed on origin/main - a landed branch is not a
 * container, so a KIND turnover cut cannot stand on it". The check was not wrong about what it asked; it asked the
 * row, the lane and the tree, and never asked the CONTAINER. A check that answers ok for a line the cut refuses is
 * worse than no check: the author writes a line the panel has already decided not to cut.
 *
 * The two sentences below are the cut's own words, moved here so both doors read them from ONE place:
 *
 *   turnover-landed  the branch a KIND turnover cut would stand on is already on main, so it is no container any
 *                    more and the worker would stand on a tip main has left behind (lib/jobs.js `makeWorktree`).
 *   kind-tree        a standing tree was cut with one kind and the line states another (lib/features/spawn.js for a
 *                    SPAWN IN, lib/assistant.js `spawnCheck` for the pre-flight).
 *
 * @returns {{check:string, code:string, reason:string, remedy:string}|null} null when nothing is refused
 */
export function turnoverLandedRefusal({ name = "", mainRef = "main", key = "", where = "", recorded = null } = {}) {
  const branch = String(name ?? "").trim();
  if (!branch) return null;
  const ref = String(mainRef ?? "").trim() || "main";
  const featureKey = String(key ?? "").trim();
  // WHERE THE TIP WAS MEASURED, WHICH DECIDES THE ACT (queue row 1794). A container whose tip is on the remote and
  // nowhere on this checkout is cleared by deleting it THERE; one that lives only here needs no remote write. The
  // sentence names the command, because the operator's measured repair was exactly that command and the panel's old
  // sentence named a field instead.
  // THE ACT, FIRST, BECAUSE IT IS WHAT CLEARS IT. The operator's measured repair was `git push origin --delete` on the
  // branch, and the old sentence named a record field instead. The two commands are chosen by WHERE the tip stands, and
  // the whole sentence is kept under the 500-character journal line's clip (`journalAdd`), so the act and the record
  // note both survive to the console: measured, 392 characters for a 43-character branch.
  const standing = String(where ?? "").trim() === "local" ? "local" : "remote";
  const act =
    standing === "local"
      ? `delete the local branch - \`git branch -D ${branch}\` (it was never pushed)`
      : `delete it on the remote - \`git push origin --delete ${branch}\``;
  // THE RECORD IS NOT THE BRANCH (queue row 1794). Measured 2027-01-01 11:41Z on ai-provider-control: the refusal sent
  // the operator to "the project's turnover branches" while that field was read empty, and what cleared the wall was
  // deleting the branch on the remote. `recorded` is the project record's own answer, so the sentence says which of the
  // two the operator is looking at instead of assuming.
  const record =
    recorded === true
      ? ` The project's turnover branches still name it - remove it there too`
      : recorded === false
        ? ` The project's turnover branches do NOT name it, so that field is not the cause`
        : ` Check the project's turnover branches for it`;
  return {
    check: CHECK_TREE,
    code: "turnover-landed",
    reason:
      `the feature's turnover branch \`${branch}\`${featureKey ? ` for ${featureKey}` : ""} has already landed on ${ref} - ` +
      `a landed branch is not a container, so a KIND turnover cut cannot stand on it`,
    remedy: `${act}; or cut a new container with a new task id.${record}`,
  };
}

/**
 * A STANDING TREE KEEPS THE KIND IT WAS CUT WITH. `recorded` is the tree's own book (lib/jobs.js `treeKindFor`) and
 * `stated` is the word the line wrote; either empty means there is nothing to compare and nothing to refuse.
 * @returns {{check:string, code:string, reason:string, remedy:string}|null}
 */
export function treeKindRefusal({ recorded = "", stated = "" } = {}) {
  const there = String(recorded ?? "").trim().toLowerCase();
  const says = String(stated ?? "").trim().toLowerCase();
  if (!there || !says || there === says) return null;
  return {
    check: CHECK_TREE,
    code: "kind-tree",
    reason: `this tree is recorded as a ${there} tree, but the SPAWN says \`KIND ${says}\` - a tree that already stands keeps the kind it was cut with`,
    remedy: `Change the line to \`KIND ${there}\`, or cut a new tree for the ${says} work`,
  };
}

// THE ORDER A CUT REFUSES IN, and the ONE function that decides which reason is the answer. The row is first because
// a bad id is the first thing the cut reads; the lane and the caps are the cut's own step 3 (lib/assistant.js
// `cutObstacleCheck`, in this order); the tree's hold and fitness follow it; the container is last because the cut
// only asks it once a tree would be made. Every entry is a refusal this module already words, or null.
export const CUT_REFUSAL_ORDER = Object.freeze(["row", "lane", "cap", "hold", "fitness", "kind", "container"]);

/**
 * THE CUT'S OWN REFUSAL, from what a caller measured (queue row 1764). Both doors call this: the pre-flight
 * (`Assistant#spawnCheck`, which the route and the line's dry run answer with) and the cut itself
 * (`cutObstacleCheck`, `jobs.makeWorktree`, `lib/features/spawn.js`), so a reason one of them can give and the other
 * cannot is a bug in one function rather than a drift between two.
 *
 * A NOTE (`allowed: true`) is never the answer: the cut accepts it, so it rides beside the reason instead.
 * @param {{row?:object|null, lane?:object|null, cap?:object|null, hold?:object|null, fitness?:object|null,
 *          kind?:object|null, container?:object|null}} reading the refusals each check produced
 * @returns {{check:string, code:string, reason:string, remedy:string}|null}
 */
export function cutRefusalFor(reading = {}) {
  for (const key of CUT_REFUSAL_ORDER) {
    const check = reading?.[key] || null;
    if (check && check.allowed !== true) return check;
  }
  return null;
}

// How many dirty paths a warning spells out. A tree that has swept up a build directory can carry hundreds; the
// COUNT is always exact, and the names are the first this many so the sentence stays readable.
export const DIRTY_NAMES_MAX = 12;

/** The paths a `git status --porcelain` read named, deduped and capped, with the honest remainder after them. */
export function dirtyFileNames(files = [], max = DIRTY_NAMES_MAX) {
  const all = [...new Set((Array.isArray(files) ? files : []).map((f) => String(f ?? "").trim()).filter(Boolean))];
  const shown = all.slice(0, Math.max(1, Number(max) || DIRTY_NAMES_MAX));
  const rest = all.length - shown.length;
  return { names: shown.join(", "), rest, count: all.length };
}

/**
 * THE WARNING a dirty tree earns at the cut (queue row 989). Not a refusal: the SPAWN proceeds when no live run
 * holds the tree, and this answer names every uncommitted file so the author and the reader can see what the worker
 * is about to stand in.
 *
 * `allowed: true` is the same note marker `heldTreeWork` carries, so `spawnCheck`'s one classifier (`isRefusal`)
 * answers ok and the reason/remedy travel with the answer. The files are the names git reported; a caller that only
 * has a count still gets a sentence, with the count and no list.
 * @returns {{check:string, code:string, allowed:boolean, files:string[], reason:string, remedy:string}|null}
 */
export function dirtyTreeWarning({ path = "", dirty = 0, files = [] } = {}) {
  const count = Number(dirty) || 0;
  const listed = dirtyFileNames(files);
  const n = count > 0 ? count : listed.count;
  if (n <= 0) return null;
  const named = listed.names ? ` (${listed.names}${listed.rest > 0 ? `, and ${listed.rest} more` : ""})` : "";
  const one = n === 1;
  return {
    check: CHECK_TREE,
    code: "tree_dirty",
    allowed: true,
    files: Array.isArray(files) ? [...new Set(files.map((f) => String(f ?? "").trim()).filter(Boolean))] : [],
    reason: `the worktree ${treeLabel(path)} holds ${n} uncommitted file${one ? "" : "s"}${named} and no live run stands there - a worker started here is WARNED, not refused, and its brief says to read that work before it overwrites anything`,
    remedy: `write the SPAWN IN as it is: the file${one ? "" : "s"} stay, and the new worker reads \`git status\`, \`git log --oneline -20\` and the tree's TODO list before it edits`,
  };
}

// ---- THE CUT'S OWN CLOCK (queue row 1177) ------------------------------------------------------------------------
//
// A SPAWN line is judged by READING THE JOB STORE BACK, and the store does not fill at the speed the line is written:
// measured on 2026-12-17, a SPAWN's job appeared in /api/jobs two to several minutes after the turn ended (rows
// 1167, 1168, 1171, 1172). The reconciler judged about a minute in, found nothing, and told the author its line
// "was not carried out, so nothing was started" - while job 6320c831 was already cutting for that very line. An
// author who follows that notice writes the line again, and the second line puts a second worker on the same row
// and the same files: the one-live-agent failure this panel exists to prevent, caused by its own notice.
//
// So the judgment waits for the cut. A SPAWN-family line whose store read finds nothing is `unresolved` - never
// MISSING - while this window is open: it is read again on the reread clock below, it wakes nobody, it raises no
// card, and it becomes MISSING (with its wake) only once the window has closed with the store still holding
// nothing. A line the panel ALREADY knows failed (its spawn debt settled `failed`, `skipped`, `landed` or
// `parked`) is judged at once - the window is for a cut that has not answered, never for one that has.
//
// The two numbers live here, in the module that owns the cut's checks, rather than in a caller: a second copy of
// the window is a second clock, and the panel already replays a SPAWN whose cut has not resolved.
export const SPAWN_CUT_WINDOW_MS = 6 * 60_000;
export const SPAWN_CUT_REREAD_MS = 30_000;

const atOf = (value) => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const n = Date.parse(String(value ?? ""));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Whether a line written at `at` is still inside the window a cut is known to take.
 *
 * A line with no clock answers false: a record the panel cannot date is judged at once, never held open on a guess.
 * @param {string|number} at the line's own timestamp
 * @param {number} now the clock the caller judges at
 * @param {number} windowMs how long a cut may take (the compiled window by default)
 * @returns {boolean}
 */
export function spawnCutWindowOpen(at = 0, now = 0, windowMs = SPAWN_CUT_WINDOW_MS) {
  const since = atOf(at);
  const clock = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const span = Number(windowMs) > 0 ? Number(windowMs) : SPAWN_CUT_WINDOW_MS;
  if (!since) return false;
  return clock - since < span;
}

/**
 * THE RUN A SPAWN LINE'S CUT MADE, from the job store alone - four places, strongest first, so a store that is
 * still filling up answers as soon as ANY of the linkage the cut writes exists:
 *
 *   1. the TURN that wrote the line, stamped on the job's `origin.turnId` at the cut - exact, and independent of
 *      any tree path or row;
 *   2. the ROW, `queueRow`, written by lib/jobs/job-record.js in the same write that creates the job and before the
 *      run is posted - so a job whose tree is not registered yet still answers for its row (queue row 926's window);
 *   3. the ROW'S OWN RECORD (queue row 1369): the tree the panel ASSIGNED it (`row.worktree`), and each thread it
 *      has carried (`row.thread`, `row.threads`). That is what the cut writes when it cuts, so a line answering a
 *      row is never judged on the AS phrase alone - the phrase names a directory prefix, the row names the tree;
 *   4. the TREE the line named (`SPAWN IN`), or the PHRASE inside the cut tree's path;
 *   5. a SPAWN line in the run's own prompt that carries the row, read through the grammar and never by a number in
 *      prose (`spawnLineRowIds`, the sweep exemption).
 *
 * `since` is the line's own clock: a job that started before it (less a two-second grace for clock skew) is not this
 * line's job, and `exclude` (the entry's baseline job ids) keeps a job that existed before the turn out of the answer.
 * Pure: summaries in, one summary or null out.
 * @returns {object|null}
 */
export function cutRunOfSpawn({ jobs = [], turn = null, tree = "", phrase = "", rowId = null, rowTree = "", rowThreads = null, since = 0, exclude = null } = {}) {
  const list = (Array.isArray(jobs) ? jobs : []).filter((j) => j && j.id);
  if (!list.length) return null;
  const skip = exclude instanceof Set ? exclude : new Set((Array.isArray(exclude) ? exclude : []).map((id) => String(id)));
  const wanted = String(turn || "").trim();
  const at = normPathKey(tree);
  const owned = normPathKey(rowTree);
  const threads = new Set((Array.isArray(rowThreads) ? rowThreads : [rowThreads]).map((t) => String(t || "").trim()).filter(Boolean));
  const word = String(phrase || "").trim().toLowerCase();
  const id = Number(rowId);
  const floor = Number(since) || 0;
  const fresh = (j) => {
    if (!j || !j.id || skip.has(String(j.id))) return false;
    const when = atOf(j.startedAt || j.createdAt || j.at || "");
    return !when || !floor || when >= floor - 2000;
  };
  const all = list.filter((j) => j && j.id && !skip.has(String(j.id)));
  const out = all.filter(fresh);
  // 1. THE TURN, and it is not put to the clock: the cut stamps the writing turn on the job's origin, and a turn id
  //    is unique. A job store restored from another clock (a test, a migrated store) still answers by its turn.
  if (wanted) {
    const byTurn = all.find((j) => String(j?.origin?.turnId || "").trim() === wanted) || null;
    if (byTurn) return byTurn;
  }
  if (Number.isFinite(id) && id > 0) {
    const byRow = out.find((j) => Number(j.queueRow) > 0 && Number(j.queueRow) === id) || null;
    if (byRow) return byRow;
  }
  // THE ROW'S OWN TREE, and then its THREADS (queue row 1369). Both are written by the panel rather than derived
  // from the slug, and both survive a store copy that lost the job: the measured 1370 line was called dropped while
  // its run worked the row's own thread.
  if (owned) {
    const byRowTree = out.find((j) => normPathKey(jobTreePath(j)) === owned) || null;
    if (byRowTree) return byRowTree;
  }
  if (threads.size) {
    const byRowThread = out.find((j) => threads.has(String(j?.thread || "").trim())) || null;
    if (byRowThread) return byRowThread;
  }
  if (at) {
    const byTree = out.find((j) => normPathKey(jobTreePath(j)) === at) || null;
    if (byTree) return byTree;
  }
  if (word) {
    const byPhrase = out.find((j) => normPathKey(jobTreePath(j)).includes(word)) || null;
    if (byPhrase) return byPhrase;
    // A cut tree is named from the phrase, so the job's branch carries it even when the path is recorded elsewhere.
    const byBranch = out.find((j) => String(j?.branch || "").trim().toLowerCase().includes(word)) || null;
    if (byBranch) return byBranch;
  }
  if (Number.isFinite(id) && id > 0) {
    const byPrompt = out.find((j) => spawnLineRowIds(j?.prompt).includes(id)) || null;
    if (byPrompt) return byPrompt;
  }
  return null;
}

// ---- WHAT THE CUT ITSELF RECORDED (queue row 1369) ---------------------------------------------------------------
//
// MEASURED ON 2026-12-21. Two [spawn-dropped] notices named SPAWN lines whose cuts had landed and merged (row 1364 by
// job b481fc78, row 1358 by job 89d2bad7), each saying the job store had been read 12 times over the cut window and
// held nothing. The store that notice read was a COPY of the board's state root, and the copy did not carry the two
// jobs - but the SAME copy's queue store carried the row each line answered, and that row carried the cut:
// `{tree: ...offPaneDrawsRows, branch: ..., runId: ..., thread: ..., at: 19:01:42Z}`, 64 seconds after the line. The
// detector asked the job store four questions and asked the row nothing.
//
// THE ROW IS THE RECORD THAT SURVIVES, because the panel writes it AT the cut (lib/assistant/queue.js `cut`) rather
// than from a run that a restart, a sandbox or a second panel can lose. So a SPAWN-family line whose row names a cut
// at or after the line is CARRIED OUT, whatever the job store says - and a row that reads `done` owes nothing, so no
// notice may ask its author to write the line again.
//
// Pure: two records in, one cut or null out. Nothing here reads a file or a clock of its own.

/** How much clock skew a cut receipt and its line may disagree by before the cut is judged another line's. */
export const LINE_CUT_GRACE_MS = 2000;

/**
 * The cut a queue ROW records for the SPAWN line that named it, or null.
 *
 * The receipt must exist, must not be a refusal (`{refused: true, reason}` is the row saying no tree was cut), and
 * must name something the panel assigned (a tree, a branch or a thread). Its clock is read when both sides carry one:
 * a cut recorded BEFORE the line cannot be that line's cut, and saying so here is what keeps a re-issue from reading
 * an earlier cut as its own.
 *
 * @param {{row?:object|null, rowId?:number|string|null, at?:string|number}} what
 * @returns {{tree:string|null, branch:string|null, thread:string|null, runId:string|null, at:string|null}|null}
 */
export function rowCutOfLine({ row = null, rowId = null, at = 0 } = {}) {
  if (!row || typeof row !== "object") return null;
  const want = Number(rowId);
  if (Number.isFinite(want) && want > 0 && Number(row.id) > 0 && Number(row.id) !== want) return null;
  const cut = row.cut;
  if (!cut || typeof cut !== "object" || cut.refused) return null;
  const tree = String(cut.tree || "").trim() || null;
  const branch = String(cut.branch || "").trim() || null;
  const thread = String(cut.thread || "").trim() || null;
  if (!tree && !branch && !thread) return null;
  const lineAt = atOf(at);
  const cutAt = atOf(cut.at);
  // A receipt the panel dated before the line is an earlier cut, not this line's. An undated receipt is accepted:
  // the panel wrote it on the row this line named, and refusing it would call a cut line dropped on a missing field.
  if (lineAt && cutAt && cutAt < lineAt - LINE_CUT_GRACE_MS) return null;
  return { tree, branch, thread, runId: String(cut.runId || "").trim() || null, at: cutAt ? new Date(cutAt).toISOString() : null };
}

/**
 * Whether a queue row is CLOSED - the word that makes any re-issue instruction a second worker on finished work.
 * `done` is the only closed state the store has (`TASK_STATES` in lib/assistant/queue.js); `ready` is a row waiting
 * to be started and `parked` one held on purpose, and neither owes a line less than an open row does.
 * @param {object|null} row
 * @returns {boolean}
 */
export function rowIsClosed(row = null) {
  return String(row?.state || "").trim().toLowerCase() === "done";
}

// ---- WHICH ROW A REFUSAL NAMED (queue row 1369) -----------------------------------------------------------------
//
// MEASURED ON 2026-12-21: three SPAWN lines were written in one turn, #1368's was refused for a kind mismatch, and
// the audit store recorded that same sentence as the reason for #1367's and #1369's lines - because the journal
// reader matched on the PROJECT NAME, which every refusal for that project carries. The refusal names its row; a
// sentence that names #1368 answers #1368 and nobody else.

/** The row ids a refusal sentence names, read as the panel writes them (`#12`, `ROW 12`, `task 12`, `row #12`). */
export function rowIdsInSentence(text = "") {
  const out = new Set();
  const s = String(text || "");
  for (const m of s.matchAll(/#(\d{1,7})\b/g)) out.add(Number(m[1]));
  for (const m of s.matchAll(/\b(?:ROW|row|task|Task)\s+#?(\d{1,7})\b/g)) out.add(Number(m[1]));
  out.delete(0);
  return [...out];
}

/**
 * Whether a refusal may be printed as THIS line's reason.
 *
 * A line that names no row puts no constraint on the sentence (a lane refusal is written for a keyless line too).
 * A line that names one accepts a refusal that names that row, or one that names no row at all (a project, a tree or
 * a provider refusal belongs to the line it was written for). It refuses a sentence that names another row: that
 * refusal is a different line's, and printing it as this line's `why` sends the author to fix the wrong thing.
 * @param {string} text the refusal sentence
 * @param {number|string|null} rowId the row the line named
 * @returns {boolean}
 */
export function refusalAnswersRow(text = "", rowId = null) {
  const id = Number(rowId);
  if (!Number.isFinite(id) || id <= 0) return true;
  const named = rowIdsInSentence(text);
  return named.length === 0 || named.includes(id);
}

// ---- WHAT REFUSED THE RUN (queue row 1295) -----------------------------------------------------------------------
//
// A run the provider refuses at 402 is not a dropped SPAWN line and not a cut that found nothing: the cut worked,
// the tree was made, the run started and the model call was refused. The audit that reads the store back used to
// answer "no job exists for the <project> this line cut" for exactly that shape, because the job it was looking for
// was either filtered out by its own clock or simply not linked to the line. So the cut's checks answer a second
// question - was this line's run REFUSED? - and the audit reads it before it calls anything missing.
//
// The refusal itself is classified once, on the job record (lib/jobs.js `runRefusalOf`), and reaches here through
// the summary's `refusal` field. Nothing in this module re-derives it from prose: a second reader of the same
// sentence is a second opinion about what refused a run.

/** The sentence a refused run is reported with, from the job's own record, or null. Pure. */
export function refusalSentenceOf(job = {}) {
  const sentence = String(job?.refusal?.sentence || "").trim();
  if (sentence) return sentence;
  // A job record read from an older store carries the fields and not the reading: the classifier still answers.
  const by = String(job?.refusal?.by || "").trim();
  return by ? String(job?.error || "").trim() || null : null;
}

/**
 * The run REFUSED for a SPAWN line, from the job store alone, or null.
 *
 * Deliberately NOT `cutRunOfSpawn` with a flag: a refused run answers for the line even when it was in the turn's
 * baseline (a job that existed when the turn began is still the run this line's row was on). What it may NOT do is
 * answer with a refusal from a DIFFERENT shift (queue row 1369): a run that ended long before the line was written
 * is history, and replaying its sentence as the line's own `why` is how an old refusal reads as tonight's. The turn
 * match is exact and needs no clock; the other four matches are bounded by `since` less the cut window, which is the
 * span a row's own sweep may have started its run inside. Strength order is the cut's own: turn, row, tree, phrase,
 * branch.
 * @returns {object|null} the job summary carrying a refusal
 */
export function refusedRunOfSpawn({ jobs = [], turn = null, tree = "", phrase = "", rowId = null, since = 0 } = {}) {
  const list = (Array.isArray(jobs) ? jobs : []).filter((j) => j && j.id && String(refusalSentenceOf(j) || "").trim());
  if (!list.length) return null;
  const wanted = String(turn || "").trim();
  const at = normPathKey(tree);
  const word = String(phrase || "").trim().toLowerCase();
  const id = Number(rowId);
  const floor = Number(since) || 0;
  // A refusal the store cannot date is kept: absence of evidence is not a replay, and hiding a 402 would be the
  // mistake this lookup exists to prevent.
  const near = (j) => {
    const when = atOf(j.endedAt || j.refusal?.at || j.startedAt || j.createdAt || "");
    return !when || !floor || when >= floor - SPAWN_CUT_WINDOW_MS;
  };
  const recent = list.filter(near);
  if (wanted) {
    const byTurn = list.find((j) => String(j?.origin?.turnId || "").trim() === wanted) || null;
    if (byTurn) return byTurn;
  }
  if (Number.isFinite(id) && id > 0) {
    const byRow = recent.find((j) => Number(j.queueRow) > 0 && Number(j.queueRow) === id) || null;
    if (byRow) return byRow;
  }
  if (at) {
    const byTree = recent.find((j) => normPathKey(jobTreePath(j)) === at) || null;
    if (byTree) return byTree;
  }
  if (word) {
    const byPhrase = recent.find((j) => normPathKey(jobTreePath(j)).includes(word)) || null;
    if (byPhrase) return byPhrase;
    const byBranch = recent.find((j) => String(j?.branch || "").trim().toLowerCase().includes(word)) || null;
    if (byBranch) return byBranch;
  }
  return null;
}
