// IS THIS ROW'S TREE STILL ON DISK - the READ paths' answer cache (queue row 1174).
//
// The queue read asks the disk one question per row that names a tree: is that directory still there. That is the
// right question and it is what lets a card say `gone` instead of naming a folder that no longer exists. What it cost
// was a stat per row per read, done rows included: measured on the reader's store, one list read of every queue
// (200 rows each, 316 of them naming a tree) stat-ed all 316 twice - `queueView` decorates the tab's rows and the
// digest's rows in one answer - and the page asks for that read on every board tick and after every action. On a
// quiet box that is 430 ms; with an antivirus or a slow volume under the same stats it is the ten to fifteen seconds
// the reader reported.
//
// So the answer is CACHED, per normalised path, for a SHORT TTL. Two readers of one answer keep it honest:
//
//   the TTL          a path is stat-ed at most once per TTL, whatever a read asks for it. The pane re-reads on its
//                    own twenty-second clock, so a paint inside fifteen seconds costs the disk nothing while a tree
//                    deleted a minute ago is still reported gone.
//   the caller       `decorateTasks` decides WHICH rows are worth asking about (the open rows and the finished window
//                    the pane draws - lib/assistant/queue-read.js). `known(path)` is the second half of that: a row
//                    outside the window keeps the answer this process last read for its path, and is never stat-ed
//                    for it. A row nothing has ever looked at carries NO flag, which is what an absent flag has always
//                    meant here: "not looked", never "gone".
//
// The reader is `lib/queue-prune.js treeDirectoryExists` - the same test the prune acts on, so a row drawn as gone and
// a row whose binding the sweep clears are the same answer to the same question. The prune keeps its own one-pass
// memo: it ACTS on the answer (it clears a binding), and acting on a cached `gone` a minute after a tree came back
// would be the wrong kind of fast.
import { treeDirectoryExists } from "./queue-prune.js";
import { countOperation } from "./read-profile.js";

// Fifteen seconds: shorter than the pane's own twenty-second clock (public/board/queue-detail.js re-reads at 20 s and
// on every moved stamp), so a tree deleted between two paints is reported gone within one paint of the delete, and
// long enough that a board tick, a tab switch and an action's repaint share one answer instead of one stat each.
export const TREE_READ_TTL_MS = 15_000;

// A long-lived panel reads a queue row's tree once and then never again while the row is history; the paths are
// bounded by the queues themselves, and this cap is only insurance against a box that keeps re-creating trees. When it
// trips, the OLDEST answer goes: a Map keeps insertion order, and re-reading a path re-inserts it.
const MAX_PATHS = 4000;

const keyOf = (p) =>
  String(p ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();

/**
 * `(path) => boolean` with a TTL per path, plus:
 *
 *   `known(path)`   the last answer this checker read for the path, with NO stat - `undefined` when it never looked.
 *   `counts()`      `{ paths, stats, hits }`: how many paths it knows, how many stats it made and how many asks it
 *                   answered from the cache. This is the number a profile and a proof quote beside the milliseconds.
 *   `forget()`      drop every answer (a test, or a reader asking for the disk's truth).
 *
 * `exists` and `now` are injected so a test can count the reads and move the clock without a filesystem.
 */
export function createTreeChecker({ ttlMs = TREE_READ_TTL_MS, exists = treeDirectoryExists, now = () => Date.now() } = {}) {
  const answers = new Map(); // normalised path -> { exists, at }
  const counts = { paths: 0, stats: 0, hits: 0 };
  const ttl = Math.max(0, Number(ttlMs) || 0);

  const remember = (key, existsNow, at) => {
    if (!answers.has(key) && answers.size >= MAX_PATHS) {
      const oldest = answers.keys().next().value;
      if (oldest !== undefined) answers.delete(oldest);
    }
    answers.set(key, { exists: existsNow, at });
    counts.paths = answers.size;
  };

  function known(path) {
    const key = keyOf(path);
    if (!key) return undefined;
    const hit = answers.get(key);
    return hit ? hit.exists : undefined;
  }

  function checker(path) {
    const key = keyOf(path);
    // No path is no question: the caller has nothing to ask about, and an answer here would be a guess.
    if (!key) return undefined;
    const at = now();
    const hit = answers.get(key);
    if (hit && ttl > 0 && at - hit.at < ttl) {
      counts.hits += 1;
      countOperation("tree hit");
      return hit.exists;
    }
    const existsNow = Boolean(exists(path));
    counts.stats += 1;
    countOperation("tree stat");
    remember(key, existsNow, at);
    return existsNow;
  }

  checker.known = known;
  checker.counts = () => ({ ...counts });
  // A gate that counts one read's stats starts from zero without throwing the answers away: the paths stay known, the
  // tally restarts.
  checker.reset = () => {
    counts.stats = 0;
    counts.hits = 0;
  };
  checker.forget = () => {
    answers.clear();
    counts.paths = 0;
  };
  return checker;
}
