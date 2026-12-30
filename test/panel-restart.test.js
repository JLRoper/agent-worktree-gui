// A restart replaces the listener. It does not leave the old build serving.
//
// The helper a panel restart leaves behind (lib/panel-restart.cjs) waits for the outgoing pid and then starts
// server.js. It used to stop there: the wait had a 60 s escape hatch that launched straight into the port the
// outgoing panel was still holding, and nothing looked at who else was LISTENING on it, so a stray `server.js`
// from an earlier bounce kept the port and the replacement died on EADDRINUSE — with no line in the panel's log
// saying so, and the old build still answering the reader's browser. lib/port-holder.js is the rule the helper
// now asks first, and these are the proofs:
//
//   * the outgoing panel is stopped when it will not leave, and the replacement serves the port afterwards;
//   * a stray server.js is stopped even though the pid the helper was told to wait for is already gone;
//   * a port nothing holds is the quiet path — launch, no kill, and the replacement answers;
//   * a holder that does not read as this panel is left alone, by the unit that decides it.
//
// The end-to-end cases boot the REAL server.js on both sides, so the assertion is about a listener a browser
// would reach (the pid in `netstat` and `/api/health`), not about the text of a function.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import {
  bindingAnswers,
  listeningPids,
  listeningPidsFromNetstat,
  panelEvidence,
  pidAlive,
  releasePort,
  stopPid,
  waitForPidGone,
} from "../lib/port-holder.js";
import { boot, freePort, ownerPid, readSource, stopBootedPanels, stopSandboxPanelProcesses, waitFor } from "../tools/panel-testkit.mjs";
import exitNotice from "../lib/exit-notice.cjs";
import panelLog from "../lib/panel-log.cjs";
import panelHandover from "../lib/panel-handover.cjs";
import restartHelper from "../lib/panel-restart.cjs";

const { createExitBook } = exitNotice;
const { launchSupervisor } = panelLog;
const { writeHandover } = panelHandover;
const { patientReads, releaseForReplacement } = restartHelper;

