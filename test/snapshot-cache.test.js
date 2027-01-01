// Cached snapshot with precise, generation-based invalidation. Synthetic build function and
// clock: no store, no workers, no live service.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createSnapshotCache, createSnapshotFile, markCachedFrame } from "../lib/snapshot-cache.js";

test("a cached snapshot is built once and returned unchanged until invalidated", () => {
  let builds = 0;
  const cache = createSnapshotCache({ build: () => ({ n: ++builds }) });
  const first = cache.get();
  const second = cache.get();
  assert.strictEqual(first, second, "the same object is reused");
  assert.equal(builds, 1, "build ran only once");
  cache.invalidate();
  const third = cache.get();
  assert.notStrictEqual(third, first);
  assert.equal(builds, 2, "one rebuild after invalidation");
  assert.equal(third.n, 2);
  const fourth = cache.get();
  assert.strictEqual(fourth, third);
  assert.equal(builds, 2);
});

test("stats report hits, misses, invalidations and generation", () => {
  const cache = createSnapshotCache({ build: () => ({}) });
  cache.get(); // miss
  cache.get(); // hit
  cache.get(); // hit
  cache.invalidate();
  cache.get(); // miss (new generation)
  const s = cache.stats();
  assert.equal(s.misses, 2);
  assert.equal(s.hits, 2);
  assert.equal(s.invalidations, 1);
  assert.equal(s.generation, 1);
  assert.equal(s.cached, true);
});

test("a build is required and is lazy (nothing is built until the first get)", () => {
  assert.throws(() => createSnapshotCache({}), /build\(\)/);
  let builds = 0;
  const cache = createSnapshotCache({ build: () => ++builds });
  assert.equal(cache.stats().buildMs === undefined || cache.stats().lastBuildMs === null, true);
  assert.equal(cache.stats().cached, false);
  cache.get();
  assert.equal(cache.stats().cached, true);
});

test("reconnect reads the current generation (anti-entropy recovery is preserved)", () => {
  // A reconnecting client calls get() after some state changed elsewhere and invalidated the
  // cache. It must receive the fresh board, not the snapshot it held before it disconnected.
  const versions = ["v1", "v2", "v3"];
  let i = 0;
  const cache = createSnapshotCache({ build: () => versions[i] });
  assert.equal(cache.get(), "v1"); // initial connect frame
  i = 1;
  cache.invalidate(); // a write landed while the client was away
  assert.equal(cache.get(), "v2"); // reconnect gets the current board
  i = 2;
  cache.invalidate();
  assert.equal(cache.get(), "v3");
});

test("text() stringifies once per generation and hands the same string to every reader", () => {
  let builds = 0;
  const cache = createSnapshotCache({ build: () => ({ n: ++builds }) });
  const first = cache.text();
  const second = cache.text();
  assert.equal(first, second, "the same string is reused");
  assert.equal(builds, 1, "one build for the generation");
  assert.equal(first, JSON.stringify({ n: 1 }));
  cache.invalidate();
  const third = cache.text();
  assert.equal(third, JSON.stringify({ n: 2 }), "a changed board rebuilds the string once");
  const s = cache.stats();
  assert.equal(s.textMisses, 2);
  assert.equal(s.textHits, 1);
});

test("textAsync builds the same string in slices and hands it to every reader", async () => {
  let builds = 0;
  let slices = 0;
  const cache = createSnapshotCache({
    build: () => ({ n: ++builds }),
    serialize: async (value) => {
      slices += 1;
      return JSON.stringify(value);
    },
  });
  const first = await cache.textAsync();
  const second = await cache.textAsync();
  assert.equal(first, JSON.stringify({ n: 1 }));
  assert.equal(second, first, "the second reader gets the built text, not a second build");
  assert.equal(builds, 1);
  assert.equal(slices, 1, "one serialization for the generation");
  cache.invalidate();
  assert.equal(cache.freshText(), null, "the text no longer describes the current generation");
  assert.equal(cache.lastText(), first, "but the last text is still answerable while a rebuild runs");
  const third = await cache.textAsync();
  assert.equal(third, JSON.stringify({ n: 2 }));
});

