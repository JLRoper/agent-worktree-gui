// THE QUEUE SWEEP'S BACKOFF: a floor, a ceiling and a multiplier between them.
//
// The reader's words (queue row 1109): "a queuesweep backoff rate. where I set upper and lower time boundaries,
// backoff multiplier (can accept 2 decimal places). The backoff multiplier applies when the queuesweep turns up
// empty ..."
//
// ...and the reader's TWO CORRECTIONS (queue rows 1110 and 1111, 2026-12-15). Row 1110, which this file already
// pinned: "the user is currently waking up the assistant after every time I speak... I really meant just that
// the queue sweep goes to the minimum time window" - a message from the reader resets the interval to the floor
// and SCHEDULES NOTHING. Row 1111, ONE CLOCK ON SCREEN: "is it either the sweep backoff OR the cadence? why do
// we get both settings?" - the three sweep fields ARE the clock, the wake-every field is the unconditional
// heartbeat only, and the multiplication happens ONLY when the look found nothing to do.
//
// What this file is the contract for, in that order:
//
//   1. THE DEFAULTS ARE 30 AND 180. With none of the three stored, a fresh install reads floor 30 minutes,
//      ceiling 180 minutes and backoff 1.00 whatever the panel's other clocks say: the read no longer follows
//      `wakeEveryMinutes` or `queueIdleMinutes`, and a fresh install no longer backs off to a whole day.
//   2. ONLY A LOOK THAT FOUND NOTHING MULTIPLIES. The decision is three-valued: STARTED (a row went running)
//      returns the interval to the floor, HANDLED (no start, but a row changed state, or a worker's question was
//      answered) leaves the interval UNCHANGED, and only an IDLE look - the queue read clean and nothing moved -
//      grows the interval by the backoff, clamped at the ceiling. The reader's regression is the pair the old
//      two-valued read got wrong: a look that only settled a row, and a look that only answered a question, each
//      widened the interval, and they must not.
//   3. A SWEEP THAT STARTS WORK RETURNS TO THE FLOOR. One row that went running (or was linked to a run) is the
//      signal, and the interval is back at its floor on the next look.
//   4. THE READER RESETS THE WINDOW AND NOTHING ELSE. A message puts the interval back on the floor and queues NO
//      wake: the next sweep is the ordinary cadence look, one floor window away. The NEGATIVE - no wake queued
//      and no sweep runs - is the regression the reader reported, and it is the test.
//   5. UNSTORABLE VALUES ARE REFUSED BY NAME, A STORED VALUE WINS AND A CLEARED ONE LEAVES. 0.99, 1.234 and a
//      floor above its ceiling each come back as the sentence that names the key, and nothing is written; a
//      deliberately stored value reads back over its default, and clearing a field removes its key rather than
//      freezing a number.
//   6. ALL THREE SURVIVE A RESTART. A second Assistant over the same directory reads them off the file.
//   7. THE PANE DRAWS THE CLOCK READ-ONLY. The assistant float's "Its cadence" group draws the sweep clock -
//      floor, ceiling and backoff, the one interval control - from a small helper of its own, READ-ONLY: its one
//      writer is the Settings > General sweep row (`sweepLineHtml` / `saveGeneralSweep` in
//      public/settings-window.js). The wake-every field stays plainly the unconditional heartbeat only, with the
//      line that the sweep floor is what actually gates a look.
//   8. A PROFILE WITH NOTHING STORED RUNS AS BEFORE. The look door (the standing wake vs the queue's own look)
//      and the floor it runs on are exactly what they were: this change moves no behaviour for a profile that
//      stored nothing.
//
// THE CLOCK EACH LOOK RUNS ON (row 1162). checkCadence has two doors and this file measures both. A profile with
// `wakeEveryMinutes` stored runs the STANDING look, and its window is that number: row 1142 moved it there because
// a standing wake of 20 waited the sweep's 30-minute floor, and test/assistant-director.test.js pins it ("19 is
// early, 21 is due"). A profile with NO standing wake runs the QUEUE'S OWN look, and that is the look the sweep's
// floor, ceiling and multiplier are the clock for. The cases below that multiply the interval therefore drive the
// queue's own look. Before row 1162 they stored a standing wake of 30 and read the interval off THAT, which is the
// resolution order row 1142 moved: five of them were red on main with the multiplication never happening, and the
// fix belonged here rather than in the code.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { addTask, setTaskState, writeQueueFile } from "../lib/assistant/queue.js";
import { nextSweepMinutes, SWEEP_OUTCOMES, sweepBounds, sweepFieldsFor } from "../lib/assistant/sweep-backoff.js";
import { PRIMARY_ASSISTANT } from "../lib/assistants.js";
import { post, sliceRegion, startPanel, taskPipelineWindowFactory } from "../tools/panel-testkit.mjs";

const MINUTE = 60_000;
const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));

