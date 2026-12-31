// THE PANEL WATCHDOG'S FAILURE REACHES SOMEBODY (queue row 1574).
//
// Row 1572 landed the machine check and made its exit code reach Task Scheduler, and then said the rest
// plainly: "Nothing yet alerts a reader when that Last Result turns 1; the log line and the task result are
// honest, but someone still has to look." The three dark boards of 2026-12 (15h 44m, 23h 13m, 4h 42m) were
// all found by a person looking. This file proves the last link: the task's OWN Last Result is read from
// Task Scheduler, and a non-zero one is raised through the same wake path every other rule uses.
//
// The three proofs the row asks for, with the negatives that keep the rule honest:
//   1. with the Last Result forced non-zero, the wake appears naming the code and the check's last log line;
//   2. with it zero, nothing is raised at all;
//   3. the read is cheap enough for the normal cadence: every off-cycle sentry pass is a number comparison and
//      starts nothing, and one probe covers a whole task cycle.
//   ... plus: a task still running is not a failure, a panel restart race is not a failure until a second read
//   agrees, a failure that predates the boot needs no second look, and an unreadable answer is never a failure.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { RULE_DEFS, SWEEP_WAKE_RULES, WAKE_HINTS } from "../lib/assistant/config.js";
import {
  CSV_LAST_RESULT,
  NOT_A_FAILURE,
  WATCHDOG_RESULT_EVERY_MS,
  WATCHDOG_RESULT_RETRY_MS,
  WATCHDOG_RESULT_RULE,
  WATCHDOG_TASK,
  bindWatchdogResultWake,
  hexOf,
  lastLogLine,
  logShapeOf,
  noteWatchdogResult,
  parseCsvLine,
  parseTaskTime,
  pollWatchdogResult,
  probeWatchdogTask,
  raiseWatchdogResultWake,
  readCommand,
  resultFromCsvRow,
  taskResultFromQuery,
  watchdogFailureOf,
} from "../lib/watchdog-result.js";

const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));

// The log line a failed pass really writes (the shape `tools/panel-watchdog.ps1` writes and the launcher
// appends). The second one is the row 1572 shell refusal that is still in this host's log, which is the
// other half of what a Last Result of 2 means.
const STALE_LINE = "2026-12-28 08:20:44 FAIL STALE pid=27508 version=3.43.175 samples=169069 unchanged over 10s (min 2, sampleMs=250); the HTTP answer came back but the loop did not tick";
const SHELL_LINE = '2026-12-28 10:07:01 FAIL panel-watchdog: this check needs PowerShell 7 (pwsh) because it passes -NoProxy, which Windows PowerShell 5.1 does not have';
// ROW 1801: the line a KILLED LAUNCHER writes, which is the shape this host recorded six times in
// an afternoon while every pass that actually ran measured a healthy loop.
const LAUNCHER_LINE =
  "2026-12-31 10:48:24 FAIL launcher: pwsh did not finish in 60 s and was killed after 60,142 ms; it never reached its first GET, so the hang was in pwsh's own startup; the check did not run, so this is not evidence about the panel";

async function board(t, { maxWakesPerHour = 6, bootedAt = null } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-watchdog-result-"));
  const said = [];
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      assistantFile: path.join(dir, "assistant.json"),
      charterFile: path.join(dir, "assistant-charter.md"),
      defaultCwd: dir,
      assistant: { maxWakesPerHour },
    },
    jobs: { list: () => [] },
    getProjects: () => [],
    onEvent: () => {},
    onLog: () => {},
  });
  if (bootedAt) assistant.bootedAt = bootedAt;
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
  return { assistant, said, dir };
}

// A read as `probeWatchdogTask` returns one, with the log line already resolved.
function readOf({ code = 0, lastRun = "", lastRunMs = 0, logLine = "", ms = 120 } = {}) {
  return { ok: true, code, raw: String(code), lastRun, lastRunMs, logLine, ms, via: "schtasks", task: WATCHDOG_TASK, at: Date.now() };
}

