// THE QUEUE SWEEP'S BACKOFF: a floor, a ceiling and a multiplier between them.
//
// The reader's words (queue row 1109): "a queuesweep backoff rate. where I set upper and lower time boundaries,
// backoff multiplier (can accept 2 decimal places). The backoff multiplier applies when the queuesweep turns up
// empty ..."
//
// ...and the reader's CORRECTION (queue row 1110, 2026-12-15), which this file now pins: "the user is currently
// waking up the assistant after every time I speak... I really meant just that the queue sweep goes to the
// minimum time window". So a message from the reader resets the interval to the floor and SCHEDULES NOTHING:
// no wake, no sweep behind the answer, no second turn.
//
// What this file is the contract for, in that order:
//
//   1. THE DEFAULTS ARE 30 AND 180. With none of the three stored, a fresh install reads floor 30 minutes,
//      ceiling 180 minutes and backoff 1.00 whatever the panel's other clocks say: the read no longer follows
//      `wakeEveryMinutes` or `queueIdleMinutes`, and a fresh install no longer backs off to a whole day.
//   2. AN EMPTY SWEEP MULTIPLIES, AND STOPS AT THE CEILING. A sweep that found nothing to start grows the interval;
//      the next one grows it again, and no interval ever passes the ceiling.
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
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { addTask, setTaskState, writeQueueFile } from "../lib/assistant/queue.js";
import { nextSweepMinutes, sweepBounds, sweepFieldsFor } from "../lib/assistant/sweep-backoff.js";
import { PRIMARY_ASSISTANT } from "../lib/assistants.js";
import { post, startPanel } from "../tools/panel-testkit.mjs";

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
  withCadence(assistant, 30, { queueSweepMinMinutes: 30, queueSweepMaxMinutes: 75, queueSweepBackoff: 2.0 });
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
  withCadence(assistant, 30, { queueSweepMinMinutes: 30, queueSweepMaxMinutes: 240, queueSweepBackoff: 2.0 });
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