async function panel(t, { dir: given = null, settings = null } = {}) {
  const dir = given || (await mkdtemp(path.join(os.tmpdir(), "wtgui-sweep-backoff-")));
  const assistantFile = path.join(dir, "assistant.json");
  if (!given) {
    await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  }
  const said = [];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, defaultCwd: dir, ...(settings ? { assistant: settings } : {}) },
    jobs: {
      list: () => [],
      firstOfThread: () => null,
      create: async (body) => ({ id: `job-${said.length + 1}`, ...body }),
      stop: async () => ({ ok: true }),
      // The real path an answered parked question takes (`Assistant#answerParked`): the gateway accepts the
      // answer. The test drives the assistant's own method, so the alert's state moves the way production moves it.
      answerQuestion: async () => ({ ok: true }),
    },
    getProjects: () => [],
    getRows: () => [],
    onLog: () => {},
  });
  assistant.say = async (text, opts = {}) => {
    said.push({ text: String(text), assistantId: opts.assistantId || null });
    return { id: `said-${said.length}` };
  };
  t.after(async () => {
    if (assistant.wakeTimer) clearTimeout(assistant.wakeTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    if (assistant.persistTimer) clearTimeout(assistant.persistTimer);
    if (assistant.settleTimer) clearTimeout(assistant.settleTimer);
    // The directory comes last, after the timers: a pending persist would recreate assistant.json mid-removal.
    if (!given) await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const who = PRIMARY_ASSISTANT;
  const helpers = {
    assistant,
    dir,
    said,
    assistantFile,
    profileFile: (id = who) => path.join(dir, "assistants", id, "settings.json"),
    queueFile: (id = who) => assistant.queuePathOf(assistant.assistantRecord(id)),
    // One row, in the state the test needs, written through the queue's own helpers rather than by hand.
    seedRow: async (state = "queued", { at = new Date(), title = "a row the sweep should find" } = {}) => {
      const file = assistant.queuePathOf(assistant.assistantRecord(who));
      const made = addTask([], { title });
      await writeQueueFile(file, made.tasks);
      if (state !== "queued") {
        const moved = setTaskState(made.tasks, made.task.id, state, { by: "reader", at });
        await writeQueueFile(file, moved.tasks);
      }
      return made.task.id;
    },
    // The same row, started, stamped AFTER the sweep it should be measured against.
    startRow: async (id, at) => {
      const file = assistant.queuePathOf(assistant.assistantRecord(who));
      const { readQueueFile } = await import("../lib/assistant/queue.js");
      const moved = setTaskState(readQueueFile(file).tasks, id, "running", { by: "assistant", at });
      await writeQueueFile(file, moved.tasks);
    },
    // The same row, SETTLED (marked done), stamped after the sweep it should be measured against: the look that
    // did this started nothing, which is the handled case the interval must survive unchanged.
    settleRow: async (id, at) => {
      const file = assistant.queuePathOf(assistant.assistantRecord(who));
      const { readQueueFile } = await import("../lib/assistant/queue.js");
      const moved = setTaskState(readQueueFile(file).tasks, id, "done", { by: "assistant", at });
      await writeQueueFile(file, moved.tasks);
    },
  };
  // The cases drive the rows through the context they are handed, so the helpers ride on it as well.
  Object.assign(t, helpers);
  return helpers;
}

// The standing wake, stored exactly the way the pane's cadence control stores it.
const withCadence = (assistant, minutes, extra = {}) => assistant.saveProfile(PRIMARY_ASSISTANT, { wakeEveryMinutes: minutes, ...extra });

// ---- 1. a fresh install reads floor 30 and ceiling 180, whatever the panel's other clocks say --------------

test("a fresh install reads floor 30 and ceiling 180, and a fresh process runs on the floor", async (t) => {
  // A panel whose queue window is NOT 30: the sweep's floor must not follow it any more. It used to read
  // `wakeEveryMinutes`, else `queueIdleMinutes`, else 30, and its ceiling was always 1440 - which is how a
  // fresh install backed off to a whole day (reader correction, row 1110).
  const { assistant, profileFile } = await panel(t, { settings: { queueIdleMinutes: 45 } });
  // A fresh install: the profile file does not exist, and the fields read as "not stored".
  assert.deepEqual(sweepFieldsFor(assistant.profileOf(PRIMARY_ASSISTANT)), {
    queueSweepMinMinutes: null,
    queueSweepMaxMinutes: null,
    queueSweepBackoff: null,
  });
  assert.equal(assistant.settings.queueIdleMinutes, 45, "the panel's own idle window is the reader's 45");
  assert.deepEqual(sweepBounds({}), {
    min: 30,
    max: 180,
    backoff: 1,
    floorFromDefault: true,
    ceilingFromDefault: true,
    backoffFromDefault: true,
  });
  // A 1.00 backoff multiplies nothing, and the ceiling is a ceiling: the arithmetic clamps, never passes 180.
  assert.equal(nextSweepMinutes(30, { min: 30, max: 180, backoff: 1 }, { started: false }), 30);
  assert.equal(nextSweepMinutes(180, { min: 30, max: 180, backoff: 2 }, { started: false }), 180);
  // The three-valued arithmetic itself: started -> floor, handled -> unchanged, idle -> multiplied. The older
  // two-valued spelling still reads the way it always did.
  assert.deepEqual(SWEEP_OUTCOMES, ["started", "handled", "idle"]);
  assert.equal(nextSweepMinutes(120, { min: 30, max: 240, backoff: 2 }, { outcome: "started" }), 30);
  assert.equal(nextSweepMinutes(120, { min: 30, max: 240, backoff: 2 }, { outcome: "handled" }), 120);
  assert.equal(nextSweepMinutes(120, { min: 30, max: 240, backoff: 2 }, { outcome: "idle" }), 240);
  assert.equal(nextSweepMinutes(120, { min: 30, max: 240, backoff: 2 }, { started: true }), 30);
  assert.equal(nextSweepMinutes(120, { min: 30, max: 240, backoff: 2 }, { started: false }), 240);

  // The clock itself, on a queue that holds one queued row: 29 minutes is early and 30 is due - the SWEEP's
  // floor of 30, not the panel's 45-minute idle window. The interval stays exactly the floor across empty sweeps.
  const start = assistant.bootedAt;
  const id = await t.seedRow("queued");
  assert.ok(id > 0);
  assert.equal(assistant.checkCadence(start + 29 * MINUTE), null, "one minute short is not due");
  const first = assistant.checkCadence(start + 30 * MINUTE);
  assert.equal(first.minutes, 30, "30 minutes after the boot the queue is swept");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "and the interval is the floor exactly");
  for (let k = 2; k <= 5; k += 1) {
    const due = assistant.checkCadence(start + 30 * k * MINUTE);
    assert.equal(due.minutes, 30, `sweep ${k} still runs on 30 minutes with a backoff of 1.00`);
    assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, `and the interval never moves (sweep ${k})`);
  }
  // Nothing was written by any of that: a fresh install keeps a file that does not exist.
  await assert.rejects(() => readFile(profileFile()));
  // A standing wake of 20 with an explicit 1.00 stored is the same identity, so the Director's cadence does not move.
  withCadence(assistant, 20, { queueSweepMinMinutes: 20, queueSweepMaxMinutes: 180, queueSweepBackoff: 1.0 });
  assert.equal(assistant.sweepMinutesFor(PRIMARY_ASSISTANT, sweepBounds(assistant.profileOf(PRIMARY_ASSISTANT))), 20);
});

