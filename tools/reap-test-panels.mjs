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
// A RECORDED PID THAT DIED IS NOT THE END OF THE SANDBOX. On 2026-12-17 a test bounced a sandbox panel through
// lib/panel-restart.cjs; the original child exited and a detached supervisor, whose command line carries the
// sandbox's own log paths, took over and respawned a replacement `server.js` on the sandbox port. `sandbox.json`
// still named the dead first child, so this sweep read it as a dead directory and left 15 supervisor+server pairs
// (1.2 GB) running. Proof now also covers a supervisor whose command line names the sandbox directory, and the
// `server.js` children of that supervisor — the respawned replacement included.
//
// A PLAIN TEMP TREE HAS NO SANDBOX FILE, SO NONE OF THE PROOF ABOVE CAN SEE IT. On 2026-12-27 the host held 6668
// `wtgui-attach-spawn-*` directories, five per run of test/assistant-attachment-spawn.test.js: the test makes a temp
// tree per panel, and a write that lands after its teardown hook puts the tree back. The sweeps above never looked at
// them - the prefix was not on the list, and even with it there the directory carries no `sandbox.json`, so
// readSandbox() answers null and nothing is a candidate. This sweep owns plain families by EXACT name, never a
// wildcard: a prefix followed by mkdtemp's six alphanumeric characters, which is the only shape those tests write
// (all 6668 attach-spawn names on the host measured that shape, and so did all 51691 names of the five families
// added below). A bare `wtgui-` is never a candidate: it names some 950 different test families and a person could
// own any of them. The proof available for a plain tree is its own
// quiet: no sandbox file, a real directory (never a link), and no entry anywhere in the tree written in the last
// 30 minutes - the same age rule the sandboxes use. A tree a live runner is using is younger than that by orders of
// magnitude, and a tree a process still holds refuses rmSync on Windows, so it is counted as left, never forced.
//
// FIVE MORE FAMILIES, MEASURED BEFORE THEY WERE ADOPTED (2026-12-27, row 1563). The attach-spawn family was fixed
// and the rest of the plain population was left alone on purpose: 51691 trees under `wtgui-spawn-`, `wtgui-names-`,
// `wtgui-system-`, `wtgui-queue-` and `clarify-`, each family 99 percent older than a week. Every prefix in the
// table below names the test file that writes it (tools/verify-spawn-links-queue.mjs writes the spawn-link one
// beside its test), and no file under lib/ or server.js calls mkdtemp at all, so no live panel can make one; a read
// of 421 live processes found none naming any of the 59623 trees. `wtgui-test-` is NOT in the table, even though
// 7916 of its trees carry no sandbox.json: a tree that once had a live panel cannot be proven dead by age alone,
// and the pid files under its logs are the proof that needs a row of its own. Neither is `clarify-question-queue-`:
// 36 trees and no writer left in this repository to name.
//
// Run it as test:full's first step:
//
//   node tools/reap-test-panels.mjs            # report and kill
//   node tools/reap-test-panels.mjs --dry-run  # report only
//   node tools/reap-test-panels.mjs --quiet    # say nothing when there is nothing to do
//
// It never throws the test run: a probe that cannot answer kills nothing and exits 0.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SANDBOX_FILE = "sandbox.json";
export const DEFAULT_MAX_AGE_MS = 30 * 60_000;
const CREATION_SLACK_MS = 5 * 60_000;
// The testkit's own prefix, and the one the verify harnesses use. `wag` itself is the live panel's scratch folder,
// not a sandbox, and is never a candidate.
const SANDBOX_PREFIXES = ["wtgui-test-", "wag-"];
// Plain temp families this sweep owns, each matched EXACTLY: the prefix, then mkdtemp's own six alphanumeric
// characters. Nothing here is a wildcard, and a bare `wtgui-` is deliberately absent.
const PLAIN_TREE_PREFIXES = [
  // row 1558: five trees per run of test/assistant-attachment-spawn.test.js.
  "wtgui-attach-spawn-",
  // row 1563. One test file writes each name below; the count after it is the host's population at 2026-12-27
  // 19:37 EST, and the file:line is where the name is made. Nothing here is a wildcard: the whole name is matched.
  "wtgui-names-", // 10830, test/worktree-naming.test.js:69
  "wtgui-system-briefing-", // 9255, test/assistant-system-briefing.test.js:57
  "wtgui-system-wire-", // 1074, test/assistant-system-briefing.test.js:238
  "wtgui-queue-research-sweep-", // 275, test/assistant-queue.test.js:879
  "wtgui-queue-park-prose-", // 57, test/assistant-queue.test.js:1826
  "wtgui-queue-wave-route-", // 4, test/assistant-queue.test.js:1879
  "wtgui-queue-directive-", // 279, test/assistant-queue-directive.test.js:26
  "wtgui-queue-edit-run-", // 499, test/assistant-queue.test.js:1702
  "wtgui-queue-noaction-", // 568, test/assistant-queue.test.js:1646
  "wtgui-queue-archive-", // 2, test/queue-archive.test.js:28
  "wtgui-queue-requeue-", // 396, test/assistant-queue.test.js:1160
  "wtgui-queue-resume-", // 663, test/assistant-queue.test.js:1470
  "wtgui-queue-cross-", // 604, test/assistant-queue.test.js:1596
  "wtgui-queue-order-", // 11, test/queue-order.test.js:172
  "wtgui-queue-reown-", // 542, test/assistant-queue.test.js:1665
  "wtgui-queue-round-", // 87, test/assistant-queue.test.js:1784
  "wtgui-queue-move-", // 758, test/assistant-queue.test.js:1108
  "wtgui-queue-seed-", // 709, test/assistant-queue.test.js:1206
  "wtgui-spawn-prohibition-", // 1, test/spawn-check-prohibition.test.js:50
  "wtgui-spawn-form-suite-", // 2720, test/spawn-forms-suite.test.js:135
  "wtgui-spawn-in-applied-", // 1, test/spawn-in-applied.test.js:145
  "wtgui-spawn-kind-http-", // 3, test/spawn-kind.test.js:323
  "wtgui-spawn-row-lift-", // 1792, test/spawn-row-prelift.test.js:103
  "wtgui-spawn-dropped-", // 1, test/spawn-unparsed-wake.test.js:57
  "wtgui-spawn-in-hold-", // 5, test/spawn-in-hold.test.js:188
  "wtgui-spawn-record-", // 1511, test/spawn-record-and-fit-tree.test.js:142
  "wtgui-spawn-remedy-", // 7, test/spawn-refusal-remedy.test.js:43
  "wtgui-spawn-check-", // 6, test/spawn-check.test.js:40
  "wtgui-spawn-prose-", // 1, test/spawn-prose-row.test.js:32
  "wtgui-spawn-reuse-", // 2544, test/spawn-reuse.test.js:356
  "wtgui-spawn-watch-", // 4345, test/spawn-watch.test.js:21
  "wtgui-spawn-busy-", // 3232, test/spawn-busy.test.js:95
  "wtgui-spawn-from-", // 3275, test/spawn-from.test.js:180
  "wtgui-spawn-kind-", // 1765, test/spawn-kind.test.js:101
  "wtgui-spawn-lane-", // 4, test/spawn-lane.test.js:37
  "wtgui-spawn-line-", // 11, test/spawn-line-dry-run.test.js:64
  "wtgui-spawn-link-", // 2, test/spawn-queue-link.test.js:25 and tools/verify-spawn-links-queue.mjs:51
  "clarify-answer-recorded-", // 1616, test/clarify-answer-recorded.test.js:37
  "clarify-history-", // 1080, test/clarify-history.test.js:24
  "clarify-shape-", // 594, test/clarify-shape.test.js:53
  "clarify-gate-", // 209, test/clarify-shape-gate.test.js:34
  "clarify-no-pref-", // 161, test/clarify-no-preference.test.js:144
  "clarify-multi-question-", // 156, test/clarify-multi-question.test.js:55
];
const PLAIN_SUFFIX = /^[A-Za-z0-9]{6}$/;
const SKIP_NAMES = new Set(["wag"]);

