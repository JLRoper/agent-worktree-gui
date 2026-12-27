// The record a panel handover leaves behind, and the ONE file that says how it ended.
//
// WHY. On 2026-12-16 a queued restart handed the board over to a replacement that died before it bound the
// port. The old process had already exited, its supervisor had left with it (a clean exit was, and is, the
// end of the supervisor's watch), and `server.err.log` was EMPTY: the launcher was a detached helper whose
// stdout and stderr went to `ignore`, so the pid that died wrote its reason to a pipe nobody held. Recovery
// waited on the five-minute watchdog and the reader lost the board for about five minutes.
//
// So a handover now has a LEDGER of its own, written by every process that takes part in it:
//
//   panel       `requested` - the bounce is queued and the launcher has a pid
//   helper      `launched`  - the replacement's supervisor started and the pid file names it
//               `bound`     - the port answered within the deadline (the one proof that works)
//               `failed`    - it never bound, with the exit code and the tail of the err log
//   supervisor  `holding`   - the outgoing panel exited cleanly after asking for a replacement; not finishing
//               `bound`     - the port answered, so the handover is proved
//               `failed`    - the launcher/replacement died, or the deadline passed
//   boot        `bound`     - the process now serving IS the pid the record named (`process.pid`)
//               `failed`    - the record was still open past HANDOVER_STALL_MS and this boot is not it
//   launcher    `failed`    - the same stall, settled before the machine watchdog's start is attempted
//
// Last writer wins on `state`, `reason`, `pid`, `code`, `signal` and `at`; everything else is merged. The boot
// writes last in the ordinary case, and it can prove more than a probe: it IS the replacement.
//
// A `failed` from a boot or a launcher is the answer to a question this file could not answer before: a request
// that never reached `bound` says so, with its age, both pids and whether they were still there, instead of
// sitting at `requested` for ever. It is written at most once per request, and a `bound` record is never touched.
//
// The file lives in the panel's LOGS directory (beside server.pid), never in the checkout: it names processes
// of the machine that wrote it, so a copy elsewhere would read as a stale handover.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

// One name, one place. lib/restart-controller.js reads the same file (it loads this module with createRequire),
// so the two sides cannot drift into two names.
const HANDOVER_NAME = "restart-handover.json";
const HISTORY_MAX = 12;
const STDERR_TAIL_BYTES = 1600;

function handoverPath(dir) {
  return path.join(dir, HANDOVER_NAME);
}

