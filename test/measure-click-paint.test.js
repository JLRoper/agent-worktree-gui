// tools/measure-click-paint.mjs, and the two numbers a wave's exit gate is judged on (queue rows 1723 and 1758).
//
// WHY IF THIS FILE EXISTS. W17's exit gate is now `node tools/measure-click-paint.mjs --gate`, so its exit code is the whole
// contract: a wrong 0 closes a wave on a press nobody measured, and a wrong 2 refuses one that is fine. The parts that can
// be pinned without a browser or the reader's panel are pinned here, each against a stated input rather than a hope that the
// host is quiet tonight:
//
//   * the percentile is the nearest rank, so "p95" means "at most one sample in twenty is worse" and a one-sample series
//     is never quoted as a p95;
//   * the gate is met at or under its budget, NOT met over it, and REFUSED (2) on too few samples, on a fifth of presses
//     that never landed, or when the arm could not run at all - three different answers, never one green;
//   * the log count reads the panel's `HH:MM:SS` line on the day its file belongs to, counts only the log's own message,
//     counts the 3.88.0 wait line beside it, refuses a backwards window, and refuses a file that does not span the window;
//   * a rotation that opened at midnight holds the previous day's last hour, and the day is taken from the file's name
//     rather than assumed to be today;
//   * the tool itself refuses `--gate --only scan` with exit 2 and says why, because a gate that judges a log count is not
//     judging a click.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ROOT } from "../tools/panel-testkit.mjs";
import {
  SCAN_MESSAGE,
  SCAN_WAIT_MESSAGE,
  clockLabel,
  countWindow,
  gateAnswer,
  logDayStart,
  parseStamp,
  percentile,
  readScanMisses,
  recentLogs,
  secondsOf,
  summarize,
} from "../tools/measure-click-paint.mjs";

const TOOL = path.join(ROOT, "tools", "measure-click-paint.mjs");
const HOUR = 3600 * 1000;

test("the percentile is the nearest rank, and one sample is not a p95", () => {
  assert.equal(percentile([5], 95), 5);
  assert.equal(percentile([], 95), null);
  assert.equal(percentile([10, 20, 30, 40, 50], 50), 30);
  // 20 samples: the 19th smallest, i.e. at most one sample above it.
  const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.equal(percentile(twenty, 95), 19);
  assert.equal(percentile(twenty, 100), 20);
  // Junk is dropped rather than counted as zero: a press that produced no number is not a fast press.
  assert.equal(percentile([30, null, "40", Number.NaN, 50], 100), 50);
});

test("the summary carries the sample count a p95 has to be read with", () => {
  const s = summarize([10, 20, 30, 40]);
  assert.deepEqual(s, { n: 4, p50: 20, p95: 40, min: 10, max: 40, mean: 25 });
  assert.deepEqual(summarize([]), { n: 0, p50: null, p95: null, min: null, max: null, mean: null });
});

test("the gate is met under its budget, not met over it, and refused when it cannot measure", () => {
  const warm = (n, ms) => Array.from({ length: n }, () => ms);
  const met = gateAnswer({ warm: warm(24, 40), budgetMs: 100, minSamples: 20 });
  assert.equal(met.code, 0);
  assert.equal(met.met, true);
  assert.match(met.why, /p95 40 ms over 24 press/);

  const late = gateAnswer({ warm: warm(24, 140), budgetMs: 100, minSamples: 20 });
  assert.equal(late.code, 1);
  assert.equal(late.met, false);
  assert.match(late.why, /over the 100 ms budget/);

  const thin = gateAnswer({ warm: warm(3, 10), budgetMs: 100, minSamples: 20 });
  assert.equal(thin.code, 2);
  assert.match(thin.why, /3 warm sample\(s\), and the gate needs 20/);

  // A press that never landed is not a fast press: a fifth of the attempts with no change refuses the series that did land.
  const misses = gateAnswer({ warm: warm(20, 10), budgetMs: 100, minSamples: 20, attempted: 30, missed: 10 });
  assert.equal(misses.code, 2);
  assert.match(misses.why, /10 of 30 presses never produced a change/);

  // Just under a fifth is allowed, and is still judged on the p95: a page with one stubborn control is not unmeasurable.
  const oneMiss = gateAnswer({ warm: warm(20, 10), budgetMs: 100, minSamples: 20, attempted: 21, missed: 1 });
  assert.equal(oneMiss.code, 0);

  const refused = gateAnswer({ warm: warm(30, 5), budgetMs: 100, minSamples: 20, refusedWhy: "playwright is not installed" });
  assert.equal(refused.code, 2);
  assert.match(refused.why, /playwright is not installed/);
});

test("a stamp is the panel's own HH:MM:SS, and the clock label round trips it", () => {
  assert.equal(parseStamp("09:42:00"), 34920);
  assert.equal(clockLabel(34920), "09:42:00");
  assert.equal(parseStamp("24:00:00"), 24 * 3600);
  assert.equal(parseStamp("nope"), null);
  assert.equal(parseStamp(""), null);
  const d = new Date(Date.UTC(2026, 11, 31, 9, 42, 0));
  assert.equal(secondsOf(d), 34920);
});