// One file-level hook, registered once and never per test: boot()'s registry, swept after the last test.
after(stopBootedPanels);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The one switch a failing-first proof needs: point this at an older lib/panel-restart.cjs (extracted with
// `git show <sha>:lib/panel-restart.cjs`) and the three cases below fail the way the bug did.
const HELPER = process.env.PANEL_RESTART_HELPER || path.join(ROOT, "lib", "panel-restart.cjs");
const SERVER = path.join(ROOT, "server.js");

// ---- the helper, driven the way lib/restart.js drives it -----------------------------------------------

function runHelper({ parentPid, port, dir, env = {}, graceful = false, server = SERVER, errToFile = false }) {
  const logs = path.join(dir, "logs");
  const pidFile = path.join(logs, "server.pid");
  // A real bounce hands the helper a HANDLE ON THE ERR LOG (lib/restart-controller.js), so its own lines are in
  // the file a reader opens. `errToFile` is that shape; the default pipes it so a case can read what it said.
  let errFd = null;
  if (errToFile) {
    mkdirSync(logs, { recursive: true });
    errFd = openSync(path.join(logs, "server.err.log"), "a");
  }
  const out = [];
  const argv = [HELPER, server, pidFile, path.join(logs, "server.out.log"), path.join(logs, "server.err.log"), String(parentPid), String(port), "127.0.0.1"];
  // The word lib/restart.js passes when the panel asked to exit: only then is there a flush window to wait out.
  if (graceful) argv.push("graceful");
  let launchedAt = null;
  const child = spawn(
    process.execPath,
    argv,
    {
      cwd: ROOT,
      env: {
        ...process.env,
        PANEL_CONFIG: path.join(dir, "config.json"),
        HERMES_HOME: path.join(dir, "hermes"),
        // A sandbox must never reach the developer's own gateway, and its boot must not wait the production
        // five seconds for a port it is only just about to be given.
        API_SERVER_KEY: "",
        PANEL_PORT_WAIT_MS: "6000",
        // The waits this test is about: the flush window a graceful bounce is given, the replacement's bind window.
        HERMES_PANEL_RESTART_WAIT_MS: "1200",
        HERMES_PANEL_RESTART_BIND_MS: "15000",
        ...env,
      },
      stdio: ["ignore", "pipe", errFd === null ? "pipe" : errFd],
      windowsHide: true,
    },
  );
  if (errFd !== null) { try { closeSync(errFd); } catch { /* the child holds its own copy */ } }
  child.stdout.setEncoding("utf8");
  if (child.stderr) child.stderr.setEncoding("utf8");
  const take = (d) => {
    out.push(d);
    if (launchedAt === null && /panel-restart: launched /.test(out.join(""))) launchedAt = Date.now();
  };
  child.stdout.on("data", take);
  if (child.stderr) child.stderr.on("data", take);
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  return { child, pidFile, out: () => out.join(""), exited, launchedAt: () => launchedAt };
}

// The pid the helper was told to wait for, after it is gone: a process that ran and exited, as the outgoing panel
// of a completed restart does.
async function gonePid() {
  const child = spawn(process.execPath, ["-e", "0"], { windowsHide: true, stdio: "ignore" });
  await new Promise((resolve) => child.once("exit", resolve));
  return child.pid;
}

const pidIn = (file) => {
  try {
    return Number(readFileSync(file, "utf8").trim()) || 0;
  } catch {
    return 0;
  }
};

// The pid netstat names as the port's listener, once exactly one process answers there. The helper exits only
// after it has seen the port answer, so this is a read of the outcome, not another wait.
async function listenerPids(port) {
  const pids = await listeningPids(port);
  return pids.filter((p) => pidAlive(p));
}

// ---- the three restarts ------------------------------------------------------------------------------

test("a graceful bounce waits only its flush window, stops the panel, and the replacement serves the port", async () => {
  const old = await boot({ keep: true });
  const helper = runHelper({ parentPid: old.pid, port: old.port, dir: old.dir, graceful: true });
  let replacement = 0;
  try {
    await helper.exited;
    replacement = pidIn(helper.pidFile);

    assert.equal(pidAlive(old.pid), false, `the outgoing panel (pid ${old.pid}) was stopped, not left holding ${old.port}`);
    assert.ok(replacement > 0, "the pid file names the replacement");
    assert.notEqual(replacement, old.pid, "the replacement is a new process, not the one that was serving");
    assert.equal(pidAlive(replacement), true, "the replacement is running");
    assert.equal((await fetch(`${old.base}/api/health`)).ok, true, "the port answers again");
    assert.deepEqual(await listenerPids(old.port), [replacement], "the replacement is the only listener on the port");
    assert.match(helper.out(), /still running 1s after the restart was asked for - stopped it/, "and the log says the old pid was stopped");
    assert.match(helper.out(), new RegExp(`pid ${replacement} is serving on 127\\.0\\.0\\.1:${old.port}`), "and that the replacement took the port");
    // The record beside the pid file is the panel's own state, and it says PROVED: the port answering is the only
    // thing that makes a bounce a success, and the reader reads this file after the process that wrote it is gone.
    const rec = JSON.parse(readFileSync(path.join(old.dir, "logs", "restart-handover.json"), "utf8"));
    assert.equal(rec.state, "bound", "the handover record says bound, not launched");
    assert.equal(rec.pid, replacement, "and names the pid that answered");
  } finally {
    if (replacement) await stopPid(replacement);
    await old.stop();
  }
});

test("with no graceful shutdown asked for, a bounce takes the port at once instead of waiting", async () => {
  // The measured bounce at 04:30:43Z: 20 s of blind waiting for a pid nobody had asked to leave, then a kill,
  // then a bind. The wait protects nothing but the panel's own JSON stores, so with no shutdown requested there
  // is nothing to flush and the helper takes the port at once. The default flush window is left at 2000 ms in
  // this case (the env var is emptied), so a helper that still blind-waited would spend it before killing.
  //
  // "Takes the port" is the moment the old holder is gone - the replacement's own boot (a server.js start) is
  // seconds on any machine and is not what this boundary is about.
  //
  // The mark is the LOG LINE the no-wait branch prints, not a clock: a stopwatch started at spawn() charged this
  // path for node's boot, which is 3876 ms on a loaded box and 6995 ms on a quiet archive of main for the same
  // code, so a 3 s mark made the red a property of the machine. Two text facts are the branch itself, and both
  // hold regardless of load: the helper's own take-the-port line (printed only on the no-wait path, and now
  // carrying its own elapsed), and the ABSENCE of the flush-window line - the outgoing panel is alive throughout
  // this test, so a helper that waited would have spent the 2 s and logged it.
  const old = await boot({ keep: true });
  const helper = runHelper({ parentPid: old.pid, port: old.port, dir: old.dir, env: { HERMES_PANEL_RESTART_WAIT_MS: "" } });
  let replacement = 0;
  try {
    await helper.exited;
    replacement = pidIn(helper.pidFile);

    assert.match(helper.out(), /no graceful shutdown was asked for - took the port at once \(.*?, \d+ms\)/, "the log says the helper took the port at once, with its own elapsed");
    assert.ok(await waitForPidGone(old.pid, { timeoutMs: 20_000, stepMs: 25 }), `the outgoing panel (pid ${old.pid}) let go of the port`);
    assert.ok(helper.launchedAt(), "the helper launched the replacement");
    assert.equal(pidAlive(old.pid), false, "the outgoing panel is gone");
    assert.doesNotMatch(helper.out(), /still running \d+s after the restart was asked for/, "nothing was waited out - the outgoing panel was alive, so a helper that waited would have logged it");
    assert.equal(pidAlive(replacement), true, "the replacement is running");
    assert.equal((await fetch(`${old.base}/api/health`)).ok, true, "the port answers again");
    assert.deepEqual(await listenerPids(old.port), [replacement], "the replacement is the only listener");
  } finally {
    if (replacement) await stopPid(replacement);
    await old.stop();
  }
});

test("a stray server.js on the port is stopped even when the pid the helper waited for is already gone", async () => {
  const stray = await boot({ keep: true });
  const dead = await gonePid();
  // THE BIND THIS CASE NEEDS, WAITED FOR AS A FACT (row 1436). The subject is the release step that runs before
  // the bind verdict, so the stray has to be a LISTENER the OS itself names before the helper starts: otherwise
  // "the stop found nothing" and "there was nothing to find" read the same, and a green run would prove only that
  // /api/health answered. This waits for that fact - it is not a sleep and it is not a wider window.
  assert.equal(
    await waitFor(async () => (await listeningPids(stray.port, { host: "127.0.0.1" })).includes(stray.pid), {
      timeoutMs: 15_000,
      what: `the OS to name pid ${stray.pid} as the listener on ${stray.port}`,
    }),
    true,
    `the stray (pid ${stray.pid}) is LISTENING on ${stray.port} before the helper is started`,
  );
  const helper = runHelper({ parentPid: dead, port: stray.port, dir: stray.dir });
  let replacement = 0;
  try {
    await helper.exited;
    replacement = pidIn(helper.pidFile);

    assert.equal(pidAlive(stray.pid), false, `the stray panel (pid ${stray.pid}) was stopped`);
    assert.ok(replacement > 0 && replacement !== stray.pid, "the replacement is a new pid");
    assert.equal(pidAlive(replacement), true, "the replacement is running");
    assert.equal((await fetch(`${stray.base}/api/health`)).ok, true, "the port answers again");
    assert.deepEqual(await listenerPids(stray.port), [replacement], "the stray is not listening any more — only the replacement is");
    assert.match(helper.out(), new RegExp(`port ${stray.port}: stopped pid ${stray.pid} \\((server\\.js|node \\(no command line to read\\))\\)`), "and the log names the stray it stopped, with the evidence the OS gave");
    // The release FOUND it (row 1436). A run whose release looked at the port and saw nobody is not a weaker proof
    // of the same thing - it proves nothing about the path this case exists for - so it fails here, by name,
    // instead of three assertions later as a stray that is unexpectedly alive.
    assert.doesNotMatch(helper.out(), /no process reports as LISTENING|which does not read as this panel/,
      "the release met a listener it could name and stop, not an empty port");
  } finally {
    if (replacement) await stopPid(replacement);
    await stray.stop();
  }
});

test("a port nothing holds is the quiet path: no kill, and the replacement answers", async () => {
  const panel = await boot({ keep: true });
  const { port, pid, dir, base } = panel;
  // The panel exits normally, as the one that asked for the bounce does; the helper is then started with its
  // pid, exactly as the restart would.
  await panel.stop();
  const helper = runHelper({ parentPid: pid, port, dir });
  let replacement = 0;
  try {
    const code = await helper.exited;
    replacement = pidIn(helper.pidFile);

    assert.equal(code, 0, "the helper finished cleanly");
    assert.ok(replacement > 0 && replacement !== pid, "the pid file names a new process");
    // Waited for here, not taken from the helper: this case is the control, and whether the replacement answers
    // must not depend on how long the helper lingers after spawning it.
    assert.equal(await waitFor(async () => (await fetch(`${base}/api/health`)).ok, { timeoutMs: 20_000, what: "the replacement to answer" }), true, "the replacement answers on the port");
    assert.deepEqual(await listenerPids(port), [replacement], "and is the listener");
    assert.doesNotMatch(helper.out(), /stopped pid/, "nothing was there to stop");
  } finally {
    if (replacement) await stopPid(replacement);
    await panel.stop();
  }
});

// ROW 1433: the bound verdict used to take ANY listener on the port as the replacement. A port that answers is no
// evidence about WHO answers, so a stranger's socket read as a successful handover while the child this helper
// launched never bound at all. The verdict now asks netstat for the listener and requires the pid it spawned; this
// case is the one that fails if it goes back to reading the answer alone.
test("a stranger holding the port is never read as the replacement that never bound", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "panel-restart-stranger-"));
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  const port = await freePort();
  // A listener that does not read as this panel (lib/port-holder.js `panelEvidence`), so the helper must leave it
  // alone - and it answers the probe for as long as the case runs.
  const strangerScript = path.join(dir, "stranger.cjs");
  writeFileSync(strangerScript, `require("node:http").createServer((q, s) => s.end("stranger\\n")).listen(${port}, "127.0.0.1");\n`);
  // The spawned child: alive for the whole bind window, and never binding the port.
  const neverBinds = path.join(dir, "never-binds.cjs");
  writeFileSync(neverBinds, "setInterval(() => {}, 1000);\n");
  const stranger = spawn(process.execPath, [strangerScript], { windowsHide: true, stdio: "ignore" });
  try {
    assert.equal(
      await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/`)).ok, { timeoutMs: 15_000, what: "the stranger to answer" }),
      true,
      "a stranger holds the port before the helper starts",
    );
    // The bind window is this case's input, not a widened timeout: the verdict has to reach its deadline with the
    // child alive, and the deadline is the one the helper was given.
    const helper = runHelper({ parentPid: 0, port, dir, server: neverBinds, env: { HERMES_PANEL_RESTART_BIND_MS: "2500" } });
    await helper.exited;
    const child = pidIn(helper.pidFile);
    const rec = JSON.parse(readFileSync(path.join(dir, "logs", "restart-handover.json"), "utf8"));

    assert.doesNotMatch(helper.out(), /is serving on/, "the port answering is not the replacement serving on it");
    assert.ok(child > 0 && child !== stranger.pid, "the helper launched a child of its own");
    assert.equal(rec.state, "failed", "the record says failed, never bound, when the child never bound");
    assert.equal(rec.pid, child, "and the record names the child the helper launched");
    assert.match(rec.reason, new RegExp(`pid ${child} is still starting after \\d+s and has not bound port ${port}`), "the reason says the child has not bound the port");
    assert.match(rec.reason, new RegExp(`port ${port} is answered by pid ${stranger.pid}, not by pid ${child}`), "and names the stranger that does answer there instead");
    assert.deepEqual(await listenerPids(port), [stranger.pid], "the stranger is still the only listener - it was never ours to stop");
  } finally {
    try { stranger.kill(); } catch { /* already gone */ }
    await stopSandboxPanelProcesses(dir);
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* the supervisor may still hold a file */ }
  }
});

// THE LEAK THIS PREVENTS (2026-12-17): the finally blocks above used to stop only the replacement pid. Its supervisor
// stayed alive, saw the dead child and respawned a new one — 15 such pairs survived test:changed for 50 minutes and
// held 1.2 GB. A sandbox's stop() must take the supervisor down with the replacement, or the next respawn starts the
// leak over.
test("stopping a sandbox panel stops the replacement's supervisor too, so nothing respawns", async () => {
  const panel = await boot({ keep: true });
  const helper = runHelper({ parentPid: panel.pid, port: panel.port, dir: panel.dir, graceful: true });
  let replacement = 0;
  try {
    await helper.exited;
    replacement = pidIn(helper.pidFile);
    const lockOwner = path.join(panel.dir, "logs", ".server-log-lock", "owner");
    const supervisorPid = ownerPid(lockOwner);
    assert.ok(supervisorPid > 0 && supervisorPid !== replacement, "the supervisor is the log lock owner");
    assert.equal(pidAlive(supervisorPid), true, "the supervisor is running beside the replacement");
    assert.equal(pidAlive(replacement), true, "the replacement is serving the sandbox port");

    await panel.stop();

    assert.equal(pidAlive(supervisorPid), false, "stop() took the supervisor down");
    assert.equal(pidAlive(replacement), false, "and the replacement with it");
    assert.deepEqual(await listenerPids(panel.port), [], "nothing answers on the sandbox port");
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(pidAlive(replacement), false, "no respawn followed the stop");
  } finally {
    await stopSandboxPanelProcesses(panel.dir);
    if (replacement) await stopPid(replacement);
    await panel.stop().catch(() => {});
  }
});

// ---- the log lock across a restart (row 1645) -----------------------------------------------------------
//
// THE MEASURED FAILURE THIS SECTION IS FOR. On 2026-12-30 the live panel bounced at 15:33:39Z and the record ended
// `failed`: "the replacement's supervisor did not start: panel log is still owned by another process: <the panel's
// log lock, under the data directory's logs folder>". The outgoing supervisor was ALIVE - the outgoing panel had
// exited with a code rather than cleanly, so the supervisor read the exit as a crash, kept the lock and respawned.
// The successor's supervisor waited its whole 15 s timeout against a live owner and was then refused with a path.
// The board was back (the respawn answered) while the record said the handover failed, and the successor never
// served.
//
// Three facts have to hold, and each of these cases is one of them:
//   * a live outgoing supervisor GIVES THE LOCK UP as part of the restart, so the successor takes it without
//     waiting an owner out;
//   * a lock whose owner is already dead is TAKEN OVER by the successor;
//   * the successor writes its own lines from the moment it starts, and a process without the lock never rolls.

const LOG_LOCK = (dir) => path.join(dir, "logs", ".server-log-lock", "owner");
const logFiles = (dir) => {
  try {
    return readdirSync(path.join(dir, "logs")).filter((n) => /^server\.(out|err)\.log/.test(n)).sort();
  } catch {
    return [];
  }
};
// Every log file the run left, active and archived: a supervisor's own start rolls the previous run's file away,
// so a fact written by the outgoing supervisor is in the archive and not in the active file.
const allLogs = (dir) => logFiles(dir).map((n) => readFileSync(path.join(dir, "logs", n), "utf8")).join("");
// The wait a supervisor says it spent on the lock, from its own line. This is the number the handover cost.
function lockWaitMs(text, supervisorPid) {
  const m = String(text).match(new RegExp(`holding the log lock after (\\d+)ms[^\\n]*supervisor ${supervisorPid}`));
  return m ? Number(m[1]) : null;
}

test("a restart whose lock is held by a live supervisor hands the lock over without waiting it out", { timeout: 150000 }, async () => {
  const panel = await boot({ keep: true });
  const dir = panel.dir;
  const logs = path.join(dir, "logs");
  let panel1 = 0;
  let panel2 = 0;
  let supervisor1 = 0;
  let supervisor2 = 0;
  try {
    // ---- 1. one bounce, so a LIVE supervisor owns the log lock beside a panel that serves the port ----
    const h1 = runHelper({ parentPid: panel.pid, port: panel.port, dir, graceful: true });
    assert.equal(await h1.exited, 0, `the first bounce landed\n${h1.out()}`);
    panel1 = pidIn(h1.pidFile);
    supervisor1 = ownerPid(LOG_LOCK(dir));
    assert.ok(supervisor1 > 0 && supervisor1 !== panel1, "after the first bounce the log lock belongs to the supervisor");
    assert.equal(pidAlive(supervisor1), true, "and that supervisor is alive");
    assert.equal((await fetch(`${panel.base}/api/health`)).ok, true, `pid ${panel1} serves the sandbox port`);

    // ---- 2. the second bounce in the shape the live panel produced: `requested` written, and a panel that does
    //         NOT exit cleanly, so the outgoing supervisor learns of the handover from the record alone ----
    writeHandover(logs, {
      id: "row1645-live",
      state: "requested",
      by: "panel",
      pid: panel1,
      helper: null,
      port: panel.port,
      host: "127.0.0.1",
      reason: "a panel restart (row1645-live) was queued and its replacement launched",
    });
    const startedAt = Date.now();
    const h2 = runHelper({ parentPid: panel1, port: panel.port, dir, graceful: true });
    const code = await h2.exited;
    const bounceMs = Date.now() - startedAt;
    panel2 = pidIn(h2.pidFile);
    supervisor2 = ownerPid(LOG_LOCK(dir));
    const log = allLogs(dir);
    const rec = JSON.parse(readFileSync(path.join(logs, "restart-handover.json"), "utf8"));

    assert.equal(code, 0, `the helper proved the handover (exit ${code}) in ${bounceMs}ms\n${h2.out()}\n${log}`);
    assert.doesNotMatch(h2.out(), /still owned by/, "the successor was never refused the lock");
    assert.equal(rec.state, "bound", `the handover record says bound: ${JSON.stringify(rec.history || [])}`);
    assert.equal(rec.pid, panel2, "and names the panel that answered");
    assert.equal(pidAlive(panel2), true, "the successor is running");
    assert.deepEqual(await listenerPids(panel.port), [panel2], "the successor is the only listener on the port");

    // ---- the lock: given up by the outgoing supervisor, taken by the successor's own ----
    assert.notEqual(supervisor2, supervisor1, `the successor's supervisor owns the log lock, not the one it replaced (${supervisor1})`);
    assert.equal(pidAlive(supervisor2), true, "and it is alive");
    assert.match(log, /after asking for a replacement/, "the outgoing supervisor read the request and held the handover");
    const waited = lockWaitMs(log, supervisor2);
    assert.ok(waited !== null, `the successor's own line says how long it waited for the lock\n${log}`);
    assert.ok(waited < 2000, `the successor took the lock without waiting a live owner out: waited ${waited}ms`);
    // No orphan: the supervisor that was replaced proves the handover and leaves.
    assert.equal(await waitFor(() => !pidAlive(supervisor1), { timeoutMs: 20000, what: "the outgoing supervisor to leave" }), true,
      `the outgoing supervisor (pid ${supervisor1}) left once the successor was serving`);
  } finally {
    await stopSandboxPanelProcesses(dir);
    for (const pid of [panel2, panel1]) if (pid) await stopPid(pid).catch(() => {});
    await panel.stop().catch(() => {});
  }
});

