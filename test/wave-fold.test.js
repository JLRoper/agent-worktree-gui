// The wave fold's default state, as pure functions. This file is the three decisions the row turned on, and it is
// deliberately the only place they are written:
//
//   * LATEST IS THE HIGHEST POSITION NUMBER, and the store's current wave opens too, so neither reading of "latest"
//     is hidden from the reader;
//   * COMPLETE MEANS EVERY TASK IS DONE - not closed, not quiet - and an abandoned task does not count as finished;
//   * THE FOLD IS COMPUTED ON EVERY LOAD AND REMEMBERED NOWHERE: the same read answers the same way twice, a changed
//     read answers changed, and the only memory is a press the caller keeps in its own page state.
//
// The drawing half (public/core/waves-lane.js) is pinned by test/waves-lane.test.js; nothing here touches the DOM.
import assert from "node:assert/strict";
import test from "node:test";

import "../public/core/wave-fold.js";

const fold = globalThis.wtWaveFold;

const member = (id, state, over = {}) => ({ id, title: `task ${id}`, state, ...over });
const wave = (id, position, members, over = {}) => ({
  id,
  initiativeId: "init_a",
  position,
  title: `wave ${position}`,
  members,
  ...over,
});

test("the module publishes the fold and the one state it counts", () => {
  assert.equal(typeof fold.defaultFoldIds, "function");
  assert.equal(typeof fold.foldedIdsFor, "function");
  assert.equal(fold.DONE, "done");
});

test("an all-complete card folds every wave but the highest", () => {
  const waves = [
    wave("wave_1", 1, [member(1, "done"), member(2, "done")]),
    wave("wave_2", 2, [member(3, "done")]),
    wave("wave_3", 3, [member(4, "done")]),
  ];
  assert.deepEqual(fold.defaultFoldIds(waves), ["wave_1", "wave_2"], "the last wave is the latest and stays open");
});

test("a wave in flight stays open, whatever its other members say", () => {
  for (const live of ["queued", "running", "ready", "parked"]) {
    const waves = [
      wave("wave_1", 1, [member(1, "done"), member(2, live)]),
      wave("wave_2", 2, [member(3, "done")]),
    ];
    assert.deepEqual(fold.defaultFoldIds(waves), [], `a ${live} task keeps its wave open`);
    assert.equal(fold.waveIsComplete(waves[0]), false);
  }
});

test("the highest wave is open whatever its members say", () => {
  const waves = [
    wave("wave_1", 1, [member(1, "done")]),
    wave("wave_2", 2, [member(2, "done"), member(3, "done")]),
  ];
  assert.deepEqual(fold.defaultFoldIds(waves), ["wave_1"], "the complete highest wave is not folded");
  assert.equal(fold.latestWaveId(waves), "wave_2");
});

test("complete means every task is DONE", () => {
  assert.equal(fold.waveIsComplete(wave("wave_1", 1, [member(1, "done"), member(2, "done")])), true);
  assert.equal(fold.waveIsComplete(wave("wave_1", 1, [member(1, "done"), member(2, "running")])), false);
  assert.equal(fold.waveIsComplete(wave("wave_1", 1, [member(1, "done"), member(2, undefined)])), false, "a row with no state is not done");
  assert.equal(fold.waveIsComplete(wave("wave_1", 1, [])), false, "a wave with no member was not completed, it was never entered");
});

test("an abandoned task does not count as finished, even when its old state word says done", () => {
  const gone = wave("wave_1", 1, [member(1, "done"), member(2, "done", { abandoned: { reason: "superseded by wave 2" } })]);
  assert.equal(fold.waveIsComplete(gone), false, "the named abandonment is a decision about the work, not the work landing");
  const waves = [gone, wave("wave_2", 2, [member(3, "done")])];
  assert.deepEqual(fold.defaultFoldIds(waves), [], "the wave holding the abandoned task stays open");
});

test("the store's current wave opens too, even when it is not the highest", () => {
  const waves = [
    wave("wave_1", 1, [member(1, "done")]),
    wave("wave_2", 2, [member(2, "done")]),
    wave("wave_3", 3, [member(3, "done")]),
  ];
  assert.deepEqual(fold.defaultFoldIds(waves, "wave_1"), ["wave_2"], "the current wave is open beside the latest");
  assert.deepEqual(fold.defaultFoldIds(waves, "wave_2"), ["wave_1"]);
});

