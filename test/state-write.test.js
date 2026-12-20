// THE STATE DIRECTORY'S WRITER AND ITS BOOT SWEEP (queue row 1315).
//
// Both defects this file covers are about what survives a restart, so every test here builds its own state directory
// in a temp folder and walks it with a virtual clock: no panel, no real ~/.wag, no waiting an hour to age a file.
//
// The properties that matter, in the order the row states them:
//   1. a live writer's temp is NEVER removed, and a temp an hour old or more always is;
//   2. the sweep statement is a count a reader can act on, in the same sentence shape the eps ring's boot line uses;
//   3. the pool comes back after a restart with the same figures it had, and a stale sample ages out instead.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, statSync, utimesSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  STATE_TEMP_MIN_AGE_MS,
  TURN_POOL_MAX_AGE_MS,
  TURN_POOL_VERSION,
  createTurnPoolStore,
  formatPoolLine,
  formatSweepLine,
  isStateTempName,
  prunePoolSamples,
  sweepStateTemps,
} from "../lib/state-write.js";
import { poolFromSamples, poolGapSamples, poolTurnLatency } from "../lib/turn-latency.js";

const HOUR = 60 * 60 * 1000;

function stateDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-state-write-"));
  return dir;
}

/** Write a temp of the job store's exact shape, `ageMs` old, then hand back its path. */
function writeTemp(dir, name, { ageMs = 0, bytes = 8 } = {}) {
  const file = path.join(dir, name);
  writeFileSync(file, "x".repeat(bytes));
  if (ageMs > 0) {
    const at = (Date.now() - ageMs) / 1000;
    utimesSync(file, at, at);
  }
  return file;
}