const normPath = (p) => {
  try {
    return path.resolve(String(p)).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  } catch {
    return "";
  }
};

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

// The processes a sandbox still owns beyond the PID written in its sandbox.json. A panel-log-supervisor is proven by
// the sandbox directory in its command line (its argv carries `<dir>/logs/server.pid` and the log paths); a
// `server.js` is proven by being that supervisor's child (a respawned replacement), or — as before — by listening on
// the sandbox port with a creation time near the sandbox's own start. Supervisors come first so a kill tree takes
// the child down before it can be revived. The rows are the shape either process probe returns.
export function ownersByProof(sandbox, rows) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
  if (!sandbox) return [];
  const dir = normPath(sandbox.dir);
  const supervisors = list.filter((row) => {
    const cmd = normPath(row.commandLine);
    return Boolean(dir) && /panel-log-supervisor/i.test(cmd) && cmd.includes(dir);
  });
  const supervisorPids = new Set(supervisors.map((r) => Number(r.pid)));
  const servers = list.filter((row) => {
    const cmd = String(row.commandLine || "");
    if (!/server\.js/i.test(cmd)) return false;
    if (supervisorPids.has(Number(row.ppid))) return true;
    const ports = (Array.isArray(row.ports) ? row.ports : []).map(Number);
    if (!ports.includes(Number(sandbox.port))) return false;
    const created = Date.parse(String(row.creationDate || ""));
    return Number.isFinite(created) && Math.abs(created - sandbox.startedAtMs) <= CREATION_SLACK_MS;
  });
  const out = [];
  const seen = new Set();
  for (const row of [...supervisors, ...servers]) {
    const pid = Number(row.pid);
    if (!Number.isInteger(pid) || pid <= 0 || seen.has(pid)) continue;
    seen.add(pid);
    out.push(pid);
  }
  return out;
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

