// A REQUEST IS ANSWERED FROM THE LAST BUILT FRAME, NOT FROM A REBUILD (queue row 1345).
//
// `/api/state` answers `lastFrame()` after the write path dropped the current text. Before this, the read had nothing to
// answer with once `dropText()` ran, so it built and stringified the whole board INLINE on the request's own turn: the
// live panel's last build measured 1032 ms (GET /api/stats, snapshot.lastBuildMs) and every other request queued behind
// it. The frame this file pins is the same bytes the last build produced - no second assembly, no second source of
// truth - with the marker `snapshotFrame: {cached, at, ageMs}` cut into its head, which is what tells the client the
// frame is not current and how old it is (public/board-scaffold.js frameMarkerOf, the page's half of this).
import assert from "node:assert/strict";
import test from "node:test";

import { createSnapshotCache } from "../lib/snapshot-cache.js";

function clock(start = 1_700_000_000_000) {
  let at = start;
  return {
    now: () => at,
    advance: (ms) => {
      at += ms;
      return at;
    },
  };
}

test("a read after a drop answers the last built frame, marked with its own age, with no rebuild", () => {
  const t = clock();
  let builds = 0;
  const cache = createSnapshotCache({
    build: () => {
      builds += 1;
      return { generatedAt: new Date(t.now()).toISOString(), projects: [], n: builds };
    },
    now: t.now,
  });
  const first = cache.text();
  assert.equal(builds, 1, "the first text is one build");
  assert.equal(cache.lastFrame(), null, "while a current text is held, the frame is not the read's answer");

  // The write path's own statement: the text this process built before a change must not answer as CURRENT.
  cache.dropText();
  assert.equal(cache.freshText(), null, "a dropped text is not current");
  assert.equal(cache.lastText(), null, "and it is not the stale-while answer either");

  t.advance(1500);
  const frame = cache.lastFrame();
  assert.ok(frame, "the read still has a frame to answer with");
  assert.equal(builds, 1, "answering the read built nothing");
  assert.equal(frame.at, new Date(1_700_000_000_000).toISOString(), "the frame's own build time");
  assert.equal(frame.ageMs, 1500, "its age is measured from that build");

  const parsed = JSON.parse(frame.text);
  assert.deepEqual(parsed.snapshotFrame, { cached: true, at: frame.at, ageMs: 1500 }, "the marker rides the head of the bytes");
  const { snapshotFrame, ...board } = parsed;
  assert.deepEqual(board, JSON.parse(first), "the frame is the same board the build produced, byte for byte");
});

test("a read that lands while a rebuild is in flight is answered from the frame, and says so", () => {
  const t = clock();
  const cache = createSnapshotCache({ build: () => ({ projects: [] }), now: t.now });
  cache.text();
  assert.equal(cache.frameServed(), false, "nothing has been answered from the frame yet");

  // The write path's drop, then the chunked rebuild the refresh starts behind it: the read that arrives in that window is
  // the one this card is about, and `stats().textBuilding` is what the composition root asks before serving the frame.
  cache.dropText();
  const building = cache.textAsync();
  assert.equal(cache.stats().textBuilding, true, "the rebuild is in flight");
  const frame = cache.lastFrame();
  assert.ok(frame, "and the read has a frame to answer with instead of a second build");
  assert.equal(JSON.parse(frame.text).snapshotFrame.cached, true);
  cache.noteFrameServed();
  assert.equal(cache.frameServed(), true, "the read that answered the frame says so");

  // The rebuild commits, and the flag goes with it: a fresh text is no longer a frame that needs replacing.
  return building.then((fresh) => {
    assert.equal(cache.frameServed(), false, "a committed build ends the frame's life");
    assert.equal(cache.lastFrame(), null, "and the read has a current text again, so the frame is not asked for");
    assert.equal(JSON.parse(fresh).snapshotFrame, undefined, "a text this process built carries no cached marker");
    assert.equal(cache.freshText(), fresh);
  });
});

test("a cache with no build at all has no frame to answer with, and says so", () => {
  const cache = createSnapshotCache({ build: () => ({ projects: [] }) });
  assert.equal(cache.lastFrame(), null, "nothing built means nothing to serve");
  assert.equal(cache.frameServed(), false);
});
