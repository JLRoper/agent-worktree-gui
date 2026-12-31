// THE PANEL'S MEMORY LINE, READ BACK AS A CURVE (queue row 1680).
//
// Four properties, each read from a fixture rather than from a comment:
//
//   the SIZES parse in the five shapes formatBytes() emits, and an unreadable figure is null rather than zero - a hole
//     in a line must stay a hole, because a 0 would be a measurement nobody took;
//   the DATE of a line is the rotated file's stamp minus one hour, including across midnight, so a sample is never an
//     hour late and the 00:00 rotation's 23:xx lines belong to the day before;
//   a BOOT owns the samples after it and no others: a curve stitched across a restart is not a curve, and the fixture
//     holds two boots whose rss would read as a cliff if they were joined;
//   the FIT says what it can: a synthetic ramp comes back at its slope, and a flat series with one spike comes back
//     flat to the Theil-Sen median while the least-squares line the spike bends is reported beside it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { fit, instantFor, parseSize, readSeries, theilSen } from "../tools/measure-heap-curve.mjs";

const MB = 1024 * 1024;
const tmpdir = () => mkdtempSync(path.join(os.tmpdir(), "heap-curve-"));

test("the five size shapes parse, and a figure that is not one is null rather than zero", () => {
  assert.equal(parseSize("1.3 GB"), 1.3 * 1024 * MB);
  assert.equal(parseSize("820 MB"), 820 * MB);
  assert.equal(parseSize("612 KB"), 612 * 1024);
  assert.equal(parseSize("459 KB"), 459 * 1024);
  assert.equal(parseSize("0 B"), 0);
  for (const bad of ["unknown", "", null, undefined, "12 MiB", "MB"]) {
    assert.equal(parseSize(bad), null, `${JSON.stringify(bad)} must be a hole, not a zero`);
  }
});

test("a line's instant is its rotated file's stamp minus one hour, across midnight too", () => {
  const rot = Date.UTC(2026, 11, 31, 10, 0, 0); // the file rotated at 10:00 holds 09:xx
  assert.equal(instantFor(rot, 9, 2, 30), Date.UTC(2026, 11, 31, 9, 2, 30));
  assert.equal(instantFor(rot, 9, 59, 59), Date.UTC(2026, 11, 31, 9, 59, 59));
  const midnight = Date.UTC(2026, 11, 31, 0, 0, 0); // the 00:00 rotation holds 23:xx of the day before
  assert.equal(instantFor(midnight, 23, 3, 35), Date.UTC(2026, 11, 30, 23, 3, 35));
  // a line at the top of the stamp's own hour still lands on the stamp's hour, not a day later
  assert.equal(instantFor(rot, 10, 0, 1), Date.UTC(2026, 11, 31, 10, 0, 1));
});

test("samples belong to the boot after them, so two boots are two curves and never one", () => {
  const dir = tmpdir();
  try {
    const memory = (rss, heap) =>
      `memory: rss ${rss} MB heapUsed ${heap} MB heapTotal 300 MB external 8.0 MB arrayBuffers 2.0 MB largest space old_space 140 MB`;
    // the file rotated at 10:00 holds 09:xx: a boot at 09:01 and three samples
    writeFileSync(
      path.join(dir, "server.out.log.20261231T100000000Z-aaaa"),
      [
        "09:01:00 agent-worktree-gui on http://127.0.0.1:7331",
        `09:02:00 ${memory(900, 300)}`,
        `09:03:00 ${memory(880, 290)}`,
        `09:04:00 ${memory(860, 280)}`,
        "09:04:30 a line that is not a sample",
      ].join("\n"),
      "utf8",
    );
    // the live file holds 10:xx: a restart, and two samples of its own
    writeFileSync(
      path.join(dir, "server.out.log"),
      [
        "10:01:00 agent-worktree-gui on http://127.0.0.1:7331",
        `10:02:00 ${memory(300, 120)}`,
        `10:03:00 ${memory(320, 130)}`,
      ].join("\n"),
      "utf8",
    );
    const { boots, all } = readSeries(dir, Date.UTC(2026, 11, 31, 10, 30, 0));
    assert.equal(all.length, 5);
    assert.equal(boots.length, 2);
    assert.equal(boots[0].samples.length, 3, "the first boot owns the three samples after it");
    assert.equal(boots[1].samples.length, 2, "the restart owns the two that follow it");
    assert.equal(boots[0].samples[0].rss, 900 * MB);
    assert.equal(boots[1].samples[0].rss, 300 * MB);
    assert.equal(boots[0].bootAt, Date.UTC(2026, 11, 31, 9, 1, 0));
    assert.equal(boots[1].bootAt, Date.UTC(2026, 11, 31, 10, 1, 0));
    assert.equal(boots[0].samples[0].space, "old_space");
    assert.equal(boots[0].samples[0].spaceSize, 140 * MB);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a synthetic ramp comes back at its slope, with an interval beside it", () => {
  const start = Date.UTC(2026, 11, 31, 0, 0, 0);
  const samples = [];
  for (let i = 0; i < 60; i += 1) {
    samples.push({ at: start + i * 60_000, rss: (900 + 5 * i) * MB, heapUsed: (300 + 2 * i) * MB });
  }
  const rss = fit(samples, "rss");
  assert.equal(rss.n, 60);
  assert.ok(Math.abs(rss.slope - 300) < 1e-6, `5 MB a minute is 300 MB/h, got ${rss.slope}`);
  assert.ok(rss.ci95 < 1e-6, "a noise-free ramp has no interval width");
  const heap = fit(samples, "heapUsed");
  assert.ok(Math.abs(heap.slope - 120) < 1e-6, `2 MB a minute is 120 MB/h, got ${heap.slope}`);
});

test("one spike bends the least-squares line and does not move the Theil-Sen median", () => {
  const start = Date.UTC(2026, 11, 31, 0, 0, 0);
  const samples = [];
  for (let i = 0; i < 61; i += 1) {
    samples.push({ at: start + i * 60_000, rss: 800 * MB, heapUsed: 250 * MB });
  }
  samples[55].rss = 1400 * MB; // one minute of a landing's tool run, late in the window
  const rss = fit(samples, "rss");
  assert.ok(rss.slope > 40, `the spike drags the least-squares slope off flat, got ${rss.slope.toFixed(1)} MB/h`);
  assert.ok(rss.ci95 > Math.abs(rss.slope), "and the interval is wider than the slope it reports, which is the honest reading");
  assert.ok(Math.abs(theilSen(samples, "rss")) < 1e-9, "the median of pairwise slopes is unmoved by one spike");
  assert.equal(theilSen(samples, "heapUsed"), 0);
});
