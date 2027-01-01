// test/panel-watchdog-notify.test.js - the watchdog's record, and the rule that raises a signal from it.
//
// Queue row 1809. Every alerting path on this board ends inside the panel, so a frozen panel takes the card, the
// queue row and the alert with it. tools/panel-watchdog-notify.mjs is the escape hatch: the launcher records every
// pass into <state dir>/panel-watchdog-status.json and this tool judges that record from OUTSIDE the panel, writing
// an alarm and showing a toast when it is stale or failing, and clearing both when a healthy pass arrives.
//
// WHAT THIS FILE PINS, in the order the row asks for it:
//   - a STALE record raises the signal, and a FRESH one does not (the row's own test requirement);
//   - ONE timeout is not enough to raise, so a loaded host does not cry wolf;
//   - a healthy pass CLEARS a standing alarm, because a red badge nobody can clear is the failure mode the row
//     names;
//   - the record carries the two timestamps a reader needs (when the pass ended, the gap before it), the verdict and
//     the last error;
//   - the visible channel is built as one encoded PowerShell command with the text in the ENVIRONMENT, so a detail
//     line carrying a quote or a bracket can never become code - and no test here shows a toast on anyone's screen.
//
// Nothing in this file touches %USERPROFILE%: every file is under this test's temp directory.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";

const ROOT = path.join(import.meta.dirname, "..");
const TOOL = path.join(ROOT, "tools", "panel-watchdog-notify.mjs");
const TEMP = mkdtempSync(path.join(os.tmpdir(), "wtgui-watchdog-notify-"));

after(() => {
  rmSync(TEMP, { recursive: true, force: true });
});

const tool = await import(pathToFileURL(TOOL).href);
const MINUTE = 60_000;
const CADENCE = 300; // the installed task's five minute cycle
const STALE_MS = tool.staleAfterMs(CADENCE); // 15 minutes, the bound the rule reads

let seq = 0;
/** One case's two files, under the temp root, never shared between cases. */
function files() {
  seq += 1;
  return {
    status: path.join(TEMP, `status-${seq}.json`),
    alarm: path.join(TEMP, `alarm-${seq}.json`),
  };
}

function run(args) {
  return spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", windowsHide: true, timeout: 60_000 });
}

/** One pass through the CLI: the same verb the launcher runs, with the toast switched off. */
function pass(where, code, { now = Date.now(), detail = "", extra = [] } = {}) {
  return run([
    "pass",
    "--code", String(code),
    "--detail", detail,
    "--status", where.status,
    "--alarm", where.alarm,
    "--cadence-seconds", String(CADENCE),
    "--now", String(now),
    "--no-toast",
    ...extra,
  ]);
}

function judge(where, { now = Date.now() } = {}) {
  return run(["judge", "--status", where.status, "--alarm", where.alarm, "--cadence-seconds", String(CADENCE), "--now", String(now), "--no-toast"]);
}

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

// ---- the record -------------------------------------------------------------------------------------------------

test("a pass is recorded with its timestamps, its verdict and the check's last line", () => {
  const first = tool.recordPass(null, { atMs: 1_700_000_000_000, code: 0, detail: "PASS pid=3492 samples 1 -> 98", passMs: 13_700 });
  assert.equal(first.version, tool.STATUS_VERSION);
  assert.equal(first.at, new Date(1_700_000_000_000).toISOString());
  assert.equal(first.atMs, 1_700_000_000_000);
  assert.equal(first.verdict, "pass");
  assert.equal(first.code, 0);
  assert.equal(first.passMs, 13_700);
  assert.equal(first.passes, 1);
  assert.equal(first.consecutive, 0);
  assert.equal(first.previousAt, null, "the first pass has no history to compare with");
  assert.equal(first.gapMs, null);
  assert.equal(first.recent.at(-1).detail, "PASS pid=3492 samples 1 -> 98");

  const second = tool.recordPass(first, { atMs: 1_700_000_300_000, code: 1, detail: "TIMEOUT after 3204ms (bound 3000ms)" });
  assert.equal(second.previousAt, new Date(1_700_000_000_000).toISOString());
  assert.equal(second.gapMs, 300_000, "the gap since the previous pass is the fact a stale record cannot carry");
  assert.equal(second.verdict, "fail");
  assert.equal(second.consecutive, 1);
  assert.equal(second.lastPassAt, first.at, "the last healthy pass survives a failure beside it");
  assert.equal(second.passes, 2);
});

