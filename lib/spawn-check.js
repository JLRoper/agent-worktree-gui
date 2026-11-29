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
//         lib/spawn-reuse.js) - but it is reported, because a worker put into a tree nobody has landed is how two
//         SPAWNs ended up editing the same unlanded work.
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
// dead branch. `treeFitnessRefusal` is that answer: a DIRTY working tree, or a base that main has left far behind,
// refuses the cut BY NAME and says what would fix it. `jobs.create` calls it for a named existing tree (SPAWN IN),
// and `lib/spawn-reuse.js` skips such a tree instead of recommending it, so a plain SPAWN cuts fresh.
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
// A ROW'S LIVE RUN IS NOT ONLY ITS STORED THREAD (queue row 771). The row check looked for a live job on
// `currentThread(task)` alone, so a row whose stored thread pointed at a dead run read idle while a live run worked
// that same row under another thread or run id, and a SPAWN cut a duplicate landing tree. `liveRunOfRow` is the
// lookup the row check uses now: the run the row NAMES first, then a live job on any of the row's threads, then a
// live job whose prompt carries the row id OR the row's title slug. A refusal that fires says which check it was
// (`row check fired: matched via ...`), so a reader can tell it from the thread and tree checks whose sentences say
// "that thread" and "the worktree".
import { isLiveJobStatus } from "./live-status.js";
import { intersectingFiles, normQueueFile } from "./queue-files.js";
import { treeSlug } from "./tree-slug.js";

export const CHECK_ROW = "row";
export const CHECK_HOLD = "hold";
export const CHECK_WORK = "work";
export const CHECK_LANE = "lane";
export const CHECK_TREE = "tree";

