// THE BACKFILL THAT GIVES A PRE-RULE TREE A RECORD - WITHOUT INVENTING A KIND.
//
// Row 746. The assistant SPAWN path did not write a branch kind before 1.202.0 (the #740 fix), so a tree cut by one
// of those runs sits in `~/.wag/state/branch-parents.json` with a parent and no `kind`. The panel drew "-" for it and
// the push rule had nothing to gate. There were 17 such trees when the defect was measured; the count moves as the job
// store rotates, so this module ENUMERATES rather than trusting the number.
//
// THE ONE RULE, and it is the reader's: a record is given a kind ONLY where the evidence STATES one.
//
//   a queue row whose `kind` field says research / turnover / implementation     -> that kind, recorded as STATED
//   a `SPAWN FROM <branch>` cut                                                -> that branch recorded as the PARENT
//   anything else                                                              -> kind stays null, with a reason beside it
//
// A branch NAME is never evidence. `wtgui/read-row-644-s-detail...` is a title, not a kind, and `wtgui/land-a-fix...`
// is a phrase, not a statement: `inferKindFromBrief` (lib/branch-kind.js) is deliberately NOT used here, because a
// backfill that derives a kind writes a claim nobody made into the book the push rule reads. That is the difference
// between this step and `planCut`: a cut must answer, a backfill must not.
//
// WHAT IS IN SCOPE. Only a tree an assistant SPAWN cut - a job whose `origin.kind` is `assistant-spawn`. A hand-cut
// tree, a turnover container, and a record that already carries a kind (or the reason this step wrote) are all left
// exactly as they are. The book is capped at 500 entries (lib/jobs.js `saveParents`), so the step never rewrites a
// record it has already answered: a second run finds nothing to do.
//
// This module decides; it does not write. `runBackfill` hands each decision to the caller's `write`, and the tool
// (tools/backfill-branch-kinds.mjs) passes `jobs.rememberParent` - the same writer both cut paths use, so the book has
// one author and this step is a caller, not a second one.
import { BRANCH_KINDS } from "./branch-kind.js";
import { LOCAL_ONLY_TREE_KINDS } from "./push-permissions.js";

// The `by` every backfilled record carries, so a later reader can tell this step's record from a cut's. The row is
// named when a row stated the kind, because the record then owes its word to that row.
export const BACKFILL_BY = "the branch-kind backfill";
const byLine = (row = null) => (row ? `${BACKFILL_BY} (row ${row.id}${row.assistant ? ` of ${row.assistant}` : ""})` : BACKFILL_BY);