test("the record keeps a bounded history, and the streak is read off the entries rather than a counter", () => {
  let record = null;
  for (let i = 0; i < tool.RECENT_MAX + 5; i += 1) {
    record = tool.recordPass(record, { atMs: 1_700_000_000_000 + i * 60_000, code: i % 2 === 0 ? 0 : 1 });
  }
  assert.equal(record.passes, tool.RECENT_MAX + 5, "the total keeps counting past the kept window");
  assert.ok(record.recent.length <= tool.RECENT_MAX, `the history is capped at ${tool.RECENT_MAX} entries`);

  // The counter is DERIVED from the entries by recordPass, never carried forward blindly: two failures in a row are
  // failing even when the previous file claimed a streak of nine.
  const derived = tool.recordPass({ recent: [{ verdict: "fail", at: "2027-01-01T00:00:00.000Z", code: 1 }], consecutive: 9 }, { atMs: Date.now(), code: 1 });
  assert.equal(derived.consecutive, 2, "the streak is the trailing run of non-pass entries, not the old counter plus one");
  assert.equal(tool.judgeStatus(derived, { now: derived.atMs, cadenceSeconds: CADENCE }).kind, "failing");
});

test("a detail line is clipped, so one enormous line cannot grow the record", () => {
  const record = tool.recordPass(null, { atMs: Date.now(), code: 1, detail: "x".repeat(5000) });
  assert.ok(record.detail.length <= tool.DETAIL_MAX, `the detail is capped at ${tool.DETAIL_MAX} characters`);
});

// ---- the rule: stale raises, fresh does not --------------------------------------------------------------------

test("a FRESH healthy record does not raise the signal", () => {
  const record = tool.recordPass(null, { atMs: 1_700_000_000_000, code: 0, detail: "PASS" });
  const decision = tool.judgeStatus(record, { now: 1_700_000_060_000, cadenceSeconds: CADENCE });
  assert.equal(decision.raise, false);
  assert.equal(decision.kind, "ok");
  assert.match(decision.sentence, /the record is current/);
});

test("a STALE record raises the signal, and names the age and the bound", () => {
  const record = tool.recordPass(null, { atMs: 1_700_000_000_000, code: 0, detail: "PASS" });
  const decision = tool.judgeStatus(record, { now: 1_700_000_000_000 + STALE_MS + 1, cadenceSeconds: CADENCE });
  assert.equal(decision.raise, true);
  assert.equal(decision.kind, "stale");
  assert.match(decision.sentence, /the watchdog recorded nothing for/);
  assert.match(decision.sentence, /15\.0 min/);
  assert.equal(decision.staleMs, STALE_MS);
  // One cycle late is NOT stale: two late cycles are the slack the bound exists to give.
  assert.equal(tool.judgeStatus(record, { now: 1_700_000_000_000 + 2 * CADENCE * 1000, cadenceSeconds: CADENCE }).raise, false);
});

test("one failed pass is held, two in a row raise, and a timeout alone never cries wolf", () => {
  const ok = tool.recordPass(null, { atMs: 1_700_000_000_000, code: 0, detail: "PASS" });
  const oneTimeout = tool.recordPass(ok, { atMs: 1_700_000_300_000, code: 1, detail: "TIMEOUT after 3204ms (bound 3000ms)" });
  const held = tool.judgeStatus(oneTimeout, { now: 1_700_000_320_000, cadenceSeconds: CADENCE });
  assert.equal(held.raise, false, "a single timeout must not raise: it is the noise this rule exists to not repeat");
  assert.equal(held.kind, "single-failure");

  const two = tool.recordPass(oneTimeout, { atMs: 1_700_000_600_000, code: 1, detail: "TIMEOUT after 3204ms (bound 3000ms)" });
  const raised = tool.judgeStatus(two, { now: 1_700_000_620_000, cadenceSeconds: CADENCE });
  assert.equal(raised.raise, true);
  assert.equal(raised.kind, "failing");
  assert.match(raised.sentence, /2 watchdog passes in a row did not pass/);
  assert.match(raised.sentence, /TIMEOUT after 3204ms/, "the alarm carries the check's own words");
});

test("a gap longer than the stale bound is its own alarm: the board was dark for that window", () => {
  const before = tool.recordPass(null, { atMs: 1_700_000_000_000, code: 0 });
  const after = tool.recordPass(before, { atMs: 1_700_000_000_000 + 4 * 60 * MINUTE, code: 0, detail: "PASS" });
  const decision = tool.judgeStatus(after, { now: after.atMs, cadenceSeconds: CADENCE });
  assert.equal(decision.raise, true);
  assert.equal(decision.kind, "gap");
  assert.match(decision.sentence, /did not run for/);
});

