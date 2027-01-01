// test/panel-watchdog-deploy.test.js - the deployment is a command, and a failure reaches the task.
//
// Row 1572 found the host running a Nov 28 socket check three versions after the tick check landed:
// the deployed copy was a hand copy, so nothing ever compared it with the repo. tools/sync-panel-watchdog.mjs
// is that comparison, and this file pins it byte for byte. It also pins the two ways the check could
// misreport what it found: under Windows PowerShell 5.1 (-NoProxy does not exist there) it must refuse
// in one line instead of reporting UNREACHABLE for the wrong reason, and the launcher must hand the
// check's exit code on as the task's own, or a frozen panel reads as a healthy task.
//
// Nothing here writes %USERPROFILE%: every target is a folder under this test's temp directory, and
// every log is passed with -LogFile or --log.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const ROOT = path.join(import.meta.dirname, "..");
const SYNC = path.join(ROOT, "tools", "sync-panel-watchdog.mjs");
const LAUNCHER = path.join(ROOT, "tools", "panel-watchdog-launch.py");
const WATCHDOG = path.join(ROOT, "tools", "panel-watchdog.ps1");
const TEMP = mkdtempSync(path.join(os.tmpdir(), "wtgui-watchdog-deploy-"));

after(() => {
  rmSync(TEMP, { recursive: true, force: true });
});

const hash = (buffer) => createHash("sha256").update(buffer).digest("hex");
const shortHash = (buffer) => hash(buffer).slice(0, 8);

function node(args) {
  return spawnSync(process.execPath, args, { encoding: "utf8", windowsHide: true, timeout: 60_000 });
}

function pwsh(args) {
  return spawnSync("pwsh", args, { encoding: "utf8", windowsHide: true, timeout: 60_000 });
}

function python(args) {
  return spawnSync("python", args, { encoding: "utf8", windowsHide: true, timeout: 60_000 });
}

// A subject that cannot start must say so rather than pass by doing nothing.
function pwshProblem() {
  const run = pwsh(["-NoProfile", "-NonInteractive", "-Command", "exit 0"]);
  if (run.error) return `pwsh could not start: ${run.error.message}`;
  if (run.status !== 0) return `pwsh exited ${run.status}`;
  return null;
}

function pythonProblem() {
  const run = python(["-c", "import sys"]);
  if (run.error) return `python could not start: ${run.error.message}`;
  if (run.status !== 0) return `python exited ${run.status}`;
  return null;
}

test("a deploy writes the repo's bytes and a check reads them back as current", () => {
  const dest = path.join(TEMP, "deploy");
  const run = node([SYNC, "--dest", dest]);
  assert.equal(run.status, 0, `deploy failed: ${run.stdout}${run.stderr}`);
  assert.match(run.stdout, /written {2}panel-watchdog\.ps1/);
  assert.match(run.stdout, /written {2}panel-watchdog-notify\.mjs/, "the notifier row 1809 added is deployed with the pair");
  assert.match(run.stdout, /read back, hash matches/);

  for (const name of ["panel-watchdog-launch.py", "panel-watchdog.ps1", "panel-watchdog-notify.mjs"]) {
    const source = readFileSync(path.join(ROOT, "tools", name));
    const deployed = readFileSync(path.join(dest, name));
    assert.ok(deployed.equals(source), `${name} is not byte for byte the repo file`);
  }

  const check = node([SYNC, "--dest", dest, "--check"]);
  assert.equal(check.status, 0, `check after deploy failed: ${check.stdout}${check.stderr}`);
  assert.match(check.stdout, /current {2}panel-watchdog-launch\.py/);
  assert.match(check.stdout, /pair {5}one protocol/, "the deployed set is verified to speak one protocol, not only to match byte for byte");
  assert.match(check.stdout, /the notifier records and judges every pass/, "the protocol line names the record, or a host with an old launcher reads green while recording nothing");
  assert.match(check.stdout, /3 of 3 deployed files are the repo's/);
});

test("a stale deployed copy is named by both hashes and exits 1", () => {
  const dest = path.join(TEMP, "stale");
  assert.equal(node([SYNC, "--dest", dest]).status, 0);
  const deployedPath = path.join(dest, "panel-watchdog.ps1");
  appendFileSync(deployedPath, "\n# a hand edit that never reached the repo\n");

  const check = node([SYNC, "--dest", dest, "--check"]);
  assert.equal(check.status, 1, "a stale copy must not pass the check");
  assert.match(check.stdout, /STALE {4}panel-watchdog\.ps1/);
  assert.ok(
    check.stdout.includes(shortHash(readFileSync(WATCHDOG))),
    "the stale line must carry the repo's hash so a reader can compare it",
  );
  assert.ok(check.stdout.includes(shortHash(readFileSync(deployedPath))), "the stale line must carry the deployed hash");
  assert.match(check.stdout, /are not the repo's/);
});

test("a missing target is stale, not current", () => {
  const dest = path.join(TEMP, "never-deployed");
  const check = node([SYNC, "--dest", dest, "--check"]);
  assert.equal(check.status, 1);
  assert.match(check.stdout, /MISSING {2}panel-watchdog-launch\.py/);
  assert.equal(existsSync(dest), false, "--check must not create the target folder");
});

test("a dry run says what it would write and writes nothing", () => {
  const dest = path.join(TEMP, "dry");
  const run = node([SYNC, "--dest", dest, "--dry-run"]);
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  assert.match(run.stdout, /would write/);
  assert.equal(existsSync(dest), false, "--dry-run must not create the target folder");
});

test("the check refuses under Windows PowerShell 5.1 instead of reporting UNREACHABLE", (t) => {
  const probe = spawnSync("powershell.exe", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.Major"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 30_000,
  });
  if (probe.error || Number(probe.stdout.trim()) >= 7) {
    t.skip("Windows PowerShell 5.1 is not here to refuse; the guard is still in the file");
    return;
  }
  const log = path.join(TEMP, "guard-5.1.log");
  // The port is closed: a request would be UNREACHABLE, and that is exactly the answer this file
  // must not give for a shell problem. The guard fires before any request is made.
  const run = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", WATCHDOG, "-BaseUri", "http://127.0.0.1:9", "-LogFile", log],
    { encoding: "utf8", windowsHide: true, timeout: 30_000 },
  );
  assert.equal(run.status, 2, `expected the refusal, got ${run.status}: ${run.stdout}${run.stderr}`);
  assert.match(run.stderr, /needs PowerShell 7 \(pwsh\)/);
  assert.doesNotMatch(run.stdout + run.stderr, /UNREACHABLE/);
  assert.match(readFileSync(log, "utf8"), /needs PowerShell 7 \(pwsh\)/, "the refusal must reach the log as well");
});

