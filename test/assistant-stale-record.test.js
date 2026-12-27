// WHAT COUNTS AS A LIVE RECORD (board stall, 2026-12-26).
//
// MEASURED. The assistant thread carried records that read `running` with nothing behind them: `panel-assistant-3`
// held one whose `lastActiveAt` was 15,442 minutes old (ten and a half days) under every turn from 55 to 70, and
// `panel-assistant-5` held one 2,949 minutes old that was created that same hour. `assistantLive()` answered true
// for any record whose status read `running`, so the cadence driver treated it as a turn in progress and reset both
// of its clocks on every five second pass (lib/assistant/queue-ops.js `checkCadence`). The result was twenty two
// hours with no cadence wake at all, on a board of three assistants, while the store held live-looking records the
// whole time.
//
// The two directions this file pins, in the brief's own words:
//   A. cadence wakes RESUME with a planted stale record present;
//   B. a live run is NEVER reaped and never treated as stale.
// Plus the two actuator facts that made the first version invisible: the watchdog judges every live record on a
// thread rather than the newest one, and its stop goes through `endRun`, the method POST /api/jobs/stop reaches.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { ASSISTANT_DIRECTOR_ID } from "../lib/roles.js";
import { STALE_RECORD_FLOOR_MS, staleBoundMs, staleLiveRecord } from "../lib/stale-record.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));