// ---- 1b. a stored value wins over its default, and clearing a field removes its key -------------------------

test("a stored value wins over its default, and clearing a field removes its key", async (t) => {
  const { assistant, profileFile } = await panel(t);
  // Two of the three stored: the floor and the ceiling read the reader's numbers, the backoff its default.
  assistant.saveProfile(PRIMARY_ASSISTANT, { queueSweepMinMinutes: 15, queueSweepMaxMinutes: 90 });
  assert.deepEqual(sweepBounds(assistant.profileOf(PRIMARY_ASSISTANT)), {
    min: 15,
    max: 90,
    backoff: 1,
    floorFromDefault: false,
    ceilingFromDefault: false,
    backoffFromDefault: true,
  });
  let stored = JSON.parse(await readFile(profileFile(), "utf8"));
  assert.equal(stored.queueSweepMinMinutes, 15);
  assert.equal(stored.queueSweepMaxMinutes, 90);
  // Clearing the floor removes its key: the file holds absence, never a frozen number, and the default (30)
  // reads back in force under the stored ceiling.
  assistant.saveProfile(PRIMARY_ASSISTANT, { queueSweepMinMinutes: null });
  stored = JSON.parse(await readFile(profileFile(), "utf8"));
  assert.ok(!("queueSweepMinMinutes" in stored), "the cleared key is gone, not stored as a number");
  assert.equal(sweepBounds(assistant.profileOf(PRIMARY_ASSISTANT)).min, 30, "and the default is in force again");
  // An empty string is the same spelling of a clear, and the ceiling follows it out.
  assistant.saveProfile(PRIMARY_ASSISTANT, { queueSweepMaxMinutes: "" });
  stored = JSON.parse(await readFile(profileFile(), "utf8"));
  assert.ok(!("queueSweepMaxMinutes" in stored), "an empty box clears the key too");
  const back = sweepBounds(assistant.profileOf(PRIMARY_ASSISTANT));
  assert.deepEqual([back.min, back.max, back.backoff], [30, 180, 1], "a fully cleared read is the defaults");
  // A stored backoff wins over 1.00, to its two decimals.
  assistant.saveProfile(PRIMARY_ASSISTANT, { queueSweepBackoff: 1.05 });
  stored = JSON.parse(await readFile(profileFile(), "utf8"));
  assert.equal(stored.queueSweepBackoff, 1.05);
  assert.equal(sweepBounds(assistant.profileOf(PRIMARY_ASSISTANT)).backoff, 1.05);
});

// ---- 2. an empty sweep multiplies, and the next interval caps at max ---------------------------------------

test("an empty sweep multiplies the interval and the next one caps at the ceiling", async (t) => {
  const { assistant } = await panel(t);
  await t.seedRow("queued");
  // NO STANDING WAKE: the three fields are the clock of the queue's OWN look (the branch checkCadence takes when
  // `wakeEveryMinutes` is 0). A stored standing wake is a clock of its own, gated by the profile's number - row
  // 1142 and test/assistant-director.test.js - and reading the sweep interval off it is the stale half row 1162
  // reproduced.
  assistant.saveProfile(PRIMARY_ASSISTANT, { queueSweepMinMinutes: 30, queueSweepMaxMinutes: 75, queueSweepBackoff: 2.0 });
  const start = assistant.bootedAt;
  const at = (n) => start + n * MINUTE;

  // Look 1 is the first of the process: it decides nothing, it takes the mark the next look is measured by.
  assert.equal(assistant.checkCadence(at(30)).minutes, 30);
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "the first look leaves the interval where it found it");
  // Nothing started between the two, so look 2 doubles it: 30 -> 60.
  assert.equal(assistant.checkCadence(at(60)).minutes, 30, "the second look still runs at the interval it was on (30)");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 60, "and it leaves 60 behind: nothing was started");
  // 60 is now the interval, so 59 minutes after the last look is early and 120 is due. 60 doubles to 120, capped at 75.
  assert.equal(assistant.checkCadence(at(119)), null, "59 minutes after the last look is early");
  assert.equal(assistant.checkCadence(at(120)).minutes, 60, "the third look runs on the 60 it was left");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 75, "and it is capped at the ceiling, not doubled to 120");
  // The ceiling holds: another empty sweep cannot push it past 75.
  assert.equal(assistant.checkCadence(at(195)).minutes, 75);
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 75, "the ceiling is a ceiling");
  const journal = assistant.journal.filter((j) => j.kind === "cadence").map((j) => j.text).join("\n");
  assert.match(journal, /found nothing to start - the interval is now 60 min \(ceiling 75\)/);
  assert.match(journal, /found nothing to start - the interval is now 75 min \(ceiling 75\)/);
});

// ---- 3. a sweep that starts work returns to the floor ------------------------------------------------------

