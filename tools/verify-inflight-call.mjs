// THE CALL IN FLIGHT: the two-sided proof (queue row 1569, board stall 2026-12-28).
//
//   node tools/verify-inflight-call.mjs
//
// WHAT IS DRIVEN, not described:
//   * every record here is built by the REAL `Jobs.consume()` from REAL gateway events (`tool.started`,
//     `hermes.status`, `run.usage`), so `inflight`, `lines` and `lastEventAt` are the shapes the panel writes;
//   * the watchdog is the REAL `Assistant.supervise()`, on a real clock, with the real `endRun` stop and the real
//     wake/`checkCadence` path behind it;
//   * the two sides the brief asks for: an unbounded call that never returns is ENDED inside the window and the
//     board wakes and sweeps after it, and a genuinely long call (the eighteen minute full suite, a command that
//     declared its own thirty minute bound) is NOT ended.
//
// It also prints the before/after numbers for the incident's own shape: under the clock this release replaced, a
// gateway that keeps talking over a hung call resets the quiet window for ever.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Assistant } from "../lib/assistant.js";
import { Jobs } from "../lib/jobs.js";
import { ASSISTANT_DIRECTOR_ID } from "../lib/roles.js";
import { callInFlight, callAllowanceMs, callOverdueMs, recordQuietMs } from "../lib/stale-record.js";

