// WHAT THE PANEL'S OWN RECORD SAYS ABOUT A FRAME BUILD (queue row 1400).
//
// tools/measure-frame-build.mjs used to publish a `cold` arm: it took the persisted frame out of the data directory,
// booted the panel, and timed the first GET /api/state as "the cold read". That stopped being true once the boot pass
// began building the board itself. server.js starts the boot slice before it walks the fleet, the slice's first push
// falls through to broadcastSnapshot when no frame is on disk, and broadcastSnapshot calls snapshot() - the board
// OBJECT - even with no tab attached. So the first client read always finds the object already built and either
// assembles the frame text from the part cache or serves a text it already holds. The old arm published that as a
// build it never took: 94.1 ms in docs/reports/measure-main-loop-3.43.36.html, 77 ms on this row's own run.
//
// So the tool claims no cold build. Two facts are taken instead, both from the panel's record:
//
//   classifyRead   what the first read DID, decided from the cache's own counters across the read. It built the object
//                  (misses +1), assembled the text over an object it already had (textMisses +1 with misses flat), or
//                  served a text with nothing moving. `served.current` says whether the text it answered with described
//                  the generation the board was at when the read arrived.
//   readPhaseLog   what a build COSTS, quoted from GET /api/diagnostics .syncPhases with the log's shape stated:
//                  phases at or above thresholdMs only, a ring of the last 20 entries, {phase, ms, at} each. A phase
//                  that is absent was never recorded or has been pushed out of the ring; absence is not speed.
//
// Pure: no I/O, no clock and no network. test/frame-build-reading.test.js drives every function with literals.

// lib/sync-timing.js createSyncTiming({ thresholdMs = 250, limit = 20 }) - the ring keeps the last `limit` entries.
export const PHASE_RING_CAP = 20;

// The phases a whole-board frame build spends its time in, as server.js names them at the measure() call sites.
export const FRAME_PHASES = [
  "snapshot construction",
  "snapshot serialization",
  "snapshot commit",
  "board construction",
  "board serialization",
];

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

// The log's SHAPE, so a number quoted out of it can be read for what it is. Every count here is about the log, not
// about the build: `count` is how many phases ever cleared the threshold in this process, `ringLength` how many the
// ring still holds, and `dropped` the difference - the phases a reader can no longer see.
export function phaseLogShape(syncPhases = {}) {
  const recent = Array.isArray(syncPhases.recent) ? syncPhases.recent : [];
  const count = num(syncPhases.count);
  const thresholdMs = num(syncPhases.thresholdMs);
  return {
    source: "GET /api/diagnostics, field syncPhases",
    module: "lib/sync-timing.js",
    fields: ["phase", "ms", "at"],
    thresholdMs,
    ringCap: PHASE_RING_CAP,
    records: thresholdMs === null ? "phases at or above the module's threshold" : `phases at or above ${thresholdMs} ms`,
    count: count === null ? recent.length : count,
    ringLength: recent.length,
    dropped: count === null ? 0 : Math.max(0, count - recent.length),
    maxMs: num(syncPhases.maxMs),
  };
}

// One phase's samples, summarised. `first` and `last` are the entries themselves, because a reader comparing a read
// against a build needs the build's wall stamp, not just its duration.
export function summarizePhase(entries = [], phase) {
  const mine = entries.filter((e) => e && e.phase === phase && Number.isFinite(Number(e.ms)));
  if (!mine.length) return { phase, n: 0, min: null, median: null, max: null, first: null, last: null, samples: [] };
  const samples = mine.map((e) => Number(e.ms)).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  const median = samples.length % 2 ? samples[mid] : Math.round((samples[mid - 1] + samples[mid]) / 2);
  return {
    phase,
    n: samples.length,
    min: samples[0],
    median,
    max: samples[samples.length - 1],
    first: { ms: Number(mine[0].ms), at: mine[0].at || null },
    last: { ms: Number(mine[mine.length - 1].ms), at: mine[mine.length - 1].at || null },
    samples,
  };
}

