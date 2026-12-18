// EVERY ATTEMPT A CUT MADE ON A ROW, written beside `threads` and read as ONE list.
//
// A row used to learn about a run through three fields that each knew half of it: `threads` (which agents carried
// it), `threadTrees` (where each of those worked) and `threadRuns` (which run each was linked for). A KEYLESS cut
// wrote NONE of them - it started a run, stamped a `cut` receipt and left the row reading queued - and every reader
// that judged the row by its thread list then drew the dead attempt, or no agent at all, while the live worker ran
// (queue row 1201: rows 1201 and 1202 both live on the card and both drawn NOT-RUNNING).
//
// So there is ONE model now. An ATTEMPT is the record of one cut that started a run:
//
//   { thread, tree, branch, runId, at, via }
//
//   thread  the worker thread the run is on - the row's identity for the attempt;
//   tree    the directory it runs in (the cut's tree, or the SPAWN IN target);
//   branch  the branch the cut made, when the cut named one;
//   runId   the GATEWAY's run id (or the panel's job id when the gateway gave none) - the id the row's verdict is
//           read from;
//   at      when the attempt started, so the card can fold older ones in order;
//   via     how the row was NAMED on the line: `task` (a leading task id), `row` (a `ROW <id>` token), `prose` (the
//           brief names exactly one row) or `in` (a SPAWN IN). Absent on an attempt derived from a receipt.
//
// `runAttempts` is the stored list, newest LAST - the same direction as `trees`, so a cap keeps the newest entries
// and a reader that reverses it draws the live run first. `noteAttempt` is the only writer (lib/assistant/queue.js
// `linkTaskRun`, in the same queue write that links the thread and the run), and `attemptsFor` is the only reader: it
// merges the stored list with what the older fields can still prove - a `cut` receipt whose thread the list never
// carried is the attempt a keyless cut made before this field existed - and annotates each entry with the run's
// status from the job store.
//
// The rules live here rather than in the queue schema because TWO callers read them: the schema (`pickTask` /
// `linkTaskRun`) and the card's read model (lib/assistant/queue-read.js). A pure module has no direction to break.
//
// READ ORDER IS THE POINT. `presentAttempts` puts the LIVE attempt first and marks every earlier one `folded`, so
// the card has one line to draw for the run that is going and a fold for the record behind it instead of a stack of
// dead agents. A row whose named run is live always presents that run's attempt first, whatever order the list was
// written in.
import { isLiveJobStatus } from "./live-status.js";

// Bounded like the other row fields: a row that was cut more times than this keeps the newest attempts, which are
// the ones the card and a reconciliation ask about first.
export const TASK_ATTEMPTS_MAX = 20;
export const ATTEMPT_THREAD_MAX = 200;
export const ATTEMPT_PATH_MAX = 400;
export const ATTEMPT_BRANCH_MAX = 200;
export const ATTEMPT_VIA_MAX = 20;