test("a restart takes the log lock over from an owner that is already dead", { timeout: 150000 }, async () => {
  const panel = await boot({ keep: true });
  const dir = panel.dir;
  const logs = path.join(dir, "logs");
  let panel1 = 0;
  let panel2 = 0;
  let supervisor1 = 0;
  let supervisor2 = 0;
  try {
    const h1 = runHelper({ parentPid: panel.pid, port: panel.port, dir, graceful: true });
    assert.equal(await h1.exited, 0, `the first bounce landed\n${h1.out()}`);
    panel1 = pidIn(h1.pidFile);
    supervisor1 = ownerPid(LOG_LOCK(dir));
    assert.equal(pidAlive(supervisor1), true, "a live supervisor owns the lock");

    // THE OWNER DIES HARD - a taskkill leaves no release behind - so the lock on disk outlives the process that
    // wrote it. That is the state a machine left to itself finds after a crash, a reboot of the panel's tree, or a
    // supervisor killed while holding a handover.
    const killed = await stopPid(supervisor1);
    assert.equal(killed.ok, true, `could not kill supervisor ${supervisor1}: ${killed.how}`);
    assert.equal(await waitFor(() => !pidAlive(supervisor1), { timeoutMs: 10000, what: "the supervisor to be gone" }), true);
    assert.equal(existsSync(LOG_LOCK(dir)), true, "the dead supervisor's lock is still there");
    assert.equal(ownerPid(LOG_LOCK(dir)), supervisor1, "and it still names the pid that is gone");

    const startedAt = Date.now();
    // No `graceful`: nothing asked this panel to leave, and its supervisor is gone, so the helper takes the port.
    const h2 = runHelper({ parentPid: panel1, port: panel.port, dir });
    const code = await h2.exited;
    const took = Date.now() - startedAt;
    panel2 = pidIn(h2.pidFile);
    supervisor2 = ownerPid(LOG_LOCK(dir));
    const log = allLogs(dir);

    assert.equal(code, 0, `the successor started (exit ${code}) in ${took}ms\n${h2.out()}\n${log}`);
    assert.match(log, new RegExp(`took the log lock over from pid ${supervisor1}`), "the successor's own log names the dead owner it took the lock from");
    assert.notEqual(supervisor2, supervisor1, "the lock now belongs to the successor's supervisor");
    assert.equal(pidAlive(supervisor2), true);
    assert.equal(pidAlive(panel2), true);
    assert.deepEqual(await listenerPids(panel.port), [panel2], "the successor serves the port");
    const rec = JSON.parse(readFileSync(path.join(logs, "restart-handover.json"), "utf8"));
    assert.equal(rec.state, "bound", "the handover is proved, not left failed by a lock it could not take");
    assert.equal(rec.pid, panel2);
  } finally {
    await stopSandboxPanelProcesses(dir);
    for (const pid of [panel2, panel1, supervisor2]) if (pid) await stopPid(pid).catch(() => {});
    await panel.stop().catch(() => {});
  }
});

