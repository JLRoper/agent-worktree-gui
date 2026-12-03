// Backing up a panel state file without putting a long digit run in its name.
//
// WHY. The panel's state directory is shared by every assistant, and assistants back a file up before editing it.
// The habit on this box was `cp queue.json queue.json.bak-<epoch milliseconds>`, which put a thirteen digit numeral
// into the directory. A plain `ls` of `~/.wag/state/assistants/assistant-2` printed seventeen of them, the
// provider's PII filter read that listing as redactable numbers, and the next request was refused with a
// content-filter 403. Two turns and one whole thread died on that. The defect is the NAME, so this module owns the
// convention rather than one call site:
//
//   a backup lives in a `backups/` subdirectory of the directory its live file belongs to, and is named
//   `<file>.<YYYYMMDD-HHMM>` - for example `backups/queue.json.20261202-0815`.
//
// The stamp is UTC to the minute, so it sorts as text and does not change meaning with the machine's timezone. A
// second backup in the same minute takes `-2`, `-3`, and so on: still one or two digits, never a run.
//
// The listing of the state directory then shows the live files and one `backups` directory, which is the property
// the reader asked for.
//
// The migration half renames the old names. It matches EXACTLY `*.bak-<13 digits>` and nothing else, so the live
// files (`queue.json`, `charter.md`, `notes.md`) are not candidates and a human-named backup such as
// `queue.json.bak-rung4` is left alone. A rename is the move: no byte is read, rewritten or deleted, and the
// destination's sha256 is compared with the source's before the move is counted.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  constants as fsConstants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
} from "node:fs";
import path from "node:path";
import os from "node:os";

/** The directory a backup is written into, beside the live file. */
export const BACKUP_DIR_NAME = "backups";
/** The stamp: eight date digits, a hyphen, four clock digits. */
export const STAMP_PATTERN = /^[0-9]{8}-[0-9]{4}$/;
/** The old name this migration repairs: anything followed by `.bak-` and exactly thirteen digits. */
export const EPOCH_BAK_PATTERN = /^(.+)\.bak-([0-9]{13})$/;
/** Where the provider's filter starts seeing a redactable number. */
export const LONG_DIGIT_RUN = /[0-9]{11,}/;
/** Live names the migration must never touch, whatever else happens. */
export const PROTECTED_NAMES = new Set(["queue.json", "charter.md", "notes.md"]);

const local = (value) => {
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) throw new Error("state-backup: not a date");
  return at;
};

const pad = (value, width = 2) => String(value).padStart(width, "0");

/** The short sortable stamp for a moment, in UTC. */
export function stampFor(value = new Date()) {
  const at = local(value);
  return [
    `${pad(at.getUTCFullYear(), 4)}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}`,
    `${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}`,
  ].join("-");
}

/** Refuse a name the provider's filter would read as a number. */
export function assertSafeName(name) {
  if (LONG_DIGIT_RUN.test(String(name))) {
    throw new Error(
      `state-backup: refusing a name with a run of eleven or more digits (${maskDigits(name)}); ` +
        "a backup is named <file>.<YYYYMMDD-HHMM> under a backups/ directory",
    );
  }
  return String(name);
}

/** Replace any long digit run with a marker, so a report never reprints the shape that caused the 403. */
export function maskDigits(text) {
  return String(text ?? "").replace(/[0-9]{11,}/g, "<digits>");
}

/** A display path: the home directory shortened to `~`, with long digit runs masked. */
export function displayPath(target, home = os.homedir()) {
  let text = String(target ?? "").replace(/\\/g, "/");
  const homeSlash = String(home ?? "").replace(/\\/g, "/");
  if (homeSlash && text.toLowerCase().startsWith(homeSlash.toLowerCase() + "/")) {
    text = "~" + text.slice(homeSlash.length);
  }
  return maskDigits(text);
}

/** The sha256 of a file, read as bytes. */
export function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

const nameKey = (target) => path.resolve(target).replace(/\\/g, "/").toLowerCase();

