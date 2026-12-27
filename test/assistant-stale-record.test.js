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
import { STALE_RECORD_FLOOR_MS, recordHasSpoken, silentLiveTurn, staleBoundMs, staleLiveRecord } from "../lib/stale-record.js";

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

// ---- THE BOUND ON A TURN, NOT ON ITS START (row KEY-741984, 2026-12-27) ------------------------------------------
//
// The reaper landed for the board stall read `startedAt` as a silence, so a live turn that had not written its first
// line was a corpse: the cadence driver stopped restarting its clock behind it and called the assistant due twenty
// minutes in, which opens a second turn behind a running one (test/assistant-director.test.js, "a live turn is the
// clock"). `silentLiveTurn` is the same bound on the same number, asked only of a record that carries its own
// silence. Both directions are pinned here: the turn that has not spoken is not reaped, and the run that spoke and
// stopped - the fifteen hour shape - still is.

test("a turn that has not written its first line is not stale: no silence to judge, so the clock stays held", async (t) => {
  const { assistant, board, who, thread, ended } = await panel(t);
  // The shape the store holds between the run starting and its first line: live, its start long past, nothing said.
  board.push({ id: "live-1", thread, status: "running", startedAt: new Date(Date.now() - 500 * MINUTE).toISOString(), lines: [] });
  const now = Date.now();
  assert.equal(recordHasSpoken(board[0]), false, "there is no event and no line on it");
  assert.equal(silentLiveTurn(board[0], now), false, "and a record with no silence is not called silent");
  assert.equal(assistant.assistantLive(who, now), true, "the turn in flight is the clock");
  assert.equal(assistant.staleTurnsOf(who, now).length, 0, "and the stale-record reaper has nothing to stop");
  assert.equal(ended.length, 0, "so no stop was asked for and no second turn is behind it");
  // The turn watchdog's own quiet clock (lib/assistant.js:5466-5480) is a DIFFERENT reader: it stops a turn that
  // produced nothing at all, which is the proper end for a run that never wrote its init line. This row does not
  // touch it, by the brief's own lane.
});

test("a run that spoke and then went quiet is still reaped: the fifteen hour shape is not the no-line shape", async (t) => {
  const { assistant, board, who, thread, ended } = await panel(t);
  // 02:18:14Z, then fifteen hours forty-four minutes with nothing: the run carried an init line and a last event
  // at that instant, and both are far older than the bound.
  const spokeAt = Date.now() - 15 * 60 * MINUTE;
  board.push({
    id: "stalled-1",
    thread,
    status: "running",
    startedAt: new Date(spokeAt).toISOString(),
    lastEventAt: spokeAt,
    lines: [{ kind: "init", text: "run run_870adbdc · session panel-assistant-2 · turn 12", at: spokeAt }],
  });
  const now = Date.now();
  assert.equal(recordHasSpoken(board[0]), true, "it spoke, and the record dates the silence");
  assert.equal(silentLiveTurn(board[0], now), true, "so the same bound still calls it a corpse");
  assert.equal(assistant.assistantLive(who, now), false, "it does not hold the clock");
  assert.equal(assistant.staleTurnsOf(who, now).length, 1);
  const out = assistant.supervise();
  assert.deepEqual(out.stalledTurns, [{ assistantId: who, thread, turnId: "stalled-1" }], "and the watchdog stops it");
  assert.equal(ended.length, 1);
  assert.equal(ended[0].by, "watchdog");
});

test("one init line past the bound is silence, not an exemption: the line the run wrote when it started still dates it", async (t) => {
  const { assistant, board, who, thread } = await panel(t);
  // `no line INSIDE the bound` is not the same as `no line`: a run that wrote its init line and nothing else is a
  // run that started and stopped saying anything, which is exactly what the bound is for.
  const at = Date.now() - 90 * MINUTE;
  board.push({ id: "init-only", thread, status: "running", startedAt: new Date(at).toISOString(), lines: [{ kind: "init", text: "run run_x", at }] });
  assert.equal(recordHasSpoken(board[0]), true);
  assert.equal(assistant.assistantLive(who, Date.now()), false, "the bound reads the one line it wrote");
  assert.equal(assistant.staleTurnsOf(who, Date.now()).length, 1);
});