// The three places the ROW check can find its live run, named the way the row detail names them: the row's own
// stored run, a thread the row has carried, or a live job in another tree whose prompt carries the row. The
// sentence says "row check fired" beside one of these, so the row check cannot be mistaken for the thread check
// ("that thread already has a live run") or the tree check ("the worktree ... already has a live run").
const ROW_CHECK_VIA = {
  row: "the row's stored run",
  thread: "a thread the row has carried",
  tree: "a live job in another tree whose prompt names this row",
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

/**
 * The row a SPAWN names, refused in the line's own terms. `thread` and `live` are what the caller found on the
 * row's current thread (the live job, or null); `otherName` is the assistant whose queue holds the id when this
 * one does not, which is a different mistake from a typo and is worth naming. `via` is the evidence the lookup
 * found the run through (`row`, `thread` or `tree`), and it is named in the sentence as well as carried on the
 * answer so a reader can tell the row check from the thread and tree checks.
 * @returns {{check:string, code:string, reason:string, remedy:string, via?:string}|null}
 */
export function rowRefusal({ tasks = [], taskId, assistantName = "", otherName = null, thread = null, live = null, via = null } = {}) {
  const id = Number(taskId);
  if (!Number.isFinite(id) || id <= 0) return null;
  const task = (Array.isArray(tasks) ? tasks : []).find((t) => Number(t.id) === id) || null;
  if (!task) {
    if (otherName) {
      return {
        check: CHECK_ROW,
        code: "task-foreign",
        reason: `task #${id} is in ${otherName}'s queue, not ${assistantName}'s - an id names a row in the queue of the assistant carrying the line out`,
        remedy: `write the SPAWN on ${otherName}'s thread, or move the row over first (queue action reassign to ${assistantName})`,
      };
    }
    return {
      check: CHECK_ROW,
      code: "task-missing",
      reason: `no task #${id} in ${assistantName}'s queue - a SPAWN can only link a row that exists there`,
      remedy: `file the row first (queue action add), or write the SPAWN without #${id} if it is meant to stand alone`,
    };
  }
  if (task.state === "done") {
    return {
      check: CHECK_ROW,
      code: "task-done",
      reason: `task #${id} is done (${plain(task.title, 60)}) - a finished task is not started again`,
      remedy: `requeue it first (queue action state queued with a reason) if the work really has to run again`,
    };
  }
  if (task.state === "parked") {
    return {
      check: CHECK_ROW,
      code: "task-parked",
      reason: `task #${id} is parked${task.reason ? ` (${plain(task.reason, 100)})` : ""} - a park is a hold, and a SPAWN is not the thing that releases it`,
      remedy: `unpark it first: queue action state queued with a reason, then write the SPAWN`,
    };
  }
  if (live) {
    const matched = via ? ROW_CHECK_VIA[via] || null : null;
    return {
      check: CHECK_ROW,
      code: "task-live",
      ...(via ? { via } : {}),
      reason: `task #${id} already has a live run (job ${live.id} on thread ${thread}, ${live.status}) - a second dispatch would put two workers on the same files${matched ? ` (row check fired: matched via ${matched})` : ""}`,
      remedy: `wait for job ${live.id} on thread ${thread} to end, or steer it`,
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

// Whether a prompt NAMES this row. Two links count:
//
//   * the row ID in the forms a SPAWN actually writes - `#771`, `row 771`, `row #771`, `task 771` and the tree name
//     `row-771-...` - because a bare `771` in a prompt is as likely to be a line count, a version or another row's
//     number. A trailing digit is never part of the id (`#7712` is not row 771);
//   * the row's TITLE SLUG (`lib/tree-slug.js`), the hyphenated name a tree is cut under when the prompt's first
//     sentence is the row's title. It is normalised the same way in the prompt, so `carry the export to the far dock`
//     and `carry-the-export-to-the-far-dock` both name this row. A one-word slug is too weak a link to refuse on.
//
// A text match is the weakest evidence the row check has, so it can only ADD a refusal: a prompt that names another
// row's id, or none, still leaves the SPAWN free.
const promptNamesRow = (prompt, task) => {
  const text = String(prompt ?? "");
  if (!text) return false;
  const n = String(task?.id ?? "");
  if (/^\d+$/.test(n) && new RegExp(`(?:^|[^0-9])#${n}(?![0-9])|\\b(?:row|task|spawn)[-_ ]#?${n}(?![0-9])`, "i").test(text)) return true;
  const slug = treeSlug(task?.title ?? "");
  if (slug === "agent" || slug.length < 8 || !slug.includes("-")) return false;
  const flat = String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `-${flat}-`.includes(`-${slug}-`);
};

/**
 * The run carrying a row NOW, found the way the queue's own `runLiveness` derivation looks for it rather than from
 * the row's stored thread alone. In order:
 *
 *   1. the run the row NAMES (`runId`, matched by the gateway's run id or the panel's job id) while it is live;
 *   2. a live job on ANY of the row's threads: `threads[]` holds every agent that has carried the row, and an older
 *      link can still be the one working while the newest link's run has ended;
 *   3. a live job whose PROMPT carries the row id OR the row's title slug: the re-issued run that was cut without a
 *      link back to the row, the case that let a SPAWN cut a duplicate tree for #764 while job cd9fc511 worked it
 *      elsewhere.
 *
 * The order is the evidence order: a named run that is live is the answer, and a prompt match is the weakest link
 * because it is text. `by` says which of the three answered (`run`, `thread`, `prompt`) and `via` names the same
 * evidence as one of the row detail's three places (`row`, `thread`, `tree`) for the refusal sentence.
 * `null` means no live run names this row in the job store, which is what lets the row start.
 *
 * Pure: a row and job summaries in, one answer out. `isLive` defaults to the panel's live-status vocabulary plus a
 * job parked on an approval, which is the predicate every caller in the panel already passes.
 * @returns {{by:string, via:string, job:object, thread:string|null, status:string|null, runId:string|null}|null}
 */
export function liveRunOfRow({ task = null, jobs = [], isLive = null } = {}) {
  if (!task) return null;
  const list = (Array.isArray(jobs) ? jobs : []).filter(Boolean);
  if (!list.length) return null;
  const live =
    typeof isLive === "function" ? isLive : (j) => Boolean(j) && (isLiveJobStatus(j.status) || Boolean(j.approval));
  const VIA = { run: "row", thread: "thread", prompt: "tree" };
  const hit = (job, by) => ({
    by,
    via: VIA[by],
    job,
    thread: String(job?.thread ?? "").trim() || null,
    status: String(job?.status ?? "").trim().toLowerCase() || null,
    runId: String(job?.runId ?? "").trim() || null,
  });
  // 1. The run the row names, while the store still says it is going.
  const named = String(task.runId ?? "").trim();
  if (named) {
    const run = list.find((j) => String(j.runId || "") === named || String(j.id || "") === named) || null;
    if (run && live(run)) return hit(run, "run");
  }
  // 2. A live job on any thread that has carried the row.
  const threads = rowThreads(task);
  if (threads.length) {
    const onThread = list.find((j) => live(j) && threads.includes(String(j.thread || "").trim())) || null;
    if (onThread) return hit(onThread, "thread");
  }
  // 3. A live job whose prompt carries this row's id or title slug.
  const id = Number(task.id);
  if (Number.isFinite(id) && id > 0) {
    const byPrompt = list.find((j) => live(j) && promptNamesRow(j.prompt, task)) || null;
    if (byPrompt) return hit(byPrompt, "prompt");
  }
  return null;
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
 * The rows a LIVE job is working, whose files this row also claims. `liveness(row)` answers `{live, thread, jobId,
 * status}` for another row; the caller supplies it because the queue reads liveness from its run record and the cut
 * reads it from the job store, and both feed the ONE predicate below rather than judging the overlap themselves.
 *
 * A row is a candidate only while it reads `running`: a queued or parked row claims a file it is not yet in, and the
 * conflict the digest prints is about the run that is in it. A row whose run has ended is not a holder either, which
 * is the half that lets the row start once the holder settles.
 * @returns {Array<{id:number, title:string|null, thread:string|null, jobId:string|null, status:string|null, files:string[]}>}
 */
export function liveRowHolders({ task = null, rows = [], liveness = null } = {}) {
  const files = Array.isArray(task?.files) ? task.files : [];
  if (!files.length) return [];
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.state !== "running" || Number(row.id) === Number(task.id)) continue;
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
      status: String(live.status || "").trim() || null,
      files: shared,
    });
  }
  return out.sort((a, b) => Number(a.id) - Number(b.id));
}

/** The run a holder is on, said the same way in the digest and in the cut. */
const holderRun = (holder) => {
  const job = String(holder?.jobId || "").trim();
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

/** Whether a recorded exception covers one shared file for one holder. `holder` null on the exception means any. */
const allowCovers = (allows, holder, file) =>
  (Array.isArray(allows) ? allows : []).find(
    (a) =>
      a &&
      String(a.by || "").trim() &&
      String(a.file || "").trim() &&
      intersectingFiles([a.file], [file]).length &&
      (a.holder === null || a.holder === undefined || Number(a.holder) === Number(holder.id)),
  ) || null;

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
 * One exception covers one holder and one file. An exception for #286 does not license an overlap with #290, and one
 * for public/style.css does not license lib/assistant.js: that is what makes the record a decision rather than a
 * blanket waiver.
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

/**
 * The tree holds work of its own. Not a refusal: the cut allows it and may reuse the tree deliberately. It is
 * reported so the author knows what a worker would be standing in before the line is written, and it names the
 * branch and how many commits, which is the only way to say which work has to land first.
 * @returns {{check:string, code:string, reason:string, remedy:string}|null}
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
      ? `land ${branch || "that branch"} first, or name a free tree - a worker started here would edit work nobody has landed`
      : `commit or discard those files first, or name a free tree - a worker started here would edit work nobody has landed`;
  return {
    check: CHECK_WORK,
    code: "tree-unlanded",
    reason: `the tree ${treeLabel(path)} still holds work of its own: ${parts.join(", and ")}`,
    remedy: fix,
  };
}

/**
 * The tree a NEW worker would start in, refused by name when it is not fit for one.
 *
 * Two facts refuse it, both measured at the cut (lib/jobs.js `treeFitness`) rather than guessed from a board card:
 *
 *   dirty   `git status --porcelain` is not empty. The worker's first `git add -A` would sweep up files nobody
 *           committed - the measured case is three modified PNGs left in a tree for weeks.
 *   behind  how many commits the project's main has that the tree's HEAD does not. A tree cut this morning is a few
 *           behind and that is normal; one nobody has touched since a previous week is thousands behind, and a
 *           worker there commits onto a branch main left long ago.
 *
 * `ahead` does not refuse - the cut allows a tree with unlanded work, and the reuse rule may pick one on purpose -
 * but when the refusal is already happening it is QUOTED, because "1 uncommitted file" is not the whole picture of
 * a tree that also carries seventy commits nobody has landed. The number comes from the same measurement.
 *
 * `null` means it may start. The two codes are separate so the journal, the card and a test can tell "commit or
 * discard" from "cut fresh".
 * @returns {{check:string, code:string, reason:string, remedy:string}|null}
 */
export function treeFitnessRefusal({ path = "", branch = null, dirty = 0, behind = null, ahead = null, main = "main", mainRef = null } = {}) {
  const files = Number(dirty) || 0;
  const lag = Number(behind);
  const landed = Number(ahead);
  const stale = Number.isFinite(lag) && lag > TRIVIAL_BEHIND;
  if (files <= 0 && !stale) return null;
  const base = String(mainRef || main || "main").trim() || "main";
  const what = [];
  if (files > 0) what.push(`${files} uncommitted file${files === 1 ? "" : "s"} (nobody has committed them, and a worker's first add would sweep them up)`);
  if (Number.isFinite(landed) && landed > 0) what.push(`its branch ${branch || "(unnamed)"} carries ${commitsOf(landed)} that ${base} does not have`);
  if (stale) what.push(`it trails ${base} by ${lag.toLocaleString("en-US")} commits`);
  const remedy = files > 0 && stale
    ? `commit or discard those files, then cut a FRESH tree from current ${base} (write the SPAWN without IN)`
    : files > 0
      ? `commit or discard those files, or cut a FRESH tree from current ${base} (write the SPAWN without IN)`
      : `cut a FRESH tree from current ${base} (write the SPAWN without IN), or land the branch and cut from it`;
  return {
    check: CHECK_TREE,
    code: files > 0 ? "tree_dirty" : "tree_stale",
    reason: `the worktree ${treeLabel(path)} cannot take a new worker: ${what.join(", and ")}`,
    remedy,
  };
}