// The phase log as a reading: its shape, every frame-phase entry in the ring, and one summary per phase. `available`
// is false when no frame phase cleared the threshold, and the tool must then say so rather than quote nothing as zero.
export function readPhaseLog(diagnostics = {}) {
  const syncPhases = diagnostics.syncPhases || {};
  const shape = phaseLogShape(syncPhases);
  const recent = Array.isArray(syncPhases.recent) ? syncPhases.recent : [];
  const frame = recent.filter((e) => e && FRAME_PHASES.includes(e.phase));
  const other = recent.filter((e) => e && !FRAME_PHASES.includes(e.phase));
  const phases = {};
  for (const name of FRAME_PHASES) phases[name] = summarizePhase(frame, name);
  const available = frame.length > 0;
  return {
    shape,
    available,
    why: available
      ? null
      : `no frame phase is in the ring: ${shape.records}, and the ring holds the last ${shape.ringCap} entries, so a ` +
        "build that never cleared the threshold and a build that was pushed out of the ring look the same here",
    phases,
    construction: phases["snapshot construction"],
    entries: frame.map((e) => ({ phase: e.phase, ms: Number(e.ms), at: e.at || null })),
    otherPhases: other.map((e) => ({ phase: e.phase, ms: Number(e.ms), at: e.at || null })),
  };
}

// Which entries the ring gained while the tool was watching. A phase whose `at` precedes the tool's first look was
// recorded before the tool could see anything, and is labelled that way instead of being claimed as this run's.
export function phasesSince(firstDiagnostics = {}, lastDiagnostics = {}) {
  const key = (e) => `${e.phase}|${e.ms}|${e.at}`;
  const before = new Set(((firstDiagnostics.syncPhases || {}).recent || []).map(key));
  const after = ((lastDiagnostics.syncPhases || {}).recent || []).map((e) => ({ phase: e.phase, ms: Number(e.ms), at: e.at || null }));
  return {
    inRingAtFirstLook: before.size,
    appeared: after.filter((e) => !before.has(key(e))),
    alreadyThere: after.filter((e) => before.has(key(e))),
  };
}

// WHAT THE READ DID. Counters before and after the request, from the one cache that answers /api/state
// (lib/snapshot-cache.js stats()). `kind` is decided from those deltas and never from the assumption that a first read
// is a cold build:
//
//   build            misses +1  - this read built the board object, so it is the read that paid for a build
//   assembly         misses  0, textMisses +1 - the text was assembled over an object built earlier
//   serve-current    nothing moved, and the text answered described the current generation
//   serve-stale      nothing moved, and the text answered described an older generation (a refresh runs behind it)
//   serve-persisted  the bytes carry the snapshotFrame marker and the cache held the last process's frame
//   serve-last-frame the bytes carry the snapshotFrame marker cut by lastFrame() (the last text this process built)
//   unknown          the counters could not be read around the request, so nothing is claimed
export function classifyRead({ before = null, after = null, frameMarker = false } = {}) {
  if (!before || !after) {
    return {
      kind: "unknown",
      why: "the panel's cache counters were not read around this request, so what it did is not claimed",
      deltas: null,
      served: null,
    };
  }
  const deltas = {
    objectBuilds: (num(after.misses) ?? 0) - (num(before.misses) ?? 0),
    objectHits: (num(after.hits) ?? 0) - (num(before.hits) ?? 0),
    textBuilds: (num(after.textMisses) ?? 0) - (num(before.textMisses) ?? 0),
    textHits: (num(after.textHits) ?? 0) - (num(before.textHits) ?? 0),
  };
  const served = {
    generation: num(before.generation),
    textGeneration: num(before.textGeneration),
    current: num(before.textGeneration) !== null && num(before.generation) !== null
      ? num(before.textGeneration) === num(before.generation)
      : null,
    seeded: before.seeded || null,
    lastBuildMs: num(before.lastBuildMs),
    lastBuiltAt: before.lastBuiltAt || null,
  };
  const objectBuildsBefore = num(before.misses);
  if (frameMarker) {
    const persisted = Boolean(served.seeded);
    return {
      kind: persisted ? "serve-persisted" : "serve-last-frame",
      why: persisted
        ? `the bytes carry the snapshotFrame marker and the cache held the frame the last process persisted (built ` +
          `${served.seeded && served.seeded.at ? served.seeded.at : "at an unrecorded time"}), so this read served a ` +
          "frame on disk, not a build"
        : "the bytes carry the snapshotFrame marker cut by lastFrame(): the read answered the last text this process " +
          "built, with its age on it, and a build followed off the request's path",
      deltas,
      served,
    };
  }
  if (deltas.objectBuilds > 0) {
    const first = objectBuildsBefore === 0;
    return {
      kind: "build",
      why: first
        ? `this read built the board object and its text (misses 0 to ${num(after.misses)}, textMisses +${deltas.textBuilds}): ` +
          "it is the process's first build, so nothing was cached behind it"
        : `this read built the board object and its text (misses +${deltas.objectBuilds}, textMisses +${deltas.textBuilds}); ` +
          `the object had already been built ${objectBuildsBefore} time(s) before it, so the read is a rebuild, not a ` +
          "first build",
      deltas,
      served,
    };
  }
  if (deltas.textBuilds > 0) {
    return {
      kind: "assembly",
      why:
        `the board object was already built (misses flat at ${num(before.misses)}) and this read assembled the frame text ` +
        `over it (textMisses +${deltas.textBuilds}), so it is an assembly, not a build`,
      deltas,
      served,
    };
  }
  if (served.current === false) {
    return {
      kind: "serve-stale",
      why:
        `nothing was built by this read; it served the text for generation ${served.textGeneration} while the board was ` +
        `at ${served.generation}, so the answer was stale-while-revalidate and a refresh was scheduled behind it`,
      deltas,
      served,
    };
  }
  if (served.current === true) {
    return {
      kind: "serve-current",
      why: `nothing was built by this read; it served the text this process had committed for the current generation ${served.generation}`,
      deltas,
      served,
    };
  }
  return { kind: "unknown", why: "the counters moved in no way this reading recognises", deltas, served };
}

