// lib/watchdog-result.js - the machine watchdog's OWN verdict, read and carried to the board.
//
// WHY THIS FILE EXISTS (queue row 1574, from row 1572's finding). The scheduled task
// AgentWorktreeGui_PanelWatchdog runs tools/panel-watchdog.ps1 every five minutes: it reads the loop-lag
// sampler's `samples` counter twice and exits 1 when the loop did not tick. tools/panel-watchdog-launch.py
// propagates that code, so a failed pass is recorded in Task Scheduler's Last Result. Row 1572 put the check
// and the exit code in place and then said the rest plainly: 'Nothing yet alerts a reader when that Last
// Result turns 1; the log line and the task result are honest, but someone still has to look.' That is how
// the three dark spells of 2026-12 (15h 44m, 23h 13m, 4h 42m) were missed: the evidence was recorded and
// nobody was told.
//
// WHAT IT READS, AND WHAT IT DOES NOT. The signal is the TASK's own Last Result, asked of Task Scheduler with
// `schtasks /Query /TN <task> /V /FO CSV /NH` and read from the field the task schema puts it in. It is not a
// scrape of panel-watchdog.log: a log a check writes about itself is the thing that was missing, not the
// thing to trust. The log's LAST LINE is read as well, but only as the sentence the wake is written in -
// "the code and the last log line" is what a reader needs to know which failure this was.
//
// WHERE IT SITS IN THE WAKE ORDER. It is the LAST check of a sentry pass (the `pollWatchdogResult(this, ...)`
// call that closes `tick` in lib/assistant.js, after the cadence and the daily clock), because it is the only rule
// that starts a child process: putting it last means a slow `schtasks` cannot delay another rule's evaluation. Its
// wake is an EVENT (`SWEEP_WAKE_RULES` does not name it), so the hour's budget cannot refuse it, and it travels the
// one path every rule uses - `fired` -> `wake` -> the 150 ms coalescing batch -> one turn - so a watchdog failure
// that lands beside a settle is one digest with two reasons, not two turns.
//
// THE THRESHOLD AND THE DEBOUNCE, named because a rule without them flaps:
//   · ONE READ PER TASK CYCLE (`WATCHDOG_RESULT_EVERY_MS`, five minutes, the task's own cadence). Reading
//     faster cannot see anything new: the value only changes when the task runs. Every other pass of the
//     five-second sentry does one number comparison and starts nothing.
//   · A FAILURE NEEDS A SECOND LOOK UNLESS IT PREDATES THE BOOT. A panel that restarts while a watchdog pass
//     is in flight records one UNREACHABLE pass that says nothing about the panel's health; that pass ran
//     after this process started, so the first sighting only remembers the shape, and the next read (one
//     cycle later) must see the same code and the same log shape before a card is raised. A failure whose
//     pass ran BEFORE this process started is confirmed at once - a restart cannot have caused it, and that
//     is exactly the shape a board that was dark for hours comes back in.
//   · ONE CARD PER (CODE, SHAPE), by `fired`'s own subject dedupe and its open-card fold. A check that keeps
//     failing every five minutes raises one wake, not twelve an hour; a failure that changes shape (STALE to
//     TIMEOUT) is a different failure and earns its own card.
//
// THE HARD CASE, written down rather than papered over. When the PANEL is the thing that is broken, the panel
// cannot raise its own wake: this rule runs inside the process it is reporting on. A frozen loop runs no
// sentry pass, writes no card and starts no turn, so while the panel is dead the ONLY record is the task's
// Last Result and its log line - which is where row 1572 started. What this rule buys is the moment the panel
// is back: the first read after a boot sees the non-zero result, the pass predates the boot, and the wake
// goes out naming the code, the pass time and the log line. A panel that never comes back is still a person
// having to look, and no rule inside the panel can change that.
//
// Nothing here restarts, stops or re-registers the panel or the task: row 1571 deliberately left the restart
// decision with the reader, and the check's meaning and cadence (window 10s, minTicks 2, timeout 3s, connect 3s)
// are tools/panel-watchdog.ps1's, untouched by this file.
//
// THE TWO FAILURES THIS FILE MUST NOT CONFUSE (row 1801). On 2026-12-31 six of eight watchdog passes on this
// host were "FAIL launcher: pwsh did not finish in 240 s and was killed" while every pass that actually ran
// measured a healthy loop (deltas 87 to 92 against an expected 100, reads of 27 to 401 ms). The task recorded
// Last Result 1 for those killed passes - the same 1 a frozen panel records - so the card listed four panel
// faults for a pass that never asked the panel anything. The launcher now separates the two: exit 0 a pass, 1
// a check that ran and failed, 2 a usage or shell refusal, 3 "the check did not run". Code 3 lands here as its
// own kind, `didNotRun`, with its own fixed shape, its own subject (so it never folds into a panel-fault card)
// and its own sentence: it says the launcher is what stopped, and that the pass is not evidence about the board.
//
// WHEN IT IS LIVE. A panel process keeps the modules it loaded at boot, so a merged rule reads the task from the
// NEXT panel start, not from the one already serving. Until that start the board is exactly as watched as it was
// before, which is the one thing a reader should not have to work out for themselves.
import { execFile } from "node:child_process";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PRIMARY_ASSISTANT } from "./assistants.js";
import { clip } from "./assistant/read.js";

