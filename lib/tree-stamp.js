// THE CHEAP KEY FOR ONE TREE'S GIT STATE (queue row 1345).
//
// WHY THIS EXISTS. The full pass re-read every row on its cadence, and one row read is at least one `git status`
// process (tens of milliseconds on this host; the process COUNT, not the wall clock, is what the panel's loop pays
// for). A tree nobody touched answers the same facts every time, and the pass had no way to tell "nothing happened"
// from "read it again", so it paid that process for every tree on every pass.
//
// WHAT THE KEY IS. Two things a scan's answer depends on, read from the filesystem with no git process at all:
//
//   the HEAD ref   which ref the tree is on and the sha it points at, read from the git dir's `HEAD` and the ref file
//                  (falling back to `packed-refs`); a detached head is its own sha
//   the mtime      the git index (git's own record of the working tree: it moves on add, checkout, reset, merge) and
//                  the tree's own directory (it moves when a file is created or deleted at the top level)
//
// The key moves when a scan would answer differently, and only then. It is a statement about git's ADMINISTRATION,
// which is why `stampReuse` refuses it for a row that is live, dirty, stale or errored: a file edited in place writes
// no git state, so the reuse is bounded by a hold (`TREE_STAMP_HOLD_MS`) and a clean idle tree is the only one it
// covers. A reused row keeps the `scannedAt` of its last real read, so the page goes on saying how old its facts are.
//
// NOT A SOURCE OF TRUTH OF ITS OWN. The key is stored ON the row it describes (`gitStamp`), beside the time that row
// was read (`gitReadAt`), and a row with no key - the first read, a failed read, a tree whose git dir cannot be
// resolved - is scanned. Nothing here ever answers for a row; it only says whether a read can be skipped.
//
// Everything is synchronous and bounded: at most five `stat` calls and two small reads, no directory walk, no spawn.
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

// How long one key may stand for a tree before the tree is read anyway. A file edited in place writes no git state, so
// this is what bounds how long a dirty count can be wrong on a tree nobody is looking at; five minutes is short
// against the 30 to 60 second cadence the fleet is read on and long enough to skip most of the passes in between.
export const TREE_STAMP_HOLD_MS = 5 * 60 * 1000;

const one = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

// The git dir a tree answers for, without a process: the primary checkout's `.git` is a directory, a linked worktree's
// is a FILE holding `gitdir: <path>`. Anything else (no `.git`, an unreadable file, a path that is not there) is no
// answer, and no answer means the row is scanned.
export function treeGitDir(treePath) {
  const root = one(treePath);
  if (!root) return null;
  const dot = path.join(root, ".git");
  let st = null;
  try {
    st = statSync(dot);
  } catch {
    return null;
  }
  if (st.isDirectory()) return { gitDir: dot, commonDir: dot };
  try {
    const text = readFileSync(dot, "utf8").trim();
    const m = /^gitdir:\s*(.+)$/i.exec(text);
    if (!m) return null;
    const gitDir = path.resolve(root, m[1].trim());
    // A linked worktree's git dir carries the path back to the COMMON dir (the one holding `refs/`), relative to
    // itself. The primary checkout has no such file: its own dir is the common one.
    let commonDir = gitDir;
    try {
      const rel = readFileSync(path.join(gitDir, "commondir"), "utf8").trim();
      if (rel) commonDir = path.resolve(gitDir, rel);
    } catch {
      /* a primary checkout, or a git dir that does not say */
    }
    return { gitDir, commonDir };
  } catch {
    return null;
  }
}

const mtimeOf = (p) => {
  try {
    const st = statSync(p);
    return { ms: Math.round(st.mtimeMs), size: st.size };
  } catch {
    return null;
  }
};

// The sha a ref names: the loose file first (a commit writes it), then `packed-refs` (a packed or cloned ref has no
// loose file). A ref this cannot resolve answers null, and a null head still makes a usable key from the ref NAME, the
// index and the directory - it simply will not move on a commit until the loose ref appears, so `stampReuse` treats a
// null head as "no answer" for the reuse and scans instead.
function refSha(commonDir, refName) {
  const loose = mtimeOf(path.join(commonDir, refName));
  if (loose) {
    try {
      const sha = readFileSync(path.join(commonDir, refName), "utf8").trim();
      if (/^[0-9a-f]{40,64}$/i.test(sha)) return { sha: sha.toLowerCase(), mtimeMs: loose.ms };
    } catch {
      /* fall through to packed-refs */
    }
  }
  try {
    for (const line of readFileSync(path.join(commonDir, "packed-refs"), "utf8").split("\n")) {
      if (!line || line[0] === "#" || line[0] === "^") continue;
      const [sha, name] = line.trim().split(/\s+/, 2);
      if (name === refName && /^[0-9a-f]{40,64}$/i.test(sha)) return { sha: sha.toLowerCase(), mtimeMs: loose?.ms || 0 };
    }
  } catch {
    /* no packed refs is normal */
  }
  return null;
}

