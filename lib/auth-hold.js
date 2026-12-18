// A REFUSED SSH KEY STOPS BEING REDIALLED, PER PROJECT.
//
// WHY. The fetch pass dials every project whose remote is ssh, with the reader's own identity, on the fetch
// cadence. lib/remote-backoff.js holds a HOST after two consecutive host-class failures, and its classifier
// deliberately excludes an auth refusal: a per-repo answer must not mute a whole host, which is right for a
// renamed repository and wrong for a refused key. An auth refusal is a property of the ACCOUNT, it does not
// heal in thirty minutes, and the fetch pass was answering it with the same handshake at the same cadence for
// ever. The host's own sensor counted those repeats as an SSH brute-force attempt against a SEFL LAN host.
//
// WHAT THIS BOOK HOLDS: one PROJECT (keyed by its checkout path), never the host. The threshold, the base and
// the doubling are the host hold's own rule (lib/remote-backoff.js `holdWindow`): two CONSECUTIVE auth
// refusals, then one minute, two, four and so on. Only the ceiling is higher, because a host that is down
// comes back while a key that was refused stays refused: the ceiling is twelve hours, which is the remote
// book's 24-pass window (lib/remote-status.js) at a thirty minute fetch cadence.
//
// WHAT CLEARS IT: a fetch that answers, or a person clearing the note. The note the scheduler writes on the
// project row IS the hold's visible face (`refusalNote`), so a note that is gone or says something else is
// read as that person's act and the book starts over.
//
// WHAT IS A REFUSAL, and what is not: `Permission denied (publickey)`, `Authentication failed`, `Access
// denied`, `repository access denied`, `invalid username or password`, `could not read username`. A 404, a
// renamed repository, a reset handshake and a missing token are other answers and keep their own books:
// lib/remote-status.js holds a reset for N passes, and the project's cadence cooldown holds everything else.

import { logger } from "./log.js";

// THE HOST HOLD'S OWN DOUBLING (lib/remote-backoff.js): nothing before the second consecutive failure, then one
// minute, two, four and so on. Copied as numbers rather than shared as an import because that module is a hub
// (lib/assistant.js reaches it) and a one-line export there would put a hundred and forty unrelated test files in
// the changed-set gate; test/auth-hold.test.js pins the two books to the same minutes so they cannot drift.
const HOLD_AFTER_FAILURES = 2;
const HOLD_BASE_MS = 60_000;

function holdWindow(failures) {
  if (!Number.isFinite(failures) || failures < HOLD_AFTER_FAILURES) return 0;
  return HOLD_BASE_MS * 2 ** (failures - HOLD_AFTER_FAILURES);
}

// Twelve hours: the remote book's 24 passes at the panel's thirty minute fetch cadence. The host hold stops at
// half an hour because an outage ends; a refused key does not, and the whole point is that the redial narrows.
export const AUTH_HOLD_MAX_MS = 12 * 60 * 60_000;

// The prefix every refusal note starts with. The scheduler reads it back to tell its own note from a person's
// edit, so it is exported and never spelled a second time at a call site.
export const AUTH_NOTE_PREFIX = "fetch refused: the SSH key was refused";

export const AUTH_REFUSAL =
  /permission denied \(publickey\)|authentication failed|repository access denied|access denied|permission to .* denied|no supported authentication methods|invalid username or password|could not read username/i;

export function isAuthRefusal(text) {
  return AUTH_REFUSAL.test(String(text || ""));
}

let now = () => Date.now();
let log = (line) => logger.info(line);
const table = new Map(); // project path -> { remote, failures, until, last, lastFailedAt }

const minutes = (ms) => Math.max(1, Math.round(ms / 60_000));

function oneLine(text, max = 120) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// false, or the hold: { ms, minutes, failures, why }. After `until` the next fetch is the probe: it goes through.
export function heldFor(projectPath, at = now()) {
  const entry = projectPath ? table.get(String(projectPath)) : null;
  if (!entry || !entry.until || at >= entry.until) return false;
  return {
    ms: entry.until - at,
    minutes: minutes(entry.until - at),
    failures: entry.failures,
    why: entry.last || "the key was refused",
  };
}

// One more consecutive auth refusal. Holds the project once its second arrives, or widens the hold it is under.
// Returns what the caller writes on the row: { failures, holdMs, until, why }.
export function failed(projectPath, { remote = "", reason = "", at = now() } = {}) {
  const key = String(projectPath || "");
  if (!key) return null;
  const entry = table.get(key) || { remote: "", failures: 0, until: 0, last: "", lastFailedAt: null };
  entry.failures += 1;
  if (remote) entry.remote = String(remote);
  entry.last = oneLine(reason || entry.last || "the key was refused");
  entry.lastFailedAt = new Date(at).toISOString();
  const holdMs = Math.min(holdWindow(entry.failures), AUTH_HOLD_MAX_MS);
  if (holdMs) entry.until = at + holdMs;
  table.set(key, entry);
  if (holdMs) {
    log(`fetch refused for ${key}: ${entry.last} - the project is held for ${minutes(holdMs)} min (refusal ${entry.failures})`);
  } else {
    log(`fetch refused for ${key}: ${entry.last} - the next refusal holds it`);
  }
  return { failures: entry.failures, holdMs, until: entry.until, why: entry.last };
}

// The fetch answered: the count starts over, and the log says so once if the project had been refused.
export function answered(projectPath) {
  const key = String(projectPath || "");
  const entry = table.get(key);
  if (!entry) return false;
  table.delete(key);
  if (entry.failures) log(`fetch key for ${entry.remote || key} was accepted again after ${entry.failures} refusal(s)`);
  return true;
}

// A person cleared or replaced the note, or a different failure answered: the hold it carried is over.
export function cleared(projectPath, why = "a person cleared the note") {
  const key = String(projectPath || "");
  const entry = table.get(key);
  if (!entry) return false;
  table.delete(key);
  if (entry.failures) log(`fetch refusal book for ${entry.remote || key} is over: ${why}`);
  return true;
}

export function failuresFor(projectPath) {
  return table.get(String(projectPath || ""))?.failures || 0;
}

// The sentence the project row carries. With a live hold it names the refusal and the minutes left, so a reader
// asking "why is this project stale" reads the answer and what clears it in the row itself.
export function refusalNote({ failures = 1, ms = 0, why = "" } = {}) {
  const reason = oneLine(why) || "the key was refused";
  if (ms > 0) {
    return `${AUTH_NOTE_PREFIX} (${reason}). ${minutes(ms)} min left on the hold after ${failures} refusals; a successful fetch or clearing this note clears it.`;
  }
  return `${AUTH_NOTE_PREFIX} (${reason}). The next refusal holds this project for a doubling cooldown; a successful fetch or clearing this note clears it.`;
}

// Tests only: a clock, a log sink, and a clean book.
export function configure({ clock = null, sink = null } = {}) {
  if (clock) now = clock;
  if (sink) log = sink;
}

export function reset() {
  table.clear();
}
