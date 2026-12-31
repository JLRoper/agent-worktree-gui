// A ROW FILED UNDER A WAVE SHOWS ITS INITIATIVE (queue row 992).
//
// The chip already drew the initiatives holding a task's TREES. Row 977 of the UI/UX remediation exposed the other
// case: the row is a Wave 0 member, the wave names initiative init_mxao16pl_0xjctz, the initiative's wave view lists
// it, and the card still read "no initiative" because nothing tied the task to the initiative except its wave. The
// wave does name it (lib/waves.js stores `initiativeId` on every wave), so the fix is a derivation at the two places
// the fact is read or written, and this file pins the three halves the brief names plus the edges:
//
//   WRITE      add and edit with a waveId store the wave's initiative on the task in the SAME write, so a row filed
//              under a wave carries it at once and a read without the wave store still has the chip;
//   READ       a row written before the field existed carries only `waveId`, and the read derives the initiative from
//              it - no backfill write, which is what lets #977 and #978-983 show the chip on a running panel;
//   CLEAR      an edit that clears the wave clears the derived initiative, and the card draws the muted chip with the
//              reason that says why; an edit that does not touch `wave` leaves the field alone;
//   MISSING    a wave the store does not hold, or an initiative its map does not hold, draws NO chip - never a chip
//              naming a piece of work nobody can open - and a WRITE naming such a wave is refused by name (queue row
//              1766), so no row can be filed or moved outside the wave it says it belongs to;
//   UNION      a task held by a tree AND a wave resolves both, de-duplicated, in the store's position order.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { NO_TREE_REASON, NO_WAVE_INITIATIVE_REASON, initiativesForTask, withTaskInitiatives } from "../lib/initiative-task.js";
import { TASK_INITIATIVE_MAX, pickTask, readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { taskInitiativeId, waveInitiativeId } from "../lib/wave-initiative.js";

const INIT = "init_mxao16pl_0xjctz";
const WAVE = "wave-0-freeze-the-2-6-3-baseline";

// The wave store's one read this module makes, over a fixed document: `{ "<id>": { id, initiativeId } }`.
const wavesStore = (waves = { [WAVE]: { id: WAVE, initiativeId: INIT } }) => ({
  waveById: (id) => waves[String(id ?? "")] || null,
});

// The initiatives store's three reads the resolver makes, with one card in the list. No tree records: every chip in
// these tests comes from the wave.
const initiativesStore = (list = [{ id: INIT, title: "UI/UX remediation from the 2.6.3 audit", order: 1 }]) => ({
  statusOf: () => ({ file: "fake", found: true, readable: true, error: null, at: null }),
  initiativeList: () => list,
  forTree: () => [],
});

async function assistantWith({ dir, initiatives = initiativesStore(), waves = wavesStore() }) {
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  return new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    initiatives,
    waves,
    onLog: () => {},
  });
}

const tmp = (t, tag) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wtgui-wave-init-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// ---- the derivation itself ---------------------------------------------------------------------------------

test("a wave the store holds yields its initiative; absent, unknown and a throwing store all yield null", () => {
  assert.equal(waveInitiativeId(WAVE, wavesStore()), INIT);
  assert.equal(waveInitiativeId("", wavesStore()), null);
  assert.equal(waveInitiativeId("wave_nobody_wrote", wavesStore()), null);
  assert.equal(waveInitiativeId(WAVE, null), null);
  assert.equal(
    waveInitiativeId(WAVE, {
      waveById: () => {
        throw new Error("the store is on fire");
      },
    }),
    null,
    "a store that throws is a read that answers none, never a queue that fails to load",
  );
});

test("a stored initiativeId wins over the wave's, and an absent one falls back to the wave", () => {
  assert.equal(taskInitiativeId({ initiativeId: "init_stored", waveId: WAVE }, wavesStore()), "init_stored");
  assert.equal(taskInitiativeId({ waveId: WAVE }, wavesStore()), INIT);
  assert.equal(taskInitiativeId({}, wavesStore()), null);
});