test("the fold is computed on every load and remembered nowhere", () => {
  const allDone = [wave("wave_1", 1, [member(1, "done")]), wave("wave_2", 2, [member(2, "done")])];
  assert.deepEqual(fold.defaultFoldIds(allDone), ["wave_1"]);
  assert.deepEqual(fold.defaultFoldIds(allDone), ["wave_1"], "the same read answers the same way twice");
  const moved = [wave("wave_1", 1, [member(1, "running")]), wave("wave_2", 2, [member(2, "done")])];
  assert.deepEqual(fold.defaultFoldIds(moved), [], "a changed read answers changed, with nothing carried over");
  assert.deepEqual([...fold.foldedIdsFor(allDone, null, null, "init_a")], ["wave_1"], "no press means the default, every call");
});

test("a press folds one wave and leaves its siblings exactly as they were", () => {
  const waves = [
    wave("wave_1", 1, [member(1, "done")]),
    wave("wave_2", 2, [member(2, "done")]),
    wave("wave_3", 3, [member(3, "done")]),
  ];
  const overrides = new Map([[fold.foldKey("init_a", "wave_1"), false], [fold.foldKey("init_a", "wave_3"), true]]);
  assert.deepEqual([...fold.foldedIdsFor(waves, null, overrides, "init_a")], ["wave_2", "wave_3"], "one unfolded, one folded, wave_2 untouched");
});

test("a press is keyed by the initiative as well as the wave", () => {
  assert.equal(fold.foldKey("init_a", "wave_1"), "init_a::wave_1");
  const waves = [wave("wave_1", 1, [member(1, "done")]), wave("wave_2", 2, [member(2, "done")])];
  const other = new Map([[fold.foldKey("init_b", "wave_1"), false]]);
  assert.deepEqual([...fold.foldedIdsFor(waves, null, other, "init_a")], ["wave_1"], "another card's press never folds this one");
  const plain = { "init_a::wave_1": false };
  assert.deepEqual([...fold.foldedIdsFor(waves, null, plain, "init_a")], [], "a plain object of presses reads the same way");
});

test("the folded line's member count is counted in one place", () => {
  assert.equal(fold.memberCount(wave("wave_1", 1, [member(1, "done"), member(2, "running")])), 2);
  assert.equal(fold.memberCount(wave("wave_1", 1, [])), 0);
  assert.equal(fold.memberCount({}), 0, "a wave the read carried no members for counts none");
});

test("the press map is READ, never written, and it is the only state the fold carries", () => {
  const waves = [wave("wave_1", 1, [member(1, "done")]), wave("wave_2", 2, [member(2, "done")])];
  const presses = new Map([[fold.foldKey("init_a", "wave_2"), true]]);
  assert.deepEqual([...fold.foldedIdsFor(waves, null, presses, "init_a")], ["wave_1", "wave_2"]);
  assert.equal(presses.size, 1, "the rule writes nothing back into the caller's map");
  assert.deepEqual([...fold.foldedIdsFor(waves, null, presses, "init_a")], ["wave_1", "wave_2"], "and the same map answers the same way twice");
  // A press for a wave the read no longer carries folds nothing: the map cannot resurrect a removed wave, and it is not
  // a store of the card's shape.
  const stale = new Map([[fold.foldKey("init_a", "wave_gone"), true]]);
  assert.deepEqual([...fold.foldedIdsFor(waves, null, stale, "init_a")], ["wave_1"], "a stale press is ignored, the default still wins");
});

test("a press and its opposite on one wave are the only two answers the map holds", () => {
  const waves = [wave("wave_1", 1, [member(1, "done")]), wave("wave_2", 2, [member(2, "done")])];
  const presses = new Map([[fold.foldKey("init_a", "wave_1"), false], [fold.foldKey("init_a", "wave_2"), true]]);
  assert.deepEqual([...fold.foldedIdsFor(waves, null, presses, "init_a")], ["wave_2"], "one unfolded by a press, one folded by a press");
  // Deleting the press returns that wave to the read's answer, because the map is the whole of the memory.
  presses.delete(fold.foldKey("init_a", "wave_2"));
  assert.deepEqual([...fold.foldedIdsFor(waves, null, presses, "init_a")], [], "wave_2 is back to the read, which opens the latest, and wave_1 keeps its press");
});