/** The names a plain `ls` shows: dotfiles hidden, no decoration, sorted. */
export function plainListing(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .map((entry) => entry.name)
    .filter((name) => !name.startsWith("."))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The text a plain `ls` of this directory prints, one name per line.
 *
 * It runs the platform's own `ls -1` when one is on PATH, because GNU ls sorts punctuation differently from
 * Node's collator and the point of this function is to print what the reader's shell prints. A machine with no
 * `ls` falls back to `plainListing`, which is the same set in codepoint order.
 */
export function lsOutput(dir) {
  const target = String(dir).replace(/\\/g, "/");
  const run = spawnSync("ls", ["-1", target], { encoding: "utf8", windowsHide: true });
  if (run.status === 0 && typeof run.stdout === "string") {
    return run.stdout.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  }
  return plainListing(dir).join("\n");
}

function candidateName(base, stamp, index) {
  return `${base}.${stamp}${index > 1 ? `-${index}` : ""}`;
}

function nextFree(dir, base, stamp, taken = new Set()) {
  for (let index = 1; index < 10_000; index += 1) {
    const name = candidateName(base, stamp, index);
    assertSafeName(name);
    const destination = path.join(dir, name);
    if (taken.has(nameKey(destination))) continue;
    if (!existsSync(destination)) return { name, destination };
  }
  throw new Error(`state-backup: no free backup name for ${maskDigits(base)} at ${stamp}`);
}

/**
 * Copy one file into `backups/` beside it.
 *
 * The source is never modified. The copy is exclusive (an existing backup is never overwritten), its bytes are
 * compared with the source's before the call succeeds, and its mtime is carried over so a reader can still tell
 * when the file was live.
 */
export function backupFile({ file, stamp = null, now = new Date(), dryRun = false } = {}) {
  if (!file) throw new Error("state-backup: a file is required");
  const source = path.resolve(String(file));
  const info = lstatSync(source);
  if (info.isSymbolicLink()) throw new Error(`state-backup: refusing a symlink (${displayPath(source)})`);
  if (!info.isFile()) throw new Error(`state-backup: not a regular file (${displayPath(source)})`);
  const base = path.basename(source);
  assertSafeName(base);
  const useStamp = stamp == null ? stampFor(now) : String(stamp);
  if (!STAMP_PATTERN.test(useStamp)) {
    throw new Error(`state-backup: the stamp reads YYYYMMDD-HHMM, not "${maskDigits(useStamp)}"`);
  }
  const dir = path.join(path.dirname(source), BACKUP_DIR_NAME);
  const before = sha256(source);
  const bytes = info.size;

  if (dryRun) {
    const { name, destination } = nextFree(dir, base, useStamp);
    return { source, destination, name, stamp: useStamp, bytes, sha256: before, dryRun: true };
  }

  mkdirSync(dir, { recursive: true });
  for (let index = 1; index < 10_000; index += 1) {
    const name = candidateName(base, useStamp, index);
    assertSafeName(name);
    const destination = path.join(dir, name);
    try {
      copyFileSync(source, destination, fsConstants.COPYFILE_EXCL);
    } catch (error) {
      if (error && error.code === "EEXIST") continue;
      throw error;
    }
    const copied = sha256(destination);
    const copiedSize = statSync(destination).size;
    if (copied !== before || copiedSize !== bytes) {
      try {
        unlinkSync(destination);
      } catch {
        /* the bad copy stays visible, which is better than pretending it is a backup */
      }
      throw new Error(`state-backup: the copy of ${maskDigits(base)} did not match its source and was removed`);
    }
    try {
      utimesSync(destination, info.atime, info.mtime);
    } catch {
      /* timestamps are a convenience; the bytes are the claim */
    }
    return { source, destination, name, stamp: useStamp, bytes, sha256: copied, dryRun: false };
  }
  throw new Error(`state-backup: no free backup name for ${maskDigits(base)} at ${useStamp}`);
}

function walk(dir, hits, skipped, depth = 0) {
  if (depth > 32) {
    skipped.push({ path: dir, reason: "deeper than 32 directories" });
    return;
  }
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    skipped.push({ path: dir, reason: `unreadable (${error && error.code ? error.code : "error"})` });
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      skipped.push({ path: full, reason: "symlink" });
      continue;
    }
    if (entry.isDirectory()) {
      if (entry.name === BACKUP_DIR_NAME) continue;
      walk(full, hits, skipped, depth + 1);
      continue;
    }
    if (!entry.isFile()) continue;
    const match = EPOCH_BAK_PATTERN.exec(entry.name);
    if (!match) continue;
    hits.push({ source: full, dir, base: match[1], epoch: Number(match[2]) });
  }
}

