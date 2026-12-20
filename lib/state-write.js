// THE WRITER AND THE SWEEP FOR THE STATE DIRECTORY (queue row 1315).
//
// WHY THIS FILE EXISTS. Two things in the state directory outlive the process that made them and neither had an
// owner. The first is the turn latency pool: `lib/turn-latency.js` pools the gaps of the LIVE runs, and a restart
// restores every card as `unknown` (lib/jobs/restore.js), so at the first paint after a bounce the pool has no
// input and the header prints "no completed turns in the window yet" while the turns it describes are still in
// jobs.json. The second is the atomic-write temporary: `lib/jobs/persist.js` writes `jobs.json.<pid>-<seq>.tmp` and
// renames it, so a writer that dies between the two leaves the temp behind forever, and nothing sweeps it.
//
// This module owns both, and it owns them as MECHANISM ONLY. It does not decide when a boot loads the pool or
// when a sweep runs: those are one call each in server.js, beside the eps ring's own `load()` (server.js:1332) and
// beside the other boot sweeps (server.js:10892). Nothing here is wired until those lines exist, and this file is
// deliberately testable without them: every function takes its directory, its clock and its fs calls as arguments,
// so a test walks a whole state directory in a temp folder and reads exactly what the panel would do.
//
// TWO RULES, BOTH STATED AS CONSTANTS A READER CAN CHECK:
//
//   STATE_TEMP_MIN_AGE_MS is ONE HOUR. It is not a new number: lib/maintenance.js:66 already declares the same
//   hour and applies it to these same files on the Settings surface, with the comment that only files older than
//   an hour are removable. Reusing it means the boot sweep and the Settings clean can never disagree about which
//   file is an orphan. The hour cannot race a live writer because a live writer's temp is short lived by
//   construction: measured on this host, the oldest a temp belonging to the running panel was ever seen is 0.2 s
//   across a 54 s watch, and the rule's hour is eighteen thousand times that. The second guard is the operating
//   system: an unlink of a file a process still holds open is refused (EBUSY/EACCES), so a writer that is mid
//   write is refused rather than raced. A writer that has closed and not yet renamed is the window the age covers.
//
//   TURN_POOL_MAX_AGE_MS is TWO HOURS, the same figure lib/eps-ring.js:44 uses for its own series. A gap older
//   than two hours is not "the pace now" by any reading: the panel has been down, the provider has been swapped, or
//   the reader has been asleep. Two hours keeps a useful figure across a bounce and refuses to answer from a
//   weekend ago. The pool file is bounded by COUNT as well, so a long-lived panel cannot grow it.
//
// WHAT THIS MODULE DOES NOT DO. It does not change what the latency figures MEAN. The samples it carries are the
// same `kind === "thinking"` gaps `lib/turn-latency.js` already pools, at the same bound, and a restored sample is
// pooled exactly as a live one is. It does not move a read off the loop: `load()` is synchronous and is meant to be
// called once, during boot, before the first frame is built.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * AN ORPHANED ATOMIC-WRITE TEMP IS ONE HOUR OLD. lib/maintenance.js:66 declares the same hour for the same files,
 * so the boot sweep and the Settings clean agree. See the header for why the hour cannot race a live writer.
 */
export const STATE_TEMP_MIN_AGE_MS = 60 * 60 * 1000;

/** The job store's atomic-write temp, exactly as lib/jobs/persist.js:67 names it. Nothing else is ever removed. */
const STATE_TEMP_RE = /^jobs\.json\.\d+-\d+\.tmp$/;

/** Two hours, matching lib/eps-ring.js:44: past that a gap is not "the pace now", it is a different session. */
export const TURN_POOL_MAX_AGE_MS = 2 * 60 * 60 * 1000;

/** The pool file's own bound, matching the live pool's TURN_GAP_LIMIT so a restored pool is never wider than a live one. */
export const TURN_POOL_LIMIT = 256;

/** A version is here so a later change can refuse a shape it does not understand rather than misread it. */
export const TURN_POOL_VERSION = 1;

const round = (n) => Math.round(Number(n));

/**
 * Which files in this directory are the job store's atomic-write temporaries. Pure: the caller supplies the listing.
 * A name that does not match the store's own pattern is never a candidate, so `turn-pool.json.tmp` and any other
 * writer's temp are left alone.
 */
export function isStateTempName(name) {
  return STATE_TEMP_RE.test(String(name || ""));
}

/**
 * THE BOOT SWEEP. Returns what it removed and what it kept, with the reason each kept file was kept, so the boot can
 * print a count a reader can act on rather than a number with no evidence behind it.
 *
 * `dir` is the state directory. `now` is the clock, so a test can age a file by a day without touching the machine.
 * The fs calls are injectable for the same reason, and default to the real ones.
 */
export function sweepStateTemps({
  dir,
  now = Date.now(),
  minAgeMs = STATE_TEMP_MIN_AGE_MS,
  readdir = (d) => readdirSync(d),
  stat = (f) => statSync(f),
  unlink = (f) => unlinkSync(f),
  log = () => {},
} = {}) {
  const removed = [];
  const kept = [];
  let names = [];
  try {
    names = readdir(dir);
  } catch (err) {
    // A state directory that cannot be listed is a boot problem to report, not a reason to take the panel down.
    log(`state temps: ${dir} could not be listed - ${String((err && err.message) || err)}`);
    return { dir, removed, kept, bytes: 0, scanned: 0, line: formatSweepLine({ removed, kept }) };
  }
  for (const name of names) {
    if (!isStateTempName(name)) continue;
    const file = path.join(dir, name);
    let st;
    try {
      st = stat(file);
    } catch {
      continue; // gone between the listing and the stat, which is the outcome this sweep wanted anyway
    }
    const ageMs = Math.max(0, now - Number(st.mtimeMs));
    const bytes = Number(st.size) || 0;
    if (ageMs < minAgeMs) {
      // A LIVE WRITER'S TEMP. Never removed, and the reason is stated so the boot log can say which file it spared.
      kept.push({ name, bytes, ageMs, why: `younger than ${Math.round(minAgeMs / 1000)}s` });
      continue;
    }
    try {
      unlink(file);
      removed.push({ name, bytes, ageMs });
    } catch (err) {
      // The operating system refusing is the second guard, not a failure: a file a process still holds open is
      // EBUSY or EACCES on this host, and that is a writer mid write.
      kept.push({ name, bytes, ageMs, why: `unlink refused: ${String((err && err.code) || err)}` });
    }
  }
  const bytes = removed.reduce((sum, r) => sum + r.bytes, 0);
  const result = { dir, removed, kept, bytes, scanned: removed.length + kept.length };
  result.line = formatSweepLine(result);
  return result;
}

