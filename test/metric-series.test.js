// THE PANEL'S NUMBERS AS A SERIES (queue row 1690).
//
// Four properties, each read from the files and the process rather than from a comment:
//
//   the format REFUSES what makes a number unusable: no commit, no version, no unit, a host that is neither quiet nor
//     shared, and above all no sample count unless the line says why it cannot state one;
//   the writer APPENDS: three lines for one metric come back oldest to newest, a bad line writes nothing, and a file
//     whose last line lost its newline does not swallow the next object;
//   the READER says a metric nobody wrote has nothing, in words, and prints the why for a line with no count;
//   and the series the repository keeps is itself valid: a file that is committed and unreadable would be a rumour
//     with a timestamp that every future run trusts.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  SERIES_DEFAULT,
  appendMeasurement,
  formatSeries,
  loadSeries,
  makeLine,
  seriesFor,
  validateLine,
} from "../tools/metric-series.mjs";

const TOOL = fileURLToPath(new URL("../tools/metric-series.mjs", import.meta.url));
const REPO_SERIES = fileURLToPath(new URL("../docs/metrics/panel-series.jsonl", import.meta.url));

const tmpdir = () => mkdtempSync(path.join(os.tmpdir(), "metric-series-"));

const line = (over = {}) =>
  makeLine({
    at: "2026-12-31T06:45:00.000Z",
    commit: "090d0932a1b2c3d4e5f60718293a4b5c6d7e8f90",
    version: "3.85.9",
    metric: "snapshot.build.p50",
    value: 56,
    unit: "ms",
    samples: 50,
    host: "quiet",
    tool: "node tools/measure-snapshot-phases.mjs --base http://127.0.0.1:7396 --seconds 45",
    reconstructed: false,
    ...over,
  });

test("a complete measured line is accepted", () => {
  assert.deepEqual(validateLine(line()), []);
});

test("a line with no sample count is refused unless it says why", () => {
  const without = validateLine(line({ samples: null }));
  assert.equal(without.length, 1);
  assert.match(without[0], /^samples: missing/);
  assert.match(without[0], /rumour with a timestamp/);

  const withWhy = validateLine(line({ samples: null, samplesWhy: "one read of the live panel, not a series" }));
  assert.deepEqual(withWhy, []);

  const whyOnACount = validateLine(line({ samples: 12, samplesWhy: "a reason that describes nothing" }));
  assert.ok(whyOnACount.some((p) => /^samplesWhy: .*is set on a line that has a sample count/.test(p)), whyOnACount.join("\n"));
});

test("the host has to be quiet or shared, and the rest of the shape is enforced by name", () => {
  const bad = validateLine(
    line({ host: "busy", commit: "HEAD", version: "latest", metric: "Snapshot Build", unit: "", value: "56", tool: "" }),
  );
  for (const field of ["host:", "commit:", "version:", "metric:", "unit:", "value:", "tool:"]) {
    assert.ok(bad.some((p) => p.startsWith(field)), `no refusal named ${field}: ${bad.join(" / ")}`);
  }
  const badAt = validateLine(line({ at: "2026-12-30" }));
  assert.equal(badAt.length, 1);
  assert.match(badAt[0], /^at: "2026-12-30" is not an ISO 8601 UTC timestamp/);
});

test("a reconstructed line names the page it came from, and a measured line names none", () => {
  const missing = validateLine(line({ reconstructed: true }));
  assert.ok(missing.some((p) => /^source: missing/.test(p)), missing.join("\n"));

  const wrong = validateLine(line({ reconstructed: true, source: "docs/reports/the-report.txt" }));
  assert.ok(wrong.some((p) => /^source: .*does not begin with the \.html page/.test(p)), wrong.join("\n"));

  const ok = validateLine(
    line({ reconstructed: true, source: "docs/reports/todos-pass-yields-3.77.5-2026-12-30.html - the branch arm of the two arms" }),
  );
  assert.deepEqual(ok, []);

  const measuredWithSource = validateLine(line({ source: "docs/reports/x.html" }));
  assert.ok(measuredWithSource.some((p) => /^source: .*not reconstructed/.test(p)), measuredWithSource.join("\n"));
});

