// The handover that never ended, and the two directions that must both hold.
//
//   node --test test/panel-handover-stall.test.js
//
// MEASURED DEFECT (row KEY-741984 restartHandoverStall). A panel restart writes `requested` and exits. The records
// that were supposed to move it on (`holding`, `launched`, `bound`, `failed`) are written by the supervisor and the
// detached helper, and both can be gone before anyone reads the file: on 2026-12-27 the host was in Modern Standby
// for 49 of the next 66 minutes, the panel that asked died, and the panel the machine watchdog finally started left
// the record at `requested` for the rest of the day. The only reader was the outgoing supervisor's clean-exit check.
//
// THE RULE (lib/panel-handover.cjs). A record still in an OPEN state past HANDOVER_STALL_MS (three minutes) is a
// stall, and the first process on the recovery path that reads it says so, with its age and both pids. The two
// callers are the boot (server.js) and the launcher the machine watchdog runs (tools/start-background.mjs).
//
// BOTH DIRECTIONS, because a recovery path that fires when it must not is worse than none:
//   * a stalled handover ends loudly and the launcher lands a panel (the end-to-end case below);
//   * a handover that completes is never disturbed: `bound` is never rewritten, a record inside its bound is left
//     byte for byte, and a second launcher run against a healthy panel is refused with the pid file unchanged.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import handover from "../lib/panel-handover.cjs";
import { RestartController } from "../lib/restart.js";
import { freePort, stopSandboxPanelProcesses, waitFor } from "../tools/panel-testkit.mjs";

const { HANDOVER_STALL_MS, settleHandover, stallOf, writeHandover, readHandover } = handover;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MINUTE = 60_000;

const removeTree = (dir) => {
  try {
    // A panel started by a case may still hold a log lock: force past it, the folder is the OS temp's.
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* leave it to the OS temp sweep */
  }
};

// A temp logs folder per case, beside nothing else: the record is the only file these cases touch.
const tempDir = (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-handover-stall-"));
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  t.after(() => removeTree(dir));
  return path.join(dir, "logs");
};

// The same shape the panel writes (lib/restart-controller.js recordRequested): a request, two pids, a port.
const plantRequest = (dir, { ageMs = 5 * MINUTE, at = null, id = "a1b2c3d4", pid = 1111, helper = 2222, state = "requested", port = 7331 } = {}) =>
  writeHandover(dir, {
    id,
    state,
    by: "panel",
    pid,
    helper,
    port,
    host: "127.0.0.1",
    reason: `a panel restart (${id}) was queued and its replacement launched`,
    ...(at ? { at } : { at: new Date(Date.now() - ageMs).toISOString() }),
  });

const dead = () => false;
const alive = () => true;

test("a handover inside the bound is left exactly as it is", (t) => {
  const dir = tempDir(t);
  plantRequest(dir, { ageMs: HANDOVER_STALL_MS - 1_000 });
  const before = readFileSync(path.join(dir, handover.HANDOVER_NAME), "utf8");
  const settled = settleHandover(dir, { by: "boot", servingPid: 4242, alive: dead });
  assert.equal(settled.wrote, false, "one second inside the bound is not a stall");
  assert.equal(settled.state, "requested");
  assert.equal(readFileSync(path.join(dir, handover.HANDOVER_NAME), "utf8"), before, "the file is untouched, byte for byte");
});

test("at the bound the handover fails out loud, with its age and both pids", (t) => {
  const dir = tempDir(t);
  plantRequest(dir, { ageMs: 5 * MINUTE });
  const settled = settleHandover(dir, { by: "boot", servingPid: 4242, alive: dead });
  assert.equal(settled.wrote, true, "past the bound the record is settled");
  assert.equal(settled.state, "failed");
  assert.match(settled.reason, /the handover a1b2c3d4 was still requested 5 min after it was written/);
  assert.match(settled.reason, /panel pid 1111 is gone/);
  assert.match(settled.reason, /helper pid 2222 is gone/);
  assert.match(settled.reason, /pid 4242 is serving now/);
  const rec = readHandover(dir);
  assert.equal(rec.state, "failed");
  assert.equal(rec.serving, 4242, "the process that closed it is named in the record");
  const last = rec.history[rec.history.length - 1];
  assert.equal(last.state, "failed");
  assert.equal(last.by, "boot", "the history says who settled it");
});

