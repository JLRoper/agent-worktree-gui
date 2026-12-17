// lib/assistant/loop-watch.js - READ THE TREE a looping run is in, BEFORE its repeat is called a loop.
//
// WHY THIS EXISTS. Queue row 1184 measured the loop detector twice in one night. At 09:49 it raised on a real
// loop - twelve identical patches with nothing written - and the steer that followed was right. At 10:28 it
// raised again, on a run that was in the middle of the ordinary red-green rhythm: "terminal node --test
// test/orphan-containers.test.js then execute_code" repeated three times, while six files under its tree had
// been modified and the test file itself written a minute before the notice. The detector counted (tool,
// argument) pairs without asking whether the TREE moved between the cycles, and `loopProgress` could not see
// the writes because a cycle's own calls are excluded as "the loop, not progress past it". So the notice said
// "nothing written or committed since the loop began" about a tree that had just been written, and it cost a
// steer.
//
// WHAT THIS MODULE IS. The reading half, and nothing else: the newest file written under a run's tree, in the
// shape lib/loop-wake.js `treeWriteOf` judges, plus the sweep that stamps it on the live jobs. The decision
// stays in lib/loop-wake.js `loopSignals` - a repeat whose current streak (the calls after that write) is
// shorter than the detector's own bar is progress, not a loop - so the wake, the loop steer and this reader
// cannot disagree about what a loop is.
//
// WHAT IT COSTS. A walk only for a run whose console ALREADY shows a repeat or a cycle (lib/loop-wake.js
// `hasLoopShape`, at the aggressive profile's floor of two), and at most one walk per run per
// LOOP_TREE_READ_MS. Every other live run costs nothing. The walk itself is lib/tree-liveness.js
// `newestWriteInTree`: bounded, pruned of build output and never descending into a sibling worktree.
import { stat } from "node:fs/promises";
import { jobTreePath } from "../job-trees.js";
import { hasLoopShape } from "../loop-wake.js";
import { newestWriteInTree } from "../tree-liveness.js";

// How often one looping run's tree is read. The panel's own sweep runs every 15s; this bound is what keeps a
// run whose notice keeps being deferred down to one walk per tick, not one per evaluate pass.
export const LOOP_TREE_READ_MS = 15_000;

// The bar the cheap gate uses. Two, because that is the lowest `repeatLimit` the assistant settings allow
// (lib/assistant/config.js), so a run is read exactly when it has a repeat that some profile would judge.
export const LOOP_TREE_GATE = 2;

/**
 * The newest write under a run's tree, as the stamp `job.treeWrite` carries.
 *
 * The record is `{ tree, path, mtimeMs, checkedAt, checkedAtMs, error }`. `path`/`mtimeMs` are null and
 * `error` says why when the tree could not be read: that is a FACT the notice words ("tree unreadable"),
 * never a quiet tree. `null` is answered only for a run with no tree at all, where there is nothing to read
 * and the console evidence is all anyone has.
 */
export async function loopTreeWrite(job, { now = Date.now(), read = newestWriteInTree } = {}) {
  const tree = jobTreePath(job || {}) || "";
  if (!tree) return null;
  const stamp = { tree, path: null, mtimeMs: null, checkedAt: new Date(now).toISOString(), checkedAtMs: now, error: null };
  const info = await stat(tree).catch(() => null);
  if (!info || !info.isDirectory()) return { ...stamp, error: "the tree is not a directory this panel can read" };
  let out = null;
  try {
    out = await read(tree);
  } catch (e) {
    return { ...stamp, error: String((e && e.message) || e) };
  }
  const newest = out && out.newest && out.newest.path ? out.newest : null;
  if (!newest) return { ...stamp, error: "no file under the tree" };
  return { ...stamp, path: newest.path, mtimeMs: Math.round(Number(newest.mtimeMs)) };
}

/**
 * Read and stamp the tree of every live run whose console already shows a loop shape, at most once per
 * `ttl` per run. Returns the jobs that were read, so the caller can say how many walks its tick cost.
 *
 * `read` is the seam a test injects; production uses lib/tree-liveness.js `newestWriteInTree`.
 */
export async function stampLoopTrees(jobs, { now = Date.now(), ttl = LOOP_TREE_READ_MS, read = newestWriteInTree, limit = LOOP_TREE_GATE } = {}) {
  const out = [];
  for (const j of Array.isArray(jobs) ? jobs : []) {
    if (!j || j.endedAt) continue;
    if (String(j.status || "").toLowerCase() !== "running") continue;
    const lines = Array.isArray(j.lines) ? j.lines : [];
    if (!hasLoopShape(lines, limit)) continue;
    const prev = j.treeWrite;
    const at = Number(prev && (prev.checkedAtMs ?? Date.parse(String(prev.checkedAt || ""))));
    if (Number.isFinite(at) && at > 0 && Number(now) - at < ttl) continue;
    const rec = await loopTreeWrite(j, { now, read });
    if (!rec) continue;
    j.treeWrite = rec;
    out.push(j);
  }
  return out;
}
