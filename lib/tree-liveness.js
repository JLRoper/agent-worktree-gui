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
// A PROCESS IS NOT EVIDENCE ON ITS OWN (queue row 1716). MEASURED 2026-12-31: the 00:43 panel bounce killed a run, its
// lander child (node.exe) kept running with its parent gone, and the reaper stood down for two hours because that
// orphan's command line still named the tree. So the two reads above answer only once the GATEWAY has said whether the
// run is alive (`gatewayLiveness` below, the same authority the boot settle asks): a child counts as work for a run the
// gateway still holds, is an ORPHAN of a terminated run when the gateway has no record of it, and cannot be attributed
// at all when the gateway cannot be asked. The write half needs no such owner - a file written now is work by
// somebody - so it keeps its meaning under every verdict.
//
// Both reads are bounded on purpose. The process table is one `Get-CimInstance Win32_Process` read (lib/process-census.js,
// seconds on this box), shared by every candidate for a few seconds so a board of quiet runs costs one read and not one
// per card. The walk prunes build output and never descends into a sibling worktree, and it stops at a cap.
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { mapLimit } from "./map-limit.js";
import { processRows } from "./process-census.js";
import { TIER_PRUNE } from "./tiers.js";

// How many entries one walk may read. A worktree of this fleet is a few thousand files; the cap is the bound that
// keeps a pathological checkout from turning a 15s sweep into a filesystem crawl.
export const TREE_WALK_CAP = 8000;

// HOW MANY DIRECTORY READS AND FILE STATS ONE WALK KEEPS IN FLIGHT (queue row 1843).
//
// MEASURED on this host, 2026-01-01, over this repository's primary checkout (4,925 files, 328 directories,
// warm cache, five rounds of each in one process): the whole per-file half costs 190 ms p50 as a serial `await stat`
// chain and 24 ms with 32 in flight - the same 4,925 stats, the same answer, 8x the wall clock. 128 in flight added
// nothing (22 ms p50) and widened the tail (43 ms against 33 ms), which is what a 4-thread libuv pool looks like: 32
// is already more than the pool can run, so the extra only queues. The serial chain is not slow because the disk is:
// 4,925 round trips through the thread pool at roughly 40 us of handoff each is the cost, and batching is what removes
// it. A walk is bounded work on a filesystem, not a crawl, so the width is a knob and not a policy.
export const TREE_WALK_WIDTH = 32;


// How long one process-table read is reused. A pass over N quiet cards asks one question, not N.
export const PROCESS_TABLE_TTL_MS = 5000;

// THE THREE ANSWERS THE GATEWAY GIVES ABOUT A RUN (queue row 1716), and what each one means for a process that names
// the tree. These are the words the reaper decides on, so they are named once and imported, never spelled twice.
export const RUN_ALIVE = "alive";
export const RUN_DEAD = "dead";
export const RUN_UNANSWERED = "unanswered";

// The status words a run can end on. `unknown` is on the list because the gateway's own unknown word is its way of
// saying the run is neither running nor finished (lib/jobs.js UNKNOWN_RUN_STATUS) - nothing can be doing its work.
const RUN_ENDED = new Set(["completed", "failed", "cancelled", "interrupted", "unknown", "expired"]);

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
 * THE GATEWAY'S WORD ON ONE RUN (queue row 1716): which of the three answers a status read gives, and the sentence a
 * record can quote for it. `read` is what lib/jobs.js `gatewayMovedBy()` builds (reachable, known, status, updatedAt,
 * error) or what `runProbe()` returns (known, reachable, status, run) - the same door the boot settle asks, so the
 * reaper and the boot settle can never disagree about whether a run is alive.
 *
 *   alive       the gateway holds the run and has not ended it
 *   dead        it is up and has NO record of the run, or names it with a terminal or unknown word
 *   unanswered  it could not be asked, or answered something that is not a verdict (a 5xx, a body with no status
 *               word). Nothing may be reaped on this, and nothing may be stood down on it either - see the reaper.
 */