test("a pid that is still alive is named as alive, not as a death", (t) => {
  const dir = tempDir(t);
  plantRequest(dir, { ageMs: 5 * MINUTE });
  const settled = settleHandover(dir, { by: "launcher", alive: alive });
  assert.equal(settled.wrote, true);
  assert.match(settled.reason, /panel pid 1111 is still alive/);
  assert.match(settled.reason, /helper pid 2222 is still alive/);
  assert.equal(/is serving now/.test(settled.reason), false, "a settle with no serving pid claims none");
});

test("settling twice writes one line, and a bound handover is never touched", (t) => {
  const dir = tempDir(t);
  plantRequest(dir, { ageMs: 9 * MINUTE });
  assert.equal(settleHandover(dir, { by: "launcher", alive: dead }).wrote, true);
  const afterFirst = readFileSync(path.join(dir, handover.HANDOVER_NAME), "utf8");
  const again = settleHandover(dir, { by: "boot", servingPid: 4242, alive: dead });
  assert.equal(again.wrote, false, "a failed record is not rewritten");
  assert.equal(readFileSync(path.join(dir, handover.HANDOVER_NAME), "utf8"), afterFirst, "no second line, no second timestamp");

  const boundDir = tempDir(t);
  plantRequest(boundDir, { ageMs: 30 * MINUTE, state: "bound", pid: 777 });
  const beforeBound = readFileSync(path.join(boundDir, handover.HANDOVER_NAME), "utf8");
  const onBound = settleHandover(boundDir, { by: "boot", servingPid: 4242, alive: dead });
  assert.equal(onBound.wrote, false, "a handover that proved itself is never disturbed");
  assert.equal(onBound.why, "the handover is already bound");
  assert.equal(readFileSync(path.join(boundDir, handover.HANDOVER_NAME), "utf8"), beforeBound);
});

test("a record that names this process is proved, not failed", (t) => {
  const dir = tempDir(t);
  plantRequest(dir, { ageMs: 30 * MINUTE, pid: process.pid });
  const settled = settleHandover(dir, { by: "boot", servingPid: process.pid, alive: alive });
  assert.equal(settled.wrote, true);
  assert.equal(settled.state, "bound", "the boot IS the replacement the record named");
  assert.match(settled.reason, /is the replacement the record named and it is serving/);
  assert.equal(readHandover(dir).pid, process.pid);
});

test("a record whose age cannot be read is never guessed into a failure", (t) => {
  const dir = tempDir(t);
  plantRequest(dir, { at: "not a date" });
  assert.equal(stallOf(readHandover(dir)), null);
  assert.equal(settleHandover(dir, { by: "boot", servingPid: 4242, alive: dead }).wrote, false);
  assert.equal(readHandover(dir).state, "requested");
});