test("a successor that cannot own the lock still writes from the moment it starts, and rolls nothing", { timeout: 60000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "panel-restart-wait-"));
  const logs = path.join(dir, "logs");
  mkdirSync(logs, { recursive: true });
  const script = path.join(dir, "fake-server.cjs");
  writeFileSync(script, 'process.stdout.write("fake server up\\n"); setInterval(() => {}, 1000);\n');
  const pidFile = path.join(logs, "server.pid");
  const out = path.join(logs, "server.out.log");
  const err = path.join(logs, "server.err.log");
  const prevLock = process.env.PANEL_SUPERVISOR_LOCK_MS;
  // A bounded wait, so the case costs a second and the deadline is the case's own input.
  process.env.PANEL_SUPERVISOR_LOCK_MS = "1200";
  let first = null;
  let second = null;
  try {
    first = await launchSupervisor(script, pidFile, out, err);
    const owner = first.supervisor.pid;
    assert.equal(await waitFor(() => ownerPid(LOG_LOCK(dir)) === owner, { timeoutMs: 10000, what: "the first supervisor to own the lock" }), true);
    assert.equal(await waitFor(() => /holding the log lock/.test(readFileSync(err, "utf8")), { timeoutMs: 10000, what: "the owner's own start line" }), true);

    const archivesBefore = readdirSync(logs).filter((n) => /^server\.(out|err)\.log\.\d{8}T/.test(n)).sort();
    const bytesBefore = readFileSync(err, "utf8");
    const startedAt = Date.now();
    let failure = null;
    try {
      second = await launchSupervisor(script, pidFile, out, err);
    } catch (e) {
      failure = e.message;
    }
    const waited = Date.now() - startedAt;
    const activeAfter = readFileSync(err, "utf8");

    assert.equal(second, null, "a live owner is never displaced: the second supervisor is refused");
    assert.match(String(failure), new RegExp(`still owned by pid ${owner}`), "the refusal names the pid that holds the lock");
    assert.ok(String(failure).includes(path.join(logs, ".server-log-lock")), "and the lock path, so a reader can look at it");
    assert.ok(waited >= 1100, `the refusal comes at its own deadline, not before it (measured ${waited}ms)`);
    // ONE WRITER PER FILE THAT MOVES: a waiter appends, and only the owner ever rolls, prunes or truncates.
    assert.deepEqual(readdirSync(logs).filter((n) => /^server\.(out|err)\.log\.\d{8}T/.test(n)).sort(), archivesBefore,
      "no archive appeared: a waiter never rolls the owner's files");
    assert.ok(activeAfter.startsWith(bytesBefore), "the waiter appended, so the owner's bytes are still the prefix of the active file");
    // AND ITS OWN LINE IS THERE WHILE IT WAITS - the moment it finds the lock held, before it owns anything. It
    // names the owner AND itself, so the two pids in a stalled bounce are told apart.
    assert.match(activeAfter, new RegExp(`supervisor \\d+ is waiting for the log lock at [^\\n]* - it is owned by pid ${owner} \\(started [^)]+\\)`),
      "the successor said who it was waiting for, in the file, while it waited");
    assert.match(activeAfter, new RegExp(`still owned by pid ${owner}[^\\n]* at [^\\n]* after 1s`), "the refusal is in the file, not only on a pipe");
    assert.ok(activeAfter.indexOf("is waiting for the log lock") < activeAfter.indexOf("still owned by pid"), "it said it was waiting before it was refused");
    assert.equal(ownerPid(LOG_LOCK(dir)), owner, "one owner throughout: the waiter never took the lock");
  } finally {
    if (prevLock === undefined) delete process.env.PANEL_SUPERVISOR_LOCK_MS;
    else process.env.PANEL_SUPERVISOR_LOCK_MS = prevLock;
    for (const s of [second, first]) {
      if (!s) continue;
      try { process.kill(s.pid); } catch { /* already gone */ }
      try { if (s.supervisor.connected) s.supervisor.disconnect(); } catch { /* its own channel */ }
    }
    if (first) {
      try { process.kill(first.supervisor.pid); } catch { /* already gone */ }
      await waitFor(() => !pidAlive(first.supervisor.pid), { timeoutMs: 5000, what: "the first supervisor to leave" });
    }
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows holds it a moment */ }
  }
});

