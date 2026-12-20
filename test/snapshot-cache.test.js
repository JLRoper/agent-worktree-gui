// Cached snapshot with precise, generation-based invalidation. Synthetic build function and
// clock: no store, no workers, no live service.
import assert from "node:assert/strict";
import test from "node:test";
import { markCachedFrame, createSnapshotCache } from "../lib/snapshot-cache.js";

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

// ---- THE FRAME THE LAST PROCESS BUILT (queue row 1312) ------------------------------------------------
//
// A boot seeds the text a previous process persisted as this cache's LAST text. It is not fresh, so a reader gets it
// from lastText() and the stale-while-revalidate path schedules the build behind it; the text it answers carries the
// `snapshotFrame` marker with its age, so a reader can tell a cached frame from a built one; and the first text this
// process builds ends it - a cached frame is never answered over a frame the panel has already assembled.

test("a seeded frame is the last text, marked cached with its age - and never the fresh one", () => {
  const cache = createSnapshotCache({ build: () => ({ generatedAt: "2026-12-20T07:00:00.000Z", projects: [] }) });
  const placed = cache.seedPersisted({ text: '{"generatedAt":"2026-12-20T06:11:28.000Z","projects":[]}', at: "2026-12-20T06:11:28.000Z", ageMs: 96_000 });
  assert.equal(placed, true);
  const last = cache.lastText();
  assert.ok(last.startsWith('{"snapshotFrame":{"cached":true'), "the marker is the frame's first key");
  const parsed = JSON.parse(last);
  assert.deepEqual(parsed.snapshotFrame, { cached: true, at: "2026-12-20T06:11:28.000Z", ageMs: 96_000 }, "the marker says cached and how old");
  assert.equal(parsed.generatedAt, "2026-12-20T06:11:28.000Z", "and the snapshot's own fields are untouched behind it");
  assert.equal(cache.freshText(), null, "a frame from disk is never answered as current");
  assert.deepEqual(cache.persistedFrame(), { cached: true, at: "2026-12-20T06:11:28.000Z", ageMs: 96_000 });
  assert.equal(cache.cachedFrameText(), last);
  assert.deepEqual(cache.stats().persisted, { at: "2026-12-20T06:11:28.000Z", ageMs: 96_000 });
  assert.equal(cache.stats().misses, 0, "seeding a frame builds nothing");
});

test("the first text this process builds ends the seeded frame", async () => {
  const cache = createSnapshotCache({ build: () => ({ generatedAt: "2026-12-20T07:00:00.000Z", projects: [] }) });
  cache.seedPersisted({ text: '{"generatedAt":"2026-12-20T06:11:28.000Z","projects":[]}', at: "2026-12-20T06:11:28.000Z", ageMs: 96_000 });
  const built = await cache.textAsync();
  assert.equal(built.includes("snapshotFrame"), false, "a built frame carries no cached marker");
  assert.equal(cache.persistedFrame(), null, "the frame from disk is gone from the cache");
  assert.equal(cache.cachedFrameText(), null);
  assert.equal(cache.lastText(), built, "the built text is what a reader is answered with");
});

test("a synchronous build ends the seeded frame too, and the text goes to the writer once", () => {
  const written = [];
  const cache = createSnapshotCache({ build: () => ({ projects: [] }), persist: (text, at) => written.push({ bytes: text.length, at }) });
  cache.seedPersisted({ text: '{"generatedAt":"2026-12-20T06:11:28.000Z","projects":[]}', at: "2026-12-20T06:11:28.000Z", ageMs: 1000 });
  const text = cache.text();
  assert.equal(cache.persistedFrame(), null);
  assert.equal(written.length, 1, "one committed text, one hand-off to the writer");
  assert.equal(written[0].bytes, text.length);
  assert.match(written[0].at, /^\d{4}-\d\d-\d\dT/, "the writer is given the frame's own build time");
});

test("a drop keeps the boot frame - it clears only what this process built", () => {
  const cache = createSnapshotCache({ build: () => ({ projects: [] }) });
  cache.seedPersisted({ text: '{"generatedAt":"2026-12-20T06:11:28.000Z","projects":[]}', at: "2026-12-20T06:11:28.000Z", ageMs: 1000 });
  const parsed = cache.parsedText();
  cache.dropText();
  assert.ok(cache.lastText(), "the first paint survives a boot-time drop no reader has seen");
  assert.equal(cache.persistedFrame().ageMs, 1000, "and it is still marked as the cached frame");
  assert.equal(cache.parsedText() === parsed, false, "the dropped frame's parsed object is let go of");
  // Once this process has built a text, a drop is the old rule: nothing pre-change is answerable.
  const built = cache.text();
  assert.equal(built.includes("snapshotFrame"), false);
  cache.dropText();
  assert.equal(cache.lastText(), null, "a built text is dropped as it always was");
  assert.equal(cache.cachedFrameText(), null);
});

test("a cache that has already built refuses a seeded frame, and an empty entry is refused", () => {
  const cache = createSnapshotCache({ build: () => ({ n: 1 }) });
  cache.text();
  assert.equal(cache.seedPersisted({ text: '{"projects":[]}', at: "2026-12-20T06:11:28.000Z", ageMs: 1000 }), false, "a built text wins");
  const empty = createSnapshotCache({ build: () => ({ n: 1 }) });
  assert.equal(empty.seedPersisted({}), false);
  assert.equal(empty.seedPersisted({ text: "" }), false);
});

test("marking a frame leaves its JSON exact, and a text that is not an object is returned as it was", () => {
  const source = '{"generatedAt":"2026-12-20T06:11:28.000Z","projects":[{"name":"p"}],"n":1}';
  const marked = markCachedFrame(source, { at: "2026-12-20T06:11:28.000Z", ageMs: 60_000 });
  const parsed = JSON.parse(marked);
  assert.equal(parsed.n, 1);
  assert.deepEqual(parsed.projects, [{ name: "p" }]);
  assert.equal(parsed.generatedAt, "2026-12-20T06:11:28.000Z");
  assert.equal(parsed.snapshotFrame.ageMs, 60_000);
  assert.equal(markCachedFrame("not json", { at: "x", ageMs: 1 }), "not json");
});