test("two readers waiting on one generation share a single build", async () => {
  let builds = 0;
  let release;
  const gate = new Promise((r) => (release = r));
  const cache = createSnapshotCache({
    build: () => ({ n: ++builds }),
    serialize: async (value) => {
      await gate;
      return JSON.stringify(value);
    },
  });
  const a = cache.textAsync();
  const b = cache.textAsync();
  release();
  const [first, second] = await Promise.all([a, b]);
  assert.equal(first, second);
  assert.equal(builds, 1, "one build for two readers");
  assert.equal(cache.stats().textBuilding, false, "the in-flight marker is cleared");
});

// Row 400, the live half. A job's status change invalidates the snapshot, and the invalidation is the panic button the
// board read has to obey: the cached object AND the cached text are rebuilt, not served from the pre-change generation.
test("a jobs-broadcast invalidation rebuilds the cached snapshot and its text", () => {
  let builds = 0;
  const cache = createSnapshotCache({ build: () => ({ n: ++builds }) });
  const before = { text: cache.text(), at: cache.stats().generation };
  assert.equal(cache.lastText(), before.text);
  // The path server.js `broadcastJobs` takes: the generation and the text both go.
  cache.invalidate();
  assert.equal(cache.freshText(), null, "the text no longer describes the current generation");
  const after = cache.text();
  assert.notEqual(after, before.text, "the jobs pane is rebuilt, not the pre-settle copy");
  assert.equal(builds, 2);
  assert.equal(JSON.parse(after).n, 2);
});

// The defect that made the board read stale FOREVER: a chunked build yields to the event loop, and on a busy fleet an
// invalidation lands during every one of them. The build used to be discarded when the generation had moved, so the
// text cache never committed and /api/state answered an 11-minute-old text (measured on the live panel) while
// /api/jobs answered the current run. The newest build is kept, and `freshText()` still calls it stale.
test("a build that raced an invalidation is kept as the newest text and still reported stale", async () => {
  let builds = 0;
  let release;
  const gate = new Promise((r) => (release = r));
  const cache = createSnapshotCache({
    build: () => ({ n: ++builds }),
    serialize: async (value) => {
      await gate;
      return JSON.stringify(value);
    },
  });
  const inFlight = cache.textAsync();
  // A row frame lands while the stringify is yielding - the steady state on the live board.
  cache.invalidate();
  release();
  const built = await inFlight;
  assert.equal(built, JSON.stringify({ n: 1 }));
  assert.equal(cache.lastText(), built, "the build that raced the change is still the freshest text");
  assert.equal(cache.freshText(), null, "but it is not the CURRENT text, so the next reader rebuilds");
  const next = await cache.textAsync();
  assert.equal(next, JSON.stringify({ n: 2 }));
  assert.equal(cache.freshText(), next);
});

test("an older build finishing after a newer one does not overwrite the newer text", async () => {
  const gates = [];
  const cache = createSnapshotCache({
    build: () => ({ n: gates.length + 1 }),
    serialize: () => new Promise((r) => gates.push(r)),
  });
  const first = cache.textAsync();
  cache.invalidate();
  const second = cache.textAsync();
  // The SECOND build is the newer generation; release it first, then the older one behind it.
  gates[1](JSON.stringify({ n: 2 }));
  assert.equal(await second, JSON.stringify({ n: 2 }));
  gates[0](JSON.stringify({ n: 1 }));
  await first;
  assert.equal(cache.lastText(), JSON.stringify({ n: 2 }), "the newest text is the one kept");
});

