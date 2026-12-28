// THE BOARD SAYS WHEN THE HOST SLEPT (queue row 1570).
//
// Measured 2026-12-28: the board was dark from 08:18:42Z to 13:01:08Z. The panel's own loop-lag sampler wrote
// `event loop pause classified system-sleep: wall 16820665ms, monotonic 16820812ms, uptime 66379s, cpu 0%,
// activity idle` at 13:00:58 and EVERY RULE WAS SILENT - no wake, no card, no notice - so the darkness was found by
// a person. Row 1569 fixed the other half (a tool call in flight is its own clock, lib/stale-record.js); this is the
// panel itself not running, which no rule could report because every rule is evaluated BY the loop that stopped.
//
// This file proves the chain end to end with the REAL classifier and the REAL wake path: a `createLoopLag` rig with
// a virtual clock (the technique test/loop-lag-clock.test.js uses) hands its verdict to `noteHostSleep`, exactly as
// server.js's `onPause` does, and what comes out is a `sleepgap` card plus a wake through `say`.
//
// Three proofs the row asks for, and the negatives that keep the rule honest:
//   1. a planted suspend of the measured length (4h 40m) produces the wake, naming that duration in wall AND
//      monotonic terms, the zero CPU, the idle breadcrumb and what did not run across it;
//   2. an ordinary pass produces nothing at all;
//   3. a suspend shorter than the threshold produces nothing at all (while the classifier still labels it a sleep).
//   ... and a clock jump, a held loop and a descheduled process are NOT host sleeps, however long they are.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { createLoopLag } from "../lib/loop-lag.js";
import { RULE_DEFS, SLEEP_GAP_WAKE_MS, SWEEP_WAKE_RULES } from "../lib/assistant/config.js";
import { SLEEP_GAP_RULE, bindSleepGapWake, noteHostSleep, raiseSleepGapWake, sleepGapOf } from "../lib/assistant/wakes.js";

const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));

// The measured gap of 2026-12-28, in the sampler's own milliseconds. `minutes()` reads it as 4h 40m.
const MEASURED_GAP_MS = 16_820_665;

// A board the size of a real one: one running run (the gap must name what went unread), one done run (which must not
// be counted), and one watch whose deadline falls inside the gap.
const RUNNING = { id: "job-run-1", thread: "wtgui-sleep-aaa111", status: "running", label: "worker one", startedAt: new Date(Date.now() - 60_000).toISOString(), lines: [] };
const DONE = { id: "job-done-1", thread: "wtgui-sleep-bbb222", status: "done", label: "worker two", startedAt: new Date(Date.now() - 3_600_000).toISOString(), lines: [] };

async function board(t, { maxWakesPerHour = 6 } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-sleep-gap-"));
  const said = [];
  const rows = [{ ...RUNNING }, { ...DONE }];
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      assistantFile: path.join(dir, "assistant.json"),
      charterFile: path.join(dir, "assistant-charter.md"),
      defaultCwd: dir,
      assistant: { maxWakesPerHour },
    },
    jobs: { list: () => rows },
    getProjects: () => [],
    onEvent: () => {},
    onLog: () => {},
  });
  // What goes out instead of a real turn: the text and the origin, which carries the wake's class.
  assistant.say = async (text, opts = {}) => {
    said.push({ text: String(text), origin: opts.origin || null });
    return { id: `said-${said.length}` };
  };
  t.after(async () => {
    if (assistant.wakeTimer) clearTimeout(assistant.wakeTimer);
    if (assistant.settleTimer) clearTimeout(assistant.settleTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    await rm(dir, { recursive: true, force: true });
  });
  return { assistant, said, rows, dir };
}

