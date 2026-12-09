// Own the pipes, not the panel's stdout/stderr file handles: Windows can then rename closed log files.
//
// A panel that dies for a reason other than a shutdown is a panel that can be relaunched: an abnormal exit
// used to end this supervisor too, so recovery waited for the five-minute watchdog tick (2026-12-08: a panel
// killed from outside left the board down for minutes with one err line as the only trace). An abnormal child
// exit now schedules a respawn on a backoff ladder, with a sliding budget and a pid-file guard: a replacement
// that already took the pid file is not raced, and a budget that runs out hands recovery back to the watchdog
// instead of loop-killing the port. A clean exit (code 0, no signal) keeps the old semantics exactly.
"use strict";
const path = require("node:path");
const { spawn } = require("node:child_process");
const { RotatingPanelLog, acquire, validatePaths, writePid, readPid } = require("./panel-log.cjs");

const [serverPath, pidFile, outLog, errLog] = process.argv.slice(2);

const DEFAULT_DELAYS_MS = [1000, 3000, 10_000, 30_000, 60_000];
const DEFAULT_MAX_RESPAWNS = 5;
const DEFAULT_WINDOW_MS = 10 * 60_000;

function respawnPolicy() {
  if (/^(0|false|no|off)$/i.test(String(process.env.PANEL_SUPERVISOR_RESPAWN ?? "").trim())) return { enabled: false };
  const delays = String(process.env.PANEL_SUPERVISOR_RESPAWN_DELAYS_MS ?? "")
    .split(",").map((part) => Number(part.trim())).filter((n) => Number.isFinite(n) && n >= 0);
  const max = Number(process.env.PANEL_SUPERVISOR_RESPAWN_MAX);
  const windowMs = Number(process.env.PANEL_SUPERVISOR_RESPAWN_WINDOW_MS);
  return {
    enabled: true,
    delays: delays.length ? delays : DEFAULT_DELAYS_MS,
    max: Number.isFinite(max) && max >= 0 ? max : DEFAULT_MAX_RESPAWNS,
    windowMs: Number.isFinite(windowMs) && windowMs > 0 ? windowMs : DEFAULT_WINDOW_MS,
  };
}

let child;
let release;
let log;
let timer;
let finished = false;
let childClosed = false;
let respawnScheduled = false;
let respawnTimer = null;
let respawnAttempts = 0;
const respawnTimes = [];
const policy = respawnPolicy();

function budgetLeft() {
  const cutoff = Date.now() - policy.windowMs;
  while (respawnTimes.length && respawnTimes[0] < cutoff) respawnTimes.shift();
  return policy.max - respawnTimes.length;
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (respawnTimer) { clearTimeout(respawnTimer); respawnTimer = null; }
    respawnScheduled = false;
    if (!child?.pid) return finish(new Error(`stopped by ${signal}`));
    child.kill();
    const deadline = setTimeout(() => { if (!childClosed) child.kill("SIGKILL"); }, 2000);
    deadline.unref();
  });
}

function finish(error) {
  if (finished) return;
  finished = true;
  clearInterval(timer);
  if (respawnTimer) { clearTimeout(respawnTimer); respawnTimer = null; }
  if (error && log) {
    try { log.write("err", `panel-log-supervisor: ${String(error.message || error)}\n`); } catch { /* storage itself failed */ }
  }
  if (error && child?.pid) child.kill();
  try { release?.(); } catch (e) { error ||= e; }
  if (error && process.connected) process.send({ error: String(error.message || error) }, () => process.exit(1));
  else process.exit(error ? 1 : 0);
}

function maybeFinishAfterClose() {
  if (respawnScheduled || finished) return;
  if (!process.connected) finish();
}

function scheduleRespawn(deadPid, code, signal) {
  const delay = policy.delays[Math.min(respawnAttempts, policy.delays.length - 1)];
  respawnAttempts += 1;
  respawnScheduled = true;
  try {
    log.write("err", `panel-log-supervisor: panel ${deadPid} exited (${signal || `code ${code}`}) - respawning in ${delay}ms (attempt ${respawnAttempts})\n`);
  } catch { /* the exit line already named it; a dead storage must not block the respawn */ }
  respawnTimer = setTimeout(() => {
    respawnTimer = null;
    respawnScheduled = false;
    // The pid file is the takeover ledger: a replacement (lib/panel-restart.cjs) writes its own pid before
    // this fires, and resurrecting the dead child would race it for the port. Unreadable fails closed.
    let current;
    try { current = readPid(pidFile); } catch { current = undefined; }
    if (current === undefined || current === null || current !== deadPid) {
      try { log.write("err", `panel-log-supervisor: pid file names ${current ?? "nothing"}, not the dead panel ${deadPid} - a replacement took over, not respawning\n`); } catch { /* best effort */ }
      if (!process.connected) finish();
      return;
    }
    respawnTimes.push(Date.now());
    launchChild();
  }, delay);
}

function launchChild() {
  const env = { ...process.env };
  delete env.PANEL_PARENT_WATCH_STDIN;
  child = spawn(process.execPath, [serverPath], {
    cwd: path.dirname(path.resolve(serverPath)), windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"], env,
  });
  child.once("error", finish);
  child.stdout.on("data", (data) => { try { log.write("out", data); } catch (e) { finish(e); } });
  child.stderr.on("data", (data) => { try { log.write("err", data); } catch (e) { finish(e); } });
  child.stdout.on("error", finish);
  child.stderr.on("error", finish);
  child.once("spawn", () => {
    try {
      validatePaths(pidFile, outLog, errLog);
      writePid(pidFile, child.pid);
      if (process.connected) process.send({ pid: child.pid });
    } catch (e) { finish(e); }
  });
  child.once("exit", (code, signal) => {
    if (code === 0 && !signal) return; // clean: the close handler finishes as it always has
    try { log.write("err", `panel-log-supervisor: panel ${child.pid} exited (${signal || `code ${code}`})\n`); } catch (e) { return finish(e); }
    if (!policy.enabled) return;
    if (budgetLeft() <= 0) {
      return finish(new Error(`panel restart budget exhausted (${policy.max} respawns in ${policy.windowMs} ms) - leaving recovery to the watchdog`));
    }
    scheduleRespawn(child.pid, code, signal);
  });
  child.once("close", () => { childClosed = true; maybeFinishAfterClose(); });
}

async function main() {
  const dir = validatePaths(pidFile, outLog, errLog);
  release = await acquire(dir);
  // Recheck after the lock, including against a log path substituted while waiting.
  validatePaths(pidFile, outLog, errLog);
  log = new RotatingPanelLog(dir);
  launchChild();
  // A descendant may inherit a pipe. Do not keep the old logger and its lock forever after the panel exits.
  process.on("disconnect", () => { if (childClosed) finish(); });
  process.on("message", (msg) => {
    if (msg && typeof msg.log === "string") {
      try { log.write("out", msg.log); if (process.connected) process.send({ logged: true }); } catch (e) { finish(e); }
    }
  });
  timer = setInterval(() => { try { log.tick(); } catch (e) { finish(e); } }, 1000);
  timer.unref();
}

main().catch(finish);