// THE TEST PROCESSES ONE KILLED RUN LEAVES BEHIND, AND HOW THEY ARE PROVEN AND REAPED.
//
// WHY THIS MODULE EXISTS. A test run here is a tree: `tools/test-changed.mjs` starts `node --test`, and that
// runner starts one `node` per test file, and a file may start a panel (`server.js`), a git sandbox or a shell.
// Windows has no process group to kill: when the harness kills the runner (a terminal timeout, a closed turn, a
// reader stopping the run), the descendants keep their own lives. Row 993 measured what that costs: a killed
// run left 39 test processes on this host, and the next seven tests failed as load flakes that pass 33 of 33 on a
// quiet machine.
//
// THE TWO ANSWERS, and they are separate on purpose.
//
//   1. A run REAPS what an earlier killed run left, before it starts spending the reader's twenty minutes on a
//      host that is already loaded. `reapOrphans()` is that pass. Its rule is deliberately narrow: a node process
//      whose own command line names this tree AND is a test runner (a `--test` run, or one of the tools that
//      starts one) AND whose parent process is gone. A live parent is never touched, so a run in progress in
//      another tree - or a second one in this tree - is not a candidate no matter how wide its command line.
//
//   2. A run TAKES ITS OWN CHILDREN WITH IT when it is killed, through `tools/test-sentinel.mjs`: a detached
//      watcher that survives the kill of the tree, sees the runner's pid go, and kills the runner's tree. Detached
//      is the whole point - a watcher inside the tree would be killed by the same taskkill that removed the
//      runner. `tools/test-changed.mjs` starts one per `node --test` child and tells it the pid.
//
// WHAT A PID IS NOT. A pid is not an identity: Windows reuses them, so neither function here kills on a number
// alone. The reaper proves the process from its own command line, and the sentinel re-proves the target from its
// command line immediately before the kill.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

// Normalised for the comparison only: forward slashes, one case, no trailing slash. A probe returns Windows
// backslashes and may return any case, and the tree's own root is known in the platform's own form.
export function norm(p) {
  return String(p || "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

// The runners this repo starts a test process with. `--test` covers the child `node --test` runs and each per-file
// worker (`node --test` hands the worker the file's path, not the flag, so the worker is caught by its parent tree
// kill, not by this match); the tool names cover the wrapper a reader's own shell may still hold.
const RUNNER_TEXT = /(?:^|[\s"'=])--test(?:[\s"'=]|$)|tools[\\/]test-changed\.mjs|tools[\\/]test-module\.mjs|tools[\\/]test-batches\.mjs/i;

// A process is a test-runner process for this tree when its command line carries the tree's own path and one of
// the runner markers. A panel (`server.js`) started by a test carries the path but no marker, so it is never a
// candidate: the tree kill of the runner it belongs to is what takes it.
export function isTestProcess(row, root) {
  if (!row) return false;
  const cmd = String(row.commandLine || "");
  if (!cmd) return false;
  const tree = norm(root);
  if (!tree || !norm(cmd).includes(tree)) return false;
  return RUNNER_TEXT.test(cmd);
}

// The orphan rule: a test process for this tree whose parent is not in the process table any more. `alive` is the
// caller's liveness test (a real one in production, a fixture in the test), so the rule itself stays pure.
// A parent of 0 or 1 is not a parent on either platform: it is the idle/system process, which is what a process
// left behind is reparented to.
export function orphanCandidates(rows, { root, alive = () => false, self = null } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const out = [];
  for (const row of list) {
    const pid = Number(row && row.pid);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    if (self !== null && pid === Number(self)) continue;
    if (!isTestProcess(row, root)) continue;
    const ppid = Number(row && row.ppid);
    if (Number.isInteger(ppid) && ppid > 1 && alive(ppid)) continue;
    out.push({ pid, ppid: Number.isInteger(ppid) ? ppid : null, commandLine: String(row.commandLine || "") });
  }
  return out;
}

export function isAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (e) {
    // EPERM means the process exists and belongs to someone else: alive, and not ours to kill.
    return Boolean(e && e.code === "EPERM");
  }
}

// Every node process on this machine, with its command line, in one query: the reaper's and the sentinel's whole
// view. Windows answers with CIM (one powershell call for the whole table, never one per pid); POSIX reads /proc.
export function probeNodeProcesses() {
  if (process.platform === "win32") {
    const script = [
      "Get-CimInstance Win32_Process -Filter \"name='node.exe'\" |",
      "  ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; ppid = $_.ParentProcessId; commandLine = $_.CommandLine } } |",
      "  ConvertTo-Json -Compress -Depth 3",
    ].join("\n");
    let text = "";
    try {
      text = execFileSync("powershell", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 20_000,
      });
    } catch {
      return [];
    }
    try {
      const parsed = JSON.parse(String(text || "[]").trim() || "[]");
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return [];
    }
  }
  const rows = [];
  let pids = [];
  try {
    pids = execFileSync("ps", ["-eo", "pid=,ppid=,args="], { encoding: "utf8", timeout: 20_000 })
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return rows;
  }
  for (const line of pids) {
    const m = line.match(/^(\d+)\s+(\d+)\s+(.*)$/);
    if (!m) continue;
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), commandLine: m[3] });
  }
  return rows;
}