function cards(assistant) {
  return assistant.alerts.filter((a) => a.rule === WATCHDOG_RESULT_RULE);
}

test("PROOF 1: a non-zero Last Result raises the wake, naming the code and the last log line", async (t) => {
  const { assistant, said } = await board(t);
  const read = readOf({ code: 1, lastRun: "12/28/2026 8:20:44 AM", lastRunMs: Date.parse("2026-12-28T08:20:44Z"), logLine: STALE_LINE });
  // The pass ran BEFORE this panel started: that is the board that was dark for hours coming back, so one
  // read is enough - a restart here cannot have caused the failure.
  const verdict = noteWatchdogResult(read, { assistant, nowMs: Date.now() });
  assert.equal(verdict.kind, "failed");
  assert.equal(verdict.raised, true, `the wake must be raised, got: ${JSON.stringify(verdict)}`);
  const list = cards(assistant);
  assert.equal(list.length, 1, "one failed pass is one card");
  const card = list[0];
  assert.match(card.title, /Last Result 1 \(0x1\)/, "the title names the code in both the decimal and the hex Task Scheduler shows");
  assert.match(card.detail, /Last Result 1 \(0x1\)/);
  assert.match(card.detail, /FAIL STALE/, "the detail quotes the check's own last log line");
  assert.match(card.detail, /before this panel started/, "a pass that predates the boot says so, because that is the dark-board shape");
  assert.match(card.detail, /never restarts the panel/, "the card says the restart decision is still the reader's");
  assert.ok(card.evidence.some((c) => c.label === "Last Result" && c.value === "1 (0x1)"));
  assert.ok(card.evidence.some((c) => c.label === "log shape" && c.value === "stale"));

  await wait();
  assert.equal(said.length, 1, "the wake went out as ONE turn");
  assert.match(said[0].text, /\[watchdogresult\] the panel watchdog failed - Last Result 1 \(0x1\)/);
  assert.match(said[0].text, /FAIL STALE/);
  assert.equal(said[0].origin.event, true, "a watchdog failure is an EVENT, not a sweep");
  t.diagnostic(`PROOF 1 (Last Result 1) wake text:\n${said[0].text}`);
});

test("PROOF 2: a Last Result of 0 raises nothing at all", async (t) => {
  const { assistant, said } = await board(t);
  const verdict = noteWatchdogResult(readOf({ code: 0, lastRun: "12/28/2026 10:09:01 AM", lastRunMs: Date.parse("2026-12-28T10:09:01Z"), logLine: "2026-12-28 10:09:13 PASS pid=37268 version=3.47.1 samples 322 -> 354 delta=32 min=2 window=10s timeout=3s sampleMs=250 readMs=115" }), { assistant });
  assert.equal(verdict.kind, "pass");
  assert.equal(verdict.raised, false);
  assert.equal(cards(assistant).length, 0);
  await wait(50);
  assert.equal(said.length, 0);
  t.diagnostic("PROOF 2 (Last Result 0): a pass writes no card and starts no turn");
});