test("a record that was never written is not evidence, and a corrupt one is treated as no history", () => {
  assert.equal(tool.judgeStatus(null, { cadenceSeconds: CADENCE }).raise, false);
  assert.equal(tool.judgeStatus(null, { cadenceSeconds: CADENCE }).kind, "no-record");
  assert.equal(tool.judgeStatus({ atMs: 0 }, { cadenceSeconds: CADENCE }).kind, "no-record");

  const where = files();
  writeFileSync(where.status, "{ this is not json", "utf8");
  const recovered = pass(where, 0, { detail: "PASS after a hand edit" });
  assert.equal(recovered.status, 0, `a corrupt record must not stop the recording: ${recovered.stdout}${recovered.stderr}`);
  const record = readJson(where.status);
  assert.equal(record.passes, 1, "the corrupt file was replaced, not merged into");
  assert.equal(record.verdict, "pass");
});

// ---- the CLI: the files it writes ------------------------------------------------------------------------------

test("`pass` writes the record and leaves no alarm on a healthy pass", () => {
  const where = files();
  const at = 1_700_000_000_000;
  const run1 = pass(where, 0, { now: at, detail: "2027-01-01 18:30:00 PASS pid=3492 samples 31784 -> 31881 delta=97" });
  assert.equal(run1.status, 0, run1.stdout + run1.stderr);
  assert.ok(existsSync(where.status), "the record file is the whole point of the pass");
  assert.equal(existsSync(where.alarm), false, "a healthy pass raises nothing");
  const record = readJson(where.status);
  assert.equal(record.at, new Date(at).toISOString());
  assert.equal(record.verdict, "pass");
  assert.match(record.detail, /samples 31784 -> 31881/);
});

test("`judge` on a stale record exits 1 and writes the alarm beside the record", () => {
  const where = files();
  const at = 1_700_000_000_000;
  assert.equal(pass(where, 0, { now: at, detail: "PASS" }).status, 0);

  const stale = judge(where, { now: at + STALE_MS + 60_000 });
  assert.equal(stale.status, 1, "a stale record is a standing alarm, so the notifier's own task reads 1");
  assert.match(stale.stdout, /ALARM stale/);
  assert.ok(existsSync(where.alarm));
  const alarm = readJson(where.alarm);
  assert.equal(alarm.alarm, "stale");
  assert.equal(alarm.at, new Date(at).toISOString());
  assert.match(alarm.sentence, /the watchdog recorded nothing for/);
  assert.equal(alarm.channels.toast.attempted, false, "--no-toast is recorded as a channel that was not asked for");

  // THE SECOND JUDGE IS NOT A SECOND TOAST: the episode keeps the instant it started.
  const again = judge(where, { now: at + STALE_MS + 120_000 });
  assert.equal(again.status, 1);
  assert.equal(readJson(where.alarm).raisedAt, alarm.raisedAt, "a standing alarm is not re-raised");
});

test("a healthy pass CLEARS a standing alarm rather than crying wolf forever", () => {
  const where = files();
  const at = 1_700_000_000_000;
  pass(where, 1, { now: at, detail: "TIMEOUT after 3204ms (bound 3000ms)" });
  pass(where, 1, { now: at + 300_000, detail: "TIMEOUT after 3204ms (bound 3000ms)" });
  assert.ok(existsSync(where.alarm), "two failed passes in a row raise");

  const recovered = pass(where, 0, { now: at + 600_000, detail: "PASS pid=3492 samples 31881 -> 31978 delta=97" });
  assert.equal(recovered.status, 0, "a cleared alarm is not a standing one");
  assert.match(recovered.stdout, /CLEARED/);
  assert.equal(existsSync(where.alarm), false, "the alarm file is removed, not downgraded");
  assert.match(recovered.stdout, /is cleared; the file is gone/);

  // And the record says the recovery happened on the pass after the alarm, not on the failing one.
  assert.equal(readJson(where.status).verdict, "pass");
  assert.equal(readJson(where.status).consecutive, 0);
});

