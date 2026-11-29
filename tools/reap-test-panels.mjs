#!/usr/bin/env node
// REAP THE SANDBOX PANELS A KILLED TEST RUN LEFT BEHIND.
//
// A test panel is a `node server.js` child plus three pipes. When its runner exits normally, `stop()` takes it down;
// when the runner is killed mid-file (a timeout, a closed shell, a harness that walked away) nothing does, and the
// child keeps a temp board, a port and sometimes a whole CPU core. On 2026-11-28 this machine held 69 such processes
// from runs that had been abandoned for up to 22 hours, and a full `npm test` that landed among them failed 25 tests
// on timeouts that had nothing to do with the code.
//
// WHAT COUNTS AS PROOF. A `sandbox.json` written by tools/panel-testkit.mjs, older than 30 minutes, whose PID is
// alive AND still listens on the port the file names AND was created within five minutes of the file's start. A
// recycled PID is therefore not enough: the port and the start time are re-checked against the live process. On POSIX
// the process's own cwd must still be the sandbox. Anything unproven is left alone and said so.
//
// Run it as the test suite's pretest step:
//
//   node tools/reap-test-panels.mjs            # report and kill
//   node tools/reap-test-panels.mjs --dry-run  # report only
//   node tools/reap-test-panels.mjs --quiet    # say nothing when there is nothing to do
//
// It never throws the test run: a probe that cannot answer kills nothing and exits 0.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SANDBOX_FILE = "sandbox.json";
export const DEFAULT_MAX_AGE_MS = 30 * 60_000;
const CREATION_SLACK_MS = 5 * 60_000;
// The testkit's own prefix, and the one the verify harnesses use. `wag` itself is the live panel's scratch folder,
// not a sandbox, and is never a candidate.
const SANDBOX_PREFIXES = ["wtgui-test-", "wag-"];
const SKIP_NAMES = new Set(["wag"]);

const samePath = (a, b) => {
  const norm = (p) => {
    try {
      return path.resolve(String(p)).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    } catch {
      return "";
    }
  };
  return Boolean(norm(a)) && norm(a) === norm(b);
};

// One sandbox file, or null. A malformed file is not a reason to kill anything.
export function readSandbox(dir) {
  try {
    const raw = JSON.parse(readFileSync(path.join(dir, SANDBOX_FILE), "utf8"));
    const pid = Number(raw?.pid);
    const port = Number(raw?.port);
    const startedAtMs = Date.parse(String(raw?.startedAt || ""));
    if (!Number.isInteger(pid) || pid <= 0) return null;
    if (!Number.isInteger(port) || port <= 0) return null;
    if (!Number.isFinite(startedAtMs)) return null;
    return { pid, port, dir: path.resolve(dir), root: raw.root ? String(raw.root) : null, startedAt: String(raw.startedAt), startedAtMs };
  } catch {
    return null;
  }
}

// The proof the live process gives: Windows answers with the command line, the creation time and every port it
// listens on; POSIX answers with the cmdline and cwd. Both shapes are accepted here so the rule is testable.
export function ownedByProof(sandbox, proof) {
  if (!sandbox || !proof) return false;
  const cmd = String(proof.commandLine || "");
  if (!/server\.js/i.test(cmd)) return false;
  if (proof.cwd) {
    return samePath(proof.cwd, sandbox.dir) || samePath(proof.cwd, sandbox.root);
  }
  const ports = (Array.isArray(proof.ports) ? proof.ports : []).map(Number);
  if (!ports.includes(Number(sandbox.port))) return false;
  const created = Date.parse(String(proof.creationDate || ""));
  if (!Number.isFinite(created)) return false;
  return Math.abs(created - sandbox.startedAtMs) <= CREATION_SLACK_MS;
}

// The pure selection: old enough, alive, and proven. `alive` and `owns` are injectable so the rule can be tested
// without spawning anything.
export function selectDue(sandboxes, { now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS, alive = () => false, owns = () => false } = {}) {
  return (Array.isArray(sandboxes) ? sandboxes : []).filter(
    (s) => s && Number.isFinite(s.startedAtMs) && now - s.startedAtMs >= maxAgeMs && alive(s.pid) && owns(s),
  );
}

// The pure selection for a sandbox whose recorded pid is gone: old enough and not alive. It has no process to prove;
// the caller removes its directory (the testkit's own temp dir), never a process. A recycled pid stays alive and is
// handled by selectDue/ownedByProof instead, where nothing is touched unless the live process proves it is a panel.
export function selectDead(sandboxes, { now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS, alive = () => true } = {}) {
  return (Array.isArray(sandboxes) ? sandboxes : []).filter(
    (s) => s && Number.isFinite(s.startedAtMs) && now - s.startedAtMs >= maxAgeMs && !alive(s.pid),
  );
}

