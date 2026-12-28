// THE CALL IN FLIGHT (queue row 1569, board stall 2026-12-28).
//
// MEASURED. Watch run 8c5dbb1d called the terminal tool at 08:19:40Z and had no result until 13:01:08Z; the panel
// stopped it at 13:01:07 with "produced nothing for 4h 41m". The panel's own loop-lag sampler recorded the window
// as 16,820,665 ms with 0% CPU (lib/loop-lag.js, `system-sleep`), so for most of it nothing read the card at all -
// but the shape it left behind is the one these tests pin, and it survives a healthy loop:
//
//   the stall clock was the last console LINE's age, and a gateway keeps talking while a tool works (`hermes.status`
//   frames, steer acks, usage snapshots). Every one of them pushed that clock forward. The record already carried
//   the call itself (`j.inflight`, lib/jobs.js `noteToolStart`), and the only reader that used it was the REAPER
//   (`jobs.reapExempt`), which skips every assistant thread (lib/jobs.js:1196) - so the one job class whose stop
//   the assistant watchdog owns was the one class with no second opinion.
//
// Both directions are pinned here, because a rule that ends a long build is worse than the stall it fixes:
//   A. an unbounded call that never returns is ended inside the window, and the board wakes and sweeps after it;
//   B. a call that declared its own bound, and a long call inside the window, are NOT ended.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { ASSISTANT_DIRECTOR_ID } from "../lib/roles.js";
import {
  CALL_BOUND_CEILING_MS,
  callAllowanceMs,
  callBoundMs,
  callInFlight,
  callOverdueMs,
  recordQuietMs,
  silentLiveTurn,
} from "../lib/stale-record.js";

const MINUTE = 60_000;
const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));

// One panel, one fake board: the store answers `list()` from `board` and records every `endRun` and every `say`.
// Nothing here reaches a gateway or a real job store, which is what makes these runs cheap enough to repeat.
async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-inflight-"));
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
  assistant.createAssistant({ roleId: ASSISTANT_DIRECTOR_ID });
  const who = "assistant-2";
  const thread = assistant.threadOf(who);
  return { assistant, board, created, ended, said, who, thread };
}

// The shape a hung call leaves: the call line, the `inflight` entry the record keeps for it, and nothing after it
// but the gateway's own status frames. `after` lets a test put a `dim` line in - the talking gateway that used to
// reset the clock.
function hungCall(thread, { id = "hung-1", at, tool = "terminal", call = 'node -e "while(true){}"', after = null, status = "running" } = {}) {
  const lines = [{ kind: "tool", text: `💻 ${tool} · ${call}`, at }];
  if (after) lines.push(after);
  return {
    id,
    thread,
    status,
    startedAt: new Date(at - 30_000).toISOString(),
    lastEventAt: after ? after.at : at,
    lines,
    inflight: [{ tool, call, at, id: "call-1" }],
  };
}

// ---- A. THE STALL SHAPE IS ENDED -------------------------------------------------------------------------

test("an unbounded call that never returns is ended inside the window, and the board wakes after it", async (t) => {
  const { assistant, board, ended, said, who, thread } = await panel(t);
  // Forty five minutes in flight, and the gateway has been talking over it: a status frame one minute ago. That
  // `dim` line is the whole defect - under the old clock it read as "it just spoke", so this turn was live for ever.
  const at = Date.now() - 45 * MINUTE;
  board.push(hungCall(thread, { at, after: { kind: "dim", text: "⇢ the gateway is compacting this run's context", at: Date.now() - MINUTE } }));
  const row = board[0];
  assert.ok(recordQuietMs(row, Date.now()) < 5 * MINUTE, "the OLD clock reads one minute of silence, not forty five");
  assert.equal(callInFlight(row)?.at, at, "the call's own clock is still its start, however much the gateway says");

  const out = assistant.supervise();
  assert.deepEqual(out.stalledTurns, [{ assistantId: who, thread, turnId: "hung-1" }], "the call's flight is the stall");
  assert.equal(ended.length, 1, "and it is stopped through endRun, the method POST /api/jobs/stop reaches");
  assert.equal(ended[0].by, "watchdog");
  assert.match(ended[0].why, /terminal call in flight for 45m with no result/, "the stop names what the clock measured");

  await wait();
  assert.equal(said.length, 1, "the stop is followed by the resume wake, so the board moves rather than sitting there");
  assert.equal(said[0].assistantId, who);
  assert.match(said[0].text, /produced nothing for 45m and was stopped/);
});

