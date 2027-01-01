// Fixed-size worker_threads pool. Each worker handles one scan at a time; the pool keeps
// N scans in flight and holds the rest in a bounded, ordered pending queue.
//
// Guarantees the scheduler relies on:
//   * the same (worktree, depth) scan is never queued twice — a duplicate request gets the
//     in-flight promise back instead of forking another git;
//   * two scans of the SAME worktree never run at the same time — they queue behind each
//     other, so a cheap scan and an expensive one cannot race into the same row;
//   * the pending set is bounded and spread across projects (lib/scan-queue.js): one project
//     with dozens of rows cannot fill every slot, and visible projects go first without
//     starving the rest. A request the queue refuses is rejected with code SCAN_QUEUE_DEFERRED;
//     the caller leaves the row due and re-requests it on the next pass (nothing is lost).
//
// Timing (lib/scan-timing.js): every dispatch records how long the scan waited in the queue;
// every settle records how long the worker held it. Both are exposed through stats().
import { Worker } from "node:worker_threads";
import path from "node:path";
import { fileURLToPath } from "node:url";
// The panel's registry. A worker's git children are real processes this panel owns, so the pool adopts each
// pid the worker reports and kills it when that scan settles, when the scan's deadline fires, and when the
// pool closes. Terminating a worker thread does NOT touch the child it started.
import { panelChildren, scopeForScan } from "./child-tree.js";
import { ScanQueue } from "./scan-queue.js";
import { createScanTiming } from "./scan-timing.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER = path.join(HERE, "scan-worker.js");
const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

export const SCAN_QUEUE_DEFERRED = "SCAN_QUEUE_DEFERRED";

function deferred(reason) {
  const error = new Error(`scan deferred (${reason}) — the row is re-read on the next pass`);
  error.code = SCAN_QUEUE_DEFERRED;
  return error;
}

export class Pool {
  constructor(size = 4, {
    timeoutMs = 90000,
    maxQueue = 64,
    maxPerProject = 4,
    starvationMs = 30000,
    fairnessWindow = 3,
    now = () => Date.now(),
  } = {}) {
    this.size = Math.max(1, size);
    this.timeoutMs = timeoutMs;
    this.workers = [];
    this.scanQueue = new ScanQueue({ maxSize: maxQueue, maxPerProject, starvationMs, fairnessWindow, now });
    this.scanTiming = createScanTiming({ now });
    this.active = new Map(); // "path::depth" -> promise
    this.chains = new Map(); // "path" -> tail of that worktree's scan queue
    this.nextId = 1;
    this.closed = false;
    this.completed = 0;
    // Git processes the workers started and reported up (one per adopted child). This is the boot's own bill on this
    // host, where a `CreateProcess` is the scan's cost: /api/stats and a bench read it to prove a change moved the
    // number of processes a pass pays, not just its wall clock (queue row 1288).
    this.spawns = 0;
    // Pids the pool refused to signal because the registry no longer owned them — a stale number is not ours to
    // kill. Counted rather than logged one by one: a retiring pool can carry a dozen per worker.
    this.skipped = 0;
    for (let i = 0; i < this.size; i++) this.spawn();
  }

  // Bounded/coalesced admission: does this project have room in the pending queue? The scheduler
  // asks before claiming a row's due slot, so a refused scan is simply left due.
  canEnqueue(project = "") {
    return !this.closed &&
      this.scanQueue.size < this.scanQueue.maxSize &&
      this.scanQueue.pendingFor(project) < this.scanQueue.maxPerProject;
  }

