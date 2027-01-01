#!/usr/bin/env node
// tools/panel-watchdog-notify.mjs - the watchdog's status record, and the notifier that reads it from OUTSIDE the
// panel and raises a signal when the record goes stale.
//
// WHY THIS FILE EXISTS (queue row 1809). Every alerting path on this board terminates inside the panel: the card,
// the approval, the queue row, the queued wake. A panel that is frozen, wedged in a long synchronous pass or dead
// takes all of them with it, so the one fault the board is least able to report is its own. The watchdog does not
// have that problem - it is a scheduled task, outside the panel's process - and it already tells "the check did not
// run" (exit 3) from "the panel is frozen" (exit 1). What it never had was a surface a person could look at without
// reading its log: lib/watchdog-result.js lifts the task's Last Result onto the board, but it does that from a
// sentry pass INSIDE the panel (its own header, lib/watchdog-result.js:39-45: "this rule runs inside the process it
// is reporting on ... a panel that never comes back is still a person having to look"). Tonight the reader asked
// why the watchdog was failing often, and the answer was a log file he had to go and read.
//
// SO: A RECORD EVERY PASS, A RULE BESIDE IT, AND A CHANNEL THAT IS NOT THE PANEL.
//
//   1. THE RECORD. tools/panel-watchdog-launch.py runs this file's `pass` subcommand after every check, including
//      the passes that did not run (a killed pwsh, a missing script). It appends one entry to
//      <state dir>/panel-watchdog-status.json: when the pass ended, its exit code, the verdict that code means, the
//      check's own last line as the detail, how long the pass took, and the gap since the previous entry. The file
//      is rewritten atomically (temp file + rename in the same folder), so a reader never sees half of it.
//
//   2. THE RULE. `judge` reads that record and answers one question: is there a fact here a person has to see? The
//      thresholds are named here rather than tuned in place:
//        - STALE_PASSES (3) of the task's own cadence with no entry at all is STALE. At the installed five minute
//          cadence that is fifteen minutes, so two consecutive task cycles can be late without a word.
//        - FAIL_STREAK (2) failed entries in a row is FAILING. One timeout is not enough: a single slow pass on a
//          loaded host is the noise this rule exists to not repeat, and the in-panel rule already asks for a second
//          look before it wakes anyone (lib/watchdog-result.js, THE THRESHOLD AND THE DEBOUNCE).
//        - A GAP longer than the stale bound, between two entries, is its own kind: the task stopped running and
//          started again (a sleeping host, a disabled task, a killed launcher), and the board was dark for that
//          window. It is reported on the first pass after it and cleared by the next healthy pass.
//
//   3. THE ALARM, AND THE CHANNELS. When the rule says raise, the alarm is written to
//      <state dir>/panel-watchdog-alarm.json - the durable fact, in the folder the reader already watches - and a
//      Windows toast is shown through powershell.exe, which is the one visible surface on this machine that does not
//      need a service, a tray process or a listener. The alarm file records what each channel answered, so "the
//      toast did not appear" is readable rather than guessed. The process exits 1 while an alarm stands, so the
//      notifier's OWN scheduled task carries the failure in Task Scheduler's Last Result the same way the check's
//      does.
//
//   4. THE RECOVERY. `judge` CLEARS the alarm the first time the record reads healthy - the file is removed, not
//      downgraded, and the sentence says which pass cleared it. An alarm that outlives its fault is the failure mode
//      this rule is written against.
//
// WHY NOT THE THREE OBVIOUS ALTERNATIVES.
//   - A panel route that serves the watchdog's verdict: it is the panel, so it is exactly what is missing when the
//     panel is the fault. Rejected by the rule the row is built on, not by taste.
//   - A tray item, a second window or a small GUI of its own: that is a process to keep alive, start at logon and
//     repair when it dies - a new service, which the row asked not to add. A toast is one line of PowerShell and no
//     resident process.
//   - A second log file inside the watched folder: a log is what nobody read tonight. What makes this different is
//     that the file is a RECORD WITH A VERDICT and a rule that reads it, so `judge` can be run by anything - a
//     scheduled task, a shortcut, a person at a console - and answer in one exit code.
//
// THE HONEST LIMIT, WRITTEN DOWN RATHER THAN PAPERED OVER. The launcher runs the notifier at the end of every pass,
// so an alarm raised from that clock is raised the moment a pass ENDS. That cannot notice a silence no pass
// interrupts: if the task itself stops, nothing runs to see the record age. The record is written for exactly that
// case (its `at` is the age the rule reads), and `judge` is a standalone verb so a SECOND clock - its own task, a
// shortcut, `npm run watchdog:notify` - closes the gap. Which of those the reader wants is a decision about his own
// machine and his own noise, so this landing builds the mechanism and leaves the cron to him; the PR body says so.
//
// WHAT IT NEVER DOES. It never starts, restarts, stops or re-registers the panel or the task; it never reads the
// panel (no route, no socket, no token); it writes only the two files named above, and it never touches the log the
// check writes.
//
// SHARED FILES. This file is DEPLOYED to %USERPROFILE%\.wag beside the launcher and the check (tools/sync-panel-watchdog.mjs),
// so it imports nothing from lib/: a deployed copy in another folder cannot reach this checkout. Its tests import
// it by path and pin the decisions below (test/panel-watchdog-notify.test.js).
//
// USAGE
//   node tools/panel-watchdog-notify.mjs pass --code 0 [--detail "the check's last line"] [--pass-ms 13700]
//   node tools/panel-watchdog-notify.mjs pass --code 1 --detail "TIMEOUT after 3204ms ..."
//   node tools/panel-watchdog-notify.mjs judge [--no-toast] [--json]
//   node tools/panel-watchdog-notify.mjs state [--json]
//
// Options
//   --status <file>          the record (default: <state dir>/panel-watchdog-status.json)
//   --alarm <file>           the alarm  (default: <state dir>/panel-watchdog-alarm.json)
//   --cadence-seconds <n>    the task's own cycle, which the stale bound is a multiple of (default 300)
//   --now <iso|epoch-ms>     the instant to judge at (default: now); for a re-read of a record's age
//   --code <n>               the pass's exit code: 0 pass, 1 fail, 2 usage, 3 did not run
//   --detail <text>          one line of the check's own words, kept in the record
//   --pass-ms <n>            how long the pass took
//   --no-toast               write the alarm and change nothing on screen (a by-hand run, a test)
//   --json                   print the answer as data
//   --quiet                  print nothing when there is nothing to say
//
// Exit: 0 no alarm is standing - 1 an alarm is standing (raised by this run or already there) - 2 a usage error.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const STATUS_VERSION = 1;
export const STATUS_FILE_NAME = "panel-watchdog-status.json";
export const ALARM_FILE_NAME = "panel-watchdog-alarm.json";

