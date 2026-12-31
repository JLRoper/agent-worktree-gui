// A QUEUE ADD THAT CARRIES A WAVE IS ATTACHED, OR IT IS NOT FILED (queue row 1766).
//
// Measured before this rule: an add whose payload named a wave was answered ok: and the row read `waveId: null`. Three
// rows filed that way in one minute, and every wave they were meant for under-reported its own members - a wave can
// read ready or done while work filed for it is in flight. The create path read only `waveId`, while the field every
// assistant-facing note teaches is `wave` (the edit door's field, and the name the digest's one-press attach payload
// prints), so a caller that obeyed the note had the id accepted and dropped with no error at all.
//
// WHAT IS PINNED HERE, over a real wave store and a real queue directory (no browser, no panel):
//   1. ATTACHED, BOTH WAYS: an add that names the wave under EITHER name writes the row's `waveId`, and the wave's own
//      member list - folded from the queue by lib/waves.js - contains the new row on the very next read.
//   2. REFUSED BY NAME, NOTHING CREATED: an id the wave store does not hold is refused with a sentence naming the id,
//      and the queue file is byte-for-byte what it was.
//   3. NO WAVE STILL WORKS: an add that names none files a row with `waveId: null` - the ordinary case.
//   4. ONE WAVE PER ROW: two different ids in one payload are refused rather than one of them being picked.
//   5. BOTH DOORS AGREE: the edit door refuses the same unknown id and leaves the row as it was, while the PURE
//      `editTask`/`pickTask` still keep an id they cannot resolve (a settle, a migration and a hand-edited file are not
//      the door, and dropping their id would silently move a row out of a wave).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { editTask, pickTask, readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { Initiatives } from "../lib/initiatives.js";
import { Waves, waveLane } from "../lib/waves.js";

const T0 = Date.parse("2026-12-31T09:00:00.000Z");
const queueFileIn = (dir) => path.join(dir, "assistants", "assistant-1", "queue.json");
const rowsIn = (dir) => JSON.parse(readFileSync(queueFileIn(dir), "utf8")).tasks;

/**
 * One Assistant over a temp state directory, with a REAL wave store holding `waveIds` under one initiative - the store
 * the panel has, because it is the store both doors ask - and (unless `store: false`) that store wired in.
 */
function fixture(t, { waveIds = ["wave_01", "wave_02"], store = true } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-add-wave-"));
  const waves = new Waves({ file: path.join(dir, "logs", "waves.json"), log: () => {}, now: () => T0 });
  let initiativeId = null;
  if (store) {
    const initiatives = new Initiatives({ file: path.join(dir, "logs", "initiatives.json"), log: () => {}, now: () => T0 });
    const made = initiatives.create({ title: "the piece of work this wave belongs to", by: "reader" });
    assert.equal(made.ok, true, made.error);
    initiativeId = made.initiative.id;
    for (const [i, id] of waveIds.entries()) {
      const wave = waves.create({ initiativeId, id, title: `wave ${i + 1}`, by: "reader" });
      assert.equal(wave.ok, true, wave.error);
    }
  }
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir },
    jobs: { list: () => [], firstOfThread: () => null, busyFor: () => ({ held: false, where: null, by: [] }), create: async (opts) => ({ id: "job-1", ...opts }) },
    getProjects: () => [],
    ...(store ? { waves, initiatives: new Initiatives({ file: path.join(dir, "logs", "initiatives.json"), log: () => {}, now: () => T0 }) } : {}),
    now: () => T0,
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const add = (input = {}) => assistant.queueMutate("assistant-1", "add", { title: "a row", ...input }, { by: "reader" });
  const edit = (input = {}) => assistant.queueMutate("assistant-1", "edit", input, { by: "reader" });
  return { dir, waves, initiativeId, assistant, add, edit };
}

// The wave's own member list, folded the way the board draws it: from the queue file, by the row's `waveId`.
const membersOf = (fx, waveId) => {
  const lane = waveLane({
    waves: fx.waves,
    initiativeId: fx.initiativeId,
    tasks: rowsIn(fx.dir).map((t) => pickTask(t)),
    rowFor: () => null,
    evidenceFor: () => null,
  });
  const wave = (lane.waves || []).find((w) => w.id === waveId);
  return wave ? (wave.members || []).map((m) => Number(m.id)) : [];
};

test("an add carrying `wave` writes the id on the row AND puts it in that wave's member list at once", (t) => {
  const fx = fixture(t);
  const made = fx.add({ title: "join the wave as it is filed", wave: "wave_01" });
  assert.equal(made.ok, true, made.error);

  // QUOTED BOTH WAYS: what the add ANSWERS, and what the wave's own member list holds on the next read.
  assert.equal(made.task.waveId, "wave_01", "the add answer names the wave");
  assert.equal(made.task.initiativeId, fx.initiativeId, "and the initiative that wave names, in the same write");
  assert.deepEqual(membersOf(fx, "wave_01"), [made.task.id], "the wave's member list contains the new row immediately afterwards");
  assert.deepEqual(membersOf(fx, "wave_02"), [], "and no other wave claims it");
});

