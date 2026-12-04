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