// One panel, one fake board. The store answers `list()` from `board`, records every `endRun`, and records every
// `create` the wake path makes; nothing here reaches a gateway or a real job store.
async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-stale-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(
    assistantFile,
    JSON.stringify({ version: 2, settings: { enabled: true, quietSeconds: 240 }, notes: "", rules: [], watches: [], alerts: [], journal: [] }),
  );
  const board = [];
  const created = [];
  const ended = [];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, defaultCwd: dir },
    jobs: {
      list: () => board,
      firstOfThread: () => null,
      create: async (body) => {
        created.push(body);
        return { id: `job-${created.length}`, ...body };
      },
      endRun: async (id, opts = {}) => {
        ended.push({ id, ...opts });
        const row = board.find((j) => j.id === id);
        if (row) {
          row.status = "interrupted";
          row.termination = { by: opts.by || "reader" };
        }
        return { ok: true, id };
      },
    },
    getProjects: () => [],
    getRows: () => [],
    onLog: () => {},
  });
  const said = [];
  assistant.say = async (text, opts = {}) => {
    said.push({ text: String(text), assistantId: opts.assistantId || null });
    return { id: `said-${said.length}` };
  };
  t.after(async () => {
    if (assistant.wakeTimer) clearTimeout(assistant.wakeTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    if (assistant.persistTimer) clearTimeout(assistant.persistTimer);
    if (assistant.settleTimer) clearTimeout(assistant.settleTimer);
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  // The director is the role with a standing twenty minute cadence, which is the clock this finding is about.
  assistant.createAssistant({ roleId: ASSISTANT_DIRECTOR_ID });
  const who = "assistant-2";
  const thread = assistant.threadOf(who);
  return { assistant, board, created, ended, said, who, thread };
}

// The exact shape the store carried: green on the board, silent for ten days, no question and no approval.
const planted = (thread, days = 10) => ({
  id: "stale-1",
  thread,
  status: "running",
  startedAt: new Date(Date.now() - days * DAY).toISOString(),
  lines: [{ kind: "tool", text: "💻 terminal · npm run build", at: Date.now() - days * DAY }],
  // The field that made the board look stalled and says nothing about the run. It is deliberately days old too.
  lastActiveAt: Date.now() - days * DAY,
});

test("the bound is the quiet window times four, floored at thirty minutes", () => {
  assert.equal(staleBoundMs(), STALE_RECORD_FLOOR_MS);
  assert.equal(staleBoundMs(240), 30 * MINUTE, "four 240s windows are below the floor, so the floor wins");
  assert.equal(staleBoundMs(900), 60 * MINUTE, "a wider quiet window widens the bound by the same factor");
  assert.equal(STALE_RECORD_FLOOR_MS, 30 * MINUTE);
});

test("a record silent for ten days is not live; a record that just spoke is", async (t) => {
  const { assistant, board, who, thread } = await panel(t);
  assert.equal(assistant.assistantLive(who), false, "an empty thread has nothing live");
  board.push(planted(thread));
  assert.equal(assistant.assistantLive(who), false, "the planted ten day old record is a corpse with the word running");
  assert.equal(assistant.staleTurnsOf(who).length, 1, "and it is named as stale rather than merely ignored");

  board.length = 0;
  board.push({ ...planted(thread), lines: [{ kind: "text", text: "still going", at: Date.now() }], startedAt: new Date(Date.now() - 10 * DAY).toISOString() });
  assert.equal(assistant.assistantLive(who), true, "a run that spoke just now is live however old its start");
  assert.equal(assistant.staleTurnsOf(who).length, 0);
});

test("A. the cadence wakes with a planted stale record present", async (t) => {
  const { assistant, board, who, thread, said } = await panel(t);
  board.push(planted(thread));
  const start = assistant.bootedAt;
  assert.equal(assistant.assistantLive(who, start + 21 * MINUTE), false, "the corpse does not hold the clock");
  const due = assistant.checkCadence(start + 21 * MINUTE);
  assert.deepEqual(due, { assistantId: who, minutes: 20 }, "the twenty minute look comes due with the corpse on the board");
  await wait();
  assert.equal(said.length, 1, "and the turn was started");
  assert.equal(said[0].assistantId, who);
});

test("B. a live run is never treated as stale: the cadence stays held behind it", async (t) => {
  const { assistant, board, who, thread } = await panel(t);
  board.push({
    id: "live-1",
    thread,
    status: "running",
    startedAt: new Date(Date.now() - 3 * MINUTE).toISOString(),
    lastEventAt: Date.now() - 30_000,
    lines: [{ kind: "tool", text: "💻 terminal · npm run test:changed", at: Date.now() - 30_000 }],
  });
  const start = assistant.bootedAt;
  assert.equal(assistant.assistantLive(who, start + 21 * MINUTE), true);
  assert.equal(assistant.checkCadence(start + 21 * MINUTE), null, "a turn in progress is its own clock");
  assert.equal(assistant.staleTurnsOf(who, start + 21 * MINUTE).length, 0);
});

test("a parked question is never stale, even ten days in: it is a wait a person can answer", async (t) => {
  const { assistant, board, who, thread } = await panel(t);
  const row = planted(thread);
  row.question = { requestId: "q-1", question: "which branch?", choices: ["main", "release"] };
  board.push(row);
  assert.equal(assistant.assistantLive(who), true, "the parked turn still holds its thread");
  assert.equal(assistant.staleTurnsOf(who).length, 0);
  assert.deepEqual(assistant.supervise().stalledTurns, [], "and the watchdog does not stop the card the reader is about to press");
});

test("the watchdog judges every live record on the thread, not just the newest, and stops it through endRun", async (t) => {
  const { assistant, board, who, thread, ended } = await panel(t);
  // The newest live record is fresh: the `find()` this replaces would have judged THIS one and never looked at the
  // corpse behind it, which is how a second record kept `assistantLive()` true for ever.
  board.push({
    id: "fresh-1",
    thread,
    status: "running",
    startedAt: new Date(Date.now() - 2 * MINUTE).toISOString(),
    lastEventAt: Date.now() - 10_000,
    lines: [{ kind: "tool", text: "working", at: Date.now() - 10_000 }],
  });
  board.push(planted(thread));
  assert.equal(assistant.assistantLive(who), true, "the fresh record keeps the thread live");
  const out = assistant.supervise();
  assert.deepEqual(out.stalledTurns, [{ assistantId: who, thread, turnId: "stale-1" }], "the corpse is the one stopped");
  assert.equal(ended.length, 1, "and the stop is a real call, not an optional chain over a method that does not exist");
  assert.equal(ended[0].id, "stale-1");
  assert.equal(ended[0].by, "watchdog");
  assert.match(ended[0].why, /nothing on the run's stream/);
  assert.equal(assistant.assistantLive(who), true, "the fresh record is still live after the corpse is settled");
});

test("a watchdog stop that cannot land is journalled and does not throw", async (t) => {
  const { assistant, board, who, thread } = await panel(t);
  assistant.jobs.endRun = async () => {
    throw new Error("gateway said no");
  };
  board.push(planted(thread));
  assert.doesNotThrow(() => assistant.supervise());
  await wait(50);
  assert.ok(
    assistant.journal.some((j) => /could not stop turn stale-1: gateway said no/.test(j.text)),
    "the refusal is on the record instead of in an unhandled rejection",
  );
});

test("the stale predicate reads the run's own clock, never the session's lastActiveAt", () => {
  const now = Date.now();
  const fresh = {
    status: "running",
    startedAt: new Date(now - MINUTE).toISOString(),
    lastEventAt: now - 1000,
    lastActiveAt: now - 10 * DAY,
  };
  assert.equal(staleLiveRecord(fresh, now), false, "a ten day old lastActiveAt on a run that just spoke is not staleness");
  const corpse = { status: "running", startedAt: new Date(now - 10 * DAY).toISOString(), lastActiveAt: now - 10 * DAY };
  assert.equal(staleLiveRecord(corpse, now), true);
  assert.equal(staleLiveRecord({ ...corpse, status: "done" }, now), false, "a settled record is not a live record");
  assert.equal(staleLiveRecord({ status: "running" }, now), false, "a record with no clock at all cannot be judged");
});