test("a sweep that starts work returns the interval to the floor", async (t) => {
  const { assistant } = await panel(t);
  const row = await t.seedRow("queued");
  // The queue's own look owns the sweep's clock (see the header): no standing wake, so the interval this case
  // multiplies is the one the look runs on.
  assistant.saveProfile(PRIMARY_ASSISTANT, { queueSweepMinMinutes: 30, queueSweepMaxMinutes: 240, queueSweepBackoff: 2.0 });
  const start = assistant.bootedAt;
  const at = (n) => start + n * MINUTE;

  assistant.checkCadence(at(30)); // first look, takes the mark
  assistant.checkCadence(at(60)); // empty: 30 -> 60
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 60);
  // The sweep behind that look starts the row: it is running now, and it was not when the mark was taken.
  await t.startRow(row, new Date(at(61)));
  const due = assistant.checkCadence(at(120));
  assert.equal(due.minutes, 60, "the look that was already due still runs at 60");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "and a sweep that started work puts the cadence back on 30");
  const journal = assistant.journal.filter((j) => j.kind === "cadence").map((j) => j.text).join("\n");
  assert.match(journal, /the sweep started work - the interval is back at its floor \(30 min\)/);
  // A row linked to a run (`startedAt` after the mark) is the second signal, even if it is no longer running.
  const second = await t.seedRow("queued", { title: "the next one" });
  assistant.sweepMark.set(PRIMARY_ASSISTANT, { at: Date.now() - 5 * MINUTE, running: [] });
  await t.startRow(second, new Date(Date.now() - MINUTE));
  assert.equal(assistant.sweepStartedSince(PRIMARY_ASSISTANT), true, "a startedAt after the mark counts as a start");
});

// ---- 3a. a look that only SETTLES a row leaves the interval unchanged (the reader's regression) -------------

test("a look that only settles a row leaves the interval unchanged", async (t) => {
  const { assistant } = await panel(t);
  const row = await t.seedRow("queued");
  withCadence(assistant, 30, { queueSweepMinMinutes: 30, queueSweepMaxMinutes: 240, queueSweepBackoff: 2.0 });
  const start = assistant.bootedAt;
  const at = (n) => start + n * MINUTE;

  // Look 1 takes the mark: the row is open and queued, nothing is running.
  assert.equal(assistant.checkCadence(at(30)).minutes, 30);
  // The look behind it SETTLES the row - it is marked done - and starts nothing. That is work, not quiet.
  await t.settleRow(row, new Date(at(31)));
  assert.equal(assistant.sweepOutcomeSince(PRIMARY_ASSISTANT, at(60)), "handled", "a settled row is the HANDLED outcome, not idle");
  // Look 2 runs on the interval it was left and leaves it UNCHANGED: 30 stays 30, no multiplication.
  assert.equal(assistant.checkCadence(at(60)).minutes, 30, "the look still runs at the interval it was on");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "handled work does not widen the interval");
  const journal = assistant.journal.filter((j) => j.kind === "cadence").map((j) => j.text).join("\n");
  assert.match(journal, /handled work and started nothing - the interval is unchanged \(30 min\)/);
  // The next look is due one floor window later, still on 30 - and a look that finds NOTHING now multiplies.
  assert.equal(assistant.checkCadence(at(90)).minutes, 30, "still the floor");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 60, "with nothing left to handle, the backoff applies");
});

// ---- 3b. a look that only ANSWERS a question leaves the interval unchanged (the reader's regression) --------

test("a look that only answers a worker's question leaves the interval unchanged", async (t) => {
  const { assistant } = await panel(t);
  withCadence(assistant, 30, { queueSweepMinMinutes: 30, queueSweepMaxMinutes: 240, queueSweepBackoff: 2.0 });
  // A worker's run parked on the clarify tool: the assistant's alert pane holds it as an open parked question.
  assistant.alerts.push({
    id: "q-1",
    key: "question|worker-thread|job-9|parked|",
    rule: "question",
    severity: "warn",
    thread: "worker-thread",
    turnId: "job-9",
    title: "waiting on your answer: which branch?",
    detail: "a worker is parked on a question",
    at: new Date(assistant.bootedAt + MINUTE).toISOString(),
    status: "open",
    parked: true,
    assistantId: PRIMARY_ASSISTANT,
  });
  const start = assistant.bootedAt;
  const at = (n) => start + n * MINUTE;

  // Look 1 takes the mark, with the question open: the mark records it, which is how it is compared later.
  assert.equal(assistant.checkCadence(at(30)).minutes, 30);
  assert.deepEqual(assistant.sweepMark.get(PRIMARY_ASSISTANT).questions, ["q-1"], "the mark carries the open question");
  // The look behind it ANSWERS the question - through the assistant's own path - and starts nothing.
  await assistant.answerParked("q-1", "the feature branch");
  assert.equal(assistant.sweepOutcomeSince(PRIMARY_ASSISTANT, at(60)), "handled", "an answered question is the HANDLED outcome, not idle");
  // Look 2 runs on the interval it was left and leaves it UNCHANGED.
  assert.equal(assistant.checkCadence(at(60)).minutes, 30, "the look still runs at the interval it was on");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "an answered question does not widen the interval");
  const journal = assistant.journal.filter((j) => j.kind === "cadence").map((j) => j.text).join("\n");
  assert.match(journal, /handled work and started nothing - the interval is unchanged \(30 min\)/);
});

// ---- 3c. a look that found nothing to start and nothing moved MULTIPLIES ------------------------------------