/** The task's own cycle (the installed AgentWorktreeGui_PanelWatchdog repeats every five minutes). */
export const DEFAULT_CADENCE_SECONDS = 300;

/** How many task cycles may pass with no entry before the record is stale. Two late cycles are not an alarm. */
export const STALE_PASSES = 3;

/** How many failed entries in a row raise an alarm. ONE timeout is not enough: that is the crying-wolf case. */
export const FAIL_STREAK = 2;

/** The record keeps this many entries. Enough to read the shape of a bad hour, small enough to stay a few KB. */
export const RECENT_MAX = 12;

/** The detail is the check's own line, which can be long; only the head of it is kept in the record. */
export const DETAIL_MAX = 400;

/** The one visible passage out of the panel's process on Windows: Windows PowerShell's registered app id. */
export const TOAST_APP_ID = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

/** The toast gets this long before it is abandoned. It is a signal, never a reason to hold a pass open. */
export const TOAST_TIMEOUT_MS = 5000;

const USAGE = `panel-watchdog-notify - the watchdog's status record and its out-of-band notifier

  node tools/panel-watchdog-notify.mjs pass --code <n> [--detail <text>] [--pass-ms <n>]   record a pass, then judge
  node tools/panel-watchdog-notify.mjs judge [--no-toast]                                 judge the record as it stands
  node tools/panel-watchdog-notify.mjs state [--json]                                     the record and the alarm

  --status <file>  --alarm <file>  --cadence-seconds <n>  --now <iso|epoch-ms>  --no-toast  --json  --quiet

Exit: 0 no alarm standing, 1 an alarm standing, 2 a usage error.`;

const fail = (message, code = 2) => {
  process.stderr.write(`panel-watchdog-notify: ${message}\n`);
  process.exit(code);
};

const clip = (value, max = DETAIL_MAX) => {
  const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
};

const ms = (value) => `${Math.round(Number(value) || 0).toLocaleString("en-US")}`;