test("PROOF 3: the read costs one probe per task cycle, and every other pass starts nothing", async (t) => {
  const { assistant } = await board(t);
  bindWatchdogResultWake(assistant);
  let probes = 0;
  const probe = async () => {
    probes += 1;
    return readOf({ code: 0 });
  };
  const t0 = 1_800_000_000_000;
  const first = pollWatchdogResult(assistant, t0, { probe });
  assert.equal(first.started, true, "the first pass after the bind asks");
  await wait(50);
  assert.equal(probes, 1);

  // 59 passes at the default five-second sentry cadence: the rest of this task cycle, and every one of them
  // must be a comparison and nothing else.
  const started = process.hrtime.bigint();
  for (let i = 1; i <= 59; i += 1) {
    const verdict = pollWatchdogResult(assistant, t0 + i * 5_000, { probe });
    assert.equal(verdict.started, false);
    assert.equal(verdict.reason, "not due");
  }
  const elapsedNs = Number(process.hrtime.bigint() - started);
  assert.equal(probes, 1, "an off-cycle pass must not start a read: 59 passes, one probe");
  const perPassUs = elapsedNs / 59 / 1000;
  assert.ok(perPassUs < 100, `an off-cycle pass must be arithmetic only, measured ${perPassUs.toFixed(3)} us`);
  // And the next cycle DOES ask: the gate is a clock, not a one-shot.
  const next = pollWatchdogResult(assistant, t0 + WATCHDOG_RESULT_EVERY_MS, { probe });
  assert.equal(next.started, true, "one cycle later the read runs again");
  await wait(50);
  assert.equal(probes, 2);
  t.diagnostic(
    `PROOF 3 (cost): 59 off-cycle sentry passes = ${perPassUs.toFixed(3)} us/pass, 0 reads started; ` +
      `one probe per ${WATCHDOG_RESULT_EVERY_MS / 60_000} min cycle`,
  );
});

test("a task that is still running, or has never run, is not a failure", async (t) => {
  const { assistant, said } = await board(t);
  for (const code of [267009, 267011, 267008, 267013]) {
    const verdict = noteWatchdogResult(readOf({ code, lastRun: "12/28/2026 10:14:00 AM", lastRunMs: Date.now(), logLine: "" }), { assistant });
    assert.equal(verdict.kind, "pending", `${code} is a scheduler state, not a verdict`);
    assert.equal(verdict.raised, false);
  }
  assert.equal(cards(assistant).length, 0);
  await wait(50);
  assert.equal(said.length, 0);
  assert.ok(NOT_A_FAILURE.has(267009), "267009 is the code a read lands on while the ten-second pass is running");
});

test("a failure seen while the panel is up waits for a second read, so a restart race is not a card", async (t) => {
  // The panel booted ten minutes ago, so a pass that ran thirty seconds ago happened ON THIS PROCESS'S WATCH:
  // it could be the panel restarting under the check, so it is a sighting, not a verdict yet.
  const at = Date.now();
  const { assistant, said } = await board(t, { bootedAt: at - 600_000 });
  const read = readOf({ code: 1, lastRun: "12/28/2026 10:00:30 AM", lastRunMs: at - 30_000, logLine: "2026-12-28 10:00:30 FAIL UNREACHABLE after 412ms" });
  const first = noteWatchdogResult(read, { assistant, nowMs: at });
  assert.equal(first.kind, "failed");
  assert.equal(first.raised, false, "one pass that could be our own restart must not spend a turn");
  assert.match(first.reason, /first sighting/);
  assert.equal(cards(assistant).length, 0);

  // The panel did not restart again, and the next cycle reads the same code and the same shape: now it is a
  // failure that survived a cycle and the wake goes out.
  const second = noteWatchdogResult({ ...read, lastRunMs: at + WATCHDOG_RESULT_EVERY_MS - 30_000 }, { assistant, nowMs: at + WATCHDOG_RESULT_EVERY_MS });
  assert.equal(second.raised, true, `a repeated failure must be raised, got ${JSON.stringify(second)}`);
  assert.equal(cards(assistant).length, 1);
  await wait();
  assert.equal(said.length, 1);
});