test("a look that found nothing to start and nothing moved multiplies the interval", async (t) => {
  const { assistant } = await panel(t);
  // One open row nobody touched: the look finds nothing to START and nothing has MOVED, which is the idle case the
  // backoff is for. (A queue with no open row never reaches the queue's own look at all - it returns before the
  // settle - so the row is seeded rather than left out.) No standing wake: the sweep interval is that look's clock.
  await t.seedRow("queued");
  assistant.saveProfile(PRIMARY_ASSISTANT, { queueSweepMinMinutes: 30, queueSweepMaxMinutes: 240, queueSweepBackoff: 2.0 });
  const start = assistant.bootedAt;
  const at = (n) => start + n * MINUTE;
  assert.equal(assistant.checkCadence(at(30)).minutes, 30);
  assert.equal(assistant.sweepOutcomeSince(PRIMARY_ASSISTANT, at(60)), "idle", "nothing open and nothing moved is idle");
  assert.equal(assistant.checkCadence(at(60)).minutes, 30);
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 60, "an idle look multiplies");
  assert.equal(assistant.checkCadence(at(120)).minutes, 60);
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 120, "and the next idle look multiplies again");
  const journal = assistant.journal.filter((j) => j.kind === "cadence").map((j) => j.text).join("\n");
  assert.match(journal, /found nothing to start - the interval is now 60 min \(ceiling 240\)/);
  assert.match(journal, /found nothing to start - the interval is now 120 min \(ceiling 240\)/);
});

// ---- 4. the reader resets the window, and NOTHING runs behind the answer ------------------------------------

test("a message from the reader resets the window to the floor and schedules nothing", async (t) => {
  const { assistant, said } = await panel(t);
  await t.seedRow("queued");
  withCadence(assistant, 30, { queueSweepMinMinutes: 30, queueSweepMaxMinutes: 240, queueSweepBackoff: 2.0 });
  const start = assistant.bootedAt;
  const at = (n) => start + n * MINUTE;
  assistant.checkCadence(at(30));
  assistant.checkCadence(at(60));
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 60, "the sweep had backed off to 60");
  // The cadence looks above queued their own turns, as they always did. Let them go first, so what follows
  // measures the reader's message and nothing else.
  await wait(400);
  said.length = 0;
  assert.equal(assistant.pendingWake.length, 0, "the queue is empty before the reader speaks");

  // THE READER SPEAKS. The interval goes back to the floor, and that is the whole of it.
  const out = assistant.readerSpoke(PRIMARY_ASSISTANT, at(61));
  assert.equal(out.floorMinutes, 30);
  assert.equal(out.queued, false, "nothing is queued - not even a held wake");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "the interval is back on its floor at once");
  assert.equal(assistant.pendingWake.length, 0, "NO wake is queued");
  assert.equal(assistant.wakeTimer, null, "and no coalescing timer is armed");
  // The negative the reader reported: no sweep runs behind the answer - not now, and not once a timer would
  // have fired.
  await wait(400);
  assert.equal(said.length, 0, "no turn is sent behind the answer");
  await assistant.flushWake();
  assert.equal(said.length, 0, "and nothing flushes later either");
  const status = assistant.journal.filter((j) => j.kind === "cadence").map((j) => j.text).join("\n");
  assert.match(status, /the reader spoke - the sweep is back at its floor \(30 min\), and nothing runs behind this answer/);
  assert.doesNotMatch(status, /and runs behind this answer/, "the old promise is gone from the record");

  // The next sweep is the ordinary cadence look, exactly one floor window after the message: 29 minutes is early,
  // 30 is due, and the interval in force is still the floor.
  assert.equal(assistant.checkCadence(at(61 + 29)), null, "29 minutes after the message is early");
  const next = assistant.checkCadence(at(61 + 30));
  assert.equal(next.minutes, 30, "30 minutes after the message the queue is swept");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "still on the floor");
  const wake = assistant.pendingWake[assistant.pendingWake.length - 1] || null;
  assert.ok(wake, "and that look queued its own ordinary cadence wake");
  assert.match(String(wake.reason || ""), /^\[cadence\]/, "it is the cadence look, not a reader wake");
  assert.doesNotMatch(String(wake.reason || ""), /reader just spoke/, "nothing mentions the reader");
});

// ---- 5. unstorable values are refused by name --------------------------------------------------------------

test("0.99, 1.234 and a floor above its ceiling are each refused by name, and nothing is written", async (t) => {
  const { assistant, profileFile } = await panel(t);
  const refused = (patch, pattern) => {
    assert.throws(
      () => assistant.saveProfile(PRIMARY_ASSISTANT, patch),
      (err) => {
        assert.match(err.message, pattern);
        return err.code === "sweep-cadence";
      },
    );
  };
  refused({ queueSweepBackoff: 0.99 }, /queueSweepBackoff must be a number from 1\.00 to 10\.00 with at most two decimals - got 0\.99/);
  refused({ queueSweepBackoff: 1.234 }, /queueSweepBackoff must be a number from 1\.00 to 10\.00 with at most two decimals - got 1\.234/);
  refused({ queueSweepBackoff: 10.01 }, /queueSweepBackoff/);
  refused({ queueSweepMinMinutes: 60, queueSweepMaxMinutes: 30 }, /queueSweepMinMinutes may not be above queueSweepMaxMinutes - got 60 above 30/);
  refused({ queueSweepMinMinutes: 0 }, /queueSweepMinMinutes must be a whole number of minutes from 1 to 1440 - got 0/);
  refused({ queueSweepMaxMinutes: 1441 }, /queueSweepMaxMinutes must be a whole number of minutes from 1 to 1440/);
  refused({ queueSweepMinMinutes: 1.5 }, /queueSweepMinMinutes must be a whole number of minutes/);
  // Every refusal left the profile untouched: no key on disk, no value in memory.
  await assert.rejects(() => readFile(profileFile()), "nothing was written");
  assert.equal(assistant.profileOf(PRIMARY_ASSISTANT).queueSweepBackoff, undefined);
  // The floor is compared against the STORED ceiling too, not only against the one in the same patch.
  assistant.saveProfile(PRIMARY_ASSISTANT, { queueSweepMaxMinutes: 120 });
  refused({ queueSweepMinMinutes: 200 }, /got 200 above 120/);
  // And the values that CAN be stored are stored as typed, to the two decimals the reader asked for.
  assistant.saveProfile(PRIMARY_ASSISTANT, { queueSweepMinMinutes: 15, queueSweepMaxMinutes: 120, queueSweepBackoff: 1.05 });
  const stored = JSON.parse(await readFile(profileFile(), "utf8"));
  assert.equal(stored.queueSweepMinMinutes, 15);
  assert.equal(stored.queueSweepMaxMinutes, 120);
  assert.equal(stored.queueSweepBackoff, 1.05);
  assert.equal(stored.settings?.queueSweepBackoff, undefined, "the three are fields of the profile, not knobs");
});

