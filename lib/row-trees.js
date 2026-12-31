// EVERY TREE A QUEUE ROW PASSED THROUGH, written beside `worktree`.
//
// A row used to name ONE tree, `worktree`, and a later link moved it: a pipeline stage's run is cut in its own tree,
// and the moment the row moved the tree before it was gone. `threadTrees` closed half of that (which agent ran where),
// but it is keyed by THREAD, so a row re-linked on the same thread, or a tree a worker never got, had no record at
// all. The reader's model (2026-12-04) is a task holding SEVERAL worktrees over its life, so the history is its own
// field:
//
//   `trees`   [{ path, branch, kind, reason, at }], newest LAST. An entry is appended when the row's worktree MOVES
//             to a path it does not already record as current (the cut and every re-link go through
//             lib/assistant/queue.js `linkTaskRun`), and once more when the row CLOSES, with the sha the landing was
//             proved at as its reason (lib/assistant/queue-read.js `settleTasks`). A re-link in the same tree writes
//             nothing, so a row cannot grow a second entry for the tree it is already in.
//
// `worktree` stays the CURRENT tree, so every reader written before this field existed keeps working, and a queue file
// written before it reads with no `trees` array at all: absent means "nobody recorded a walk", never "no tree".
//
// The rules live here rather than in the queue schema because TWO writers read them - `linkTaskRun` (the cut) and the
// settle (the landing) - and lib/assistant/queue-read.js cannot import lib/assistant/queue.js (that file imports the
// read model back for `clip` and `nowIso`). A pure module has no such direction.
import { BRANCH_KINDS } from "./branch-kind.js";

// Bounded like the other row fields: a row that walked through more trees than this keeps the newest ones, which are
// the ones a later reuse decision asks about first.
export const TASK_TREES_MAX = 20;
export const TREE_BRANCH_MAX = 200;
export const TREE_REASON_MAX = 200;
export const TREE_PATH_MAX = 400;

const clean = (value) =>
  String(value ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .trim();
const normPath = (value) => clean(value).toLowerCase();
const samePath = (a, b) => {
  const left = normPath(a);
  const right = normPath(b);
  return Boolean(left) && left === right;
};
const oneLine = (value, cap) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, cap);
const iso = (at) => {
  const value = at instanceof Date ? at : new Date(at ?? Date.now());
  return Number.isFinite(value.getTime()) ? value.toISOString() : new Date().toISOString();
};

/**
 * One passage, normalised. `path` is the only required fact - an entry with no directory is not a place the row went,
 * and it is dropped rather than kept as a placeholder. `branch` and `kind` are null when nothing recorded them, which
 * is a different answer from an empty string (a tree whose branch nobody wrote down has no branch, not a blank one).
 * @returns {{path:string, branch:string|null, kind:string|null, reason:string, at:string|null}|null}
 */
export function normTreeEntry(raw) {
  const entry = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  if (!entry) return null;
  const path = clean(entry.path);
  if (!path || path.length > TREE_PATH_MAX) return null;
  const branch = String(entry.branch ?? "").trim();
  const kind = String(entry.kind ?? "").trim().toLowerCase();
  const at = entry.at && Number.isFinite(Date.parse(String(entry.at))) ? new Date(String(entry.at)).toISOString() : null;
  return {
    path,
    branch: branch ? branch.slice(0, TREE_BRANCH_MAX) : null,
    kind: BRANCH_KINDS.includes(kind) ? kind : null,
    reason: oneLine(entry.reason, TREE_REASON_MAX),
    at,
  };
}

/**
 * The whole walk, normalised, newest LAST. Absent, empty or unreadable input answers `undefined` rather than `[]`, so
 * a row written before the field existed keeps reading with no array at all and no file has to be migrated.
 * @returns {object[]|undefined}
 */
export function normTrees(value) {
  const list = Array.isArray(value) ? value : [];
  const out = [];
  for (const raw of list) {
    const entry = normTreeEntry(raw);
    if (!entry) continue;
    out.push(entry);
  }
  if (!out.length) return undefined;
  return out.length > TASK_TREES_MAX ? out.slice(-TASK_TREES_MAX) : out;
}

/**
 * The walk after the row's CURRENT tree moves to `entry.path`.
 *
 * Nothing is appended when the row is already in that tree (`currentPath`) or when the newest entry already names it -
 * the second case is the row whose `worktree` was pruned while its history stayed, so a re-link to the same place must
 * not read as a new passage. A path the row visited EARLIER is appended again: A, B, A is a real walk, and the
 * newest-last order is what a reader needs to see it.
 * @returns {object[]|undefined}
 */
export function noteTree(trees, entry, { currentPath = "" } = {}) {
  const list = normTrees(trees) || [];
  const next = normTreeEntry(entry);
  if (!next) return list.length ? list : undefined;
  if (samePath(currentPath, next.path)) return list.length ? list : undefined;
  const last = list[list.length - 1];
  if (last && samePath(last.path, next.path)) return list;
  const out = [...list, next];
  return out.length > TASK_TREES_MAX ? out.slice(-TASK_TREES_MAX) : out;
}

/**
 * The walk after the row CLOSES: the same tree, marked with what the close proved about it.
 *
 * `entry.sha` is the landing's sha when the settle could prove one - for a turnover close that is the base tip the
 * landing moved main to, and for a closed pull request it is the sha the merge was measured at - and the reason reads
 * `landed at <sha>`. With no sha the close's own sentence is the reason, which is what a research or reviewed row can
 * honestly say. The branch and kind are carried from the entry already recorded for that path, so the landing does not
 * lose the cut's facts.
 *
 * One write per new fact: a close re-run with the same path and the same reason appends nothing, which is the same
 * rule the settle's refusals follow.
 * @returns {object[]|undefined}
 */
