// THE ONE HIGH-WATER LINE NAMES A SIZE, AND A LINE A MINUTE IS WHAT A SOAK IS READ FROM (queue row 1641).
//
// The warning used to print a Map's entry COUNT - "largest retained structure: clientRowPrints (669)" - so the one
// line a climb produces answered "which map" and never "how big". 669 row prints is 40 KB on a quiet board and tens
// of megabytes on a busy one, and the reader watching a heap at 2936 MB needs the second number. These pin the byte
// contract, the V8 heap space the warning names, and the plain memory line.
import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryWatch, formatBytes, HIGH_WATER_BYTES, largestHeapSpace } from "../lib/memory-watch.js";

const MB = 1024 * 1024;

test("crossing the high-water mark warns exactly once and names the largest retained structure BY SIZE", () => {
  const lines = [];
  const watch = createMemoryWatch({
    thresholdBytes: 100 * MB,
    memory: () => ({ heapUsed: 150 * MB, heapTotal: 200 * MB, rss: 300 * MB, external: 4 * MB, arrayBuffers: 3 * MB }),
    retained: () => ({ "small.map": 2048, "big.map": 40 * MB, "not.a.number": "ignored" }),
    heapSpaces: () => [
      { space_name: "new_space", space_size: 32 * MB },
      { space_name: "large_object_space", space_size: 900 * MB },
    ],
    warn: (line) => lines.push(line),
  });
  assert.equal(watch.check(), true);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /heapUsed 150 MB crossed the 100 MB mark/);
  // The size, not the count: 40 MB is the figure the reader can act on.
  assert.match(lines[0], /big\.map 40\.0 MB/);
  assert.ok(!lines[0].includes("big.map (40"), "the count form is gone");
  assert.match(lines[0], /largest heap space: large_object_space 900 MB/);
  // A later sample above the mark does not repeat the line.
  assert.equal(watch.check(), false);
  assert.equal(lines.length, 1);
  assert.equal(watch.stats().warned, true);
  assert.equal(watch.stats().heapUsed, 150 * MB);
});

// ---- the entry count and the bound (queue row 1644) --------------------------------------------------------------
//
// BYTES ALONE CANNOT SAY A BOUND HOLDS. A map can be 5 MB because it is a fleet of 600 rows, or 5 MB because it has
// kept every row the process ever printed; the figure that separates them is the entry count against the bound the
// map is held to. These pin the three figures the diagnostics now carry per structure: bytes, entries and cap.

test("a retained structure reports its entries against its bound, and an over-bound map is named on the warning", () => {
  const lines = [];
  const watch = createMemoryWatch({
    thresholdBytes: 100 * MB,
    memory: () => ({ heapUsed: 150 * MB, heapTotal: 200 * MB, rss: 300 * MB, external: 4 * MB, arrayBuffers: 3 * MB }),
    retained: () => ({
      // 5.0 MB of prints for 619 rows against a bound of 618 rows: one row over, and the line says so.
      clientRowPrints: { bytes: 4.8 * MB, count: 619, cap: 618 },
      // The panel's own path cache: 512 keys against its derived 606, inside the bound.
      "activity.memo": { bytes: 119868, count: 512, cap: 606 },
      // The 3.75.5 shape, a plain number of bytes: no count is claimed for it.
      "jobs.store": 2166972,
    }),
    heapSpaces: () => [],
    warn: (line) => lines.push(line),
  });
  assert.equal(watch.check(), true);
  assert.match(lines[0], /clientRowPrints 4\.8 MB, 619 entries \(1 over the 618 bound\)/);
  assert.doesNotMatch(lines[0], /NaN|activity\.memo/, "the line names the biggest by bytes and claims nothing else");

  const stats = watch.stats();
  assert.deepEqual(stats.retained.clientRowPrints, { bytes: 4.8 * MB, count: 619, cap: 618, over: 1 });
  assert.deepEqual(stats.retained["activity.memo"], { bytes: 119868, count: 512, cap: 606, over: 0 });
  assert.deepEqual(stats.retained["jobs.store"], { bytes: 2166972, count: null, cap: null, over: 0 });
  // The flat name -> bytes shape 3.75.5 shipped still answers, so an older reader of /api/diagnostics keeps working.
  assert.equal(stats.retainedBytes["jobs.store"], 2166972);
  assert.equal(stats.retainedBytes.clientRowPrints, 4.8 * MB);
  assert.equal(stats.retainedLargest.name, "clientRowPrints");
  assert.deepEqual(stats.retainedOver, [{ name: "clientRowPrints", over: 1, cap: 618 }]);
});