const normBranch = (name) =>
  String(name ?? "")
    .trim()
    .replace(/^refs\/heads\//, "");

// A path compared the way the panel compares one: forward slashes, no trailing slash, case folded (Windows).
export const normPath = (p) =>
  String(p ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();

const isKind = (value) => BRANCH_KINDS.includes(String(value ?? "").trim().toLowerCase());

// Every path a row says it is about: its own `worktree`, and every thread's tree (`threadTrees`, the field the panel
// writes at the link). A row created before either existed names no tree, which is an absence, not a guess.
function pathsOfRow(row = {}) {
  const out = [];
  if (row.worktree) out.push(row.worktree);
  const trees = row.threadTrees && typeof row.threadTrees === "object" ? row.threadTrees : {};
  for (const entry of Object.values(trees)) {
    const p = entry && typeof entry === "object" ? entry.path : entry;
    if (p) out.push(p);
  }
  return out;
}

// The rows that name this tree, in queue order. `rows` is the flattened queue: `{ assistant, file, task }`, because a
// tree can have been carried by more than one assistant and more than one row.
export function rowsForTree(rows = [], tree = "") {
  const want = normPath(tree);
  if (!want) return [];
  return (Array.isArray(rows) ? rows : []).filter((entry) => {
    const task = entry?.task || entry || {};
    return pathsOfRow(task).some((p) => normPath(p) === want);
  });
}

// The assistant-spawn job(s) that cut this tree. This - not the book, and not the branch name - is the evidence the
// tree was assistant-spawned: it is the only record that says WHO asked for the cut.
export function jobsForTree(jobs = [], tree = "") {
  const want = normPath(tree);
  if (!want) return [];
  return (Array.isArray(jobs) ? jobs : []).filter((job) => {
    if (String(job?.origin?.kind || "") !== "assistant-spawn") return false;
    return normPath(job.worktreePath || job.cwd) === want;
  });
}

// The stated kind: the first row that says one, in the order the queue holds them. A row's word that is not a tree
// kind is NOT coerced into one - it is reported as unstated, and the reason quotes what the row said.
function statedKindOf(matches = []) {
  for (const entry of matches) {
    const task = entry?.task || {};
    const said = String(task.kind ?? "").trim().toLowerCase();
    if (!said) continue;
    if (isKind(said)) return { kind: said, row: { id: task.id ?? null, assistant: entry.assistant || null } };
    return { kind: null, badWord: said, row: { id: task.id ?? null, assistant: entry.assistant || null } };
  }
  return { kind: null, row: null };
}

// The reason a record keeps `kind: null`. One sentence, naming the evidence that was looked for and did not say a kind.
function reasonFor({ matches = [], badWord = null, badRow = null } = {}) {
  if (!matches.length) return "no queue row names this tree, so nothing states what it is";
  const ids = matches.map((e) => (e?.task?.id ?? null)).filter((id) => id !== null);
  const named = ids.length ? `row ${ids.join(", ")}` : "the queue row";
  if (badWord) return `${badRow?.id !== null && badRow?.id !== undefined ? `row ${badRow.id}` : named} states "${badWord}", which is not a tree kind`;
  return `${named} ${ids.length === 1 ? "states" : "state"} no kind, so nothing states what this tree is`;
}

// The SPAWN FROM parent: the name a cut was pinned to (`origin.fromRef`), branch-shaped. A sha is not a branch and a
// parent the record already carries is not replaced by nothing.
function spawnFromOf(jobs = []) {
  for (const job of jobs) {
    const ref = normBranch(job?.origin?.fromRef);
    if (ref && !/^[0-9a-f]{7,40}$/i.test(ref)) return ref;
  }
  return "";
}

// THE PLAN. Pure: reads the book, the queue rows and the job store; answers one entry per candidate and never writes.
//
// `book` is the parsed branch-parents file (keyed by `tag:<hex>` / `tree:<path>`); `rows` and `jobs` are as above.
//
// A candidate is a tree an assistant SPAWN cut whose record has no kind AND no reason this step already wrote. It comes
// from the book (the row's own enumeration) or, when the book holds nothing for a tree the job store says a SPAWN cut,
// from the job - a cut whose record was never written is the same absence with a worse cause, and it is named `job` so
// a reader can tell the two apart.
//
// `treeExists` decides whether a candidate is WRITTEN. The book is a lookup table for live trees (lib/jobs.js
// `saveParents`: newest first, capped at 500, "not a history"), so writing a record for a tree that is gone spends a
// live tree's place on a directory nobody can look at. A gone tree is counted, named and skipped - the row's own order -
// and its reason is still reported, so a reader can see what would have been written.
export function backfillPlan({ book = {}, rows = [], jobs = [], treeExists = () => true } = {}) {
  const entries = [];
  const counts = { records: 0, candidates: 0, stated: 0, unstated: 0, writeable: 0, gone: 0, alreadyKind: 0, alreadyAnswered: 0, outOfScope: 0, noRecord: 0 };
  const seen = new Set();
  const indexed = new Set();

  const decide = ({ key, rec, mine, source }) => {
    const tree = String(rec.tree ?? "").trim();
    const branch = normBranch(rec.branch);
    if (!tree || !branch) {
      counts.outOfScope += 1;
      return;
    }
    if (String(rec.kind ?? "").trim()) {
      counts.alreadyKind += 1;
      return;
    }
    if (String(rec.kindReason ?? "").trim()) {
      counts.alreadyAnswered += 1; // this step already said why; a second run must not rewrite the book
      return;
    }

    const matches = rowsForTree(rows, tree);
    const stated = statedKindOf(matches);
    const parent = spawnFromOf(mine) || String(rec.parent ?? "").trim();
    const reason = stated.kind ? null : reasonFor({ matches, badWord: stated.badWord, badRow: stated.row });
    const kind = stated.kind;
    const exists = Boolean(treeExists(tree));
    counts.candidates += 1;
    if (kind) counts.stated += 1;
    else counts.unstated += 1;
    if (source === "job") counts.noRecord += 1;
    if (exists) counts.writeable += 1;
    else counts.gone += 1;

    // The record to hand the panel's writer: the fields `rememberParent` takes, and nothing derived. NULL when the tree
    // is gone: counted, named, skipped.
    const write = exists
      ? {
          tree,
          branch,
          parent,
          kind,
          statedKind: kind,
          inferredKind: null, // never: this step does not derive a kind, it reads one
          localOnly: kind ? LOCAL_ONLY_TREE_KINDS.includes(kind) : null,
          by: byLine(kind ? stated.row : null),
          ...(reason ? { kindReason: reason } : {}),
        }
      : null;

    entries.push({
      key,
      tree,
      branch,
      parent,
      source,
      exists,
      jobId: mine[0]?.id ?? null,
      rowId: stated.row?.id ?? matches[0]?.task?.id ?? null,
      rowIds: matches.map((e) => e?.task?.id ?? null).filter((id) => id !== null),
      assistant: stated.row?.assistant ?? matches[0]?.assistant ?? null,
      kind,
      statedKind: kind,
      kindReason: reason,
      localOnly: kind ? LOCAL_ONLY_TREE_KINDS.includes(kind) : null,
      by: byLine(kind ? stated.row : null),
      write,
    });
  };

  for (const [key, rec] of Object.entries(book && typeof book === "object" ? book : {})) {
    if (!rec || typeof rec !== "object") continue;
    counts.records += 1;
    const tree = String(rec.tree ?? "").trim();
    const branch = normBranch(rec.branch);
    if (!tree || !branch) {
      counts.outOfScope += 1;
      continue;
    }
    indexed.add(normPath(tree));
    if (branch) indexed.add(`branch:${normPath(branch)}`);
    const mine = jobsForTree(jobs, tree);
    if (!mine.length) {
      counts.outOfScope += 1; // a hand-cut tree or a container: no assistant SPAWN says it made this
      continue;
    }
    // One entry per tree even when the book holds two keys for it (a rename leaves the old key behind).
    const dedupe = `${normPath(tree)}|${branch}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    decide({ key, rec, mine, source: "book" });
  }

  // Trees the job store says a SPAWN cut, but the book holds nothing for. Kept in a stable order (oldest cut first) so
  // a report reads the same twice.
  const byTree = new Map();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (String(job?.origin?.kind || "") !== "assistant-spawn") continue;
    const where = String(job.worktreePath || job.cwd || "").trim();
    const branch = normBranch(job.branch);
    if (!where || !branch) continue;
    if (indexed.has(normPath(where)) || indexed.has(`branch:${normPath(branch)}`)) continue;
    if (!byTree.has(normPath(where))) byTree.set(normPath(where), job);
  }
  for (const job of [...byTree.values()].sort((a, b) => String(a.startedAt || a.createdAt || "").localeCompare(String(b.startedAt || b.createdAt || "")))) {
    const tree = String(job.worktreePath || job.cwd || "").trim();
    const branch = normBranch(job.branch);
    const parent = spawnFromOf([job]) || String(job.parent || "").trim();
    if (!parent) {
      counts.outOfScope += 1; // no parent is evidenced, and rememberParent refuses a made-up one
      continue;
    }
    seen.add(`${normPath(tree)}|${branch}`);
    decide({ key: null, rec: { tree, branch, parent }, mine: [job], source: "job" });
  }

  return { entries, counts };
}

// THE RUN. Dry unless `apply`; the caller supplies `write` (the tool passes `jobs.rememberParent`, the test a capture).
// A candidate whose tree is gone carries `write: null` and is never handed to the writer: it is reported, not written.
export async function runBackfill({ book = {}, rows = [], jobs = [], treeExists = () => true, apply = false, write = null } = {}) {
  const { entries, counts } = backfillPlan({ book, rows, jobs, treeExists });
  const tally = { ...counts, wrote: 0, failed: [] };
  if (!apply || typeof write !== "function") return { counts: tally, entries };
  for (const entry of entries) {
    if (!entry.write) continue;
    try {
      await write(entry.write);
      tally.wrote += 1;
    } catch (e) {
      tally.failed.push({ branch: entry.branch, error: e?.message || String(e) });
    }
  }
  return { counts: tally, entries };
}
