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
//
// Last writer wins on `state`, `reason`, `pid`, `code`, `signal` and `at`; everything else is merged. The boot
// writes last in the ordinary case, and it can prove more than a probe: it IS the replacement.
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

module.exports = { HANDOVER_NAME, HISTORY_MAX, STDERR_TAIL_BYTES, handoverPath, readHandover, writeHandover, tailOf, pidAlive };