// `dropText` is the stronger signal: not "a rebuild is due" but "the pre-change board must not be answered at all".
// It is what a job status change uses, because the reader compares /api/state to /api/jobs and a settled run may not
// read as running on either of them.
test("dropText makes the next read build, and a build already in flight cannot bring the old text back", async () => {
  let builds = 0;
  let release;
  const cache = createSnapshotCache({
    build: () => ({ n: ++builds }),
    serialize: (value) => new Promise((r) => { release = () => r(JSON.stringify(value)); }),
  });
  assert.equal(cache.text(), JSON.stringify({ n: 1 }));
  cache.invalidate();
  const inFlight = cache.textAsync();
  cache.dropText();
  assert.equal(cache.lastText(), null, "the pre-change text is gone, not merely stale");
  assert.equal(cache.freshText(), null);
  release();
  assert.equal(await inFlight, JSON.stringify({ n: 2 }));
  assert.equal(cache.lastText(), null, "the build that started before the drop does not commit over it");
  // The next text() builds from the current object rather than answering the dropped pre-change copy.
  assert.equal(cache.text(), JSON.stringify({ n: 2 }));
  assert.equal(cache.stats().textDrops, 1);
});

// Row 1273, the attach half. A lean reader is answered with a delta measured against the board text it received
// (server.js streamSnapshotFrameFor), so the board's bytes were parsed again for every attach. The text does not
// change until the board does: the parse is kept beside it and handed out again.
test("parsedText parses one text once and hands the same object to every attach", () => {
  let builds = 0;
  const cache = createSnapshotCache({ build: () => ({ n: ++builds }) });
  const text = cache.text();
  const first = cache.parsedText(text);
  assert.deepEqual(first, { n: 1 });
  assert.strictEqual(cache.parsedText(text), first, "a second reader of the same bytes gets the same object");
  assert.equal(cache.stats().parsedMisses, 1);
  assert.equal(cache.stats().parsedHits, 1);
  // With no argument it answers for the cache's own newest text, which is the same bytes here.
  assert.strictEqual(cache.parsedText(), first);

  // A rebuilt board is different bytes, so it is parsed for itself - never answered from the older object.
  cache.invalidate();
  const next = cache.text();
  assert.notEqual(next, text);
  const second = cache.parsedText(next);
  assert.deepEqual(second, { n: 2 });
  assert.notStrictEqual(second, first);
});

test("dropText drops the parsed twin with the text it came from", () => {
  const cache = createSnapshotCache({ build: () => ({ n: 1 }) });
  const text = cache.text();
  const before = cache.parsedText(text);
  cache.dropText();
  assert.equal(cache.parsedText(), null, "the dropped frame must not stay answerable as an object either");
  // A caller that still holds those exact bytes (a client that received them) is answered with a parse of THEM -
  // never with the object the drop let go of, which is the pre-change board's.
  const again = cache.parsedText(text);
  assert.deepEqual(again, { n: 1 });
  assert.notStrictEqual(again, before);
  assert.equal(cache.stats().parsedMisses, 2);
});

// ---- THE WRITE'S OWN PART (queue row 1365) ------------------------------------------------------------------------
//
// A drop takes the text away so a read cannot answer the board from before the change. Row 1358 answered that by
// BUILDING the whole board on the write's turn (452 ms of a 525.1 ms save). A write that knows which part of the
// frame it moved does not need a build: it splices its key's bytes into the text the drop took away, and the cache
// adopts that text as the stale-while answer. The generation it keeps is the DROPPED one, deliberately: the spliced
// frame is not claimed as current, so `freshText()` stays null and the refresh floor still rebuilds the board behind
// it - the contract every read between builds already lives under.
test("adoptPatched takes the dropped text's place, stays stale-while, and counts as one patch", () => {
  const cache = createSnapshotCache({ build: () => ({ n: 1 }) });
  const text = cache.text();
  assert.equal(cache.stats().textPatches || 0, 0);
  assert.equal(cache.adoptPatched('{"n":2}'), false, "nothing has been dropped: there is no base to splice into");

  cache.invalidate();
  const droppedGeneration = cache.stats().textGeneration;
  cache.dropText();
  assert.equal(cache.lastText(), null, "the drop took the text away");
  assert.equal(cache.droppedText(), text, "and kept it as the base a write may splice");

  assert.equal(cache.adoptPatched('{"n":2}'), true);
  assert.equal(cache.lastText(), '{"n":2}', "the read after the write answers the spliced text");
  assert.equal(cache.freshText(), null, "but it is NOT claimed as current: the refresh floor still rebuilds behind it");
  assert.equal(cache.stats().textGeneration, droppedGeneration, "the generational rule is what keeps it stale");
  assert.equal(cache.stats().textPatches, 1);
  assert.equal(cache.stats().textMisses, 1, "and no build was counted: the patch is not a build");
});