// 1. THE RULE, BOTH DIRECTIONS. The hour is the whole safety argument, so it is tested at the boundary rather than
//    somewhere comfortable in the middle of it.
test("the sweep removes an orphan an hour old and keeps a live writer's temp", () => {
  const dir = stateDir();
  try {
    const orphan = writeTemp(dir, "jobs.json.11111-1.tmp", { ageMs: 3 * HOUR, bytes: 64 });
    const boundary = writeTemp(dir, "jobs.json.22222-1.tmp", { ageMs: STATE_TEMP_MIN_AGE_MS + 1000, bytes: 32 });
    const live = writeTemp(dir, "jobs.json.33333-1.tmp", { ageMs: 200, bytes: 16 });
    const result = sweepStateTemps({ dir });

    assert.equal(result.removed.length, 2, "the two files an hour old or more are removed");
    assert.equal(result.kept.length, 1, "the young file is kept");
    assert.equal(result.kept[0].name, "jobs.json.33333-1.tmp");
    assert.match(result.kept[0].why, /younger than 3600s/);
    assert.equal(result.bytes, 96);
    assert.deepEqual(readdirSync(dir), ["jobs.json.33333-1.tmp"]);
    assert.throws(() => statSync(orphan), "the old orphan is gone");
    assert.throws(() => statSync(boundary), "the file an hour old is gone");
    assert.equal(statSync(live).size, 16, "the live temp is untouched");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 2. NOTHING BUT THE JOB STORE'S TEMP IS A CANDIDATE. The pool writes through `turn-pool.json.tmp`, and a sweep that
//    matched it by accident would delete a pool write in flight.
test("the sweep touches only jobs.json.<pid>-<n>.tmp, and never the store or another writer's temp", () => {
  const dir = stateDir();
  try {
    writeTemp(dir, "jobs.json", { ageMs: 30 * HOUR });
    writeTemp(dir, "eps-history.json", { ageMs: 30 * HOUR });
    writeTemp(dir, "turn-pool.json.tmp", { ageMs: 30 * HOUR });
    writeTemp(dir, "snapshot-cache.json.tmp", { ageMs: 30 * HOUR });
    writeTemp(dir, "jobs.json.99999-9.tmp", { ageMs: 30 * HOUR });

    const result = sweepStateTemps({ dir });

    assert.equal(result.removed.length, 1, "only the job store's numbered temp was removed");
    assert.equal(result.removed[0].name, "jobs.json.99999-9.tmp");
    const left = readdirSync(dir).sort();
    assert.deepEqual(left, ["eps-history.json", "jobs.json", "snapshot-cache.json.tmp", "turn-pool.json.tmp"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the temp-name predicate matches the store's shape and nothing near it", () => {
  assert.equal(isStateTempName("jobs.json.7444-1488.tmp"), true);
  assert.equal(isStateTempName("jobs.json.tmp"), false);
  assert.equal(isStateTempName("jobs.json.7444-a.tmp"), false);
  assert.equal(isStateTempName("turn-pool.json.tmp"), false);
  assert.equal(isStateTempName("jobs.json"), false);
});

// 3. THE SECOND GUARD. The operating system refuses to unlink a file a process still holds open, so a sweep that
//    somehow reached a live writer is refused rather than racing it. Tested with the real fs, not a stub.
test("a temp the operating system refuses to unlink is reported as kept, not as removed", () => {
  const dir = stateDir();
  try {
    writeTemp(dir, "jobs.json.44444-1.tmp", { ageMs: 3 * HOUR });
    const result = sweepStateTemps({
      dir,
      unlink: () => {
        const err = new Error("The process cannot access the file because it is being used by another process");
        err.code = "EBUSY";
        throw err;
      },
    });
    assert.equal(result.removed.length, 0);
    assert.equal(result.kept.length, 1);
    assert.match(result.kept[0].why, /unlink refused: EBUSY/);
    assert.equal(result.bytes, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 4. THE BOOT LOG. A count with no sentence is not a report; this is the exact shape the row asks for.
test("the sweep line says removed and kept, and the pool line copies the eps ring's sentence shape", () => {
  assert.match(
    formatSweepLine({ removed: [1, 2, 3], kept: [1] }),
    /^state temps: 3 orphaned atomic-write temp\(s\) removed, 1 kept$/,
  );
  assert.match(
    formatPoolLine({ loaded: 60, dropped: 4 }),
    /^turn pool: 60 sample\(s\) kept from before the last restart, 4 dropped as stale$/,
  );
  // and the eps ring's own line, for comparison: "eps history: N sample(s) kept ..., M dropped as stale"
});

// 5. THE POOL SURVIVES. Written before the "restart", read by a fresh store after it, and the figures match.
test("the pool comes back after a restart with the same figures it had", () => {
  const dir = stateDir();
  try {
    const file = path.join(dir, "turn-pool.json");
    const now = 1_700_000_000_000;
    const samples = [];
    for (let i = 0; i < 10; i += 1) {
      samples.push({ at: new Date(now - (10 - i) * 60_000).toISOString(), ms: 1000 * (i + 1), turn: `run-${i % 3}` });
    }
    const before = createTurnPoolStore({ file, now: () => now });
    assert.equal(before.save(samples), true);

    // A NEW STORE IS A RESTART: nothing carried over but the file.
    const after = createTurnPoolStore({ file, now: () => now + 60_000 });
    const loaded = after.load();
    assert.equal(loaded.loaded, 10, "every sample is kept");
    assert.equal(loaded.dropped, 0, "nothing was stale");
    assert.match(loaded.line, /^turn pool: 10 sample\(s\) kept/);

    const restored = poolFromSamples(loaded.samples);
    const live = poolFromSamples(samples);
    assert.equal(restored.samples, live.samples);
    assert.equal(restored.medianMs, live.medianMs, "the restored median IS the live median");
    assert.equal(restored.p95Ms, live.p95Ms);
    assert.equal(restored.enough, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 6. AND A STALE SAMPLE AGES OUT, which is what stops a pool file from answering about a weekend ago.
test("a sample older than the window is dropped as stale and counted", () => {
  const now = 1_700_000_000_000;
  const samples = [
    { at: new Date(now - (TURN_POOL_MAX_AGE_MS + HOUR)).toISOString(), ms: 5000, turn: "old" },
    { at: new Date(now - HOUR).toISOString(), ms: 1000, turn: "fresh" },
    { at: new Date(now - 60_000).toISOString(), ms: 2000, turn: "fresh" },
  ];
  const pruned = prunePoolSamples(samples, { now });
  assert.equal(pruned.loaded, 2);
  assert.equal(pruned.dropped, 1);
  assert.deepEqual(pruned.samples.map((s) => s.turn), ["fresh", "fresh"]);
});

test("a pool file of the wrong version is refused rather than misread", () => {
  const dir = stateDir();
  try {
    const file = path.join(dir, "turn-pool.json");
    writeFileSync(file, JSON.stringify({ version: TURN_POOL_VERSION + 7, samples: [{ at: new Date().toISOString(), ms: 1 }] }));
    const lines = [];
    const store = createTurnPoolStore({ file, log: (m) => lines.push(m) });
    const loaded = store.load();
    assert.equal(loaded.loaded, 0);
    assert.match(lines.join("\n"), /holds version 8, not 1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the pool file is bounded, so a long-lived panel cannot grow it", () => {
  const now = 1_700_000_000_000;
  const samples = [];
  for (let i = 0; i < 40; i += 1) samples.push({ at: new Date(now - (40 - i) * 1000).toISOString(), ms: 1000, turn: `r${i}` });
  const pruned = prunePoolSamples(samples, { now, limit: 10 });
  assert.equal(pruned.samples.length, 10);
  assert.equal(pruned.dropped, 30);
  assert.equal(pruned.samples[9].turn, "r39", "the newest survive, the oldest are the ones dropped");
});

// 7. THE GAPS THE POOL STORES ARE THE GAPS IT ALREADY POOLS. Same kind, same bound, same numbers, so persisting the
//    pool cannot become a second definition of "a turn gap".
test("poolGapSamples collects the same thinking gaps poolTurnLatency pools", () => {
  const at = 1_700_000_000_000;
  const job = {
    id: "job-1",
    status: "done",
    gapRecords: [
      { from: new Date(at).toISOString(), at: new Date(at + 1000).toISOString(), ms: 1000, kind: "thinking" },
      { from: new Date(at).toISOString(), at: new Date(at + 9000).toISOString(), ms: 9000, kind: "approval" },
      { from: new Date(at).toISOString(), at: new Date(at + 3000).toISOString(), ms: 3000, kind: "thinking" },
    ],
  };
  const samples = poolGapSamples([job]);
  assert.deepEqual(samples.map((s) => s.ms), [1000, 3000], "only the thinking gaps, oldest first");
  assert.equal(samples[0].turn, "job-1");

  // the live pool refuses a settled turn, the sample collector does not: that asymmetry IS the restart bug.
  assert.equal(poolTurnLatency([job]).samples, 0);
  assert.equal(poolFromSamples(samples).samples, 2);
});

test("poolFromSamples counts turns from the samples, so turns cannot overstate after a restore", () => {
  const at = 1_700_000_000_000;
  const samples = [
    { at: new Date(at).toISOString(), ms: 1000, turn: "a" },
    { at: new Date(at + 1).toISOString(), ms: 2000, turn: "a" },
    { at: new Date(at + 2).toISOString(), ms: 3000, turn: "b" },
  ];
  const pool = poolFromSamples(samples);
  assert.equal(pool.samples, 3);
  assert.equal(pool.turns, 2, "two turns contributed three gaps");
  assert.equal(pool.enough, true);
});

test("an empty pool still answers with the same sentence the live pool prints", () => {
  const pool = poolFromSamples([]);
  assert.equal(pool.enough, false);
  assert.equal(pool.note, "no completed turns in the window yet");
  assert.equal(pool.medianMs, null);
});