  spawn() {
    if (this.closed) return;
    const w = new Worker(WORKER);
    w.busy = false;
    w.pending = null;
    // The pids this worker reported and the panel adopted, so a worker that dies takes its git with it.
    w.children = new Set();
    w.on("message", (m) => {
      // A worker's child report is not a scan answer: register it and keep waiting for the result frame.
      if (m && m.type === "child") {
        if (panelChildren.adopt(scopeForScan(m.scanId), m.pid, { kind: "git", label: m.label })) w.children.add(m.pid);
        this.spawns += 1;
        return;
      }
      if (m && m.type === "child-done") {
        w.children.delete(m.pid);
        panelChildren.release(m.pid);
        return;
      }
      const p = w.pending;
      w.pending = null;
      w.busy = false;
      if (p && p.id === m.id) {
        clearTimeout(p.timer);
        this.completed += 1;
        this.recordSettle(p);
        // The scan settled: nothing it started may outlive it. Its own worker already swept the scope; this
        // is the panel's side of the same decision, and the place a straggler is caught. Fire-and-forget:
        // the kill is async so it runs beside the loop rather than inside it (lib/child-tree.js `killTree`).
        void panelChildren.killScope(scopeForScan(m.id), "the scan settled");
        for (const pid of [...w.children]) if (!panelChildren.has(pid)) w.children.delete(pid);
        if (m.ok) p.resolve(m.result !== undefined ? m.result : m.row);
        else p.reject(new Error(m.error || "scan failed"));
      }
      this.pump();
    });
    w.on("error", (e) => {
      const p = w.pending;
      w.pending = null;
      w.busy = false;
      if (p) {
        clearTimeout(p.timer);
        this.recordSettle(p);
        p.reject(e);
      }
      this.killWorkerChildren(w, "the worker errored");
      this.pump();
    });
    w.on("exit", () => {
      this.killWorkerChildren(w, "the worker exited");
      this.workers = this.workers.filter((x) => x !== w);
      if (!this.closed) {
        this.spawn();
        this.pump();
      }
    });
    this.workers.push(w);
  }

  recordSettle(pending) {
    this.scanTiming.recordScan(pending.startedAt, {
      depth: pending.depth || "fast",
      project: pending.project || "",
      waitedMs: pending.waitedMs || 0,
    });
  }

  // Everything this worker started, killed with its tree. Called when the worker exits, errors, times out,
  // or the pool retires. ONLY A PID THIS PANEL STILL OWNS IS SIGNALLED: `w.children` is a set the worker feeds and
  // a pid that has already been released is a number the OS is free to hand to another process — including this
  // one. `taskkill /T /F` takes the number on trust, so a stale entry here was a way to kill an unrelated process:
  // the live panel died on the first pool rebuild for exactly that reason (a child that had already finished was
  // signalled again by number, and the number had been reused).
  killWorkerChildren(w, reason) {
    if (!w || !w.children) return 0;
    let n = 0;
    for (const pid of [...w.children]) {
      if (!panelChildren.has(pid)) {
        this.skipped += 1;
        continue;
      }
      n += 1;
      void panelChildren.killPid(pid, reason);
      panelChildren.release(pid);
    }
    w.children.clear();
    return n;
  }

  run(task, key = `${norm(task.wtPath)}::${task.depth || "fast"}`) {
    // A retired pool must not accept work: the promise would be queued behind `pump()` returning early and never
    // settle, which is how a scheduler pass waits forever. The caller has the new pool by then; this is the guard
    // for the one that slips through the swap.
    if (this.closed) return Promise.reject(new Error("the pool is retired"));
    const existing = this.active.get(key);
    if (existing) return existing; // already queued or scanning: do not fork git again
    const project = typeof task.project === "string" ? task.project : task.project?.name || "";
    const priority = Number.isInteger(task.priority) ? task.priority : 1;
    const reserved = Boolean(task.reserved);
    const pathKey = norm(task.wtPath);
    const tail = this.chains.get(pathKey) || Promise.resolve();
    const p = tail
      .catch(() => {})
      .then(
        () =>
          new Promise((resolve, reject) => {
            if (this.closed) return reject(new Error("the pool is retired"));
            const admission = this.scanQueue.enqueue({ key, project, priority, reserved, task, resolve, reject });
            if (!admission.ok) return reject(deferred(admission.reason));
            this.pump();
          }),
      );
    const next = p.catch(() => {});
    this.chains.set(pathKey, next); // keep the chain alive past a failure
    next.finally(() => {
      if (this.chains.get(pathKey) === next) this.chains.delete(pathKey);
    });
    this.active.set(key, p);
    const done = () => this.active.delete(key);
    p.then(done, done);
    return p;
  }

  // A project's own git reads - its meta and its `worktree list` - run in a worker thread too. They are the two
  // spawn-heavy calls on the panel's refresh path, and a `CreateProcess` under this machine's endpoint filter blocks
  // whichever event loop starts it, so leaving them on the main thread is what made `/api/state` answer in seconds
  // while the fleet was being mapped. Both answers ride back in one job: the reconcile that consumes the tree list
  // costs no second git call.
  meta(project) {
    if (!project?.name || !project?.path) return Promise.reject(new Error("meta: a project needs a name and a path"));
    return this.run({ kind: "meta", wtPath: project.path, project, priority: 0, reserved: true }, `meta::${project.name}`);
  }