test("adoptPatched refuses an empty text, and a full commit ends the dropped base", async () => {
  const cache = createSnapshotCache({ build: () => ({ n: 1 }) });
  cache.text();
  cache.invalidate();
  cache.dropText();
  assert.equal(cache.adoptPatched(""), false, "an empty text is not a frame");
  assert.equal(cache.adoptPatched(null), false);
  assert.equal(cache.stats().textPatches || 0, 0);

  // A BUILD is the replacement the patch would have been: once one commits, the dropped base is gone and a late patch
  // cannot overwrite it.
  await cache.textAsync();
  assert.notEqual(cache.freshText(), null, "the build committed the current generation");
  assert.equal(cache.droppedText(), null, "and the dropped base went with it");
  assert.equal(cache.adoptPatched('{"n":9}'), false, "so a patch that arrives after the build is refused");
});

test("a second drop adopts the patched text as the new base, so two writes in a row both splice", () => {
  const cache = createSnapshotCache({ build: () => ({ n: 1 }) });
  cache.text();
  cache.invalidate();
  cache.dropText();
  assert.equal(cache.adoptPatched('{"n":2}'), true);
  // The next write drops again: what it drops is the patched text, and that is what its own splice is held against.
  cache.invalidate();
  cache.dropText();
  assert.equal(cache.droppedText(), '{"n":2}');
  assert.equal(cache.adoptPatched('{"n":3}'), true);
  assert.equal(cache.lastText(), '{"n":3}');
  assert.equal(cache.stats().textPatches, 2);
});

test("a patch that was adopted is still the frame a stream reader parses", () => {
  const cache = createSnapshotCache({ build: () => ({ n: 1 }) });
  cache.text();
  cache.invalidate();
  cache.dropText();
  cache.adoptPatched('{"n":2}');
  assert.deepEqual(cache.parsedText(), { n: 2 }, "the parsed twin follows the spliced bytes, never the pre-patch object");
  assert.equal(cache.stats().parsedMisses, 1);
});

test("markCachedFrame does not double-mark an already marked frame", () => {
  const once = markCachedFrame('{"generatedAt":"2026-12-20T00:00:00.000Z","projects":[]}', { at: "2026-12-20T00:00:00.000Z", ageMs: 5 });
  assert.equal(markCachedFrame(once, { at: "2026-12-21T00:00:00.000Z", ageMs: 99 }), once);
});

test("createSnapshotFile.flush writes asynchronously and flushSync writes pending data on exit", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-snap-file-"));
  try {
    const file = path.join(dir, "snapshot.cache");
    const at1 = "2026-12-31T00:00:00.000Z";
    const at2 = "2026-12-31T00:00:05.000Z";
    const body1 = JSON.stringify({ generatedAt: at1, projects: [] });
    const body2 = JSON.stringify({ generatedAt: at2, projects: [{ name: "p" }] });
    const snapFile = createSnapshotFile({ file, minIntervalMs: 60_000, now: () => Date.parse(at1) });

    // First write flushes asynchronously via promise.
    const p1 = snapFile.schedule(body1, at1);
    assert.equal(typeof p1.then, "function");
    assert.equal(await p1, true);
    assert.equal(snapFile.read().text, body1);

    // Second write inside the throttle window stays pending until flushSync().
    assert.equal(snapFile.schedule(body2, at2), false);
    assert.equal(snapFile.stats().pendingBytes, body2.length);
    assert.equal(snapFile.flushSync(), true);
    assert.equal(snapFile.read().text, body2);
    assert.equal(snapFile.stats().written, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
