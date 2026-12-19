// PER-TURN LATENCY (queue row 1256, the item row 1227's own worker named as still owed).
//
// Row 1227 landed the panel's events-per-second history, which is a FLEET number: it can say the board is quiet and
// cannot say whether one turn is slow between calls, which is what a stalled run looks like from the inside. This file
// pins the two properties the row asks for by name:
//
//   1. A KNOWN CADENCE WITH ONE APPROVAL GAP. The median and the p95 are computed over the gaps the model made and
//      EXCLUDE the gap a person was inside, and that gap is reported under its own name - waiting on an approval,
//      with its own duration and its own count - rather than as thinking time.
//   2. THE WINDOW IS BOUNDED, AND TOO FEW SAMPLES SAYS SO. The ring keeps the newest `TURN_GAP_LIMIT` gaps and drops
//      the oldest, the served window names the stretch it covers, and a job with fewer than `TURN_GAP_MIN_SAMPLES`
//      gaps serves `medianMs: null`, `p95Ms: null` and a sentence naming the count instead of a figure.
//
// The third test drives the SHIPPED panel (`Jobs.consume` and `Jobs.summary`), because the row's requirement is that
// the figures are on "the job record the panel already serves": the module being right is not enough if the event
// sites do not call it. That one cannot use a virtual clock (the panel stamps with Date.now), so it asserts shape and
// ordering - the kind of each gap, which gaps were excluded, and the live park a card reads while it waits.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { isLiveJobStatus } from "../lib/live-status.js";
import {
  TURN_GAP_LIMIT,
  TURN_GAP_MIN_SAMPLES,
  TURN_PARK_LIMIT,
  closePark,
  noteToolCall,
  noteToolResult,
  openPark,
  poolTurnLatency,
  turnGapSamples,
  turnLatencyPayload,
} from "../lib/turn-latency.js";

const SEC = 1000;
const T0 = Date.parse("2026-12-18T09:00:00.000Z");
const at = (seconds) => T0 + seconds * SEC;
const iso = (seconds) => new Date(at(seconds)).toISOString();

// ---- 1. the cadence, with one approval gap that must not become thinking time -----------------------------------

test("a known cadence with one approval gap: the median and p95 exclude it, and it is reported as waiting on an approval", () => {
  const j = {};
  // Four ordinary gaps: 10 s, 12 s, 14 s, 16 s. Each is a result followed by the next call.
  for (const [resultAt, callAt] of [[0, 10], [12, 24], [26, 40], [42, 58]]) {
    noteToolResult(j, at(resultAt));
    noteToolCall(j, at(callAt));
  }
  // THE APPROVAL GAP. A result at 09:01:00, the request 2 s later, the answer window expiring 360 s after the
  // request, and the next call at 424 s: the gap is 364 s and 360 of them are a person's.
  noteToolResult(j, at(60));
  openPark(j, "approval", at(62));
  closePark(j, at(422));
  noteToolCall(j, at(424));

  const payload = turnLatencyPayload(j, { now: at(430) });

  assert.equal(payload.cadence.samples, 4, "four gaps were made by the model; the approval gap is not one of them");
  assert.equal(payload.cadence.medianMs, 13_000, "median of 10, 12, 14, 16 s");
  assert.equal(payload.cadence.p95Ms, 16_000, "the slowest gap the model actually made");
  assert.equal(payload.cadence.maxMs, 16_000);
  assert.equal(payload.cadence.enough, true);
  assert.equal(payload.cadence.note, null, "a cadence with enough samples prints no apology");

  // THE GAP IS NOT SILENTLY DROPPED. It is excluded from the figures AND counted under the name of what held it.
  assert.deepEqual(payload.cadence.excluded, { approval: 1, clarify: 0 });
  assert.equal(payload.waiting.approval.samples, 1);
  assert.equal(payload.waiting.approval.longestMs, 360_000, "six minutes on an approval");
  assert.equal(payload.waiting.approval.totalMs, 360_000);
  assert.equal(payload.waiting.approval.lastMs, 360_000);
  assert.equal(payload.waiting.approval.excludedGaps, 1, "the exclusion and the category are the same fact");
  assert.equal(payload.waiting.clarify.samples, 0, "no question was asked on this turn");

  // THE PROOF THAT THE EXCLUSION MATTERS: with the approval gap in the same list, the p95 would be the wait.
  const withTheGap = [10_000, 12_000, 14_000, 16_000, 364_000];
  const wrong = withTheGap[Math.min(withTheGap.length - 1, Math.ceil(0.95 * withTheGap.length) - 1)];
  assert.equal(wrong, 364_000);
  assert.notEqual(payload.cadence.p95Ms, wrong, "the p95 is the model's tail, never a person's six minutes");

  // THE WINDOW IS NAMED, and it is the whole ring: five gaps, from the first result to the last call.
  assert.deepEqual(payload.window, {
    from: iso(0),
    to: iso(424),
    seconds: 424,
    samples: 5,
  });

  // THE GAP ITSELF, read off the record: under the approval's name, with the parked share kept apart from its span.
  const approvalGap = j.gapRecords.find((g) => g.kind === "approval");
  assert.ok(approvalGap, "the approval gap is on the record");
  assert.equal(approvalGap.ms, 364_000);
  assert.equal(approvalGap.waitMs, 360_000);
  assert.equal(approvalGap.from, iso(60));
  assert.equal(approvalGap.at, iso(424));
});