// The real sampler, its clocks injected, its `onPause` wired the way server.js wires it: log, then noteHostSleep.
// `sleep` drives the timer due NOW `ms` late with both clocks advancing together and no CPU - a suspend. The rig
// starts on a real epoch (the moment the 2026-12-28 dark began) so the wake's own stamp reads as a date, not 1970.
function sampler({ base = Date.parse("2026-12-28T08:18:42Z"), uptimeBase = 66_379_000 } = {}) {
  let wall = base;
  let mono = base;
  let up = uptimeBase;
  let cpuUs = 0;
  let label = "idle";
  let timer = null;
  const pauses = [];
  const stalls = [];
  const lag = createLoopLag({
    warnMs: 1000,
    sampleMs: 250,
    onPause: (e) => {
      pauses.push(e);
      noteHostSleep(e);
    },
    // A held loop and a descheduled process are STALLS, not pauses: the classifier tells the panel it was late.
    // They reach the so-called board through this half, which is why the rig records it.
    onStall: (e) => stalls.push(e),
    now: () => wall,
    mono: () => mono,
    uptime: () => up,
    cpuUsage: () => ({ user: cpuUs, system: 0 }),
    setTimer: (fn, ms) => {
      timer = { fn, at: wall + ms };
      return timer;
    },
    clearTimer: () => {
      timer = null;
    },
    getActivity: () => label,
  });
  const fire = () => {
    const fn = timer.fn;
    timer = null;
    fn();
  };
  return {
    lag,
    pauses,
    stalls,
    setActivity: (v) => {
      label = v;
    },
    start: () => lag.start(),
    // An ordinary pass: the timer fires when it is due, nothing burned, nothing late.
    tick() {
      wall += 250;
      mono += 250;
      up += 250;
      if (timer.at <= wall) fire();
    },
    // The host stopped for `ms`: the timer due now comes back `ms` late and BOTH clocks advanced with it.
    sleep(ms) {
      wall = timer.at + ms;
      mono = wall; // a suspend moves the monotonic clock too; the test keeps the two aligned, as the host does
      up += ms;
      fire();
    },
    // The loop was held: the same gap, but the process burned it.
    hold(ms) {
      cpuUs += ms * 1000;
      wall = timer.at + ms;
      mono = wall;
      up += ms;
      fire();
    },
    // A wall-clock correction: the wall leaps, monotonic and uptime stay put.
    jump(ms) {
      wall += ms;
      fire();
    },
    stats: () => lag.stats(),
  };
}

function sleepCards(assistant) {
  return assistant.alerts.filter((a) => a.rule === SLEEP_GAP_RULE);
}

test("a planted 4h 40m suspend raises the sleepgap wake naming that duration, wall and monotonic", async (t) => {
  const { assistant, said } = await board(t);
  bindSleepGapWake(assistant);
  const r = sampler();
  r.start();
  r.tick(); // an ordinary pass first, so the pause is measured against a settled clock
  r.sleep(MEASURED_GAP_MS);

  // The classifier's own verdict is the input: this is not a hand-built evidence object.
  assert.equal(r.pauses.length, 1, "the sampler reported the gap exactly once");
  const pause = r.pauses[0];
  assert.equal(pause.kind, "system-sleep");
  assert.equal(Math.round(pause.wallMs), MEASURED_GAP_MS);
  assert.equal(Math.round(pause.monoMs), MEASURED_GAP_MS);
  assert.equal(pause.cpuPct, 0);
  assert.equal(pause.activity, "idle");

  const cards = sleepCards(assistant);
  assert.equal(cards.length, 1, "one suspend is one card");
  const card = cards[0];
  assert.equal(card.severity, "warn");
  assert.match(card.title, /4h 40m/, "the title names the gap in the board's words");
  // Wall AND monotonic, because both clocks agreeing is the evidence that this was a suspend and not a correction.
  assert.match(card.detail, /16,?821 s|16821s/, "the wall gap in seconds");
  assert.match(card.detail, /system-sleep/);
  assert.match(card.detail, /monotonic clock advanced 4h 40m/);
  assert.match(card.detail, /HOST suspended/);
  assert.match(card.detail, /not this panel blocking/);
  // What did not run: the sentry's passes, and the run that was live across it.
  assert.match(card.detail, /3364 due passes/);
  assert.match(card.detail, /1 live run went unread/);
  assert.ok(
    card.evidence.some((c) => c.label === "sentry passes missed" && c.value === "3364"),
    "the card carries the pass count as a chip",
  );

  await wait();
  assert.equal(said.length, 1, "the wake went out as ONE turn");
  assert.match(said[0].text, /\[sleepgap\] the host slept 4h 40m/);
  assert.match(said[0].text, /HOST suspended/);
  assert.match(said[0].text, /2026-12-28T/, "the wake names when the host came back");
  assert.equal(said[0].origin.event, true, "a suspend is an EVENT, not a sweep");
  assert.equal(said[0].origin.kind, "assistant-wake");
  t.diagnostic(`PROOF 1 (planted 4h 40m suspend) wake text:\n${said[0].text}`);
});

test("an ordinary pass produces nothing: no pause, no card, no wake", async (t) => {
  const { assistant, said } = await board(t);
  bindSleepGapWake(assistant);
  const r = sampler();
  r.start();
  for (let i = 0; i < 240; i += 1) r.tick(); // a minute of ordinary passes
  assert.equal(r.pauses.length, 0, "an on-time tick never reaches onPause");
  assert.equal(sleepCards(assistant).length, 0);
  await wait(50);
  assert.equal(said.length, 0);
  t.diagnostic("PROOF 2 (240 ordinary passes): pauses 0, cards 0, wakes 0");
});

