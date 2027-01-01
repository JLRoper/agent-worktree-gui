// THE DAILY CLOCK (queue row 1112): per assistant, local wall-clock times that put the sweep's interval back on
// its floor and read the queue, once a day.
//
// The reader asked: "can the watch for each agent-worktree-gui assistant wake it up at specific times? like have
// the watches wake up each of the assistants at 6:30am every day such that it resets their queue backoff down to
// their floor minutes? maybe even trigger a queue resweep immediately". The sentry was elapsed-minutes only, so
// a backoff that had grown during a quiet night stayed there through the morning. This file is the contract for
// the pass (lib/assistant/queue-ops.js `checkWakeTimes`), the store (lib/assistant/wake-times.js, read and
// written through lib/assistant/profile.js) and the pane row (public/assistant.js `wakeTimesFieldsHtml`):
//
//   1. A STORED 06:30 FIRES ONCE AND ONLY ONCE on a simulated 06:30: the first tick that finds today's
//      occurrence past and unrecorded delivers it, and a second tick in that minute delivers nothing.
//   2. CATCH UP EXACTLY ONCE. A tick at 06:31 with no recorded fire delivers the 06:30 look (a panel that was
//      down at the minute, or an assistant that was mid-turn); a second tick at 06:31 does not. Never a burst.
//   3. NEVER DURING A TURN. A live run of that assistant leaves the occurrence unrecorded and the clocks
//      untouched, so the pending look arrives at the next tick after the turn ends - deferred, not swallowed.
//   4. THE FLOOR, SAID IN THE JOURNAL. The fire writes `bounds.min` into the assistant's sweep interval - a
//      backed-off interval comes back to the floor - and the journal says "the 06:30 look".
//   5. AN EVENT, NEVER A RULE LEVEL. The wake carries WAKE_CLOCK_RULE, which is deliberately NOT in
//      SWEEP_WAKE_RULES, so neither a reader's rule level nor the hour's budget can refuse the one look a day
//      the reader asked for.
//   6. REFUSAL BY NAME. "6:5", "25:00" and "0630" are each refused with a sentence naming wakeTimes and the
//      value it rejected, seven times is refused, and a profile saved through the normal path keeps its list.
//   7. THE PANE. The float's cadence group draws a "wake at" row - a time input, an Add, one Remove per stored
//      time - and one line saying exactly what it does at that local time, once a day.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { RULE_DEFS, SWEEP_WAKE_RULES } from "../lib/assistant/config.js";
import {
  WAKE_CLOCK_RULE,
  WAKE_TIMES_MAX,
  isWakeTime,
  pickWakeTimes,
  wakeTimesRefusal,
} from "../lib/assistant/wake-times.js";
import { PRIMARY_ASSISTANT } from "../lib/assistants.js";
import { post, sliceRegion, startPanel, taskPipelineWindowFactory } from "../tools/panel-testkit.mjs";

// A local instant, built the way the pass reads it: the clock is the reader's wall clock, so 06:30 means 06:30
// LOCAL on December 15 2026 whatever the machine's zone is.
const at = (day, h, m, s = 0) => new Date(2026, 11, day, h, m, s, 0).getTime();

async function panel(t, { dir: given = null } = {}) {
  const dir = given || (await mkdtemp(path.join(os.tmpdir(), "wtgui-wake-times-")));
  const assistantFile = path.join(dir, "assistant.json");
  if (!given) {
    await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  }
  const said = [];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, defaultCwd: dir },
    jobs: {
      list: () => [],
      firstOfThread: () => null,
      create: async (body) => ({ id: `job-${said.length + 1}`, ...body }),
      stop: async () => ({ ok: true }),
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
    if (!given) await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { assistant, dir, said, profileFile: (id = PRIMARY_ASSISTANT) => path.join(dir, "assistants", id, "settings.json") };
}

// ---- 1. a stored 06:30 fires once and only once on a simulated 06:30 --------------------------------------