// What the panel had built before the tool could see anything. This is the marker the old cold arm ignored: with
// `objectBuilds` above zero, no read the tool makes can be the process's first build, whatever the data directory held.
export function bootBuildMarker(firstLook = null) {
  const snapshot = (firstLook && firstLook.snapshot) || null;
  if (!snapshot) {
    return { known: false, why: "the panel's first diagnostics read did not answer, so what it had built is unknown" };
  }
  const objectBuilds = num(snapshot.misses);
  return {
    known: true,
    objectBuilds,
    objectHits: num(snapshot.hits),
    textBuilds: num(snapshot.textMisses),
    lastBuildMs: num(snapshot.lastBuildMs),
    lastBuiltAt: snapshot.lastBuiltAt || null,
    builtAt: snapshot.builtAt || null,
    seeded: snapshot.seeded || null,
    why:
      objectBuilds === null
        ? "the panel's cache counters were not in the first diagnostics answer"
        : objectBuilds > 0
          ? `the panel had already built the board ${objectBuilds} time(s) before this tool's first look (last ` +
            `construction ${num(snapshot.lastBuildMs)} ms at ${snapshot.lastBuiltAt || "an unrecorded time"}), so no read ` +
            "this tool makes can be the process's first build"
          : "the panel had built nothing when this tool first looked, so a read can still be its first build",
  };
}

// The frame's own size and shape, counted from the bytes the read answered with. A project's rows are its `worktrees`
// (lib/store.js snapshot()); `rows` is accepted too, because the board frame carries the same list under either name. A
// parse that fails is reported, never guessed at: `bytes` is still exact, the counts are null.
export function frameCounts(text = "") {
  const bytes = Buffer.byteLength(String(text));
  const out = { bytes, projects: null, rows: null, jobs: null, generatedAt: null, marker: null, parseError: null };
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object") {
      out.marker = value.snapshotFrame || null;
      out.generatedAt = value.generatedAt || null;
      if (Array.isArray(value.projects)) {
        out.projects = value.projects.length;
        out.rows = value.projects.reduce((n, p) => {
          if (!p) return n;
          if (Array.isArray(p.worktrees)) return n + p.worktrees.length;
          if (Array.isArray(p.rows)) return n + p.rows.length;
          return n;
        }, 0);
      }
      if (Array.isArray(value.jobs)) out.jobs = value.jobs.length;
    }
  } catch (e) {
    out.parseError = String((e && e.message) || e);
  }
  return out;
}