// The tree kill. Windows needs `/T` because the descendants have no group of their own; POSIX kills the group the
// runner was started with, and falls back to the pid when it has none.
export function killTree(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/PID", String(n), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 30_000 });
    } else {
      process.kill(-n, "SIGKILL");
    }
    return true;
  } catch {
    try {
      process.kill(n, "SIGKILL");
      return true;
    } catch {
      return false;
    }
  }
}

// One line about a process, short enough to print: the argv up to the first test file, so a reader can tell a
// changed-set run from a full-suite one.
export function describe(row) {
  const cmd = String((row && row.commandLine) || "").replace(/\s+/g, " ").trim();
  return cmd.length > 110 ? `${cmd.slice(0, 107)}...` : cmd;
}

// The pass test-changed runs before it selects anything. `probe` is injectable so the rule is testable without
// spawning a process, and a probe that cannot answer kills nothing and says so.
export function reapOrphans({ root, probe = probeNodeProcesses, alive = isAlive, kill = killTree, self = process.pid, log = () => {} } = {}) {
  const rows = probe();
  const candidates = orphanCandidates(rows, { root, alive, self });
  const killed = [];
  for (const c of candidates) {
    if (kill(c.pid)) killed.push(c);
    else log(`test-reap - could not kill orphaned pid ${c.pid} (${describe(c)})`);
  }
  return { rows: rows.length, candidates, killed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
  // Standalone: `node tools/test-processes.mjs [--dry-run] [--root <dir>]` - a reader asking what is left over.
  const argv = process.argv.slice(2);
  const rootFlag = argv.indexOf("--root");
  const root = rootFlag >= 0 ? argv[rootFlag + 1] : path.resolve(path.dirname(process.argv[1]), "..");
  const dry = argv.includes("--dry-run");
  const rows = probeNodeProcesses();
  const candidates = orphanCandidates(rows, { root, alive: isAlive });
  if (!candidates.length) {
    console.log(`test-reap - no orphaned test process for ${root} (${rows.length} node process(es) seen)`);
    process.exit(0);
  }
  for (const c of candidates) console.log(`  orphan ${c.pid} (parent ${c.ppid} is gone) ${describe(c)}`);
  if (dry) {
    console.log(`test-reap - ${candidates.length} orphan(s), not killed (--dry-run)`);
    process.exit(0);
  }
  const killed = candidates.filter((c) => killTree(c.pid));
  console.log(`test-reap - ${killed.length} of ${candidates.length} orphan(s) killed`);
}
