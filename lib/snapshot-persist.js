// THE BOARD THE LAST SUCCESSFUL BUILD ASSEMBLED, ON DISK (queue row 1312).
//
// WHAT THIS IS FOR. `snapshotBody` assembles the live stores from scratch on every build: nothing is kept between
// builds and nothing at all across a restart. On the live panel a build measured 599-1371 ms through one ten minute
// window, and the FIRST build after a boot measured 11023 ms - and /api/state answers nothing until that build
// finishes, so the first paint paid it before a single row was drawn. The repository already solved this shape twice:
// `state/tree-cache.json` (lib/tree-cache.js) and `state/initiatives-cache.json` are written when their data changes and
// read at boot, which is where "tree cache: 400 tree(s) ready from the last successful scan" comes from. This module is
// the same idea for the assembled snapshot.
//
// WHAT IS WRITTEN, and why it is not JSON. The snapshot is already a 5 MB string by the time it is worth saving, so
// wrapping it in a JSON document would escape every quote in it and pay the parse twice on the way back. The file is
// ONE HEADER LINE and then the snapshot text, byte for byte:
//
//   {"version":1,"at":"2026-12-20T06:11:28.000Z","bytes":5015192}
//   {"generatedAt":"2026-12-20T06:11:28.000Z","tookMs":1371,...}
//
// A READ THAT CANNOT TRUST THE FILE ANSWERS null, never a fragment. Four checks stand between the file and the first
// paint: the header parses, its `version` is this module's, its `bytes` equals the text that follows it (so a truncated
// write is caught exactly), and the text parses as JSON with the `generatedAt` the header claimed. A file that fails
// any of them - a hand edit, a disk that lied, a half write from an older writer - is IGNORED, the reason is logged,
// and the boot does its ordinary build. That is the "never served torn" rule: a wrong first paint is worse than a slow
// one.
//
// THE WRITE IS THROTTLED, and the throttle is a time window rather than a count. A build costs 0.6-1.4 s and the text
// is about 5 MB, so a write per build would put 5 MB on the disk every time the board moves - at the refresh floor
// that is up to 1,200 writes and ~6 GB an hour on a busy fleet - to save a boot that happens maybe twice a day.
// SNAPSHOT_PERSIST_MIN_INTERVAL_MS is 120 s: at most 30 writes an hour, and the file is never more than two minutes
// behind the board, which is far below the 11 s the boot used to block on. A panel whose board does not change writes
// NOTHING (the text is compared before the window is even considered), so a quiet panel adds no disk work at all.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The file's own format. A file written by a NEWER panel is refused, never guessed at. */
export const SNAPSHOT_PERSIST_VERSION = 1;

/** At most one write per two minutes: see the throttle note above. */
export const SNAPSHOT_PERSIST_MIN_INTERVAL_MS = 120_000;

/** A day. A whole board older than that is a different board - every row re-read, PRs merged, jobs gone - and the
 *  tree cache keeps rows for a week because a row is a durable fact while this is one moment's assembly. */
export const SNAPSHOT_PERSIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const HEADER_END = "\n";

// One line of header, then the snapshot text unchanged. `bytes` is what makes a truncation exact rather than a guess.
function encode(text, { at }) {
  const header = JSON.stringify({ version: SNAPSHOT_PERSIST_VERSION, at, bytes: Buffer.byteLength(text, "utf8") });
  return `${header}${HEADER_END}${text}`;
}

// A torn, truncated or hand-edited file must not reach a reader, so every check here is a refusal and not a repair.
function decode(body, { now, maxAgeMs }) {
  const cut = body.indexOf(HEADER_END);
  if (cut < 0) return { error: "no header line" };
  let header = null;
  try {
    header = JSON.parse(body.slice(0, cut));
  } catch {
    return { error: "the header is not JSON" };
  }
  if (!header || typeof header !== "object") return { error: "the header is not an object" };
  const version = Number(header.version) || 0;
  if (version !== SNAPSHOT_PERSIST_VERSION) {
    return { error: `format version ${version} is not ${SNAPSHOT_PERSIST_VERSION}` };
  }
  const text = body.slice(cut + 1);
  const bytes = Number(header.bytes);
  if (!Number.isFinite(bytes) || Buffer.byteLength(text, "utf8") !== bytes) {
    return { error: `the text is ${Buffer.byteLength(text, "utf8")} bytes and the header says ${header.bytes}` };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: "the snapshot text is not JSON (a torn or truncated write)" };
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.projects) || typeof parsed.generatedAt !== "string") {
    return { error: "the snapshot text does not have the board's shape" };
  }
  const at = Date.parse(String(header.at || ""));
  if (!Number.isFinite(at)) return { error: "the header carries no readable build time" };
  const stamped = Date.parse(parsed.generatedAt);
  if (!Number.isFinite(stamped) || Math.abs(stamped - at) > 1000) {
    return { error: "the header's build time and the snapshot's own generatedAt disagree" };
  }
  const ageMs = Math.max(0, now - at);
  if (ageMs > maxAgeMs) {
    return { error: `it is ${Math.round(ageMs / 60000)} minute(s) old, past the ${Math.round(maxAgeMs / 60000)} minute limit` };
  }
  return { text, at, ageMs, bytes };
}

