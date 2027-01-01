// THE HOLD FINDER (queue row 1661): a hold is recorded on its own, named from the phase that was open when it began,
// and a 500 ms-or-more hold that nothing explained is a finding rather than a gap. The rules these tests pin, each one
// a way the gate could lie: an unnamed hold must be counted as unnamed (not as a named one), a phase that only TOUCHED
// a hold must not count as an explanation, a hold below the floor must not be recorded at all, and the warning must be
// written once per finding rather than once per sample.
//
// THE MAP COVERS ITS POPULATION (queue row 1845): the phase map used to be written only for the holds a phase had
// named, so 169 of 173 holds were in no bucket at all and the summary read as complete. The tests at the bottom pin
// the repair: every hold lands in exactly one bucket, a hold the phase could not name is named by the function its
// stack was in, a hold with no stack is COUNTED as unattributed instead of vanishing, and the sum of the buckets is
// the hold count - which is the assertion that would have failed on the old shape.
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

// A STACK ANSWER HELD OPEN (queue row 1845): the finder places a hold before its stack arrives, so the only way to
// see the before and the after of a bucket is to hold the sampler's promise and resolve it by hand.
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// One turn of the event loop is enough for the finder's own `then`/`catch` to have run, whatever the answer was.
const settled = () => new Promise((resolve) => setImmediate(resolve));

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

// THE COVERAGE TESTS (queue row 1845). The defect they pin is not a wrong number: it is a map that read as the whole
// answer while holding 4 of 173 holds. So each one asks whether a hold that no phase named is still IN the map.

test("the unattributed bucket exists before any hold arrives, and a hold with no stack is counted in it (row 1845)", () => {
  const finder = createHoldFinder({ phases: phaseBook({ openAtStart: null, covered: false, coverageMs: 0, overlapping: [] }), warn: quiet });
  const fresh = finder.stats();
  assert.equal(fresh.count, 0);
  assert.deepEqual(fresh.byPhase["(unattributed)"], { n: 0, maxMs: 0, source: "none" }, "the bucket is present at nought, not absent");
  assert.deepEqual(fresh.byPhase["(stack pending)"], { n: 0, maxMs: 0, source: "pending" });
  assert.equal(fresh.coverage.complete, true, "an empty population is covered by an empty map");

  const first = finder.observe({ ms: 900, at: 1_000, monoStart: 0, monoEnd: 900 });
  const second = finder.observe({ ms: 1_200, at: 2_000, monoStart: 1_000, monoEnd: 2_200 });
  assert.equal(first.bucket, "(unattributed)");
  assert.equal(second.bucket, "(unattributed)");
  const s = finder.stats();
  assert.equal(s.byPhase["(unattributed)"].n, 2, "both holds are counted rather than vanishing");
  assert.equal(s.byPhase["(unattributed)"].maxMs, 1_200);
  assert.equal(s.coverage.unattributed, 2);
  assert.equal(s.coverage.sum, 2);
  assert.equal(s.coverage.complete, true);
  assert.equal(s.named, 0, "and the gate still reads them as unnamed: a bucket is not an explanation");
  assert.equal(s.gate.met, false);
});

test("a hold with a stack and no name lands in that frame's bucket, which reads 0 before the answer and 1 after (row 1845)", async () => {
  const answer = deferred();
  const finder = createHoldFinder({ phases: phaseBook({ openAtStart: null, covered: false, coverageMs: 0, overlapping: [] }), warn: quiet });
  const hold = finder.observe({ ms: 710, at: 1_000, monoStart: 1_000, monoEnd: 1_710, kind: "loop-pause", frames: answer.promise });
  assert.equal(hold.named, false, "no phase named it, which is the whole case");
  const before = finder.stats();
  assert.equal(before.byPhase["sendJson (lib/http/respond.js)"], undefined, "before the answer there is no such bucket");
  assert.equal(before.byPhase["(stack pending)"].n, 1, "and the hold is in the bucket that says so");
  assert.equal(before.coverage.byStack, 0);

  answer.resolve({
    frames: ["sendJson (lib/http/respond.js:69)", "handleState (routes/state.js:120)"],
    chains: [{ frames: ["sendJson (lib/http/respond.js:69)", "handleState (routes/state.js:120)"], samples: 48 }],
    samples: 48,
    window: { windowMs: 700, samples: 48 },
  });
  await settled();

  const after = finder.stats();
  assert.equal(after.byPhase["sendJson (lib/http/respond.js)"].n, 1, "the bucket was 0 before the answer and holds this one hold after it");
  assert.equal(after.byPhase["sendJson (lib/http/respond.js)"].maxMs, 710);
  assert.equal(after.byPhase["sendJson (lib/http/respond.js)"].source, "stack", "a frame's name is not a phase's");
  assert.equal(after.byPhase["(stack pending)"].n, 0, "pending gave the hold up rather than keeping a second copy of it");
  assert.equal(hold.bucket, "sendJson (lib/http/respond.js)");
  assert.equal(after.coverage.byStack, 1);
  assert.equal(after.coverage.pending, 0);
  assert.equal(after.coverage.sum, 1, "one hold, in one bucket, after the move");

  // THE LINE NUMBER IS NOT PART OF THE NAME: the same function caught at a different statement is the same answer to
  // "where does the time go", and a second hold there takes the bucket from 1 to 2 rather than opening a new one.
  const second = deferred();
  finder.observe({ ms: 900, at: 2_000, monoStart: 2_000, monoEnd: 2_900, kind: "loop-pause", frames: second.promise });
  second.resolve({ frames: ["sendJson (lib/http/respond.js:140)"], chains: [{ frames: ["sendJson (lib/http/respond.js:140)"], samples: 6 }], samples: 6 });
  await settled();
  const grown = finder.stats();
  assert.equal(grown.byPhase["sendJson (lib/http/respond.js)"].n, 2, "the bucket went 0, 1, 2 - the move counted once each time");
  assert.equal(grown.byPhase["sendJson (lib/http/respond.js)"].maxMs, 900);
  assert.equal(grown.coverage.sum, 2);
});