// A plain tree's name, matched as a whole: one owned prefix, then exactly the six characters mkdtemp appends. The
// bare prefix, a longer suffix, a separator or a traversal is not a plain tree and is never collected.
export function plainTreePrefix(name) {
  const text = String(name || "");
  for (const prefix of PLAIN_TREE_PREFIXES) {
    if (!text.startsWith(prefix)) continue;
    if (!PLAIN_SUFFIX.test(text.slice(prefix.length))) continue;
    return prefix;
  }
  return null;
}

// The newest mtime anywhere in a tree. A directory's own mtime moves when an entry is added or removed, but a write
// into an entry that already exists does not move it, so the age of a tree is read from the whole tree. A link is
// stat'ed for its own time and never descended: a junction must not pull another tree's age into this one.
export function newestEntryMs(dir) {
  let newest = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let st = null;
    try {
      st = lstatSync(cur);
    } catch {
      continue; // vanished between the read and the stat: its absence is not an age
    }
    if (st.mtimeMs > newest) newest = st.mtimeMs;
    if (!st.isDirectory() || st.isSymbolicLink()) continue;
    let kids = [];
    try {
      kids = readdirSync(cur);
    } catch {
      continue;
    }
    for (const kid of kids) stack.push(path.join(cur, kid));
  }
  return newest;
}

// Every plain tree the sweep may own, with the facts the selection needs. Only a real directory counts: a name that
// is a file, a link or a junction pointing elsewhere is left alone without being read.
export function scanPlainTrees(root = os.tmpdir()) {
  const out = [];
  let entries = [];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const prefix = plainTreePrefix(entry.name);
    if (!prefix) continue;
    const dir = path.join(root, entry.name);
    try {
      if (!samePath(realpathSync(dir), dir)) continue;
    } catch {
      continue;
    }
    out.push({
      dir,
      name: entry.name,
      prefix,
      // A sandbox file means the sandbox class owns this directory, with the process proof that class needs.
      hasSandbox: existsSync(path.join(dir, SANDBOX_FILE)),
      newestMs: newestEntryMs(dir),
    });
  }
  return out;
}

// The pure selection for a plain tree: no sandbox file, and nothing anywhere inside it written within the age bound.
// `left` carries the reason, so a dry run can say what it is leaving rather than only how much.
export function selectPlainTrees(rows, { now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS } = {}) {
  const due = [];
  const left = [];
  const bound = Math.round(maxAgeMs / 60000);
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !Number.isFinite(row.newestMs) || row.newestMs <= 0) {
      left.push({ row, reason: "no readable entry" });
      continue;
    }
    if (row.hasSandbox) {
      left.push({ row, reason: "carries sandbox.json (sandbox class)" });
      continue;
    }
    if (now - row.newestMs < maxAgeMs) {
      left.push({ row, reason: `written within ${bound} min` });
      continue;
    }
    due.push(row);
  }
  return { due, left };
}

