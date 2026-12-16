// THE TURN HEAD'S ONE TOKEN FIGURE, read out of the gateway's own call lines.
//
// The arithmetic lives in lib/token-cache-report.js (`contextGrowth`), because it is the same parse the token-cache
// report already does; this module is only the part that knows WHERE the log is, how much of it to read, and how to
// answer "for this turn". No new gateway field and no new counter: the call lines already carry `in=` per call.
//
// WHY THE READ IS BOUNDED. agent.log rotates at 5 MB and is rewritten by every agent on the box, so it is read by
// its TAIL - the newest few megabytes cover days of turns - and the read records the first moment it carries
// (`firstAt`). A turn that started before that moment gets NO figure rather than a delta from a partial span: the
// first call's prompt may have rotated out, and `last - first` computed without it is a smaller number that looks
// exactly like a true one. The same rule covers a log that does not exist yet: nothing to read, nothing drawn.
//
// The parsed log is cached by path, mtime and size, and every turn in one boot reads it from that one parse: the
// restore path asks for it once per restored card, and a job store holds up to eighty.
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import path from "node:path";
import { hermesHome } from "./hermes-runtime.js";
import { contextGrowth, parseAgentLog } from "./token-cache-report.js";

// The newest 8 MB of the log. A turn's calls are always within the last rotation (5 MB) plus whatever has been
// written since, so this is a whole turn's window with room over; a larger read buys nothing a settle can use.
export const LOG_READ_BYTES = 8 * 1024 * 1024;

// Where the gateway writes its call lines. HERMES_HOME is honoured, because a panel pointed at another install runs
// its turns there and the default home holds another machine's history.
export function agentLogFile() {
  return path.join(hermesHome(), "logs", "agent.log");
}

// The last `maxBytes` of a file as text, or "" when the file is not there. A window that starts mid-file drops its
// first partial line: half a log line parses as no line at all, and a reader looking for `in=` in one would find a
// number that belongs to a line it cannot see the rest of.
function readTail(file, maxBytes) {
  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    return "";
  }
  if (size <= maxBytes) {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return "";
    }
  }
  let fd = null;
  try {
    fd = openSync(file, "r");
    const start = size - maxBytes;
    const buf = Buffer.allocUnsafe(maxBytes);
    let filled = 0;
    while (filled < buf.length) {
      const n = readSync(fd, buf, filled, buf.length - filled, start + filled);
      if (!n) break;
      filled += n;
    }
    const text = buf.subarray(0, filled).toString("utf8");
    const nl = text.indexOf("\n");
    return nl >= 0 ? text.slice(nl + 1) : "";
  } catch {
    return "";
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* nothing to close */
      }
    }
  }
}

// ONE PARSE PER VERSION OF THE LOG. Keyed by path, mtime and size, so a line written since the last read is picked
// up and a rotation (a different mtime at the same path) is not served from the old file's numbers.
let cache = { file: null, mtimeMs: 0, size: 0, parsed: null, firstAt: null };

export function callsInLog(file = agentLogFile(), { maxBytes = LOG_READ_BYTES } = {}) {
  let st;
  try {
    st = statSync(file);
  } catch {
    return { calls: [], firstAt: null, lastAt: null, file, why: "no log" };
  }
  if (cache.file === file && cache.mtimeMs === st.mtimeMs && cache.size === st.size && cache.parsed) {
    return cache.parsed;
  }
  const parsed = parseAgentLog(readTail(file, maxBytes));
  const at = parsed.calls.map((c) => c.at).filter((n) => Number.isFinite(n));
  const out = {
    file,
    calls: parsed.calls,
    // The earliest instant this read carries. A turn that began before it is not covered - see the header.
    firstAt: at.length ? Math.min(...at) : null,
    lastAt: at.length ? Math.max(...at) : null,
    why: parsed.calls.length ? null : "no call lines in the read",
  };
  cache = { file, mtimeMs: st.mtimeMs, size: st.size, parsed: out };
  return out;
}

// The growth for ONE turn: `{first, last, delta, calls, single}` plus the window the caller handed in, or null when
// the log cannot prove it. A single-call turn carries `prev` as well - the session size it inherited, from the
// previous turn's last call - and has `delta: null` when the read holds no earlier call of that session, because a
// one-call turn's growth is the move it made, never its whole prompt (queue row 1132). `also` is the session id to
// try second - the panel's thread name and the gateway's own
// session id are the same string on most runs but not on a repaired session, and either one is the turn's session.
export function turnContextGrowth({ session, also = null, startedAt, endedAt, logFile = agentLogFile(), window = null } = {}) {
  const from = Date.parse(startedAt || "");
  const to = Date.parse(endedAt || "");
  if (!session || !Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  const log = callsInLog(logFile);
  if (!log.calls.length) return null;
  for (const id of [session, also]) {
    if (!id || typeof id !== "string") continue;
    const growth = contextGrowth(log.calls, { session: id, from, to, coveredFrom: log.firstAt });
    if (growth) return { ...growth, window: Number.isFinite(Number(window)) && Number(window) > 0 ? Number(window) : null };
  }
  return null;
}

// A cache reset, for a test that swaps the log under the module (the panel never needs it: path, mtime and size
// already key the cache).
export function forgetCallLog() {
  cache = { file: null, mtimeMs: 0, size: 0, parsed: null, firstAt: null };
}