const minutes = (value) => `${(Number(value) / 60_000).toFixed(1)} min`;

// ---- where the files are -----------------------------------------------------------------------------------------

/**
 * The state directory the panel itself writes: WAG_HOME, else %USERPROFILE%\.wag, then `state`. The panel resolves
 * it the same way (lib/paths.js statePaths), so the record sits beside jobs.json rather than in a folder of its own.
 */
export function stateDirOf(env = process.env, home = os.homedir()) {
  const base = String(env.WAG_HOME || "").trim();
  return path.join(base || path.join(home, ".wag"), "state");
}

export function defaultFiles(env = process.env, home = os.homedir()) {
  const dir = stateDirOf(env, home);
  return { status: path.join(dir, STATUS_FILE_NAME), alarm: path.join(dir, ALARM_FILE_NAME) };
}

// ---- the record ------------------------------------------------------------------------------------------------

/** The word an exit code means, which is the word the record and the alarm carry. */
export function verdictOf(code) {
  const n = Number(code);
  if (n === 0) return "pass";
  if (n === 1) return "fail";
  if (n === 2) return "usage";
  if (n === 3) return "did-not-run";
  return "unknown";
}

/** The bound, in ms, past which a record with no new entry is stale: the task's cadence times STALE_PASSES. */
export function staleAfterMs(cadenceSeconds = DEFAULT_CADENCE_SECONDS) {
  const cadence = Number(cadenceSeconds) > 0 ? Number(cadenceSeconds) : DEFAULT_CADENCE_SECONDS;
  return cadence * 1000 * STALE_PASSES;
}

/**
 * The record after one pass. Pure: the caller hands in the instant, so a test can place two passes an hour apart
 * without waiting an hour. Never throws on a malformed previous record - a file an older build wrote, or a hand
 * edit, is treated as no history rather than as a reason to stop recording, because the record is the surface that
 * has to survive the thing that broke everything else.
 */
export function recordPass(previous, { atMs = Date.now(), code = 0, detail = "", passMs = null } = {}) {
  const at = Number(atMs);
  const when = Number.isFinite(at) && at > 0 ? at : Date.now();
  const prev = previous && typeof previous === "object" ? previous : {};
  const prevAt = Number(prev.atMs);
  const hasPrev = Number.isFinite(prevAt) && prevAt > 0;
  const verdict = verdictOf(code);

  const kept = Array.isArray(prev.recent) ? prev.recent.filter((e) => e && typeof e === "object") : [];
  const recent = kept.slice(Math.max(0, kept.length - (RECENT_MAX - 1)));
  recent.push({ at: new Date(when).toISOString(), atMs: when, code: Number(code), verdict, detail: clip(detail) });

  // THE STREAK IS READ OFF THE ENTRIES, not off a counter the last writer kept: a record whose history says two
  // failures in a row is failing even if a stale counter beside it disagrees. Derived state cannot drift.
  let consecutive = 0;
  for (let i = recent.length - 1; i >= 0 && recent[i].verdict !== "pass"; i -= 1) consecutive += 1;
  const firstFailAt = consecutive > 0 ? recent[recent.length - consecutive]?.at || null : null;
  const lastPassAt = verdict === "pass" ? new Date(when).toISOString() : prev.lastPassAt || null;

  return {
    version: STATUS_VERSION,
    kind: "panel-watchdog-status",
    at: new Date(when).toISOString(),
    atMs: when,
    code: Number(code),
    verdict,
    detail: clip(detail),
    passMs: Number.isFinite(Number(passMs)) && Number(passMs) >= 0 ? Number(passMs) : null,
    previousAt: hasPrev ? new Date(prevAt).toISOString() : null,
    // The gap is the fact a stale record cannot carry: it says how long the watchdog was silent BEFORE this entry,
    // so the first pass after a sleeping host or a disabled task can report the window it missed.
    gapMs: hasPrev ? Math.max(0, when - prevAt) : null,
    passes: (Number(prev.passes) || 0) + 1,
    consecutive,
    firstFailAt,
    lastPassAt,
    recent,
  };
}

/**
 * Is there a fact here a person has to see? One decision, no I/O, so every shape below is pinned by test.
 *
 * The order matters: a record that has stopped being written is a stronger fact than what its last entry said,
 * and a gap is reported before a single failure because a gap means there was no pass at all.
 */