test("the outgoing supervisor gives the lock up the moment the panel announces a replacement", { timeout: 60000 }, async () => {
  // The CLEAN restart's own path: the panel sends `{handover}` on the supervisor's IPC channel just before it exits,
  // and the successor's supervisor is started by the helper while this one still has a child holding the log. The
  // release has to happen on the ANNOUNCEMENT - waiting for the child to exit makes a successor wait on an owner
  // that no longer needs the file, and (measured on 2026-12-30) a child that exits with a code never released it at
  // all. The fake server announces and then stays alive, so "released" is a fact about the message and nothing else.
  const dir = mkdtempSync(path.join(os.tmpdir(), "panel-restart-announce-"));
  const logs = path.join(dir, "logs");
  mkdirSync(logs, { recursive: true });
  const script = path.join(dir, "announcing-server.cjs");
  writeFileSync(script, 'process.send({ handover: { id: "row1645-announce", pid: null, port: 0, host: null } });\nsetInterval(() => {}, 1000);\n');
  const pidFile = path.join(logs, "server.pid");
  const out = path.join(logs, "server.out.log");
  const err = path.join(logs, "server.err.log");
  const prevRespawn = process.env.PANEL_SUPERVISOR_RESPAWN;
  process.env.PANEL_SUPERVISOR_RESPAWN = "off";
  let launched = null;
  try {
    launched = await launchSupervisor(script, pidFile, out, err);
    assert.equal(await waitFor(() => ownerPid(LOG_LOCK(dir)) === launched.supervisor.pid, { timeoutMs: 10000, what: "the supervisor to own the lock" }), true);
    // The announcement arrives while the child is running: the lock goes now, not at the child's exit.
    assert.equal(await waitFor(() => !existsSync(LOG_LOCK(dir)), { timeoutMs: 10000, what: "the lock to be released on the announcement" }), true,
      "the outgoing supervisor released the log lock as part of the restart");
    assert.equal(pidAlive(launched.pid), true, "and its own panel is still alive, so this was the announcement and not the exit");
    assert.equal(pidAlive(launched.supervisor.pid), true, "the supervisor itself is still holding the watch");
    const log = allLogs(dir);
    assert.match(log, /announced a replacement \(restart row1645-announce\) - released the log lock for its successor/, "and it said so, naming the restart");
    // A successor can take it at once: the same call the successor's supervisor makes, on the same directory.
    const taken = await panelLog.acquire(logs, 1000);
    assert.equal(taken.lock, path.join(logs, ".server-log-lock"), "the successor's acquisition owns the lock");
    taken();
  } finally {
    if (prevRespawn === undefined) delete process.env.PANEL_SUPERVISOR_RESPAWN;
    else process.env.PANEL_SUPERVISOR_RESPAWN = prevRespawn;
    if (launched) {
      try { process.kill(launched.pid); } catch { /* already gone */ }
      try { process.kill(launched.supervisor.pid); } catch { /* already gone */ }
      try { if (launched.supervisor.connected) launched.supervisor.disconnect(); } catch { /* its own channel */ }
      await waitFor(() => !pidAlive(launched.supervisor.pid), { timeoutMs: 8000, what: "the supervisor to leave" });
    }
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows holds it a moment */ }
  }
});