  // A project's two LOCAL branch reads - each branch's upstream, and the refs/remotes the last fetch left - run in
  // a worker for the meta's own reason: each is a `for-each-ref` spawn, and a `CreateProcess` blocks the loop that
  // starts it. These were the last spawns a full scan or a boot row-read started on the main thread, which is why
  // every `full scan:` loop-pause of 2026-11-13 carried one to two seconds of exactly that shape. The key is per
  // project, so a pass and a branch-moved fast read asking at once coalesce onto one job; the queue admits it like
  // the meta (priority 0, one slot per project), and a refusal surfaces as SCAN_QUEUE_DEFERRED for the caller's own
  // fallback.
  locals(project, ttlSeconds = 0) {
    if (!project?.name || !project?.path) return Promise.reject(new Error("locals: a project needs a name and a path"));
    return this.run({ kind: "locals", wtPath: project.path, project, ttlSeconds, priority: 0, reserved: true }, `locals::${project.name}`);
  }

  // A project's row facts, read ONCE for all of its rows (queue row 1288): every branch's tip sha and its count against
  // each base ref, and the commit date of every head the rows hold. Per row those were a `rev-list` and a `log -1`, so a
  // boot of 250 rows paid 500 processes for two numbers the whole project shares; this pays two per project instead. It
  // runs in a worker for the meta's own reason (a `CreateProcess` blocks the loop that starts it), is keyed per project
  // so two passes asking at once coalesce, and takes the reserved slot the meta takes so a full scan queue cannot defer
  // the read a project's whole row block is waiting on. A refusal or a failure is the caller's cue to read rows the old
  // way: `SCAN_QUEUE_DEFERRED` and any error leave the rows unbatched, never unread.
  rowFacts(project, { refs = [], branches = null, heads = [] } = {}) {
    if (!project?.name || !project?.path) return Promise.reject(new Error("rowFacts: a project needs a name and a path"));
    return this.run(
      {
        kind: "facts",
        wtPath: project.path,
        project,
        projectPath: project.path,
        refs: [...(Array.isArray(refs) ? refs : [refs])].filter(Boolean).slice(0, 8),
        branches: Array.isArray(branches) ? branches.filter(Boolean).slice(0, 400) : null,
        heads: Array.isArray(heads) ? heads.filter(Boolean).slice(0, 400) : [],
        priority: 0,
        reserved: true,
      },
      `facts::${project.name}`,
    );
  }

  // A project's worktree registry - `git worktree list --porcelain`, the listing the reconcile boards rows from - runs
  // in a worker for the meta's own reason: a `CreateProcess` blocks the loop that starts it, and this listing is the
  // one git read the reconcile makes on its own. When the meta job answered first the reconcile consumes that answer
  // and pays no second spawn (lib/scheduler-passes.js reconcile); this is the path for every caller that has no list
  // (a pass whose meta job failed, a tick that refreshes one project's meta, a reconcile driven on its own). The key
  // is per project, so two callers asking at once coalesce onto one job, and the queue admits it like the meta
  // (priority 0, one reserved slot per project) rather than behind the per-project row cap. A refusal surfaces as
  // SCAN_QUEUE_DEFERRED for the caller's own fallback.
  list(project) {
    if (!project?.name || !project?.path) return Promise.reject(new Error("list: a project needs a name and a path"));
    return this.run({ kind: "worktrees", wtPath: project.path, project, priority: 0, reserved: true }, `list::${project.name}`);
  }

  // A project's NETWORK git read - `git ls-remote` for its heads, `git remote` for the base-ref probe - runs in a
  // worker for the meta's own reason, and this was the last one left: those two were the spawns lib/project.js
  // `remoteHeads` and lib/base-ref.js `resolveBaseRef` still started on the loop that answers requests, 272-526 ms and
  // 265-423 ms each in the boot window (queue row 1590). The caller hands the argument list it always built
  // (lib/remote-reads.js `gitRead` is the one caller) and gets `gitIn`'s own `{ ok, out, err }` back, plus the worker's
  // `threadId`. Keyed by the arguments as well as the project, so the boot's heads read and a write verifier's
  // one-branch proof never coalesce onto one answer; the queue admits it like the meta (priority 0, one reserved slot
  // per project), and a refusal surfaces as SCAN_QUEUE_DEFERRED for the seam's own fallback.
  gitRead(project, args, { timeoutMs = 30_000 } = {}) {
    if (!project?.path) return Promise.reject(new Error("gitRead: a project needs a path"));
    const list = (Array.isArray(args) ? args : []).filter((a) => typeof a === "string");
    if (!list.length) return Promise.reject(new Error("gitRead: an argument list is required"));
    return this.run(
      { kind: "gitread", wtPath: project.path, project, args: list, timeoutMs, priority: 0, reserved: true },
      `gitread::${project.name || project.path}::${list.join(" ")}`,
    );
  }

