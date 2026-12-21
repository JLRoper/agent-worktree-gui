// THE WRITE PATH COMMITS A TEXT, SO THE READ THAT FOLLOWS A SAVE BUILDS NOTHING (queue row 1358).
//
// Row 1345 taught a read to answer the last frame this process built while a chunked rebuild was in flight. That left
// one hole, and it is the common one: after a write DROPS the board text, no rebuild is running yet (the refresh is on
// a 3 s floor), and `/api/state` had nothing to answer with, so it built and stringified the whole board on the
// request's own turn - the live panel's last build measured 1032 ms (GET /api/stats, snapshot.lastBuildMs) with every
// other request queued behind it.
//
// The promise that shaped it is worth keeping: a save must be visible on the very next `/api/state`. It is not the
// frame that answers here - a frame built before the save cannot show it - so the write that made the change commits a
// text for the generation it left behind, and the read answers that. What this file pins, counting the cache's own
// builds:
//
//   1. the save's own turn builds one text (the commit), and
//   2. the very next read builds NONE, and still carries the saved value.
//
// Before the change the counts were the other way round: the save built nothing and the read built the board.
import assert from "node:assert/strict";
import test from "node:test";

import { post, startPanel, waitForState } from "../tools/panel-testkit.mjs";

const statsOf = async (panel) => (await (await fetch(`${panel.base}/api/stats`)).json()).snapshot;
const stateOf = async (panel) => (await fetch(`${panel.base}/api/state`)).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The board's own refresh is on a 3 s floor and its timer is armed by a stale read. Waiting until the last build is
// older than that floor means nothing is armed to fire in the few milliseconds this test measures, so the counts below
// belong to the save and the read and to nothing else.
async function quiesce(panel) {
  for (let i = 0; i < 200; i += 1) {
    const s = await statsOf(panel);
    const builtAt = s.lastBuiltAt ? Date.parse(s.lastBuiltAt) : 0;
    if (!s.textBuilding && Date.now() - builtAt > 3300) return s;
    await sleep(150);
  }
  throw new Error("the board never went quiet: a refresh kept building");
}

test("a save commits the text, and the very next /api/state read builds none of it", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());

  // THE FULL FRAME, not the compact board the boot pass answers while it walks: only the full snapshot carries `jobs`.
  await waitForState(panel.base, (s) => s.jobs !== undefined, "the full snapshot");
  const quiet = await quiesce(panel);

  // The write path's turn, counted: a save of a value the snapshot carries.
  const savedAt = Date.now();
  const saved = await post(panel.base, "/api/settings/looks", { body: { termSize: 15 } });
  assert.equal(saved.status, 200, saved.text);
  const afterSave = await statsOf(panel);
  assert.equal(
    afterSave.textMisses,
    quiet.textMisses + 1,
    "the save's own turn committed one text - the board as it is after the change",
  );
  assert.ok(afterSave.textDrops > quiet.textDrops, "and it did so after the drop that said the old text must not answer");

  // THE VERY NEXT READ. No polling, no sleep, no second request in between: this is the read a tab makes the moment its
  // save answers, and the one the round-trip tests pin the value on.
  const startedAt = Date.now();
  const state = await stateOf(panel);
  const readMs = Date.now() - startedAt;
  assert.equal(state.settings?.looks?.termSize, 15, "the save is visible on the very next read");
  const afterRead = await statsOf(panel);
  assert.equal(
    afterRead.textMisses,
    afterSave.textMisses,
    `the read built no text: it answered the text the write committed (${readMs}ms)`,
  );

  // The committed text is a text this process BUILT after the change, not the frame from before it: its build time is
  // not older than the save.
  assert.ok(
    afterSave.lastBuiltAt && Date.parse(afterSave.lastBuiltAt) >= savedAt - 5,
    `the committed text was built after the save: ${afterSave.lastBuiltAt}`,
  );
});