test("the launcher hands the check's exit code on as the task's own", (t) => {
  const problem = pwshProblem() || pythonProblem();
  if (problem) {
    t.skip(problem);
    return;
  }
  const log = path.join(TEMP, "launcher.log");
  for (const code of [0, 1, 2]) {
    const script = path.join(TEMP, `exit-${code}.ps1`);
    writeFileSync(script, `exit ${code}\n`);
    const run = python([LAUNCHER, "--script", script, "--log", log]);
    assert.equal(run.status, code, `a check that exited ${code} reached the task as ${run.status}`);
  }
});

// ROW 1801, PART 2. On this host six of eight passes were "FAIL launcher: pwsh did not finish in
// 240 s and was killed" recorded as Last Result 1 - the same code a frozen panel records - so the
// board raised a panel-fault card for a pass that never asked the panel anything. The proof is the
// process exit code, which IS the task's Last Result, and the sentence beside it.
test("a hung launcher is the did-not-run code, and its sentence never borrows a panel verdict", (t) => {
  const problem = pwshProblem() || pythonProblem();
  if (problem) {
    t.skip(problem);
    return;
  }
  const log = path.join(TEMP, "hung.log");

  // --no-notify on the three runs below: this case is about the line the LAUNCHER writes for a killed pass, and
  // since row 1809 the launcher also records the pass and relays the notifier's sentence after it. The switch keeps
  // the log's last line the subject rather than turning this test into a test of the notifier.

  // Shape one: pwsh never reaches its first GET, so the ceiling was spent in its own startup.
  const startupHang = path.join(TEMP, "hang-at-startup.ps1");
  writeFileSync(startupHang, "Start-Sleep -Seconds 30\nexit 0\n");
  const startupRun = python([LAUNCHER, "--script", startupHang, "--log", log, "--ceiling", "2", "--no-notify"]);
  assert.equal(startupRun.status, 3, `a killed launcher must not record a panel code: ${startupRun.stdout}${startupRun.stderr}`);
  const startupLine = readFileSync(log, "utf8").trim().split(/\r?\n/).at(-1);
  assert.match(startupLine, /FAIL launcher: pwsh did not finish in 2 s and was killed after [\d,]+ ms/);
  assert.match(startupLine, /it never reached its first GET, so the hang was in pwsh's own startup/);
  assert.match(startupLine, /the check did not run, so this is not evidence about the panel/);
  assert.doesNotMatch(
    startupLine,
    /STALE|TIMEOUT|UNREACHABLE|NOT-RUNNING|stale tick|unreachable panel/,
    "a did-not-run line must not borrow a panel verdict's words: that is the sentence row 1801 filed",
  );

  // Shape two: it reached its first GET and then a request did not return. The launcher knows the
  // difference because the check prints the marker, and the line has to say which it was.
  const requestHang = path.join(TEMP, "hang-in-request.ps1");
  writeFileSync(
    requestHang,
    '[Console]::Out.WriteLine("PANEL-WATCHDOG-FIRST-GET at=" + ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))\nStart-Sleep -Seconds 30\nexit 0\n',
  );
  const requestRun = python([LAUNCHER, "--script", requestHang, "--log", log, "--ceiling", "2", "--no-notify"]);
  assert.equal(requestRun.status, 3);
  const requestLine = readFileSync(log, "utf8").trim().split(/\r?\n/).at(-1);
  assert.match(requestLine, /it reached its first GET [\d,]+ ms after it was started and then a request did not return/);

  // And a check that runs and returns 3 by accident is NOT reported as a did-not-run pass: 3 means
  // the check never ran, so the launcher reports it as 1 and says why.
  const odd = path.join(TEMP, "exit-3.ps1");
  writeFileSync(odd, "exit 3\n");
  const oddRun = python([LAUNCHER, "--script", odd, "--log", log, "--no-notify"]);
  assert.equal(oddRun.status, 1, "3 stays the launcher's own; a check returning it is a failed check");
});

test("the ceiling is a minute, not four, and the startup cost is logged", () => {
  const source = readFileSync(LAUNCHER, "utf8");
  assert.match(source, /^TIMEOUT_SECONDS = 60$/m, "240 s against a five-minute cadence is the defect row 1801 names");
  assert.doesNotMatch(source, /TIMEOUT_SECONDS = 240/, "the old ceiling must be gone, not shadowed");
  assert.match(source, /^SLOW_STARTUP_SECONDS = 8$/m, "a startup over 8 s is logged even on a pass that finishes");
  assert.match(source, /^DID_NOT_RUN = 3$/m, "the did-not-run code is the launcher's own");
  assert.match(source, /^REAP_SECONDS = 5$/m, "the wait for a killed pwsh's output is bounded too");
  assert.match(source, /the process took %s ms to appear, so the pass cost %s ms in all/, "a slow spawn is named, not hidden in a total");
  assert.match(source, /PANEL-WATCHDOG-FIRST-GET/, "the launcher parses the check's startup marker");
  // 60 s is a fifth of the five-minute cycle and about four times the check's worst honest pass.
  assert.ok(60 < 300 / 2, "the ceiling leaves most of the cycle free");
});

test("the deployed set has to speak one protocol, and a split set is refused", async () => {
  const { pathToFileURL } = await import("node:url");
  const { protocolProblem } = await import(pathToFileURL(SYNC).href);
  const launcher = readFileSync(LAUNCHER, "utf8");
  const check = readFileSync(WATCHDOG, "utf8");
  const notifier = readFileSync(path.join(ROOT, "tools", "panel-watchdog-notify.mjs"), "utf8");
  const pair = { "panel-watchdog-launch.py": launcher, "panel-watchdog.ps1": check, "panel-watchdog-notify.mjs": notifier };
  assert.equal(protocolProblem(pair), null, "the repo's own set agrees");

  const noMarker = { ...pair, "panel-watchdog.ps1": check.replace(/PANEL-WATCHDOG-FIRST-GET at=/g, "nothing") };
  assert.match(protocolProblem(noMarker), /does not print the PANEL-WATCHDOG-FIRST-GET marker/);

  const wrongCode = { ...pair, "panel-watchdog-launch.py": launcher.replace("DID_NOT_RUN = 3", "DID_NOT_RUN = 1") };
  assert.match(protocolProblem(wrongCode), /does not use 3 as its did-not-run code/);

  const checkExits3 = { ...pair, "panel-watchdog.ps1": `${check}\nexit 3\n` };
  assert.match(protocolProblem(checkExits3), /the deployed check exits 3/);

  // ROW 1809's half: a host with the pair but no notifier would read green every five minutes while recording
  // nothing, which is the silence the row was filed about.
  const noNotifier = { ...pair };
  delete noNotifier["panel-watchdog-notify.mjs"];
  assert.match(protocolProblem(noNotifier), /is not deployed, so no pass is ever recorded/);

  const oldLauncher = { ...pair, "panel-watchdog-launch.py": launcher.replace(/panel-watchdog-notify\.mjs/g, "something-else") };
  assert.match(protocolProblem(oldLauncher), /does not name the notifier/);

  const noPassVerb = { ...pair, "panel-watchdog-launch.py": launcher.replace('"pass", "--code"', '"record", "--code"') };
  assert.match(protocolProblem(noPassVerb), /does not run the notifier's pass verb/);

  const noRule = { ...pair, "panel-watchdog-notify.mjs": notifier.replace("function staleAfterMs", "function nothing") };
  assert.match(protocolProblem(noRule), /carries no staleness rule/);
});

// ROW 1809. The launcher is the only party that knows what EVERY pass did, including the ones that never started
// pwsh, so it is the writer of the status record. This is that end to end: a fixture check, the record it leaves,
// and the rule that none of it can change the code the task reports.
test("the launcher records every pass, and its exit code stays the check's", (t) => {
  const problem = pwshProblem() || pythonProblem();
  if (problem) {
    t.skip(problem);
    return;
  }
  const notify = path.join(ROOT, "tools", "panel-watchdog-notify.mjs");
  const where = (name) => path.join(TEMP, name);

  // A pass.
  const status = where("recorded-status.json");
  const alarm = where("recorded-alarm.json");
  const log = where("recorded.log");
  const okCheck = where("records-ok.ps1");
  writeFileSync(
    okCheck,
    '[Console]::Out.WriteLine("PANEL-WATCHDOG-FIRST-GET at=" + ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))\n[Console]::Out.WriteLine("2027-01-01 18:30:00 PASS pid=3492 version=3.96.14 samples 31784 -> 31881 delta=97")\nexit 0\n',
  );
  const ran = python([LAUNCHER, "--script", okCheck, "--log", log, "--status", status, "--alarm", alarm, "--notify", notify, "--node", process.execPath, "--no-toast"]);
  assert.equal(ran.status, 0, `a passing check must stay a passing pass: ${ran.stdout}${ran.stderr}`);
  const record = JSON.parse(readFileSync(status, "utf8"));
  assert.equal(record.code, 0);
  assert.equal(record.verdict, "pass");
  assert.match(record.detail, /delta=97/, "the record carries the check's own last line, not the launcher's");
  assert.ok(Date.parse(record.at) > 0, "the record carries the instant the pass ended");
  assert.ok(Number(record.passMs) >= 0, "the record carries how long the pass took");
  assert.equal(existsSync(alarm), false, "a healthy pass raises nothing out of band");
  assert.match(readFileSync(log, "utf8"), /NOTIFY panel-watchdog-notify: ok/, "the launcher relays the notifier's own sentence into its log");

  // A pass that did not run: the code is 3 and the record says so in its own words.
  const killedStatus = where("killed-status.json");
  const killedLog = where("killed.log");
  const hang = where("records-hang.ps1");
  writeFileSync(hang, '[Console]::Out.WriteLine("PANEL-WATCHDOG-FIRST-GET at=" + ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))\nStart-Sleep -Seconds 30\nexit 0\n');
  const killed = python([LAUNCHER, "--script", hang, "--log", killedLog, "--status", killedStatus, "--alarm", where("killed-alarm.json"), "--notify", notify, "--node", process.execPath, "--no-toast", "--ceiling", "2"]);
  assert.equal(killed.status, 3, "a killed pass keeps its did-not-run code");
  const killedRecord = JSON.parse(readFileSync(killedStatus, "utf8"));
  assert.equal(killedRecord.code, 3);
  assert.equal(killedRecord.verdict, "did-not-run");
  assert.match(killedRecord.detail, /the check did not run, so this is not evidence about the panel/);

  // A notifier that cannot be run changes nothing about the verdict: the task still reads the check's code.
  const lonely = where("no-notifier-status.json");
  const missed = python([LAUNCHER, "--script", okCheck, "--log", where("no-notifier.log"), "--status", lonely, "--notify", where("not-deployed.mjs"), "--node", process.execPath]);
  assert.equal(missed.status, 0, "a missing notifier must not turn a passing check into a failure");
  assert.equal(existsSync(lonely), false, "and it must not pretend the pass was recorded");
  assert.match(readFileSync(where("no-notifier.log"), "utf8"), /the notifier .* does not exist, so this pass is not recorded/);
});

test("the launcher passes a watchdog argument through to the check, in order", (t) => {
  const problem = pwshProblem() || pythonProblem();
  if (problem) {
    t.skip(problem);
    return;
  }
  const script = path.join(TEMP, "reads-baseari.ps1");
  writeFileSync(
    script,
    'param([string]$BaseUri = "")\nif ($BaseUri -eq "http://127.0.0.1:7399") { exit 4 } else { exit 5 }\n',
  );
  const run = python([LAUNCHER, "--script", script, "--log", path.join(TEMP, "args.log"), "--watchdog-arg", "-BaseUri", "--watchdog-arg", "http://127.0.0.1:7399"]);
  assert.equal(run.status, 4, `the argument did not reach the check: ${run.stdout}${run.stderr}`);
});
