// IS THE RUN'S TREE MOVING? The reaper reads the work, not only the stream (queue row 1116).
//
// MEASURED: row 1112's first run was reaped at 30m05s as a stall - "nothing on the run's stream for 1020s (the 600s
// quiet window) and the run was past its 1800s budget" - while the tree's own file mtimes read 09:13, 09:16, 09:17,
// 09:18 and 09:20: five files written INSIDE that silence. An agent batches its work into single long shell commands,
// and a command that runs for eleven minutes says nothing on the run's stream while it works. So a quiet stream is
// not a still tree, and this module reads the two pieces of evidence that tell the two apart:
//
//   a live child    a process whose command line names the tree - the shell, the build, the test runner the run is
//                   inside. A process's own working directory is not readable on this host, so the command line is
//                   the evidence that exists; a process that NAMES the tree is work in it, and a wrong yes only
//                   delays a reap (the wall-clock cap still bounds a runaway)
//   a fresh write   any file under the tree written since the quiet window opened, with its path and its mtime
//
// Both reads are bounded on purpose. The process table is one `Get-CimInstance Win32_Process` read (lib/process-census.js,
// seconds on this box), shared by every candidate for a few seconds so a board of quiet runs costs one read and not one
// per card. The walk prunes build output and never descends into a sibling worktree, and it stops at a cap.
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { processRows } from "./process-census.js";
import { TIER_PRUNE } from "./tiers.js";

// How many entries one walk may read. A worktree of this fleet is a few thousand files; the cap is the bound that
// keeps a pathological checkout from turning a 15s sweep into a filesystem crawl.
export const TREE_WALK_CAP = 8000;

// How long one process-table read is reused. A pass over N quiet cards asks one question, not N.
export const PROCESS_TABLE_TTL_MS = 5000;

/** A path in the one form comparisons use: forward slashes, lowercase, no trailing slash. */
export const normTreePath = (value) =>
  String(value ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/(.)\/$/, "$1")
    .toLowerCase();

const isoOrNull = (value) => {
  if (!value) return null;
  const ms = typeof value === "number" ? value : Date.parse(String(value));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

/**
 * Does this command line name this tree? Normalised both ways, because a command line carries the separators either
 * way round on this host (forward slashes from a native tool, backslashes from one launched by MSYS).
 *
 * A short path is refused: a two or three character string is a substring of half the processes on a machine, and that
 * false yes would hold every reap forever.
 */
export function namesTree(commandLine, tree) {
  const wanted = normTreePath(tree);
  if (wanted.length < 4) return false;
  return normTreePath(commandLine).includes(wanted);
}

/**
 * The live children of one tree, from one process-table read. `rows` is what lib/process-census.js `processRows()`
 * returns. The panel's own process-table call is not work in the tree (its command line carries the census script), and
 * `excludePids` is how a caller leaves out the reader itself.
 */
export function liveChildren({ rows = [], tree = "", excludePids = [] } = {}) {
  const skip = new Set((Array.isArray(excludePids) ? excludePids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0));
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const pid = Number(row && row.pid);
    if (!Number.isInteger(pid) || pid <= 0 || skip.has(pid)) continue;
    const commandLine = String((row && row.commandLine) || "");
    if (!commandLine) continue;
    if (/get-ciminstance|win32_process/i.test(commandLine)) continue;
    if (!namesTree(commandLine, tree)) continue;
    out.push({ pid, name: String((row && row.name) || ""), startedAt: isoOrNull(row && row.created), commandLine });
  }
  return out.sort((a, b) => a.pid - b.pid);
}

/**
 * A CHILD'S OWN PROBE, TAKEN NOW (queue row 1636): is this pid in the process table at this instant, and what is its
 * command line?
 *
 * The reaper's stand-down records the child it saw. MEASURED (row 1636, run 7a209ed1 after the 3.72.1 to 3.72.4
 * bounce): the card's last line read "a child is alive in it (pid 64068)" and the pid was already gone when a reader
 * went to look, so the one piece of evidence a manager was told to trust had expired without saying so. A pid is a
 * snapshot; the command line is what a reader can re-check by hand, and `at` is when it was read.
 *
 * `exists` here means "in the table at this probe", never "has been alive since": the same snapshot is reused for a
 * few seconds (PROCESS_TABLE_TTL_MS), which is right for one pass's decision and wrong for a record a minute later, so
 * a caller who needs the instant passes `fresh` (a new table read), and a test answers through `rows` or `readRows`
 * instead of touching this machine's table.
 */