/** The rule this wake is filed under. The literal is repeated in lib/assistant/config.js, which imports nothing. */
export const WATCHDOG_RESULT_RULE = "watchdogresult";

/** The scheduled task whose Last Result is the signal. It is the same name panel-watchdog.ps1 documents. */
export const WATCHDOG_TASK = "AgentWorktreeGui_PanelWatchdog";

/** The log the check writes, which is the sentence the wake quotes. Installed by `npm run watchdog:sync`. */
export const WATCHDOG_LOG = path.join(os.homedir(), ".wag", "logs", "panel-watchdog.log");

/**
 * How often the result is read, in milliseconds. Five minutes is the TASK's own repeat interval: a value that
 * only moves when the task runs cannot be learned any sooner, and this is what keeps a five-second sentry from
 * starting a child process on every pass.
 */
export const WATCHDOG_RESULT_EVERY_MS = 5 * 60_000;

/**
 * How long the panel waits before asking again when the READ itself failed (schtasks missing, the task not
 * registered, a timeout). An unreadable answer is not a watchdog failure and must not become one card per
 * cycle: it is journalled once per reason and re-tried on this slower clock.
 */
export const WATCHDOG_RESULT_RETRY_MS = 60 * 60_000;

/** The bound on one read. `schtasks` answers in about 130 ms here; this is the fail-closed ceiling, not a cost. */
export const WATCHDOG_RESULT_TIMEOUT_MS = 10_000;

/** How much of the log's tail is read for the sentence. The check caps its own log at 500 lines. */
export const WATCHDOG_LOG_TAIL_BYTES = 8 * 1024;

// Task Scheduler's own result words. These are NOT failures: a task that is still running, has never run, or
// is disabled has no verdict to report, and treating 267009 as a failure would raise a card every time a read
// landed inside the ten-second pass it was reading about.
export const NOT_A_FAILURE = new Map([
  [267008, "the task is ready to run"],
  [267009, "the task is running right now"],
  [267010, "the task is disabled"],
  [267011, "the task has not run yet"],
  [267012, "the task has no more runs"],
  [267013, "the task is not scheduled"],
]);

/** The three codes this panel's own launcher produces, in the words a reader can act on. */
const CODE_WORDS = new Map([
  [1, "the check RAN and failed: a timeout, an unreachable panel, a stale tick or a stopped sampler"],
  [2, "the check refused to run: a usage error, or a shell without the parameters it needs"],
  [3, "the check DID NOT RUN: the launcher killed a hung pwsh at its ceiling, or could not start it at all"],
]);

/**
 * The code tools/panel-watchdog-launch.py uses for "the check did not run" (row 1801). It is not a
 * panel fault and must never be reported as one: six of eight passes on this host were a killed
 * launcher recorded as Last Result 1, which is the same code a frozen panel records.
 */
