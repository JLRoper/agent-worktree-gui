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
  assert.match(run.stdout, /read back, hash matches/);

  for (const name of ["panel-watchdog-launch.py", "panel-watchdog.ps1"]) {
    const source = readFileSync(path.join(ROOT, "tools", name));
    const deployed = readFileSync(path.join(dest, name));
    assert.ok(deployed.equals(source), `${name} is not byte for byte the repo file`);
  }

  const check = node([SYNC, "--dest", dest, "--check"]);
  assert.equal(check.status, 0, `check after deploy failed: ${check.stdout}${check.stderr}`);
  assert.match(check.stdout, /current {2}panel-watchdog-launch\.py/);
  assert.match(check.stdout, /2 of 2 deployed files are the repo's/);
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
  for (const code of [0, 1, 3]) {
    const script = path.join(TEMP, `exit-${code}.ps1`);
    writeFileSync(script, `exit ${code}\n`);
    const run = python([LAUNCHER, "--script", script, "--log", log]);
    assert.equal(run.status, code, `a check that exited ${code} reached the task as ${run.status}`);
  }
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
    'param([string]$BaseUri = "")\nif ($BaseUri -eq "http://127.0.0.1:7399") { exit 3 } else { exit 4 }\n',
  );
  const run = python([LAUNCHER, "--script", script, "--log", path.join(TEMP, "args.log"), "--watchdog-arg", "-BaseUri", "--watchdog-arg", "http://127.0.0.1:7399"]);
  assert.equal(run.status, 3, `the argument did not reach the check: ${run.stdout}${run.stderr}`);
});
