// WHICH QUEUE ROWS STILL NAME A TREE, and which rows only remember one.
//
// The reader's report of 2026-12-04: manually deleted worktrees and branches keep showing as live in the panel. Measured
// on that day: 548 queue rows carry a `worktree`, and 257 of those paths are not on disk any more (assistant-1 85,
// assistant-2 28, assistant-3 144; 252 done and 5 parked, and none of them holding a live job). Nothing in the sweep
// ever looked: `settleTasks` judges runs and verdicts, and a DONE row's binding is not a run, so it survived for good.
//
// THE RULE, and it is deliberately narrow:
//
//   a row whose `worktree` directory is GONE loses that binding  ->  `worktree: null`
//   the old path stays in the row's `reason`, and in the row's own TREE WALK (`trees[]`, lib/row-trees.js), so the
//       record survives the cleanup as prose AND as a field a reader can ask about
//   a row with a LIVE job is skipped, whatever its state - by thread, by run id, and by cwd
//   a row whose tree still exists is not touched at all (not even its other fields)
//
// WHY THE WALK IS WRITTEN HERE, and why it is not a second binding. `worktree` means "the tree this row is IN", and a
// directory that is gone is not that - which is the reader's report this module answers. But "which tree did this row
// RUN in" is a different question, and the row's walk is where row-trees.js keeps it. A row cut before the walk existed
// had nothing in it, so the prune was the last place that knew the path and it threw it away: eight landed rows then
// read as rows that "name no tree" and jammed their wave (rows 1590, 1591, 1681, 1691, 1713, 1723, 1731, 1742). The
// walk is history and is never read as a live binding, so writing it here costs nothing and keeps the one fact.
//
// WHY THE LIVE-JOB SKIP IS THREE TESTS AND NOT ONE. A row names its run (`runId`), its agents (`threads[]`, the legacy
// `thread`) and the tree it worked in (`worktree`); a live job can be found by any of the three, and one that matches
// only the cwd is a run whose thread the queue has already forgotten. The panel must never edit a row under a run it
// cannot see, so any of the three matching is enough to leave the row alone; a later sweep with the job gone collects
// it.
//
// WHAT THIS NEVER DOES: it never deletes a directory, a branch or a tree, and it never touches the BOARD's rows. It
// clears a stale reference in a JSON file, keeps the path in prose, and nothing else. The tree itself is the reader's
// (or another agent's) to remove, and `lib/scheduler-passes.js reconcile` remains the only thing that drops a row.
//
// The loop in `pruneDeadTreeBindings` is pure: the directory question and the liveness question are both handed in, so
// a test drives a fixture queue without a filesystem or a job store.
import { statSync } from "node:fs";

import { noteTree } from "./row-trees.js";

// The row's reason is capped at the queue model's TASK_REASON_MAX (600, lib/assistant/queue.js). Read here as a
// number so this module stays independent of the queue model; a test pins the two equal.
export const PRUNE_REASON_MAX = 600;

/** The sentence a pruned row carries: the old path first, the moment second, the row's own old reason after. */
export function pruneReasonFor(path, { at = null, previous = "" } = {}) {
  const when = at instanceof Date && !Number.isNaN(at.getTime()) ? at.toISOString() : String(at || "").trim();
  const head = `its worktree ${String(path || "").replace(/\\/g, "/")} is gone${when ? ` (cleared ${when})` : ""}; the binding was cleared by the panel and the path kept here`;
  const tail = String(previous || "").trim();
  const line = tail ? `${head} - before that: ${tail}` : head;
  return line.length > PRUNE_REASON_MAX ? `${line.slice(0, PRUNE_REASON_MAX - 1)}…` : line;
}

