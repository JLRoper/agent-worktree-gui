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
//
// EVERY DECISION IS ONE LINE (queue row 1270). A hold is only worth taking if the log can say afterwards how
// many dials it saved, so each decision writes exactly one info line on the shared logger this file already
// imports:
//
//   fetch skipped for <path>: <n> min left on the auth hold after <f> refusal(s)      a pass that did not dial
//   fetch probe for <path>: the auth hold ended after <f> refusal(s) - this pass is the probe
//   fetch refused for <path>: <why> - the project is held for <n> min (refusal <f>)   a hold taken
//   fetch refused for <path>: <why> - the hold extends from <a> min to <b> min (refusal <f>)
//   fetch key for <remote|path> was accepted again after <f> refusal(s)               released by a fetch
//   fetch refusal book for <remote|path> is over: <why>                               released by a person
//
// The skip and the probe are per PASS, not per hold: a held project skipped on forty consecutive passes reads
// as forty lines with the countdown in them, which is the record that answers "how many dials did we save".
// The probe is written once per hold window (a second query at the same expired `until` is not a second
// decision). The hold and the two release lines keep the wording they already had, so nothing that greps them
// breaks.
//
// THE BOOK IS A FILE (queue row 1270). It was a process Map, so a node restart dialled every held project once
// more. It is cached at `state/auth-holds.json` (lib/paths.js `authHoldsFile`), written on every change and
// read back at boot by server.js. The failure count goes in beside the hold end, so a restart resumes an
// escalation instead of restarting it at one refusal. On load an entry whose hold has already ended is dropped,
// and a missing, unreadable or corrupt file is one line and an empty book: a cache must never stop the panel
// booting. Shape:
//
//   { version: 1, savedAt: "<iso>", holds: [ { path, remote, failures, until, last, lastFailedAt, probedUntil } ] }
//
// `until` is an epoch millisecond, 0 while a refusal count is running but no hold has been taken yet.
//
// A BOOK WITH NO FILE ATTACHED STAYS IN MEMORY. `load` is what attaches one, and server.js is its only caller
// in the panel: a test (or any other importer) gets the behaviour it always had, and nothing writes into the
// reader's state directory from a module import.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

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

// The cached book's own version, and the most holds one read will take. The cap is not a policy: it is what keeps
// a corrupt file with a hundred thousand rows from becoming a hundred thousand log lines at boot.
export const AUTH_HOLD_BOOK_VERSION = 1;
export const AUTH_HOLD_BOOK_MAX = 500;

export const AUTH_REFUSAL =
  /permission denied \(publickey\)|authentication failed|repository access denied|access denied|permission to .* denied|no supported authentication methods|invalid username or password|could not read username/i;

export function isAuthRefusal(text) {
  return AUTH_REFUSAL.test(String(text || ""));
}

let now = () => Date.now();
let log = (line) => logger.info(line);
let warn = (line) => logger.warn(line);
const table = new Map(); // project path -> { remote, failures, until, last, lastFailedAt, probedUntil }
// Where the book is cached, or null for a memory-only book (see the header).
let bookFile = null;
// A write failure is said once per process, not once per refusal: a full disk must not turn every fetch pass
// into a second line about the disk.
let writeWarned = false;

const minutes = (ms) => Math.max(1, Math.round(ms / 60_000));

function oneLine(text, max = 120) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

const message = (e) => String((e && e.message) || e || "unknown error");

// The book as the file carries it: the failure count and the hold end are both here, plus the window a probe
// line was already written for, so a restart neither loses an escalation nor repeats a decision.
function snapshot() {
  const holds = [];
  for (const [key, entry] of table.entries()) {
    holds.push({
      path: key,
      remote: entry.remote || "",
      failures: entry.failures,
      until: entry.until || 0,
      last: entry.last || "",
      lastFailedAt: entry.lastFailedAt || null,
      probedUntil: entry.probedUntil || 0,
    });
  }
  return { version: AUTH_HOLD_BOOK_VERSION, savedAt: new Date(now()).toISOString(), holds: holds.slice(0, AUTH_HOLD_BOOK_MAX) };
}

// Write the book the moment it changes. Atomic (tmp + rename) so a panel killed mid-write leaves the previous
// book rather than half a one, and never thrown: the hold is already in memory and the next change retries.
function persist() {
  if (!bookFile) return false;
  try {
    mkdirSync(path.dirname(bookFile), { recursive: true });
    const tmp = `${bookFile}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(snapshot(), null, 2)}\n`, "utf8");
    renameSync(tmp, bookFile);
    return true;
  } catch (e) {
    if (!writeWarned) {
      writeWarned = true;
      warn(`auth hold book: could not write ${bookFile} (${message(e)}) - the holds stay in memory and the next change retries`);
    }
    return false;
  }
}