test("`state` reads both files back, and says which of them is missing", () => {
  const where = files();
  const empty = run(["state", "--status", where.status, "--alarm", where.alarm, "--json"]);
  assert.equal(empty.status, 0);
  const before = JSON.parse(empty.stdout);
  assert.equal(before.status, null);
  assert.equal(before.statusError, "missing");
  assert.equal(before.alarm, null);

  const at = 1_700_000_000_000;
  pass(where, 0, { now: at, detail: "PASS" });
  pass(where, 1, { now: at + 300_000, detail: "STALE pid=3492 samples=23880 unchanged over 10s" });
  pass(where, 1, { now: at + 600_000, detail: "STALE pid=3492 samples=23880 unchanged over 10s" });
  const after = run(["state", "--status", where.status, "--alarm", where.alarm, "--json"]);
  assert.equal(after.status, 1, "state answers 1 while an alarm stands");
  const now = JSON.parse(after.stdout);
  assert.equal(now.status.verdict, "fail");
  assert.equal(now.status.consecutive, 2);
  assert.equal(now.alarm.alarm, "failing");
});

test("a usage error is 2 and names the flag, and an unknown command is refused", () => {
  const bad = run(["pass", "--status", path.join(TEMP, "x.json")]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /pass needs --code/);
  const unknown = run(["sing", "--status", path.join(TEMP, "x.json")]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown command sing/);
  const badNow = run(["judge", "--now", "yesterday-ish"]);
  assert.equal(badNow.status, 2);
  assert.match(badNow.stderr, /--now needs an ISO instant or epoch milliseconds/);
});

// ---- the visible channel ---------------------------------------------------------------------------------------

test("the toast is one encoded PowerShell command, with the text in the environment rather than in the script", () => {
  const title = "Panel watchdog: failing";
  const body = 'the check said "no answer" (bound 3000ms)';
  const built = tool.toastArgs({ title, body });
  assert.equal(built.program, "powershell.exe", "WinRT notifications are reachable from Windows PowerShell, not from pwsh 7");
  assert.ok(built.args.includes("-EncodedCommand"), "the script travels base64-encoded, so no quoting layer can reinterpret it");
  const script = Buffer.from(built.args.at(-1), "base64").toString("utf16le");
  assert.match(script, /GetTemplateContent/);
  assert.match(script, /CreateToastNotifier/);
  assert.ok(script.includes(tool.TOAST_APP_ID), "the toast needs Windows PowerShell's registered app id or it is never shown");
  assert.equal(script.includes('"no answer"'), false, "the sentence must NOT be inside the script text");
  assert.equal(built.env.WAG_TOAST_TITLE, title);
  assert.equal(built.env.WAG_TOAST_BODY, body);
  assert.equal(tool.toastArgs({ title: "t", body: "b" }).args.length, built.args.length, "the argv shape does not depend on the text");
});

test("a toast that cannot be shown is answered, never thrown, and the alarm still stands", async () => {
  const where = files();
  const at = 1_700_000_000_000;
  const failing = tool.recordPass(tool.recordPass(null, { atMs: at, code: 1 }), { atMs: at + 300_000, code: 1, detail: "TIMEOUT after 3204ms (bound 3000ms)" });

  const decision = tool.judgeStatus(failing, { now: at + 320_000, cadenceSeconds: CADENCE });
  assert.equal(decision.raise, true);
  const answer = await tool.applyVerdict({
    record: failing,
    decision,
    alarmFile: where.alarm,
    now: at + 320_000,
    toast: true,
    show: async () => ({ attempted: true, ok: false, detail: "notifications are turned off on this account" }),
  });
  assert.equal(answer.standing, true, "the file is the durable fact; the toast is the visible attempt beside it");
  assert.equal(answer.toasted.ok, false);
  const alarm = readJson(where.alarm);
  assert.equal(alarm.channels.toast.detail, "notifications are turned off on this account", "what the channel answered is written down, not guessed");
});

test("no toast is shown when the run did not ask for one", async () => {
  const where = files();
  const at = 1_700_000_000_000;
  const failing = tool.recordPass(tool.recordPass(null, { atMs: at, code: 1 }), { atMs: at + 300_000, code: 1 });
  const decision = tool.judgeStatus(failing, { now: at + 320_000, cadenceSeconds: CADENCE });
  let asked = 0;
  await tool.applyVerdict({
    record: failing,
    decision,
    alarmFile: where.alarm,
    now: at + 320_000,
    toast: false,
    show: async () => {
      asked += 1;
      return { attempted: true, ok: true };
    },
  });
  assert.equal(asked, 0, "--no-toast means the channel is not touched at all");
  assert.equal(readJson(where.alarm).channels.toast.attempted, false);
});