// ---- the schema --------------------------------------------------------------------------------------------

test("pickTask keeps a stored initiativeId, caps it, and reads absent as null", () => {
  const base = { id: 1, title: "a row under a wave" };
  assert.equal(pickTask({ ...base, initiativeId: "  init_a  " }).initiativeId, "init_a");
  assert.equal(pickTask(base).initiativeId, null);
  assert.equal(pickTask({ ...base, initiativeId: "" }).initiativeId, null);
  assert.equal(pickTask({ ...base, initiativeId: "i".repeat(TASK_INITIATIVE_MAX + 30) }).initiativeId.length, TASK_INITIATIVE_MAX);
});

test("the initiativeId survives a write and a read of the queue file", (t) => {
  const dir = tmp(t, "file");
  const file = path.join(dir, "queue.json");
  writeQueueFile(file, [{ id: 1, title: "filed", state: "queued", waveId: WAVE, initiativeId: INIT }], 2);
  const read = readQueueFile(file);
  assert.equal(read.error, null);
  assert.equal(read.tasks[0].initiativeId, INIT);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).tasks[0].initiativeId, INIT);
});

// ---- write: add and edit -----------------------------------------------------------------------------------

test("add with a waveId stores the wave's initiative in the same write", async (t) => {
  const dir = tmp(t, "add");
  const assistant = await assistantWith({ dir });
  const added = assistant.queueMutate("assistant-1", "add", { title: "freeze the baseline", waveId: WAVE }, { by: "reader" });
  assert.equal(added.ok, true);
  assert.equal(added.task.waveId, WAVE);
  assert.equal(added.task.initiativeId, INIT, "the write resolved the wave's initiative");
  // The FILE carries it, not only the answer: the next panel reads the row without the wave store.
  const onDisk = readQueueFile(assistant.queuePathOf(assistant.assistantRecord("assistant-1")));
  assert.equal(onDisk.tasks[0].initiativeId, INIT);
  // And the read draws the chip from the row itself.
  const view = assistant.queueView("assistant-1").tasks[0];
  assert.deepEqual(
    view.initiatives.map((i) => [i.id, i.title]),
    [[INIT, "UI/UX remediation from the 2.6.3 audit"]],
  );
});

test("add with a wave the store does not hold is REFUSED, so no row claims a wave nobody can resolve", async (t) => {
  // Queue row 1766: a filing that names a wave it cannot attach is not written. The row that used to be created here
  // carried `wave_ghost` and no initiative - it named a wave no member list would ever fold, which is how a wave comes
  // to under-report its own members. The refusal names the id and mints nothing.
  const dir = tmp(t, "add-ghost");
  const assistant = await assistantWith({ dir });
  const before = assistant.queueView("assistant-1").tasks.length;
  const refused = assistant.queueMutate("assistant-1", "add", { title: "a wave nobody wrote", waveId: "wave_ghost" }, { by: "reader" });
  assert.equal(refused.ok, false, "the add is refused rather than filed outside its wave");
  assert.match(String(refused.error), /wave_ghost/, "by the name it was given");
  assert.equal(assistant.queueView("assistant-1").tasks.length, before, "and nothing was created");
});