test("the bound itself is unchanged: a record carrying only a start is still judged by it", () => {
  // `staleLiveRecord` keeps the answer it shipped with, so a caller holding a clock and no console is not loosened
  // by this row. The narrowing lives in `silentLiveTurn`, which the assistant's three readers ask.
  const now = Date.now();
  const startOnly = { status: "running", startedAt: new Date(now - 10 * DAY).toISOString() };
  assert.equal(recordHasSpoken(startOnly), false);
  assert.equal(staleLiveRecord(startOnly, now), true, "the raw bound still calls a ten day silent start stale");
  assert.equal(silentLiveTurn(startOnly, now), false, "the turn reader does not, because it never spoke");
  assert.equal(STALE_RECORD_FLOOR_MS, 30 * MINUTE, "and the number is untouched");
});

// ---- THE WATCHDOG'S START CLOCK IS THE BELT, NOT THE SAME DEFECT (row KEY-741984, 2026-12-27) --------------------
//
// Row 1552 narrowed the stale bound to judge a SILENCE, and left `supervise()`'s own clock alone (lib/assistant.js
// `const quiet = now - (lineAt || startAt)`) because another run held the watchdog. That clock is the one place a
// turn that has never spoken is stopped, so the question this pair answers is whether narrowing it too would be the
// third reader fixed or the only stop removed.
//
// The population decides it. A card is written `status: "starting"`, `lines: []`, `startedAt: now`
// (lib/jobs/job-record.js:83,85,100), and the run is accepted moments later by `armAcceptedRun`, which sets
// `status = "running"` and pushes the `init` line in the same synchronous step (lib/jobs.js:5863-5871). So the two
// clocks agree from the instant a run exists: the init line lands within a tick of the start. They differ only for a
// card whose run was NEVER accepted - a submission that hung, which writes no line ever. Since row 1552,
// `assistantLive()` answers true for that card for ever (silentLiveTurn refuses to call a record that never spoke
// stale) and `staleTurnsOf()` does not list it, so the watchdog's start clock is the ONLY thing that ends it.
// Narrowing it to `silentLiveTurn` would leave the turn holding its thread and the door with nothing able to stop
// it, which the brief forbids in the same sentence that asks the question. These two tests are the contract: the
// unspoken card is still stopped, and an old start never stops a card that is speaking.

test("the watchdog's start clock stops a card whose run never spoke, because no other reader can", async (t) => {
  const { assistant, board, who, thread, ended } = await panel(t);
  // The shape between the card and its accepted run, forty minutes on: live, a start, not one line.
  board.push({ id: "unspoken-1", thread, status: "starting", startedAt: new Date(Date.now() - 40 * MINUTE).toISOString(), lines: [] });
  const now = Date.now();
  assert.equal(recordHasSpoken(board[0]), false, "it has said nothing: no event and no line");
  assert.equal(silentLiveTurn(board[0], now), false, "so the narrowed bound has no silence to judge");
  assert.equal(assistant.assistantLive(who, now), true, "and the card still holds the thread and the door");
  assert.equal(assistant.staleTurnsOf(who, now).length, 0, "the stale-record reaper refuses to list it");
  const out = assistant.supervise();
  assert.deepEqual(out.stalledTurns, [{ assistantId: who, thread, turnId: "unspoken-1" }], "the start clock is the only stop left, and it fires");
  assert.equal(ended.length, 1, "a real stop through endRun");
  assert.equal(ended[0].by, "watchdog");
});

test("an old start never stops a card that is speaking: the line is the clock the watchdog reads", async (t) => {
  const { assistant, board, who, thread, ended } = await panel(t);
  // Ninety minutes since it started, thirty seconds since it said anything. If the watchdog read only `startedAt`
  // this card would be stopped; it reads the line first, which is the half of the rule row 1552 shipped.
  board.push({
    id: "speaking-1",
    thread,
    status: "running",
    startedAt: new Date(Date.now() - 90 * MINUTE).toISOString(),
    lines: [{ kind: "tool", text: "💻 terminal · npm run test:changed", at: Date.now() - 30_000 }],
  });
  const out = assistant.supervise();
  assert.deepEqual(out.stalledTurns, [], "a turn that spoke thirty seconds ago is not stalled by its start");
  assert.equal(ended.length, 0, "and nothing was stopped");
});