test("a stored 06:30 fires once and only once on a simulated 06:30", async (t) => {
  const { assistant } = await panel(t);
  assistant.saveProfile(PRIMARY_ASSISTANT, { wakeTimes: ["06:30"] });
  // 06:29 is still ahead: nothing fires.
  assert.equal(assistant.checkWakeTimes(at(15, 6, 29)), null, "one minute before the time, nothing runs");
  // 06:30 fires: one look, the floor, and the reason says why.
  const fired = assistant.checkWakeTimes(at(15, 6, 30));
  assert.equal(fired.wakeTime, "06:30");
  assert.equal(fired.minutes, 30, "the interval the look leaves in force is the floor (30 min)");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30);
  assert.equal(assistant.pendingWake.length, 1, "exactly one look is queued");
  assert.match(String(assistant.pendingWake[0].reason), /^\[clock\] the 06:30 look/);
  // A second tick in the same minute - and every later tick that day - delivers nothing.
  assert.equal(assistant.checkWakeTimes(at(15, 6, 30, 30)), null, "the same minute cannot fire twice");
  assert.equal(assistant.checkWakeTimes(at(15, 23, 59)), null, "nor can any later minute of the same day");
  assert.equal(assistant.pendingWake.length, 1, "still exactly one look");
  // The next local day is a new occurrence: the clock fires again.
  assert.equal(assistant.checkWakeTimes(at(16, 6, 30)).wakeTime, "06:30", "tomorrow's 06:30 fires again");
  assert.equal(assistant.pendingWake.length, 2, "one more look, not a burst");
});

// ---- 2. catch up exactly once ------------------------------------------------------------------------------

test("a tick at 06:31 with no recorded fire delivers the look, and a second tick at 06:31 does not", async (t) => {
  const { assistant } = await panel(t);
  assistant.saveProfile(PRIMARY_ASSISTANT, { wakeTimes: ["06:30"] });
  // The minute itself passed with nothing running (a panel that was down, or a turn in flight): the next tick is
  // the delivery, because the test is "today's occurrence is past and unrecorded", not "the minute matches".
  const fired = assistant.checkWakeTimes(at(15, 6, 31));
  assert.equal(fired.wakeTime, "06:30", "the 06:30 look is delivered by the 06:31 tick");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "and the interval is on the floor");
  // The second tick at 06:31 has a recorded fire to read, so it delivers nothing: catch up ONCE, never a burst.
  assert.equal(assistant.checkWakeTimes(at(15, 6, 31, 30)), null, "a second tick at 06:31 does not fire it again");
  assert.equal(assistant.pendingWake.length, 1, "one look, not two");
});

// ---- 3. never during a turn: the occurrence waits, and is delivered when the turn ends ----------------------

test("a fire while a turn is live is deferred, and delivered when the turn ends - never swallowed", async (t) => {
  const { assistant } = await panel(t);
  assistant.saveProfile(PRIMARY_ASSISTANT, { wakeTimes: ["06:30"] });
  // A backed-off interval and a live turn: the occurrence must survive both.
  assistant.sweepInterval.set(PRIMARY_ASSISTANT, 180);
  assistant.assistantLive = () => true;
  assert.equal(assistant.checkWakeTimes(at(15, 6, 30)), null, "a live turn defers the look");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 180, "and leaves the clocks alone");
  assert.equal(assistant.pendingWake.length, 0, "nothing is queued into the live turn");
  assert.equal(assistant.wakeTimesFired.size, 0, "and nothing is recorded, so the occurrence survives");
  // The turn ends; the next tick delivers the pending look, once, on the floor.
  assistant.assistantLive = () => false;
  const fired = assistant.checkWakeTimes(at(15, 6, 30, 5));
  assert.equal(fired.wakeTime, "06:30", "the pending 06:30 look is delivered after the turn");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 30, "with the interval back on the floor");
});

// ---- 4. the fire writes the floor, and the journal says the 06:30 look --------------------------------------

test("the fire writes the floor into the sweep interval, and the journal says the 06:30 look", async (t) => {
  const { assistant } = await panel(t);
  assistant.saveProfile(PRIMARY_ASSISTANT, { wakeTimes: ["06:30"], queueSweepMinMinutes: 45, queueSweepMaxMinutes: 180, queueSweepBackoff: 2 });
  assistant.sweepInterval.set(PRIMARY_ASSISTANT, 180); // the backoff grew overnight
  const fired = assistant.checkWakeTimes(at(15, 6, 30));
  assert.equal(fired.minutes, 45, "the STORED floor is what the morning look puts back");
  assert.equal(assistant.sweepInterval.get(PRIMARY_ASSISTANT), 45, "a backed-off interval comes back to the floor");
  const journal = assistant.journal.filter((j) => j.kind === "cadence").map((j) => j.text).join("\n");
  assert.match(journal, /the 06:30 look/);
  assert.match(journal, /the sweep is back at its floor \(45 min\)/, "the line says what the look did");
});

// ---- 5. the scheduled wake is an EVENT: no rule level and no budget can refuse it ---------------------------