export const WATCHDOG_DID_NOT_RUN_CODE = 3;

/** The one shape a did-not-run read has: there is no panel fact to tell it apart by. */
export const DID_NOT_RUN_SHAPE = "didnotrun";

/** A result code as the hex a Task Scheduler dialog shows beside the decimal. */
export const hexOf = (code) => `0x${((Number(code) || 0) >>> 0).toString(16).toUpperCase()}`;

/** The one line a wake is written from: the last non-empty line of the check's own log. */
export function lastLogLine(file, { tailBytes = WATCHDOG_LOG_TAIL_BYTES } = {}) {
  let fd = null;
  try {
    fd = openSync(file, "r");
    // The TAIL, not the head: the log is capped at 500 lines, and the line that matters is the newest one.
    const size = fstatSync(fd).size;
    const length = Math.max(1, Math.min(Number(tailBytes) || WATCHDOG_LOG_TAIL_BYTES, size || 1));
    const buffer = Buffer.alloc(length);
    const read = readSync(fd, buffer, 0, length, Math.max(0, size - length));
    return String(buffer.subarray(0, read).toString("utf8"))
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1) || "";
  } catch {
    return "";
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* a log that cannot be closed changes no verdict */
      }
    }
  }
}

/** One RFC-4180 line: quoted fields, doubled quotes inside them, nothing else interesting. */
export function parseCsvLine(line) {
  const out = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === ",") {
      out.push(field);
      field = "";
      continue;
    }
    field += ch;
  }
  out.push(field);
  return out;
}

// WHERE `Last Result` SITS in `schtasks /V /FO CSV`: the seventh column, after host, task name, next run
// time, status, logon mode and last run time. Read by POSITION rather than by matching the header, because
// every column name is localized and the order is not: a host in another language would otherwise parse as
// "no result" and the rule would be silent in exactly the installs that need it.
export const CSV_LAST_RUN = 5;
export const CSV_LAST_RESULT = 6;

/** The number out of a `schtasks` CSV row, or null when the seventh field is not one. */
export function resultFromCsvRow(row) {
  if (!Array.isArray(row) || row.length <= CSV_LAST_RESULT) return null;
  const raw = String(row[CSV_LAST_RESULT] || "").trim();
  if (!/^-?\d+$/.test(raw)) return null;
  const code = Number(raw);
  return Number.isFinite(code) ? { code: (code >>> 0) & 0xffffffff, raw, lastRun: String(row[CSV_LAST_RUN] || "").trim() } : null;
}

/**
 * A localized `Last Run Time` as milliseconds, or 0 when it cannot be read (the shape is the host's locale).
 * Two forms are accepted: the en-US `M/D/YYYY h:mm:ss AM` this host prints, and ISO. 0 means UNKNOWN, and an
 * unknown time is handled honestly: the failure is not treated as older than the boot.
 */
export function parseTaskTime(text) {
  const value = String(text || "").trim();
  if (!value) return 0;
  const iso = Date.parse(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(value) && Number.isFinite(iso)) return iso;
  const m = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*([AaPp][Mm])?$/);
  if (!m) return Number.isFinite(iso) ? iso : 0;
  const [, mo, da, yr, hh, mi, ss, ap] = m;
  let hour = Number(hh);
  if (ap) {
    const pm = ap.toLowerCase() === "pm";
    if (pm && hour < 12) hour += 12;
    if (!pm && hour === 12) hour = 0;
  }
  const at = new Date(Number(yr), Number(mo) - 1, Number(da), hour, Number(mi), Number(ss)).getTime();
  return Number.isFinite(at) ? at : 0;
}

/** One `schtasks` answer as a read: the code, when the pass ran, and what to say when there is no number. */
export function taskResultFromQuery(stdout) {
  const line = String(stdout || "")
    .split(/\r?\n/)
    .map((it) => it.trim())
    .filter(Boolean)
    .at(-1);
  if (!line) return { ok: false, reason: "schtasks answered with no row" };
  const row = parseCsvLine(line);
  const parsed = resultFromCsvRow(row);
  if (!parsed) {
    return { ok: false, reason: `schtasks answered with a row whose seventh field is not a result code (${clip(row[CSV_LAST_RESULT] || "", 40) || "empty"})` };
  }
  return { ok: true, code: parsed.code, raw: parsed.raw, lastRun: parsed.lastRun, lastRunMs: parseTaskTime(parsed.lastRun), via: "schtasks" };
}