test("a controller that serves no port writes no handover record, and one that serves a port does", async (t) => {
  // The leak measured on 2026-12-27: a test controller (no port, a restart file of its own) fell back to the LIVE
  // logs folder and wrote a fake `requested` whose helper was the stub pid 5150. Only a panel may write one.
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-handover-controller-"));
  t.after(() => removeTree(dir));
  const logs = path.join(dir, "logs");
  mkdirSync(logs, { recursive: true });
  // The controller checks for a provider key before it queues a restart (lib/restart-controller.js request), so the
  // sandbox needs the same fixture test/restart.test.js writes. Nothing here starts a gateway.
  const home = path.join(dir, "hermes");
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, ".env"), "OPENROUTER_API_KEY=test-key\n", "utf8");
  const fakeJobs = { list: () => [], runningJobs: () => [] };
  const make = (config) => new RestartController({
    config: { restartFile: path.join(dir, `restart-${Math.random().toString(16).slice(2)}.json`), logsDir: logs, ...config },
    jobs: fakeJobs,
    assistant: null,
    home,
    log: () => {},
    credentials: () => ({ url: "http://127.0.0.1:1", key: "k" }),
    spawnPanel: () => ({ command: "stub panel replacement", pid: 5150, at: new Date().toISOString() }),
    shutdown: () => {},
    pollMs: 20,
  });
  const record = path.join(logs, handover.HANDOVER_NAME);

  const quiet = make({});
  quiet.request({ target: "panel", reason: "a controller with no port is not a panel" });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(existsSync(record), false, "no port, no record: a test must not write the board's handover file");

  const serving = make({ port: 7331, host: "127.0.0.1" });
  serving.request({ target: "panel", reason: "a panel that serves a board" });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(existsSync(record), true, "a controller with a port writes the request");
  const rec = readHandover(logs);
  assert.equal(rec.state, "requested");
  assert.equal(rec.port, 7331, "a real panel always names the port its successor must answer on");
  assert.equal(rec.helper, 5150);
});

test("the boot settles, and it settles before the launcher decides anything", () => {
  const server = readFileSync(path.join(ROOT, "server.js"), "utf8");
  assert.match(server, /panelHandover\.settleHandover\(config\.logsDir, \{ by: "boot", servingPid: process\.pid \}\)/,
    "the listen callback is the last writer of the record");
  // The header of lib/panel-handover.cjs has promised this boot line since 2026-12-16; this pin is what keeps it real.
  const listenAt = server.indexOf("server.listen(config.port, config.host, () => {");
  const settleAt = server.indexOf('settleHandover(config.logsDir, { by: "boot"');
  assert.ok(listenAt > 0 && settleAt > listenAt, "the settle runs once the port answers, not before the bind");

  const launcher = readFileSync(path.join(ROOT, "tools", "start-background.mjs"), "utf8");
  const launcherSettle = launcher.indexOf('settleHandover(recordDir, { by: "launcher" })');
  const launcherDecision = launcher.indexOf("panelLog.readPid(candidate)");
  assert.ok(launcherSettle > 0 && launcherDecision > launcherSettle, "the record is settled before the start is refused or attempted");
  assert.match(launcher, /if \(!answering\)/, "and only when nothing answers: a serving board is never disturbed");

  const supervisor = readFileSync(path.join(ROOT, "lib", "panel-log-supervisor.cjs"), "utf8");
  assert.match(supervisor, /Date\.now\(\) - at > 10 \* 60_000/, "the existing ten minute freshness window is not weakened");
});

// ---- the end to end: the launcher the machine watchdog runs ------------------------------------------------

// THE SCRIPT IS NAMED BY PATH, NOT BY BARE NAME. `cmd /c start-background.cmd` resolves the name through the
// current directory only while `NoDefaultCurrentDirectoryInExePath` is unset; on a host that sets it the command is
// refused with "'start-background.cmd' is not recognized", and this case then proved the host setting instead of the
// launcher. The absolute path is the same script, run the same way, on every host (the sibling fix, d0517507).
const launcherScript = path.join(ROOT, "start-background.cmd");

