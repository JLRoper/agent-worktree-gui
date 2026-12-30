// THE HOLD FINDER (queue row 1661): a hold is recorded on its own, named from the phase that was open when it began,
// and a 500 ms-or-more hold that nothing explained is a finding rather than a gap. The rules these tests pin, each one
// a way the gate could lie: an unnamed hold must be counted as unnamed (not as a named one), a phase that only TOUCHED
// a hold must not count as an explanation, a hold below the floor must not be recorded at all, and the warning must be
// written once per finding rather than once per sample.
import assert from "node:assert/strict";
import test from "node:test";
import { createHoldFinder } from "../lib/hold-finder.js";

// A phase book with the only method the finder asks for, driven by hand so each case is exact.
function phaseBook(answer) {
  const asked = [];
  return {
    asked,
    window(from, to) {
      asked.push({ from, to });
      return answer;
    },
  };
}

const quiet = () => {};

test("a hold nothing explained is recorded, counted unnamed and warned ONCE as a finding", () => {
  const warnings = [];
  const finder = createHoldFinder({
    phases: phaseBook({ openAtStart: null, covered: false, coverageMs: 0, overlapping: [] }),
    warn: (line) => warnings.push(line),
  });
  const hold = finder.observe({ ms: 8_932, at: 1_000, monoStart: 10, monoEnd: 8_942, activity: "idle", kind: "loop-pause", cpuPct: 89 });
  assert.equal(hold.ms, 8_932);
  assert.equal(hold.phase, null);
  assert.equal(hold.covered, false);
  assert.equal(hold.named, false);
  assert.equal(hold.finding, true);
  assert.match(hold.line, /FINDING/);
  assert.match(hold.line, /no synchronous phase/);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0], hold.line);
  const s = finder.stats();
  assert.equal(s.count, 1);
  assert.equal(s.unnamed, 1);
  assert.equal(s.named, 0);
  assert.equal(s.findings, 1);
  assert.equal(s.maxMs, 8_932);
  assert.equal(s.gate.met, false);
  assert.equal(s.gate.holds, 1);
  assert.equal(s.gate.unnamed, 1);
});

test("a hold a phase covered for at least half of it is named, and is not a finding", () => {
  const warnings = [];
  const finder = createHoldFinder({
    phases: phaseBook({ openAtStart: "snapshot construction", covered: true, coverageMs: 600, overlapping: [{ phase: "snapshot construction", ms: 600, overlapMs: 600 }] }),
    warn: (line) => warnings.push(line),
  });
  const hold = finder.observe({ ms: 600, at: 1_000, monoStart: 0, monoEnd: 600, activity: "build", kind: "loop-pause" });
  assert.equal(hold.phase, "snapshot construction");
  assert.equal(hold.coverageMs, 600);
  assert.equal(hold.coveragePct, 100);
  assert.equal(hold.named, true);
  assert.equal(hold.finding, false);
  assert.equal(warnings.length, 0);
  const s = finder.stats();
  assert.equal(s.named, 1);
  assert.equal(s.unnamed, 0);
  assert.equal(s.byPhase["snapshot construction"].n, 1);
  assert.equal(s.byPhase["snapshot construction"].maxMs, 600);
  assert.equal(s.gate.met, true, "a named hold is what the gate asks for");
});

test("a phase that only TOUCHED a hold does not name it - five milliseconds of four seconds is not an explanation", () => {
  const warnings = [];
  const finder = createHoldFinder({
    phases: phaseBook({ openAtStart: "response JSON.stringify", covered: true, coverageMs: 5, overlapping: [{ phase: "response JSON.stringify", ms: 40, overlapMs: 5 }] }),
    warn: (line) => warnings.push(line),
  });
  const hold = finder.observe({ ms: 4_219, at: 10_000, monoStart: 1_000, monoEnd: 5_219, activity: "idle", kind: "loop-pause" });
  assert.equal(hold.named, false);
  assert.equal(hold.finding, true);
  assert.equal(hold.coveragePct, 0);
  assert.match(hold.line, /response JSON.stringify touched 0% of it/);
  assert.match(hold.line, /FINDING/);
  assert.equal(warnings.length, 1);
  assert.equal(finder.stats().gate.met, false);
});

test("half the hold is the line: 50% names it, 49% does not", () => {
  const atHalf = createHoldFinder({ phases: phaseBook({ openAtStart: "mid", covered: true, coverageMs: 300, overlapping: [] }), warn: quiet });
  const half = atHalf.observe({ ms: 600, at: 1, monoStart: 0, monoEnd: 600 });
  assert.equal(half.named, true);
  const under = createHoldFinder({ phases: phaseBook({ openAtStart: "under", covered: true, coverageMs: 294, overlapping: [] }), warn: quiet });
  const shortBySix = under.observe({ ms: 600, at: 1, monoStart: 0, monoEnd: 600 });
  assert.equal(shortBySix.named, false);
  assert.equal(shortBySix.finding, true);
});

test("a hold under the floor is not recorded, and the floor is the finder's own", () => {
  const finder = createHoldFinder({ phases: phaseBook({ openAtStart: null, covered: false, coverageMs: 0, overlapping: [] }), warn: quiet });
  assert.equal(finder.observe({ ms: 499, at: 1, monoStart: 0, monoEnd: 499 }), null);
  assert.equal(finder.observe({ ms: 500, at: 1, monoStart: 0, monoEnd: 500 }).finding, true);
  const s = finder.stats();
  assert.equal(s.count, 1);
  assert.equal(s.thresholdMs, 500);
  assert.equal(s.findingMs, 500);
});

test("the last named marks before the hold ride with it, newest first", () => {
  const finder = createHoldFinder({
    phases: phaseBook({ openAtStart: null, covered: false, coverageMs: 0, overlapping: [] }),
    marks: { markBefore: () => ({ label: "route GET /api/state", wall: "2026-12-30T19:00:00.000Z", beforeMs: 4 }), marksBefore: (at, limit) => [
      { label: "route GET /api/state", wall: "2026-12-30T19:00:00.000Z", beforeMs: 4 },
      { label: "collision sweep", wall: "2026-12-30T18:59:55.000Z", beforeMs: 5_000 },
    ].slice(0, limit) },
    warn: quiet,
  });
  const hold = finder.observe({ ms: 900, at: 1_000, monoStart: 100, monoEnd: 1_000, activity: "idle" });
  assert.equal(hold.mark.label, "route GET /api/state");
  assert.deepEqual(hold.marks.map((m) => m.label), ["route GET /api/state", "collision sweep"]);
  assert.match(hold.line, /last mark route GET \/api\/state 4ms before/);
  const copy = finder.stats();
  copy.recent[0].marks[0].label = "changed";
  assert.equal(finder.stats().recent[0].marks[0].label, "route GET /api/state");
});

test("the finder asks the phase book for the EXACT hold window, unrounded", () => {
  const book = phaseBook({ openAtStart: null, covered: false, coverageMs: 0, overlapping: [] });
  const finder = createHoldFinder({ phases: book, warn: quiet });
  finder.observe({ ms: 600.4, at: 1_000, monoStart: 100.6, monoEnd: 701, activity: "idle" });
  assert.equal(book.asked.length, 1);
  assert.equal(book.asked[0].from, 100.6);
  assert.equal(book.asked[0].to, 701);
});