export function judgeStatus(record, { now = Date.now(), cadenceSeconds = DEFAULT_CADENCE_SECONDS } = {}) {
  const staleMs = staleAfterMs(cadenceSeconds);
  const at = Number(record?.atMs);
  if (!record || !Number.isFinite(at) || at <= 0) {
    return {
      raise: false,
      kind: "no-record",
      staleMs,
      sentence: "no status record has been written yet, so there is nothing to judge: this is a fresh install, not a healthy watchdog",
    };
  }

  const ageMs = Math.max(0, Number(now) - at);
  const verdict = record.verdict || verdictOf(record.code);
  const consecutive = Number(record.consecutive) || 0;
  const where = `the last pass ended ${record.at}`;

  if (ageMs > staleMs) {
    return {
      raise: true,
      kind: "stale",
      staleMs,
      ageMs,
      sentence: `the watchdog recorded nothing for ${minutes(ageMs)} (${where}, ${verdict}); ${STALE_PASSES} task cycles at the ${Math.round(staleMs / 1000)}s bound is the stale mark, so the check is not running or the machine was asleep`,
    };
  }
  if (consecutive >= FAIL_STREAK) {
    return {
      raise: true,
      kind: "failing",
      staleMs,
      ageMs,
      sentence: `${consecutive} watchdog passes in a row did not pass (${verdict} ${record.code}, ${where}): ${clip(record.detail, 200) || "the check said nothing"}`,
    };
  }
  if (Number(record.gapMs) > staleMs) {
    return {
      raise: true,
      kind: "gap",
      staleMs,
      ageMs,
      sentence: `the watchdog did not run for ${minutes(record.gapMs)} (${record.previousAt} to ${record.at}), so the board was dark for that window; this pass ${verdict === "pass" ? "passed" : `ended ${verdict}`}`,
    };
  }
  if (verdict !== "pass") {
    return {
      raise: false,
      kind: "single-failure",
      staleMs,
      ageMs,
      sentence: `one ${verdict} pass (${record.code}, ${where}); ${FAIL_STREAK} in a row is what raises, so this is held for the next pass`,
    };
  }
  return { raise: false, kind: "ok", staleMs, ageMs, sentence: `the record is current: ${where} and the check passed` };
}

// ---- files -----------------------------------------------------------------------------------------------------

/** Read a JSON file without ever throwing: `{doc, error}` is the answer a caller has to distinguish. */
export function readJson(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") return { doc: null, error: "missing" };
    return { doc: null, error: String((err && err.message) || err) };
  }
  try {
    return { doc: JSON.parse(text), error: null };
  } catch (err) {
    return { doc: null, error: `not JSON: ${String((err && err.message) || err)}` };
  }
}

/**
 * Write JSON so a reader never sees half a file: the temp name lives in the same folder (a rename across volumes is
 * a copy) and the rename is the only step a reader can observe.
 */
export function writeJson(file, doc) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  renameSync(temp, file);
}

// ---- the visible channel -----------------------------------------------------------------------------------------

/**
 * The PowerShell the toast runs, as one script text. Title and body travel in the ENVIRONMENT rather than inside the
 * script, so a detail line carrying a quote, a bracket or a newline cannot become code.
 */
export function toastScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    `[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null`,
    "$template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)",
    "$texts = $template.GetElementsByTagName('text')",
    "$texts.Item(0).AppendChild($template.CreateTextNode($env:WAG_TOAST_TITLE)) | Out-Null",
    "$texts.Item(1).AppendChild($template.CreateTextNode($env:WAG_TOAST_BODY)) | Out-Null",
    "$toast = [Windows.UI.Notifications.ToastNotification]::new($template)",
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${TOAST_APP_ID}').Show($toast)`,
  ].join("\n");
}

/**
 * The argv a toast is shown with. `powershell.exe` rather than pwsh: the WinRT notification types are reachable from
 * Windows PowerShell on this machine and NOT from PowerShell 7 (measured on this host: pwsh 7.6.11 answers "Unable to
 * find type [Windows.UI.Notifications.ToastNotificationManager ...]" for the same script that powershell.exe shows).
 * -EncodedCommand carries the script as base64 UTF-16LE, so no quoting layer can reinterpret it.
 */
export function toastArgs({ title, body }) {
  const script = toastScript();
  return {
    program: "powershell.exe",
    args: ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
    env: { WAG_TOAST_TITLE: clip(title, 120), WAG_TOAST_BODY: clip(body, 240) },
  };
}