// ---- 6. all three survive a restart ------------------------------------------------------------------------

test("all three survive a restart, and the restarted panel runs the cadence it stored", async (t) => {
  const first = await panel(t);
  first.assistant.saveProfile(PRIMARY_ASSISTANT, { wakeEveryMinutes: 40, queueSweepMinMinutes: 25, queueSweepMaxMinutes: 200, queueSweepBackoff: 1.75 });
  // The file the next process reads.
  const onDisk = JSON.parse(await readFile(first.profileFile(), "utf8"));
  assert.equal(onDisk.queueSweepMinMinutes, 25);
  assert.equal(onDisk.queueSweepMaxMinutes, 200);
  assert.equal(onDisk.queueSweepBackoff, 1.75);
  // A second Assistant over the same directory is a restart of the store: nothing is handed over in memory.
  const second = await panel(t, { dir: first.dir });
  const profile = second.assistant.profileOf(PRIMARY_ASSISTANT);
  assert.equal(profile.queueSweepMinMinutes, 25, "the floor came back off the file");
  assert.equal(profile.queueSweepMaxMinutes, 200, "and the ceiling");
  assert.equal(profile.queueSweepBackoff, 1.75, "and the multiplier, to its two decimals");
  assert.equal(profile.wakeEveryMinutes, 40, "and the standing wake beside them");
  // The restarted panel's first look runs on the stored floor, and its first empty sweep applies the stored backoff.
  // The standing wake of 40 is a clock of its own (row 1142), so it is switched OFF (0 is "off for the STANDING
  // look") for this half: the three stored fields are the clock of the queue's own look, which is what a restart
  // has to carry.
  second.assistant.saveProfile(PRIMARY_ASSISTANT, { wakeEveryMinutes: 0 });
  await second.seedRow("queued");
  const start = second.assistant.bootedAt;
  assert.equal(second.assistant.checkCadence(start + 24 * MINUTE), null, "the stored floor of 25 is the first interval");
  assert.equal(second.assistant.checkCadence(start + 25 * MINUTE).minutes, 25);
  assert.equal(second.assistant.checkCadence(start + 50 * MINUTE).minutes, 25);
  assert.equal(second.assistant.sweepInterval.get(PRIMARY_ASSISTANT), 43.75, "25 multiplied by 1.75");
});

// ---- 7. the route the pane posts to: stored, and refused by name ------------------------------------------

test("the profile route stores the three and refuses an unstorable value by name, on a running panel", async (t) => {
  const panel = await startPanel({});
  t.after(() => panel.stop());
  const ask = (body) => post(panel.base, "/api/assistant/profile", { body: { assistantId: PRIMARY_ASSISTANT, ...body } });

  const high = await ask({ queueSweepBackoff: 1.234 });
  assert.equal(high.status, 400, high.text.slice(0, 200));
  assert.match(high.json.error, /queueSweepBackoff must be a number from 1\.00 to 10\.00 with at most two decimals - got 1\.234/);
  const low = await ask({ queueSweepBackoff: 0.99 });
  assert.equal(low.status, 400);
  assert.match(low.json.error, /queueSweepBackoff .* got 0\.99/);
  const pair = await ask({ queueSweepMinMinutes: 60, queueSweepMaxMinutes: 30 });
  assert.equal(pair.status, 400);
  assert.match(pair.json.error, /queueSweepMinMinutes may not be above queueSweepMaxMinutes - got 60 above 30/);

  const good = await ask({ queueSweepMinMinutes: 30, queueSweepMaxMinutes: 240, queueSweepBackoff: 1.5 });
  assert.equal(good.status, 200, good.text.slice(0, 200));
  // The pane's own read carries what was stored, so the boxes open on the reader's numbers.
  const state = await (await fetch(`${panel.base}/api/assistant`)).json();
  const rec = state.assistants.find((a) => a.id === PRIMARY_ASSISTANT);
  assert.equal(rec.queueSweepMinMinutes, 30);
  assert.equal(rec.queueSweepMaxMinutes, 240);
  assert.equal(rec.queueSweepBackoff, 1.5);
  // And the refusal wrote nothing: the stored backoff is still the 1.50 the last accepted save stored.
  const after = await ask({ queueSweepBackoff: 2.345 });
  assert.equal(after.status, 400);
  const still = await (await fetch(`${panel.base}/api/assistant`)).json();
  assert.equal(still.assistants.find((a) => a.id === PRIMARY_ASSISTANT).queueSweepBackoff, 1.5, "a refused save leaves the file alone");
});

// ---- 8. a profile with nothing stored still reads its standing wake or the queue window as before -----------

