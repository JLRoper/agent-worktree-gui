// AN INSTRUMENT MAY NOT PUBLISH A BUILD IT DID NOT TAKE (queue row 1400).
//
// tools/measure-frame-build.mjs called its first GET /api/state "the cold read" and published what it timed: 94.1 ms in
// docs/reports/measure-main-loop-3.43.36.html and 77 ms on row 1400's own run. Neither was a build. The boot pass
// builds the board before any client can ask - server.js starts the boot slice before it walks the fleet, and
// broadcastSnapshot calls snapshot() even with no tab attached - so the first read either assembles the text over an
// object it already had or serves a text it already holds.
//
// What the tests pin, in the order the reading is taken:
//   - the read's KIND from the panel's own cache counters: a build (and whether it was the process's first), an
//     assembly over a warm object, a current serve, a stale serve, and the two frames that carry the snapshotFrame
//     marker. Nothing is ever classified as a build on the strength of being first.
//   - what the panel had ALREADY built before the tool's first look, which is the marker that makes the no-cold-arm
//     claim checkable, including the honest unknown when no diagnostics answer arrived;
//   - the phase log quoted WITH ITS SHAPE: entries at or above the threshold only, a ring of the last 20, and how many
//     were dropped - so a phase that is missing cannot be read as a fast phase;
//   - the entries the ring gained while the tool watched, kept apart from the ones that were already there;
//   - the frame's own size and counts from its bytes, with a parse failure reported rather than guessed at;
//   - the tool's source carries no cold arm any more and does carry the boot marker, which is a claim about the file,
//     not about a run: the row is closed when the arm cannot come back by accident.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  FRAME_PHASES,
  PHASE_RING_CAP,
  bootBuildMarker,
  classifyRead,
  frameCounts,
  phaseLogShape,
  phasesSince,
  readPhaseLog,
  summarizePhase,
} from "../tools/frame-build-reading.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..", "tools", "measure-frame-build.mjs");

// The shape of GET /api/diagnostics .snapshot (lib/snapshot-cache.js stats()), with the fields the reading uses.
function counters({ generation = 100, misses = 0, hits = 0, textMisses = 0, textHits = 0, textGeneration = null, lastBuildMs = null, lastBuiltAt = null, seeded = null } = {}) {
  return {
    generation,
    misses,
    hits,
    textMisses,
    textHits,
    textGeneration: textGeneration ?? generation,
    lastBuildMs,
    lastBuiltAt,
    seeded,
  };
}

test("a read that builds the object is a build, and says whether it was the process's first", () => {
  const first = classifyRead({ before: counters({ misses: 0 }), after: counters({ misses: 1, textMisses: 1 }) });
  assert.equal(first.kind, "build");
  assert.deepEqual(first.deltas, { objectBuilds: 1, objectHits: 0, textBuilds: 1, textHits: 0 });
  assert.match(first.why, /first build/);

  // The same read on a process that had already built twice is a rebuild, not a first build.
  const again = classifyRead({ before: counters({ misses: 2 }), after: counters({ misses: 3, textMisses: 4 }) });
  assert.equal(again.kind, "build");
  assert.match(again.why, /rebuild, not a first build/);
  assert.match(again.why, /already been built 2 time/);
});

test("a read that assembles the text over an object built earlier is an assembly, never a build", () => {
  const reading = classifyRead({ before: counters({ misses: 3, textMisses: 3 }), after: counters({ misses: 3, textMisses: 4 }) });
  assert.equal(reading.kind, "assembly");
  assert.equal(reading.deltas.objectBuilds, 0);
  assert.equal(reading.deltas.textBuilds, 1);
  assert.match(reading.why, /already built \(misses flat at 3\)/);
  assert.match(reading.why, /assembly, not a build/);
});

test("a read that builds nothing is a serve, split by whether the text it answered described the current board", () => {
  const current = classifyRead({
    before: counters({ generation: 42, textGeneration: 42, misses: 2, textMisses: 3 }),
    after: counters({ generation: 42, textGeneration: 42, misses: 2, textMisses: 3 }),
  });
  assert.equal(current.kind, "serve-current");
  assert.match(current.why, /served the text this process had committed for the current generation 42/);

  const stale = classifyRead({
    before: counters({ generation: 1942, textGeneration: 1536, misses: 3, textMisses: 3 }),
    after: counters({ generation: 1942, textGeneration: 1536, misses: 3, textMisses: 3 }),
  });
  assert.equal(stale.kind, "serve-stale");
  assert.equal(stale.served.current, false);
  assert.match(stale.why, /generation 1536 while the board was at 1942/);
  assert.match(stale.why, /stale-while-revalidate/);
});