test("a failure that keeps failing is ONE card and ONE turn, however many reads see it", async (t) => {
  const { assistant, said } = await board(t);
  const at = Date.now();
  const read = readOf({ code: 1, lastRunMs: at - 600_000, logLine: STALE_LINE });
  let raised = 0;
  for (let i = 0; i < 12; i += 1) {
    const verdict = noteWatchdogResult({ ...read, at: at + i * WATCHDOG_RESULT_EVERY_MS }, { assistant, nowMs: at + i * WATCHDOG_RESULT_EVERY_MS });
    if (verdict.raised) raised += 1;
  }
  await wait();
  assert.equal(raised, 1, "an hour of a failing check is one wake, not twelve");
  assert.equal(cards(assistant).length, 1);
  assert.equal(said.length, 1);
  // A DIFFERENT shape is a different failure and earns its own card.
  const other = noteWatchdogResult(readOf({ code: 2, lastRunMs: at - 600_000, logLine: SHELL_LINE }), { assistant, nowMs: at + 13 * WATCHDOG_RESULT_EVERY_MS });
  assert.equal(other.raised, true, "2 (a shell refusal) is not 1 (a failed check)");
  assert.equal(cards(assistant).length, 2);
});

test("an answer that could not be read is journalled, never raised, and re-tried on the slow clock", async (t) => {
  const { assistant, said } = await board(t);
  bindWatchdogResultWake(assistant);
  const journal = [];
  assistant.journalAdd = (kind, thread, text) => journal.push({ kind, thread, text });
  const verdict = await noteWatchdogResult({ ok: false, reason: `the scheduled task ${WATCHDOG_TASK} is not registered on this host`, notRegistered: true }, { assistant });
  assert.equal(verdict.kind, "unreadable");
  assert.equal(verdict.raised, false, "we could not ask is not the watchdog failing");
  assert.equal(cards(assistant).length, 0);
  assert.equal(journal.filter((j) => j.kind === WATCHDOG_RESULT_RULE).length, 1, "it is said once");
  assert.match(journal[0].text, /not a watchdog failure/);
  // The next ask is on the RETRY clock, not the five-minute one: a host without the task must not spawn a
  // child every five minutes for ever.
  assert.equal(assistant.watchdogResult.nextAt, Date.now() + WATCHDOG_RESULT_RETRY_MS);
  const notYet = pollWatchdogResult(assistant, Date.now() + 60_000, { probe: async () => readOf({ code: 1 }) });
  assert.equal(notYet.started, false, "an hour is the retry floor after an unreadable answer");
  await wait(50);
  assert.equal(said.length, 0);
});

test("an unbound board reads nothing at all: the bind is the arming switch", async (t) => {
  bindWatchdogResultWake(null);
  let probes = 0;
  const out = pollWatchdogResult(null, Date.now(), { probe: async () => (probes += 1) || readOf({ code: 1 }) });
  assert.equal(out.started, false);
  assert.match(out.reason, /no assistant bound/);
  assert.equal(probes, 0);
});

test("the rule is a real rule at wake, and an EVENT: a spent hour cannot drop it", async (t) => {
  assert.ok(RULE_DEFS[WATCHDOG_RESULT_RULE], "the rule is in the table the page renders");
  assert.equal(RULE_DEFS[WATCHDOG_RESULT_RULE].default, "wake");
  assert.ok(WAKE_HINTS[WATCHDOG_RESULT_RULE], "the wake carries its one instruction");
  assert.equal(SWEEP_WAKE_RULES.has(WATCHDOG_RESULT_RULE), false, "a failed pass has no second chance, so the budget may not refuse it");
  const { assistant, said } = await board(t, { maxWakesPerHour: 0 });
  const verdict = noteWatchdogResult(readOf({ code: 1, lastRunMs: Date.now() - 3_600_000, logLine: STALE_LINE }), { assistant });
  assert.equal(verdict.raised, true);
  await wait();
  assert.equal(said.length, 1, "the hour's budget is spent, and the watchdog failure still goes out");
});