test("edit with a wave sets the initiative, clearing the wave clears it, and a title edit leaves it alone", async (t) => {
  const dir = tmp(t, "edit");
  const assistant = await assistantWith({ dir });
  const added = assistant.queueMutate("assistant-1", "add", { title: "join a wave" }, { by: "reader" });
  assert.equal(added.task.initiativeId, null);

  const joined = assistant.queueMutate("assistant-1", "edit", { id: added.task.id, wave: WAVE }, { by: "reader" });
  assert.equal(joined.task.waveId, WAVE);
  assert.equal(joined.task.initiativeId, INIT);
  assert.deepEqual(assistant.queueView("assistant-1").tasks[0].initiatives.map((i) => i.id), [INIT]);

  // An ordinary edit (no wave field) does not pull the card out of its wave or lose the stored initiative.
  const renamed = assistant.queueMutate("assistant-1", "edit", { id: added.task.id, title: "join a wave, renamed" }, { by: "reader" });
  assert.equal(renamed.task.waveId, WAVE);
  assert.equal(renamed.task.initiativeId, INIT);

  // Clearing the wave clears the derived initiative in the same write.
  const left = assistant.queueMutate("assistant-1", "edit", { id: added.task.id, wave: null }, { by: "reader" });
  assert.equal(left.task.waveId, null);
  assert.equal(left.task.initiativeId, null);
  const view = assistant.queueView("assistant-1").tasks[0];
  assert.deepEqual(view.initiatives, []);
  assert.equal(view.initiativesWhy, NO_TREE_REASON, "with the wave gone and no tree, the muted chip says there is nothing to file");
});

// ---- read: a row written before the field existed -----------------------------------------------------------

test("a row that carries only its waveId derives the initiative on read, with no backfill write", async (t) => {
  const dir = tmp(t, "read");
  const assistant = await assistantWith({ dir });
  const file = assistant.queuePathOf(assistant.assistantRecord("assistant-1"));
  await mkdir(path.dirname(file), { recursive: true });
  const before = `${JSON.stringify({
    version: 1,
    nextId: 978,
    tasks: [
      { id: 977, title: "T1.1 the queue title takes its own line", state: "queued", waveId: WAVE },
      { id: 978, title: "T1.2 the board header scrolls", state: "queued", waveId: "wave-1-p1-fixes" },
    ],
  })}\n`;
  writeFileSync(file, before, "utf8");

  const view = assistant.queueView("assistant-1").tasks;
  assert.deepEqual(
    view.map((task) => task.initiatives.map((i) => i.id)),
    [[INIT], []],
    "the wave member draws the chip; the row on a wave the store does not hold draws none",
  );
  assert.equal(view[0].initiativeId, null, "the read DERIVED the chip and did not write the field onto the row");
  assert.equal(view[1].initiativesWhy, NO_WAVE_INITIATIVE_REASON);
  assert.equal(readFileSync(file, "utf8"), before, "no backfill: the queue file is byte-identical after the read");
});

test("a stored initiative the map no longer holds draws no chip, and the reason names the id", () => {
  const answer = initiativesForTask({ id: 5, waveId: WAVE, initiativeId: "init_gone" }, initiativesStore(), wavesStore());
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.initiatives, []);
  assert.match(answer.why, /init_gone/);
});

test("a task held by a tree and a wave resolves both, in the store's position order", () => {
  const TREE = ["C", ":\\work\\wag\\trees\\row-992"].join("");
  const store = {
    statusOf: () => ({ readable: true, error: null }),
    initiativeList: () => [
      { id: "init_tree", title: "The tree's initiative", order: 2 },
      { id: INIT, title: "The wave's initiative", order: 1 },
    ],
    forTree: (key) => (String(key).toLowerCase().endsWith("row-992") ? [{ id: "init_tree", title: "The tree's initiative" }] : []),
  };
  const answer = initiativesForTask({ id: 992, worktree: TREE, waveId: WAVE }, store, wavesStore());
  assert.deepEqual(
    answer.initiatives.map((i) => i.id),
    [INIT, "init_tree"],
    "the wave's initiative sorted first by position, not by the order the sources were read",
  );
});

test("withTaskInitiatives decorates every row and leaves the input records alone", () => {
  const tasks = [{ id: 1, waveId: WAVE }, { id: 2, title: "no wave" }];
  const out = withTaskInitiatives(tasks, initiativesStore(), wavesStore());
  assert.equal(out[0].initiatives[0].id, INIT);
  assert.equal(out[1].initiatives.length, 0);
  assert.equal(out[1].initiativesWhy, "this task names no worktree yet, so there is no tree to file under an initiative");
  assert.equal(tasks[0].initiatives, undefined, "the input record was not mutated");
  assert.equal(tasks[0].initiativeId, undefined);
});