test("a frame carrying the snapshotFrame marker is a frame on disk or a last-frame serve, by what the cache held", () => {
  const persisted = classifyRead({
    before: counters({ generation: 7, seeded: { at: "2026-12-22T08:29:20.542Z", ageMs: 60000 } }),
    after: counters({ generation: 7, seeded: { at: "2026-12-22T08:29:20.542Z", ageMs: 60000 } }),
    frameMarker: true,
  });
  assert.equal(persisted.kind, "serve-persisted");
  assert.match(persisted.why, /frame the last process persisted/);

  const lastFrame = classifyRead({ before: counters({ generation: 9 }), after: counters({ generation: 9 }), frameMarker: true });
  assert.equal(lastFrame.kind, "serve-last-frame");
  assert.match(lastFrame.why, /lastFrame\(\)/);
});

test("counters that were not read around the request leave the read unclassified", () => {
  const missing = classifyRead({ before: null, after: counters() });
  assert.equal(missing.kind, "unknown");
  assert.match(missing.why, /not read around this request/);
  assert.equal(missing.deltas, null);
});

test("the boot marker says what the panel had built before the tool could look", () => {
  const built = bootBuildMarker({
    snapshot: { misses: 1, hits: 0, textMisses: 1, lastBuildMs: 484, lastBuiltAt: "2026-12-22T08:27:06.004Z", builtAt: "2026-12-22T08:27:05.900Z", seeded: null },
  });
  assert.equal(built.known, true);
  assert.equal(built.objectBuilds, 1);
  assert.equal(built.lastBuildMs, 484);
  assert.match(built.why, /no read this tool makes can be the process's first build/);

  const nothingYet = bootBuildMarker({ snapshot: { misses: 0 } });
  assert.equal(nothingYet.known, true);
  assert.match(nothingYet.why, /a read can still be its first build/);

  const unread = bootBuildMarker(null);
  assert.equal(unread.known, false);
  assert.match(unread.why, /unknown/);
});

test("the phase log is quoted with its shape, so a missing phase cannot be read as a fast one", () => {
  const syncPhases = {
    thresholdMs: 250,
    count: 24,
    maxMs: 764,
    recent: [
      { phase: "snapshot construction", ms: 484, at: "2026-12-22T08:27:06.004Z" },
      { phase: "snapshot construction", ms: 723, at: "2026-12-22T08:29:21.265Z" },
      { phase: "snapshot commit", ms: 764, at: "2026-12-22T08:29:21.306Z" },
      { phase: "row extras", ms: 300, at: "2026-12-22T08:29:30.000Z" },
    ],
  };
  const shape = phaseLogShape(syncPhases);
  assert.equal(shape.thresholdMs, 250);
  assert.equal(shape.ringCap, PHASE_RING_CAP);
  assert.equal(shape.ringCap, 20);
  assert.equal(shape.count, 24);
  assert.equal(shape.ringLength, 4);
  assert.equal(shape.dropped, 20);
  assert.deepEqual(shape.fields, ["phase", "ms", "at"]);
  assert.match(shape.records, /at or above 250 ms/);

  const reading = readPhaseLog({ syncPhases });
  assert.equal(reading.available, true);
  assert.equal(reading.construction.n, 2);
  assert.equal(reading.construction.min, 484);
  assert.equal(reading.construction.median, 604);
  assert.equal(reading.construction.max, 723);
  assert.deepEqual(reading.construction.first, { ms: 484, at: "2026-12-22T08:27:06.004Z" });
  assert.deepEqual(reading.construction.last, { ms: 723, at: "2026-12-22T08:29:21.265Z" });
  assert.equal(reading.phases["snapshot commit"].last.ms, 764);
  // The phases that are not on the frame path are kept apart, never mixed into the build's number.
  assert.deepEqual(reading.otherPhases, [{ phase: "row extras", ms: 300, at: "2026-12-22T08:29:30.000Z" }]);
});

test("a log with no frame phase says so instead of quoting nothing as zero", () => {
  const reading = readPhaseLog({ syncPhases: { thresholdMs: 250, count: 1, maxMs: 400, recent: [{ phase: "row extras", ms: 400, at: "2026-12-22T08:29:30.000Z" }] } });
  assert.equal(reading.available, false);
  assert.match(reading.why, /no frame phase is in the ring/);
  assert.match(reading.why, /at or above 250 ms/);
  assert.match(reading.why, /pushed out of the ring look the same here/);
  assert.equal(reading.construction.n, 0);
  assert.equal(reading.construction.median, null);
});

test("a phase summary of an even sample count takes the mean of the middle pair", () => {
  const entries = [800, 400, 600, 200].map((ms, i) => ({ phase: "snapshot construction", ms, at: `at-${i}` }));
  const summary = summarizePhase(entries, "snapshot construction");
  assert.deepEqual(summary.samples, [200, 400, 600, 800]);
  assert.equal(summary.median, 500);
  assert.equal(summary.n, 4);
  // first/last follow the log's order, not the sorted samples: a reader comparing a read needs the wall stamps.
  assert.deepEqual(summary.first, { ms: 800, at: "at-0" });
  assert.deepEqual(summary.last, { ms: 200, at: "at-3" });
});

test("the ring's gains are kept apart from the entries that were already there", () => {
  const early = { phase: "snapshot construction", ms: 484, at: "2026-12-22T08:27:06.004Z" };
  const later = { phase: "snapshot commit", ms: 764, at: "2026-12-22T08:29:21.306Z" };
  const watch = phasesSince({ syncPhases: { recent: [early] } }, { syncPhases: { recent: [early, later] } });
  assert.equal(watch.inRingAtFirstLook, 1);
  assert.deepEqual(watch.appeared, [later]);
  assert.deepEqual(watch.alreadyThere, [early]);
});

test("the frame's size is exact and its counts come from its own bytes; a parse failure is reported", () => {
  // A project's rows are its `worktrees` (lib/store.js snapshot()), which is the shape the panel really serves.
  const text = JSON.stringify({
    generatedAt: "2026-12-22T08:31:00.000Z",
    projects: [
      { name: "one", worktrees: [{ path: "a" }, { path: "b" }] },
      { name: "two", worktrees: [{ path: "c" }] },
      { name: "three", worktrees: [] },
    ],
    jobs: [{ id: 1 }, { id: 2 }],
  });
  const counts = frameCounts(text);
  assert.equal(counts.bytes, Buffer.byteLength(text));
  assert.equal(counts.projects, 3);
  assert.equal(counts.rows, 3);
  assert.equal(counts.jobs, 2);
  assert.equal(counts.generatedAt, "2026-12-22T08:31:00.000Z");
  assert.equal(counts.marker, null);
  assert.equal(counts.parseError, null);

  const marked = frameCounts(`{"snapshotFrame":{"cached":true,"at":"2026-12-22T08:00:00.000Z"},"projects":[]}`);
  assert.deepEqual(marked.marker, { cached: true, at: "2026-12-22T08:00:00.000Z" });

  // The compact board frame carries the same list under `rows`, and a count that missed it would read as a board with
  // no worktrees at all.
  const compact = frameCounts(JSON.stringify({ projects: [{ name: "one", rows: [{ path: "a" }] }, { name: "two", rows: [{ path: "b" }, { path: "c" }] }] }));
  assert.equal(compact.rows, 3);

  const torn = frameCounts('{"projects":[');
  assert.equal(torn.bytes, 13);
  assert.equal(torn.projects, null);
  assert.match(torn.parseError, /JSON/);
});

test("the tool carries no cold arm, and carries the boot marker that replaced it", () => {
  const source = readFileSync(TOOL, "utf8");
  assert.doesNotMatch(source, /result\.cold\b/);
  assert.doesNotMatch(source, /cold:\s*result/);
  assert.doesNotMatch(source, /const coldStart/);
  assert.match(source, /bootBuildMarker/);
  assert.match(source, /classifyRead/);
  assert.match(source, /readPhaseLog/);
  // The three phases the tool's own summary line prints are phases this module classifies, so the tool and the reading
  // cannot drift apart: a rename on one side fails here rather than printing "not quoted" in a report nobody re-checks.
  assert.ok(FRAME_PHASES.includes("snapshot construction"));
  assert.ok(FRAME_PHASES.includes("snapshot commit"));
  assert.ok(FRAME_PHASES.includes("board construction"));
});
