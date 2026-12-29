// THE NETWORK GIT READS, OFF THE PANEL'S OWN THREAD (queue row 1590).
//
// WHY. `git ls-remote` is one SSH dial and one `CreateProcess`, and on this host the `CreateProcess` is what the
// panel's event loop pays for: 272-526 ms per spawn measured inside the boot window, 123 ms bare in a quiet process
// (docs/reports/boot-pass-live-answer-3.58.0.html). The base-ref probe (`git remote`, lib/base-ref.js) is one more
// `CreateProcess` of the same shape, 265-423 ms per project. Both ran on the loop that answers every request, once
// per project per TTL, exactly while the boot pass was walking the fleet - which is why a freshly bounced panel
// answered nothing for seconds.
//
// WHAT MOVES, AND WHAT DOES NOT. Only the spawn moves. The pool's `gitread` job is `gitIn` inside
// lib/scan-worker.js - the same call, with the same GIT_ENV, the same timeout ceiling and the same child registry -
// and the answer comes back in `gitIn`'s own shape `{ ok, out, err }` plus the worker's `threadId`. So every parser,
// every host-backoff decision and every remote-status record ABOVE this seam reads exactly what it read before. The
// memo, the per-host dial gate and the remote backoff stay at the call sites: they decide WHEN a read may run, and
// moving them would be a second change nobody measured.
//
// THREE STATES, the same three lib/tree-seed-list.js names for the tree listing:
//   a pool               the read runs in a worker thread and the loop is never inside the spawn;
//   a pool that refuses  the read falls back to this thread, because an empty heads set is a WRONG answer, not a
//                        slow one - a refusal must cost latency, never truth;
//   no pool              (a probe, a bench, a bare Scheduler) the in-process read is all there is, as before.
//
// `remoteReadStats()` is the witness a test can read: the last answer per kind and the thread it was read on, where
// `threadId` 0 is the panel's own loop. It is deliberately the shape lib/activity.js `pidsReadStats` gives for the
// process table, so the two seams are proved by the same kind of assertion.
import { threadId as ownThreadId } from "node:worker_threads";
import { gitIn } from "./scan.js";

// The reads this seam carries, named so no caller can smuggle a different git command through the pool's job:
// `ls-remote` (the boot's heads answer, the write verifier's proof) and `remote` (the base-ref probe's names).
const CARRIED = new Set(["ls-remote", "remote"]);

// What a reader asks about: the heads list, or the remote names behind the base-ref probe.
function kindOf(args) {
  const first = String((Array.isArray(args) && args[0]) || "");
  if (first === "ls-remote") return "heads";
  if (first === "remote") return "remotes";
  return first || "other";
}

const last = new Map(); // kind -> { at, ms, threadId, ok, command }
let counts = { loop: 0, worker: 0 };

function record(kind, answer, started, args) {
  const threadId = Number(answer?.threadId) || 0;
  if (threadId > 0) counts = { ...counts, worker: counts.worker + 1 };
  else counts = { ...counts, loop: counts.loop + 1 };
  last.set(kind, {
    at: new Date().toISOString(),
    ms: Date.now() - started,
    threadId,
    ok: answer?.ok === true,
    command: `git ${args.join(" ")}`,
  });
  return answer;
}

// ONE READ, WHICHEVER THREAD PAYS FOR IT. The caller hands the same argument list it always built; this decides who
// runs it and answers `{ ok, out, err, threadId }`.
export async function gitRead(project, args, { pool = null, timeoutMs = 30_000, kind = null } = {}) {
  const list = (Array.isArray(args) ? args : []).filter((a) => typeof a === "string");
  if (!list.length || !CARRIED.has(list[0])) {
    throw new Error(`gitRead carries only ${[...CARRIED].join(" and ")}, not '${list[0] || ""}'`);
  }
  const cwd = project?.path;
  if (!cwd) throw new Error("gitRead needs a project with a path");
  const key = kind || kindOf(list);
  const started = Date.now();
  if (pool?.gitRead) {
    try {
      const got = await pool.gitRead({ path: cwd, name: project?.name || cwd }, list, { timeoutMs });
      if (got && typeof got.ok === "boolean" && typeof got.out === "string") return record(key, got, started, list);
      // A job that answers nothing usable is a job that failed: fall through and read it here.
    } catch {
      /* a refused or retired job: read it on this thread rather than answer an empty heads set */
    }
  }
  const r = await gitIn(cwd, list, timeoutMs);
  return record(key, { ...r, threadId: ownThreadId }, started, list);
}

// The evidence, for a test: the last answer of each kind and how many reads each thread paid for.
export function remoteReadStats() {
  return {
    last: Object.fromEntries([...last].map(([kind, entry]) => [kind, { ...entry }])),
    counts: { ...counts },
  };
}