/** Every epoch-named backup under a directory, with the destination each one would take. */
export function planEpochMigration({ stateDir } = {}) {
  if (!stateDir) throw new Error("state-backup: a state directory is required");
  const root = path.resolve(String(stateDir));
  const info = statSync(root);
  if (!info.isDirectory()) throw new Error(`state-backup: not a directory (${displayPath(root)})`);
  const hits = [];
  const skipped = [];
  walk(root, hits, skipped);
  hits.sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0));

  const taken = new Set();
  const moves = [];
  for (const hit of hits) {
    if (PROTECTED_NAMES.has(path.basename(hit.source))) {
      skipped.push({ path: hit.source, reason: "a live file is never a candidate" });
      continue;
    }
    const at = new Date(hit.epoch);
    if (!Number.isFinite(hit.epoch) || Number.isNaN(at.getTime())) {
      skipped.push({ path: hit.source, reason: "the suffix is not a usable epoch" });
      continue;
    }
    const stamp = stampFor(at);
    const backupDir = path.join(hit.dir, BACKUP_DIR_NAME);
    const { name, destination } = nextFree(backupDir, hit.base, stamp, taken);
    taken.add(nameKey(destination));
    moves.push({
      source: hit.source,
      dir: hit.dir,
      destination,
      backupDir,
      name,
      base: hit.base,
      stamp,
      epoch: hit.epoch,
      bytes: statSync(hit.source).size,
    });
  }
  return { stateDir: root, moves, skipped };
}

/**
 * The listing a directory would show after this plan's moves, for a dry run's report.
 *
 * A touched directory loses its epoch names and gains one `backups` entry. The `backups/` directory itself gains
 * the new file names, so a dry run can print both halves of the change.
 */
export function projectedListing(dir, moves) {
  const target = path.resolve(dir);
  const names = new Set(existsSync(target) ? plainListing(target) : []);
  const isBackupDir = moves.some((move) => path.resolve(move.backupDir) === target);
  if (isBackupDir) {
    for (const move of moves) {
      if (path.resolve(move.backupDir) === target) names.add(path.basename(move.destination));
    }
  } else {
    for (const move of moves) {
      if (path.resolve(move.dir) === target) {
        names.delete(path.basename(move.source));
        names.add(BACKUP_DIR_NAME);
      }
    }
  }
  return [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Rename every epoch-named backup under the directory to the safe shape.
 *
 * `apply: false` writes nothing, not even a `backups/` directory. `apply: true` renames each file in place,
 * compares the destination's sha256 with the source's before counting it, and puts a file back untouched if the
 * comparison ever fails. Nothing is deleted: a rename moves the same bytes to a new name.
 */
export function migrateEpochBackups({ stateDir, apply = false } = {}) {
  const plan = planEpochMigration({ stateDir });
  const done = [];
  const failed = [];
  const touched = new Set();

  if (apply) {
    for (const move of plan.moves) {
      let destination = move.destination;
      let renamed = false;
      try {
        const info = lstatSync(move.source);
        if (info.isSymbolicLink() || !info.isFile()) {
          failed.push({ source: move.source, reason: "no longer a regular file" });
          continue;
        }
        const before = sha256(move.source);
        const bytes = info.size;
        mkdirSync(move.backupDir, { recursive: true });
        touched.add(move.dir);
        if (existsSync(destination)) {
          destination = nextFree(move.backupDir, move.base, move.stamp).destination;
        }
        renameSync(move.source, destination);
        renamed = true;
        const after = sha256(destination);
        if (after !== before || statSync(destination).size !== bytes) {
          renameSync(destination, move.source);
          renamed = false;
          failed.push({ source: move.source, reason: "the bytes changed across the rename; the file was put back" });
          continue;
        }
        done.push({ ...move, destination, sha256: after, bytes });
      } catch (error) {
        let reason = error && error.message ? maskDigits(error.message) : "rename failed";
        if (renamed) {
          try {
            renameSync(destination, move.source);
            reason += "; the file was put back";
          } catch {
            reason += `; the file is at ${displayPath(destination)} and could not be put back`;
          }
        }
        failed.push({ source: move.source, reason });
      }
    }
  }

  const listings = [...touched]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((dir) => ({ dir, text: lsOutput(dir), names: plainListing(dir) }));

  return {
    ...plan,
    apply,
    done,
    failed,
    touchedDirs: [...touched].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    listings,
    bytes: done.reduce((total, move) => total + move.bytes, 0),
  };
}