const runFile = (program, args, options) =>
  new Promise((resolve, reject) => {
    execFile(program, args, options, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve({ stdout, stderr })));
  });

/**
 * Show one toast, and answer with what the channel did. It is best effort BY DESIGN: a machine with notifications
 * switched off, a locked session or a missing powershell.exe is a channel that did not fire, and the alarm file still
 * says the truth. `run` is injectable so a test can prove the argv without putting a window on anyone's screen.
 */
export async function showToast({ title, body, run = runFile, platform = process.platform } = {}) {
  if (platform !== "win32") return { attempted: false, ok: false, detail: `a toast needs Windows; this host answers ${platform}` };
  const { program, args, env } = toastArgs({ title, body });
  try {
    await run(program, args, { timeout: TOAST_TIMEOUT_MS, windowsHide: true, env: { ...process.env, ...env } });
    return { attempted: true, ok: true, detail: "powershell.exe showed the toast" };
  } catch (err) {
    const said = clip((err && (err.stderr || err.message)) || err, 200);
    return { attempted: true, ok: false, detail: said || "powershell.exe exited without a word" };
  }
}

// ---- the decision, applied to the files --------------------------------------------------------------------------

/**
 * Raise or clear, and write both facts down. The alarm FILE is the only owner of "an alarm is standing": the record
 * never carries a copy, so the two can never disagree. A standing alarm of the same kind is not raised twice (its
 * `raisedAt` is the start of the episode and its toast is already spent); a different kind is a different fact.
 */
export async function applyVerdict({
  record,
  decision,
  alarmFile,
  now = Date.now(),
  toast = true,
  show = showToast,
} = {}) {
  const standing = readJson(alarmFile);
  const current = standing.doc && typeof standing.doc === "object" ? standing.doc : null;

  if (!decision.raise) {
    if (!current) return { changed: false, standing: false, decision, cleared: null };
    try {
      rmSync(alarmFile, { force: true });
    } catch (err) {
      return { changed: false, standing: true, decision, cleared: null, error: String((err && err.message) || err) };
    }
    return { changed: true, standing: false, decision, cleared: { kind: current.kind, raisedAt: current.raisedAt, clearedAt: new Date(now).toISOString() } };
  }

  const sentAt = new Date(now).toISOString();
  const alarm = {
    version: STATUS_VERSION,
    kind: "panel-watchdog-alarm",
    alarm: decision.kind,
    raisedAt: current && current.alarm === decision.kind ? current.raisedAt : sentAt,
    sentence: decision.sentence,
    at: record?.at || null,
    atMs: Number(record?.atMs) || null,
    code: Number(record?.code),
    verdict: record?.verdict || verdictOf(record?.code),
    detail: clip(record?.detail),
    consecutive: Number(record?.consecutive) || 0,
    staleMs: decision.staleMs,
    channels: current && current.alarm === decision.kind ? current.channels || {} : {},
  };
  const first = !current || current.alarm !== decision.kind;
  writeJson(alarmFile, alarm);
  if (!first) return { changed: false, standing: true, decision, alarm, cleared: null, toasted: null };

  if (!toast) {
    alarm.channels = { toast: { attempted: false, ok: false, detail: "not asked for on this run (--no-toast)" } };
    writeJson(alarmFile, alarm);
    return { changed: true, standing: true, decision, alarm, cleared: null, toasted: alarm.channels.toast };
  }
  const answered = await show({ title: `Panel watchdog: ${decision.kind}`, body: decision.sentence });
  alarm.channels = { toast: answered };
  writeJson(alarmFile, alarm);
  return { changed: true, standing: true, decision, alarm, cleared: null, toasted: answered };
}

// ---- the CLI ----------------------------------------------------------------------------------------------------

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  const takesValue = new Set(["--status", "--alarm", "--cadence-seconds", "--now", "--code", "--detail", "--pass-ms"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      out.flags.help = true;
      continue;
    }
    if (arg === "--no-toast") {
      out.flags.noToast = true;
      continue;
    }
    if (arg === "--json") {
      out.flags.json = true;
      continue;
    }
    if (arg === "--quiet") {
      out.flags.quiet = true;
      continue;
    }
    if (takesValue.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined) return { error: `usage: ${arg} needs a value` };
      out.flags[arg.replace(/^--/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
      i += 1;
      continue;
    }
    if (String(arg).startsWith("--")) return { error: `usage: unknown option ${arg}` };
    out._.push(arg);
  }
  return out;
}

