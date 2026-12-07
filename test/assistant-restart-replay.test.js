// A stored RESTART line is carried ONCE: a boot that re-reads its turn does not queue the bounce again.
//
//   node --test test/assistant-restart-replay.test.js
//
// THE INCIDENT. A turn stored with `RESTART panel force` re-queued its restart on every boot, because RESTART was
// the one action `applyActions` ran without asking `carryKeyFor` first. `harvested` is a 50-entry window evicted in
// harvest order, so a stored turn outside it reads as never harvested; the panel queued the forced bounce, killed
// itself, and the replacement read the same turn and did it again. Measured 2026-12-06 21:26-21:33Z: a restart
// every ~12 s until the board was unreachable.
//
// What this pins:
//   1. ONE TURN, ONE BOUNCE. The same stored turn harvested twice, with the mark cleared in between (what a boot
//      does), asks for one restart and says `restart-replayed` the second time;
//   2. THE KEY NAMES THE LINE. The carried record is `<turn id>|restart|<index>` and settles `filed`;
//   3. A NEW TURN IS NOT A REPLAY. The same words in a different turn queue again: the key is the line, not its words.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";

const PLACEHOLDER = "OPENROUTER_API_KEY=sandbox-placeholder-not-a-real-key\n";

async function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-restart-replay-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = path.join(dir, "hermes");
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, ".env"), PLACEHOLDER, "utf8");

  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir },
    jobs: {
      list: () => [],
      runningJobs: () => [],
      firstOfThread: () => null,
      create: async () => ({ id: "unused" }),
    },
    getProjects: () => [],
    getRows: () => [],
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
  });

  const asked = [];
  assistant.onRestart = (spec) => {
    asked.push(spec);
    return { id: `restart-${asked.length}`, accepted: true };
  };
  return { assistant, asked, dir };
}

const turn = (id) => ({
  id,
  thread: "panel-assistant-3",
  assistantId: "assistant-3",
  status: "done",
  prompt: "",
  startedAt: new Date().toISOString(),
  lines: [{ kind: "text", text: "RESTART panel force | the panel is serving an old build" }],
});

test("a boot re-reading a stored RESTART turn does not queue the bounce again", async (t) => {
  const { assistant, asked } = await panel(t);
  await assistant.harvest(turn("turn-replay"));
  assert.equal(asked.length, 1, "the first harvest carries the line");
  assert.equal(asked[0].force, true, "and the force the turn wrote rides through");

  // What a boot does: the 50-id window has moved on, so the stored reply reads as never harvested.
  assistant.harvested = new Set();
  await assistant.harvest(turn("turn-replay"));
  assert.equal(asked.length, 1, "the second harvest queues no second bounce");
  const kinds = assistant.journal.map((j) => j.kind);
  assert.equal(kinds.filter((k) => k === "restart-queued").length, 1, "one restart-queued line in total");
  assert.equal(kinds.filter((k) => k === "restart-replayed").length, 1, "and the replay is refused by name");
  const carried = assistant.carriedLines.find((c) => c.kind === "restart");
  assert.equal(carried.key, "turn-replay|restart|0", "the record names the line");
  assert.equal(carried.outcome, "filed", "and the work it filed");

  // The same words in a new turn are a new line: the key is the turn, not the text.
  await assistant.harvest(turn("turn-new"));
  assert.equal(asked.length, 2, "a new turn queues its own restart");
});