test("the task's own read: the seventh CSV field, the locale time, and the command a reader can paste", async () => {
  // A real `schtasks /V /FO CSV /NH` row for this host, with the task's action carrying quotes inside a
  // quoted field - the shape a naive split(',') gets wrong.
  const row = '"MISLWX189","\\AgentWorktreeGui_PanelWatchdog","12/28/2026 10:14:00 AM","Ready","Interactive only","12/28/2026 10:09:01 AM","0","CORP_USER\\Roper","""pythonw.exe"" ""%USERPROFILE%\\.wag\\panel-watchdog-launch.py""","N/A","N/A","Enabled","Disabled","","Roper","Disabled","72:00:00","Scheduling data is not available in this format.","One Time Only, Minute ","8:24:00 AM","11/28/2026","N/A","N/A","N/A","0 Hour(s), 5 Minute(s)","None","Disabled","Disabled"';
  const fields = parseCsvLine(row);
  assert.equal(fields.length, 28, "the quoted action is one field, not four");
  assert.equal(fields[CSV_LAST_RESULT], "0");
  const parsed = resultFromCsvRow(fields);
  assert.equal(parsed.code, 0);
  assert.equal(parsed.lastRun, "12/28/2026 10:09:01 AM");
  assert.equal(parseTaskTime(parsed.lastRun), new Date(2026, 11, 28, 10, 9, 1).getTime(), "the en-US pass time parses");
  assert.equal(parseTaskTime("2026-12-28T15:09:01Z"), Date.parse("2026-12-28T15:09:01Z"), "ISO parses too");
  assert.equal(parseTaskTime("28.12.2026 10:09:01"), 0, "a shape the panel cannot read answers 0 (unknown), never a guess");
  assert.equal(taskResultFromQuery(`${row}\r\n`).ok, true);
  assert.equal(taskResultFromQuery('"MISLWX189","\\X",,,,,"0"').ok, true, "a short row still reads if the seventh field is there");
  assert.equal(taskResultFromQuery('"MISLWX189","\\X",,,,,"not-a-number"').ok, false, "a non-numeric seventh field is an unreadable answer, not a pass");
  assert.equal(readCommand(), "schtasks /Query /TN AgentWorktreeGui_PanelWatchdog /V /FO CSV /NH");
  assert.equal(hexOf(1), "0x1");
  assert.equal(hexOf(0x8004131f), "0x8004131F");
  assert.equal(logShapeOf(STALE_LINE), "stale");
  assert.equal(logShapeOf(SHELL_LINE), "refused", "a line that is the check refusing to run has the shape 'refused', not a program name");
  assert.equal(logShapeOf(""), "unstated");
});

test("the log's LAST line is what the wake quotes, out of a real tail", async (t) => {
  const { dir } = await board(t);
  const file = path.join(dir, "panel-watchdog.log");
  const lines = [];
  for (let i = 0; i < 300; i += 1) lines.push(`2026-12-28 08:${String(i % 60).padStart(2, "0")}:00 PASS pid=1 version=3 samples ${i} -> ${i + 39} delta=39`);
  lines.push(STALE_LINE);
  await writeFile(file, `${lines.join("\r\n")}\r\n`, "utf8");
  assert.equal(lastLogLine(file), STALE_LINE, "the newest line, from the tail rather than the head");
  assert.equal(lastLogLine(path.join(dir, "nope.log")), "", "a log that is not there answers with nothing");
});

test("the rule reads the LIVE task on this host (skipped where the task is not registered)", async (t) => {
  const probe = await probeWatchdogTask({ task: WATCHDOG_TASK });
  if (!probe.ok && probe.notRegistered) {
    t.diagnostic(`SKIPPED: ${probe.reason}`);
    return;
  }
  assert.equal(probe.ok, true, `the real read must answer: ${probe.reason || ""}`);
  assert.ok(Number.isFinite(probe.code), "a numeric Last Result");
  assert.ok(probe.ms >= 0);
  t.diagnostic(`LIVE READ ${readCommand()}\n  -> code ${probe.code} (${hexOf(probe.code)}) lastRun "${probe.lastRun}" in ${probe.ms} ms\n  -> log: ${probe.logLine || "(no line)"}`);
});