// Directories this sweep does not own, counted and named, for the dry run: the wtgui- neighbours come first because
// they are the sharpest evidence that the match is one exact family and not a wildcard.
export function untouched(root = os.tmpdir(), count = 3) {
  let entries = [];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return { count: 0, examples: [] };
  }
  const owned = (name) =>
    SKIP_NAMES.has(name) ||
    SANDBOX_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
    Boolean(plainTreePrefix(name));
  const names = entries.filter((entry) => entry.isDirectory() && !owned(entry.name)).map((entry) => entry.name);
  const near = names.filter((name) => name.startsWith("wtgui-")).sort();
  const rest = names.filter((name) => !name.startsWith("wtgui-")).sort();
  return { count: names.length, examples: [...near, ...rest].slice(0, count) };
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

// Every node process on the machine, with its ports on Windows and its cwd on POSIX: one query for the whole sweep.
// The old probe asked only about the pids in sandbox.json, which is the blind spot a respawned replacement hid in.
function probeWindowsAll() {
  const script = [
    "$listen = @{};",
    "Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | ForEach-Object {",
    "  $k = [int]$_.OwningProcess;",
    "  if (-not $listen.ContainsKey($k)) { $listen[$k] = @() }",
    "  $listen[$k] = @($listen[$k]) + @([int]$_.LocalPort)",
    "}",
    "$rows = @();",
    "Get-CimInstance Win32_Process -Filter \"name='node.exe'\" | ForEach-Object {",
    "  $p = $_; $open = @();",
    "  if ($listen.ContainsKey([int]$p.ProcessId)) { $open = @($listen[[int]$p.ProcessId] | Select-Object -Unique) }",
    "  $rows += [pscustomobject]@{ pid = [int]$p.ProcessId; ppid = [int]$p.ParentProcessId; commandLine = $p.CommandLine; creationDate = $p.CreationDate.ToString('o'); ports = @($open) }",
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
    return [];
  }
  try {
    const parsed = JSON.parse(String(text || "[]").trim() || "[]");
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows.filter((r) => r && r.pid);
  } catch {
    return [];
  }
}

function probePosixAll() {
  const rows = [];
  let names = [];
  try {
    names = readdirSync("/proc");
  } catch {
    return rows;
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    try {
      const commandLine = readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ").trim();
      if (!/node/.test(commandLine)) continue;
      let ppid = null;
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        ppid = Number(fields[1]);
      } catch {
        /* no stat: ownership can still come from the command line or cwd */
      }
      let cwd = "";
      try {
        cwd = realpathSync(`/proc/${pid}/cwd`);
      } catch {
        /* unreadable cwd: unproven by cwd, as before */
      }
      rows.push({ pid, ppid, commandLine, cwd });
    } catch {
      /* /proc entry vanished: not a candidate */
    }
  }
  return rows;
}

function killTree(pid) {
  if (process.platform === "win32") {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } else {
    process.kill(pid, "SIGKILL");
  }
}