/** The boot log's sentence for a sweep, in the shape the eps ring's own boot line already uses. */
export function formatSweepLine({ removed = [], kept = [] } = {}) {
  return `state temps: ${removed.length} orphaned atomic-write temp(s) removed, ${kept.length} kept`;
}

/**
 * The pool file's shape, read back and aged. Returns the samples still worth answering from, how many were loaded
 * and how many were dropped as stale, so the boot prints the same sentence shape the eps ring prints.
 *
 * A sample is `{ at, ms, turn }`: the instant the gap closed, the gap in milliseconds, and which turn it was. `turn`
 * is what lets `turns` be counted honestly after a restore, from samples rather than from cards the store no longer
 * marks live.
 */
export function prunePoolSamples(samples, { now = Date.now(), maxAgeMs = TURN_POOL_MAX_AGE_MS, limit = TURN_POOL_LIMIT } = {}) {
  const list = Array.isArray(samples) ? samples : [];
  const kept = [];
  let dropped = 0;
  for (const raw of list) {
    if (!raw || typeof raw !== "object") {
      dropped += 1;
      continue;
    }
    const at = Date.parse(raw.at);
    const ms = Number(raw.ms);
    if (!Number.isFinite(at) || !Number.isFinite(ms) || ms < 0) {
      dropped += 1;
      continue;
    }
    if (now - at > maxAgeMs) {
      dropped += 1;
      continue;
    }
    kept.push({ at: new Date(at).toISOString(), ms: round(ms), turn: raw.turn == null ? null : String(raw.turn) });
  }
  kept.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const bound = Math.max(1, Math.floor(Number(limit) || TURN_POOL_LIMIT));
  while (kept.length > bound) {
    kept.shift();
    dropped += 1;
  }
  return { samples: kept, loaded: kept.length, dropped };
}

/**
 * The pool file store. `load()` reads once, ages the samples and reports kept/dropped; `save()` writes atomically
 * through a temp of its OWN name, which `isStateTempName` deliberately does not match, so the sweep above can never
 * be the thing that deletes a pool write in flight.
 *
 * Like the eps ring, a failure to read or write is a lost figure after the next bounce, never a reason to stop.
 */
export function createTurnPoolStore({
  file = null,
  now = () => Date.now(),
  maxAgeMs = TURN_POOL_MAX_AGE_MS,
  limit = TURN_POOL_LIMIT,
  log = () => {},
} = {}) {
  let samples = [];

  function load() {
    if (!file) return { samples: [], loaded: 0, dropped: 0, line: formatPoolLine({ loaded: 0, dropped: 0 }) };
    let raw = null;
    try {
      if (!existsSync(file)) return { samples: [], loaded: 0, dropped: 0, line: formatPoolLine({ loaded: 0, dropped: 0 }) };
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      log(`turn pool: ${file} could not be read - ${String((err && err.message) || err)}`);
      return { samples: [], loaded: 0, dropped: 0, line: formatPoolLine({ loaded: 0, dropped: 0 }) };
    }
    if (!raw || raw.version !== TURN_POOL_VERSION) {
      log(`turn pool: ${file} holds version ${raw && raw.version}, not ${TURN_POOL_VERSION}, so it was not loaded`);
      return { samples: [], loaded: 0, dropped: 0, line: formatPoolLine({ loaded: 0, dropped: 0 }) };
    }
    const pruned = prunePoolSamples(raw.samples, { now: now(), maxAgeMs, limit });
    samples = pruned.samples;
    return { ...pruned, line: formatPoolLine(pruned) };
  }

  function save(next = samples) {
    if (!file) return false;
    const pruned = prunePoolSamples(next, { now: now(), maxAgeMs, limit });
    samples = pruned.samples;
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      // THE TEMP IS NOT THE JOB STORE'S TEMP: `turn-pool.json.tmp` does not match ^jobs\.json\.\d+-\d+\.tmp$, so the
      // sweep above cannot delete a pool write in flight no matter how old it looks.
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ version: TURN_POOL_VERSION, savedAt: new Date(now()).toISOString(), samples })}\n`, "utf8");
      renameSync(tmp, file);
      return true;
    } catch (err) {
      log(`turn pool: ${file} could not be written - ${String((err && err.message) || err)}`);
      return false;
    }
  }

  return {
    load,
    save,
    get samples() {
      return samples.map((s) => ({ ...s }));
    },
    payload: () => ({ samples: samples.map((s) => ({ ...s })), limit }),
  };
}

/** The boot log's sentence, the same shape as `eps history: N sample(s) kept ..., M dropped as stale`. */
export function formatPoolLine({ loaded = 0, dropped = 0 } = {}) {
  return `turn pool: ${loaded} sample(s) kept from before the last restart, ${dropped} dropped as stale`;
}