/**
 * Read the persisted snapshot. Answers `{ text, at, ageMs, bytes }` or null; a file that is missing is the ordinary
 * first boot and says nothing, while a file that is present and refused names why in `log`.
 */
export function readSnapshotFile(file, { now = Date.now(), maxAgeMs = SNAPSHOT_PERSIST_MAX_AGE_MS, log = () => {} } = {}) {
  if (!file || !existsSync(file)) return null;
  let body = "";
  try {
    body = readFileSync(file, "utf8");
  } catch (err) {
    log(`snapshot cache: could not read ${file} (${String((err && err.message) || err)}) - the first paint waits for a fresh build`);
    return null;
  }
  const answer = decode(body, { now, maxAgeMs });
  if (answer.error) {
    log(`snapshot cache: ${file} ignored (${answer.error}) - the first paint waits for a fresh build`);
    return null;
  }
  return { text: answer.text, at: new Date(answer.at).toISOString(), ageMs: answer.ageMs, bytes: answer.bytes };
}

/** Write the snapshot atomically: a temp file beside it, then a rename, so no reader ever sees a half document. */
export function writeSnapshotFile(file, { text, at = new Date().toISOString() } = {}) {
  if (!file || typeof text !== "string" || !text) return { written: 0, at: null };
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const body = encode(text, { at });
  writeFileSync(tmp, body, "utf8");
  renameSync(tmp, file);
  return { written: body.length, at };
}

/**
 * The writer the panel holds. `schedule(text, at)` is called after every committed snapshot text and decides, from the
 * throttle and from whether the text moved at all, whether this one is worth a write.
 */
export function createSnapshotPersist({
  file = null,
  log = () => {},
  now = () => Date.now(),
  minIntervalMs = SNAPSHOT_PERSIST_MIN_INTERVAL_MS,
  maxAgeMs = SNAPSHOT_PERSIST_MAX_AGE_MS,
} = {}) {
  let lastWriteAt = 0;
  let lastAttempted = null;
  let lastWritten = null;
  let lastAt = null;
  let pending = null; // { text, at } - the newest text the throttle has not written yet
  let timer = null;
  let written = 0;
  let skippedUnchanged = 0;
  let skippedThrottle = 0;
  let failures = 0;

  // Write the pending text, if there is one. The only place a write happens, so the interval governs every path.
  function flush() {
    if (!pending) return false;
    const { text, at } = pending;
    try {
      const out = writeSnapshotFile(file, { text, at });
      lastWriteAt = now();
      lastWritten = text;
      lastAt = at;
      pending = null;
      written += 1;
      return Boolean(out.written);
    } catch (err) {
      // A cache that cannot be written is a slower first paint, never a broken board: the next build tries again.
      pending = null;
      failures += 1;
      log(`snapshot cache: could not write ${file} (${String((err && err.message) || err)}) - the next build retries`);
      return false;
    }
  }

  // A THROTTLED CHANGE IS NOT DROPPED. Without this a board that moved once and then went quiet would leave the file
  // at whatever the last permitted write held - 30 minutes old, or a day - which is the "old file" case the reader was
  // promised would be rebuilt, arriving by the back door. The timer fires when the interval expires and writes the
  // newest text the whole time; it is unref'd, so a quiet panel still exits when told to.
  function arm() {
    if (timer || !pending) return;
    const wait = Math.max(25, minIntervalMs - (now() - lastWriteAt));
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, wait);
    if (typeof timer.unref === "function") timer.unref();
  }

  const stats = () => ({
    file: file || null,
    minIntervalMs,
    maxAgeMs,
    written,
    skippedUnchanged,
    skippedThrottle,
    failures,
    pendingBytes: pending ? pending.text.length : 0,
    timerArmed: Boolean(timer),
    lastWriteAt: lastWriteAt ? new Date(lastWriteAt).toISOString() : null,
    lastAt,
    lastBytes: lastWritten ? lastWritten.length : 0,
  });
  return {
    file,
    read(options = {}) {
      return readSnapshotFile(file, { now: now(), maxAgeMs, log, ...options });
    },
    // Called for EVERY committed snapshot text. A repeat of the newest text is refused before the window is consulted:
    // a quiet board must cost nothing at all, not one skipped-decision per build.
    schedule(text, at = new Date(now()).toISOString()) {
      if (!file || typeof text !== "string" || !text) return false;
      if (text === lastAttempted) {
        skippedUnchanged += 1;
        return false;
      }
      lastAttempted = text;
      pending = { text, at };
      if (!lastWriteAt || now() - lastWriteAt >= minIntervalMs) return flush();
      skippedThrottle += 1;
      arm();
      return false;
    },
    // Write the pending text now, whatever the interval says. Nothing in the panel calls it on a clock of its own; it is
    // here so a test can prove the pending write without waiting two minutes, and so a shutdown could flush one day.
    flush,
    stats,
  };
}
