// THE SETTLE NOTE (row 975, Phase 0 / R6 of the initiative drive): one line on an initiative when a card settles
// outside every wave, rate limited per initiative per hour.
//
// WHAT IS PINNED HERE.
//   1. The sentence and the window: `#<id> settled with no wave`, and a note inside the hour is the limit's record -
//      no side file, no new field, so a restart reads the same truth.
//   2. The driver's own door: a settle that names a card with no wave, in a tree an active initiative holds, writes
//      EXACTLY ONE note for two settles in the same hour - the limit is per initiative, not per card.
//   3. The absences: a card whose tree no initiative holds writes nothing, a card that names a wave writes nothing,
//      and a panel with no initiative store throws nothing.
//   4. The window expires: 61 minutes later the next settle writes again.
//
// The store and the queue are real (lib/initiatives.js, lib/assistant/queue.js); the only stub is the Assistant record
// the driver reads its queues through, because this file is about the note and not about the panel's HTTP half.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Initiatives } from "../lib/initiatives.js";
import { Waves } from "../lib/waves.js";
import {
  SETTLE_NOTE_WINDOW_MS,
  isSettleNote,
  planSettleNote,
  settleNoteDue,
  settleNoteText,
} from "../lib/initiative-settle-note.js";
import { pickTask, readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { createWaveDriver } from "../lib/waves-driver.js";

const dir = mkdtempSync(path.join(tmpdir(), "wag-settle-note-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const T0 = Date.parse("2026-12-05T15:00:00.000Z");
const TREE = "C:/ProjectDevelopment/demo/.worktrees/filed-one";
const OTHER = "C:/ProjectDevelopment/demo/.worktrees/unfiled-one";
const HOUR = SETTLE_NOTE_WINDOW_MS;

// One clock for the store and the driver: `addNote` stamps `at` with the store's clock and the window is read against
// the driver's, so a test that moved only one of them would prove a rate limit nobody runs.
function clockAt(start = T0) {
  const clock = { t: start };
  return clock;
}

function fixture(clock, { attach = [TREE] } = {}) {
  const initiatives = new Initiatives({ file: path.join(dir, `initiatives-${Math.random().toString(36).slice(2)}.json`), log: () => {}, now: () => clock.t });
  const made = initiatives.create({ title: "the piece of work", description: "", by: "reader" });
  assert.equal(made.ok, true, made.error);
  const id = made.initiative.id;
  for (const tree of attach) {
    const moved = initiatives.move({ tree, initiative: id, action: "add", by: "reader" });
    assert.equal(moved.ok, true, moved.error);
  }
  const waves = new Waves({ file: path.join(dir, `waves-${Math.random().toString(36).slice(2)}.json`), log: () => {}, now: () => clock.t });
  const wave = waves.create({ initiativeId: id, title: "the first wave", by: "reader" });
  assert.equal(wave.ok, true, wave.error);
  return { initiatives, waves, id, waveId: wave.wave.id };
}

function stubAssistant({ file, tasks, initiatives }) {
  const rec = { id: "assistant-1", name: "Assistant #1" };
  const state = { journal: [], swum: 0 };
  writeQueueFile(file, tasks, 50);
  const assistant = {
    assistants: [rec],
    jobs: { list: () => [] },
    initiatives,
    assistantRecord: () => rec,
    queuePathOf: () => file,
    queueView: () => ({ tasks: readQueueFile(file).tasks }),
    writeQueue: (target, list, nextId) => writeQueueFile(target, list, nextId),
    sweepQueues: async () => {
      state.swum += 1;
    },
    journalAdd: (_kind, _thread, text) => state.journal.push(text),
  };
  return { assistant, state };
}

const row = (id, over = {}) =>
  pickTask({
    id,
    title: `task ${id}`,
    state: "done",
    runId: `run-${id}`,
    thread: `thread-${id}`,
    worktree: TREE,
    project: "demo",
    attempts: 0,
    ...over,
  });

test("the sentence and its shape: #<id> settled with no wave, and nothing else counts", () => {
  assert.equal(settleNoteText(12), "#12 settled with no wave");
  assert.equal(settleNoteText("0"), "");
  assert.equal(isSettleNote("#12 settled with no wave"), true);
  assert.equal(isSettleNote("  #7 settled with no wave  "), true);
  assert.equal(isSettleNote("#7 settled with no wave, again"), false, "the shape is anchored: a reader's sentence about it is not the panel's reminder");
  assert.equal(isSettleNote("#x settled with no wave"), false);
});

test("the window: a reminder inside the hour blocks, one past it does not, and an unreadable clock blocks nothing", () => {
  const notes = [{ id: "n1", at: new Date(T0 - 30 * 60 * 1000).toISOString(), by: "panel", kind: "note", text: "#4 settled with no wave" }];
  assert.equal(settleNoteDue(notes, T0), false);
  assert.equal(settleNoteDue(notes, T0 + HOUR), true, "exactly one hour later the window has passed");
  assert.equal(settleNoteDue([{ ...notes[0], at: "" }], T0), true, "a note with no clock is no record");
  assert.equal(settleNoteDue([{ id: "n2", at: new Date(T0).toISOString(), text: "a readable note" }], T0), true, "only the reminder spends the hour");
});

test("the target is the tree's first active initiative, and an unfiled tree has none", (t) => {
  const clock = clockAt();
  const { initiatives, id } = fixture(clock);
  const planned = planSettleNote({ initiatives, task: row(9), now: clock.t });
  assert.equal(planned.initiative, id);
  assert.equal(planned.text, "#9 settled with no wave");
  assert.equal(planned.due, true);
  assert.equal(planSettleNote({ initiatives, task: row(9, { worktree: OTHER }), now: clock.t }), null, "an unfiled tree has nowhere to write");
  assert.equal(planSettleNote({ initiatives, task: row(9, { worktree: "" }), now: clock.t }), null);
  assert.equal(planSettleNote({ initiatives: null, task: row(9), now: clock.t }), null, "a panel with no store writes nothing");
});

test("one settle writes one note, a second settle in the same hour writes none, and 61 minutes later it writes again", async (t) => {
  const clock = clockAt();
  const { initiatives, waves, id } = fixture(clock);
  const file = path.join(dir, "queue-a.json");
  const tasks = [row(1), row(2), row(3)];
  const { assistant, state } = stubAssistant({ file, tasks, initiatives });
  const driver = createWaveDriver({ waves, assistant, now: () => clock.t });

  const first = await driver.advanceSettle({ runId: "run-1", thread: "thread-1", status: "done" });
  assert.equal(first, null, "a no-wave card drives nothing: the note is the whole act");
  assert.equal(state.swum, 0, "the sweep is not run for a card in no wave");
  const after1 = initiatives.notesFor(id);
  assert.equal(after1.length, 1, JSON.stringify(after1));
  assert.equal(after1[0].text, "#1 settled with no wave");
  assert.equal(after1[0].by, "panel", "the panel is the author: the note is its own observation");
  assert.equal(after1[0].kind, "note");

  // A DIFFERENT CARD, THE SAME INITIATIVE, THE SAME HOUR: one reminder, not two. This is the limit being per
  // initiative rather than per card.
  await driver.advanceSettle({ runId: "run-2", thread: "thread-2", status: "done" });
  assert.equal(initiatives.notesFor(id).length, 1, "the hour is the initiative's, not the card's");

  // The card in a wave is not this note's business at all: it goes through the wave arm, and no reminder is written.
  await driver.advanceSettle({ runId: "run-3", thread: "thread-3", status: "done" });
  assert.equal(initiatives.notesFor(id).length, 1);

  clock.t += HOUR + 60 * 1000;
  await driver.advanceSettle({ runId: "run-2", thread: "thread-2", status: "done" });
  const after2 = initiatives.notesFor(id);
  assert.equal(after2.length, 2, "the window passed, so the next settle reminds the reader again");
  assert.equal(after2[0].text, "#2 settled with no wave", "notesFor is newest first");
});

test("a settle on an unfiled tree writes nothing anywhere, and a card in a wave never earns the note", async () => {
  const clock = clockAt();
  const { initiatives, waves, id, waveId } = fixture(clock);
  const file = path.join(dir, "queue-b.json");
  const tasks = [row(5, { worktree: OTHER }), row(6, { waveId })];
  const { assistant } = stubAssistant({ file, tasks, initiatives });
  const driver = createWaveDriver({ waves, assistant, now: () => clock.t });

  await driver.advanceSettle({ runId: "run-5", thread: "thread-5", status: "done" });
  await driver.advanceSettle({ runId: "run-6", thread: "thread-6", status: "done" });
  assert.equal(initiatives.notesFor(id).length, 0, "no tree filed and no wave card: no reminder exists to write");
});