export function gatewayLiveness(read = {}) {
  const source = read && typeof read === "object" ? read : {};
  const runId = String(source.runId || source.run?.run_id || "").trim();
  const who = runId ? `run ${runId}` : "the run";
  const word = String(source.run?.status || (typeof source.status === "string" ? source.status : "") || "").trim().toLowerCase() || null;
  const http = Number(source.http) || (typeof source.status === "number" ? source.status : null) || null;
  const base = { runId: runId || null, status: word, http, reachable: source.reachable === true, known: source.known ?? null };
  if (source.reachable !== true) {
    const why = String(source.error || (http ? `the gateway answered HTTP ${http}` : "no answer"));
    return { ...base, verdict: RUN_UNANSWERED, why: `the gateway could not be asked about ${who} (${why})` };
  }
  if (source.known === false) {
    return { ...base, verdict: RUN_DEAD, why: `the gateway has no record of ${who}${http ? ` (HTTP ${http})` : ""}` };
  }
  if (source.known !== true) {
    const why = String(source.error || (http ? `HTTP ${http}` : "no answer"));
    return { ...base, verdict: RUN_UNANSWERED, why: `the gateway gave no verdict about ${who} (${why})` };
  }
  if (word && RUN_ENDED.has(word)) {
    return { ...base, verdict: RUN_DEAD, why: `the gateway says ${who} has ended (${word})` };
  }
  // A run the gateway holds and has not ended: its clock is quoted when there is one, because "running" alone cannot
  // be re-checked by a reader a minute later while `updated_at` can.
  const moved = Number(source.updatedAt) > 0 ? `, its clock last moved ${new Date(Number(source.updatedAt)).toISOString()}` : "";
  return { ...base, verdict: RUN_ALIVE, why: `the gateway says ${who} is ${word || "running"}${moved}` };
}

/**
 * WHO THE CHILDREN THAT NAME A TREE BELONG TO (queue row 1716). Same table read as `liveChildren`, sorted by verdict:
 *
 *   live          the gateway still holds the run, so a child naming the tree can be ITS work (a long test is exactly
 *                 this shape) - the one case where a process is evidence and a reap stands down
 *   orphans       the run is dead, so no child can be doing its work: the process is an orphan of a terminated run,
 *                 and the reaper names it and decides, rather than standing down for it for ever
 *   unattributed  the gateway gave no verdict, so nobody can say whose child it is - not evidence of life, and not
 *                 an orphan either, so the reaper waits a bounded moment and then acts
 */