test("the cadence is not held behind a hung call whose gateway keeps talking", async (t) => {
  const { assistant, board, who, thread, said } = await panel(t);
  // Fifty minutes in flight, a status frame thirty seconds ago: `lastEventAt` is fresh, so every reader that dates
  // a silence by the last thing the run SAID answered "it just spoke" and the Director's standing look never came due.
  const at = Date.now() - 50 * MINUTE;
  board.push(hungCall(thread, { at, after: { kind: "dim", text: "⇢ still working", at: Date.now() - 30_000 } }));
  const start = assistant.bootedAt;
  const now = start + 21 * MINUTE;
  assert.equal(silentLiveTurn(board[0], now), true, "a call past its allowance is silence, whatever else was said");
  assert.equal(assistant.assistantLive(who, now), false, "so the hung turn does not hold the assistant's clock");
  assert.equal(assistant.staleTurnsOf(who, now).length, 1, "and it is named as stale, not merely ignored");

  const due = assistant.checkCadence(now);
  assert.deepEqual(due, { assistantId: who, minutes: 20 }, "the twenty minute look comes due with the hung call on the board");
  await wait();
  assert.equal(said.length, 1, "and the sweep turn is started");
  assert.equal(said[0].assistantId, who);
});

test("a call inside its allowance holds the clock exactly as before, and a leftover entry is not a call", async (t) => {
  const { assistant, board, ended, who, thread } = await panel(t);
  // Ten minutes in: the run is working and nothing about it is stale.
  board.push(hungCall(thread, { at: Date.now() - 10 * MINUTE, id: "busy-1" }));
  assert.equal(assistant.assistantLive(who), true, "a call inside the window is a turn in progress");
  assert.deepEqual(assistant.supervise().stalledTurns, [], "and the watchdog does not stop it");
  assert.equal(ended.length, 0);

  // THE LEFTOVER. A stream that missed a completion leaves `inflight` behind; the model has written an answer since,
  // which is a line after the call and proof it is over. Stopping this card would be the false positive that makes
  // the rule worse than the stall it fixes.
  board.length = 0;
  const at = Date.now() - 90 * MINUTE;
  const stale = hungCall(thread, { at, id: "leftover-1", status: "running" });
  stale.lines.push({ kind: "text", text: "here is what I found", at: Date.now() - 80 * MINUTE });
  stale.lastEventAt = Date.now() - 80 * MINUTE;
  board.push(stale);
  assert.equal(callInFlight(stale), null, "a line the model wrote after the call means the call is over");
  assert.equal(assistant.assistantLive(who), false, "the run itself is still silent past the bound, judged as before");
});

test("a parked question with a call in flight is a wait a person can answer, never a stall", async (t) => {
  const { assistant, board, ended, thread } = await panel(t);
  const row = hungCall(thread, { at: Date.now() - 3 * 60 * MINUTE });
  row.question = { requestId: "q-1", question: "which branch?", choices: ["main", "release"] };
  board.push(row);
  assert.equal(callInFlight(row), null, "a parked record holds no call in flight");
  assert.deepEqual(assistant.supervise().stalledTurns, [], "and the watchdog does not stop the card the reader is about to press");
  assert.equal(ended.length, 0);
});

// ---- B. THE LONG CALL SURVIVES ---------------------------------------------------------------------------

test("a genuinely long call inside the window is NOT ended: the full suite is eighteen minutes here", async (t) => {
  const { assistant, board, ended, who, thread } = await panel(t);
  // Tonight's shape: `npm run test:full` on this project, bounded by nothing in the command, nineteen minutes in.
  const at = Date.now() - 19 * MINUTE;
  board.push(hungCall(thread, { at, id: "suite-1", call: "npm run test:full" }));
  assert.equal(assistant.assistantLive(who), true, "a nineteen minute test run is work, not a stall");
  assert.deepEqual(assistant.supervise().stalledTurns, [], "the watchdog leaves it alone");
  assert.equal(ended.length, 0, "nothing was stopped");

  // And a brief-bounded command is bounded twice over: two minutes in, and fifteen.
  board.length = 0;
  board.push(hungCall(thread, { at: Date.now() - 15 * MINUTE, id: "brief-1", call: "curl -m 8 https://git.sefl.com/rest/api/1.0/projects" }));
  assert.equal(callBoundMs(board[0].inflight[0].call, "terminal"), 8000, "the command's own bound is read");
  assert.deepEqual(assistant.supervise().stalledTurns, []);
  assert.equal(ended.length, 0);
});