/** The command a reader can run to see the same number. Named in the wake so the proof is one paste away. */
export const readCommand = (task = WATCHDOG_TASK) => `schtasks /Query /TN ${task} /V /FO CSV /NH`;

/**
 * Start one `schtasks` read. Never throws: a missing binary, a missing task and a timeout all come back as a
 * read that could not be made, with the reason, because "we could not ask" is not "the watchdog failed".
 */
export function runTaskQuery({ task = WATCHDOG_TASK, timeoutMs = WATCHDOG_RESULT_TIMEOUT_MS, run = null } = {}) {
  // Task Scheduler is a Windows service. On any other host there is no result to read, and saying that is
  // cheaper and more honest than starting a child that cannot exist.
  if (process.platform !== "win32" && !run) {
    return Promise.resolve({ ok: false, unsupported: true, reason: `Task Scheduler does not exist on ${process.platform}, so there is no task result to read` });
  }
  const args = ["/Query", "/TN", task, "/V", "/FO", "CSV", "/NH"];
  // The default runner below is where the child actually starts and it already passes `windowsHide: true`; the call
  // site states it as well, because the audit in test/windows-hide.test.js follows this alias and a runner injected by
  // a caller reads its own options here.
  const exec = run || ((a, opts) => new Promise((resolve) => {
    execFile("schtasks", a, { windowsHide: true, timeout: opts.timeoutMs, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ status: err ? Number(err.code) || -1 : 0, stdout: String(stdout || ""), stderr: String(stderr || ""), error: err || null });
    });
  }));
  return Promise.resolve()
    .then(() => exec(args, { timeoutMs, windowsHide: true }))
    .then((out) => {
      const status = Number(out?.status);
      const stdout = String(out?.stdout || "");
      if (status === 0) return taskResultFromQuery(stdout);
      const stderr = String(out?.stderr || "").trim();
      const notFound = /cannot find the file|does not exist|The system cannot find/i.test(`${stderr} ${String(out?.error?.message || "")}`);
      return {
        ok: false,
        reason: notFound ? `the scheduled task ${task} is not registered on this host` : `schtasks exited ${Number.isFinite(status) ? status : "unknown"}${stderr ? `: ${clip(stderr, 160)}` : ""}`,
        notRegistered: notFound,
      };
    })
    .catch((err) => ({ ok: false, reason: `the read could not be started: ${clip(String((err && err.message) || err), 160)}` }));
}

/**
 * One probe: the task's Last Result plus the log's last line, with the cost of the read. The whole read is
 * bounded by `timeoutMs`, and `ms` is measured so the report can say what a pass costs.
 */
export async function probeWatchdogTask({ task = WATCHDOG_TASK, logFile = WATCHDOG_LOG, timeoutMs = WATCHDOG_RESULT_TIMEOUT_MS, run = null, now = null } = {}) {
  const started = (now ? now() : Date.now)();
  const read = await runTaskQuery({ task, timeoutMs, run });
  const ms = Math.max(0, (now ? now() : Date.now)() - started);
  const logLine = lastLogLine(logFile);
  return { ...read, logLine, ms, task, at: (now ? now() : Date.now)() };
}

/**
 * The token a FAIL line names, which is what a repeat has to match: `FAIL STALE ...` -> `stale`.
 *
 * A line whose first token is a PROGRAM name rather than a verdict is not a fact about the panel.
 * `FAIL panel-watchdog:` is the check refusing to run at all, so its shape is `refused`; `FAIL
 * launcher:` is the launcher saying the check did not run, so its shape is `didnotrun` - the two
 * are different facts and row 1801 was filed because both used to arrive as `refused`.
 */