// ---- the rule the helper asks, pinned without a process ------------------------------------------------

test("netstat rows name the listener for the port asked about, and no other", () => {
  const rows = [
    "  TCP    0.0.0.0:7331           0.0.0.0:0              LISTENING       48564",
    "  TCP    127.0.0.1:7331         127.0.0.1:52048        ESTABLISHED     48564",
    "  TCP    [::1]:7331             [::]:0                 LISTENING       48564",
    "  TCP    127.0.0.1:73310        0.0.0.0:0              LISTENING       111",
    "  TCP    10.0.0.5:22            0.0.0.0:0              LISTENING       222",
  ].join("\r\n");
  assert.deepEqual(listeningPidsFromNetstat(rows, 7331), [48564], "one pid, once, from the IPv4 and IPv6 rows");
  assert.deepEqual(listeningPidsFromNetstat(rows, 73310), [111], "73310 is not 7331");
  assert.deepEqual(listeningPidsFromNetstat(rows, 9999), []);
});

test("a listener on 0.0.0.0 is the holder a 127.0.0.1 probe met", async () => {
  // The helper probes loopback, and a wildcard bind answers there - that is the whole collision lib/port-guard.js
  // describes. The lookup is made for the address that answered, so the wildcard socket is named (it is this
  // panel) while a socket bound to an address the probe never reached is not.
  const rows = [
    "  TCP    0.0.0.0:7331           0.0.0.0:0              LISTENING       111",
    "  TCP    10.0.0.5:7331          0.0.0.0:0              LISTENING       222",
  ].join("\r\n");
  const exec = async (bin, args) => (bin === "netstat" ? { ok: true, out: rows } : { ok: false, out: "" });
  assert.deepEqual(await listeningPids(7331, { platform: "win32", exec, host: "127.0.0.1" }), [111], "the wildcard answers loopback; the 10.0.0.5 socket does not");
  assert.deepEqual(await listeningPids(7331, { platform: "win32", exec, host: "10.0.0.5" }), [111, 222], "on 10.0.0.5 both sockets answer");
  assert.deepEqual(await listeningPids(7331, { platform: "win32", exec }), [111, 222], "no host named: every binding is reported");
  assert.equal(bindingAnswers("0.0.0.0", "127.0.0.1"), true);
  assert.equal(bindingAnswers("[::]", "127.0.0.1"), true);
  assert.equal(bindingAnswers("127.0.0.1", "::1"), true, "the loopback aliases are the same address");
  assert.equal(bindingAnswers("10.0.0.5", "127.0.0.1"), false);
  assert.equal(bindingAnswers("", "127.0.0.1"), true, "an unreadable bind never hides a holder");
});

test("an answer nobody reports as LISTENING is waited out, not called both occupied and free", async () => {
  // The measured report printed "answers on 127.0.0.1" and "still not free" in the same second: the probe met a
  // socket, nothing named its pid, and the release gave up at once. A socket that outlives its pid is the ordinary
  // cause, so the answer is waited out inside the window; only the deadline says it did not go.
  const log = [];
  let answers = 3;
  const out = await releasePort({
    port: 7331,
    waitMs: 900,
    stepMs: 20,
    probe: async () => answers-- > 0,
    pids: async () => [],
    onLog: (l) => log.push(l),
  });
  assert.equal(out.freed, true, "the answer stopped inside the window, so the port came free");
  assert.equal(out.killed.length, 0, "nothing was stopped - there was nothing to name");
  assert.equal(log.length, 0, "and no contradiction was written");

  const stuck = [];
  const never = await releasePort({
    port: 7331,
    waitMs: 200,
    stepMs: 20,
    probe: async () => true,
    pids: async () => [],
    onLog: (l) => stuck.push(l),
  });
  assert.equal(never.freed, false, "an answer that never goes is still reported as occupied");
  assert.match(stuck.join("\n"), /port 7331 answered on 127\.0\.0\.1 but no process reports as LISTENING/, "and the line says the socket outlived its pid");
  assert.equal(stuck.length, 1, "one line, written at the deadline - never 'answers' beside 'not free' in the same breath");
});

test("only a process that reads as this panel is ours to stop", () => {
  // The command lines are shaped, not copied: one Windows-shaped with a quoted exe and backslashes, one POSIX,
  // and the near-misses. No drive letter appears in any of them — a landing may not name a folder that exists on
  // the machine that wrote it, and the rule being pinned is about the shape of the command line anyway.
  assert.equal(panelEvidence({ command: '"nodejs\\node.exe" "srv\\repo\\server.js"' }), "server.js");
  assert.equal(panelEvidence({ command: "node server.js", image: "node.exe" }), "server.js");
  assert.equal(panelEvidence({ command: '"node" "srv/repo/server.js" --quiet', serverPath: "srv/repo/server.js" }), "server.js");
  assert.equal(panelEvidence({ command: '"node" "srv/elsewhere/other-listener.js"', image: "node.exe" }), "", "another script on the port is not ours");
  assert.equal(panelEvidence({ command: '"python.exe" "srv/tools/serve.py"' }), "");
  assert.equal(panelEvidence({ image: "node.exe" }), "node (no command line to read)", "a node we cannot read is still a panel on this port");
  assert.equal(panelEvidence({ image: "chrome.exe" }), "");
  assert.equal(panelEvidence({}), "");
});

test("releasePort stops a server.js holder, and leaves a stranger alone", async () => {
  const log = [];
  const killed = [];
  let answering = true;
  const out = await releasePort({
    port: 7331,
    waitMs: 500,
    stepMs: 5,
    probe: async () => answering,
    pids: async () => [11],
    alive: () => true,
    info: async (pid) => ({ pid, command: "node srv/repo/server.js", image: "node.exe" }),
    stop: async (pid) => {
      killed.push(pid);
      answering = false;
      return { ok: true, how: "stub kill" };
    },
    onLog: (l) => log.push(l),
  });
  assert.deepEqual(killed, [11], "the holder was stopped");
  assert.equal(out.freed, true, "and the port came free");
  assert.deepEqual(out.killed, [11]);
  assert.match(log.join("\n"), /port 7331: stopped pid 11 \(server\.js\)/);

  const strangerLog = [];
  const refused = await releasePort({
    port: 7331,
    waitMs: 100,
    stepMs: 5,
    probe: async () => true,
    pids: async () => [22],
    alive: () => true,
    info: async (pid) => ({ pid, command: '"node" "srv/elsewhere/other-listener.js"', image: "node.exe" }),
    stop: async () => {
      throw new Error("releasePort must never stop a process that does not read as this panel");
    },
    onLog: (l) => strangerLog.push(l),
  });
  assert.equal(refused.freed, false);
  assert.deepEqual(refused.killed, []);
  assert.match(strangerLog.join("\n"), /does not read as this panel — left alone/);

  let asked = 0;
  const quiet = await releasePort({
    port: 7331,
    probe: async () => {
      asked += 1;
      return false;
    },
    pids: async () => {
      throw new Error("a port nothing answers on never asks who holds it");
    },
  });
  assert.equal(quiet.freed, true);
  assert.equal(asked, 1, "one probe, no netstat, no kill");
});