function sandboxDirs(tmp = os.tmpdir()) {
  const out = [];
  let entries = [];
  try {
    entries = readdirSync(tmp, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (SKIP_NAMES.has(entry.name)) continue;
    if (!SANDBOX_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) continue;
    const dir = path.join(tmp, entry.name);
    // A sandbox must be the temp directory's own child: a symlink pointing somewhere else is never reaped.
    try {
      if (!samePath(realpathSync(dir), dir)) continue;
    } catch {
      continue;
    }
    out.push(dir);
  }
  return out;
}

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM means the process exists and belongs to someone else: alive, and not ours to kill.
    return Boolean(e && e.code === "EPERM");
  }
};

function probeWindows(pids) {
  const list = pids.join(",");
  const script = [
    `$ids = @(${list});`,
    "$rows = @();",
    "Get-CimInstance Win32_Process -Filter \"name='node.exe'\" | Where-Object { $ids -contains $_.ProcessId } | ForEach-Object {",
    "  $p = $_;",
    "  $ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -eq $p.ProcessId } | ForEach-Object { $_.LocalPort });",
    "  $rows += [pscustomobject]@{ pid = $p.ProcessId; commandLine = $p.CommandLine; creationDate = $p.CreationDate.ToString('o'); ports = $ports }",
    "}",
    "$rows | ConvertTo-Json -Compress -Depth 4",
  ].join("\n");
  let text = "";
  try {
    text = execFileSync("powershell", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 20_000,
    });
  } catch {
    return new Map();
  }
  let rows = [];
  try {
    const parsed = JSON.parse(String(text || "[]").trim() || "[]");
    rows = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return new Map();
  }
  return new Map(rows.filter((r) => r && r.pid).map((r) => [Number(r.pid), r]));
}

function probePosix(pids) {
  const out = new Map();
  for (const pid of pids) {
    try {
      out.set(pid, {
        commandLine: readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " "),
        cwd: realpathSync(`/proc/${pid}/cwd`),
      });
    } catch {
      /* no /proc entry: unknown, so unproven */
    }
  }
  return out;
}

function killTree(pid) {
  if (process.platform === "win32") {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } else {
    process.kill(pid, "SIGKILL");
  }
}

function main(argv = process.argv.slice(2)) {
  const dryRun = argv.includes("--dry-run");
  const quiet = argv.includes("--quiet");
  const dirs = sandboxDirs();
  const found = dirs.map(readSandbox).filter(Boolean);
  const now = Date.now();
  const old = found.filter((s) => now - s.startedAtMs >= DEFAULT_MAX_AGE_MS);
  if (!old.length) {
    if (!quiet) console.log(`reap-test-panels: no sandbox older than ${Math.round(DEFAULT_MAX_AGE_MS / 60000)} min (${found.length} sandbox file(s) seen)`);
    return;
  }

  // A dead sandbox has no process to prove and no runner left to stop: its directory is the testkit's own, old, and
  // nothing can be writing to it. Remove it. A recycled pid is alive and goes down the unproven path below instead.
  const dead = selectDead(old, { now, alive: isAlive });
  let removed = 0;
  for (const s of dead) {
    if (dryRun) {
      console.log(`would remove dead sandbox ${s.dir} (pid ${s.pid})`);
      continue;
    }
    try {
      rmSync(s.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      removed += 1;
      console.log(`removed dead sandbox ${s.dir} (pid ${s.pid})`);
    } catch (e) {
      console.log(`could not remove ${s.dir} (${String((e && e.message) || e)})`);
    }
  }

  const alive = old.filter((s) => isAlive(s.pid));
  if (!alive.length) {
    if (!quiet) console.log(`reap-test-panels: ${dead.length ? `${dead.length} dead sandbox dir(s) ${dryRun ? "would be removed" : `removed (${removed})`}; ` : ""}no live sandbox older than ${Math.round(DEFAULT_MAX_AGE_MS / 60000)} min`);
    return;
  }
  const proof = process.platform === "win32" ? probeWindows(alive.map((s) => s.pid)) : probePosix(alive.map((s) => s.pid));
  const due = selectDue(alive, { now, alive: isAlive, owns: (s) => ownedByProof(s, proof.get(s.pid)) });
  const unknown = alive.filter((s) => !due.includes(s));
  if (!due.length) {
    if (!quiet) console.log(`reap-test-panels: ${dead.length ? `${dead.length} dead sandbox dir(s) ${dryRun ? "would be removed" : `removed (${removed})`}; ` : ""}${unknown.length} old sandbox panel(s) left alone — the live process did not prove it was one`);
    return;
  }
  for (const s of due) {
    if (dryRun) {
      console.log(`would reap pid ${s.pid} port ${s.port} ${s.dir}`);
      continue;
    }
    try {
      killTree(s.pid);
      console.log(`reaped pid ${s.pid} port ${s.port} ${s.dir}`);
    } catch (e) {
      console.log(`could not reap pid ${s.pid} ${s.dir} (${String((e && e.message) || e)})`);
      continue;
    }
    try {
      rmSync(s.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* the process is gone; a temp folder the OS will clear is not worth a failure */
    }
  }
  if (unknown.length && !quiet) console.log(`reap-test-panels: left ${unknown.length} old sandbox(es) that did not prove ownership`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.log(`reap-test-panels: ${String((e && e.message) || e)}`);
  }
}