export async function probeChild(pid, { rows = null, readRows = null, fresh = false, now = Date.now() } = {}) {
  const want = Number(pid);
  const at = new Date(now).toISOString();
  if (!Number.isInteger(want) || want <= 0) return { pid: null, exists: false, name: "", commandLine: "", at };
  let table = null;
  try {
    // `fresh` is for the record a reader will read a minute later: it takes a NEW process-table read instead of the
    // snapshot the pass already used (PROCESS_TABLE_TTL_MS), so `exists` answers "at this probe" and not "a few seconds
    // ago". A snapshot is the right input for a decision; it is the wrong input for a sentence about now.
    table = Array.isArray(rows) ? rows : fresh ? await processRows() : await processTable({ readRows });
  } catch {
    table = [];
  }
  const hit = (Array.isArray(table) ? table : []).find((row) => Number(row && row.pid) === want) || null;
  return {
    pid: want,
    exists: Boolean(hit),
    name: hit ? String(hit.name || "") : "",
    commandLine: hit ? String(hit.commandLine || "") : "",
    at,
  };
}

/** One probe per pid, in the order given, so a record can carry every child it stood down for. */
export async function probeChildren(pids, options = {}) {
  const list = (Array.isArray(pids) ? pids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const out = [];
  for (const pid of list) out.push(await probeChild(pid, options));
  return out;
}

/**
 * The newest file under a tree, and the newest one written at or after `since` - the quiet window's opening.
 *
 * Bounded by `cap` entries. `.git`, `node_modules`, build output (lib/tiers.js TIER_PRUNE) and a sibling `.worktrees`
 * are not walked: those are somebody else's writes, and a sibling tree is a row of its own. A symlink or junction is
 * read, never followed. An unreadable directory is not movement, and a failed stat of one file is not either: both are
 * skipped, so a deletion in progress cannot fail the read the reaper depends on.
 */
export async function newestWriteInTree(tree, { since = 0, cap = TREE_WALK_CAP } = {}) {
  const root = String(tree ?? "");
  const sinceMs = Number(since) > 0 ? Number(since) : 0;
  const out = { newest: null, fresh: null, walked: 0, truncated: false };
  if (!root) return out;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (out.walked >= cap) {
        out.truncated = true;
        break;
      }
      const name = String(entry.name || "");
      const full = path.join(dir, name);
      if (entry.isDirectory()) {
        if (TIER_PRUNE.has(name) || name === ".worktrees") continue;
        out.walked += 1;
        stack.push(full);
        continue;
      }
      out.walked += 1;
      let info;
      try {
        info = await stat(full);
      } catch {
        continue;
      }
      if (!info.isFile()) continue;
      const at = Number(info.mtimeMs) || 0;
      if (!out.newest || at > out.newest.mtimeMs) out.newest = { path: full, mtimeMs: at };
      if (sinceMs > 0 && at >= sinceMs && (!out.fresh || at > out.fresh.mtimeMs)) out.fresh = { path: full, mtimeMs: at };
    }
    if (out.truncated) break;
  }
  return out;
}

// One process table, reused for a few seconds. A burst of quiet cards used to cost a `Get-CimInstance` each; this is the
// same sharing lib/activity.js `memo` does for `tasklist`, kept here because the reaper is the only reader that needs
// every process rather than the panel's own classes.
let table = { at: 0, rows: null, pending: null };

async function processTable({ readRows = null } = {}) {
  const now = Date.now();
  if (typeof readRows === "function") return readRows();
  if (table.rows && now - table.at < PROCESS_TABLE_TTL_MS) return table.rows;
  if (table.pending) return table.pending;
  const pending = processRows()
    .then((rows) => {
      table = { at: Date.now(), rows: Array.isArray(rows) ? rows : [], pending: null };
      return table.rows;
    })
    .catch(() => {
      // An unreadable table is an empty one: no child evidence, and the file half still answers. Failing the whole
      // read here would stand every reap down over a PowerShell that is missing.
      table = { at: Date.now(), rows: table.rows || [], pending: null };
      return table.rows;
    });
  table = { ...table, pending };
  return pending;
}

/**
 * What a tree shows about a quiet run: the live children in it and the newest write since the quiet window opened.
 * `rows` and `readRows` are the seams a test uses; production reads the machine's own table once per few seconds.
 */
export async function treeLiveness({ tree = "", since = 0, rows = null, readRows = null, excludePids = [] } = {}) {
  const tableRows = Array.isArray(rows) ? rows : await processTable({ readRows });
  const write = await newestWriteInTree(tree, { since });
  return {
    tree: String(tree ?? ""),
    since: Number(since) > 0 ? Number(since) : 0,
    live: liveChildren({ rows: tableRows, tree, excludePids }),
    fresh: write.fresh,
    newest: write.newest,
    walked: write.walked,
    truncated: write.truncated,
    // WHEN THE PROCESS TABLE BEHIND `live` WAS READ, in ms: a record that quotes a child has to say which read it came
    // from, or a pid three seconds old reads exactly like one from a minute ago (queue row 1636).
    tableAt: Array.isArray(rows) ? null : table.at || null,
  };
}