test("a pending hold whose stack fails or names nothing is unattributed rather than lost (row 1845)", async () => {
  const finder = createHoldFinder({ warn: quiet });
  finder.observe({ ms: 600, at: 1_000, monoStart: 0, monoEnd: 600, frames: Promise.reject(new Error("the profiler went away")) });
  finder.observe({ ms: 600, at: 2_000, monoStart: 1_000, monoEnd: 1_600, frames: Promise.resolve({ frames: [], chains: [], samples: 20, idle: 20 }) });
  finder.observe({ ms: 600, at: 3_000, monoStart: 2_000, monoEnd: 2_600, frames: Promise.resolve({ frames: [], chains: [{ frames: [], samples: 3 }], samples: 3, idle: 3 }) });
  await settled();
  const s = finder.stats();
  assert.equal(s.byPhase["(stack pending)"].n, 0, "no answer left a hold waiting");
  assert.equal(s.byPhase["(unattributed)"].n, 3, "all three are counted, including the two that asked and got nothing");
  assert.equal(s.coverage.sum, 3);
  assert.equal(s.coverage.complete, true);
  assert.equal(s.stacked, 1, "one answer had the profiler's shape; none of the three named a frame");
  assert.equal(s.coverage.byStack, 0, "so no hold was named by a stack, and the map says so");
});

test("the sum of the buckets is the hold count: every hold the map records is in exactly one bucket (row 1845)", async () => {
  const named = { openAtStart: "snapshot construction", covered: true, coverageMs: 800, overlapping: [{ phase: "snapshot construction", ms: 800, overlapMs: 800 }] };
  const none = { openAtStart: null, covered: false, coverageMs: 0, overlapping: [] };
  const finder = createHoldFinder({ phases: { window: (from) => (from === 100_000 ? named : none) }, warn: quiet });

  // 1. NAMED by a phase, and its stack answers afterwards: the phase is the strong claim, so the answer must not move
  //    it into a second bucket.
  const answerForNamed = deferred();
  finder.observe({ ms: 800, at: 1_000, monoStart: 100_000, monoEnd: 100_800, frames: answerForNamed.promise });
  // 2. Not named, with the stack already in hand: a frame's bucket.
  finder.observe({
    ms: 600,
    at: 2_000,
    monoStart: 200_000,
    monoEnd: 200_600,
    stack: { frames: ["buildBoard (lib/board/snapshot.js:40)"], chains: [{ frames: ["buildBoard (lib/board/snapshot.js:40)"], samples: 12 }], samples: 12 },
  });
  // 3. Not named, a stack asked for that has not answered: pending, not absent.
  const never = deferred();
  finder.observe({ ms: 700, at: 3_000, monoStart: 300_000, monoEnd: 300_700, frames: never.promise });
  // 4. Not named, a stack asked for that fails: unattributed.
  finder.observe({ ms: 900, at: 4_000, monoStart: 400_000, monoEnd: 400_900, frames: Promise.reject(new Error("the profiler went away")) });
  // 5. Not named, no stack at all: unattributed.
  finder.observe({ ms: 1_100, at: 5_000, monoStart: 500_000, monoEnd: 501_100 });

  answerForNamed.resolve({
    frames: ["writeJson (lib/http/respond.js:12)", "handleState (routes/state.js:120)"],
    chains: [{ frames: ["writeJson (lib/http/respond.js:12)"], samples: 30 }],
    samples: 30,
  });
  await settled();

  const s = finder.stats();
  assert.equal(s.count, 5);
  const sum = Object.values(s.byPhase).reduce((n, entry) => n + entry.n, 0);
  assert.equal(sum, s.count, "the map is the population, not a sample of it");
  assert.equal(s.coverage.sum, sum, "the payload's own sum agrees with the map it reports");
  assert.equal(s.coverage.holds, s.count);
  assert.equal(s.coverage.complete, true);
  assert.deepEqual(
    { phase: s.coverage.byPhase, stack: s.coverage.byStack, unattributed: s.coverage.unattributed, pending: s.coverage.pending },
    { phase: 1, stack: 1, unattributed: 2, pending: 1 },
    "one named by its phase, one named by its stack, one still waiting, two with nothing",
  );
  assert.equal(s.byPhase["snapshot construction"].n, 1);
  assert.equal(s.byPhase["buildBoard (lib/board/snapshot.js)"].n, 1);
  assert.equal(s.byPhase["(stack pending)"].n, 1);
  assert.equal(s.byPhase["(unattributed)"].n, 2);
  assert.equal(s.byPhase["writeJson (lib/http/respond.js)"], undefined, "the named hold's stack did not put it in a second bucket");
  assert.equal(s.named, 1, "named, the gate and unnamed keep their phase-only meaning");
  assert.equal(s.unnamed, 4);
  assert.equal(s.stacked, 2, "two answers arrived; one of them named a hold the phase could not");
});