test("`waveId` on an add attaches the same way, so neither spelling is the one that gets dropped", (t) => {
  const fx = fixture(t);
  const made = fx.add({ title: "filed by waveId", waveId: "wave_02" });
  assert.equal(made.ok, true, made.error);
  assert.equal(made.task.waveId, "wave_02");
  assert.deepEqual(membersOf(fx, "wave_02"), [made.task.id]);
});

test("an add naming a wave the store does not hold is REFUSED by name, and nothing is created", (t) => {
  const fx = fixture(t);
  const first = fx.add({ title: "the row that stands" });
  assert.equal(first.ok, true, first.error);
  const before = readFileSync(queueFileIn(fx.dir), "utf8");

  const refused = fx.add({ title: "a row no wave can hold", wave: "wave_never_written" });
  assert.equal(refused.ok, false, "the add is refused, not answered ok");
  assert.match(String(refused.error), /wave_never_written/, "the refusal names the wave it was given");
  assert.match(String(refused.error), /the row was not filed/, "and says what did not happen");
  assert.equal(readFileSync(queueFileIn(fx.dir), "utf8"), before, "the queue file did not move a byte");
  assert.equal(rowsIn(fx.dir).some((row) => row.title === "a row no wave can hold"), false, "no row exists for the refused filing");
});

test("a panel with no wave store refuses a named wave instead of filing a row outside it", (t) => {
  const fx = fixture(t, { store: false });
  const refused = fx.add({ title: "a wave on a panel with no store", wave: "wave_01" });
  assert.equal(refused.ok, false);
  assert.match(String(refused.error), /wave_01/);
  assert.match(String(refused.error), /no wave store/);
  assert.equal(rowsIn(fx.dir).length, 0, "nothing was created");
});

test("an add with no wave still files a row, and it joins nothing", (t) => {
  const fx = fixture(t);
  const made = fx.add({ title: "the ordinary filing" });
  assert.equal(made.ok, true, made.error);
  assert.equal(made.task.waveId, null);
  assert.deepEqual(membersOf(fx, "wave_01"), []);
  assert.deepEqual(membersOf(fx, "wave_02"), []);
});

test("two different wave ids in one add are refused, naming both, and nothing is created", (t) => {
  const fx = fixture(t);
  const refused = fx.add({ title: "two waves", wave: "wave_01", waveId: "wave_02" });
  assert.equal(refused.ok, false);
  assert.match(String(refused.error), /wave_01/);
  assert.match(String(refused.error), /wave_02/);
  assert.equal(rowsIn(fx.dir).length, 0);
});

test("the edit door refuses the same unknown id and leaves the row where it was", (t) => {
  const fx = fixture(t);
  const made = fx.add({ title: "in the first wave", wave: "wave_01" });
  assert.equal(made.ok, true, made.error);

  const refused = fx.edit({ id: made.task.id, wave: "wave_never_written" });
  assert.equal(refused.ok, false, "the edit door answers the same refusal the add does");
  assert.match(String(refused.error), /wave_never_written/);
  assert.match(String(refused.error), new RegExp(`#${made.task.id} was not changed`), "and says which row did not move");
  assert.deepEqual(membersOf(fx, "wave_01"), [made.task.id], "the row is still in the wave it had");

  // Clearing is not naming a wave: null and "" still take the card out, which is how it leaves a wave.
  const cleared = fx.edit({ id: made.task.id, wave: null });
  assert.equal(cleared.ok, true, cleared.error);
  assert.equal(cleared.task.waveId, null);
  assert.deepEqual(membersOf(fx, "wave_01"), []);
});

test("the PURE ops still keep an id they cannot resolve, because the refusal is the DOOR's", (t) => {
  // A settle, a migration and a hand-edited file all reach `pickTask`/`editTask` directly, and none of them has a wave
  // store to ask. Dropping or nulling their id would silently move a row out of the wave it names, so the schema keeps
  // what it was given and the two DOORS (`queueMutate` add and edit) are what refuse.
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-add-wave-pure-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "queue.json");
  writeQueueFile(file, [pickTask({ id: 1, title: "kept as written", state: "queued", waveId: "wave_never_written" })], 2);
  assert.equal(readQueueFile(file).tasks[0].waveId, "wave_never_written", "the file keeps the id it holds");
  assert.equal(editTask(readQueueFile(file).tasks, 1, { wave: "wave_01" }).task.waveId, "wave_01", "and the pure edit writes what it is told");
});