test("a suspend shorter than the threshold produces nothing, though the classifier still calls it a sleep", async (t) => {
  const { assistant, said } = await board(t);
  bindSleepGapWake(assistant);
  const r = sampler();
  r.start();
  r.tick();
  r.sleep(SLEEP_GAP_WAKE_MS - 60_000); // 4 minutes: a real suspend, below the 5 minute bar
  assert.equal(r.pauses.length, 1);
  assert.equal(r.pauses[0].kind, "system-sleep", "the classifier is not the gate for spending a turn");
  assert.equal(sleepCards(assistant).length, 0);
  await wait(50);
  assert.equal(said.length, 0);
  const verdict = raiseSleepGapWake(assistant, r.pauses[0]);
  assert.equal(verdict.raised, false);
  assert.match(verdict.reason, /below the 300s threshold/);
  t.diagnostic(`PROOF 3 (a 240s suspend): pauses 1 (system-sleep), cards 0, wakes 0 - ${verdict.reason}`);
});

test("the threshold is a floor: a suspend exactly at it fires, one millisecond under does not", async (t) => {
  const { assistant } = await board(t);
  const under = sleepGapOf({ kind: "system-sleep", wallMs: SLEEP_GAP_WAKE_MS - 1, monoMs: SLEEP_GAP_WAKE_MS - 1, at: 1_700_000_000_000 });
  assert.equal(under, null);
  const at = sleepGapOf({ kind: "system-sleep", wallMs: SLEEP_GAP_WAKE_MS, monoMs: SLEEP_GAP_WAKE_MS, at: 1_700_000_000_000 });
  assert.ok(at, "the threshold is inclusive");
  const verdict = raiseSleepGapWake(assistant, { kind: "system-sleep", wallMs: SLEEP_GAP_WAKE_MS, monoMs: SLEEP_GAP_WAKE_MS, at: Date.now() });
  assert.equal(verdict.raised, true);
});

test("a clock jump, a held loop and a descheduled process are NOT host sleeps, however long", async (t) => {
  const { assistant, said } = await board(t);
  bindSleepGapWake(assistant);
  const r = sampler();
  r.start();
  r.tick();
  r.jump(4 * 60 * 60_000); // the wall clock was corrected: monotonic did not move
  assert.equal(r.pauses.at(-1).kind, "clock-jump", "the only long gap the classifier calls a pause here");
  r.hold(4 * 60 * 60_000); // our own synchronous work held the loop: it burned the gap
  assert.equal(r.stalls.at(-1).kind, "loop-pause");
  r.setActivity("discovery");
  r.sleep(4 * 60 * 60_000); // a busy machine gave the process no CPU
  assert.equal(r.stalls.at(-1).kind, "descheduled");
  assert.equal(r.pauses.length, 1, "a clock jump is the one pause, and it is not a suspend");
  assert.equal(r.stalls.length, 2);
  assert.equal(sleepCards(assistant).length, 0, "three long non-suspends raised nothing");
  await wait(50);
  assert.equal(said.length, 0);
});

test("the same suspend seen twice is one card, not two", async (t) => {
  const { assistant } = await board(t);
  const evidence = { kind: "system-sleep", wallMs: MEASURED_GAP_MS, monoMs: MEASURED_GAP_MS, at: 1_700_000_000_000, cpuMs: 0, cpuPct: 0, activity: "idle" };
  assert.equal(raiseSleepGapWake(assistant, evidence).raised, true);
  assert.equal(raiseSleepGapWake(assistant, evidence).raised, false, "the rearm window folds a replayed verdict");
  assert.equal(sleepCards(assistant).length, 1);
});

test("sleepgap is an EVENT: the rule table knows it, the sweep list does not, and a spent hour cannot drop it", async (t) => {
  assert.ok(RULE_DEFS[SLEEP_GAP_RULE], "the rule is in the table the page renders");
  assert.equal(RULE_DEFS[SLEEP_GAP_RULE].default, "wake");
  assert.equal(SWEEP_WAKE_RULES.has(SLEEP_GAP_RULE), false, "a suspend is one fact with no second chance");
  const { assistant, said } = await board(t, { maxWakesPerHour: 0 });
  bindSleepGapWake(assistant);
  const verdict = raiseSleepGapWake(assistant, { kind: "system-sleep", wallMs: MEASURED_GAP_MS, monoMs: MEASURED_GAP_MS, at: Date.now(), cpuMs: 0, cpuPct: 0, activity: "idle" });
  assert.equal(verdict.raised, true);
  await wait();
  assert.equal(said.length, 1, "the hour's budget is spent, and the suspend still goes out");
});

test("a tick before the board is bound is a log line and nothing else", async () => {
  bindSleepGapWake(null);
  const verdict = noteHostSleep({ kind: "system-sleep", wallMs: MEASURED_GAP_MS, monoMs: MEASURED_GAP_MS, at: Date.now() });
  assert.equal(verdict.raised, false);
  assert.match(verdict.reason, /no assistant bound/);
});
