// THE COLLISION SWEEP: assistants first, the reader only when the assistants cannot settle it.
//
// `lib/collisions.js` answers "are these two live trees touching the same work, and what is the evidence". This file
// turns that answer into the two things the panel does about it, on every pass:
//
//   0. SETTLE IT, FROM GIT. Most pairs have an order that makes the merge no harder, and finding it is not a judgement:
//      `merge-tree` in both directions (`lib/collision-merge.js`) answers "can this side land first" in milliseconds,
//      in the object database, with no checkout and no model. One clean direction names the order; two clean directions
//      are settled by the reader's own tie-break (lib/collisions.js `deterministicPick`); the pick is written through
//      the SAME pair-scoped store a reader's ruling uses, tagged automatic, and the composition root broadcasts it as a
//      "Ruled (automatic)" row. A settled pair files no notice and is never a card.
//   1. FILE IT. A pair the panel has just seen, or one nobody has filed yet, becomes one row in each owning
//      assistant's queue (lib/assistant/queue.js), naming the other tree, the other assistant and the shared evidence.
//      Nothing is started: the row is a notice with the files on it, so the queue's own single-writer rule and the
//      assistant both see the overlap without the panel deciding who yields. Two trees owned by ONE assistant get one
//      row (that assistant cannot coordinate with itself, and two copies of one notice is noise). Every filed row is
//      marked `notice: true` in its payload, which the queue stores on the row: a notice that is closed is counted as a
//      closed notice and never as landed work (queue row 1387).
//   2. HAND IT OVER, on exactly the three conditions the brief names, and only for a pair git cannot order (both
//      directions conflict, or the question could not be asked):
//        both-claim       both sides have their OWN open queue row claiming a shared file. The panel cannot say which
//                         of the two is the one to stop, and neither could the queue's single-writer rule;
//        no-stand-down    the pair survived a full PASS - one sweep at least `COLLISION_PASS_MS` after the one that
//                         filed it - without either side closing or parking its filed row;
//        asked            the reader pressed "bring this to me" (POST /api/collisions {op:"ask"}), or a WORKER reported
//                         it with a COLLISION line that names no row (nothing else can act on that one).
//
// A RULED PAIR STAYS RULED. The ruling lives on the record in the book, so a pair that is detected again after the
// reader ruled on it renders as auto-settled (or already ruled) - not as a fresh question - and the priority is
// broadcast to both assistants as a row once, when the ruling is made (server.js).
//
// STEP 0a SITS IN FRONT OF ALL OF IT: THE VERSION LINE. Two landings in one repo both claim the next patch above main,
// so their only shared hunk is package.json's version - settled at LAND time by rebasing onto the current main and
// keeping the higher version, and not a thing a person decides. A pair whose only shared paths are manifest version
// fields, differing in nothing but the number, is recorded as a LAND ORDER (named, kept, `stateOf` -> "ruled") and
// files no notice and asks nobody. Everything else is untouched: a shared source file, test or doc is still a
// collision, and the accounting of `gone`/`absent` records is exactly what it was.
//
// The sweep is pure about its dependencies: rows and tasks arrive as data, and the two side effects (file a row, read a
// queue) travel in as callbacks. That is what lets a unit test drive filing, stand-down and escalation without a panel,
// an assistant or a filesystem.
import {
  COLLISION_FACT_CAP,
  COLLISION_LAND_RECHECK_MS,
  COLLISION_VERSION_CAP,
  TOUCHED_DIR_CAP,
  detectCollisions,
  filingKey,
  finishedSides,
  isVersionCarrier,
  mayAskReader,
  normCollisionPath,
  pairKey,
  relationSentence,
  reportAtOf,
  settleCollision,
  taskOpen,
} from "./collisions.js";
import { readFile, readdir, stat } from "node:fs/promises";
import { execFile } from "node:child_process";

// How many un-settled pairs ONE sweep may put to git. A pair is probed only until it is settled, and a settled pair is
// never probed again, so this is a ceiling on a burst (a board opening with ten new overlaps), not a per-tick cost.
export const COLLISION_PROBE_CAP = 6;

// How many REGISTRATION questions one sweep may put to git (queue rows 1767, 1818). Bounded because the question costs
// a process: measured on this host 2026-12-31, ONE synchronous `git worktree list` held the loop 839 ms (the stack
// sampler recorded a 912 ms hold with 576 of 589 idle samples at this module's sweep frame), and the asynchronous twin
// this file runs now still pays the spawn - 40 to 121 ms of CreateProcess on the caller's thread - though not the
// child's whole life. A side whose row the scan just read needs no question at all (`hasFreshRow` below), and one list
// answers every side of its repository, so the cap only bites on a board whose rows are stale or whose trees have no
// row; a question not asked this sweep leaves the record exactly as it was for the next.
export const COLLISION_REGISTER_PROBE_CAP = 4;
// How old a scan's row may be and still answer "git lists this tree": the panel re-reads every row on its own cadence
// (seconds), and this grace is wider than any single slow pass. A tree unregistered inside it is caught by the scan's
// own reading of the folder (a leftover directory comes back `released`) or when the grace expires.
export const COLLISION_REGISTER_GRACE_MS = 10 * 60_000;

/** Back to the scheduler between two stretches of work: the one call the sweep uses to give the tick back. */
export const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

// ---- THE WORKTREE LIST, READ OFF THE LOOP (queue row 1818) ------------------------------------------------------
//
// The registration question - "is this path a tree git still registers" - is answered by `git worktree list
// --porcelain`, and the panel answered it with `execFileSync` (lib/collision-merge.js `registeredWorktrees`, cached per
// repository for half a minute at server.js `collisionRegisteredPaths`). Row 1767 bounded the calls: one per side, only
// where the scan's own rows cannot answer, at most `COLLISION_REGISTER_PROBE_CAP` per sweep. Bounding a synchronous
// wait does not make it asynchronous, though: the live panel recorded 52 holds in twenty minutes with a worst of
// 1,723 ms, and the hold finder named this file's registration probe in two of the twenty holds it kept. `execFileSync`
// waits for the child, so the loop is held for the whole life of one `git worktree list` on a repository with sixty
// trees under load (measured 839 ms on this host).
//
// So the list is asked HERE, off the loop, and remembered. Three facts make this safe to do in this module rather than
// in the composition root:
//
//   1. THE REPOSITORY OF A TREE IS ON THE TREE. A linked worktree's `.git` is a file whose one line is
//      `gitdir: <repo>/.git/worktrees/<name>`, and the main checkout's `.git` is the directory itself. Reading either
//      is two `fs/promises` calls - no process, no project registry, hundreds of microseconds.
//   2. A HOLD OF THE LIST IS INVALIDATED BY THE THING THAT CHANGES IT. Every worktree create, remove and prune adds or
//      drops one name under `<repo>/.git/worktrees`, and the list is stamped with that sorted name set. A stamp that
//      moved is a list that is re-read, so the answer is never stale for a tree that was just cut - which is the one
//      case the question exists for.
//   3. A NEGATIVE IS THE DANGEROUS ANSWER, SO IT HAS A SECOND WITNESS. `git worktree move` and `git worktree repair`
//      rewrite a tree's `.git` without changing the name set. A cached `false` therefore re-asks once when the tree's
//      own `.git` is newer than the list that answered it. A leftover directory's `.git` is older than any list taken
//      after it, so the ordinary absence costs nothing extra.
//
// The process itself is `execFile`, not `execFileSync`: node has no asynchronous CreateProcess, so the spawn is still a
// few tens of milliseconds of the caller's thread (row 1767 measured 40 to 121 ms on this host) - but the loop is no
// longer held for the child's whole life, and one spawn answers every side of that repository this sweep asks about.
// The answer is git's own, parsed the way `registeredWorktrees` parses it, so a side reads exactly as it read before.
export const COLLISION_WORKTREE_LIST_TTL_MS = 30_000;
// Repositories remembered at once: one per project on the board, plus strays. The oldest entry is evicted first, and a
// repository that falls out simply re-lists on its next ask.
const WORKTREE_LIST_CAP = 64;
const worktreeLists = new Map(); // repo (folded) -> { at, stamp, paths: Set<string> }
const worktreeListInflight = new Map(); // repo (folded) -> Promise<entry | null>

const slashPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
// The repository root a folded worktree path is cached under. `fold` is the same spelling the pair records use, so
// `normCollisionPath(side.path)` is the key that answers the map lookup.
const fold = (p) => normCollisionPath(p);
const absoluteish = (p) => p.startsWith("/") || /^[a-z]:\//i.test(p) || p.startsWith("//");

/** The `.git` directory behind a path: the directory itself, or the target of a worktree's `.git` file. */
async function gitDirOf(treePath) {
  const base = slashPath(treePath);
  if (!base) return null;
  let info = null;
  try {
    info = await stat(`${base}/.git`);
  } catch {
    return null; // a folder that is not a worktree of anything
  }
  if (info.isDirectory()) return `${base}/.git`;
  if (!info.isFile()) return null;
  let text = "";
  try {
    text = await readFile(`${base}/.git`, "utf8");
  } catch {
    return null;
  }
  const found = /^\s*gitdir:\s*(.+?)\s*$/m.exec(String(text).slice(0, 4096));
  if (!found) return null;
  const dir = slashPath(found[1]);
  // git writes an absolute path; a relative one names a directory under the tree's own folder (git's own rule).
  return absoluteish(dir) ? dir : slashPath(`${base}/${dir}`);
}

/** The repository root of a worktree, as `{ key, path }`: `key` is folded for the cache, `path` is handed to git. */
async function repoOfTree(treePath) {
  const gitDir = await gitDirOf(treePath);
  if (!gitDir) return null;
  const admin = /^(.*)\/\.git\/worktrees\/[^/]+$/i.exec(gitDir);
  if (admin) return { key: fold(admin[1]), path: admin[1] };
  const main = /^(.*)\/\.git$/i.exec(gitDir);
  if (main) return { key: fold(main[1]), path: main[1] };
  return null; // a gitdir this module does not know how to name a repository for: the probe is asked instead
}