test("a call that declared its own bound keeps that bound plus one stall window", async (t) => {
  const { assistant, board, ended, thread } = await panel(t);
  // `timeout 1800 npm run build` at forty minutes: inside 30 min + 30 min, so it is a slow build and not a hang.
  const at = Date.now() - 40 * MINUTE;
  const row = hungCall(thread, { at, id: "build-1", call: "timeout 1800 npm run build" });
  board.push(row);
  assert.equal(callBoundMs(row.inflight[0].call, "terminal"), 30 * MINUTE);
  assert.equal(callAllowanceMs(callInFlight(row), 30 * MINUTE), 60 * MINUTE);
  assert.deepEqual(assistant.supervise().stalledTurns, [], "a command that promised thirty minutes gets its hour");
  assert.equal(ended.length, 0);

  // Sixty one minutes in it is past its own promise plus the window, and that is a hang by the rule's own words.
  row.inflight[0].at = Date.now() - 61 * MINUTE;
  row.lines = [{ kind: "tool", text: "💻 terminal · timeout 1800 npm run build", at: row.inflight[0].at }];
  row.lastEventAt = row.inflight[0].at;
  assert.deepEqual(assistant.supervise().stalledTurns.map((s) => s.turnId), ["build-1"]);
  assert.equal(ended.length, 1);
});

test("only a bound that covers the whole command is read, so a curl in a chain declares nothing", () => {
  assert.equal(callBoundMs("timeout 120 npm run test:changed", "terminal"), 120_000);
  assert.equal(callBoundMs("timeout -s KILL 5m npm run test:changed", "terminal"), 5 * MINUTE);
  assert.equal(callBoundMs("gtimeout 1h npm run build", "terminal"), 60 * MINUTE);
  assert.equal(callBoundMs('timeout 99999 npm run build', "terminal"), CALL_BOUND_CEILING_MS, "a bound above the ceiling is clipped to it");
  assert.equal(callBoundMs("curl -m 8 https://git.sefl.com/rest/api/1.0/projects", "terminal"), 8000);
  assert.equal(callBoundMs("curl --max-time=90 https://git.sefl.com/", "terminal"), 90_000);
  assert.equal(
    callBoundMs('curl -m 8 https://x && npm run build', "terminal"),
    null,
    "a bound on part of a chain is worse than none: the build behind it must not inherit eight seconds",
  );
  assert.equal(
    callBoundMs('TOK="$(powershell.exe -NoProfile -Command "x")" && curl -m 8 https://x', "terminal"),
    null,
    "the call that hung on 2026-12-28 declared nothing: the curl is not the command",
  );
  assert.equal(callBoundMs("npm run test:full", "terminal"), null, "a bare build declares nothing and gets the window");
  assert.equal(callBoundMs("timeout 120 x", "write_file"), null, "a tool with no command text has no bound to read");
});

test("the allowance is the quiet window for an unbound call and adds the bound for a bound one", () => {
  assert.equal(callAllowanceMs({ boundMs: null }, 30 * MINUTE), 30 * MINUTE);
  assert.equal(callAllowanceMs({ boundMs: 120_000 }, 30 * MINUTE), 32 * MINUTE);
  assert.equal(callAllowanceMs({ boundMs: CALL_BOUND_CEILING_MS }, 30 * MINUTE), 90 * MINUTE);
  // The raw overdue read is what `silentLiveTurn` asks, so it has to answer the same number the watchdog does.
  const now = Date.now();
  const row = { status: "running", startedAt: new Date(now - 40 * MINUTE).toISOString(), lines: [], inflight: [{ tool: "terminal", call: "x", at: now - 31 * MINUTE }] };
  assert.equal(callOverdueMs(row, now, 30 * MINUTE), 31 * MINUTE, "one minute past the window, and it says how far");
  row.inflight[0].at = now - 29 * MINUTE;
  assert.equal(callOverdueMs(row, now, 30 * MINUTE), 0, "inside the window it says nothing");
});