export function logShapeOf(line) {
  const m = String(line || "").match(/\b(PASS|FAIL|WARN)\s+(\S+)/);
  if (!m) return "unstated";
  const raw = String(m[2] || "");
  const token = raw.replace(/[:.]+$/, "");
  if (!token) return "unstated";
  if (raw.includes(":")) return token.toLowerCase() === "launcher" ? DID_NOT_RUN_SHAPE : "refused";
  return token.toLowerCase();
}

/**
 * What one read is worth to the board, in the six shapes it can be:
 *
 *   pass         Last Result is 0 - the check ran and the loop ticked
 *   pending      a Task Scheduler state, not a verdict (running now, never run, disabled)
 *   unreadable   the question could not be asked, so nothing is claimed either way
 *   didNotRun    Last Result 3 - the launcher never got the check to a verdict (row 1801)
 *   failed       a real non-zero code; `confirmed` says whether a card has been earned yet
 */
export function watchdogFailureOf(read, { at = Date.now(), bootedAt = 0, seen = null, task = WATCHDOG_TASK } = {}) {
  if (!read || read.ok !== true) {
    return { kind: "unreadable", reason: String(read?.reason || "no answer from the task scheduler"), notRegistered: Boolean(read?.notRegistered), at };
  }
  const code = Number(read.code) || 0;
  if (code === 0) return { kind: "pass", code: 0, codeHex: hexOf(0), lastRun: String(read.lastRun || ""), at };
  const state = NOT_A_FAILURE.get(code);
  if (state) return { kind: "pending", code, codeHex: hexOf(code), words: state, at };
  // THE CHECK DID NOT RUN IS ITS OWN OUTCOME (row 1801). Code 3 is the launcher's: pwsh was killed
  // at the ceiling, or could not be started. No request was answered and no tick was counted, so
  // its shape is fixed - there is no panel fact to tell it apart by - and it can never be folded
  // into the panel-fault card a 1 raises.
  const didNotRun = code === WATCHDOG_DID_NOT_RUN_CODE;
  const shape = didNotRun ? DID_NOT_RUN_SHAPE : logShapeOf(read.logLine);
  const subject = `${hexOf(code)}|${shape}`;
  const lastRunMs = Number(read.lastRunMs) || 0;
  const predatesBoot = lastRunMs > 0 && bootedAt > 0 && lastRunMs < bootedAt;
  const repeated = Boolean(seen && seen.subject === subject);
  return {
    kind: didNotRun ? "didNotRun" : "failed",
    code,
    codeHex: hexOf(code),
    words: CODE_WORDS.get(code) || (code >= 0x80000000 ? "the task ended with an error code" : "a code this panel does not decode; the log line is the evidence"),
    shape,
    subject,
    logLine: String(read.logLine || ""),
    lastRun: String(read.lastRun || ""),
    lastRunMs,
    via: String(read.via || "schtasks"),
    task,
    readMs: Number(read.ms) || 0,
    predatesBoot,
    repeated,
    confirmed: predatesBoot || repeated,
    at,
  };
}