function nowOf(value) {
  if (value === undefined || value === null) return Date.now();
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return Number(text);
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function run(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    process.stderr.write(`panel-watchdog-notify: ${parsed.error}\n${USAGE}\n`);
    return 2;
  }
  const { flags } = parsed;
  if (flags.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const command = String(parsed._[0] || "judge").trim();
  if (!["pass", "judge", "state"].includes(command)) {
    process.stderr.write(`panel-watchdog-notify: unknown command ${command}\n${USAGE}\n`);
    return 2;
  }

  const fallback = defaultFiles();
  const statusFile = path.resolve(flags.status || fallback.status);
  const alarmFile = path.resolve(flags.alarm || fallback.alarm);
  const cadenceSeconds = Number(flags.cadenceSeconds) > 0 ? Number(flags.cadenceSeconds) : DEFAULT_CADENCE_SECONDS;
  const now = nowOf(flags.now);
  if (now === null) {
    process.stderr.write(`panel-watchdog-notify: --now needs an ISO instant or epoch milliseconds, not ${flags.now}\n`);
    return 2;
  }

  if (command === "state") {
    const loaded = readJson(statusFile);
    const standing = readJson(alarmFile);
    if (flags.json) {
      process.stdout.write(`${JSON.stringify({ statusFile, alarmFile, status: loaded.doc, statusError: loaded.error, alarm: standing.doc, alarmError: standing.error }, null, 2)}\n`);
      return standing.doc ? 1 : 0;
    }
    process.stdout.write(`panel-watchdog status: ${statusFile}\n`);
    if (loaded.error) process.stdout.write(`  read: ${loaded.error === "missing" ? "no pass has been recorded yet" : loaded.error}\n`);
    const record = loaded.doc;
    if (record && typeof record === "object") {
      process.stdout.write(`  at ${record.at}  verdict ${record.verdict}  code ${record.code}  passes ${record.passes}  consecutive ${record.consecutive}\n`);
      if (record.detail) process.stdout.write(`  detail ${clip(record.detail, 160)}\n`);
      if (record.gapMs != null) process.stdout.write(`  gap since the previous pass: ${ms(record.gapMs)} ms\n`);
    }
    process.stdout.write(`panel-watchdog alarm: ${alarmFile}\n`);
    if (standing.doc && typeof standing.doc === "object") {
      process.stdout.write(`  STANDING ${standing.doc.alarm} since ${standing.doc.raisedAt}: ${standing.doc.sentence}\n`);
      const channel = standing.doc.channels && standing.doc.channels.toast;
      if (channel) process.stdout.write(`  toast: ${channel.ok ? "shown" : "not shown"} - ${channel.detail}\n`);
      return 1;
    }
    process.stdout.write(`  none${standing.error && standing.error !== "missing" ? ` (${standing.error})` : ""}\n`);
    return 0;
  }

  let record = readJson(statusFile).doc;
  if (command === "pass") {
    const code = Number(flags.code);
    if (!Number.isInteger(code) || code < 0) {
      process.stderr.write(`panel-watchdog-notify: pass needs --code <n>, the exit code the check returned\n`);
      return 2;
    }
    record = recordPass(record, { atMs: now, code, detail: flags.detail || "", passMs: flags.passMs });
    writeJson(statusFile, record);
  }

  const decision = judgeStatus(record, { now, cadenceSeconds });
  const applied = await applyVerdict({ record, decision, alarmFile, now, toast: !flags.noToast });

  if (flags.json) {
    process.stdout.write(`${JSON.stringify({ command, statusFile, alarmFile, decision, applied }, null, 2)}\n`);
  } else if (!flags.quiet || decision.raise || applied.cleared) {
    const head = decision.raise ? `ALARM ${decision.kind}` : applied.cleared ? "CLEARED" : "ok";
    process.stdout.write(`panel-watchdog-notify: ${head} - ${decision.sentence}\n`);
    if (applied.cleared) process.stdout.write(`panel-watchdog-notify: the ${applied.cleared.kind} alarm raised at ${applied.cleared.raisedAt} is cleared; the file is gone\n`);
    if (applied.toasted) process.stdout.write(`panel-watchdog-notify: toast ${applied.toasted.ok ? "shown" : `not shown (${applied.toasted.detail})`}\n`);
    if (decision.raise) process.stdout.write(`panel-watchdog-notify: ${alarmFile}\n`);
  }
  return applied.standing ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2));
}
