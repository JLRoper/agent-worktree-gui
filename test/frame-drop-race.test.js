// A READ AFTER A WRITE NEVER ANSWERS A BOARD FROM BEFORE IT (queue row 1423).
//
// Row 1413 closed two routes by dropping the board text where they broadcast, and named the window it left alone: a
// drop that lands while a build is ALREADY IN FLIGHT. The composition's own build is `snapshotBody` over the live
// stores, so the drop such a build can meet is a store write that reaches the cache from inside the assembly - and the
// synchronous path (`text()`, which the write's own commit, the write's full-frame push and the read's fallback all
// take) stamped nothing: it committed whatever it had assembled under the generation THE LIVE CACHE was at, so a build
// that started before the drop finished and was committed as the CURRENT text for the generation the drop had just left.
// The read after the write then answered a board from before it, marked current, and `stateFrameText` stamped it with a
// sequence number because `freshText()` said so.
//
// These tests are the row's acceptance: every answer carries the generation it was BUILT in, so "the read answered a
// frame from before the write" is a comparison of two numbers and never a wait.
//
// The third test is the one order that is NOT closed, named on purpose: a drop that arms no commit at all still answers
// the last built frame, marked with its age (row 1345). No `dropBoardText` caller leaves a drop uncommitted - server.js
// arms the write's own build in the same turn - so that ordering is not reachable from the panel, and it is pinned here
// so a future change to it has to be deliberate.
import assert from "node:assert/strict";
import test from "node:test";

import { createSnapshotCache } from "../lib/snapshot-cache.js";

// A board whose bytes say which store version they describe and which generation the build started in.
function board() {
  return { store: 0, builds: 0 };
}

// The generation is read through `cache.stats()` from inside the build, which is the only way an injected build can see
// it - the same value the composition's build is stamped with.
function makeCache(state, { yielding = false, onBuild = null } = {}) {
  const gates = [];
  const cache = createSnapshotCache({
    build: () => {
      state.builds += 1;
      const generationAtStart = cache.stats().generation;
      const first = state.store;
      if (onBuild) onBuild({ cache, state });
      return { generation: generationAtStart, store: first, after: state.store, build: state.builds };
    },
    serialize: (value) => {
      const text = JSON.stringify(value);
      return yielding ? new Promise((resolve) => gates.push(() => resolve(text))) : text;
    },
  });
  return { cache, release: (i = 0) => gates[i]() };
}

// server.js:1490 dropBoardText: the write's statement that the pre-change text must not answer.
function writeMidBuild(state, cache) {
  state.store += 1;
  cache.invalidate();
  cache.dropText();
  return cache.stats().generation;
}

test("a drop inside a synchronous build answers the board after the drop, stamped with the generation it was built in", () => {
  const state = board();
  const seen = { droppedAt: 0, done: false };
  const { cache } = makeCache(state, {
    onBuild: ({ cache: c, state: s }) => {
      if (seen.done) return;
      seen.done = true;
      // The store write the assembly itself caused - the reason a build can meet a drop without anything async.
      seen.droppedAt = writeMidBuild(s, c);
    },
  });

  const text = cache.text();
  const answered = JSON.parse(text);

  assert.equal(state.store, 1, "the write landed while the build was in flight");
  assert.equal(answered.store, 1, "the answer describes the board AFTER the write, not the one the build started on");
  assert.equal(answered.after, 1, "including the fields the build read after the write");
  assert.ok(
    answered.generation >= seen.droppedAt,
    `the text must be built at or after the generation the drop left: built at ${answered.generation}, drop left ${seen.droppedAt}`,
  );
  assert.equal(
    cache.freshText(),
    text,
    "the rebuilt text is the current text - the build the drop overtook was not kept as current",
  );
  assert.equal(cache.stats().textGeneration, answered.generation, "and its generation is the one it was built in");
  assert.equal(cache.stats().textDiscarded, 1, "the overtaken build is counted as discarded, not silently dropped");
});

test("a drop inside a build already in flight never becomes the frame the next read answers", async () => {
  const state = board();
  const { cache, release } = makeCache(state, { yielding: true });
  cache.text(); // the frame a read would otherwise answer
  assert.equal(state.builds, 1);

  cache.invalidate(); // a row frame made the board due, and the refresh started building behind it
  const inFlight = cache.textAsync();
  const writeGeneration = writeMidBuild(state, cache);

  // The write's own turn: server.js arms a commit, and it runs on this turn's microtask.
  await Promise.resolve();
  if (cache.freshText() === null) cache.text();

  const during = JSON.parse(cache.freshText());
  assert.equal(during.store, 1, "the read after the write answers a board that carries the write");
  assert.ok(during.generation >= writeGeneration, "and one built at or after the generation the write left");

  // The moment the row says the window opens: the in-flight build finishes after the drop.
  release(0);
  const finished = await inFlight;
  const stale = JSON.parse(finished);
  assert.equal(stale.generation, writeGeneration - 1, "the build that was in flight started before the drop");
  assert.notEqual(cache.freshText(), finished, "and its text never becomes the frame the next read answers");
  const after = JSON.parse(cache.freshText());
  assert.equal(after.store, 1, "the read after that build finished still answers the board the write left");
  assert.ok(after.generation >= writeGeneration, "one built at or after the generation the write left");
});

test("a drop that arms no commit answers the last built frame (row 1345), and is named as unreachable", () => {
  const state = board();
  const { cache } = makeCache(state, { yielding: true });
  const first = cache.text();
  state.store += 1;
  cache.invalidate();
  cache.dropText();
  cache.textAsync(); // the rebuild the refresh starts behind the drop, in flight

  const frame = cache.lastFrame();
  assert.ok(frame, "the read has a frame to answer with instead of a second build on its own turn");
  const body = JSON.parse(frame.text);
  assert.equal(body.snapshotFrame.cached, true, "and the frame says it is not current");
  assert.equal(body.store, 0, "it is the board from before the write - which is why no caller may leave a drop uncommitted");
  assert.notEqual(frame.text, first, "the marker rides the head of the bytes, so the answer is not the bare frame");
});

test("an object build a change overtook is answered but never kept as current", () => {
  const state = board();
  const seen = { done: false };
  const { cache } = makeCache(state, {
    onBuild: ({ cache: c, state: s }) => {
      if (seen.done) return;
      seen.done = true;
      writeMidBuild(s, c);
    },
  });
  const first = cache.get();
  assert.equal(first.store, 0, "the build answered the fields it had read");
  assert.equal(first.after, 1, "and the ones it read after the change");
  assert.equal(cache.stats().buildDiscarded, 1, "the object build is counted as discarded");
  const second = cache.get();
  assert.notStrictEqual(second, first, "the next reader is answered by a build made after the change");
  assert.equal(second.store, 1, "one that carries the write");
});