/** The card and the wake, in the words a reader needs: the code, the pass, and the log line. */
export function watchdogWords(fact) {
  const pass = fact.lastRun ? `its ${fact.lastRun} pass` : "its last pass";
  const said =
    `the scheduled task ${fact.task} recorded Last Result ${fact.code} (${fact.codeHex}) on ${pass}: ${fact.words}. ` +
    (fact.logLine ? `Its last log line reads: "${clip(fact.logLine, 220)}". ` : "Its log holds no line for that pass. ") +
    (fact.predatesBoot ? "That pass ran before this panel started, so a restart here cannot have caused it. " : "");
  if (fact.kind === "didNotRun") {
    // ROW 1801. A killed launcher and a frozen panel used to share Last Result 1, and the card for
    // it listed four panel faults for a pass that never asked the panel anything. This sentence
    // says which of the two happened, and says plainly that the panel was not the thing measured.
    return {
      title: `the panel watchdog did not run - Last Result ${fact.code} (${fact.codeHex})`,
      detail:
        said +
        "That is a fact about the launcher, not about the panel: no request was answered and no tick was counted, so this pass is not evidence that the board is frozen. " +
        "A panel fault reads differently - it is Last Result 1, from a check that did run - so this card is asking about the launcher, and the check's own launch and the request bounds are what to look at. " +
        "Nothing here restarts the panel or the scheduled task, so that decision is still the reader's.",
      evidence: [
        { label: "Last Result", value: `${fact.code} (${fact.codeHex})` },
        { label: "pass", value: fact.lastRun || "unstated" },
        { label: "what failed", value: "the launcher, before the check asked the panel anything" },
        { label: "log shape", value: fact.shape },
        { label: "read via", value: `${fact.via} in ${fact.readMs} ms` },
      ],
    };
  }
  const title = `the panel watchdog failed - Last Result ${fact.code} (${fact.codeHex})`;
  const detail =
    said +
    "The check ran, so this is a fact about the panel: it proves the event loop ticked (window 10s, minTicks 2, timeout 3s, connect 3s) and it never restarts the panel, so the decision above a frozen board is still the reader's.";
  const evidence = [
    { label: "Last Result", value: `${fact.code} (${fact.codeHex})` },
    { label: "pass", value: fact.lastRun || "unstated" },
    { label: "log shape", value: fact.shape },
    { label: "read via", value: `${fact.via} in ${fact.readMs} ms` },
  ];
  return { title, detail, evidence };
}

/**
 * Raise the board's watchdog-result wake from one failure. Answers what it decided, so the sentry can journal
 * a refusal it did not cause: `raised` is true only when a card was written. The rule's LEVEL is read by
 * `fired` from the assistant's own table, so a reader who sets `watchdogresult` to `alert` or `log` gets a card
 * or a journal line and no turn - the rule stays a rule.
 */
export function raiseWatchdogResultWake(assistant, fact) {
  if (!fact || (fact.kind !== "failed" && fact.kind !== "didNotRun")) return { raised: false, reason: `not a failure (${fact?.kind || "nothing"})` };
  if (!fact.confirmed) {
    return { raised: false, reason: `first sighting of ${fact.subject} while this panel is up; the next read has to agree before a turn is spent on it` };
  }
  if (!assistant || typeof assistant.fired !== "function") return { raised: false, reason: "no assistant to tell" };
  const { title, detail, evidence } = watchdogWords(fact);
  const alert = assistant.fired(WATCHDOG_RESULT_RULE, fact.subject, { title, detail, evidence, severity: "warn", assistantId: PRIMARY_ASSISTANT });
  return { raised: Boolean(alert), alertId: alert?.id || null, code: fact.code, codeHex: fact.codeHex, shape: fact.shape, subject: fact.subject };
}

// The board the sentry reports to. The state below lives on THAT instance, so two panels in two processes never
// share a clock and a test can drive one object.
let watchdogBoard = null;

/** Point the sentry's check at the assistant whose board a watchdog failure is news to. Answers what it bound. */
export function bindWatchdogResultWake(assistant) {
  watchdogBoard = assistant && typeof assistant.fired === "function" ? assistant : null;
  return watchdogBoard;
}

/** The clock and the last sighting, kept on the assistant: memory only, because a restart re-reads the task. */
function stateOf(assistant) {
  if (!assistant.watchdogResult || typeof assistant.watchdogResult !== "object") {
    assistant.watchdogResult = { nextAt: 0, inflight: false, seen: null, lastReadAt: 0, lastKind: "", lastReason: "" };
  }
  return assistant.watchdogResult;
}

/**
 * The sentry's door: one call per pass, and it answers at once. When the read is not due it costs one field
 * read and one comparison; when it is due it starts ONE bounded probe and lands the wake when that answers.
 * A failure that cannot be journaled must not take the sentry down, so the landing is caught.
 */
