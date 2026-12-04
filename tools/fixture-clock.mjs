// tools/fixture-clock.mjs - the clock a board fixture is seeded against.
//
// WHY THIS EXISTS. The panel's liveness signal reads two things off a worktree: the date of its newest commit and the
// mtime of its dirty and untracked files (`lib/scan.js` sets `row.lastEdit` from them, and `lib/activity.js` calls the
// row live while that is inside `liveMinutes`, which is 5 minutes by default). A fixture that writes those files at
// seed time leaves both clocks at the wall clock, so the SAME board reads differently depending on when it is looked
// at: one boot's row read "Verdict: not live - no session, board entry or listening port" and the next read "Files
// edited 0s ago" plus "Verdict: live via files" (row 960 recorded the 277.11px difference, row 961 the fixture that
// froze the files but not the clock contract, and this row the harnesses that never froze them at all).
//
// THE CONTRACT. A harness that seeds a board fixture stamps the tree it seeded, once, before the panel boots:
//
//     freezeSeedTimes(repos, { at: FIXTURE_INSTANT });        // a snapshot: every row reads "not live", forever
//     freezeSeedTimes(repos, { ageMs: 60_000 });              // a live fixture: every boot reads "live" at 1m
//
// An absolute `at` is what a snapshot wants: two boots months apart read the same instant. A relative `ageMs` keeps
// the verdict a live fixture was built for (collisions need live rows) while making the AGE constant, so it no longer
// slides toward the 5-minute edge as the morning wears on. Either way the reading is an input to the fixture, not a
// property of the wall clock.
//
// WHAT IS NOT STAMPED. `.git` is skipped: nothing the liveness signal reads lives there, and a fixture has no business
// rewriting git's index. Files the harness writes AFTER the seed keep their own clock, which is what a gate that edits
// a tree mid-run and expects the row to wake up needs; `startPanel` passes `onlyOlderThan` so that is enforced there.
import { readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";

// The instant the panel's snapshot fixtures are dated from. It is the same one `tools/verify-css-split.mjs` uses for
// its store timestamps and commit dates, so a browser gate that reads two of these fixtures reads one clock.
export const FIXTURE_INSTANT = "2026-11-27T18:00:00.000Z";

// A live fixture's age: under `liveMinutes` (5 min) with room for a slow boot, and far enough from the edge that the
// verdict cannot flip inside one run.
export const LIVE_AGE_MS = 60_000;

// Stamp every file and directory under `root` (except `.git`) with one instant. `at` is an absolute date, string or
// Date; `ageMs` is the age before now to use when `at` is not given. `onlyOlderThan` (ms) leaves alone anything whose
// mtime is newer than that instant, which is how a re-boot keeps the files the harness wrote between boots.
export function freezeSeedTimes(root, { at = null, ageMs = LIVE_AGE_MS, onlyOlderThan = null, skip = new Set([".git"]) } = {}) {
  const when = at instanceof Date ? at : at ? new Date(at) : new Date(Date.now() - Number(ageMs));
  if (Number.isNaN(when.getTime())) throw new Error(`freezeSeedTimes: not a date: ${at}`);
  const touched = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      try {
        if (onlyOlderThan !== null) {
          const { mtimeMs } = statSync(p);
          if (mtimeMs > onlyOlderThan) continue;
        }
        utimesSync(p, when, when);
        touched.push(p);
      } catch {
        /* a file an open handle still holds, or one that vanished mid-walk, is not the fixture's to stamp */
      }
    }
  };
  walk(root);
  try {
    utimesSync(root, when, when);
    touched.push(root);
  } catch {
    /* the root itself is best effort, like every entry under it */
  }
  return { at: when.toISOString(), count: touched.length, root };
}

// THE SANDBOX MARKER. A fixture module that stamps its own absolute clock records it here, where the test kit reads
// it before a boot: a consumer of that module (a kit-booted gate) then boots the SAME clock the fixture chose, instead
// of the kit's live default re-stamping a snapshot fixture into life.
export function boardClockFile(dir) {
  return path.join(dir, "fixture-clock.json");
}

export function writeFixtureClock(dir, { at = FIXTURE_INSTANT, ageMs = null, tierDays = null } = {}) {
  const record = {
    at: new Date(at).toISOString(),
    ageMs: ageMs === null ? null : Number(ageMs),
    tierDays: tierDays === null ? null : Number(tierDays),
    frozeAt: Date.now(),
  };
  writeFileSync(boardClockFile(dir), JSON.stringify(record), "utf8");
  return record;
}

export function readFixtureClock(dir) {
  try {
    const saved = JSON.parse(readFileSync(boardClockFile(dir), "utf8"));
    return saved && saved.at ? saved : null;
  } catch {
    return null;
  }
}

// A one-line description of a board's liveness reading, for a harness that prints what two boots agreed on.
export function livenessDigest(state) {
  const rows = [];
  for (const project of state.projects || []) {
    for (const row of project.worktrees || []) {
      rows.push({
        project: project.name,
        name: row.name || path.basename(String(row.path || "")),
        path: String(row.path || "").replace(/\\/g, "/"),
        live: row.live === true,
        liveWhy: row.liveWhy || "",
        lastEdit: row.lastEdit || null,
        filesOn: Boolean(row.signals && row.signals.files && row.signals.files.on),
        filesAt: (row.signals && row.signals.files && row.signals.files.at) || null,
      });
    }
  }
  rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return rows;
}