test("the check's meaning and cadence are untouched, and nothing here can restart the panel", async () => {
  const { readFile } = await import("node:fs/promises");
  const ps1 = await readFile(path.join(import.meta.dirname, "..", "tools", "panel-watchdog.ps1"), "utf8");
  assert.match(ps1, /\[int\]\$TickWindowSeconds = 10/, "window 10s");
  assert.match(ps1, /\[int\]\$MinTicks = 2/, "minTicks 2");
  assert.match(ps1, /\[int\]\$RequestTimeoutSeconds = 3/, "timeout 3s");
  assert.match(ps1, /This file never starts, restarts or stops the panel/, "no automatic restart");
  const rule = await readFile(path.join(import.meta.dirname, "..", "lib", "watchdog-result.js"), "utf8");
  assert.doesNotMatch(rule, /schtasks\s+\/(?:Change|Create|Run|End|Delete)/i, "the rule reads the task and never writes it");
  assert.doesNotMatch(rule, /restart\.request|process\.exit|kill\(/i, "no path from this rule to a restart or a kill");
});

test("the sentry's own pass reaches the rule: one tick after the bind reads the task", async (t) => {
  const { assistant, said } = await board(t);
  bindWatchdogResultWake(assistant);
  // The first pass of a fresh process is due at once; the state object appears on that first poll.
  assistant.watchdogResult = { nextAt: 0 };
  assistant.tick();
  // The read is a child process, so it lands on its own rather than inside the pass.
  for (let i = 0; i < 100 && !assistant.watchdogResult.lastReadAt; i += 1) await wait(50);
  assert.ok(assistant.watchdogResult.lastReadAt > 0, "the sentry's pass started the read");
  assert.ok(
    ["pass", "pending", "unreadable", "didNotRun", "failed"].includes(assistant.watchdogResult.lastKind),
    `the read landed as ${assistant.watchdogResult.lastKind}`,
  );
  // This test's subject is that the sentry's own pass reaches the rule and lands a kind, not that this
  // host is healthy at the moment it runs. A host whose task really reads 3 (a launcher killed at its
  // ceiling) earns its own card by design, so the no-card clause applies only to a read that claims
  // nothing about the panel.
  if (["pass", "pending", "unreadable"].includes(assistant.watchdogResult.lastKind)) {
    assert.equal(cards(assistant).length, 0, "a healthy task on this host raises nothing");
  } else {
    assert.ok(cards(assistant).length <= 1, `a real failure is one card, not a pile: ${cards(assistant).length}`);
    t.diagnostic(`the LIVE task carried a non-zero result on this read (${assistant.watchdogResult.lastKind}), so a card is the rule working, not the host being healthy`);
  }
  await wait(50);
  assert.equal(said.length, 0);
  t.diagnostic(`the sentry's own tick read the task: ${assistant.watchdogResult.lastKind} - ${assistant.watchdogResult.lastReason}`);
});

// ROW 1801, PROOF 4. The launcher's own failure is its own outcome on the board: Last Result 3, its
// own card and its own sentence, and never the four-fault list a panel code raises.
test("PROOF 4: Last Result 3 is 'the check did not run', with its own sentence and no panel fault", async (t) => {
  const { assistant, said } = await board(t);
  const read = readOf({ code: 3, lastRun: "12/31/2026 10:48:24 AM", lastRunMs: Date.parse("2026-12-31T10:48:24Z"), logLine: LAUNCHER_LINE });
  const verdict = noteWatchdogResult(read, { assistant });
  assert.equal(verdict.kind, "didNotRun", "3 is not a panel verdict");
  assert.equal(verdict.raised, true, `the did-not-run pass must reach the board, got: ${JSON.stringify(verdict)}`);
  const card = cards(assistant)[0];
  assert.match(card.title, /the panel watchdog did not run - Last Result 3 \(0x3\)/);
  assert.match(card.detail, /the check DID NOT RUN/);
  assert.match(card.detail, /FAIL launcher: pwsh did not finish/, "the detail quotes the launcher's own line");
  assert.match(card.detail, /not evidence that the board is frozen/, "the card says what the pass does not prove");
  assert.doesNotMatch(
    card.detail,
    /a timeout, an unreachable panel, a stale tick or a stopped sampler/,
    "the four panel faults must not be listed for a pass that never asked the panel anything",
  );
  assert.ok(card.evidence.some((c) => c.label === "what failed" && /launcher/.test(c.value)));
  await wait();
  assert.equal(said.length, 1);
  assert.match(said[0].text, /\[watchdogresult\] the panel watchdog did not run - Last Result 3 \(0x3\)/);
  assert.equal(said[0].origin.event, true);
  t.diagnostic(`PROOF 4 (Last Result 3) wake text:\n${said[0].text}`);
});

test("a 1 and a 3 are two subjects, and a did-not-run pass gets its own card", async (t) => {
  const { assistant } = await board(t);
  const at = Date.now();
  const one = noteWatchdogResult(readOf({ code: 1, lastRunMs: at - 600_000, logLine: STALE_LINE }), { assistant, nowMs: at });
  assert.equal(one.raised, true);
  const three = noteWatchdogResult(readOf({ code: 3, lastRunMs: at - 600_000, logLine: LAUNCHER_LINE }), { assistant, nowMs: at + 5_000 });
  assert.equal(three.raised, true, "the launcher's failure is a different fact from the panel's, so it earns a card");
  assert.notEqual(three.subject, one.subject, "the subject carries the code, so the two can never fold into one card");
  assert.equal(cards(assistant).length, 2);
  assert.equal(watchdogFailureOf(readOf({ code: 3, logLine: LAUNCHER_LINE })).shape, "didnotrun", "3 has one shape and no panel fact to tell it apart by");
  assert.equal(logShapeOf(LAUNCHER_LINE), "didnotrun", "a launcher line is not a refusal by the check");
  assert.equal(logShapeOf(SHELL_LINE), "refused", "a check refusing its shell keeps the shape it had");
});

test("a did-not-run pass seen while the panel is up waits for the second read too", async (t) => {
  const at = Date.now();
  const { assistant } = await board(t, { bootedAt: at - 600_000 });
  const read = readOf({ code: 3, lastRunMs: at - 30_000, logLine: LAUNCHER_LINE });
  const first = noteWatchdogResult(read, { assistant, nowMs: at });
  assert.equal(first.kind, "didNotRun");
  assert.equal(first.raised, false, "a pass that could be our own restart killing pwsh must not spend a turn");
  assert.match(first.reason, /first sighting/);
  const second = noteWatchdogResult({ ...read, lastRunMs: at + WATCHDOG_RESULT_EVERY_MS - 30_000 }, { assistant, nowMs: at + WATCHDOG_RESULT_EVERY_MS });
  assert.equal(second.raised, true, "a second read that agrees is the card");
});

test("watchdogFailureOf is the one decision, and it never claims a verdict it did not read", async () => {
  assert.equal(watchdogFailureOf(null).kind, "unreadable");
  assert.equal(watchdogFailureOf({ ok: false, reason: "timeout" }).kind, "unreadable");
  assert.equal(watchdogFailureOf({ ok: true, code: 0 }).kind, "pass");
  const pending = watchdogFailureOf({ ok: true, code: 267011 });
  assert.equal(pending.kind, "pending");
  assert.match(pending.words, /has not run/);
  const failed = watchdogFailureOf({ ok: true, code: 1, lastRunMs: 0, logLine: STALE_LINE }, { bootedAt: Date.now() });
  assert.equal(failed.kind, "failed");
  assert.equal(failed.confirmed, false, "an unknown pass time is not 'older than the boot'");
  assert.equal(failed.subject, "0x1|stale", "the subject is the code and the shape, so a repeat is the same subject");
  assert.equal(raiseWatchdogResultWake(null, failed).raised, false);
});