/** The sorted names under `<gitdir>/worktrees`: what a create, a remove and a prune each move. */
async function adminStamp(gitDir) {
  try {
    return (await readdir(`${gitDir}/worktrees`)).slice().sort().join("\n");
  } catch {
    return "";
  }
}

/** `git worktree list --porcelain`, off the loop, parsed exactly as `registeredWorktrees` parses it. */
function runWorktreeList(repoPath) {
  return new Promise((resolve) => {
    try {
      execFile(
        "git",
        ["-C", repoPath, "worktree", "list", "--porcelain"],
        { timeout: 8000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
        (err, stdout) => {
          if (err) {
            resolve(null);
            return;
          }
          const paths = new Set();
          for (const line of String(stdout).split("\n")) {
            const trimmed = line.trim();
            if (trimmed.startsWith("worktree ")) paths.add(fold(trimmed.slice("worktree ".length)));
          }
          resolve(paths);
        },
      );
    } catch {
      resolve(null);
    }
  });
}

/** The remembered list for a repository, re-read when its stamp moved, its TTL ran out, or `force` says so. */
async function listOfRepo(repo, { force = false } = {}) {
  const gitDir = await gitDirOf(repo.path);
  const stamp = gitDir ? await adminStamp(gitDir) : "";
  const hit = worktreeLists.get(repo.key);
  if (!force && hit && Date.now() - hit.at < COLLISION_WORKTREE_LIST_TTL_MS && hit.stamp === stamp) return hit;
  // One spawn per repository per instant, however many sides ask: the second caller rides the first caller's child.
  const flight = worktreeListInflight.get(repo.key);
  if (flight) return await flight;
  const startedAt = Date.now();
  const running = (async () => {
    const paths = await runWorktreeList(repo.path);
    if (!paths) {
      // A git that could not answer is not an answer. A young list still speaks for the repository (its stamp was read
      // a moment ago); with none, the question is not asked and the caller answers null.
      return hit && Date.now() - hit.at < COLLISION_WORKTREE_LIST_TTL_MS ? hit : null;
    }
    const entry = { at: startedAt, stamp, paths };
    if (!worktreeLists.has(repo.key) && worktreeLists.size >= WORKTREE_LIST_CAP) {
      const oldest = worktreeLists.keys().next().value;
      if (oldest !== undefined) worktreeLists.delete(oldest);
    }
    worktreeLists.set(repo.key, entry);
    return entry;
  })();
  worktreeListInflight.set(repo.key, running);
  try {
    return await running;
  } finally {
    worktreeListInflight.delete(repo.key);
  }
}

/**
 * IS THIS PATH A WORKTREE GIT STILL REGISTERS? `true`/`false` when git answered, `null` when it did not (the path is
 * not a worktree of a repository this module can name, or git could not list). Off the loop, cached, and invalidated by
 * the stamp and by the witness described above. Exported because it is the seam the tests prove - including on a tree
 * that was cut one moment ago - and because a reader can ask the same question the sweep asks.
 *
 * A FALSE IS RE-ASKED, ONCE, WHEN THE TREE'S OWN `.git` IS NEWER THAN THE LIST. That is the tree that was cut, moved or
 * repaired after the list was taken; its absence from a list that predates it says nothing about it.
 */
export async function registeredWorktreeOf(treePath) {
  const key = fold(treePath);
  if (!key) return null;
  let entry = await worktreeListFor(treePath);
  if (!entry) return null;
  if (entry.paths.has(key)) return true;
  const witness = await gitDirMtime(treePath);
  if (Number.isFinite(witness) && witness > entry.at) {
    entry = await worktreeListFor(treePath, { force: true });
    if (!entry) return null;
  }
  return entry.paths.has(key);
}

async function worktreeListFor(treePath, { force = false } = {}) {
  const repo = await repoOfTree(treePath);
  if (!repo) return null;
  return await listOfRepo(repo, { force });
}

/**
 * THE SWEEP'S REGISTRATION QUESTION. The list answers it whenever this module can name a repository for the side - which
 * is every real tree on the board, so the synchronous probe the composition root still wires is never asked. The injected
 * probe is kept as the door for a path this module cannot place: a folder that is not a worktree of any repository, a
 * gitdir it cannot read, or a git that could not list. Answer `null` there, exactly as the probe does, because a
 * question that could not be asked must never close a record.
 */
async function registrationFor(treePath, injected) {
  const viaList = await registeredWorktreeOf(treePath);
  if (viaList !== null) return viaList;
  if (typeof injected !== "function") return null;
  return await injected(treePath);
}

/** When the tree's own `.git` was last written: git's own mark for "this tree was made, moved or repaired here". */
async function gitDirMtime(treePath) {
  try {
    return (await stat(`${slashPath(treePath)}/.git`)).mtimeMs;
  } catch {
    return null;
  }
}

/** Forget every remembered list. For a test that has just cut, moved or removed a worktree of its own. */
export function resetCollisionWorktreeList() {
  worktreeLists.clear();
  worktreeListInflight.clear();
}


// ---- THE UNTRACKED DIRECTORY, WALKED OFF THE LOOP (queue row 1767) ----------------------------------------------
//
// `touchedOf` (lib/collision-detect.js) turns an untracked DIRECTORY - git's trailing "/" - into the files under it, and
// it does it with `statSync` and a recursive `readdirSync`, capped at `TOUCHED_DIR_CAP`. That walk is the only disk read
// on the detect path, and on this board it is not small: measured 2026-12-31 over the 71 untracked-directory rows the
// panel held, one walk cost up to 77 ms (a repo's `.worktrees/`, 500 files) and the set 235 ms, and that module's own
// note records 1.8 s of every 25 s on an idle board. A synchronous walk is a wait the loop cannot leave, which is what
// the stack sampler reads as idle samples: the shape row 1758 recorded as a 560 ms anonymous frame at this file's
// detect call.
//
// So the walk happens HERE and it is asynchronous: before the detector is asked, each row's trailing-slash entries are
// replaced by the files beneath them (the same `.git` skip, the same files-and-symlinks rule, the same cap, the same
// mtime-keyed cache), and the detector then reads no disk at all. A row with no untracked directory is passed through
// untouched, so the common sweep copies nothing. The cache is keyed like `filesUnder`'s (root, path, cap) and
// invalidated by the directory's own mtime, so a directory that has not changed is not walked twice.
const UNTRACKED_CACHE_CAP = 256;
const untrackedCache = new Map(); // `${root}|${rel}|${cap}` -> { mtimeMs, files }

async function filesUnderAsync(root, rel, cap) {
  const base = String(root || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const top = String(rel || "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (!base || !top) return [];
  let stamp = null;
  try {
    stamp = (await stat(`${base}/${top}`)).mtimeMs;
  } catch {
    stamp = null;
  }
  const key = `${base}|${top}|${cap}`;
  const hit = untrackedCache.get(key);
  if (stamp !== null && hit && hit.mtimeMs === stamp) return hit.files.slice();
  const out = [];
  const walk = async (sub) => {
    if (out.length >= cap) return;
    let entries = [];
    try {
      entries = await readdir(`${base}/${sub}`, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= cap) return;
      if (entry.name === ".git") continue;
      const next = `${sub.replace(/\/+$/, "")}/${entry.name}`;
      if (entry.isDirectory()) await walk(next);
      else if (entry.isFile() || entry.isSymbolicLink()) out.push(next);
    }
  };
  await walk(top);
  if (stamp !== null) {
    if (untrackedCache.size >= UNTRACKED_CACHE_CAP) untrackedCache.delete(untrackedCache.keys().next().value);
    untrackedCache.set(key, { mtimeMs: stamp, files: out });
  }
  return out.slice();
}

/**
 * The rows the detector should see: every untracked DIRECTORY already expanded to the files under it, asynchronously.
 * Exported so a test can prove the expansion without a sweep, and so the detector's synchronous walk is never reached
 * from this file. A row that names no directory is returned as it came in (not copied).
 */
export async function withExpandedUntracked(rows = [], { cap = TOUCHED_DIR_CAP } = {}) {
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const entries = Array.isArray(row?.untrackedFiles) ? row.untrackedFiles : null;
    const rawOf = (entry) => String(entry && typeof entry === "object" ? entry.path : entry ?? "").trim();
    const hasDir = entries ? entries.some((entry) => /[\\/]$/.test(rawOf(entry))) : false;
    if (!row || !hasDir) {
      out.push(row);
      continue;
    }
    const files = [];
    for (const entry of entries) {
      const raw = rawOf(entry);
      if (!raw) continue;
      if (!/[\\/]$/.test(raw)) {
        files.push(entry);
        continue;
      }
      for (const file of await filesUnderAsync(row.path, raw, cap)) files.push(file);
    }
    out.push({ ...row, untrackedFiles: files });
  }
  return out;
}

const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const normFiles = (list) => new Set((Array.isArray(list) ? list : []).map(normCollisionPath).filter(Boolean));
const shares = (files, want) => {
  if (!files.size || !want.size) return false;
  for (const f of files) if (want.has(f)) return true;
  return false;
};

/** Is this queue row still open? A done or parked row is closed, and a closed filed row is a STAND-DOWN. */
const openTask = (t) => t && (t.state === "queued" || t.state === "running");

/**
 * The rows the panel files for one record, as payloads: one per distinct owner, each naming the other tree, the other
 * assistant and the evidence. Exported so a test reads the exact words a queue row carries.
 */
export function queueRowsFor(record = {}, { ownerOf = () => null, nameOf = (id) => id, project = null } = {}) {
  if (!record.a || !record.b) return [];
  const ownerA = ownerOf(record.a);
  const ownerB = ownerOf(record.b);
  const files = (record.files || []).slice(0, 24);
  const both = relationSentence(record.relations || [], record.b.name);
  const evidence = files.length ? files.join(", ") : both || "the two trees' branches overlap";
  const build = (mine, other, ownerMine, ownerOther) => {
    const otherName = nameOf(ownerOther) || "another assistant";
    const mineName = nameOf(ownerMine) || "an assistant";
    const shared = files.length ? `${files.length} shared file${files.length === 1 ? "" : "s"}` : "a reported overlap";
    // The task each side is working, as the record resolved it: its id, and its own title when the board read one -
    // a queue row that only knows "#12" is the notice this feature replaces with "#12 Land the card on both rows".
    const task = (side) =>
      side.taskId ? `, task #${side.taskId}${side.task?.name ? ` (${clip(side.task.name, 90)}${side.task.state ? `, ${side.task.state}` : ""})` : ""}` : "";
    return {
      assistantId: ownerMine,
      side: mine.path === record.a.path ? "a" : "b",
      title: clip(`Collision with ${other.name}: ${shared} with ${otherName}`, 200),
      detail: clip(
        [
          `The panel saw two live runs in ${project || record.project || "this project"} touching the same work.`,
          `Your side: ${mine.path} (branch ${mine.branch || "none"}${task(mine)}).`,
          `The other side: ${other.path || record.bTarget || "an unnamed tree"} (branch ${other.branch || "none"}${task(other)}), owned by ${otherName} - you are ${mineName}.`,
          `Evidence: ${evidence}.`,
          both ? `Relation: ${both}.` : "",
          "If your work should yield, close or park this row: that is standing down, and the pair does not come to the reader. If you keep it, the reader rules when neither side stands down within a pass, or when both queues claim the same files.",
        ]
          .filter(Boolean)
          .join(" "),
        4000,
      ),
      files,
      project: project || record.project || null,
      worktree: mine.path,
      other: other.path || record.bTarget || null,
      pairKey: record.key,
      // A NOTICE, NOT WORK (queue row 1387). This row names two trees and the files they share; it starts nothing and
      // cuts nothing, so its close is the answer its own detail asks for ("close or park this row: that is standing
      // down"), not a landing. The flag travels with the filing into the queue (server.js `fileCollisionRow`), the row
      // keeps it, and the counters read it so a closed notice is counted apart from landed work.
      notice: true,
    };
  };
  if (ownerA && ownerB && ownerA === ownerB) {
    // One assistant owns both trees: one row, naming BOTH sides, because a second copy of one notice is noise and this
    // assistant can never "stand down" against itself.
    const one = build(record.a, record.b, ownerA, ownerB);
    one.title = clip(`Collision inside your own trees: ${record.a.name} and ${record.b.name} overlap on ${files.length ? `${files.length} file${files.length === 1 ? "" : "s"}` : "a branch"}`, 200);
    one.detail = clip(
      `Both trees are yours: ${record.a.path} (branch ${record.a.branch || "none"}) and ${record.b.path} (branch ${record.b.branch || "none"}). Evidence: ${evidence}. ${
        both ? `Relation: ${both}. ` : ""
      }Decide which of the two yields - the panel does not rule between one assistant's own trees unless you ask it to.`,
      4000,
    );
    return [one];
  }
  const out = [];
  if (ownerA) out.push(build(record.a, record.b, ownerA, ownerB));
  if (ownerB) out.push(build(record.b, record.a, ownerB, ownerA));
  return out;
}

/**
 * The priority row a ruling broadcasts to both assistants: which side goes first, on which files. Filed once per
 * distinct owner, and only by the route that records the ruling.
 *
 * AN AUTOMATIC RULING IS STILL A RULED ROW, because the row is what makes the order take effect - an assistant reads
 * its queue, not the panel's store. It is TAGGED as automatic in the title and in the sentence, so both owning
 * assistants can tell a pick the panel made from git's answer ("Ruled (automatic): ...") from the reader's own
 * ("Ruled: ..."), and the sentence says the reader can overrule it with one press.
 */
export function rulingRowsFor(record = {}, { ownerOf = () => null, nameOf = (id) => id, project = null } = {}) {
  if (!record.ruling || !record.a || !record.b) return [];
  const first = record.ruling.pick === "a" ? record.a : record.b;
  const second = record.ruling.pick === "a" ? record.b : record.a;
  const files = (record.files || []).slice(0, 24);
  const owners = [...new Set([ownerOf(record.a), ownerOf(record.b)].filter(Boolean))];
  const auto = Boolean(record.ruling.auto);
  const reason = record.ruling.reason ? String(record.ruling.reason) : "";
  return owners.map((ownerId) => ({
    assistantId: ownerId,
    side: ownerId === ownerOf(record.a) ? "a" : "b",
    automatic: auto,
    title: clip(`${auto ? "Ruled (automatic)" : "Ruled"}: ${first.name} goes first over ${second.name}`, 200),
    detail: clip(
      `${
        auto
          ? `The PANEL settled this pair automatically, not the reader: git's own merge check on the two tips found ${
              reason || "no conflict in either direction"
            }. `
          : "The reader ruled on the collision between "
      }${record.a.path} (branch ${record.a.branch || "none"}${record.a.taskId ? `, task #${record.a.taskId}` : ""}) and ${record.b.path} (branch ${
        record.b.branch || "none"
      }${record.b.taskId ? `, task #${record.b.taskId}` : ""}): ${first.name}${first.taskId ? ` (#${first.taskId})` : ""} goes first${
        !auto && record.ruling.note ? ` - "${record.ruling.note}"` : ""
      }. ${files.length ? `The shared files: ${files.join(", ")}.` : ""} ${second.name} waits, or changes a different path, until ${first.name} has landed its work. This decision is stored against the pair: it will not be asked again.${
        auto ? " If your work should go first instead, say so - the reader can overrule this automatic pick with one press." : ""
      }`,
      4000,
    ),
    files,
    project: project || record.project || null,
    worktree: ownerId === ownerOf(record.a) ? record.a.path : record.b.path,
    other: ownerId === ownerOf(record.a) ? record.b.path : record.a.path,
    pairKey: record.key,
    // A RULED ROW IS A NOTICE TOO (queue row 1387): it names the order the panel settled, and nobody works it. Without
    // the flag, closing one would read as landed work exactly as a collision notice did (35 of them are in the live
    // store, closed, at the time this was measured).
    notice: true,
  }));
}

// Is git's stored answer still about the tips this pair stands on? The probe is reused while it is, so a conflicting
// pair does not spawn two merge-trees every tick; a new commit on either side is a new question and is asked again.
const headOf = (side) => String(side?.head || "").trim().toLowerCase();
const sameTips = (merge, pair) => {
  const a = headOf(pair?.a);
  const b = headOf(pair?.b);
  return Boolean(a && b && merge?.tips?.a && merge?.tips?.b && merge.tips.a === a && merge.tips.b === b);
};

/**
 * The sentence a LAND ORDER says: which tree carries which number, and why that already is an order. One helper so the
 * card, the record and the sweep report print the same words.
 */
function landOrderWhy(record = {}, check = {}) {
  const versions = check.versions || {};
  const pick = check.pick === "b" ? "b" : "a";
  const first = record[pick] || {};
  const second = record[pick === "a" ? "b" : "a"] || {};
  const firstName = first.name || first.path || "the first tree";
  const secondName = second.name || second.path || "the second tree";
  const firstVersion = pick === "a" ? versions.a : versions.b;
  const secondVersion = pick === "a" ? versions.b : versions.a;
  const files = (check.files || []).join(", ") || "the manifest";
  return `${files} is the only shared path and the version line is the only difference: ${firstName} carries ${firstVersion}, ${secondName} carries ${secondVersion}, and the land step rebases onto the current main keeping the higher version - so ${firstName} goes first and ${secondName} lands on top. That is a land order, not a file fight.`;
}

// ---- THE NOTICE'S CLOSE (queue row 1668) ------------------------------------------------------------------------
// A NOTICE IS A DECISION CARD, NOT WORK. This file files one per assistant per pair with `notice: true`, the queue
// counts a closed one apart from landed work, and a settled pair files none - but NOTHING CLOSED a notice when the pair
// settled on its own, so every notice sat queued until a person or an assistant swept it. Eleven stale notices sat
// queued in one assistant's queue on 2026-12-30, every one `by: panel`, most naming a worktree whose directory was
// already gone, and the digest read "17 queued" where six rows were work.
//
// THE CLOSE IS NARROW BECAUSE A CLOSED NOTICE IS A STAND-DOWN. The sweep reads a filed row that is no longer open as
// that side's own answer (`record.stoodDown`), so closing one whose pair is still live would silence the lane guard for
// a pair still colliding. A notice therefore closes ONLY when EVERY side of its pair carries settle evidence:
//
//   landed      the record is `superseded` - a side's tip was carried into main, and the commit is the evidence;
//   absent      the record's own verdict says the pair is over (every tree gone, or no longer a worktree);
//   rows-closed every side's own queue row is closed - `done` finished, `parked` abandoned;
//   trees-gone  every side's tree is gone from disk, released, or no longer a registered worktree.
//
// ONE side still live - its own row open, or no row at all while its tree is still here - leaves the notice OPEN, and
// the refusal is NAMED in the sweep's report (`noticeHeld`) instead of being silent.
//
// THE REASON IS BUILT FROM THE EVIDENCE at close: the merge commit, or which rows closed, or which trees are gone. And
// the notice's TEXT IS CORRECTED when it names a worktree that is no longer there: each gone path is marked
// "(worktree removed)" and the close sentence goes in front of the detail, so a closed row cannot keep prose that says
// a directory is live when it is not.
const CLOSE_REASON_CAP = 600; // lib/assistant/queue.js TASK_REASON_MAX, the field the close writes
const CLOSE_DETAIL_CAP = 4000; // ... and TASK_DETAIL_MAX, the field the correction rewrites

/**
 * What the pair a notice names has left to order, read side by side: one entry per side with the evidence that side is
 * settled, or the sentence that says it is still live. PURE: the task and tree reads arrive as callbacks, so a fixture
 * answers both without a queue or a disk.
 *
 * `taskOf(tree, side)` answers the queue row standing in that tree NOW (`lib/collisions.js` `owningTaskFor` returns
 * `{id, name, state, open, assistantId, assistant}`), or null; with no `taskOf` the record's own stored side task is
 * read. `treeGone(tree, side)` answers `{gone, why}` for a tree that is no longer there; with no `treeGone` no side is
 * called gone, because a sweep that did not look must not claim an absence.
 */
export function noticeSettlement(record = {}, { taskOf = null, treeGone = null } = {}) {
  const rec = record && typeof record === "object" ? record : {};
  const out = { settled: false, kind: null, sides: [], gonePaths: [], reason: "", why: "" };
  const landed = rec.superseded && typeof rec.superseded === "object" ? rec.superseded : null;
  if (landed) {
    const side = landed.side === "b" ? "b" : "a";
    const tree = rec[side] || {};
    const short = String(landed.short || landed.commit || "").slice(0, 12) || "an unnamed commit";
    out.settled = true;
    out.kind = "landed";
    out.reason = `${tree.name || tree.path || "one side of the pair"} landed into ${landed.main || "main"} as commit ${short}`;
    out.sides = [{ side, name: tree.name || null, path: tree.path || null, state: "landed", settled: true, task: null, evidence: out.reason }];
    return out;
  }
  // A VERDICT IS A SETTLE. `absent` is the book's own answer that there is no second side left to order, and its
  // sentence already names the evidence ("every tree this record names is gone", or the tree that is not a worktree).
  if (rec.absent && typeof rec.absent === "object") {
    out.settled = true;
    out.kind = "absent";
    out.reason = String(rec.absent.why || "").trim() || "every tree this record names is gone";
    // WHICH PATH THE TEXT MAY MARK IS STILL A SEPARATE QUESTION. The verdict says the pair is over, and it can name
    // ONE leftover directory while the other side's folder is still there - so only a side the probe calls gone is
    // marked "(worktree removed)" in the corrected text.
    out.sides = ["a", "b"]
      .filter((side) => rec[side]?.path)
      .map((side) => {
        const gone = typeof treeGone === "function" ? treeGone(rec[side], side) || null : null;
        return { side, name: rec[side].name || null, path: rec[side].path, state: gone?.gone === true ? "gone" : "absent", gone: gone?.gone === true, settled: true, task: null, evidence: "" };
      });
    out.gonePaths = out.sides.filter((side) => side.gone === true).map((side) => side.path);
    return out;
  }
  const sides = [];
  for (const side of ["a", "b"]) {
    const tree = rec[side];
    if (!tree?.path) continue;
    const gone = typeof treeGone === "function" ? treeGone(tree, side) || null : null;
    const asked = typeof taskOf === "function" ? taskOf(tree, side) : null;
    const task = asked || tree.task || null;
    const state = task?.state ? String(task.state).trim().toLowerCase() || null : null;
    // `open: null` is "the board does not know" and is never read as closed (lib/collisions.js `sideTaskOf`).
    const open = task ? (task.open === true || task.open === false ? task.open : state ? taskOpen(state) : null) : null;
    const closed = open === false;
    const evidence = [];
    if (closed) evidence.push(`task #${task.id}${task.name || task.title ? ` (${clip(String(task.name || task.title), 80)})` : ""} is ${state || "closed"}`);
    if (gone?.gone === true) evidence.push(String(gone.why || "").trim() || `${tree.name || tree.path} is gone`);
    sides.push({
      side,
      name: tree.name || null,
      path: tree.path,
      state: closed ? (state === "parked" ? "abandoned" : "done") : gone?.gone === true ? "gone" : "live",
      gone: gone?.gone === true,
      settled: closed || gone?.gone === true,
      task: task ? { id: Number(task.id) || null, state, open } : null,
      evidence: evidence.join(" and "),
    });
  }
  out.sides = sides;
  // The paths whose text is now a lie: a side can be BOTH closed and gone, and its own prose still names the directory.
  out.gonePaths = sides.filter((side) => side.gone === true).map((side) => side.path);
  if (!sides.length) {
    out.why = "the record names no tree on either side, so there is no pair whose settle could be read";
    return out;
  }
  const live = sides.filter((side) => !side.settled);
  if (live.length) {
    out.why = `still live: ${live
      .map((side) => (side.task ? `${side.name || side.path} (task #${side.task.id} ${side.task.state || "in an unknown state"})` : `${side.name || side.path} (no queue row, and its tree is still here)`))
      .join(", ")}`;
    return out;
  }
  out.settled = true;
  out.kind = sides.every((side) => side.gone === true)
    ? "trees-gone"
    : sides.every((side) => side.state === "done" || side.state === "abandoned")
      ? "rows-closed"
      : "settled";
  out.reason = sides.map((side) => side.evidence).filter(Boolean).join("; ");
  return out;
}

/** The sentence a notice closes with: the evidence first, then what the close means for the row's own count. */
export function noticeCloseReason(settlement = {}) {
  const why = String(settlement?.reason || "").trim();
  return clip(
    `The pair settled: ${why || "nothing is left to order"}. Closed automatically by the collision sweep; this row is a notice, never landed work.`,
    CLOSE_REASON_CAP,
  );
}

/**
 * The notice's own text, corrected for the close. Each path the pair named that is no longer there is marked
 * "(worktree removed)", and the close sentence goes in FRONT of the detail so the row still says why it closed when the
 * queue clips the field. Returns null when the text names no gone path: then the row keeps its words and the close
 * reason carries the whole answer.
 */
export function noticeCloseDetail({ detail = "", gone = [], reason = "" } = {}) {
  const text = String(detail || "").trim();
  if (!text) return null;
  const paths = [...new Set((Array.isArray(gone) ? gone : []).map((p) => String(p || "").trim()).filter(Boolean))];
  let corrected = text;
  const marked = [];
  for (const p of paths) {
    if (!corrected.includes(p)) continue;
    corrected = corrected.split(p).join(`${p} (worktree removed)`);
    marked.push(p);
  }
  if (!marked.length) return null;
  return clip(
    `${String(reason || "").trim()} Its own text named ${marked.length === 1 ? "a worktree" : "worktrees"} this pair no longer has, so each such path is marked (worktree removed). ${corrected}`,
    CLOSE_DETAIL_CAP,
  );
}

/**
 * THE FILING KEY FOR A PAIR THAT HAS BEEN FILED BEFORE. `addTask` reuses the row that already carries a key, and a
 * CLOSED notice carries its key forever - so a pair detected again after its notice was answered would be handed back
 * the closed row, recorded as `filed`, and stood down on the very next sweep. That is the lane guard silenced for a
 * pair that is colliding again, which is the one thing this close path must never do. The base key stands while no row
 * carries it, or while the row carrying it is still OPEN (a restart's second sweep must find its own notice); once
 * that row is closed the key moves on to `:2`, `:3`, ... and the pair gets a notice of its own.
 */
export function filingKeyFor(kind, key, assistantId, existing = []) {
  const base = filingKey(kind, key, assistantId);
  if (!base) return base;
  const rows = (Array.isArray(existing) ? existing : []).filter((row) => row && String(row.carriedKey || "").trim());
  const holder = rows.find((row) => String(row.carriedKey).trim() === base);
  if (!holder || holder.open !== false) return base;
  const taken = new Set(rows.map((row) => String(row.carriedKey).trim()));
  for (let n = 2; n < 100; n += 1) {
    const next = `${base}:${n}`;
    if (!taken.has(next)) return next;
  }
  return base;
}

/**
 * One sweep. Returns a small report - the pairs seen, the rows filed, the pairs handed over - which the route and the
 * tests read; nothing in it is a second source of truth.
 *
 * `rows` must carry `project` (server.js `rowsWithProject`). `ownerOf(side)` answers the assistant id that owns a tree
 * (server.js: locks.owner, defaulting to #1). `taskFor(row)` answers the queue row that owns that tree, as
 * `lib/collisions.js` `owningTaskFor` returns it (`{id, name, state, open, assistantId, assistant}`), or null -
 * `taskIdFor(row)` is the older id-only seam and is still read when no `taskFor` is given. `tasksFor(assistantId)`
 * answers that assistant's queue rows as plain objects (`{id, state, files, title}`). `fileQueue(payload)` writes one
 * row and answers `{taskId}` or null. `closeQueue(payload)` closes one FILED NOTICE (`{assistantId, taskId, reason,
 * detail}`) and answers `{ok, taskId}` or `{error}`; it is the composition root's write, so the close path stays pure
 * and a fixture can read the whole close without a queue file. `probeMerge(pair)` asks git which direction (if either)
 * is clean, as `lib/collision-merge.js` `probePairMerge` answers it, or its async twin `probePairMergeAsync` in the
 * same file: the answer may be a VALUE OR A PROMISE and both are awaited here (queue rows 1715 and 1731),
 * so the composition root can wire either and the panel's thread is not held by a merge-tree. With no probe wired the
 * sweep behaves exactly as it did before automatic settling existed, because a panel that cannot ask git must not
 * pretend it did. Each probed pair is wrapped in the `collision merge probe` phase, so a merge question that does hold
 * the loop - a synchronous probe, a test's own wiring - is NAMED rather than reading `no synchronous phase`.
 *
 * ONE WRITE FOR MANY FILINGS (queue row 1681). `fileQueue` may be a draft - the screenshot of a queue, not a write - and
 * `flushQueue()` is then the ONE call that lands every row it drafted; it answers `{written, failed}`, and a failed row
 * is dropped from the book and reported instead of being left as a notice nobody can see. A sweep with no `flushQueue`
 * writes each row in its own `fileQueue` call, exactly as before, so a unit test and the canary are unaffected.
 *
 * `measure(name, fn)` is the panel's synchronous-phase wrapper (`lib/sync-timing.js`), injected so the sweep's own
 * stretches - detection, each filing, each reported note's git probes, the batched queue write, a notice close - are
 * NAMED when one of them holds the loop. Optional: without it every call runs unwrapped and the sweep behaves as it did.
 *
 * TWO MORE FACTS, for a worker's own note: `probeShared(pair)` measures the files both branches changed against their
 * merge base (`probeSharedFiles` / its async twin `probeSharedFilesAsync`), and `probeLanded(side, {main})` says whether
 * that side's tip is already in main and which commit landed it (`probeLanded`). `mainFor(project)` names the project's
 * main branch. All three are optional: a sweep without them files notes exactly as before and simply does not claim the
 * evidence or the landing. `probeShared` may answer a value or a promise - both are awaited here (queue row 1691), so
 * the composition root can wire the async twin and the panel's thread is not held by git.
 *
 * `treeExists(path)` is the fourth probe, and it answers the absence question: a record waiting on the reader whose
 * EVERY side is gone from disk leaves the count with no ruling. Optional for the same reason the others are - a sweep
 * that did not look must not claim an absence - and only records already in the reader state are asked about.
 *
 * THE FIFTH PROBE IS THE VERSION LINE. `probeVersionOnly(pair)` reads both sides' copies of the paths a pair shares and
 * answers `classifyVersionOnly`'s verdict (`lib/collision-merge.js`). A pair whose only shared paths are manifest version
 * fields, differing in nothing but the number, is a LAND ORDER: kept, named, answered by the standing landing rule, and
 * never handed to the reader. `treeRegistered(path)` is the sixth: `true`/`false` from `git worktree list`, or null
 * when the question was not asked. A pair with a side git no longer registers is ABSENT - a leftover directory cannot
 * be a second side - and the sweep marks it so instead of leaving it in the reader count. IT IS ASKED ONCE PER SWEEP,
 * ONLY WHERE THE SCAN'S OWN ROWS CANNOT ANSWER, AND AT MOST `COLLISION_REGISTER_PROBE_CAP` TIMES (queue row 1767): the
 * probe is a synchronous `git` process, and asking it per record was a hold the loop could not leave. Like the probes
 * above, its answer may be a value or a promise. THE ANSWER NO LONGER COMES FROM THE COMPOSITION ROOT AT ALL (queue row
 * 1818): this module reads `git worktree list --porcelain` itself through `execFile`, caches it per repository and
 * invalidates it when a worktree is created, removed or pruned, so the injected probe is asked only for a path whose
 * repository this module cannot name. See the `registeredWorktreeOf` note above the untracked-directory walk.
 */
// ASYNC because the landing probe inside it is: `probeLanded` asks git up to seven times per pair and used to do it
// with `execFileSync`, holding the panel's only thread for 1.5-2.5s on every ten-second sweep (measured 2026-11-25).
// The sweep's own work is unchanged - it awaits the same answers, in the same order.
export async function sweepCollisions({
  rows = [],
  book,
  now = Date.now(),
  ownerOf = () => null,
  nameOf = (id) => id,
  taskFor = null,
  taskIdFor = null,
  tasksFor = () => [],
  fileQueue = null,
  flushQueue = null,
  closeQueue = null,
  probeMerge = null,
  probeShared = null,
  probeLanded = null,
  probeVersionOnly = null,
  mainFor = () => null,
  treeExists = null,
  treeRegistered = null,
  project = null,
  measure = null,
} = {}) {
  if (!book) throw new Error("sweepCollisions needs the collision book");
  // EVERY STRETCH THAT CAN HOLD THE LOOP IS NAMED (queue row 1681). The sweep's synchronous work - detection, one filing
  // per pair, the git probes behind a reported note's evidence, the one queue write the filings are batched into - never
  // passed through a phase wrapper, so a hold it caused was recorded with no phase at all. `measure` is the panel's own
  // `syncTiming.measure`, injected so this module stays pure and a unit test can count what was wrapped. Without it every
  // call runs exactly as it did.
  const measured = (name, fn) => (typeof measure === "function" ? measure(name, fn) : fn());
  // BETWEEN RECORDS, THE LOOP IS GIVEN BACK. A reported note's evidence costs up to five `git` calls per record, and
  // twenty-five of those in one stretch is a multi-second hold on a loaded host (measured: 4.9 s for six records). The
  // probes are the same probes and the records are measured in the same order; the only change is that the loop returns
  // to the scheduler between two records instead of chaining them.
  const yieldLoop = nextTurn;
  // THE ROWS THE DETECTOR SEES CARRY NO SYNCHRONOUS DISK READ (queue row 1767). `detectCollisions` reaches `filesUnder`
  // for every untracked DIRECTORY of a live row, and that walk is `statSync` + `readdirSync`. Expanding the directories
  // here first - asynchronously, cached by mtime - leaves the detector a pure function of the rows, which is what its
  // own module note says it wants to be ("never a repository, never the store").
  const prepared = await withExpandedUntracked(rows);
  // THE TASK EACH SIDE IS ABOUT. The pair record names the queue row standing in each tree - its id, its own title,
  // its state and whose queue holds it - so a reader can tell two agents on the SAME work from two agents merely both
  // landing into main. The resolver is the composition root's (server.js reads every assistant's queue and matches on
  // the row's own `worktree` field), and a row with no owning task is a side with no task row - never a guess.
  const withTasks = (list) =>
    taskFor || taskIdFor
      ? [...list].map((row) => {
          const resolved = taskFor ? taskFor(row) : null;
          const task = resolved && typeof resolved === "object" ? resolved : null;
          const raw = Number(task ? task.id : taskIdFor ? taskIdFor(row) : null);
          const taskId = Number.isInteger(raw) && raw > 0 ? raw : null;
          const next = { ...row };
          if (task) next.task = task;
          if (taskId) next.taskId = taskId;
          return next;
        })
      : [...list];
  const pairs = measured("collision detect", () => detectCollisions(withTasks(prepared)));
  // ... AND BACK TO THE SCHEDULER BEFORE THE FIRST PROBE (queue row 1767). Detection is synchronous by contract, so it is
  // one stretch however small it is; giving the tick back here keeps it from chaining onto the version reads below.
  await yieldLoop();
  // ---- 0a. THE VERSION LINE, read before git is asked anything ---------------------------------------------------
  // A pair whose only shared paths are manifest version fields, differing in nothing but the number, is not a file
  // fight: every landing here claims the next patch above main, so three live trees holding 1.155.5, 1.155.6 and
  // 1.156.0 are three pairs that all "share" package.json and disagree about nothing a person could arbitrate. The land
  // step settles them already (rebase onto the current origin/main and keep the higher version), so the pair becomes a
  // LAND ORDER - named, kept, counted as answered - and asks nobody. Only a pair EVERY shared path of which is a
  // version carrier is worth reading: one that also shares a source file, a test or a doc is an ordinary collision by
  // inspection, and reaches the reader exactly as it did before this classification existed.
  const versionChecks = new Map();
  if (typeof probeVersionOnly === "function") {
    let asked = 0;
    for (const pair of pairs) {
      if (asked >= COLLISION_VERSION_CAP) break;
      const known = book.get(pair.key);
      if (known?.superseded) continue;
      // A ruling that is not this reading (the reader's own, or git's merge order) outranks it: an answer already given
      // is not re-opened by a measurement.
      if (known?.ruling && known.ruling.basis !== "version") continue;
      if (known?.autoWithheld) continue;
      const files = pair.files || [];
      if (!files.length || !files.every(isVersionCarrier)) {
        // A pair that WAS a land order and now shares something that is not a manifest version field is not one any
        // more. The reading is stated here so the pair loop below withdraws the order and the ordinary path takes over.
        if (known?.ruling?.basis === "version" && files.length) {
          versionChecks.set(pair.key, {
            ok: true,
            at: new Date(now).toISOString(),
            versionOnly: false,
            files,
            versions: null,
            pick: null,
            why: `${files.find((file) => !isVersionCarrier(file))} is not a manifest version field`,
          });
        }
        continue;
      }
      // THE READING IS TAKEN EVERY SWEEP, and it is cheap by construction: a few small file reads and no git process,
      // unlike the merge probe (which is cached because it costs two `merge-tree` runs). A bump is committed by the land
      // step but a worker can also be holding one dirty, and a dependency line can appear under a tip that has not
      // moved - so the answer is re-read rather than inferred from the tips. The book is only rewritten when the
      // reading CHANGES (`CollisionBook.rememberVersionCheck`), so an unchanged board stays an unchanged file.
      asked += 1;
      let got = null;
      try {
        // AWAITED, LIKE THE MERGE AND FACT PROBES (queue rows 1715, 1691): the panel wires a synchronous version probe
        // today (two small file reads per pair, a few milliseconds), and the seam takes an async twin without this call
        // moving - the phase name is what makes a synchronous probe visible in the slow-phase log (queue row 1767).
        got = await measured("collision version probe", () => probeVersionOnly(pair));
      } catch (err) {
        got = { ok: false, versionOnly: false, why: String((err && err.message) || err) };
      }
      versionChecks.set(pair.key, got || { ok: false, versionOnly: false, why: "the probe answered nothing" });
      // ... AND A TURN BETWEEN TWO PAIRS: the reads are small, but they are the loop's, and a burst of six is the shape
      // the version line's own cap allows.
      await yieldLoop();
    }
  }
  // ---- 0. THE MERGE QUESTION, asked BEFORE anything is filed. git decides whether this pair is the reader's at all:
  // one clean direction, or two, is an order the panel can take; only two conflicting directions are a card. A record
  // that already carries a ruling, has been handed to the reader, whose automatic pick the reader withdrew, or that is
  // already quiet (a stand-down, a finished side) is never probed - that is what makes a re-detected pair ask nothing
  // the second time. A probe that cannot answer is stored as it answered, so the card can say git could not decide.
  const merges = new Map();
  if (typeof probeMerge === "function") {
    let asked = 0;
    for (const pair of pairs) {
      if (asked >= COLLISION_PROBE_CAP) break;
      const known = book.get(pair.key);
      if (known && (known.ruling || known.readerAt || known.autoWithheld || known.superseded)) continue;
      if (known && (known.stoodDown.a || known.stoodDown.b || finishedSides(known).length)) continue;
      // A pair the version reading already answered is not a merge question: git would only report the version line it
      // always reports, and the order is the land step's, not git's.
      if (versionChecks.get(pair.key)?.versionOnly === true) continue;
      // The last answer is reused while the two tips it was read at are the tips the pair still stands on.
      if (known && sameTips(known.merge, pair)) continue;
      asked += 1;
      try {
        // AWAITED, BECAUSE THE PROBE MAY BE THE ASYNC TWIN (queue row 1715). `measured` is the phase wrapper, so a
        // synchronous probe is still timed whole and still NAMED when it holds the loop; the async twin returns a
        // promise, the wrapper times its creation, and the merge-tree pair runs off the panel's thread while this
        // awaits. Either way the phase has a name - `collision merge probe` - which is the defect row 1715 closes:
        // a merge question that held the loop was recorded as `no synchronous phase`, so the gate could not see it.
        merges.set(pair.key, await measured("collision merge probe", () => probeMerge(pair)));
      } catch (err) {
        merges.set(pair.key, { ok: false, at: new Date(now).toISOString(), error: String((err && err.message) || err) });
      }
      // ... AND BACK TO THE SCHEDULER BEFORE THE NEXT PAIR. Six pairs is up to fifty-four git processes; the loop's own
      // work between them is a map write, and giving the tick back is what keeps a hold from chaining them.
      await yieldLoop();
    }
  }
  const seen = new Set(pairs.map((p) => p.key));
  // One row per tree path, built once: the absence question and the two measured facts both ask it, and a tree with no
  // row at all is exactly what "gone" looks like from here.
  const rowByPath = new Map();
  for (const row of rows || []) {
    if (!row?.path) continue;
    const key = normCollisionPath(row.path);
    if (key && !rowByPath.has(key)) rowByPath.set(key, row);
  }
  const report = {
    at: new Date(now).toISOString(),
    pairs: pairs.length,
    filed: [],
    settled: [],
    escalated: [],
    stoodDown: [],
    finished: [],
    measured: [],
    superseded: [],
    gone: [],
    // The version line: pairs named as LAND ORDERS this sweep, and orders withdrawn because the overlap stopped being
    // a version line alone. Both are read by the route and by the tests; neither is a second source of truth.
    landOrder: [],
    landOrderWithdrawn: [],
    // THE NOTICE'S CLOSE: the filed notices this sweep closed (with the evidence the close names) and the ones it
    // looked at and LEFT OPEN, with the sentence why. A refusal that is not in this report is a refusal nobody can see.
    noticeClosed: [],
    noticeHeld: [],
  };
  // Every pair the detector still sees gets its record, its automatic ruling when git can make one, its filing, its
  // stand-down check and its escalation test - in that order, because the reading of a queue row is what the last two
  // ask about.
  // What this pass FILED, so the one batched queue write below can drop a row it could not keep and say which pair it
  // was (queue row 1681).
  const filedThisPass = [];
  for (const pair of pairs) {
    // A PAIR A LANDING HAS ALREADY CONSUMED IS HISTORY. It is still detected (both trees are live and touch the same
    // path until one is released), but it is not a notice, not a pass and not a question: the record keeps the commit
    // that ended it and the row draws it as history. Re-filing it would put a settled pair back in both queues.
    const knownPair = book.get(pair.key);
    if (knownPair?.superseded) {
      seen.add(pair.key);
      continue;
    }
    const { record, passTicked } = book.upsertDetected({ ...pair, merge: merges.get(pair.key) || null }, now);
    seen.add(record.key);
    // ---- 0a. THE LAND ORDER, on top of the settling git does. A version-only overlap is named and kept - one record,
    // both trees, the manifest they share - and answered by the standing landing rule rather than by a person. A pair
    // that WAS a land order and no longer is (a source file joined the overlap, a dependency line appeared) has the
    // order withdrawn here, and everything below runs exactly as it would have without the classification.
    const versionCheck = versionChecks.get(pair.key);
    if (versionCheck) {
      book.rememberVersionCheck(record.key, { ...versionCheck, tips: { a: headOf(record.a), b: headOf(record.b) } }, now);
      if (versionCheck.ok === true && versionCheck.versionOnly === true) {
        if (record.ruling?.basis !== "version") {
          const ordered = book.markLandOrder(record.key, {
            pick: versionCheck.pick,
            files: versionCheck.files,
            versions: versionCheck.versions,
            why: landOrderWhy(record, versionCheck),
            at: now,
          });
          if (ordered) {
            const first = ordered[versionCheck.pick === "b" ? "b" : "a"];
            report.landOrder.push({
              pairKey: record.key,
              pick: versionCheck.pick,
              name: first?.name || null,
              versions: versionCheck.versions || null,
              files: versionCheck.files || [],
            });
            continue;
          }
        } else {
          // Already answered as a land order: the record keeps the order and this sweep has nothing to add to it.
          continue;
        }
      } else if (record.ruling?.basis === "version") {
        book.withdrawLandOrder(record.key, { at: now, reason: versionCheck.why });
        report.landOrderWithdrawn.push({ pairKey: record.key, why: versionCheck.why || null });
      }
    }
    // ---- 0b. SETTLE IT. git's two answers become an order through the SAME pair-scoped store a reader's ruling
    // uses, tagged automatic; a settled pair files no notice and asks nobody, because the Ruled row the composition
    // root broadcasts is what makes the order take effect.
    if (!record.ruling && !record.readerAt && !record.autoWithheld && !record.stoodDown.a && !record.stoodDown.b && !finishedSides(record).length) {
      const settled = settleCollision(record);
      if (settled.pick) {
        const ruled = book.rule(record.key, { pick: settled.pick, by: "auto", auto: true, reason: settled.reason, basis: settled.basis, rule: settled.rule, why: settled.why, at: now });
        if (ruled.ok) {
          const first = settled.pick === "a" ? record.a : record.b;
          report.settled.push({ pairKey: record.key, pick: settled.pick, name: first?.name || null, why: settled.why, basis: settled.basis, rule: settled.rule, reason: settled.reason });
          continue;
        }
      }
    }
    // ---- 1. file it, once per owner, if the book has not already done so. A pair that is already RULED files no
    // notice: the ruling row is what makes the order take effect, and a notice saying "the reader rules when nobody
    // stands down" beside a settled pair would be a second, contradictory row.
    const wanted = record.ruling ? [] : queueRowsFor(record, { ownerOf, nameOf, project });
    for (const payload of wanted) {
      if (record.filed[payload.assistantId]) continue;
      if (typeof fileQueue !== "function") continue;
      let filed = null;
      try {
        filed = measured("collision filing", () => fileQueue(payload));
      } catch (err) {
        filed = null;
        report.filed.push({ pairKey: record.key, assistantId: payload.assistantId, error: String((err && err.message) || err) });
      }
      if (filed && filed.taskId) {
        record.filed[payload.assistantId] = { taskId: filed.taskId, at: new Date(now).toISOString(), side: payload.side, tree: payload.worktree };
        report.filed.push({ pairKey: record.key, assistantId: payload.assistantId, taskId: filed.taskId, side: payload.side });
        filedThisPass.push({ record, assistantId: payload.assistantId, taskId: filed.taskId });
      }
    }
    // ---- 2. did a side stand down? A filed row that is no longer open is the assistants' own answer.
    const wantedFiles = normFiles(record.files);
    const tasksByOwner = new Map();
    const tasksOf = (id) => {
      if (!id) return [];
      if (!tasksByOwner.has(id)) tasksByOwner.set(id, tasksFor(id) || []);
      return tasksByOwner.get(id);
    };
    for (const side of ["a", "b"]) {
      const who = ownerOf(record[side]);
      const entry = record.filed[who];
      if (!who || !entry || record.stoodDown[side]) continue;
      const task = tasksOf(who).find((t) => Number(t.id) === Number(entry.taskId));
      if (task && !openTask(task)) {
        book.standDown(record.key, side, { taskId: entry.taskId, state: task.state }, now);
        report.stoodDown.push({ pairKey: record.key, side, taskId: entry.taskId, state: task.state });
      }
    }
    if (record.ruling || record.readerAt) continue;
    // A SIDE WHOSE OWN TASK IS FINISHED has stood down in substance: the work the collision was about has been laid
    // down, so the pair is not a question for the reader even when nobody closed a filed notice. Derived from the side
    // tasks on every sweep and never written, so work that starts again in that tree comes back as a live pair.
    const finished = finishedSides(record);
    if (finished.length) {
      report.finished.push({ pairKey: record.key, sides: finished.map((f) => f.side), tasks: finished.map((f) => f.taskId), states: finished.map((f) => f.state) });
      continue;
    }
    // ---- 3. the reader's turn: both sides claiming, or a full pass with nobody standing down
    const filedIds = new Set(Object.values(record.filed).map((f) => Number(f.taskId)));
    const claimsOf = (side) => {
      const who = ownerOf(record[side]);
      if (!who) return false;
      return tasksOf(who).some((t) => openTask(t) && !filedIds.has(Number(t.id)) && shares(normFiles(t.files), wantedFiles));
    };
    const bothClaim = Boolean(wantedFiles.size) && claimsOf("a") && claimsOf("b");
    const stoodDown = Boolean(record.stoodDown.a || record.stoodDown.b);
    // ONLY A PAIR GIT CANNOT ORDER REACHES THE READER. A pair with a clean direction was settled above, so what is
    // left here is both-directions-conflicting (`mayAskReader`), a probe that could not answer, or a pick the reader
    // withdrew - and a card for any of those is the reader asking to be shown the one he is about to decide.
    const mayAsk = mayAskReader(record);
    let why = null;
    if (mayAsk && bothClaim) why = "both-claim";
    else if (mayAsk && passTicked && record.passes > 1 && !stoodDown) why = "no-stand-down";
    if (why) {
      book.escalate(record.key, { why, at: now });
      report.escalated.push({ pairKey: record.key, why });
    }
  }
  // A reported note has no detection of its own: it is still a collision record, and it still needs its filing and its
  // pass (a note with no counterpart was already handed over by the book).
  for (const record of book.all()) {
    if (record.source !== "reported" || seen.has(record.key)) continue;
    if (record.superseded) continue;
    const wanted = queueRowsFor(record, { ownerOf, nameOf, project });
    for (const payload of wanted) {
      if (record.filed[payload.assistantId] || typeof fileQueue !== "function") continue;
      let filed = null;
      try {
        filed = measured("collision filing", () => fileQueue(payload));
      } catch (err) {
        filed = null;
        report.filed.push({ pairKey: record.key, assistantId: payload.assistantId, error: String((err && err.message) || err) });
      }
      if (filed && filed.taskId) {
        record.filed[payload.assistantId] = { taskId: filed.taskId, at: new Date(now).toISOString(), side: payload.side, tree: payload.worktree };
        report.filed.push({ pairKey: record.key, assistantId: payload.assistantId, taskId: filed.taskId, side: payload.side });
        filedThisPass.push({ record, assistantId: payload.assistantId, taskId: filed.taskId });
      }
    }
  }
  // ---- 1b. THE FILINGS LAND IN ONE WRITE (queue row 1681) ------------------------------------------------------
  // Every notice this sweep filed was drafted against one read of its queue; this is the write. It runs HERE, after the
  // last filing call and before anything reads a queue again, and it is a no-op for a sweep that filed nothing. A write
  // that fails drops the filings it could not keep - the record forgets the id it was handed, and the report says which
  // pairs those were - so the next sweep files them again instead of leaving a book entry for a notice nobody can see.
  if (typeof flushQueue === "function" && filedThisPass.length) {
    let flushed = null;
    try {
      flushed = measured("collision queue write", () => flushQueue());
    } catch (err) {
      flushed = { failed: filedThisPass.map((f) => ({ ...f, error: String((err && err.message) || err) })) };
    }
    for (const bad of flushed?.failed || []) {
      const entry = filedThisPass.find((f) => String(f.assistantId) === String(bad.assistantId) && Number(f.taskId) === Number(bad.taskId));
      if (!entry) continue;
      if (entry.record.filed) delete entry.record.filed[entry.assistantId];
      report.filed.push({
        pairKey: entry.record.key,
        assistantId: entry.assistantId,
        taskId: bad.taskId,
        error: String(bad.error || "the queue write refused this row"),
      });
    }
  }
  // ---- 3a. THE REGISTRATION ANSWERS, ASKED ONLY WHERE THE ROWS CANNOT ANSWER (queue row 1767) -------------------
  //
  // Step 3b and step 5 both used to call `treeRegistered` - `git worktree list` through `execFileSync` - for every side
  // of every record waiting on the reader, once per record, and that is the synchronous wait row 1758 recorded as
  // `sweepCollisions` holding the loop 518 ms with half its samples idle. Measured on this host 2026-12-31, ONE such
  // call took 839 ms (a repository with sixty worktrees, under load) and the sampler logged a 912 ms hold with 576 of
  // 589 samples idle at this file's sweep frame: a process the loop waits for, not JS.
  //
  // So the question is asked ONCE per side, here, and only for a side the rows cannot answer for. The scan builds its
  // rows from `git worktree list --porcelain` (lib/project.js), so a side whose row the scan stamped inside
  // `COLLISION_REGISTER_GRACE_MS` and which is not marked `released` IS a registered worktree: asking git again would
  // spend a process to learn what the row already says. What is left is the ambiguous side - no row, or a row older than
  // the grace - and those are capped at `COLLISION_REGISTER_PROBE_CAP` per sweep, each followed by a turn. A side the
  // cap leaves unasked answers `null` ("not asked"), which step 3b and step 5 read as "not gone": the record keeps its
  // state for one more sweep rather than being closed on a guess, which is the same rule the probes already follow for a
  // read that failed.
  //
  // AND THE PROCESS IS NO LONGER WAITED FOR ON THE LOOP (queue row 1818). The question goes to `registrationFor`, which
  // reads the repository's worktree list with `execFile`, caches it and invalidates it when a worktree is created,
  // removed or pruned - so a call that used to hold the panel's only thread for the child's whole life (839 ms measured,
  // 1,723 ms worst on the live panel) now holds it only for the spawn. Everything below is unchanged: one answer per
  // side, the same cap, the same turn between two questions, and the same `null` when the question could not be asked.
  const registration = new Map(); // normalised path -> true | false | null (not asked)
  {
    let probes = 0;
    for (const rec of book.all()) {
      if (rec.superseded || rec.ruling || rec.absent) continue;
      // The two readers of the answer: step 3b (a record waiting on the reader) and step 5 (any record with a filed
      // notice). A record neither of them asks about costs no question.
      if (!rec.readerAt && !Object.keys(rec.filed || {}).length) continue;
      for (const side of [rec.a, rec.b]) {
        const key = side?.path ? normCollisionPath(side.path) : "";
        if (!key || registration.has(key)) continue;
        const row = rowByPath.get(key);
        const scannedAt = Date.parse(row?.scannedAt || "");
        if (row && !row.released && Number.isFinite(scannedAt) && now - scannedAt <= COLLISION_REGISTER_GRACE_MS) {
          registration.set(key, true);
          continue;
        }
        if (typeof treeRegistered !== "function" || probes >= COLLISION_REGISTER_PROBE_CAP) {
          registration.set(key, null);
          continue;
        }
        probes += 1;
        let answer = null;
        try {
          // VALUE OR PROMISE, like every other probe in this sweep (queue rows 1715, 1691, 1731): what is measured here
          // is the SYNCHRONOUS stretch the call made before it answered, and the promise (when there is one) is awaited
          // below, where the loop is free. `registrationFor` prefers this module's own off-the-loop list and asks the
          // injected probe only when it cannot name a repository for the side (queue row 1818).
          answer = await measured("collision registration probe", () => registrationFor(side.path, treeRegistered));
          if (answer && typeof answer.then === "function") answer = await answer;
        } catch {
          answer = null; // a failed read proves nothing: not gone, not registered
        }
        registration.set(key, answer === false ? false : answer === true ? true : null);
        await yieldLoop();
      }
    }
  }
  // ---- 3b. A RECORD WHOSE EVERY SIDE IS GONE IS OVER ------------------------------------------------------------
  // THE BADGE MUST NOT OUTLIVE THE WORK. A record can sit in the reader state after both of its trees have been
  // removed: nothing detects the pair any more, so nothing re-files it, and `closeUndetected` keeps it precisely
  // because it is waiting on the reader - which is the reading it will never get, because there is no second side left
  // to order. The same goes for a worker's reported note whose own tree was removed. No ruling is needed to stop a
  // badge for work that is over: every side is absent, so the record becomes a verdict and leaves the count by itself.
  //
  // Asked only through a probe, like the merge and landing questions: a sweep that cannot read the disk must not claim
  // an absence, and the unit fixtures use paths that are not on it. `rows` answers it too - a row the scan marked
  // RELEASED is a path that is not this project's tree any more, whatever is left in the folder.
  //
  // A SECOND KIND OF ABSENT, WHICH THE DISK CANNOT SEE: A LEFTOVER DIRECTORY. A tree git no longer registers cannot
  // stand down, land or answer a ruling - its branch can be deleted and its folder can be held by a dead run's child, so
  // `git worktree remove` refuses with "Permission denied" and the directory survives with nothing behind it. The
  // folder IS on disk, so `treeExists` says it is there, and the old rule (EVERY side gone) could never fire while such
  // a leftover stood on one side of a pair. The registration is answered by 3a above (`git worktree list`,
  // `lib/collision-merge.js` `registeredWorktrees`) - once per side, off a bounded probe - and ONE such side is enough:
  // there is no second worker, and no order a person gave would be acted on. Nothing is deleted here; the folder is left
  // exactly as it is, and only the record is marked.
  if (typeof treeExists === "function" || typeof treeRegistered === "function") {
    const gone = (side) => {
      const row = side?.path ? rowByPath.get(normCollisionPath(side.path)) : null;
      if (row && row.released) return true;
      if (typeof treeExists !== "function") return false;
      try {
        return !treeExists(side.path);
      } catch {
        // A probe that failed proves nothing: leave the badge where it is rather than dropping a live question.
        return false;
      }
    };
    const unregistered = (side) => {
      if (!side?.path) return false;
      // THE ANSWER WAS TAKEN IN 3a (queue row 1767): only an explicit `false` counts, and `null` is "the question was
      // not asked" - a side the rows could not answer for and the probe cap left alone keeps its record one more sweep.
      return registration.get(normCollisionPath(side.path)) === false;
    };
    for (const rec of book.all()) {
      if (rec.superseded || rec.ruling || rec.absent || !rec.readerAt) continue;
      const sides = ["a", "b"].map((side) => rec[side]).filter((side) => side && side.path);
      if (!sides.length) continue;
      const dropped = sides.filter(unregistered);
      if (dropped.length) {
        const named = dropped.map((side) => side.name || side.path).join(" and ");
        book.markAbsent(rec.key, {
          at: now,
          how: "tree-unregistered",
          target: named,
          why: `${named} ${dropped.length === 1 ? "is" : "are"} not a registered worktree of this project any more - a leftover directory is not a second worker, so there is no order for a person to give`,
        });
        report.gone.push({ pairKey: rec.key, how: "tree-unregistered", sides: dropped.map((side) => side.path) });
        continue;
      }
      if (!sides.every(gone)) continue;
      book.markAbsent(rec.key, {
        at: now,
        how: "trees-gone",
        target: sides.map((side) => side.name || side.path).join(" and "),
        why: "every tree this record names is gone, so there is nothing left for a person to rule on",
      });
      report.gone.push({ pairKey: rec.key, how: "trees-gone", sides: sides.map((side) => side.path) });
    }
  }
  // ---- 4. THE FACTS A REPORT OWES ITS READER, measured rather than asserted --------------------------------------
  // A worker's sentence ("we both touch lib/x.js") is a claim. The card is only worth the space when it prints what
  // git says: the paths both branches changed against their merge base, and whether one side's tip has already been
  // carried into main by a landing later than the report. Both answers are cached on the record with the tips they were
  // read at; a ten-second sweep must not spawn git for a question whose answer cannot change in ten seconds.
  // The row's OWN tip is fresher than the record's, which was stamped when the side was first seen: a branch that has
  // moved since is the branch the card is about.
  const tipOf = (side = {}) => {
    const row = side?.path ? rowByPath.get(normCollisionPath(side.path)) : null;
    return {
      row,
      tip: String(row?.head || side?.head || "").trim().toLowerCase() || null,
      branch: row?.branch || side?.branch || null,
    };
  };
  if (typeof probeShared === "function") {
    let asked = 0;
    for (const rec of book.all()) {
      if (asked >= COLLISION_FACT_CAP) break;
      if (rec.superseded || rec.evidence || !rec.b?.path) continue;
      const a = tipOf(rec.a);
      const b = tipOf(rec.b);
      if (!a.tip || !b.tip) {
        book.rememberEvidence(rec.key, { ok: false, error: "a side's branch tip is not known, so the files cannot be measured" }, now);
        continue;
      }
      asked += 1;
      let got = null;
      try {
        // AWAITED, BECAUSE THE PROBE MAY BE THE ASYNC TWIN (queue row 1691). `measured` wraps the call, so a
        // synchronous probe is still timed whole and still NAMED when it holds the loop; the async twin returns a
        // promise, the wrapper times only its creation, and git runs off the panel's thread while this awaits.
        got = await measured("collision facts", () => probeShared({ key: rec.key, project: rec.project, a: { ...rec.a, head: a.tip, branch: a.branch }, b: { ...rec.b, head: b.tip, branch: b.branch } }));
      } catch (err) {
        got = { ok: false, error: String(err?.message || err) };
      }
      book.rememberEvidence(rec.key, got || { ok: false, error: "the probe answered nothing" }, now);
      report.measured.push({ pairKey: rec.key, ok: got?.ok === true, files: Array.isArray(got?.files) ? got.files.length : 0, error: got?.error || null });
      // ... AND BACK TO THE SCHEDULER BEFORE THE NEXT RECORD (queue row 1681): with the synchronous probe this gave the
      // loop a turn between records' worth of git; with the async twin it costs one immediate turn and keeps the order
      // of the records - and of their book writes - exactly what it was.
      await yieldLoop();
    }
  }
  if (typeof probeLanded === "function") {
    let asked = 0;
    for (const rec of book.all()) {
      if (asked >= COLLISION_FACT_CAP) break;
      if (rec.superseded) continue;
      const sides = ["a", "b"].filter((side) => rec[side]?.path && tipOf(rec[side]).tip);
      if (!sides.length) continue;
      // The branch this tree's work would LAND on: the base the row itself was measured against (a project whose
      // environments are long-lived branches has no single main), then the project's own main, then `main`.
      const main = String(
        tipOf(rec.a).row?.baseBranch || tipOf(rec.b).row?.baseBranch || mainFor(rec.project) || "main",
      );
      const tips = Object.fromEntries(sides.map((side) => [side, tipOf(rec[side]).tip]));
      const cached = rec.land;
      const fresh =
        cached &&
        cached.main === main &&
        JSON.stringify(cached.tips || null) === JSON.stringify(tips) &&
        now - Date.parse(cached.at || 0) < COLLISION_LAND_RECHECK_MS;
      if (fresh && !cached.landed) continue;
      let landed = null;
      let landedSide = null;
      for (const side of sides) {
        if (asked >= COLLISION_FACT_CAP) break;
        const sideTips = tipOf(rec[side]);
        asked += 1;
        let got = null;
        try {
          got = await probeLanded({ path: rec[side].path, head: sideTips.tip, branch: sideTips.branch }, { main });
        } catch (err) {
          got = { ok: false, landed: false, error: String(err?.message || err) };
        }
        if (got?.landed && got.commit) {
          landed = got;
          landedSide = side;
          break;
        }
        if (!landed) landed = got || landed;
      }
      const reportAt = reportAtOf(rec);
      const landedMs = landed?.landedAt ? Date.parse(landed.landedAt) : NaN;
      const reportMs = reportAt ? Date.parse(reportAt) : NaN;
      if (landed?.landed && landedSide && Number.isFinite(landedMs) && Number.isFinite(reportMs) && landedMs > reportMs) {
        book.supersede(rec.key, {
          side: landedSide,
          commit: landed.commit,
          landedAt: landed.landedAt,
          main: landed.main || main,
          tip: landed.tip || null,
          reportAt,
          at: now,
        });
        report.superseded.push({ pairKey: rec.key, side: landedSide, commit: landed.commit, landedAt: landed.landedAt, reportAt });
        continue;
      }
      book.rememberLand(rec.key, {
        at: new Date(now).toISOString(),
        tips,
        main,
        landed: Boolean(landed?.landed),
        commit: landed?.commit || null,
        landedAt: landed?.landedAt || null,
        error: landed?.error || null,
      });
    }
  }

  // ---- 5. THE NOTICE'S CLOSE ------------------------------------------------------------------------------------
  // Step 2 asks whether a SIDE stood down; this asks whether the PAIR settled, which is the question a filed notice
  // was never given. It runs LAST because a landing is what supersedes a record (step 4), and a notice closed for a
  // landing should carry the merge commit in its reason rather than wait a sweep for it.
  //
  // Only a notice still OPEN is closed: a row that is already done is the answer, and a second pass over it closes
  // nothing (the sweep can run every ten seconds). Every refusal is reported with its sentence, so a notice held open
  // beside a live pair is visible rather than silent.
  if (typeof closeQueue === "function") {
    // THE ABSENCE PROBE, in the same order step 3b reads it: a released row, then git's worktree list, then the disk.
    // A failed read proves nothing and is not an absence.
    const goneOfTree = (tree) => {
      const row = tree?.path ? rowByPath.get(normCollisionPath(tree.path)) : null;
      if (row && row.released) return { gone: true, why: `${tree.name || tree.path} was released, so that path is not this project's tree any more` };
      if (tree?.path && registration.get(normCollisionPath(tree.path)) === false) {
        return { gone: true, why: `${tree.name || tree.path} is no longer a registered worktree of this project` };
      }
      if (tree?.path && typeof treeExists === "function") {
        try {
          if (!treeExists(tree.path)) return { gone: true, why: `${tree.name || tree.path} is gone from disk` };
        } catch {
          /* a failed read proves nothing */
        }
      }
      return { gone: false, why: "" };
    };
    // THE ROW STANDING IN THAT TREE NOW, across every queue the composition root reads. A record that stopped being
    // detected holds the task it saw last, which is exactly the fact that goes stale, so the current row is asked when
    // the resolver is wired and the record's own is read when it is not.
    const taskOfTree = (tree) => {
      if (typeof taskFor !== "function" || !tree?.path) return null;
      try {
        return taskFor({ path: tree.path, project: tree.project || project || null, branch: tree.branch || null });
      } catch {
        return null;
      }
    };
    const filedNow = new Set((report.filed || []).map((f) => (f.taskId ? `${f.assistantId}:${f.taskId}` : "")));
    // That assistant's rows, read once for this step and re-read after a close: two records never share a notice row,
    // but a queue read after a write is the honest one, and it is what makes a second pass close nothing.
    const rowsOfOwner = new Map();
    const rowsOf = (id) => {
      if (!id) return [];
      if (!rowsOfOwner.has(id)) rowsOfOwner.set(id, tasksFor(id) || []);
      return rowsOfOwner.get(id);
    };
    for (const rec of book.all()) {
      const filings = Object.entries(rec.filed || {}).filter(([assistantId, entry]) => assistantId && entry && entry.taskId);
      if (!filings.length) continue;
      // THE ROWS STILL OPEN, found before the settle is read: a record whose notices are all answered costs one queue
      // read and nothing else, so the sweep's ten-second clock does not pay for the whole history.
      const live = [];
      for (const [assistantId, entry] of filings) {
        // A notice this same sweep just filed is not closed here: it was filed for a pair that still needed it, and a
        // row that is written and closed in one pass is a row nobody can read.
        if (filedNow.has(`${assistantId}:${entry.taskId}`)) continue;
        const row = rowsOf(assistantId).find((t) => Number(t.id) === Number(entry.taskId)) || null;
        if (!row) continue; // the row is not in that queue any more, so there is nothing here to close
        if (!taskOpen(row.state)) continue; // already closed: the second pass closes nothing new
        live.push([assistantId, entry, row]);
      }
      if (!live.length) continue;
      const settlement = noticeSettlement(rec, { taskOf: taskOfTree, treeGone: goneOfTree });
      for (const [assistantId, entry, row] of live) {
        if (settlement.settled !== true) {
          report.noticeHeld.push({ pairKey: rec.key, assistantId, taskId: entry.taskId, why: settlement.why });
          continue;
        }
        const reason = noticeCloseReason(settlement);
        const detail = noticeCloseDetail({ detail: row.detail, gone: settlement.gonePaths, reason });
        let closed = null;
        try {
          closed = measured("collision notice close", () => closeQueue({ assistantId, taskId: entry.taskId, reason, detail, corrected: Boolean(detail), kind: settlement.kind }));
        } catch (err) {
          closed = { error: String((err && err.message) || err) };
        }
        if (!closed || closed.error || closed.ok === false) {
          report.noticeHeld.push({
            pairKey: rec.key,
            assistantId,
            taskId: entry.taskId,
            why: `the close was refused: ${String((closed && closed.error) || "the queue answered nothing")}`,
          });
          continue;
        }
        rowsOfOwner.delete(assistantId);
        report.noticeClosed.push({
          pairKey: rec.key,
          assistantId,
          taskId: entry.taskId,
          kind: settlement.kind,
          corrected: Boolean(detail),
          reason,
        });
      }
    }
  }

  book.closeUndetected(seen, now);
  return report;
}

/** The pair key for two trees, re-exported so a caller does not have to import two modules to ask one question. */
export { pairKey };