// ---- 2. the window is bounded, and too few samples says so -------------------------------------------------------

test("the window is bounded, and a job with too few samples says so rather than printing a number", () => {
  const j = {};
  // Two gaps: enough to be a list, not enough to be a distribution.
  noteToolResult(j, at(0));
  noteToolCall(j, at(5));
  noteToolResult(j, at(10));
  noteToolCall(j, at(17));

  const few = turnLatencyPayload(j, { now: at(20) });
  assert.equal(few.cadence.samples, 2);
  assert.equal(few.cadence.enough, false);
  assert.equal(few.cadence.medianMs, null, "the median of two numbers is one of them, so no number is served");
  assert.equal(few.cadence.p95Ms, null);
  assert.equal(few.cadence.maxMs, null);
  assert.equal(few.cadence.note, `2 of ${TURN_GAP_MIN_SAMPLES} samples - no median or p95 yet`);
  assert.ok(few.window, "the two gaps it does have still name their window");
  assert.equal(few.window.samples, 2);

  // FORTY GAPS INTO A RING OF 32: the newest survive, the oldest are dropped, and the figures are the ring's own.
  const ring = {};
  for (let i = 1; i <= 40; i += 1) {
    noteToolResult(ring, at(i * 100));
    noteToolCall(ring, at(i * 100 + i));
  }
  const payload = turnLatencyPayload(ring, { now: at(4100) });
  assert.equal(ring.gapRecords.length, TURN_GAP_LIMIT, "the ring is bounded by count, not by the turn's length");
  assert.deepEqual(
    ring.gapRecords.map((g) => g.ms),
    Array.from({ length: TURN_GAP_LIMIT }, (_, i) => (9 + i) * 1000),
    "the newest 32 gaps, in order: 9 s through 40 s",
  );
  assert.equal(payload.window.samples, 32);
  assert.equal(payload.window.from, iso(900), "the window starts at the first gap the ring still holds");
  assert.equal(payload.window.to, iso(4040), "and ends at the last call the ring still holds");
  assert.equal(payload.cadence.samples, 32);
  assert.equal(payload.cadence.medianMs, 24_500, "the mean of the two middle gaps of 9..40 s");
  assert.equal(payload.cadence.p95Ms, 39_000, "nearest rank: the 31st of 32 sorted gaps");

  // THE PARK LIST IS BOUNDED TOO, so a turn that parks twenty times does not serve twenty records.
  const parked = {};
  for (let i = 0; i < TURN_PARK_LIMIT + 4; i += 1) {
    openPark(parked, "clarify", at(i * 20));
    closePark(parked, at(i * 20 + 5));
  }
  assert.equal(parked.parkWaits.length, TURN_PARK_LIMIT);
  const waited = turnLatencyPayload(parked, { now: at(600) });
  assert.equal(waited.waiting.clarify.samples, TURN_PARK_LIMIT);
  assert.equal(waited.waiting.clarify.longestMs, 5000);
});

// ---- 4. the board's pooled figure: one rule, over the live runs only ---------------------------------------------