// Load the book at boot. `file` also attaches the cache for every later change; `file: null` detaches it. Every
// way this can go wrong answers the same usable, empty book plus one line: a cache is never allowed to be the
// reason a panel does not start. Returns { file, read, loaded, dropped, expired, error }.
export function load({ file = null, at = now() } = {}) {
  bookFile = file ? String(file) : null;
  writeWarned = false;
  const out = { file: bookFile, read: false, loaded: 0, dropped: 0, expired: [], error: null };
  if (!bookFile) return out;
  if (!existsSync(bookFile)) {
    log(`auth hold book: no file at ${bookFile} - starting with an empty book`);
    return out;
  }
  let doc = null;
  try {
    doc = JSON.parse(readFileSync(bookFile, "utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    out.error = message(e);
    warn(`auth hold book: could not read ${bookFile} (${out.error}) - ignored, the book starts empty and the file is left as it is`);
    return out;
  }
  const holds = doc && Array.isArray(doc.holds) ? doc.holds : null;
  if (!holds) {
    out.error = "no holds list in the file";
    warn(`auth hold book: ${bookFile} carries no holds list - ignored, the book starts empty and the file is left as it is`);
    return out;
  }
  out.read = true;
  table.clear();
  const expiredRows = [];
  for (const row of holds.slice(0, AUTH_HOLD_BOOK_MAX)) {
    const key = typeof row?.path === "string" ? row.path.trim() : "";
    const failures = Number(row?.failures);
    const until = Number(row?.until || 0);
    if (!key || !Number.isFinite(failures) || failures < 1 || !Number.isFinite(until) || until < 0) continue;
    // A hold that has already ended is dropped: the probe it would allow belongs to the pass that took it, and a
    // restart is not that pass. A count with no hold yet (until 0) is kept, because it is an escalation in progress.
    if (until > 0 && at >= until) {
      out.dropped += 1;
      out.expired.push(key);
      expiredRows.push({ key, failures, until });
      continue;
    }
    table.set(key, {
      remote: typeof row?.remote === "string" ? row.remote : "",
      failures,
      until,
      last: oneLine(row?.last || ""),
      lastFailedAt: typeof row?.lastFailedAt === "string" && row.lastFailedAt ? row.lastFailedAt : null,
      probedUntil: Number.isFinite(Number(row?.probedUntil)) ? Number(row?.probedUntil) : 0,
    });
    out.loaded += 1;
  }
  for (const row of expiredRows) {
    log(
      `auth hold book: dropped the expired hold on ${row.key} (${row.failures} refusal(s), it ended ${minutes(at - row.until)} min ago)`,
    );
  }
  log(
    `auth hold book: ${out.loaded} hold(s) loaded from ${bookFile}` +
      (out.dropped ? `, ${out.dropped} expired dropped` : ""),
  );
  return out;
}

// false, or the hold: { ms, minutes, failures, why }. After `until` the next fetch is the probe: it goes through.
// Each answer is one decision and one line: a skip is the dial that did not happen, and the probe is the one dial
// the hold allows, written once per window.
export function heldFor(projectPath, at = now()) {
  const key = projectPath ? String(projectPath) : "";
  const entry = key ? table.get(key) : null;
  if (!entry || !entry.until) return false;
  if (at >= entry.until) {
    if (entry.probedUntil !== entry.until) {
      entry.probedUntil = entry.until;
      log(`fetch probe for ${key}: the auth hold ended after ${entry.failures} refusal(s) - this pass is the probe`);
      persist();
    }
    return false;
  }
  const ms = entry.until - at;
  log(`fetch skipped for ${key}: ${minutes(ms)} min left on the auth hold after ${entry.failures} refusal(s)`);
  return {
    ms,
    minutes: minutes(ms),
    failures: entry.failures,
    why: entry.last || "the key was refused",
  };
}

// One more consecutive auth refusal. Holds the project once its second arrives, or widens the hold it is under.
// Returns what the caller writes on the row: { failures, holdMs, until, why }.
export function failed(projectPath, { remote = "", reason = "", at = now() } = {}) {
  const key = String(projectPath || "");
  if (!key) return null;
  const entry = table.get(key) || { remote: "", failures: 0, until: 0, last: "", lastFailedAt: null, probedUntil: 0 };
  // A live hold being widened is a different decision from a hold being taken, and the log says which: the old
  // window and the new one together are what makes a doubling readable after the fact.
  const wasHeld = entry.until > at;
  const oldMs = wasHeld ? entry.until - at : 0;
  entry.failures += 1;
  if (remote) entry.remote = String(remote);
  entry.last = oneLine(reason || entry.last || "the key was refused");
  entry.lastFailedAt = new Date(at).toISOString();
  const holdMs = Math.min(holdWindow(entry.failures), AUTH_HOLD_MAX_MS);
  if (holdMs) entry.until = at + holdMs;
  // A new window is a new probe: the old one has been written, and this one has not.
  entry.probedUntil = 0;
  table.set(key, entry);
  if (holdMs) {
    if (wasHeld) {
      log(`fetch refused for ${key}: ${entry.last} - the hold extends from ${minutes(oldMs)} min to ${minutes(holdMs)} min (refusal ${entry.failures})`);
    } else {
      log(`fetch refused for ${key}: ${entry.last} - the project is held for ${minutes(holdMs)} min (refusal ${entry.failures})`);
    }
  } else {
    log(`fetch refused for ${key}: ${entry.last} - the next refusal holds it`);
  }
  persist();
  return { failures: entry.failures, holdMs, until: entry.until, why: entry.last };
}

// The fetch answered: the count starts over, and the log says so once if the project had been refused.
export function answered(projectPath) {
  const key = String(projectPath || "");
  const entry = table.get(key);
  if (!entry) return false;
  table.delete(key);
  if (entry.failures) log(`fetch key for ${entry.remote || key} was accepted again after ${entry.failures} refusal(s)`);
  persist();
  return true;
}

// A person cleared or replaced the note, or a different failure answered: the hold it carried is over.
export function cleared(projectPath, why = "a person cleared the note") {
  const key = String(projectPath || "");
  const entry = table.get(key);
  if (!entry) return false;
  table.delete(key);
  if (entry.failures) log(`fetch refusal book for ${entry.remote || key} is over: ${why}`);
  persist();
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

// Tests only: a clock, a log sink, a warning sink, and a clean book.
export function configure({ clock = null, sink = null, warnSink = null } = {}) {
  if (clock) now = clock;
  if (sink) log = sink;
  if (warnSink) warn = warnSink;
}

export function reset() {
  table.clear();
  bookFile = null;
  writeWarned = false;
}