// ROW 1436: THE RELEASE'S READ IS PATIENT. Who holds the port comes from `netstat -ano`, a subprocess that walks
// the whole TCP table: 2.1 s on this host idle, 0.5 to 16.2 s under a saturated one (16 reads measured
// 2026-12-22), and one of those was killed by `run`'s own 15 s bound and returned NOTHING. lib/port-holder.js
// drops the command's error, so a read that did not finish reaches releasePort as `[]` - the same list as a port
// nobody is listening on - and the release reports "answered on 127.0.0.1 but no process reports as LISTENING ...
// left alone" while a stray server.js is serving there. The measured red: 2 of 24 file runs at 6-way in row
// 1433's landing, and this run captured the same shape once in 12 stray-case runs on a saturated box and once in
// 24 file runs at 12-way. The read is asked again; the stub drives the failed read instead of a loaded machine.
test("a read of the OS listener table that did not come back is asked again, not read as nobody listening", async () => {
  const answers = [
    { ok: false, out: "", error: "Command failed: netstat -ano", stderr: "" },
    { ok: true, out: "  TCP    127.0.0.1:7331         0.0.0.0:0              LISTENING       4242", error: null, stderr: "" },
  ];
  const calls = [];
  const reads = patientReads(async (bin, args) => {
    calls.push([bin, args]);
    return answers[Math.min(calls.length - 1, 1)];
  });
  const out = await reads.exec("netstat", ["-ano"], { windowsHide: true });
  assert.equal(out.ok, true, "the second ask is the answer the release acts on");
  assert.equal(calls.length, 2, "the read that did not come back was asked once more, not accepted as an answer");
  assert.deepEqual(reads.seen, { asked: 2, unanswered: 1 }, "and the helper can say how many asks went unanswered");

  const once = patientReads(async () => ({ ok: true, out: "", error: null, stderr: "" }));
  await once.exec("netstat", ["-ano"]);
  assert.deepEqual(once.seen, { asked: 1, unanswered: 0 }, "a read that came back is never asked twice");
});

// The wiring, driven through the exported unit because the call itself sits inside main(), which exits the process.
// The rule that decides who is ours stays where it lives (lib/port-holder.js `releasePort`); what this pins is that
// the helper hands it the patient read, keeps the caller's window, and keeps the one-pid stop.
test("the release the helper runs asks through the patient read", async () => {
  const handed = [];
  const holder = {
    run: async () => ({ ok: false, out: "", error: "netstat did not run", stderr: "" }),
    releasePort: async (options) => {
      handed.push(options);
      const read = await options.exec("netstat", ["-ano"], { windowsHide: true });
      return { freed: false, killed: [], holders: [], readOk: read.ok };
    },
  };
  const out = await releaseForReplacement({ holder, port: 7331, host: "127.0.0.1", serverPath: "srv/repo/server.js", waitMs: 1200, onLog: () => {} });
  assert.equal(handed.length, 1, "the release ran once");
  assert.equal(handed[0].tree, false, "one pid per stop - this helper is a child of the panel it is replacing");
  assert.equal(handed[0].waitMs, 1200, "and the caller's own window is what the release waits");
  assert.equal(typeof handed[0].exec, "function", "with the patient read in place of the one lib/port-holder.js defaults to");
  assert.equal(out.released.readOk, false, "a read that never answers stays a failed read - never a false 'nobody'");
  assert.deepEqual(out.reads, { asked: 2, unanswered: 1 }, "after being asked again, which the helper reports");
});

test("the wait for a pid that will not leave is bounded, and says so", async () => {
  const t0 = Date.now();
  const gone = await waitForPidGone(424242, { timeoutMs: 150, stepMs: 20, alive: () => true });
  assert.equal(gone, false, "a pid that never leaves is reported as still there");
  assert.ok(Date.now() - t0 >= 140, "after the wait, not at once");
  assert.equal(await waitForPidGone(424242, { timeoutMs: 150, alive: () => false }), true);
});

// The controller is the one link these three cases do not drive (a panel bounce exits the process that would be
// doing the asserting). The helper's argv is the contract between them, and losing the port there would silently
// turn the freeing step back off, so it is pinned. The controller is its own file since row 512, so the source is
// read there; lib/restart.js is the entry point and no longer holds a spawn.
test("the controller tells the helper the outgoing pid, the port to free, and that it may flush", () => {
  const src = readSource("lib/restart-controller.js");
  const call = /panel-restart\.cjs[\s\S]{0,700}?String\(this\.config\.port/.exec(src);
  assert.ok(call, "the spawn of lib/panel-restart.cjs carries the parent pid and this panel's port");
  assert.match(src, /\[helper,[^\]]*?"graceful"\]/, "and the word that says the panel asked to exit, so only a real bounce may wait");
});

// ONE pid, never the tree — the form the restart helper must use. The helper is a CHILD of the panel it is
// replacing, so a /T kill of that panel takes the helper (and with it the replacement launch) down; this
// pins the argv so a future edit cannot quietly put the tree back. The exec is faked and the subject is
// this process's own pid (alive by definition, and never actually signalled).
test("the one-pid kill the helper uses omits /T, and the default still takes the tree", async () => {
  const calls = [];
  const fake = async (cmd, args) => {
    calls.push({ cmd, args });
    return { ok: true, how: "stub kill" };
  };
  const one = await stopPid(process.pid, { platform: "win32", exec: fake, tree: false });
  assert.equal(one.ok, true);
  assert.deepEqual(calls[0], { cmd: "taskkill", args: ["/PID", String(process.pid), "/F"] }, "the helper's kill is the pid alone");
  const whole = await stopPid(process.pid, { platform: "win32", exec: fake });
  assert.equal(whole.ok, true);
  assert.deepEqual(calls[1], { cmd: "taskkill", args: ["/PID", String(process.pid), "/T", "/F"] }, "the default still takes the tree");
});