const clip = (value, cap) => {
  const text = String(value ?? "");
  return text.length > cap ? text.slice(0, cap) : text;
};
const clean = (value) =>
  String(value ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .trim();
const iso = (at) => {
  const value = at instanceof Date ? at : new Date(at ?? Date.now());
  return Number.isFinite(value.getTime()) ? value.toISOString() : new Date().toISOString();
};

/**
 * One attempt, normalised. `thread` is the only required fact - an attempt nobody can put on a thread is not one -
 * and every other field is null when nothing recorded it, which is a different answer from an empty string. A tree
 * that is not a plausible path length is dropped rather than clipped: a clipped path names a directory that does not
 * exist.
 * @returns {{thread:string, tree:string|null, branch:string|null, runId:string|null, at:string|null, via:string|null}|null}
 */
export function normAttemptEntry(raw) {
  const entry = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  if (!entry) return null;
  const thread = clip(String(entry.thread ?? "").trim(), ATTEMPT_THREAD_MAX);
  if (!thread) return null;
  const tree = clean(entry.tree);
  const branch = String(entry.branch ?? "").trim();
  const runId = String(entry.runId ?? "").trim();
  const via = String(entry.via ?? "").trim();
  return {
    thread,
    tree: tree && tree.length <= ATTEMPT_PATH_MAX ? tree : null,
    branch: branch ? clip(branch, ATTEMPT_BRANCH_MAX) : null,
    runId: runId ? clip(runId, ATTEMPT_THREAD_MAX) : null,
    at: entry.at && Number.isFinite(Date.parse(String(entry.at))) ? new Date(String(entry.at)).toISOString() : null,
    via: via ? clip(via, ATTEMPT_VIA_MAX) : null,
  };
}

const sameAttempt = (a, b) => Boolean(a && b) && a.thread === b.thread && String(a.runId || "") === String(b.runId || "");

/**
 * The whole list, normalised, newest LAST. Absent, empty or unreadable input answers `undefined` rather than `[]`,
 * so a row written before the field existed keeps reading with no array at all and no file has to be migrated. A
 * duplicate (same thread, same run) collapses to its NEWEST spelling: the attempt happened once.
 * @returns {object[]|undefined}
 */
export function normRunAttempts(value) {
  const list = Array.isArray(value) ? value : [];
  const out = [];
  for (const raw of list) {
    const entry = normAttemptEntry(raw);
    if (!entry) continue;
    const at = out.findIndex((one) => sameAttempt(one, entry));
    if (at >= 0) {
      out[at] = { ...out[at], ...entry };
      continue;
    }
    out.push(entry);
  }
  if (!out.length) return undefined;
  return out.length > TASK_ATTEMPTS_MAX ? out.slice(-TASK_ATTEMPTS_MAX) : out;
}

/**
 * The list after one cut appended its attempt.
 *
 * A re-link of the SAME thread on the SAME run is a resume, not a second attempt: the entry is updated in place
 * (its `at`, and any fact it did not carry) and the order does not move. A second run on a thread the row already
 * carried - a failed attempt and its retry - is a NEW attempt and is appended, which is the whole reason the list is
 * keyed on the pair rather than on the thread.
 * @returns {object[]|undefined}
 */
export function noteAttempt(value, entry) {
  const list = normRunAttempts(value) || [];
  const next = normAttemptEntry(entry);
  if (!next) return list.length ? list : undefined;
  const at = list.findIndex((one) => sameAttempt(one, next));
  if (at >= 0) {
    const merged = { ...list[at] };
    for (const key of ["tree", "branch", "runId", "at", "via"]) if (next[key]) merged[key] = next[key];
    list[at] = merged;
  } else {
    list.push(next);
  }
  return list.length > TASK_ATTEMPTS_MAX ? list.slice(-TASK_ATTEMPTS_MAX) : list;
}

/**
 * The attempts a row's OLDER fields can still prove, oldest first.
 *
 * A queue file written before `runAttempts` existed still says most of it: `threads` is every agent that carried the
 * row, `threadTrees` is where each one worked, `threadRuns` is which run each was linked for, and the `cut` receipt
 * names the thread, tree, branch, run and instant of the cut that made the row's current run. The receipt is the
 * half that matters for a keyless cut: its thread was never appended to `threads`, so without it the live run is
 * invisible. A receipt whose thread the list DOES carry fills that entry's tree/branch/run instead of adding a
 * second one.
 *
 * The caller hands the pieces already normalised (`taskThreads`, `taskThreadTrees`, `taskThreadRuns`,
 * `normCutReceipt`), so this module never grows a second opinion about any of them.
 * @returns {object[]} oldest first; empty when the row records nothing
 */
export function attemptsFromRecord({ threads = [], threadTrees = {}, threadRuns = {}, cut = null } = {}) {
  const out = [];
  const byThread = new Map();
  const add = (entry) => {
    const next = normAttemptEntry(entry);
    if (!next) return null;
    const known = byThread.get(next.thread) || null;
    if (known) {
      for (const key of ["tree", "branch", "runId", "at", "via"]) if (!known[key] && next[key]) known[key] = next[key];
      return known;
    }
    out.push(next);
    byThread.set(next.thread, next);
    return next;
  };
  for (const thread of Array.isArray(threads) ? threads : []) {
    const th = String(thread ?? "").trim();
    if (!th) continue;
    const where = threadTrees && typeof threadTrees === "object" ? threadTrees[th] : null;
    add({ thread: th, tree: where?.path || null, runId: (threadRuns && typeof threadRuns === "object" && threadRuns[th]) || null });
  }
  const receipt = cut && typeof cut === "object" && cut.refused !== true ? cut : null;
  if (receipt && String(receipt.thread || "").trim()) {
    add({
      thread: String(receipt.thread).trim(),
      tree: receipt.tree || null,
      branch: receipt.branch || null,
      runId: receipt.runId || null,
      at: receipt.at || null,
    });
  }
  return out;
}

// The id a job is named by, with the same precedence lib/assistant/queue-hold.js `runIdOfJob` uses: the gateway's run
// id, or the panel's job id when the gateway gave none.
const runIdOfJob = (job) => String(job?.runId || job?.id || "").trim() || null;

// The run one attempt names, from the job store: by the id the attempt carries, then the thread's own newest record
// when the attempt names no id. null when the store holds neither.
function runForAttempt(attempt, jobs) {
  const list = Array.isArray(jobs) ? jobs : [];
  const id = String(attempt?.runId || "").trim();
  if (id) {
    const hit = list.find((job) => job && runIdOfJob(job) === id) || null;
    if (hit) return hit;
  }
  const thread = String(attempt?.thread || "").trim();
  if (!thread) return null;
  const onThread = list
    .filter((job) => job && String(job.thread || "") === thread)
    .sort((a, b) => String(a.startedAt || "").localeCompare(String(b.startedAt || "")));
  return onThread[onThread.length - 1] || null;
}

/**
 * The row's attempts, oldest first, each with the run's own status from the job store.
 *
 * The stored list is authoritative and comes first; anything the older fields prove and the list does not carry is
 * appended (a receipt-only attempt is newer than every thread the list recorded, which is how a keyless cut reads).
 * `live` is the run's status under the panel's LIVE vocabulary and nothing else - a thread with no record is not
 * live, because an absence is not a run.
 * @returns {object[]}
 */
export function attemptsFor(
  { threads = [], threadTrees = {}, threadRuns = {}, cut = null, runAttempts = undefined } = {},
  { jobs = null, isLive = isLiveJobStatus } = {},
) {
  // THE RECORD'S OWN ORDER FIRST (oldest first), because that is the order the row was carried: `threads` names the
  // agents in it, and a receipt whose thread the list never carried is the one attempt that is newer than all of them -
  // so it lands at the END, where `presentAttempts` can float a live one to the head. The stored list then fills the
  // facts its entry lacks (a tree, a branch, a run id) without ever reordering the row.
  const out = [];
  const keyOf = (one) => `${one.thread}\u0000${one.runId || ""}`;
  const find = (one) =>
    out.find((known) => keyOf(known) === keyOf(one)) || (!one.runId ? out.find((known) => known.thread === one.thread) || null : null);
  const merge = (target, source) => {
    for (const field of ["tree", "branch", "runId", "at", "via"]) if (!target[field] && source[field]) target[field] = source[field];
  };
  for (const entry of attemptsFromRecord({ threads, threadTrees, threadRuns, cut })) {
    const known = find(entry);
    if (known) merge(known, entry);
    else out.push({ ...entry });
  }
  for (const stored of normRunAttempts(runAttempts) || []) {
    const known = find(stored);
    if (known) merge(known, stored);
    else out.push({ ...stored });
  }
  const live = typeof isLive === "function" ? isLive : isLiveJobStatus;
  return out.map((attempt) => {
    const run = runForAttempt(attempt, jobs);
    const status = String(run?.status || "").trim().toLowerCase() || null;
    return { ...attempt, status, live: status ? live(status) === true : false };
  });
}

/**
 * The list as the CARD reads it: the live attempt FIRST, every earlier one after it, newest first among those, each
 * marked `folded` so a card can hide the history behind the live line.
 *
 * `runId` is the run the ROW names. When that run is the live one its attempt leads even if a later duplicate was
 * appended (a cancelled duplicate linked after a live run is the shape queue row 1189 fixed), and when the row names
 * no run the newest live attempt leads. A row with nothing live presents its newest attempt first: the record of what
 * happened last is still the one to read.
 * @returns {object[]}
 */
export function presentAttempts(attempts, { runId = null } = {}) {
  const list = (Array.isArray(attempts) ? attempts : []).filter(Boolean);
  if (!list.length) return [];
  const named = String(runId || "").trim();
  const live = list.filter((one) => one.live === true);
  const head = (named ? live.find((one) => String(one.runId || "") === named) : null) || live[live.length - 1] || null;
  const rest = list.filter((one) => one !== head).reverse();
  const ordered = head ? [head, ...rest] : [...list].reverse();
  return ordered.map((one, i) => ({ ...one, folded: i > 0 }));
}

// ---- the ORPHAN: a cut that started a run and could not name the row it belongs to ------------------------------
//
// A cut with no row is a legitimate line (a research brief for no card), so it must not be refused. But it must not
// vanish either: the run exists, the row it may have served exists, and the only way a person can reconcile them is
// a record naming the three facts that identify the run (thread, tree, run id), the ids the line named, and why none
// of them was linked. `orphanCut` is that record; the harvest writes it to the journal in the turn that cut.

/**
 * The orphan record for one cut: enough to find the run and the row later without a hand edit.
 * @returns {{tree:string|null, branch:string|null, thread:string|null, runId:string|null, ids:number[], why:string, at:string}}
 */
export function orphanCut({ job = null, ids = [], why = "", at = new Date() } = {}) {
  const list = (Array.isArray(ids) ? ids : []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
  return {
    tree: clean(job?.worktreePath || job?.ownerPath || job?.cwd) || null,
    branch: String(job?.branch ?? "").trim() || null,
    thread: String(job?.thread ?? "").trim() || null,
    runId: runIdOfJob(job),
    ids: [...new Set(list)],
    why: String(why ?? "").replace(/\s+/g, " ").trim().slice(0, 400) || "the cut named no row",
    at: iso(at),
  };
}

/**
 * The journal sentence an orphan is written with: what started, where, and why it carries no row.
 * @returns {string}
 */
export function orphanCutLine(record = {}) {
  const where = String(record.tree || "").trim();
  const thread = String(record.thread || "").trim();
  const run = String(record.runId || "").trim();
  const ids = (Array.isArray(record.ids) ? record.ids : []).map((id) => `#${id}`);
  const named = ids.length ? (ids.length === 1 ? ids[0] : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`) : "";
  return `a run started${thread ? ` on thread ${thread}` : ""}${where ? ` in ${where}` : ""}${run ? ` (run ${run})` : ""} and carries no queue row: ${record.why || "the cut named no row"}${named ? ` - the line named ${named}` : ""}`;
}
