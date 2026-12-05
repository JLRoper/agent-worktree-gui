// THE INITIATIVES' COUNTERS: the number the reader argues with, computed once.
//
// WHY A MODULE. Two surfaces ask the same question in two shapes: the Initiatives tab's head draws how many trees on
// the board are unfiled, and GET /api/stats reports the six counts an operator reads (trees, attached, unfiled, rows,
// rows with a tree, rows filed, rows waved). A page that counted the board itself and a route that counted the queue
// itself would disagree the first time one of them learned a new rule, so both go through `boardCounts` and
// `queueCounts` here, and `initiativeCounts` is the one document the route answers.
//
// A TREE IS FILED WHEN AN ACTIVE INITIATIVE HOLDS IT. `initiatives.index()` drops archived ids, and this module reads
// that same index rather than the raw tree records: the number counts what the chart draws and the tab lists, never
// what the file still remembers. A tree the store holds and the board no longer carries is not a board tree and is
// not counted here; it stays visible (dimmed) inside the initiative that owns it.
//
// TWO COSTS, DELIBERATELY SPLIT. `boardCounts` walks the board rows and the in-memory index, so the tab can carry it
// on every read (the fold in routes/initiatives.js). `queueCounts` folds every assistant's queue and decorates each
// row, which is the cost GET /api/assistant/queue already pays once - it belongs on /api/stats, a route an operator
// asks for, and never on the tab's four-second poll.
//
// PATHS ARE COMPARED THE WAY THE OVERLAY COMPARES THEM. `normTreePath` is lib/initiatives.js's own normaliser - the
// one server.js `withInitiatives` uses - so a row and a tree record cannot read as two spellings of the same path.
import { normTreePath } from "./initiatives.js";

const listOf = (value) => (Array.isArray(value) ? value : []);

/** Does an active initiative hold this tree? The one rule both halves count with. */
export function treeIsFiled(index, treePath) {
  const key = normTreePath(String(treePath ?? ""));
  if (!key || !(index instanceof Map)) return false;
  const mine = index.get(key);
  return Boolean(mine && mine.length);
}

/**
 * The tree half: how many rows the board carries, how many of them an active initiative holds, and the rest.
 * @param {{rows?: Array, index?: Map}} args
 * @returns {{trees: number, attached: number, unfiled: number}}
 */
export function boardCounts({ rows = [], index = new Map() } = {}) {
  const list = listOf(rows);
  let attached = 0;
  for (const row of list) if (treeIsFiled(index, row?.path)) attached += 1;
  return { trees: list.length, attached, unfiled: list.length - attached };
}

/**
 * The row half: the queue's own counts against the same index. A row is "filed" only when it names a tree that is
 * filed; a row that names a tree nobody holds is counted in `rowsWithTree` and in neither
 * `rowsFiled` nor a separate bucket, because the unfiled trees are already the board's number.
 * @param {{tasks?: Array, index?: Map}} args
 * @returns {{rows: number, rowsWithTree: number, rowsFiled: number, rowsWaved: number}}
 */
export function queueCounts({ tasks = [], index = new Map() } = {}) {
  const list = listOf(tasks);
  let rowsWithTree = 0;
  let rowsFiled = 0;
  let rowsWaved = 0;
  for (const task of list) {
    const tree = String(task?.worktree ?? "").trim();
    if (tree) {
      rowsWithTree += 1;
      if (treeIsFiled(index, tree)) rowsFiled += 1;
    }
    if (String(task?.waveId ?? "").trim()) rowsWaved += 1;
  }
  return { rows: list.length, rowsWithTree, rowsFiled, rowsWaved };
}

/** The whole document GET /api/stats answers under `initiatives`. */
export function initiativeCounts({ rows = [], index = new Map(), tasks = [] } = {}) {
  return { ...boardCounts({ rows, index }), ...queueCounts({ tasks, index }) };
}