/**
 * The key for one tree, or null when this cannot answer for it (no `.git`, an unreadable git dir, no index and no
 * HEAD). Null is NOT "unchanged": a caller must read the tree in that case.
 *
 * @returns {null | { key: string, head: string|null, ref: string|null, indexMs: number, dirMs: number, at: string }}
 */
export function treeStamp(treePath) {
  const dirs = treeGitDir(treePath);
  if (!dirs) return null;
  const headFile = mtimeOf(path.join(dirs.gitDir, "HEAD"));
  if (!headFile) return null;
  let ref = null;
  let head = null;
  let refMs = 0;
  try {
    const text = readFileSync(path.join(dirs.gitDir, "HEAD"), "utf8").trim();
    const m = /^ref:\s*(\S+)$/i.exec(text);
    if (m) {
      ref = m[1];
      const hit = refSha(dirs.commonDir, ref);
      if (hit) {
        head = hit.sha;
        refMs = hit.mtimeMs;
      }
    } else if (/^[0-9a-f]{40,64}$/i.test(text)) {
      head = text.toLowerCase();
    }
  } catch {
    return null;
  }
  const index = mtimeOf(path.join(dirs.gitDir, "index"));
  const dir = mtimeOf(one(treePath));
  // A tree with neither an index nor a readable HEAD is not a state this can stand for.
  if (!index && !headFile) return null;
  const parts = {
    ref: ref || (head ? "detached" : "none"),
    head: head || "none",
    indexMs: index ? index.ms : 0,
    indexSize: index ? index.size : 0,
    dirMs: dir ? dir.ms : 0,
  };
  return {
    key: `h:${parts.ref}=${parts.head}|i:${parts.indexMs}:${parts.indexSize}|d:${parts.dirMs}`,
    head,
    ref,
    // The newest git-state write this key stands for, kept for a caller that wants to say how old the key is.
    at: new Date(Math.max(headFile.ms, refMs, parts.indexMs, 0)).toISOString(),
    indexMs: parts.indexMs,
    dirMs: parts.dirMs,
  };
}

/**
 * Can this row be answered from the facts it already holds? Every refusal below is a case where a skip would show the
 * reader something the tree does not say: a live or attended tree is being written, a dirty one holds uncommitted work,
 * a stale or errored one is waiting for exactly this read, and a key older than the hold is a tree nobody re-checked.
 *
 * @param {object} prevRow the row the store holds
 * @param {object|null} stamp what treeStamp answered for the tree NOW
 * @returns {{reuse: boolean, why: string}}
 */
export function stampReuse(prevRow, stamp, { now = Date.now(), holdMs = TREE_STAMP_HOLD_MS } = {}) {
  if (!stamp || !stamp.key) return { reuse: false, why: "no stamp for this tree" };
  if (!stamp.head) return { reuse: false, why: "the tree's HEAD ref could not be resolved" };
  if (!prevRow || !prevRow.gitStamp) return { reuse: false, why: "the row has no key from a read" };
  if (prevRow.gitStamp !== stamp.key) return { reuse: false, why: "the tree's key moved" };
  if (prevRow.error) return { reuse: false, why: "the row carries an error" };
  const verdict = String(prevRow.verdict || "");
  if (verdict === "RELEASED" || verdict === "STALE") return { reuse: false, why: `the row reads ${verdict}` };
  if (prevRow.verdictStale === true) return { reuse: false, why: "the row's verdict is stale" };
  if (Number(prevRow.dirty) > 0) return { reuse: false, why: "the tree is dirty" };
  if (Number(prevRow.untracked) > 0) return { reuse: false, why: "the tree has untracked files" };
  if (prevRow.live === true) return { reuse: false, why: "the tree is live" };
  if (Number(prevRow.panelAgent?.running) > 0) return { reuse: false, why: "a panel agent is running in the tree" };
  const hold = Number(holdMs);
  if (!Number.isFinite(hold) || hold <= 0) return { reuse: false, why: "the hold is off" };
  const readAt = Date.parse(prevRow.gitReadAt || "");
  if (!Number.isFinite(readAt)) return { reuse: false, why: "the row has no read time for its key" };
  if (now - readAt > hold) return { reuse: false, why: "the key is older than the hold" };
  return { reuse: true, why: "the tree's key did not move" };
}
