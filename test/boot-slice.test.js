// The boot's early paints: one full snapshot before the first row, then at most one per interval. The one-shot slice
// this replaced waited for the first boot project's rows (the slowest lane in the 03:47Z trace) before any pane drew.
import assert from "node:assert/strict";
import test from "node:test";

import { createBootSlice } from "../lib/boot-slice.js";

test("start paints at once, and slices are throttled to the interval", () => {
  let at = 1_000;
  const paints = [];
  const slice = createBootSlice({ snapshot: () => paints.push(at), intervalMs: 10_000, now: () => at });
  slice.start();
  assert.deepEqual(paints, [1_000], "the cached board is painted before the first row");

  at = 5_000;
  assert.equal(slice.slice(), false, "a slice inside the interval is dropped");
  assert.equal(paints.length, 1);

  at = 11_000;
  assert.equal(slice.slice(), true, "the next interval paints");
  assert.deepEqual(paints, [1_000, 11_000]);

  at = 21_000;
  assert.equal(slice.slice(), true);
  assert.equal(paints.length, 3);
});

test("a long first project does not starve the first paint", () => {
  let at = 0;
  const paints = [];
  const slice = createBootSlice({ snapshot: () => paints.push(at), intervalMs: 10_000, now: () => at });
  slice.start();
  at = 45_000; // the first project's rows took 45 s; the slice is the first chance since the start paint
  assert.equal(slice.slice(), true);
  assert.deepEqual(paints, [0, 45_000]);
});