test("the scheduled wake is an EVENT: no rule level or budget can refuse it", async (t) => {
  // The class: the rule is deliberately NOT one of the sentry's sweeps, and it is not a tunable rule at all.
  assert.equal(WAKE_CLOCK_RULE, "wakeclock");
  assert.equal(SWEEP_WAKE_RULES.has(WAKE_CLOCK_RULE), false, "wakeclock is not in SWEEP_WAKE_RULES - it is an event");
  assert.equal("wakeclock" in RULE_DEFS, false, "and it is not a rule with a level: there is nothing to refuse it by");
  const { assistant } = await panel(t);
  assistant.saveProfile(PRIMARY_ASSISTANT, { wakeTimes: ["06:30"] });
  // The hour's budget, spent: the sentry's own sweeps would be refused now...
  assistant.wakes = Array.from({ length: 120 }, () => Date.now());
  const cap = assistant.settingsFor(PRIMARY_ASSISTANT).maxWakesPerHour;
  assert.ok(assistant.wakes.length >= cap, "the hour's budget is spent");
  const refused = assistant.wake("a sweep at the cap", null, "quiet", { assistantId: PRIMARY_ASSISTANT });
  assert.equal(refused.queued, false, "a sweep wake is refused at the cap");
  assert.equal(refused.refused, "budget");
  // ...and the clock's look still goes: it is an event, and an event is never refused.
  const fired = assistant.checkWakeTimes(at(15, 6, 30));
  assert.equal(fired.wakeTime, "06:30", "the clock's look is delivered at the cap");
  const wake = assistant.pendingWake[assistant.pendingWake.length - 1];
  assert.equal(wake.rule, WAKE_CLOCK_RULE, "filed under its own event rule");
  assert.match(String(wake.reason), /^\[clock\] the 06:30 look/);
});

// ---- 6. refusal by name ------------------------------------------------------------------------------------

test("6:5, 25:00 and 0630 are each refused BY NAME, more than six is refused, and nothing is written", async (t) => {
  const { assistant, profileFile } = await panel(t);
  const refused = (value, pattern) => {
    assert.throws(
      () => assistant.saveProfile(PRIMARY_ASSISTANT, { wakeTimes: value }),
      (err) => {
        assert.match(err.message, pattern);
        return err.code === "wake-times";
      },
    );
  };
  refused(["6:5"], /wakeTimes: "6:5" is not a 24-hour HH:MM time/);
  refused(["25:00"], /wakeTimes: "25:00" is not a 24-hour HH:MM time/);
  refused(["0630"], /wakeTimes: "0630" is not a 24-hour HH:MM time/);
  refused(["06:30", "07:00", "08:00", "09:00", "10:00", "11:00", "12:00"], /wakeTimes may hold at most 6 times - got 7/);
  // Nothing was written by any of that: the refusal names the key before the file is touched.
  await assert.rejects(() => readFile(profileFile()), "no profile file exists after a refused save");
  // The pure validator agrees, and the storable forms are storable.
  assert.equal(WAKE_TIMES_MAX, 6);
  assert.equal(wakeTimesRefusal(["06:30", "18:00"]), null);
  assert.equal(wakeTimesRefusal(["06:30", "06:30"]), null, "duplicates are not a refusal - they collapse");
  assert.equal(isWakeTime("6:5"), false);
  assert.equal(isWakeTime("06:30"), true);
  assert.deepEqual(pickWakeTimes(["18:00", "06:30", "06:30"]), ["06:30", "18:00"], "reads deduplicated, in order");
  assert.deepEqual(pickWakeTimes(["6:5", "25:00", "0630"]), [], "a hand edit drops bad entries rather than storing them");
});

// ---- 7. the normal save path keeps the list, across a save and a restart -----------------------------------

test("a profile saved through the normal path keeps its wakeTimes, across a save and a restart", async (t) => {
  const first = await panel(t);
  first.assistant.saveProfile(PRIMARY_ASSISTANT, { wakeTimes: ["06:30", "18:00"] });
  // A later save that never mentioned the list keeps it: a save writes the whole profile, and a dropped list
  // would quietly stop the reader's clock.
  first.assistant.saveProfile(PRIMARY_ASSISTANT, { wakeEveryMinutes: 20, queueSweepMinMinutes: 15 });
  const stored = JSON.parse(await readFile(first.profileFile(), "utf8"));
  assert.deepEqual(stored.wakeTimes, ["06:30", "18:00"], "the list survived the second save");
  // A restart (a second Assistant over the same directory) reads it off the file...
  const second = await panel(t, { dir: first.dir });
  assert.deepEqual(second.assistant.profileOf(PRIMARY_ASSISTANT).wakeTimes, ["06:30", "18:00"]);
  // ...and the restarted panel's clock fires both times the same day, once each.
  assert.equal(second.assistant.checkWakeTimes(at(15, 6, 30)).wakeTime, "06:30");
  assert.equal(second.assistant.checkWakeTimes(at(15, 18, 0)).wakeTime, "18:00");
  // Clearing the list takes the key out rather than storing an empty array.
  second.assistant.saveProfile(PRIMARY_ASSISTANT, { wakeTimes: null });
  const cleared = JSON.parse(await readFile(second.profileFile(), "utf8"));
  assert.ok(!("wakeTimes" in cleared), "a cleared list leaves no key behind");
  assert.deepEqual(second.assistant.profileOf(PRIMARY_ASSISTANT).wakeTimes, []);
});