  // true while this worktree has a scan queued or running (either depth)
  isBusy(wtPath) {
    const k = norm(wtPath);
    for (const key of this.active.keys()) if (key.startsWith(`${k}::`)) return true;
    return false;
  }

  pump() {
    if (this.closed) return;
    for (const w of this.workers) {
      if (w.busy || this.scanQueue.size === 0) continue;
      const job = this.scanQueue.take();
      if (!job) break;
      const id = this.nextId++;
      const now = Date.now();
      const waitedMs = Math.max(0, now - job.enqueuedAt);
      this.scanTiming.recordWait(waitedMs);
      w.busy = true;
      const timer = setTimeout(() => {
        // The deadline belongs to the scan, not only to this promise: the git it started dies with its tree,
        // and the worker is retired so a half-finished scan cannot hand its leftovers to the next job.
        void panelChildren.killScope(scopeForScan(id), "the scan timed out");
        this.killWorkerChildren(w, "the scan timed out");
        try {
          w.terminate();
        } catch {
          /* a worker that already exited is the same outcome */
        }
        w.pending = null;
        w.busy = false;
        job.reject(new Error("scan timed out"));
        this.pump();
      }, this.timeoutMs);
      w.pending = {
        id,
        resolve: job.resolve,
        reject: job.reject,
        timer,
        startedAt: now,
        waitedMs,
        project: job.project,
        depth: job.task?.depth || "fast",
      };
      w.postMessage({ id, ...job.task });
    }
  }

  get inFlight() {
    return this.workers.filter((w) => w.busy).length;
  }

  get queued() {
    return this.scanQueue.size;
  }

  stats() {
    return {
      ...this.scanQueue.stats(),
      inFlight: this.inFlight,
      completed: this.completed,
      spawns: this.spawns,
      timing: this.scanTiming.stats(),
    };
  }

  // The shutdown path: a scan in flight is already doomed (the panel is going away), so every pending job is
  // rejected and every worker's tree is killed. `settle` is what keeps a promise from being stranded — a rejected
  // job is a scheduler that can log and move on, a dropped one is a pass that waits forever.
  close() {
    this.closed = true;
    for (const w of this.workers) {
      const p = w.pending;
      if (p) {
        clearTimeout(p.timer);
        w.pending = null;
        w.busy = false;
        p.reject(new Error("the pool closed"));
      }
      this.killWorkerChildren(w, "the pool closed");
    }
    for (const w of this.workers) w.terminate();
    for (const job of this.scanQueue.drain()) job.reject(new Error("the pool closed"));
    this.workers = [];
    this.active.clear();
    this.chains.clear();
  }

  // The REPLACEMENT path, and the one the settings route uses when `threads` moves: no scan is cut in half. The
  // queue is refused (the scheduler re-requests those rows on its next pass, so nothing is lost), the workers in
  // flight finish the scan they hold, and each thread is terminated once the pool has nothing left running.
  //
  // `close()` used to be called from that route, on a pool with a full queue: it terminated three workers mid-scan,
  // stranded their promises, and signalled pids it no longer owned — the panel died on the first save.
  retire() {
    this.closed = true;
    for (const job of this.scanQueue.drain()) job.reject(new Error("the pool retired — the row is re-read on the next pass"));
    const finish = () => {
      if (this.inFlight > 0) {
        setTimeout(finish, 250).unref?.();
        return;
      }
      for (const w of this.workers) this.killWorkerChildren(w, "the pool retired");
      for (const w of this.workers) {
        try {
          w.terminate();
        } catch {
          /* a worker that already exited is the same outcome */
        }
      }
      this.workers = [];
      this.active.clear();
      this.chains.clear();
    };
    finish();
  }
}
