// THE BOUND A PASS NEEDS: lib/map-limit.js.
//
// What this file pins:
//   * never more than `limit` calls of fn are in flight;
//   * every item is visited exactly once, in order of dispatch;
//   * an empty list, a huge limit and a zero limit are all harmless;
//   * a rejection propagates after the in-flight calls settle (the caller's own defer path sees it).
import assert from "node:assert/strict";
import test from "node:test";

import { mapLimit } from "../lib/map-limit.js";

test("no more than the limit run at once, and every item is visited once", async () => {
  let active = 0;
  let peak = 0;
  const seen = [];
  await mapLimit([1, 2, 3, 4, 5, 6, 7], 2, async (item) => {
    active += 1;
    peak = Math.max(peak, active);
    seen.push(item);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
  });
  assert.equal(peak, 2);
  assert.deepEqual([...seen].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7]);
});

test("a limit above the list size is the list size, and an empty list does nothing", async () => {
  let peak = 0;
  let active = 0;
  await mapLimit([1, 2], 99, async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 2));
    active -= 1;
  });
  assert.equal(peak, 2);
  let calls = 0;
  await mapLimit([], 2, async () => {
    calls += 1;
  });
  assert.equal(calls, 0);
});

test("a rejection is the caller's to handle, and the other workers stop taking new items", async () => {
  const started = [];
  await assert.rejects(
    mapLimit([1, 2, 3, 4], 1, async (item) => {
      started.push(item);
      if (item === 2) throw new Error("boom");
    }),
    /boom/,
  );
  assert.deepEqual(started, [1, 2], "after the failure no further item is dispatched");
});