export function attributeChildren(children = [], verdict = RUN_UNANSWERED) {
  const live = [];
  const orphans = [];
  const unattributed = [];
  for (const child of Array.isArray(children) ? children : []) {
    if (!child) continue;
    if (verdict === RUN_ALIVE) live.push(child);
    else if (verdict === RUN_DEAD) orphans.push(child);
    else unattributed.push(child);
  }
  return { live, orphans, unattributed };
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
 *
 * READ IN BATCHES, NOT ONE AWAIT AT A TIME (queue row 1843). MEASURED: this was the largest single blocking call the
 * panel had left on its path - 1,749 ms inside a collision notice close and 1,151 ms inside GET /api/assistant/queue
 * (row 1821's hold finder) - and the cost was not the filesystem. A tree of this fleet is roughly 5,000 files, and the
 * old walk awaited one `stat` at a time, so it paid about 40 us of thread-pool handoff per file: 190 ms p50 shipped
 * serially against 24 ms with 32 in flight, for the same stats and the same answer (see TREE_WALK_WIDTH).
 *
 * So the walk keeps its own ORDER and only the READS are batched. The tree is read exactly as it was - depth first, the
 * last directory found read first, pruned and capped the same way - while a directory starts its `readdir` the moment
 * the walk finds it, and the files it finds are statted TREE_WALK_WIDTH at a time. The results are applied IN THE ORDER
 * THE WALK MET THE FILES, which is what makes the answer identical rather than merely similar: `newest` keeps the first
 * file it met at the highest mtime, so a tree whose files share one mtime - a checkout writes hundreds at one instant -
 * is named by the same file it named before. Batching the walk by depth level instead was measured naming a DIFFERENT
 * file on such a tree, and a different one on each run (a fixture of 200 files at one mtime: the old walk said
 * src/d7/f175.js, the level-batched one said src/d0/f0.js, both at that same mtime): an answer that changed, and one
 * that would move under a reader. The walk holds at most `cap` paths and TREE_WALK_WIDTH listings while it runs.
 *
 * WHAT IS DELIBERATELY NOT HERE: A CACHE. The row offered one keyed on the tree's own mtime, and on this filesystem
 * that cannot be sound. MEASURED 2026-01-01 on NTFS: rewriting a file's content moves the FILE's mtime and leaves every
 * directory's mtime alone (a write of two bytes into a file two levels down read rootMoved false, subMoved false,
 * fileMoved true), while creating or deleting an entry moves only its own directory's mtime. Every writer an agent
 * uses - a truncate-and-write, a redirect, `sed -i` - is the first shape, and an edit to an existing file is exactly
 * what makes it the newest file, so a directory-mtime-keyed answer would report a stale `newest` and a stale `fresh`
 * for the commonest write there is. A false `fresh: null` reaps a working run, which is the defect this module exists
 * to prevent, so the answer is computed from the stat of every file every time and the speed comes from batching.
 * The test file pins that: a file written after a walk has returned must read as fresh on the next one.
 *
 * `width` is exposed for that test and for a caller on a box with a different thread-pool size; it never changes the
 * answer, only how many calls are in flight, and `width: 1` is the old serial walk.
 */
export async function newestWriteInTree(tree, { since = 0, cap = TREE_WALK_CAP, width = TREE_WALK_WIDTH } = {}) {
  const root = String(tree ?? "");
  const sinceMs = Number(since) > 0 ? Number(since) : 0;
  const out = { newest: null, fresh: null, walked: 0, truncated: false };
  if (!root) return out;
  // THE TREE, unchanged: depth first, the last directory found read next, a pruned directory skipped before it is
  // counted, an entry past the cap not counted at all and nothing after it read. Only the READS overlap: a directory
  // pushed onto the stack starts its own readdir at once, and the walk awaits that listing when its turn comes, so the
  // queue of directories is read TREE_WALK_WIDTH wide while the traversal order stays exactly the serial one.
  const paths = [];
  const listings = new Map();
  const prefetch = (dir) => {
    if (listings.has(dir) || listings.size >= width) return;
    listings.set(dir, readdir(dir, { withFileTypes: true }).catch(() => null));
  };
  const stack = [root];
  prefetch(root);
  while (stack.length) {
    const dir = stack.pop();
    const listing = listings.get(dir) || null;
    listings.delete(dir);
    let entries;
    try {
      entries = listing ? await listing : await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    if (!entries) continue;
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
        prefetch(full);
        continue;
      }
      out.walked += 1;
      paths.push(full);
    }
    if (out.truncated) break;
  }
  // THE STATS, batched, landing in `mtimes` by the file's own place in the walk. A stat that fails (a deletion in
  // progress) leaves a hole, and a hole is not movement: the file is skipped, never counted as fresh.
  const mtimes = new Array(paths.length).fill(null);
  await mapLimit(paths, width, async (full, index) => {
    let info;
    try {
      info = await stat(full);
    } catch {
      return;
    }
    if (!info.isFile()) return;
    mtimes[index] = Number(info.mtimeMs) || 0;
  });
  // Applied in that order, which is the order the serial walk compared them in: the first file met at the highest
  // mtime is the answer, so a tie is resolved the way it was before the batching and not by whichever stat settled
  // first.
  for (let index = 0; index < paths.length; index += 1) {
    const at = mtimes[index];
    if (at === null) continue;
    const full = paths[index];
    if (!out.newest || at > out.newest.mtimeMs) out.newest = { path: full, mtimeMs: at };
    if (sinceMs > 0 && at >= sinceMs && (!out.fresh || at > out.fresh.mtimeMs)) out.fresh = { path: full, mtimeMs: at };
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