test("a profile with nothing stored still reads its standing wake or the queue window as before", async (t) => {
  // A standing wake stored and nothing else: the look DOOR and the WINDOW are the wake's own number (row 1142,
  // pinned by test/assistant-director.test.js), while the sweep interval the look leaves in force is the floor -
  // row 1110 made the three fields constants, and this case still moves no resolution order beyond that.
  const first = await panel(t);
  first.assistant.saveProfile(PRIMARY_ASSISTANT, { wakeEveryMinutes: 20 });
  await first.seedRow("queued");
  const s1 = first.assistant.bootedAt;
  assert.equal(first.assistant.checkCadence(s1 + 19 * MINUTE), null, "19 minutes is early: the standing look runs on its own 20");
  const standing = first.assistant.checkCadence(s1 + 20 * MINUTE);
  assert.equal(standing.minutes, 20, "the standing look runs on the wake's own number");
  assert.equal(first.assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "and the interval it leaves in force is still the floor");
  const standingWake = first.assistant.pendingWake[first.assistant.pendingWake.length - 1] || null;
  assert.ok(standingWake, "the standing look queued its wake");
  assert.match(String(standingWake.reason || ""), /\[cadence\]/, "it is the standing cadence look");

  // No standing wake: the queue's own look takes over on the same floor window, exactly as before.
  const second = await panel(t);
  await second.seedRow("queued");
  const s2 = second.assistant.bootedAt;
  assert.equal(second.assistant.checkCadence(s2 + 29 * MINUTE), null, "29 minutes is early");
  const own = second.assistant.checkCadence(s2 + 30 * MINUTE);
  assert.equal(own.minutes, 30, "the queue's own look runs on the floor");
  assert.equal(second.assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "and leaves the floor in force");
  const ownWake = second.assistant.pendingWake[second.assistant.pendingWake.length - 1] || null;
  assert.ok(ownWake, "and it queued its own sweep wake");
  assert.match(String(ownWake.reason || ""), /the queue's own look/, "it is the queue's look, not the standing cadence");
});

// ---- 9. the pane draws the sweep clock READ-ONLY, and its writer is the Settings > General row ------------------

// The float's settings region, sliced and run the way test/assistant-thresholds.test.js runs it, so the group
// under test is the page's own markup rather than a copy of it.
const assistantSrc = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");

function paneFor(records, id = "assistant-1") {
  const begin = assistantSrc.indexOf("// ---- settings ---");
  const end = assistantSrc.indexOf("// ---- talking to the server");
  assert.ok(begin > 0 && end > begin, "the settings region is in public/assistant.js");
  const region = `${sliceRegion(assistantSrc, "the float's two rows")}\n${assistantSrc.slice(begin, end)}`;
  const hosts = new Map();
  const host = () => ({ innerHTML: "", firstElementChild: null, insertBefore() {}, querySelector: () => null, querySelectorAll: () => [], dataset: {} });
  for (const hid of ["as-settings", "as-settings-2", "as-watchdog"]) hosts.set(hid, host());
  const document = { getElementById: (hid) => hosts.get(hid) || null, activeElement: null };
  const state = {
    assistant: {
      settings: {},
      rules: {},
      assistantSettings: {},
      settingScope: {},
      escalateTo: {},
      ruleDefs: {},
      escalations: ["log", "alert", "wake", "act"],
      autonomy: ["draft", "auto-safe", "auto"],
      spawnModes: ["off", "ask", "auto"],
      commandAuditModes: ["off", "report", "enforce"],
      health: {},
      aggressive: { on: false, restore: null, holds: { settings: [], rules: [] } },
      sweeps: { lastHour: 0, limit: 4 },
      wakePending: 0,
      assistants: records,
      roles: [],
    },
  };
  const api = new Function(
    "document",
    "localStorage",
    "state",
    "esc",
    "typingInside",
    "sentryState",
    "ModelMenu",
    "as$",
    "aggressiveBlock",
    "paintAggressive",
    "window",
    "asPost",
    "setErr",
    "assistantThreadName",
    "applyAssistant",
    // The task pipeline window's factory call is inside this slice (public/assistant.js:9516-9522, between the
    // settings marker and the talking-to-the-server one), so the bag it builds names the page's two initiative
    // openers too. Both are declared ABOVE the slice in public/assistant.js, which is why they are handed in here;
    // queueAct and openQueueWaveSuggest come out of the queue-cards factory the slice itself runs, so they are not
    // parameters and their stubs are in that factory's return below. Neither opener runs here - the object is built
    // at slice load, so each has to resolve.
    "openInitiativeCard",
    "openInitiativesTab",
    "assistantStateHome",
    `${region}; return { renderAssistantSettings, renderWatchdog, FIRST_ASSISTANT };`,
  )(
    document,
    { getItem: () => null, setItem: () => {} },
    state,
    esc,
    () => false,
    () => null,
    { attach() {} },
    (hid) => document.getElementById(hid),
    () => ({ nodeType: 1 }),
    () => {},
    // The page's own factory, not a stub: it refuses a bag with a dependency missing and names the one it lost, and
    // that refusal is only worth anything here if the real one runs. queueAct and openQueueWaveSuggest come out of
    // the queue-cards factory above it in the slice, so the stub has to return them.
    {
      WMApp: {
        queueCards: () => ({ queueAct: () => {}, openQueueWaveSuggest: () => {} }),
        taskPipelineWindow: taskPipelineWindowFactory(),
      },
    },
    async () => ({}),
    () => {},
    (t) => t,
    () => {},
    () => {},
    () => {},
    () => state,
  );
  api.renderAssistantSettings(id, true);
  return hosts.get(id === "assistant-1" ? "as-settings" : `as-settings-${id.replace(/^assistant-/, "")}`).innerHTML;
}

const esc = (v) =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const count = (html, needle) => html.split(needle).length - 1;

function groupOf(html, heading) {
  const at = html.indexOf(`<h4>${heading}</h4>`);
  assert.ok(at > 0, `the HTML carries a ${heading} group`);
  const next = html.indexOf('<div class="as-group">', at + 10);
  return html.slice(at, next > at ? next : html.length);
}

test("the pane draws the sweep clock read-only - its writer is the Settings > General row - and the wake-every field is the plain heartbeat", () => {
  const records = [
    { id: "assistant-1", name: "Assistant #1", threadId: "panel-assistant", rules: [], wakeEveryMinutes: 0 },
    {
      id: "assistant-2",
      name: "Assistant #2",
      threadId: "panel-assistant-2",
      rules: [],
      wakeEveryMinutes: 45,
      profile: { path: "assistants/assistant-2/settings.json" },
      queueSweepMinMinutes: 30,
      queueSweepMaxMinutes: 240,
      queueSweepBackoff: 1.5,
    },
  ];
  const own = paneFor(records, "assistant-2");
  const cadence = groupOf(own, "Its cadence");
  // ONE interval control, drawn READ-ONLY: the clock line carries the stored numbers and names its one writer.
  assert.match(cadence, /data-as-sweepclock="assistant-2"/, "the clock line names the assistant it describes");
  assert.match(cadence, /floor <b>30<\/b> min/, "the floor reads the stored number");
  assert.match(cadence, /ceiling <b>240<\/b> min/, "with its ceiling beside it");
  assert.match(cadence, /backoff <b>1\.5<\/b>/, "and its backoff");
  assert.match(cadence, /read-only/, "read-only, said plainly");
  assert.match(cadence, /edited in Settings &gt; General/, "with the pane that writes it named");
  assert.equal(count(cadence, "as-sweepclock="), 1, "exactly one clock line");
  // The float carries no writer for the three: the one writer is the General row, which draws the inputs and
  // posts all three fields through the profile route.
  assert.doesNotMatch(cadence, /as-sweep-min-|as-sweep-max-|as-sweep-back-/, "the float draws no sweep inputs");
  assert.doesNotMatch(cadence, /data-as-sweepsave/, "and no save for the three");
  const windowSrc = readFileSync(new URL("../public/settings-window.js", import.meta.url), "utf8");
  assert.match(windowSrc, /gsweep-min-/, "the General row draws the floor input");
  assert.match(windowSrc, /data-gsweep-save/, "with its own save");
  assert.match(windowSrc, /function saveGeneralSweep\(/, "which posts the three fields");
  // The wake-every field is drawn PLAINLY as the unconditional heartbeat only - not a second interval control.
  assert.match(cadence, /heartbeat/, "the standing wake is labelled the heartbeat");
  assert.match(cadence, /<input[^>]*data-as-cadfor="assistant-2"[^>]*value="45"/, "the stored heartbeat still opens in its box");
  assert.match(cadence, /0 means no heartbeat/, "0 is explained as none");
  assert.match(cadence, /sweep floor above is what actually gates a look/i, "and the line says what actually gates a look");
  // No second interval phrasing: the old "wake every N minutes" knob is gone from the group.
  assert.doesNotMatch(cadence, /wake every/i, "no interval wording is left on the heartbeat");
  // The three are profile fields, written by the General row - never a data-as-set knob here.
  assert.doesNotMatch(cadence, /data-as-set=/, "no sweep field is drawn as a settings knob");
  // Assistant #1, nothing stored: the clock reads the DEFAULTS in words, not frozen numbers.
  const firstCadence = groupOf(paneFor(records, "assistant-1"), "Its cadence");
  assert.match(firstCadence, /data-as-sweepclock="assistant-1"/, "the clock is drawn for #1 too");
  assert.match(firstCadence, /floor <b>30 \(default\)<\/b> min/, "an unset floor names its default");
  assert.match(firstCadence, /ceiling <b>180 \(default\)<\/b> min/, "and the ceiling its own");
  assert.match(firstCadence, /backoff <b>1\.00 \(default\)<\/b>/, "and the backoff its own");
  assert.match(firstCadence, /<input[^>]*data-as-cadfor="assistant-1"[^>]*value="0"/, "and the heartbeat is 0: none");
});

test("checkQueueIdle running before checkCadence still advances exponential sweep backoff", async (t) => {
  const { assistant } = await panel(t);
  await t.seedRow("queued");
  assistant.saveProfile(PRIMARY_ASSISTANT, { queueSweepMinMinutes: 30, queueSweepMaxMinutes: 180, queueSweepBackoff: 2.0 });
  const start = assistant.bootedAt;
  const pass = (min) => {
    const idle = assistant.checkQueueIdle(start + min * MINUTE, []);
    const cad = assistant.checkCadence(start + min * MINUTE);
    return { idle, cad };
  };

  // Look 1 at 30m takes the mark, interval remains 30.
  const p1 = pass(30);
  assert.ok(p1.idle, "first idle pass fires");
  assert.equal(p1.cad, null, "cadence shares the clock and does not double-wake");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "first look leaves interval at floor");

  // Look 2 at 60m backs off 30 -> 60.
  const p2 = pass(60);
  assert.ok(p2.idle, "second idle pass fires at 60m");
  assert.equal(p2.cad, null, "still one wake");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 60, "backoff advanced 30 -> 60");

  // At 90m (only 30m after 60m), neither fires because interval is now 60m.
  const p90 = pass(90);
  assert.equal(p90.idle, null, "idle failsafe respects backed-off 60m interval");
  assert.equal(p90.cad, null, "cadence also waits until 120m");

  // Look 3 at 120m backs off 60 -> 120.
  const p3 = pass(120);
  assert.ok(p3.idle, "third pass fires at 120m");
  assert.equal(p3.cad, null);
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 120, "backoff advanced 60 -> 120");
});