test("a map inside its bound reads as holding, and the largest is chosen by bytes rather than by entries", () => {
  const watch = createMemoryWatch({
    retained: () => ({
      many: { bytes: 1024, count: 900, cap: 900 },
      few: { bytes: 40 * MB, count: 2, cap: 4 },
    }),
  });
  const stats = watch.stats();
  assert.deepEqual(stats.retained.many, { bytes: 1024, count: 900, cap: 900, over: 0 }, "900 of 900 is inside the bound");
  assert.equal(stats.retainedLargest.name, "few", "40 MB of two entries outranks 900 tiny ones");
  assert.deepEqual(stats.retainedOver, [], "nothing is over its bound");
});

test("a figure the caller could not measure is a hole in the report, never a zero", () => {
  const watch = createMemoryWatch({
    retained: () => ({
      broken: { bytes: "not a number", count: 5 },
      zero: 0,
      negative: -4,
      unmeasured: { count: 7 },
      good: { bytes: 2048 },
    }),
  });
  const stats = watch.stats();
  assert.deepEqual(Object.keys(stats.retained), ["good"], "only the measured structure is reported");
  assert.deepEqual(stats.retained.good, { bytes: 2048, count: null, cap: null, over: 0 });
  assert.equal(stats.retained.broken, undefined);
  assert.equal(stats.retainedBytes.zero, undefined);
  assert.equal(stats.retainedLargest.bytes, 2048);
});

test("the memory line carries every field process.memoryUsage reports, plus the heaviest heap space", () => {
  const watch = createMemoryWatch({
    thresholdBytes: HIGH_WATER_BYTES,
    memory: () => ({ heapUsed: 2936 * MB, heapTotal: 3070 * MB, rss: 913 * MB, external: 69 * MB, arrayBuffers: 65 * MB }),
    heapSpaces: () => [
      { space_name: "new_space", space_size: 16 * MB },
      { space_name: "large_object_space", space_size: 812 * MB },
    ],
  });
  const line = watch.line();
  assert.match(line, /^memory: rss 913 MB/);
  assert.match(line, /heapUsed 2\.9 GB|heapUsed 2936 MB/);
  assert.match(line, /heapTotal 3\.0 GB|heapTotal 3070 MB/);
  assert.match(line, /external 69\.0 MB/);
  assert.match(line, /arrayBuffers 65\.0 MB/);
  assert.match(line, /largest space large_object_space 812 MB/);
});

test("below the mark stays quiet", () => {
  const lines = [];
  const watch = createMemoryWatch({
    thresholdBytes: HIGH_WATER_BYTES,
    memory: () => ({ heapUsed: HIGH_WATER_BYTES - 1, heapTotal: HIGH_WATER_BYTES, rss: HIGH_WATER_BYTES }),
    warn: (line) => lines.push(line),
  });
  assert.equal(watch.check(), false);
  assert.equal(lines.length, 0);
  assert.equal(watch.stats().warned, false);
  assert.equal(watch.stats().thresholdBytes, HIGH_WATER_BYTES);
});

test("a second crossing after the heap falls back down does not warn again", () => {
  const lines = [];
  let heapUsed = 200;
  const watch = createMemoryWatch({
    thresholdBytes: 100,
    memory: () => ({ heapUsed, heapTotal: 400, rss: 500 }),
    warn: (line) => lines.push(line),
  });
  assert.equal(watch.check(), true);
  heapUsed = 50;
  assert.equal(watch.check(), false);
  heapUsed = 250;
  assert.equal(watch.check(), false);
  assert.equal(lines.length, 1);
});

test("the size formatter reads in one significant unit and never invents a figure", () => {
  assert.equal(formatBytes(48 * 1024), "48 KB");
  assert.equal(formatBytes(2 * MB), "2.0 MB");
  assert.equal(formatBytes(150 * MB), "150 MB");
  assert.equal(formatBytes(1.5 * 1024 ** 3), "1.5 GB");
  assert.equal(formatBytes(900), "900 B");
  assert.equal(formatBytes(null), "unknown");
  assert.equal(formatBytes(-1), "unknown");
});

test("the largest heap space is the figure a warning names, and an empty report is no figure", () => {
  assert.deepEqual(
    largestHeapSpace([
      { space_name: "new_space", space_size: 1 },
      { space_name: "old_space", space_size: 9 },
    ]),
    { name: "old_space", bytes: 9 },
  );
  assert.equal(largestHeapSpace([]), null);
  assert.equal(largestHeapSpace([{ space_name: "broken", space_size: "not a number" }]), null);
});
