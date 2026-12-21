// THE WRITE COMMITS THE PART IT CHANGED, AND THE READ AFTER IT ANSWERS THAT PART WITH NO BUILD (queue row 1365).
//
// Row 1358 gave the write path a commit so the read after a save could answer the board as it stands: the read fell
// from 329.2 ms to 40.8 ms. The other side of that trade was the build, which moved onto the save's own turn - 5.9 ms
// to 525.1 ms, of which 452 ms was one whole board build. The panel is written to far more often than it is read
// once: every chip press, every job state, every settings toggle is a write, and each one paid the build.
//
// A write knows exactly which part of the frame it moved. The settings routes change `settings`; a job status move
// changes the `jobs` pane. The frame's text is assembled per top-level key already (lib/frame-parts.js), so the write
// can commit the SAME text with that one key's bytes replaced, and pay the delta it knows instead of the board.
//
// What this file pins, over a real server:
//
//   1. the save's own turn commits a text (textPatches +1) and BUILDS none (textMisses unchanged);
//   2. the very next /api/state carries the saved value and builds nothing;
//   3. every other byte of the frame is the frame that was already there - same generatedAt, same projects, same
//      jobs, the whole frame minus `settings` string-for-string - so the commit is a splice and not a rebuild;
//   4. the spliced text is NOT claimed as current: its generation is the one the dropped text had, so the refresh
//      floor still rebuilds the whole board behind it, which is the stale-while contract every read between builds
//      already lives under.
//
// Before the change, (1) failed the other way round: the save built the whole board (textMisses +1) and no splice
// existed to count.
import assert from "node:assert/strict";
import test from "node:test";

import { post, startPanel, waitForState } from "../tools/panel-testkit.mjs";

const cacheOf = async (panel) => (await (await fetch(`${panel.base}/api/stats`)).json()).snapshot;
const stateOf = async (panel) => (await fetch(`${panel.base}/api/state`, { headers: { "accept-encoding": "identity" } })).text();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The refresh is on a 3 s floor and its timer is armed by a stale read. Waiting until the last build is older than
// that floor means nothing is armed to fire inside the few milliseconds this test measures, so the counts below
// belong to the save and the read and to nothing else.
async function quiesce(panel) {
  for (let i = 0; i < 200; i += 1) {
    const s = await cacheOf(panel);
    const builtAt = s.lastBuiltAt ? Date.parse(s.lastBuiltAt) : 0;
    if (!s.textBuilding && Date.now() - builtAt > 3300) return s;
    await sleep(150);
  }
  throw new Error("the board never went quiet: a refresh kept building");
}

// The frame with `settings` removed, as the bytes the reader would see: what a splice must leave untouched. A full read
// stamps a `seq` at the head only when the cache holds the CURRENT generation's text (server.js stateFrameText), and
// the spliced text is served stale-while on purpose, so the stamp is stripped before the two frames are compared.
function withoutSettings(text) {
  const parsed = JSON.parse(text);
  const rest = { ...parsed };
  delete rest.settings;
  delete rest.seq;
  return JSON.stringify(rest);
}

test("a save commits the part it changed and the next read builds none of the board", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());

  await waitForState(panel.base, (s) => s.jobs !== undefined, "the full snapshot");
  const quiet = await quiesce(panel);
  const before = await stateOf(panel);
  const beforeState = JSON.parse(before);

  // The write path's turn, counted: a save of a value the snapshot carries.
  const saved = await post(panel.base, "/api/settings/looks", { body: { termSize: 15 } });
  assert.equal(saved.status, 200, saved.text);
  const afterSave = await cacheOf(panel);
  assert.equal(
    afterSave.textMisses,
    quiet.textMisses,
    "the save built no text: the board's own build did not move onto the write's turn (row 1365)",
  );
  assert.equal(afterSave.textPatches, (quiet.textPatches || 0) + 1, "the save spliced the one part it changed");

  // THE VERY NEXT READ. No poll, no sleep, no request in between: the read a tab makes the moment its save answers.
  const after = await stateOf(panel);
  const afterState = JSON.parse(after);
  assert.equal(afterState.settings?.looks?.termSize, 15, "the save is visible on the very next read");

  // THE SPLICE, NOT A REBUILD. Every byte outside `settings` is the frame that was already there.
  assert.equal(afterState.generatedAt, beforeState.generatedAt, "the frame is the one already built, not a new build");
  assert.equal(withoutSettings(after), withoutSettings(before), "the frame minus settings is byte-identical to the one before the save");
  assert.ok(Array.isArray(afterState.projects), "and it is still a board: the projects list is in it");
  assert.ok(Array.isArray(afterState.jobs), "and the jobs pane the board draws is in it");

  const afterRead = await cacheOf(panel);
  assert.equal(afterRead.textMisses, afterSave.textMisses, "the read built no text either: it answered the spliced text");

  // NOT CLAIMED AS CURRENT. The spliced text keeps the generation the dropped text had, so /api/state answered it as
  // the stale-while text and the refresh floor still replaces the whole board behind it.
  assert.ok(
    afterRead.textGeneration === null || afterRead.textGeneration < afterRead.generation,
    `the spliced text is served stale-while, not as the current generation: ${afterRead.textGeneration} of ${afterRead.generation}`,
  );
});

// THE PART A WRITE CANNOT NAME STILL TAKES THE WHOLE BUILD. Pinned at the unit level (test/snapshot-cache.test.js
// `adoptPatched` and test/frame-parts.test.js `withKeys`), because the routes that name no part are the ones whose
// step is a folder scan: driving one here would measure discovery, not the commit.

// NOT PROVEN HERE: a job status move (server.js broadcastJobs) arms the same commit with ["jobs"], and the splice of
// that pane is the same mechanism this file proves for `settings` and test/frame-parts.test.js proves on bytes. The
// end-to-end case could not be primed on this fixture: a job seeded as running is settled by the panel at boot (nothing
// is live behind it), so the card was never running when the move was asked for. Row 1366's own queue carries the proof.
