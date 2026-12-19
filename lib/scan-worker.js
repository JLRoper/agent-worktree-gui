// Worker thread: one git scan per message, off the main thread.
//
// The git children this thread starts are REAL processes owned by the panel, and terminating this thread
// does not touch them: Node stops the JS, the child keeps running. So the worker keeps its own registry
// (which enforces each call's deadline and kills the tree at it) and reports every pid up to the pool,
// which adopts it into the panel's own list. A scan that times out, or a pool that closes, then kills the
// git the worker left behind.
import { parentPort } from "node:worker_threads";
import { scanWorktree, setChildTracker } from "./scan.js";
import { ChildTree, scopeForScan } from "./child-tree.js";

let currentScan = null;

const children = new ChildTree({
  // Up to the pool: it owns the kill list the panel's settle and shutdown walk.
  onTrack: (entry) => {
    try {
      parentPort.postMessage({ type: "child", scanId: currentScan, pid: entry.pid, label: entry.label });
    } catch {
      /* the port is gone: the thread is being torn down */
    }
  },
  onDone: (entry) => {
    try {
      parentPort.postMessage({ type: "child-done", pid: entry.pid });
    } catch {
      /* the port is gone */
    }
  },
});
setChildTracker(children, scopeForScan("worker"));

parentPort.on("message", async (msg) => {
  currentScan = msg.id ?? null;
  const scope = scopeForScan(currentScan);
  // The tracker's scope is per scan, so this scan's kills cannot reach another scan's git.
  setChildTracker(children, scope);
  // A project's meta and its worktree registry, off the loop that answers requests. Both ride back in one frame so
  // the caller's reconcile does not repeat the `worktree list` the meta job already paid for.
  if (msg.kind === "meta") {
    try {
      const { projectMeta, worktreeList } = await import("./project.js");
      const [meta, trees] = await Promise.all([projectMeta(msg.project), worktreeList(msg.project.path)]);
      parentPort.postMessage({ id: msg.id, ok: true, result: { meta, trees } });
    } catch (e) {
      parentPort.postMessage({ id: msg.id, ok: false, error: String((e && e.message) || e) });
    } finally {
      void children.killScope(scope, "the meta job ended");
      currentScan = null;
    }
    return;
  }
  // A project's LOCAL branch reads (`refs/heads` upstreams AND the last fetch's `refs/remotes`), for the meta
  // job's own reason: each is a `for-each-ref` spawn, and a `CreateProcess` blocks the loop that starts it. Both
  // halves ride in ONE spawn (branchLocals, lib/project.js). The network half of a row's answers (ls-remote, the
  // PR index) stays on the main thread with its own memo and host backoff. Structured clone carries the Map and
  // the Set as they are.
  if (msg.kind === "locals") {
    try {
      const { branchLocals } = await import("./project.js");
      const { upstreams, remoteRefs } = await branchLocals(msg.project);
      parentPort.postMessage({ id: msg.id, ok: true, result: { upstreams, remoteRefs } });
    } catch (e) {
      parentPort.postMessage({ id: msg.id, ok: false, error: String((e && e.message) || e) });
    } finally {
      void children.killScope(scope, "the locals job ended");
      currentScan = null;
    }
    return;
  }
  // A project's row facts (lib/scan.js `projectRowFacts`, queue row 1288): the branch tips with their counts against the
  // project's base refs, and the commit date of every head its rows hold. One job for the whole project so its rows do
  // not each pay a `rev-list` and a `log -1`; the answer rides back as plain objects and each row's scan uses it only
  // for the sha that row's own `status` reports.
  if (msg.kind === "facts") {
    try {
      const { projectRowFacts } = await import("./scan.js");
      const facts = await projectRowFacts(msg.projectPath || msg.wtPath, { refs: msg.refs, branches: msg.branches, heads: msg.heads });
      parentPort.postMessage({ id: msg.id, ok: true, result: facts });
    } catch (e) {
      parentPort.postMessage({ id: msg.id, ok: false, error: String((e && e.message) || e) });
    } finally {
      void children.killScope(scope, "the row facts job ended");
      currentScan = null;
    }
    return;
  }
  // A project's worktree registry on its own: the reconcile's listing when the meta job did not answer it (a failed
  // meta, a project refreshed on its own, a scheduler asked to reconcile without a list). One `worktree list` spawn,
  // in this worker, so the loop that answers /api/state is never inside it.
  if (msg.kind === "worktrees") {
    try {
      const { worktreeList } = await import("./project.js");
      const trees = await worktreeList(msg.project.path);
      parentPort.postMessage({ id: msg.id, ok: true, result: { trees } });
    } catch (e) {
      parentPort.postMessage({ id: msg.id, ok: false, error: String((e && e.message) || e) });
    } finally {
      void children.killScope(scope, "the worktree listing job ended");
      currentScan = null;
    }
    return;
  }
  try {
    const row = await scanWorktree(msg.wtPath, msg.ctx || {}, msg.depth || "fast");
    parentPort.postMessage({ id: msg.id, ok: true, row });
  } catch (e) {
    parentPort.postMessage({ id: msg.id, ok: false, error: String((e && e.message) || e) });
  } finally {
    // A scan that ended has no children left by construction (every call is awaited), but a rejected one
    // can have raced its own kill: sweep the scope so the panel's list and the thread's agree.
    void children.killScope(scope, "the scan ended");
    currentScan = null;
  }
});