test("the header's pool: median and p95 pooled over the LIVE runs' gaps, and a sentence when there is nothing", () => {
  // A gap as the panel records it: the result's instant, the next call's, the interval, the park share and the kind.
  const gapAt = (seconds, ms, kind = "thinking") => ({
    from: iso(seconds),
    at: iso(seconds + ms / 1000),
    ms,
    waitMs: kind === "thinking" ? 0 : ms,
    kind,
  });
  const record = (status, gaps) => ({ id: `job-${status}-${gaps.length}`, status, gapRecords: gaps });

  // NOTHING LIVE: no pool is a sentence, never a blank and never a zero.
  const empty = poolTurnLatency([]);
  assert.equal(empty.samples, 0);
  assert.equal(empty.turns, 0);
  assert.equal(empty.live, 0);
  assert.equal(empty.medianMs, null, "no number at all");
  assert.equal(empty.p95Ms, null);
  assert.equal(empty.enough, false);
  assert.equal(empty.note, "no completed turns in the window yet", "the sentence the header prints when nothing is measurable");

  // A SETTLED TURN IS NOT IN IT: its gaps are history, and the reader is asking about the pace now.
  const settledOnly = poolTurnLatency([record("done", [gapAt(0, 10_000), gapAt(20, 12_000), gapAt(40, 14_000)])]);
  assert.equal(settledOnly.live, 0, "a finished run is not a live one");
  assert.equal(settledOnly.samples, 0, "so its gaps are not pooled");
  assert.equal(settledOnly.medianMs, null);

  // ONE OR TWO GAPS POOLED IS STILL NOT A DISTRIBUTION, even across two runs.
  const thin = poolTurnLatency([record("running", [gapAt(0, 10_000)]), record("running", [gapAt(30, 12_000)])]);
  assert.equal(thin.live, 2);
  assert.equal(thin.turns, 2, "both runs contributed a gap");
  assert.equal(thin.samples, 2);
  assert.equal(thin.medianMs, null, "a median of two numbers is one of them");
  assert.equal(thin.note, `2 of ${TURN_GAP_MIN_SAMPLES} samples - no median or p95 yet`);

  // ENOUGH GAPS ACROSS THREE RUNS, WITH A FOURTH LIVE ONE THAT HAS CLOSED NONE YET:
  // pooled 10, 12, 14, 16, 20, 30, 40 s -> median 16 s, nearest-rank p95 the 7th of 7 = 40 s.
  const live = [
    record("running", [gapAt(0, 16_000), gapAt(20, 10_000), gapAt(40, 12_000), gapAt(60, 14_000)]),
    record("waiting", [gapAt(100, 20_000), gapAt(130, 30_000)]),
    record("starting", [gapAt(200, 40_000)]),
    record("running", []),
    record("done", [gapAt(300, 99_000), gapAt(400, 98_000), gapAt(500, 97_000)]),
  ];
  const pool = poolTurnLatency(live);
  assert.equal(pool.live, 4, "four runs are live; the settled one is not counted");
  assert.equal(pool.turns, 3, "three of them have closed a gap");
  assert.equal(pool.samples, 7);
  assert.equal(pool.medianMs, 16_000);
  assert.equal(pool.p95Ms, 40_000);
  assert.equal(pool.maxMs, 40_000);
  assert.equal(pool.enough, true);
  assert.equal(pool.note, null, "enough samples print no apology");
  assert.ok(!`${pool.medianMs}${pool.p95Ms}`.includes("99"), "the settled run's 99 s gaps never reach the header figure");

  // A PARKED GAP IS NOT THINKING TIME HERE EITHER: the same extraction a card's chip uses.
  const parked = poolTurnLatency([
    record("running", [gapAt(0, 11_000), gapAt(20, 12_000), gapAt(40, 13_000), gapAt(60, 600_000, "approval")]),
  ]);
  assert.equal(parked.samples, 3, "the approval gap is kept out of the pooled cadence");
  assert.equal(parked.medianMs, 12_000);
  assert.equal(parked.p95Ms, 13_000, "a person's ten minutes never becomes the provider's tail");

  // ONE EXTRACTION: the pool's samples are the per-job payload's samples, for the same records.
  for (const rec of live) {
    if (!isLiveJobStatus(rec.status)) continue;
    const mine = turnLatencyPayload(rec).cadence;
    assert.equal(mine.samples, turnGapSamples(rec).length, `the card's count and the pool's extraction disagree for ${rec.id}`);
  }

  // THE RING BOUNDS EACH RUN'S CONTRIBUTION: 40 gaps in, the newest 32 out, per run.
  const deep = { status: "running", gapRecords: Array.from({ length: 40 }, (_, i) => gapAt(i * 10, (i + 1) * 1000)) };
  const bounded = poolTurnLatency([deep]);
  assert.equal(bounded.samples, TURN_GAP_LIMIT, "a long turn cannot swamp the pool with its whole history");
  assert.equal(bounded.maxMs, 40_000, "the newest 32 of 1..40 s");
  assert.equal(bounded.medianMs, 24_500);
});

