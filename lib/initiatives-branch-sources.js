// THE BRANCH A TREE RECORD DID NOT WRITE (queue row 1247).
//
// initiatives.json holds one record per worktree, and the branch was optional when most of those records were
// written: measured 2026-12-18, 558 of 648 records name no branch, and 312 of those name a tree path that is gone.
// The liveness rule in lib/stale-store-scrub.js asks two questions (is the tree gone, is the branch gone), and a
// record with no branch cannot answer the second. Guessing one from the directory name is refused: the panel
// renames branches, so a name is not an identity.
//
// Two sources the panel already owns can answer it:
//
//   the cut book   branch-parents.json, keyed `tree:<lowercased path>`, written when the panel cuts a tree
//   a board row    the queue's own task, whose cut, trees, threadTrees or runAttempts pair a path with a branch
//
// This module is PURE. It reads no file: the caller hands in the two documents and gets back the backfill plan. A
// record whose path no source names stays exactly as it was, with the reason, so the liveness rule can keep it and
// say why; nothing here invents a branch.
//
// WHEN THE SOURCES DISAGREE, NOTHING IS FILLED. A path can carry more than one branch in the panel's own history
// (a tree cut again under the same path, a run that renamed its branch). Picking one of them would be the same
// guess as reading the directory name, so a conflict is left unsourced and named.

const norm = (value) => String(value ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const lower = (value) => norm(value).trim().toLowerCase();

/** The file the panel's cut book lives in, beside the other state stores. */
export const CUT_BOOK_FILE = "branch-parents.json";

/**
 * The cut book as `Map<lowercased tree path, branch>`.
 *
 * Only `tree:` entries are read. Every other key in the file (a branch's own parent record, for example) is a
 * different subject and has no tree path to match.
 */
export function cutBookBranches(raw) {
  const out = new Map();
  const doc = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  for (const [key, rec] of Object.entries(doc)) {
    if (!String(key).startsWith("tree:")) continue;
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) continue;
    const path = lower(String(key).slice("tree:".length));
    const branch = String(rec.branch ?? "").trim();
    if (path && branch) out.set(path, branch);
  }
  return out;
}

/**
 * Every `{ path, branch, at, taskId }` pair one assistant's queue document names.
 *
 * The pairs are read where the document already puts a path and a branch together: a task's `cut`, each of its
 * `trees`, each of its `threadTrees`, and each of its `runAttempts`. A task-level `worktree` is NOT paired with a
 * task-level branch on its own: a task can name several trees, and that pairing would invent an identity.
 */
export function boardBranchPairs(queueDoc, assistantId = "") {
  const out = [];
  const tasks = Array.isArray(queueDoc?.tasks) ? queueDoc.tasks : [];
  for (const task of tasks) {
    if (!task || typeof task !== "object") continue;
    const at = task.doneAt || task.startedAt || task.createdAt || null;
    const taskId = task.id ?? null;
    const put = (path, branch, when = at) => {
      const p = norm(path);
      const b = String(branch ?? "").trim();
      if (!p || !b) return;
      out.push({ path: p, branch: b, at: when || at, taskId, assistantId });
    };
    const cut = task.cut;
    if (cut && typeof cut === "object") put(cut.tree, cut.branch, cut.at || at);
    for (const tree of Array.isArray(task.trees) ? task.trees : []) {
      if (tree && typeof tree === "object") put(tree.path, tree.branch);
    }
    const threads = task.threadTrees && typeof task.threadTrees === "object" ? task.threadTrees : {};
    for (const value of Object.values(threads)) {
      if (value && typeof value === "object") put(value.path, value.branch, value.at || at);
    }
    for (const attempt of Array.isArray(task.runAttempts) ? task.runAttempts : []) {
      if (attempt && typeof attempt === "object") put(attempt.tree, attempt.branch, attempt.at || at);
    }
  }
  return out;
}

/**
 * The branch sources for a set of tree paths, from the cut book and every assistant's queue document.
 *
 * @param {{cutBook?: object|Map<string, string>|null, queues?: Array<{assistantId?: string, doc?: object}>}} input
 * @returns {{size: number, branchFor: (treePath: string) => ({branch: string|null, branches: string[], source: string|null, why: string}|null)}}
 */
export function branchSources({ cutBook = null, queues = [] } = {}) {
  const book = cutBook instanceof Map ? cutBook : cutBookBranches(cutBook);
  const paths = new Map();
  const put = (path, branch, source, at) => {
    const key = lower(path);
    const b = String(branch ?? "").trim();
    if (!key || !b) return;
    const entry = paths.get(key) || { path: norm(path), branches: new Map() };
    const seen = entry.branches.get(b);
    // The newest naming wins the sentence, not the identity: every branch a source names is kept, so a conflict is
    // still a conflict however the timestamps read.
    if (!seen || String(at || "") >= String(seen.at || "")) entry.branches.set(b, { at: at || null, source });
    paths.set(key, entry);
  };
  for (const [path, branch] of book) put(path, branch, "the cut book", null);
  for (const queue of Array.isArray(queues) ? queues : []) {
    for (const pair of boardBranchPairs(queue?.doc, queue?.assistantId || "")) {
      const from = pair.taskId == null ? "a board row" : `board row ${pair.taskId}`;
      put(pair.path, pair.branch, pair.assistantId ? `${from} (${pair.assistantId})` : from, pair.at);
    }
  }
  return {
    size: paths.size,
    branchFor(treePath) {
      const entry = paths.get(lower(treePath));
      if (!entry) return null;
      const branches = [...entry.branches.keys()];
      if (branches.length > 1) {
        return {
          branch: null,
          branches,
          source: null,
          why: `the panel's own sources name ${branches.length} different branches (${branches.join(", ")}), so no one branch can be taken`,
        };
      }
      const winner = entry.branches.get(branches[0]);
      return { branch: branches[0], branches, source: winner?.source || null, why: "" };
    },
  };
}

/**
 * Fill the branch on every tree record that names none and whose path a source answers.
 *
 * @param {object} doc the initiatives document
 * @param {object} source the answer from `branchSources`
 * @returns {{before: number, filled: Array<{key: string, path: string, branch: string, source: string|null}>,
 *          unsourced: Array<{key: string, path: string, why: string}>, next: object}}
 */
export function planBranchBackfill(doc, source) {
  const trees = doc?.trees && typeof doc.trees === "object" && !Array.isArray(doc.trees) ? doc.trees : {};
  const next = {};
  const filled = [];
  const unsourced = [];
  for (const [key, rec] of Object.entries(trees)) {
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) {
      next[key] = rec;
      continue;
    }
    if (String(rec.branch ?? "").trim()) {
      next[key] = rec;
      continue;
    }
    const path = norm(rec.path || key);
    const found = typeof source?.branchFor === "function" ? source.branchFor(path) : null;
    if (found && found.branch) {
      next[key] = { ...rec, branch: found.branch };
      filled.push({ key, path, branch: found.branch, source: found.source || null });
      continue;
    }
    next[key] = rec;
    unsourced.push({ key, path, why: found?.why || "no cut-book entry and no board row names a branch for it" });
  }
  return { before: Object.keys(trees).length, filled, unsourced, next: { ...doc, trees: next } };
}