// ---- a replacement that dies must say so ---------------------------------------------------------------
// On 2026-12-16 a queued restart launched pid 57804, the panel exited, and the replacement died before it bound
// the port: no listener, no server.js, and an EMPTY err log, because the launcher's stdio was `ignore` and
// "launched" had been treated as "started". The cases below are that failure and its control.
//
// ROW 1424: the failure case below passed alone and failed under test:full's concurrency, and the lost fact was
// the exit code. Two clocks are read for one verdict - `pidAlive` (the OS) and the supervisor's exit notice (an
// IPC message) - and on a loaded machine the pid is gone before the message lands. `lib/exit-notice.cjs` is the
// wait that closes it, and the launcher hands the notice to one listener installed at spawn.

test("a replacement that dies before it binds leaves a failed record naming its exit code and its stderr", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "panel-restart-dies-"));
  const port = await freePort();
  const dies = path.join(dir, "dies.cjs");
  writeFileSync(dies, "process.stderr.write('no listener for you\\n'); process.exit(1);\n");
  try {
    const helper = runHelper({ parentPid: 0, port, dir, server: dies, errToFile: true });
    const code = await helper.exited;
    assert.equal(code, 1, "the helper reports the failed handover as a failure");
    const rec = JSON.parse(readFileSync(path.join(dir, "logs", "restart-handover.json"), "utf8"));
    assert.equal(rec.state, "failed", "the record says failed, never launched");
    assert.equal(rec.code, 1, "and it carries the exit code, which is the one fact a dead pid cannot tell");
    assert.match(rec.reason, new RegExp(`pid \\d+ exited \\(code 1\\) before it bound port ${port}`));
    assert.match(rec.stderr || "", /no listener for you/, "with the tail of the err log beside it");
    const errText = readFileSync(path.join(dir, "logs", "server.err.log"), "utf8");
    assert.match(errText, /exited \(code 1\) before it bound port/, "and the err log a reader opens says the same");
  } finally {
    await stopSandboxPanelProcesses(dir);
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* the supervisor may still hold a file */ }
  }
});

// The one place this case can be proved without load: the wait the verdict rests on. The ceiling is an input, so
// the test says when the notice arrives instead of hoping a loaded machine loses a race on cue.
test("the dead verdict waits for the exit notice as a condition, and reports an absence as an absence", async () => {
  // Already in hand: no waiting at all.
  const early = createExitBook({ ceilingMs: 60_000 });
  early.notice({ pid: 4242, code: 3, signal: null });
  assert.deepEqual(early.seen(4242), { pid: 4242, code: 3, signal: null }, "a notice already in hand is read without waiting");
  const earlyAt = Date.now();
  assert.equal((await early.waitFor(4242)).code, 3);
  assert.ok(Date.now() - earlyAt < 1000, `a recorded notice is not sat out (${Date.now() - earlyAt}ms)`);

  // The load shape: the pid is gone first, the notice lands a moment later, and the wait ends ON THE NOTICE.
  const late = createExitBook({ ceilingMs: 60_000 });
  setTimeout(() => late.notice({ pid: 77, code: 1, signal: null }), 60);
  const waitAt = Date.now();
  const notice = await late.waitFor(77);
  const waited = Date.now() - waitAt;
  assert.equal(notice.code, 1, "the notice that arrives after the wait began is the answer");
  assert.ok(waited >= 50 && waited < 5000, `it waited for the notice, not for the ceiling (${waited}ms)`);

  // A supervisor that is gone will never speak: the wait must not sit the ceiling out.
  const closed = createExitBook({ ceilingMs: 60_000 });
  closed.close();
  const closedAt = Date.now();
  assert.equal(await closed.waitFor(78), null, "a channel that closed reports no notice");
  assert.ok(Date.now() - closedAt < 1000, "and says so at once");

  // A channel alive and silent is bounded, and no code is invented for it.
  const silent = createExitBook({ ceilingMs: 120 });
  const silentAt = Date.now();
  assert.equal(await silent.waitFor(79), null, "a notice that never comes is null, never a made-up code");
  assert.ok(Date.now() - silentAt >= 100, "after the ceiling, not before it");
});

// The launcher's half: `once("message")` resolved the launch and left a window in which the exit notice was emitted
// with nobody listening and dropped. The child here exits the instant it starts, which is the shape that loses.
test("the launcher hands the exit notice to its caller even when the replacement dies at once", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "panel-restart-notice-"));
  const dies = path.join(dir, "dies.cjs");
  writeFileSync(dies, "process.exit(1);\n");
  const prev = process.env.PANEL_SUPERVISOR_RESPAWN_MAX;
  process.env.PANEL_SUPERVISOR_RESPAWN_MAX = "0";
  t.after(() => {
    if (prev === undefined) delete process.env.PANEL_SUPERVISOR_RESPAWN_MAX;
    else process.env.PANEL_SUPERVISOR_RESPAWN_MAX = prev;
  });
  const notices = [];
  let supervisor = null;
  let pid = 0;
  t.after(async () => {
    if (supervisor) {
      try { if (supervisor.connected) supervisor.disconnect(); } catch { /* already gone */ }
      try { process.kill(supervisor.pid); } catch { /* already gone */ }
    }
    try { if (pid) process.kill(pid); } catch { /* already gone */ }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* the supervisor may still hold a file */ }
  });
  const launched = await launchSupervisor(dies, path.join(dir, "server.pid"), path.join(dir, "server.out.log"), path.join(dir, "server.err.log"), {
    onExit: (exit) => notices.push(exit),
  });
  supervisor = launched.supervisor;
  pid = launched.pid;
  assert.ok(pid > 0, "the supervisor named the pid it started");
  assert.equal(await waitFor(() => notices.length > 0, { timeoutMs: 15_000, what: "the exit notice" }), true, "the notice reaches the caller");
  assert.equal(Number(notices[0].pid), pid, "and it names the child that died");
  assert.equal(notices[0].code, 1, "with the exit code the record has to carry");
});

// The controller is the one link no test can drive end to end (a bounce exits the process doing the asserting).
// Its two new obligations are pinned as source: the supervisor is TOLD a handover is coming, and the helper's
// own stderr is a handle on the err log rather than `ignore`.
test("the controller writes the handover request, announces it, and the helper's stderr reaches the err log", () => {
  const src = readSource("lib/restart-controller.js");
  assert.match(src, /writeHandover\(logs, \{[\s\S]{0,160}?state: "requested"/, "the request is a RECORD beside the pid file, written before the exit it must survive");
  assert.match(src, /process\.send\(\{\s*handover:/, "and announced on the supervisor's IPC channel when there is one");
  assert.match(src, /handover:[\s\S]{0,220}?port:/, "carrying the port the successor has to answer on");
  assert.match(src, /openSync\(path\.join\(logs, "server\.err\.log"\), "a"\)/, "the helper's stderr is a real handle on the err log");
  assert.match(src, /stdio: \["ignore", "ignore", errFd\]/, "and it is passed as the helper's stdio, never `ignore`");
  assert.match(src, /PANEL_RESTART_ID/, "the record is written under the restart's id");
});