export function pollWatchdogResult(assistant, nowMs = Date.now(), { everyMs = WATCHDOG_RESULT_EVERY_MS, retryMs = WATCHDOG_RESULT_RETRY_MS, probe = probeWatchdogTask, options = {} } = {}) {
  // THE BIND IS THE ARMING SWITCH, the same shape `bindSleepGapWake` has: a sentry pass on a board nobody bound
  // (a harness that only wanted the rules, a boot before the wiring line) reads nothing and starts nothing.
  if (!watchdogBoard) return { started: false, reason: "no assistant bound yet" };
  const board = assistant || watchdogBoard;
  if (typeof board.fired !== "function") return { started: false, reason: "no assistant to tell" };
  const state = stateOf(board);
  const now = Number(nowMs) || Date.now();
  if (state.inflight) return { started: false, reason: "a read is already in flight" };
  if (now < Number(state.nextAt || 0)) return { started: false, reason: "not due" };
  state.inflight = true;
  // Set optimistically, so a probe that never settles cannot be started twice: the interval is the retry floor.
  state.nextAt = now + Math.max(1000, Number(everyMs) || WATCHDOG_RESULT_EVERY_MS);
  Promise.resolve()
    .then(() => probe(options))
    .then((read) => noteWatchdogResult(read, { assistant: board, nowMs: Number(read?.at) || now, everyMs, retryMs }))
    .catch((err) => {
      try {
        board.journalAdd("watchdogresult", null, `the read failed: ${clip(String((err && err.message) || err), 160)}`);
      } catch {
        /* nothing left to say it with */
      }
    })
    .finally(() => {
      state.inflight = false;
    });
  return { started: true, reason: "read started" };
}

/**
 * Land one read: decide its shape, keep the sighting, and raise the card only when it is earned. Answers what
 * it did, because the test and the report both read the decision rather than the journal.
 */
export function noteWatchdogResult(read, { assistant = null, nowMs = Date.now(), everyMs = WATCHDOG_RESULT_EVERY_MS, retryMs = WATCHDOG_RESULT_RETRY_MS } = {}) {
  const board = assistant || watchdogBoard;
  if (!board) return { raised: false, kind: "unbound", reason: "no assistant bound yet" };
  const state = stateOf(board);
  const at = Number(nowMs) || Date.now();
  state.lastReadAt = at;
  const fact = watchdogFailureOf(read, { at, bootedAt: Number(board.bootedAt) || 0, seen: state.seen, task: read?.task || WATCHDOG_TASK });
  state.lastKind = fact.kind;
  try {
    if (fact.kind === "failed" || fact.kind === "didNotRun") {
      state.seen = { subject: fact.subject, at: fact.at };
      const verdict = raiseWatchdogResultWake(board, fact);
      state.lastReason = verdict.raised ? `card ${verdict.alertId}` : verdict.reason;
      return { ...verdict, kind: fact.kind, confirmed: fact.confirmed };
    }
    // A pass clears the sighting: the failure is over, and the next one is a new fact with its own card.
    if (fact.kind === "pass") {
      state.seen = null;
      state.lastReason = "the last pass read 0";
      return { raised: false, kind: "pass", reason: state.lastReason };
    }
    if (fact.kind === "pending") {
      state.lastReason = `${fact.codeHex}: ${fact.words}`;
      return { raised: false, kind: "pending", reason: state.lastReason };
    }
    // An unreadable answer is not a verdict: one journal line per distinct reason, and a slower clock.
    state.nextAt = at + Math.max(1000, Number(retryMs) || WATCHDOG_RESULT_RETRY_MS);
    if (state.lastReason !== fact.reason) {
      state.lastReason = fact.reason;
      board.journalAdd("watchdogresult", null, `the task result could not be read (${fact.reason}); asking again in ${Math.round((Number(retryMs) || WATCHDOG_RESULT_RETRY_MS) / 60_000)} minutes, and this is not a watchdog failure`);
    }
    return { raised: false, kind: "unreadable", reason: fact.reason };
  } catch (err) {
    try {
      board.journalAdd("watchdogresult", null, `the watchdog result could not be filed: ${clip(String((err && err.message) || err), 160)}`);
    } catch {
      /* nothing left to say it with */
    }
    return { raised: false, kind: fact.kind, reason: String((err && err.message) || err) };
  }
}