const MINUTE = 60_000;
const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));
let checks = 0;
let failures = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (!cond) failures += 1;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `: ${extra}` : ""}`);
};

/** A real store, only so `Jobs.consume()` can run: every record it builds is a plain object this file owns. */
async function producer(t, dir) {
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "producer-jobs.json"), apiServer: { url: "http://gateway.test", key: "k" }, defaultCwd: dir },
    onEvent: () => {},
    onLog: () => {},
    children: { killScope: () => 0 },
  });
  t.after(() => jobs.stop?.());
  return jobs;
}

/** One record, built by the real event consumer, with the call started `flightMs` ago. */
function recordFrom(jobs, { id, thread, flightMs, tool = "terminal", call, statusEveryMs = 0, runMs = flightMs }) {
  const rec = { id, thread, status: "running", startedAt: new Date(Date.now() - runMs).toISOString(), lines: [], lastSeq: 0 };
  let seq = 0;
  jobs.consume(rec, { event: "tool.started", tool, preview: call, tool_call_id: "c-1", seq: ++seq });
  const startedAt = rec.inflight[0].at;
  // Re-date the call: the store stamps `Date.now()` at consumption, and this file needs a call that started an
  // hour ago. Both the entry and the console line carry the same instant, exactly as the real pair does.
  const at = startedAt - flightMs;
  rec.inflight[0].at = at;
  for (const line of rec.lines) line.at = at;
  rec.lastEventAt = at;
  rec.startedAt = new Date(at - 5_000).toISOString();
  // THE TALKING GATEWAY. A status frame every `statusEveryMs` pushes both the console line and `lastEventAt`
  // forward - the two clocks the old rules dated a silence by.
  if (statusEveryMs > 0) {
    for (let elapsed = statusEveryMs; elapsed < flightMs; elapsed += statusEveryMs) {
      jobs.consume(rec, { event: "hermes.status", kind: "compression", text: "compacting", seq: ++seq });
      const lastLine = rec.lines[rec.lines.length - 1];
      lastLine.at = at + elapsed;
      rec.lastEventAt = at + elapsed;
    }
    jobs.consume(rec, { event: "run.usage", usage: { total_tokens: 1 }, seq: ++seq });
    const lastLine = rec.lines[rec.lines.length - 1];
    lastLine.at = at + flightMs - 1000;
    rec.lastEventAt = at + flightMs - 1000;
  }
  return rec;
}

async function panel(t, dir, board) {
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(
    assistantFile,
    JSON.stringify({ version: 2, settings: { enabled: true, quietSeconds: 240 }, notes: "", rules: [], watches: [], alerts: [], journal: [] }),
  );
  const ended = [];
  const said = [];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, defaultCwd: dir },
    jobs: {
      list: () => board,
      firstOfThread: () => null,
      create: async (body) => ({ id: "job-1", ...body }),
      endRun: async (id, opts = {}) => {
        ended.push({ id, ...opts });
        const row = board.find((j) => j.id === id);
        if (row) row.status = "interrupted";
        return { ok: true, id };
      },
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
  });
  assistant.createAssistant({ roleId: ASSISTANT_DIRECTOR_ID });
  const who = "assistant-2";
  return { assistant, ended, said, who, thread: assistant.threadOf(who) };
}

const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-inflight-proof-"));
try {
  const t = { after: (fn) => (afterFns.push(fn)) };
  const afterFns = [];
  const jobs = await producer(t, dir);

  // ---- THE INCIDENT'S OWN SHAPE, AND WHAT EACH CLOCK DOES WITH IT --------------------------------------------
  console.log("\n== the shape that hid run 8c5dbb1d: one terminal call in flight, 4h 41m, no result");
  const WINDOW = Date.now();
  const HUNG = 281 * MINUTE; // 08:19:40Z to 13:01:07Z, to the minute

  const silent = recordFrom(jobs, { id: "silent-1", thread: "t", flightMs: HUNG, call: 'node -e "while(1){}"' });
  const chatty = recordFrom(jobs, { id: "chatty-1", thread: "t", flightMs: HUNG, call: 'node -e "while(1){}"', statusEveryMs: 5 * MINUTE });
  const lastLineKind = chatty.lines[chatty.lines.length - 1].kind;
  ok("the real event consumer writes a dim console line for a status frame", lastLineKind === "dim", `kind=${lastLineKind}`);
  ok("and it is what the old clock read as speech", recordQuietMs(chatty, WINDOW) < 5 * MINUTE, `old clock=${Math.round(recordQuietMs(chatty, WINDOW) / MINUTE)}m of quiet`);
  ok("the call's own clock is still the call", Math.round(callOverdueMs(chatty, WINDOW, 30 * MINUTE) / MINUTE) === 281, `flight=${Math.round((WINDOW - callInFlight(chatty).at) / MINUTE)}m, past the allowance by ${Math.round((callOverdueMs(chatty, WINDOW, 30 * MINUTE) - callAllowanceMs(callInFlight(chatty), 30 * MINUTE)) / MINUTE)}m`);

  // First minute each clock fires, walked minute by minute over the whole dark window.
  const fires = (rec, clock) => {
    for (let m = 1; m <= HUNG / MINUTE; m += 1) if (clock(rec, callInFlight(rec).at + m * MINUTE)) return m;
    return null;
  };
  const oldClock = (rec, now) => recordQuietMs(rec, now) > 16 * MINUTE; // supervise()'s four windows at quietSeconds 240
  const newClock = (rec, now) => callOverdueMs(rec, now, 30 * MINUTE) > 0;
  const oldSilent = fires(silent, oldClock);
  const oldChatty = fires(chatty, oldClock);
  const newSilent = fires(silent, newClock);
  const newChatty = fires(chatty, newClock);
  console.log(`      old clock, gateway silent over the call : ${oldSilent ? `${oldSilent} min` : "never"}`);
  console.log(`      old clock, gateway talking over the call: ${oldChatty ? `${oldChatty} min` : "never"}   <- the hole`);
  console.log(`      new clock, gateway silent over the call : ${newSilent ? `${newSilent} min` : "never"}`);
  console.log(`      new clock, gateway talking over the call: ${newChatty ? `${newChatty} min` : "never"}`);
  ok("the old clock never fires while the gateway keeps talking", oldChatty === null);
  ok(
    "the new clock fires on the first tick past the thirty minute floor either way",
    (newChatty === 30 || newChatty === 31) && (newSilent === 30 || newSilent === 31),
    `silent=${newSilent}m talking=${newChatty}m (the walk asks at whole minutes, so a 30.0m flight first reads as past at 31)`,
  );

  // ---- A. THE UNBOUNDED CALL THAT NEVER RETURNS IS ENDED, AND THE BOARD WAKES AND SWEEPS --------------------
  console.log("\n== A. a fixture run with an unbounded call that never returns");
  const board = [];
  const { assistant, ended, said, who, thread } = await panel(t, dir, board);
  const hung = recordFrom(jobs, { id: "hung-1", thread, flightMs: 45 * MINUTE, call: 'TOK="$(powershell.exe -NoProfile -Command "x")" && curl -m 8 https://git.sefl.com', statusEveryMs: 5 * MINUTE });
  board.push(hung);
  const out = assistant.supervise();
  ok("the run is ended inside the window", out.stalledTurns.length === 1 && out.stalledTurns[0].turnId === "hung-1", JSON.stringify(out.stalledTurns));
  ok("through the panel's own stop", ended.length === 1 && ended[0].by === "watchdog", ended[0]?.why);
  await wait();
  ok("the board wakes behind it", said.length === 1 && said[0].assistantId === who, said[0]?.text?.slice(0, 70));
  const due = assistant.checkCadence(assistant.bootedAt + 21 * MINUTE);
  ok("and the standing sweep comes due", due && due.assistantId === who, JSON.stringify(due));

  // ---- B. THE LONG CALL SURVIVES --------------------------------------------------------------------------
  console.log("\n== B. a run carrying a genuinely long call is NOT ended");
  const suiteBoard = [];
  const suite = await panel(t, dir, suiteBoard);
  const full = recordFrom(jobs, { id: "suite-1", thread: suite.thread, flightMs: 19 * MINUTE, call: "npm run test:full", runMs: 19 * MINUTE });
  suiteBoard.push(full);
  const suiteOut = suite.assistant.supervise();
  ok("the eighteen to nineteen minute full suite is inside the window", callOverdueMs(full, Date.now(), 30 * MINUTE) === 0, `flight=${Math.round((Date.now() - callInFlight(full).at) / MINUTE)}m allowance=${Math.round(callAllowanceMs(callInFlight(full), 30 * MINUTE) / MINUTE)}m`);
  ok("and the watchdog lists it as nothing", suiteOut.stalledTurns.length === 0, JSON.stringify(suiteOut.stalledTurns));

  const longBoard = [];
  const long = await panel(t, dir, longBoard);
  const build = recordFrom(jobs, { id: "build-1", thread: long.thread, flightMs: 40 * MINUTE, call: "timeout 1800 npm run build", runMs: 40 * MINUTE });
  longBoard.push(build);
  ok("a command that declared thirty minutes keeps its hour", callOverdueMs(build, Date.now(), 30 * MINUTE) === 0, `flight=40m allowance=${Math.round(callAllowanceMs(callInFlight(build), 30 * MINUTE) / MINUTE)}m`);
  ok("and it is not ended", long.assistant.supervise().stalledTurns.length === 0);

  console.log(`\n${failures ? "FAIL" : "PASS"}  ${checks - failures}/${checks} checks`);
  for (const fn of afterFns) fn();
  process.exitCode = failures ? 1 : 0;
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