export function noteLanding(trees, entry, { currentPath = "" } = {}) {
  const list = normTrees(trees) || [];
  const path = clean(entry?.path || currentPath);
  if (!path) return list.length ? list : undefined;
  const known = [...list].reverse().find((e) => samePath(e.path, path)) || null;
  const sha = String(entry?.sha ?? "").trim();
  const next = normTreeEntry({
    path,
    branch: entry?.branch || known?.branch || null,
    kind: entry?.kind || known?.kind || null,
    reason: sha ? `landed at ${sha.slice(0, 64)}` : entry?.reason,
    at: entry?.at ?? new Date(),
  });
  if (!next) return list.length ? list : undefined;
  const last = list[list.length - 1];
  if (last && samePath(last.path, path) && last.reason === next.reason) return list;
  const out = [...list, next];
  return out.length > TASK_TREES_MAX ? out.slice(-TASK_TREES_MAX) : out;
}

// THE FIELDS A ROW NAMES ITS TREE IN, in the order a reader is told about them. `worktree` is the CURRENT binding;
// `cut` is the cut that started the row's newest run; `runAttempts` is every run the row was linked to; `trees` is the
// walk above; `threadTrees` is the older per-agent map the walk replaced. A row written before any of these existed
// names no tree at all, and null is that answer rather than a guess.
const TREE_SOURCES = Object.freeze(["worktree", "cut", "runAttempts", "trees", "threadTrees"]);

// The newest entry of a list, read by its own clock rather than by position: a raw queue row appends oldest-first and
// a decorated one presents newest-first (`presentAttempts`), so the two shapes would answer different entries in the
// same field. `at` is the one fact both carry, so it decides; an entry with no clock is only taken when nothing else
// has one.
function newestOf(list, pathOf) {
  const entries = (Array.isArray(list) ? list : [])
    .map((entry) => ({ entry, path: clean(pathOf(entry)), at: String((entry && entry.at) || "") }))
    .filter((one) => one.path && one.path.length <= TREE_PATH_MAX);
  if (!entries.length) return null;
  const timed = entries.filter((one) => one.at);
  const pool = timed.length ? timed : entries;
  const best = pool.reduce((a, b) => (b.at >= a.at ? b : a));
  return best;
}

/**
 * THE TREE THIS ROW'S OWN RECORD NAMES, and which of its fields said so.
 *
 * A row states the tree it worked in FIVE times, and only the first of them is mutable: `worktree` is the current
 * binding and the prune clears it the moment the directory is gone (lib/queue-prune.js), while the cut, the attempts,
 * the walk and the per-thread map are history and stay. Reading only `worktree` therefore turns a cleaned-up row into a
 * row that "names no tree", which is how a wave whose members all landed reads `unknown` for ever (rows 1590, 1591,
 * 1681, 1691, 1713, 1723, 1731, 1742). The cleanup is right - a dead path must not read as the tree the row is IN -
 * so the answer lives here instead: the record still names where the work happened, and every reader that needs "the
 * tree this row ran in" asks this function rather than one field.
 *
 * @returns {{path:string, branch:string|null, from:string}|null} null when the row names no tree anywhere
 */
export function rowTreeOf(task) {
  const row = task && typeof task === "object" ? task : {};
  const direct = clean(row.worktree);
  if (direct && direct.length <= TREE_PATH_MAX) {
    return { path: direct, branch: clean(row.cut && row.cut.branch) || null, from: TREE_SOURCES[0] };
  }
  const cut = clean(row.cut && row.cut.tree);
  if (cut && cut.length <= TREE_PATH_MAX) return { path: cut, branch: clean(row.cut.branch) || null, from: TREE_SOURCES[1] };
  const attempt = newestOf(row.runAttempts, (entry) => entry && entry.tree);
  if (attempt) return { path: attempt.path, branch: clean(attempt.entry.branch) || null, from: TREE_SOURCES[2] };
  const walked = newestOf(row.trees, (entry) => entry && entry.path);
  if (walked) return { path: walked.path, branch: clean(walked.entry.branch) || null, from: TREE_SOURCES[3] };
  // The per-agent map is keyed by THREAD, so it is asked about the row's own agents first and only then about whatever
  // else it happens to hold: a row with two agents names two trees, and the one its own thread ran in is the answer.
  const map = row.threadTrees && typeof row.threadTrees === "object" ? row.threadTrees : {};
  const threads = [...(Array.isArray(row.threads) ? row.threads : []), row.thread].map(clean).filter(Boolean);
  for (const thread of threads) {
    const path = clean(map[thread] && map[thread].path);
    if (path && path.length <= TREE_PATH_MAX) return { path, branch: null, from: TREE_SOURCES[4] };
  }
  const held = newestOf(
    Object.keys(map).map((key) => ({ path: map[key] && map[key].path, at: null })),
    (entry) => entry && entry.path,
  );
  if (held) return { path: held.path, branch: null, from: TREE_SOURCES[4] };
  return null;
}

/**
 * Did this row RUN and name no tree anywhere? A row that never started owes nothing, and a row whose record names a
 * tree is not a gap however its current binding reads - this is the question the lane read and the card both ask, so
 * they cannot answer it two ways.
 */
export function rowRanWithoutTree(task) {
  const row = task && typeof task === "object" ? task : {};
  const ran = String(row.state || "").trim() === "done" || String(row.state || "").trim() === "parked";
  return Boolean(ran) && !rowTreeOf(row);
}