// ---- 3. the panel's own record: the event sites call it, and the card reads the live park -------------------------

function panel() {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-turn-latency-"));
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json") },
    onEvent: () => {},
    onLog: () => {},
  });
  const j = {
    id: "1256a1b2",
    runId: "run-turn-latency",
    thread: "panel-assistant-3",
    status: "running",
    startedAt: new Date().toISOString(),
    endedAt: null,
    lines: [],
    title: "Per-turn latency",
    worktree: "assistant-cwd",
    assistantId: "assistant-3",
    question: null,
    approval: null,
  };
  jobs.jobs.set(j.id, j);
  return { jobs, j, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("the job record the panel already serves carries the cadence, and a wait reads as waiting, not as slow", async () => {
  const { jobs, j, done } = panel();
  const tick = () => new Promise((resolve) => setTimeout(resolve, 4));
  try {
    // THE ORDERING THIS GATEWAY SENDS (measured on job f0c28764): a result, then `tool.started` and
    // `approval.request` together, then the answer ten minutes later. The wait sits INSIDE the call's own span,
    // where neither a gap nor the gateway's reported duration can see it (that call reported 0 ms), so the park
    // episode is the only thing that can make it sayable.
    jobs.consume(j, { event: "tool.started", tool: "patch", preview: "patch lib/x.js" });
    jobs.consume(j, { event: "tool.completed", tool: "patch", duration: 0.4 });
    await tick();
    jobs.consume(j, { event: "tool.started", tool: "terminal", preview: "npm run land:pr" });
    jobs.consume(j, { event: "approval.request", command: "npm run land:pr", choices: ["once", "deny"] });

    const parked = jobs.summary(j).turnLatency;
    assert.equal(parked.waiting.approval.open, true, "the record says an approval is open right now");
    assert.ok(parked.waiting.approval.openMs >= 0, "and for how long, so the card can say it while it waits");
    assert.equal(parked.pending, null, "the flagged call closed the gap before the park opened");

    // The person answered (or the window expired): the park closes on the panel's own clear of `j.approval`, and the
    // wait becomes a record.
    jobs.consume(j, { event: "approval.responded", choice: "once" });
    const closed = jobs.summary(j).turnLatency;
    assert.equal(closed.waiting.approval.open, false);
    assert.equal(closed.waiting.approval.samples, 1, "the wait is one record under the approval's own name");
    assert.ok(closed.waiting.approval.lastMs >= 0);

    // A SECOND PARK, THIS ONE LANDING IN A GAP: a result, then the approval request before any call, then the answer,
    // then the call. This is the case the exclusion exists for, and the panel must produce it from its own events.
    jobs.consume(j, { event: "tool.started", tool: "terminal", preview: "git status" });
    jobs.consume(j, { event: "tool.completed", tool: "terminal", duration: 0.2 });
    await tick();
    jobs.consume(j, { event: "approval.request", command: "git push", choices: ["once", "deny"] });
    assert.equal(jobs.summary(j).turnLatency.pending?.waiting, "approval", "the open gap is named for the park holding it");
    await tick();
    jobs.consume(j, { event: "approval.responded", choice: "deny" });
    await tick();
    jobs.consume(j, { event: "tool.started", tool: "read_file", preview: "read lib/turn-latency.js" });
    // One more ordinary pair, so the cadence has two samples of its own against the one a person held.
    jobs.consume(j, { event: "tool.completed", tool: "read_file", duration: 0.1 });
    await tick();
    jobs.consume(j, { event: "tool.started", tool: "terminal", preview: "git diff" });

    const record = jobs.summary(j).turnLatency;
    assert.equal(record.waiting.approval.samples, 2, "two waits, both under the approval's name");
    assert.equal(record.cadence.samples, 2, "two gaps were the model's own: patch to terminal, and terminal to read");
    assert.equal(record.cadence.excluded.approval, 1, "the gap a person was inside is kept out of the figures");
    assert.equal(record.window.samples, 3, "and it is still in the window, so the exclusion is visible");
    assert.equal(record.cadence.enough, false, "two samples is not a distribution");
    assert.equal(record.cadence.medianMs, null, "so no median is printed");
    assert.equal(record.cadence.p95Ms, null);
    assert.equal(record.cadence.note, `2 of ${TURN_GAP_MIN_SAMPLES} samples - no median or p95 yet`);
    assert.equal(record.pending, null, "the newest call closed the open gap");
    assert.equal(record.waiting.clarify.samples, 0, "no question was asked on this turn");
  } finally {
    done();
  }
});