test("only the log's own message is counted, on the day its file belongs to", () => {
  const day = Date.UTC(2026, 11, 31);
  const text = [
    "09:10:00 warn loop hold 700ms - FINDING",
    `09:10:01 ${SCAN_MESSAGE} - serving the last good bundle`,
    "a reader's sentence that quotes the static bundle scan did not answer within 1200 ms - serving the last good bundle",
    `09:20:00 ${SCAN_MESSAGE} - serving the last good bundle`,
    `09:15:00 ${SCAN_WAIT_MESSAGE} while the panel's loop was held 900 ms - waiting 1150 ms more for it rather than serving the last good bundle`,
  ].join("\n");
  const misses = readScanMisses(text, SCAN_MESSAGE, day);
  assert.equal(misses.length, 2, "the quoted sentence has no stamp and is not a miss");
  assert.deepEqual(misses.map((m) => m.clock), ["09:10:01", "09:20:00"]);
  assert.equal(misses[0].atMs, day + (9 * 3600 + 10 * 60 + 1) * 1000);
  const waits = readScanMisses(text, SCAN_WAIT_MESSAGE, day);
  assert.equal(waits.length, 1, "the 3.88.0 wait line is a second count, not the same one");
});

test("a window counts both bounds and refuses to run backwards", () => {
  const day = Date.UTC(2026, 11, 31);
  const misses = readScanMisses(`09:10:01 ${SCAN_MESSAGE}\n09:30:00 ${SCAN_MESSAGE}\n09:40:00 ${SCAN_MESSAGE}`, SCAN_MESSAGE, day);
  const inside = countWindow(misses, day + 9 * HOUR, day + 9.5 * HOUR);
  assert.equal(inside.count, 2);
  assert.deepEqual(inside.at, ["09:10:01", "09:30:00"]);
  assert.equal(inside.minutes, 30);
  assert.equal(countWindow(misses, day + 10 * HOUR, day + 9 * HOUR).count, null);
});

test("the day of a log file comes from its name, and a midnight rotation belongs to yesterday", () => {
  const nowMs = Date.UTC(2026, 11, 31, 10, 5, 0);
  assert.equal(logDayStart(path.join("x", "server.out.log"), { nowMs }), Date.UTC(2026, 11, 31));
  // A rotation that opened at 09:00 holds 08:xx, which is still this day.
  assert.equal(logDayStart(path.join("x", "server.out.log.20261231T090000461Z-f3474806"), { firstAt: 8 * 3600, nowMs }), Date.UTC(2026, 11, 31));
  // A rotation that opened at 00:00 holds yesterday's 23:xx.
  assert.equal(logDayStart(path.join("x", "server.out.log.20261231T000000330Z-921efa0e"), { firstAt: 23 * 3600, nowMs }), Date.UTC(2026, 11, 30));
});

test("the default log set is chosen by the name's opening time, not by mtime", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mcp-logs-"));
  const now = Date.UTC(2026, 11, 31, 10, 5, 0);
  const names = [
    "server.out.log",
    "server.out.log.20261231T090000461Z-aaaa",
    "server.out.log.20261231T100000741Z-bbbb",
    "server.out.log.20261230T220000583Z-cccc",
    "server.out.log.notarotation",
  ];
  for (const n of names) writeFileSync(path.join(dir, n), "x\n");
  const picked = recentLogs(dir, 3, now).map((f) => path.basename(f));
  assert.deepEqual(picked, ["server.out.log.20261231T090000461Z-aaaa", "server.out.log.20261231T100000741Z-bbbb", "server.out.log"]);
  assert.ok(!picked.includes("server.out.log.20261230T220000583Z-cccc"), "a rotation opened 12 hours ago is not in the default set");
  assert.ok(!picked.includes("server.out.log.notarotation"), "a name with no opening time is not guessed at");
});

test("the tool refuses --gate on a log-only run with exit 2, and still counts the window it was given", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mcp-run-"));
  const log = path.join(dir, "panel.log");
  writeFileSync(
    log,
    [
      "09:00:30 projects: 3 (probed 0 new, reused 3) | discovery 12ms",
      `09:10:01 ${SCAN_MESSAGE} - serving the last good bundle`,
      `09:20:00 ${SCAN_MESSAGE} - serving the last good bundle`,
      `09:15:00 ${SCAN_WAIT_MESSAGE} while the panel's loop was held 900 ms - waiting 1150 ms more for it`,
    ].join("\n") + "\n",
    "utf8",
  );
  const res = spawnSync(process.execPath, [TOOL, "--only", "scan", "--gate", "--log", log, "--scan-window", "09:00-09:30", "--base", "http://127.0.0.1:1"], {
    encoding: "utf8",
    timeout: 60000,
    windowsHide: true,
  });
  assert.equal(res.status, 2, `a log-only run must not answer the gate; stdout was:\n${res.stdout}`);
  assert.match(res.stderr + res.stdout, /the gate needs the press arm/);
  assert.match(res.stdout, /2 "did not answer" line\(s\) in 30 min/);
  assert.match(res.stdout, /1 wait line\(s\)/);
});