const startBackground = (env) => new Promise((resolve, reject) => {
  const child = spawn("cmd.exe", ["/d", "/c", launcherScript], { cwd: ROOT, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (s) => { out += s; });
  child.stderr.on("data", (s) => { out += s; });
  child.once("error", reject);
  child.once("close", (code) => resolve({ code, out }));
});

test("a stalled handover is failed by the launcher and a panel is serving afterwards", { skip: process.platform !== "win32", timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-handover-e2e-"));
  const logs = path.join(dir, "logs");
  const repos = path.join(dir, "repos");
  mkdirSync(logs);
  mkdirSync(repos);
  const config = path.join(dir, "config.json");
  const port = await freePort();
  writeFileSync(config, JSON.stringify({ dataDir: dir, port, host: "127.0.0.1", scanRoots: [repos], projects: [] }));
  // A request that names a panel and a helper that are both gone, five minutes old: the same condition the
  // 17:19:46 request left on disk when its panel died before anything could prove it.
  const gone = spawn(process.execPath, ["-e", ""], { windowsHide: true, stdio: "ignore" });
  const gonePid = gone.pid;
  await new Promise((resolve) => gone.once("exit", resolve));
  plantRequest(logs, { ageMs: 5 * MINUTE, pid: gonePid, helper: gonePid, port, id: "de4dbeef" });
  // A stalled request always has the dead panel's pid file BESIDE it, and the launcher settles `dirname(candidate)`:
  // the record's own folder. Without the pid file the launcher takes the legacy `logs/` folder of the checkout it
  // runs from (tools/start-background.mjs) and settles the wrong directory, so the case only passed in a checkout
  // that had no legacy logs/: it failed in the primary checkout and passed in a fresh worktree, same commit. The
  // pid file the record names is the state the incident actually left, so it is written here, not worked around.
  writeFileSync(path.join(logs, "server.pid"), String(gonePid), "utf8");
  const env = {
    ...process.env,
    PANEL_CONFIG: config,
    HERMES_HOME: path.join(dir, "hermes"),
    CLAUDE_CONFIG_DIR: path.join(dir, "claude"),
    API_SERVER_KEY: "",
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
  };
  delete env.PANEL_PARENT_WATCH_STDIN;
  delete env.PANEL_TOKEN;
  const record = path.join(logs, handover.HANDOVER_NAME);
  let pid = 0;
  t.after(async () => {
    await stopSandboxPanelProcesses(dir);
    // pid is 0 until the pid file has been read: process.kill(0) on this host terminates the CALLING process,
    // which is what turned a failed case into 'test at ...:1:1 - test failed' with no case of its own named.
    // Never signal pid 0: the sandbox sweep above is already the net for a panel whose pid never got recorded.
    if (pid > 0) { try { process.kill(pid); } catch { /* already gone */ } }
    removeTree(dir);
  });

  const first = await startBackground(env);
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /handover de4dbeef: failed - the handover de4dbeef was still requested 5 min after it was written/,
    "the launcher says the stalled handover is over, with its age");
  assert.match(first.out, /started PID \d+/, "and it starts the panel the watchdog asked for");
  pid = Number(readFileSync(path.join(logs, "server.pid"), "utf8"));
  assert.ok(pid > 0);
  await waitFor(async () => {
    try { return (await fetch(`http://127.0.0.1:${port}/api/health`)).ok; } catch { return false; }
  }, 30_000);
  const afterStart = readHandover(logs);
  assert.equal(afterStart.state, "failed", "the record says the handover failed, not that it is still on its way");
  assert.equal(afterStart.serving, pid, "and names the process that is serving now");
  const settledLine = afterStart.history.filter((h) => h.state === "failed");
  assert.equal(settledLine.length, 1, "one failure line for one request");
  assert.equal(settledLine[0].by, "launcher");

  // THE OTHER DIRECTION. The board is healthy; the second start must be refused and must not touch the record, the
  // pid file or the serving process. This is the "no second panel, no bounce of a healthy one" half.
  const before = readFileSync(record, "utf8");
  const second = await startBackground(env);
  assert.equal(second.code, 1, "a healthy board refuses a second start");
  assert.match(second.out, /already running as PID/);
  assert.equal(Number(readFileSync(path.join(logs, "server.pid"), "utf8")), pid, "the pid file still names the serving panel");
  assert.equal(readFileSync(record, "utf8"), before, "and the handover record is untouched");
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).ok, true, "the original panel is still the one answering");
});