test("three appends for one metric read back oldest to newest, whatever order they landed in", () => {
  const dir = tmpdir();
  try {
    const file = path.join(dir, "series.jsonl");
    // Written newest first on purpose: the reader orders by the line's own clock, not by where an append happened to land.
    for (const [at, value] of [
      ["2026-12-31T06:47:00.000Z", 61],
      ["2026-12-31T06:45:00.000Z", 56],
      ["2026-12-31T06:46:00.000Z", 58],
    ]) {
      const out = appendMeasurement(file, line({ at, value }));
      assert.ok(out.ok, out.problems.join("; "));
    }
    const loaded = loadSeries(file);
    assert.deepEqual(loaded.problems, []);
    const series = seriesFor(loaded.entries, "snapshot.build.p50");
    assert.deepEqual(series.entries.map((e) => e.line.value), [56, 58, 61]);
    assert.equal(series.unit, "ms");

    const printed = formatSeries("snapshot.build.p50", series, { file, last: 2 });
    assert.deepEqual(printed.problems, []);
    const table = printed.text.split("\n").filter((l) => /^\s{2}2026-12-31T06:4\d/.test(l));
    assert.deepEqual(
      table.slice(0, 3).map((l) => l.trim().slice(0, 24)),
      ["2026-12-31T06:45:00.000Z", "2026-12-31T06:46:00.000Z", "2026-12-31T06:47:00.000Z"],
    );
    assert.match(printed.text, /last 2 \(oldest first\)/);
    const tail = printed.text.split("last 2 (oldest first)")[1].trim().split("\n");
    assert.equal(tail.length, 2, `the tail should hold the last two lines only: ${tail.join(" | ")}`);
    assert.match(tail[1], /61 ms/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a refused line writes nothing, and a file without a final newline is repaired before the append", () => {
  const dir = tmpdir();
  try {
    const file = path.join(dir, "series.jsonl");
    const refused = appendMeasurement(file, line({ samples: null }));
    assert.equal(refused.ok, false);
    assert.match(refused.problems[0], /^samples: missing/);
    assert.equal(loadSeries(file).entries.length, 0);

    writeFileSync(file, `${JSON.stringify(line())}`);
    const second = appendMeasurement(file, line({ at: "2026-12-31T06:46:00.000Z", value: 44 }));
    assert.ok(second.ok, second.problems.join("; "));
    const loaded = loadSeries(file);
    assert.deepEqual(loaded.problems, []);
    assert.equal(loaded.entries.length, 2, "the append must not be glued onto the line before it");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unreadable line refuses the read by its number instead of being skipped", () => {
  const dir = tmpdir();
  try {
    const file = path.join(dir, "series.jsonl");
    writeFileSync(file, `${JSON.stringify(line())}\n{ this is not json\n\n${JSON.stringify(line({ value: 9 }))}\n`);
    const loaded = loadSeries(file);
    assert.equal(loaded.entries.length, 2);
    assert.deepEqual(loaded.problems, [{ line: 2, why: "is not JSON" }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a metric nobody wrote says so plainly, and the why of a missing count is printed", () => {
  const dir = tmpdir();
  try {
    const file = path.join(dir, "series.jsonl");
    appendMeasurement(file, line({ samples: null, samplesWhy: "the page prints p95 and not the request count" }));
    const loaded = loadSeries(file);

    const empty = formatSeries("snapshot.core.p95", seriesFor(loaded.entries, "snapshot.core.p95"), { file });
    assert.match(empty.text, /metric "snapshot\.core\.p95" has no lines in /);
    assert.match(empty.text, /nothing has been recorded for it yet/);

    const one = formatSeries("snapshot.build.p50", seriesFor(loaded.entries, "snapshot.build.p50"), { file });
    assert.match(one.text, /no sample count, and the why each line gives:/);
    assert.match(one.text, /the page prints p95 and not the request count/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one metric written in two units is refused rather than printed", () => {
  const dir = tmpdir();
  try {
    const file = path.join(dir, "series.jsonl");
    appendMeasurement(file, line({ unit: "ms" }));
    appendMeasurement(file, line({ unit: "bytes", value: 1024 }));
    const loaded = loadSeries(file);
    const series = seriesFor(loaded.entries, "snapshot.build.p50");
    assert.equal(series.problems.length, 1);
    assert.match(series.problems[0], /ms and bytes/);
    assert.match(formatSeries("snapshot.build.p50", series, { file }).text, /one metric is one unit/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI reads oldest first, names a metric nobody wrote, lists the file, and refuses a bad append", () => {
  const dir = tmpdir();
  try {
    const file = path.join(dir, "series.jsonl");
    appendMeasurement(file, line({ at: "2026-12-31T06:45:00.000Z", value: 56 }));
    appendMeasurement(file, line({ at: "2026-12-31T06:46:00.000Z", value: 61 }));

    const read = spawnSync(process.execPath, [TOOL, "--metric", "snapshot.build.p50", "--file", file], { encoding: "utf8" });
    assert.equal(read.status, 0, read.stderr);
    assert.ok(read.stdout.indexOf(" 56 ") < read.stdout.indexOf(" 61 "), read.stdout);

    const nothing = spawnSync(process.execPath, [TOOL, "--metric", "loop.max", "--file", file], { encoding: "utf8" });
    assert.equal(nothing.status, 0, nothing.stderr);
    assert.match(nothing.stdout, /metric "loop\.max" has no lines/);
    assert.match(nothing.stdout, /nothing has been recorded for it yet/);

    const listed = spawnSync(process.execPath, [TOOL, "--list", "--file", file], { encoding: "utf8" });
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, /1 metric in /);
    assert.match(listed.stdout, /snapshot\.build\.p50 +2 lines +newest 61 ms/);

    const bad = spawnSync(process.execPath, [TOOL, "--append", JSON.stringify(line({ samples: null })), "--file", file], {
      encoding: "utf8",
    });
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /refused, nothing written/);
    assert.match(bad.stdout, /samples: missing/);
    assert.equal(loadSeries(file).entries.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the series this repository keeps is valid, and every reconstructed line names its page", () => {
  const loaded = loadSeries(REPO_SERIES);
  assert.deepEqual(loaded.problems, [], "docs/metrics/panel-series.jsonl must read clean");
  assert.ok(loaded.entries.length >= 2, "the series starts from the numbers the report pages already established");

  const reconstructed = loaded.entries.filter((e) => e.line.reconstructed);
  assert.ok(reconstructed.length >= 2, "at least two lines are backfilled from a report page");
  for (const e of reconstructed) {
    assert.match(e.line.source, /^docs\/reports\/\S+\.html(?: |$)/, `line ${e.index} does not name its page: ${e.line.source}`);
  }
  for (const e of loaded.entries) {
    assert.match(e.line.metric, /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/, `line ${e.index} metric ${e.line.metric}`);
    assert.ok(e.line.samples != null || e.line.samplesWhy, `line ${e.index} has no count and no why`);
  }
  assert.equal(path.resolve(SERIES_DEFAULT), path.resolve(REPO_SERIES), "the reader's default is the file the repo keeps");
  assert.ok(readFileSync(REPO_SERIES, "utf8").endsWith("\n"), "the series ends with a newline so the next append is one line");
});