// The record as stored, whatever the file holds: a missing file, a half-written one and a hand-edited one all
// read as "there is no handover to report" rather than throwing at a boot.
function readHandover(dir) {
  try {
    const raw = JSON.parse(fs.readFileSync(handoverPath(dir), "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    return raw;
  } catch {
    return null;
  }
}

// Merge-and-rename: several processes write this file (the panel, its detached helper, the supervisor the helper
// started, and the next boot), and none of them may erase what another one proved. A read-modify-write with a
// temporary name is the whole rule; a crash leaves either the old file or the new one, never half of each.
function writeHandover(dir, patch = {}) {
  const previous = readHandover(dir) || {};
  const now = new Date().toISOString();
  const next = { ...previous, ...patch, at: patch.at || now, updated: now };
  if (patch.state && patch.state !== previous.state) {
    const history = Array.isArray(previous.history) ? previous.history.slice(-(HISTORY_MAX - 1)) : [];
    history.push({ state: String(patch.state), at: next.at, by: String(patch.by || "panel"), reason: patch.reason == null ? null : String(patch.reason).slice(0, 400) });
    next.history = history;
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = handoverPath(dir);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 1)}\n`);
    fs.renameSync(tmp, file);
  } catch {
    /* a handover record that cannot be written must never block the bounce itself */
  }
  return next;
}

// ---- what counts as a handover that never ended ------------------------------------------------------------
// THE HOLE THIS CLOSES (row KEY-741984 restartHandoverStall). A panel write of `requested` was the LAST word on
// 2026-12-27: the panel died at 17:28:36, the machine was in Modern Standby for 49 minutes of the next 66, and the
// panel the watchdog finally started never wrote anything over it. The record sat at `requested` for the rest of the
// day, and still the next afternoon. The reason is structural: the only reader of this file was the outgoing
// panel's SUPERVISOR (lib/panel-log-supervisor.cjs, requestedHandover), which is gone by the time anyone else can
// act, and no boot ever wrote the `bound` this module's header has always promised.
//
// So a handover now has a BOUND of its own, beside the supervisor's ten minute freshness window and its bind
// deadlines, and it is deliberately narrower than either: a record left in an open state for longer than
// HANDOVER_STALL_MS is a stall, and the first process on the recovery path that reads it says so. Nothing here
// touches an existing timeout; a healthy handover (bound within seconds) never sees this code write at all.
//
// The writers are the two ends of the recovery path and no new scheduler:
//   boot      server.js, once it is listening: it either IS the replacement the record named (`bound`), or it is
//             the process that proves the named one never arrived (`failed`, with this pid in the sentence)
//   launcher  tools/start-background.mjs, the file the machine-level watchdog runs: it settles BEFORE it decides
//             whether to start, so a refused start is recorded as well as a successful one
const HANDOVER_STALL_MS = 3 * 60_000;
// The states a handover passes through on its way to `bound`. `failed` is terminal, `unproved` is the supervisor's
// "there was no port to check", and all four mean "nobody has proved this handover" until someone does.
const OPEN_STATES = new Set(["requested", "launched", "holding", "unproved"]);

// The window itself, overridable for a machine whose panel takes longer than three minutes to answer: it bounds
// how long a REQUEST may sit unproved, never how long a boot may take. A boot still booting has a live pid, and the
// settle still runs: the sentence says the pid is alive, so a reader can tell a slow start from a dead one.
function stallWindowMs() {
  const n = Number(process.env.HERMES_HANDOVER_STALL_MS);
  return Number.isFinite(n) && n > 0 ? n : HANDOVER_STALL_MS;
}

// Is this record an open handover older than the bound? Null means "nothing to settle": not a record at all, a
// terminal one (`bound` / `failed`), or an open one still inside its window. An `at` nobody can read is null too:
// an age that cannot be computed is never guessed into a failure.
function stallOf(rec, { now = Date.now(), stallMs = stallWindowMs() } = {}) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
  const state = String(rec.state || "");
  if (!OPEN_STATES.has(state)) return null;
  const at = Date.parse(String(rec.at || ""));
  if (!Number.isFinite(at)) return null;
  const ageMs = Math.max(0, Number(now) - at);
  if (ageMs < Math.max(0, Number(stallMs) || 0)) return null;
  return {
    id: rec.id == null ? null : String(rec.id),
    state,
    at: new Date(at).toISOString(),
    ageMs,
    minutes: Math.max(1, Math.round(ageMs / 60_000)),
    pid: Number(rec.pid) || null,
    helper: Number(rec.helper) || null,
    port: Number(rec.port) || null,
  };
}

// The sentence a stalled handover leaves behind: who asked, when, how long ago, which processes were named and
// whether either of them is still there. Written here so the boot and the launcher cannot drift into two versions
// of the same fact.
function stallReason(stall, { servingPid = null, alive = pidAlive } = {}) {
  const named = Number(stall.pid);
  const helper = Number(stall.helper);
  const panelWord = named ? `panel pid ${named} ${alive(named) ? "is still alive" : "is gone"}` : "no panel pid was named";
  const helperWord = helper ? `helper pid ${helper} ${alive(helper) ? "is still alive" : "is gone"}` : "no helper pid was named";
  const servingWord = servingPid ? `; pid ${Number(servingPid)} is serving now` : "";
  return `the handover ${stall.id || "(no id)"} was still ${stall.state} ${stall.minutes} min after it was written (at ${stall.at}), ${panelWord}, ${helperWord}${servingWord} - it never reached bound or failed`;
}

/**
 * Close a handover that is over, and never move one that is not.
 *
 * Answers { wrote, state, why, record, stall, reason }. Writes at most one line:
 *   * the record names `servingPid` and is open: `bound` (this process IS the replacement the record named);
 *   * the record is open past the bound: `failed`, with stallReason() and the serving pid when one was handed in;
 *   * anything else: nothing at all, and `why` says which case it was.
 *
 * A `bound` record is never touched by any caller. That is the rule that keeps a healthy handover safe from the
 * recovery path: both callers run on a clock, and neither may rewrite a handover that already proved itself.
 */
function settleHandover(dir, { by = "boot", now = Date.now(), stallMs = stallWindowMs(), servingPid = null, alive = pidAlive } = {}) {
  const rec = readHandover(dir);
  if (!rec) return { wrote: false, state: null, why: "no handover record", record: null };
  const state = String(rec.state || "");
  if (state === "bound") return { wrote: false, state, why: "the handover is already bound", record: rec };
  const serving = Number(servingPid) || null;
  if (serving && Number(rec.pid) === serving) {
    const at = Date.parse(String(rec.at || ""));
    const reason = `pid ${serving} is the replacement the record named and it is serving, so the handover is proved`;
    const record = writeHandover(dir, {
      state: "bound",
      by,
      pid: serving,
      port: Number(rec.port) || null,
      reason,
      ms: Number.isFinite(at) ? Math.max(0, Number(now) - at) : null,
    });
    return { wrote: true, state: "bound", why: "this process is the replacement the record named", record, reason };
  }
  const stall = stallOf(rec, { now, stallMs });
  if (!stall) {
    return { wrote: false, state, why: `the handover is open but inside its ${Math.round((Number(stallMs) || 0) / 60_000)} min bound`, record: rec };
  }
  const reason = stallReason(stall, { servingPid: serving, alive });
  const record = writeHandover(dir, {
    state: "failed",
    by,
    port: stall.port,
    serving,
    servingAt: serving ? new Date(Number(now)).toISOString() : null,
    reason,
  });
  return { wrote: true, state: "failed", why: "the handover never completed", record, stall, reason };
}

// After a start the launcher has landed, say who is serving without changing the state line: this is a merge, so
// the `failed` sentence the settle just wrote stays, and the pid that closed it is added beside it.
function markServing(dir, { pid, by = "launcher", now = Date.now() } = {}) {
  const serving = Number(pid);
  if (!serving) return null;
  return writeHandover(dir, { by, serving, servingAt: new Date(Number(now)).toISOString() });
}

// The tail of a log file, as lines: what the replacement said before it died is often the whole reason, and the
// err log is where its stderr went. Read by bytes from the end so a 20 MB log costs a bounded read.
function tailOf(file, bytes = STDERR_TAIL_BYTES) {
  try {
    const st = fs.statSync(file);
    const size = Number(st.size) || 0;
    const take = Math.min(size, Math.max(0, Number(bytes) || 0));
    if (!take) return "";
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(take);
      fs.readSync(fd, buf, 0, take, size - take);
      return buf.toString("utf8").trim().slice(-Math.max(0, Number(bytes) || 0));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

// Is this pid still there? EPERM counts as alive: a process we are not allowed to signal is a process.
function pidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

module.exports = {
  HANDOVER_NAME, HISTORY_MAX, STDERR_TAIL_BYTES,
  HANDOVER_STALL_MS, OPEN_STATES,
  handoverPath, readHandover, writeHandover, tailOf, pidAlive,
  stallWindowMs, stallOf, stallReason, settleHandover, markServing,
};
