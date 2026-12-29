// ONE LISTING FOR THE BOOT'S TREE-NAME SWEEP, OFF THE REQUEST-VISIBLE LOOP (queue row 1588).
//
// WHY THIS IS A MODULE AND NOT THREE LINES IN server.js. On this host a `CreateProcess` is the block: `git worktree
// list` measured 250-1894 ms of held event loop per project while Defender's endpoint filter was warm, and the boot's
// name sweep ran one per project, four lanes wide, exactly while the boot pass was walking the fleet. That is why every
// stall the panel's own sampler wrote said `activity: full pass (boot)` - the pass was the thing running, not the thing
// holding the loop. A yield between projects cannot split a CreateProcess, so the fix is not a nicer schedule: the
// spawn has to leave the loop.
//
// The listing is the SAME call, in a worker: the pool's `worktrees` job is `worktreeList` inside
// lib/scan-worker.js, which is the job lib/scheduler-passes.js already uses for its reconcile. Passing everything in
// (rather than importing the pool) keeps the three states a caller can be in honest and testable:
//
//   a pool            the listing runs in a worker thread and the loop is never inside the spawn;
//   a pool that refuses  the read falls back to this thread, because a project left unnamed is worse than a slow turn;
//   no pool           (a probe, a bench, a bare Scheduler) the in-process read is all there is, exactly as before.
export async function treeListForSeed(project, { pool = null, listWorktrees } = {}) {
  if (typeof listWorktrees !== "function") throw new TypeError("treeListForSeed needs a listWorktrees fallback");
  if (pool?.list) {
    try {
      // A pool answers `{ trees }` for the worktrees job and a bare array from some callers; both are a listing.
      const got = await pool.list(project);
      const trees = Array.isArray(got) ? got : got?.trees;
      if (Array.isArray(trees)) return trees;
    } catch {
      /* a refused or retired job: read it here rather than leave this project's trees unnamed */
    }
  }
  return listWorktrees(project.path);
}