// ---- 8. the route the pane posts to: stored, and refused by name -------------------------------------------

test("the profile route stores the list and refuses a bad time by name, on a running panel", async (t) => {
  const panel = await startPanel({});
  t.after(() => panel.stop());
  const ask = (body) => post(panel.base, "/api/assistant/profile", { body: { assistantId: PRIMARY_ASSISTANT, ...body } });

  const bad = await ask({ wakeTimes: ["6:5"] });
  assert.equal(bad.status, 400, bad.text.slice(0, 200));
  assert.match(bad.json.error, /wakeTimes: "6:5" is not a 24-hour HH:MM time/);
  const seven = await ask({ wakeTimes: ["06:30", "07:00", "08:00", "09:00", "10:00", "11:00", "12:00"] });
  assert.equal(seven.status, 400);
  assert.match(seven.json.error, /wakeTimes may hold at most 6 times - got 7/);

  const good = await ask({ wakeTimes: ["06:30"] });
  assert.equal(good.status, 200, good.text.slice(0, 200));
  // The pane's own read carries what was stored, so the row opens on the reader's times.
  const state = await (await fetch(`${panel.base}/api/assistant`)).json();
  assert.deepEqual(state.assistants.find((a) => a.id === PRIMARY_ASSISTANT).wakeTimes, ["06:30"]);
});

// ---- 9. the pane draws the wake-at row ----------------------------------------------------------------------

// The float's settings region, sliced and run the way test/queue-sweep-backoff.test.js runs it, so the group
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
    // The page hands the state accessor to the pane it builds (bug #23); the slice reads the page's state through it.
    "assistantStateHome",
    `${region}; return { renderAssistantSettings, renderWatchdog, FIRST_ASSISTANT };`,
  )(
    document,
    { getItem: () => null, setItem: () => {} },
    state,
    (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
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

const count = (html, needle) => html.split(needle).length - 1;

function groupOf(html, heading) {
  const at = html.indexOf(`<h4>${heading}</h4>`);
  assert.ok(at > 0, `the HTML carries a ${heading} group`);
  const next = html.indexOf('<div class="as-group">', at + 10);
  return html.slice(at, next > at ? next : html.length);
}

test("the wake-at row draws with a time input, an Add, a Remove per time, and one line saying what it does", () => {
  const records = [
    { id: "assistant-1", name: "Assistant #1", threadId: "panel-assistant", rules: [], wakeEveryMinutes: 0 },
    { id: "assistant-2", name: "Assistant #2", threadId: "panel-assistant-2", rules: [], wakeEveryMinutes: 45, wakeTimes: ["06:30", "18:00"] },
  ];
  const cadence = groupOf(paneFor(records, "assistant-2"), "Its cadence");
  // The row itself: a LOCAL time input, an Add, and one Remove per stored time.
  assert.match(cadence, /<input type="time"[^>]*id="as-waketime-2"[^>]*data-as-waketimebox="assistant-2"/, "the time input is drawn");
  assert.match(cadence, /data-as-waketimeadd="assistant-2"/, "with the Add");
  assert.equal(count(cadence, "data-as-waketimerm="), 2, "one Remove per stored time");
  assert.match(cadence, /data-as-waketimerm="assistant-2" data-as-waketake="06:30"/);
  assert.match(cadence, /data-as-waketimerm="assistant-2" data-as-waketake="18:00"/);
  // ...and exactly ONE line saying exactly what it does at that local time.
  assert.equal(
    count(cadence, "At this local time the assistant resets its sweep interval to its floor and looks at its queue immediately, once a day"),
    1,
    "one line says what the clock does",
  );
  // The empty state is said, not implied.
  const first = groupOf(paneFor(records, "assistant-1"), "Its cadence");
  assert.match(first, /no wake times yet/, "an assistant with no times says so");
  assert.equal(count(first, "data-as-waketimerm="), 0);
});

// ---- 10. the sentry drives the pass on its own tick ---------------------------------------------------------

test("the sentry drives the pass on its own tick, with its own catch", () => {
  const libSrc = readFileSync(new URL("../lib/assistant.js", import.meta.url), "utf8");
  assert.match(libSrc, /this\.checkWakeTimes\(this\.nowMs\(\)\)/, "the sentry calls the pass each tick");
  assert.match(libSrc, /the daily clock check failed/, "and a clock that cannot be read does not stop the other passes");
});