/** Is this path a directory on disk right now? Never throws: a missing path, a file and a permission error are all no. */
export function treeDirectoryExists(path) {
  const p = String(path || "").trim();
  if (!p) return false;
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

const normPath = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// The branch recorded for a path, from the row's walk or from its cut. The prune is not a git reader, so an unrecorded
// branch stays null rather than being guessed from the directory's name.
const branchOf = (task, path) => {
  const wanted = normPath(path);
  const walked = [...(Array.isArray(task?.trees) ? task.trees : [])].reverse().find((entry) => entry && normPath(entry.path) === wanted);
  const cut = task?.cut && normPath(task.cut.tree) === wanted ? task.cut.branch : "";
  return String((walked && walked.branch) || cut || "").trim() || null;
};

const threadsOf = (task) => {
  const list = Array.isArray(task?.threads) ? task.threads : [];
  const out = list.filter(Boolean).map(String);
  if (task?.thread && !out.includes(String(task.thread))) out.push(String(task.thread));
  return out;
};

/**
 * Does a job record name this row, or this row's tree, and is that job still going?
 *
 * `jobs` is the job store's list (each `{ id, runId, thread, cwd, status }`); `isLive(thread)` is the caller's own
 * liveness reading, because a thread's liveness is the store's answer and this module must not re-derive it. A job
 * counts as live when its status is `running` or `starting` - the two words every reader of the store treats as
 * "the run is going" (lib/jobs.js, lib/assistant/queue-hold.js `runLiveness`).
 */
export function liveJobForTask(task, { isLive = () => false, jobs = null } = {}) {
  const tree = normPath(task?.worktree);
  const ids = new Set();
  for (const value of [task?.runId, task?.cut?.runId]) if (value) ids.add(String(value).trim());
  const threads = threadsOf(task);
  for (const thread of threads) {
    if (isLive(thread)) return { how: "thread", thread, id: null };
  }
  if (!Array.isArray(jobs)) return null;
  const live = jobs.filter((job) => job && ["running", "starting"].includes(String(job.status || "").toLowerCase()));
  for (const job of live) {
    for (const value of [job.id, job.runId]) {
      if (value && ids.has(String(value).trim())) return { how: "run", id: String(job.id || job.runId), thread: job.thread || null };
    }
    if (tree && normPath(job.cwd) === tree) return { how: "cwd", id: String(job.id || job.runId || ""), thread: job.thread || null };
    if (tree && normPath(job.worktreePath) === tree) return { how: "cwd", id: String(job.id || job.runId || ""), thread: job.thread || null };
  }
  return null;
}

/**
 * THE PRUNE, one queue at a time.
 *
 * @param tasks   the queue's rows, already read (and settled) by the caller
 * @param treeExists   `(path) => boolean`; the caller usually memoises it for a whole pass
 * @param isLive       `(thread) => boolean` from the job store
 * @param jobs         the job store's list, for the run id and cwd halves of the liveness test
 * @param at           the clock the cleared sentence carries
 * @returns `{ tasks, dropped }` - a NEW list (the input is never edited), and one record per row whose binding went:
 *          `{ id, title, state, path, how }`, where `how` is the reading that cleared it ("gone") or the live reading
 *          that made the function skip it is absent by construction (a skipped row is not in `dropped`).
 */
export function pruneDeadTreeBindings(tasks, { treeExists = treeDirectoryExists, isLive = () => false, jobs = null, at = new Date() } = {}) {
  const list = Array.isArray(tasks) ? tasks : [];
  const dropped = [];
  const out = list.map((task) => {
    const path = String(task?.worktree || "").trim();
    if (!path) return task;
    if (treeExists(path)) return task;
    // A row under a live job keeps everything it has: the run is the truth while it lasts, and a later pass collects
    // the row when the job has finished. `how` is carried out so the journal line can say why a row was skipped.
    if (liveJobForTask(task, { isLive, jobs })) return task;
    // THE PATH GOES INTO THE WALK, not only into the sentence. A row cut before `trees[]` existed has an empty walk, and
    // this is the last moment the panel knows where the work happened - see the note above. `noteTree` appends nothing
    // when the walk's newest entry already names the path (which is every row that carries the cut), so a second sweep
    // writes the same file it wrote the first time.
    const walked = noteTree(task.trees, { path, branch: branchOf(task, path), kind: task.cut && task.cut.kind, reason: "the directory is gone; the path is kept in the row's walk", at }, { currentPath: "" });
    const known = Array.isArray(task.trees) ? task.trees.length : 0;
    const next = {
      ...task,
      worktree: null,
      reason: pruneReasonFor(path, { at, previous: task.reason }),
      ...(Array.isArray(walked) && walked.length > known ? { trees: walked } : {}),
    };
    dropped.push({ id: Number(task.id), title: String(task.title || ""), state: String(task.state || ""), path });
    return next;
  });
  return { tasks: out, dropped };
}

/**
 * The FILE half, for a caller that owns one queue (a test, a route, a one-off repair): read, prune, write only when
 * something changed, and answer what went. The sweep does NOT use this - it writes the same rows its settle just
 * judged in one write (lib/assistant/queue-ops.js) - but the rule is the same function, so the two cannot disagree.
 *
 * @param file   the queue.json path
 * @param read   `(file) => { found, tasks, nextId }` (lib/assistant/queue.js `readQueueFile`)
 * @param write  `(file, tasks, nextId) => void` (the same module's `writeQueueFile`)
 */
export function pruneQueueFile(file, { read, write, treeExists = treeDirectoryExists, isLive = () => false, jobs = null, at = new Date() } = {}) {
  const out = read(file);
  if (!out || !out.found) return { file, found: false, dropped: [], tasks: [], written: false };
  const pruned = pruneDeadTreeBindings(out.tasks, { treeExists, isLive, jobs, at });
  if (!pruned.dropped.length) return { file, found: true, dropped: [], tasks: pruned.tasks, written: false };
  write(file, pruned.tasks, out.nextId);
  return { file, found: true, dropped: pruned.dropped, tasks: pruned.tasks, written: true };
}