// The act for the plain class: remove each due tree, counting what went and what a holder refused. `remove` is
// injectable so the failure path is pinned without a locked directory. Nothing here retries with force or widens
// the match: a refusal is a tree somebody still holds, and it is left.
export function collectPlainTrees(due, { dryRun = false, now = Date.now(), remove = null } = {}) {
  const removed = [];
  const failed = [];
  const list = Array.isArray(due) ? due : [];
  for (const row of list) {
    if (dryRun) continue;
    try {
      if (remove) remove(row.dir);
      else rmSync(row.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      removed.push(row);
    } catch (e) {
      failed.push({ row, error: String((e && e.message) || e) });
    }
  }
  return { removed, failed };
}

function main(argv = process.argv.slice(2)) {
  const dryRun = argv.includes("--dry-run");
  const quiet = argv.includes("--quiet");
  const bound = Math.round(DEFAULT_MAX_AGE_MS / 60000);
  const now = Date.now();

  const found = sandboxDirs().map(readSandbox).filter(Boolean);
  const old = found.filter((s) => now - s.startedAtMs >= DEFAULT_MAX_AGE_MS);

  // The plain class is selected whether or not any sandbox is old: the two are independent, and an early return on
  // the sandbox list is exactly what kept this family on disk while the sweep reported nothing to do.
  const plainAll = scanPlainTrees();
  const plain = selectPlainTrees(plainAll, { now, maxAgeMs: DEFAULT_MAX_AGE_MS });

  // The process probe is one query for the whole sweep, and it is only needed when a sandbox is old.
  const rows = old.length ? (process.platform === "win32" ? probeWindowsAll() : probePosixAll()) : [];
  const rowByPid = new Map(rows.map((r) => [Number(r.pid), r]));
  const due = [];
  const dead = [];
  const unknown = [];
  for (const s of old) {
    const recordedAlive = isAlive(s.pid);
    const recordedProven = recordedAlive && ownedByProof(s, rowByPid.get(Number(s.pid)));
    const owners = ownersByProof(s, rows);
    if (recordedProven || owners.length) {
      const pids = [];
      for (const pid of [...owners, recordedProven ? s.pid : 0]) {
        const n = Number(pid);
        if (n > 0 && !pids.includes(n)) pids.push(n);
      }
      due.push({ sandbox: s, pids });
    } else if (!recordedAlive) {
      dead.push(s);
    } else {
      unknown.push(s);
    }
  }

  // A dead sandbox has no process to prove and no runner left to stop: its directory is the testkit's own, old, and
  // nothing can be writing to it. Remove it. A recycled pid is alive and goes down the unproven path below instead.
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

  let reaped = 0;
  for (const entry of due) {
    const s = entry.sandbox;
    if (dryRun) {
      console.log(`would reap pid ${entry.pids.join(",")} port ${s.port} ${s.dir}`);
      continue;
    }
    for (const pid of entry.pids) {
      try {
        killTree(pid);
      } catch {
        /* already gone is the outcome we wanted; the liveness check below decides */
      }
    }
    const survivors = entry.pids.filter(isAlive);
    if (survivors.length) {
      console.log(`could not reap pid ${survivors.join(",")} port ${s.port} ${s.dir}`);
      continue;
    }
    reaped += 1;
    console.log(`reaped pid ${entry.pids.join(",")} port ${s.port} ${s.dir}`);
    try {
      rmSync(s.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* the process is gone; a temp folder the OS will clear is not worth a failure */
    }
  }

  // PLAIN TEST TREES. Nothing to kill and no file to read: the tree is old, real, and carries no sandbox, so the
  // removal is the whole act. A removal that fails is a tree somebody still holds: count it left, never retry with
  // force and never widen the match to take it.
  const quietMin = (row) => (Number.isFinite(row?.newestMs) ? Math.round((now - row.newestMs) / 60000) : null);
  for (const row of plain.due) {
    if (dryRun) console.log(`would remove plain tree ${row.dir} (quiet for ${quietMin(row)} min)`);
  }
  const collected = collectPlainTrees(plain.due, { dryRun, now });
  const plainFailed = collected.failed.map((entry) => entry.row);
  for (const row of collected.removed) console.log(`removed plain tree ${row.dir} (quiet for ${quietMin(row)} min)`);
  for (const entry of collected.failed) console.log(`could not remove plain tree ${entry.row.dir} (${entry.error})`);
  const plainRemoved = collected.removed.length;

  if (!quiet) {
    const parts = [];
    if (dead.length) parts.push(`${dead.length} dead sandbox dir(s) ${dryRun ? "would be removed" : `removed (${removed})`}`);
    if (due.length) parts.push(`${due.length} live sandbox panel(s) ${dryRun ? "would be reaped" : `reaped (${reaped})`}`);
    if (unknown.length) parts.push(`left ${unknown.length} old sandbox(es) that did not prove ownership`);
    if (plain.due.length) parts.push(`${plain.due.length} plain test tree(s) ${dryRun ? "would be removed" : `removed (${plainRemoved})`}`);
    const reasons = new Map();
    for (const entry of plain.left) reasons.set(entry.reason, (reasons.get(entry.reason) || 0) + 1);
    if (plainFailed.length) reasons.set("held at remove time", plainFailed.length);
    const plainLeft = plain.left.length + plainFailed.length;
    if (plainLeft) parts.push(`left ${plainLeft} plain test tree(s) (${[...reasons].map(([why, n]) => `${n} ${why}`).join(", ")})`);
    if (!parts.length) {
      console.log(`reap-test-panels: nothing older than ${bound} min (${found.length} sandbox file(s), ${plainAll.length} plain tree(s) seen)`);
    } else {
      console.log(`reap-test-panels: ${parts.join("; ")}`);
    }
    if (dryRun) {
      const rest = untouched();
      const names = rest.examples.length ? `, e.g. ${rest.examples.join(", ")}` : "";
      console.log(`reap-test-panels: dry run left ${rest.count} other director(ies) under ${os.tmpdir()} alone as not candidates${names}`);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.log(`reap-test-panels: ${String((e && e.message) || e)}`);
  }
}
