// Own the pipes, not the panel's stdout/stderr file handles: Windows can then rename closed log files.
//
// A panel that dies for a reason other than a shutdown is a panel that can be relaunched: an abnormal exit
// used to end this supervisor too, so recovery waited for the five-minute watchdog tick (2026-12-08: a panel
// killed from outside left the board down for minutes with one err line as the only trace). An abnormal child
// exit now schedules a respawn on a backoff ladder, with a sliding budget and a pid-file guard: a replacement
// that already took the pid file is not raced, and a budget that runs out hands recovery back to the watchdog
// instead of loop-killing the port. A clean exit (code 0, no signal) keeps the old semantics exactly, WITH ONE
// EXCEPTION:
//
// A CLEAN EXIT DURING A HANDOVER IS NOT THE END OF THE WATCH (2026-12-16). A queued panel restart makes the
// outgoing panel spawn a detached launcher and then exit 0. The supervisor saw a clean exit, finished, released
// the log lock and left; the launcher it had never met died before its replacement bound the port, and the board
// was down for five minutes with an EMPTY err log because the launcher's own stdio was `ignore`. "A replacement
// was launched" is not a fact about a listener. So the panel now TELLS its supervisor a handover is coming
// (`{handover:{id,pid,port}}` over the IPC channel this process already has with its child), and on that clean
// exit the supervisor HOLDS: it waits for the pid file to name a different process, then for the port to answer,
// with the same deadline the launcher uses. Proved, it finishes; not proved, the launcher or the replacement
// died, and the respawn ladder takes over on the existing budget. Either way the outcome goes into the handover
// record beside the pid file (lib/panel-handover.cjs), so the next boot can say what happened instead of
// nothing at all.
//
//   node lib/panel-log-supervisor.cjs <server.js> <server.pid> <out.log> <err.log> [port] [restartId]
"use strict";
const path = require("node:path");
const { spawn } = require("node:child_process");
const { RotatingPanelLog, acquire, appendChunk, ownerLine, validatePaths, writePid, readPid } = require("./panel-log.cjs");
const { readHandover, writeHandover, pidAlive } = require("./panel-handover.cjs");

const [serverPath, pidFile, outLog, errLog, portArg, restartIdArg] = process.argv.slice(2);

const DEFAULT_DELAYS_MS = [1000, 3000, 10_000, 30_000, 60_000];
const DEFAULT_MAX_RESPAWNS = 5;
const DEFAULT_WINDOW_MS = 10 * 60_000;
// How long the pid file may take to name the replacement after a clean exit that asked for one: the launcher
// waits out its own flush window first (2 s by default), frees the port, and only then starts the replacement's
// supervisor - so this is the launcher's window plus a boot's worth of slack, not a blind wait.
const DEFAULT_HANDOVER_GRACE_MS = 8_000;
// The bind deadline: the same question the launcher asks, on the same clock. A port that answers is a handover
// that worked; nothing else is.
const DEFAULT_HANDOVER_BIND_MS = 20_000;
const HANDOVER_STEP_MS = 200;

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

function handoverTiming() {
  const grace = Number(process.env.PANEL_SUPERVISOR_HANDOVER_GRACE_MS);
  const bind = Number(process.env.HERMES_PANEL_RESTART_BIND_MS);
  return {
    graceMs: Number.isFinite(grace) && grace >= 0 ? grace : DEFAULT_HANDOVER_GRACE_MS,
    bindMs: Number.isFinite(bind) && bind > 0 ? bind : DEFAULT_HANDOVER_BIND_MS,
  };
}

let child;
let release;
let log;
let logDir = null;
let lockHeld = false;
let timer;
let finished = false;
let childClosed = false;
let respawnScheduled = false;
let respawnTimer = null;
let respawnAttempts = 0;
const respawnTimes = [];
const policy = respawnPolicy();
const handoverTimingMs = handoverTiming();
const port = Number(portArg) || 0;
const restartId = String(restartIdArg || process.env.PANEL_RESTART_ID || "").trim() || null;

// What the outgoing panel asked for, before it exited: `{id, pid, port, host}`. Null means no handover was
// announced, and a clean exit is the human stop it has always been.
let handoverRequest = null;
// A handover this supervisor is holding the watch for. While it is set, a clean child exit and a parent
// disconnect must NOT end this process: that is exactly how the board went silent.
let handoverInProgress = false;

function budgetLeft() {
  const cutoff = Date.now() - policy.windowMs;
  while (respawnTimes.length && respawnTimes[0] < cutoff) respawnTimes.shift();
  return policy.max - respawnTimes.length;
}

function record(patch) {
  if (!logDir) return null;
  try {
    return writeHandover(logDir, { id: restartId, port: port || null, by: "supervisor", ...patch });
  } catch {
    return null;
  }
}

// The panel log is one file with one owner (lib/panel-log.cjs `acquire`), and a handover hands that ownership
// on: the replacement's own supervisor needs the lock to start, and it waits for it only once. So a supervisor
// that is HOLDING a handover gives the lock up first, and takes it back only if it has to launch a child itself.
//
// A SUPERVISOR WITHOUT THE LOCK STILL WRITES - IT JUST CANNOT ROLL (row 1645). Every line this process has to
// say while it waits (or after it has handed the lock on) is appended whole with O_APPEND, which no roll, prune or
// truncate can follow it into: the owner's own writes stay the only ones that move files. That is also what keeps
// the successor's first line in the file while it waits instead of leaving a silent gap an operator reads as a
// hang.
let waitedFrom = null;
let waitedFor = null;

function lockPath() {
  return path.join(logDir || "", ".server-log-lock");
}

// The hourly roll is a check per second, and only an owner may run it: the ticker starts once this supervisor
// holds the lock AND has a logger, which is the order main() now builds them in.
function ticker() {
  if (timer || !log || !lockHeld) return;
  timer = setInterval(() => { try { log.tick(); } catch (e) { finish(e); } }, 1000);
  timer.unref();
}

function write(kind, data) {
  if (!logDir) return false;
  if (log && lockHeld) {
    log.write(kind, data);
    return true;
  }
  appendChunk(logDir, kind, data);
  return true;
}

function takeLock() {
  if (lockHeld) return Promise.resolve();
  return acquire(logDir, Number(process.env.PANEL_SUPERVISOR_LOCK_MS) || 15_000, {
    onWait: (owner) => {
      waitedFrom = Date.now();
      waitedFor = owner || null;
      // THE SUCCESSOR'S OWN FIRST LINE, and the only one it may write before it owns the file (append-only, never
      // a roll). It names BOTH ends of the wait - the pid that holds the lock and this supervisor - so a reader
      // looking at a stalled bounce can tell the owner from the process waiting on it.
      say("err", `supervisor ${process.pid} is waiting for the log lock at ${lockPath()} - it is owned by ${ownerLine(owner)}`);
    },
  }).then((fn) => {
    release = fn;
    lockHeld = true;
    if (fn.tookOver) say("err", `took the log lock over from ${ownerLine(fn.tookOver)}, which is gone`);
    ticker();
  });
}

function releaseLock() {
  if (!lockHeld) return;
  lockHeld = false;
  if (timer) { clearInterval(timer); timer = null; }
  try { release?.(); } catch { /* a lock file already gone is a lock nobody holds */ }
  release = null;
}

function say(kind, text) {
  const line = `panel-log-supervisor: ${text}\n`;
  try {
    write(kind, line);
  } catch {
    // A dead storage must not stop a decision. Before this process knows its log directory there is nowhere but
    // its own stderr, which the restart helper points at the err log.
    try {
      process.stderr.write(line);
    } catch {
      /* no console, and no file behind it */
    }
  }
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
  handoverInProgress = false;
  if (respawnTimer) { clearTimeout(respawnTimer); respawnTimer = null; }
  if (error) say("err", String(error.message || error));
  if (error && child?.pid) child.kill();
  releaseLock();
  if (error && process.connected) process.send({ error: String(error.message || error) }, () => process.exit(1));
  else process.exit(error ? 1 : 0);
}

function maybeFinishAfterClose() {
  if (respawnScheduled || finished || handoverInProgress) return;
  if (!process.connected) finish();
}

// The respawn ladder. `label` is the words for why this pid is being revived: an exit code when there is one,
// and the handover's own sentence when the process that died was a replacement rather than the panel.
function scheduleRespawn(deadPid, { label, code = null, signal = null } = {}) {
  const delay = policy.delays[Math.min(respawnAttempts, policy.delays.length - 1)];
  respawnAttempts += 1;
  respawnScheduled = true;
  // One line for the death and the decision, and the caller does not write the exit line as well: the ladder
  // used to announce the respawn with the death repeated, so every death read as two in the err log.
  say("err", `${label || `panel ${deadPid} exited (${signal || `code ${code}`})`} - respawning in ${delay}ms (attempt ${respawnAttempts})`);
  respawnTimer = setTimeout(async () => {
    respawnTimer = null;
    respawnScheduled = false;
    // The pid file is the takeover ledger: a replacement (lib/panel-restart.cjs) writes its own pid before
    // this fires, and resurrecting the dead child would race it for the port. Unreadable fails closed.
    let current;
    try { current = readPid(pidFile); } catch { current = undefined; }
    if (current === undefined || current === null || current !== deadPid) {
      say("err", `pid file names ${current ?? "nothing"}, not the dead panel ${deadPid} - a replacement took over, not respawning`);
      if (!process.connected) finish();
      return;
    }
    respawnTimes.push(Date.now());
    // A handover gave the lock away, and this ladder is now the only thing left that can start a panel: take it
    // back first, or two processes write the same log.
    try { await takeLock(); } catch (e) { return finish(e); }
    launchChild();
    // And say when the board is BACK. A record left reading "failed" while the port answers again is the same
    // silence the incident was: the reader has to be able to trust this file at a glance.
    watchBind(child?.pid);
  }, delay);
}

// The supervisor's own respawn, proved the same way a handover is: the port answering, with a deadline. It never
// changes a verdict on a pid that is gone - its own exit handler owns that - and a timeout leaves the failure
// standing, which is the truth.
function watchBind(pid) {
  if (!port || !pid) return;
  const openedAt = Date.now();
  const deadline = openedAt + handoverTimingMs.bindMs;
  const step = async () => {
    if (finished || !pidAlive(pid)) return;
    const guard = await import("./port-guard.js");
    for (const host of guard.probeHosts ? guard.probeHosts("127.0.0.1") : ["127.0.0.1"]) {
      if (await guard.portAnswers(host, port)) {
        record({ state: "bound", by: "supervisor", pid, port, ms: Date.now() - openedAt, reason: "the handover failed; this supervisor's own respawn answered on the port" });
        say("out", `the respawned panel (pid ${pid}) is serving on ${host}:${port} after ${Date.now() - openedAt}ms - the board is back`);
        return;
      }
    }
    if (Date.now() >= deadline) return;
    setTimeout(() => { step().catch(() => { /* a probe that throws is not a verdict */ }); }, HANDOVER_STEP_MS);
  };
  step().catch(() => { /* best effort */ });
}

function launchChild() {
  const env = { ...process.env };
  delete env.PANEL_PARENT_WATCH_STDIN;
  // The panel can only announce a handover if it KNOWS it has a supervisor: an IPC channel exists in other
  // parents too (a test runner has one), and announcing into one of those is a message nobody acts on. This
  // variable is the panel's proof that the process on the other end is the one that holds the watch.
  env.PANEL_SUPERVISOR_PID = String(process.pid);
  // The `ipc` channel is how the panel says "I am exiting into a replacement" before it goes. Without it the
  // only evidence of a handover would be a pid file read at the wrong instant, and a human stop and a handover
  // look identical from outside.
  child = spawn(process.execPath, [serverPath], {
    cwd: path.dirname(path.resolve(serverPath)), windowsHide: true,
    stdio: ["ignore", "pipe", "pipe", "ipc"], env,
  });
  const thisChild = child;
  childClosed = false;
  thisChild.once("error", finish);
  // The replacement's own streams go through the ONE write path: rolled while this supervisor owns the log,
  // appended whole while it does not (a handover has just given the lock to the successor, and a roll here would
  // move files out from under that owner).
  thisChild.stdout.on("data", (data) => { try { write("out", data); } catch (e) { finish(e); } });
  thisChild.stderr.on("data", (data) => { try { write("err", data); } catch (e) { finish(e); } });
  thisChild.stdout.on("error", finish);
  thisChild.stderr.on("error", finish);
  thisChild.on("message", (msg) => {
    if (!msg || typeof msg !== "object" || !msg.handover) return;
    if (thisChild !== child) return; // a message from a child already replaced
    handoverRequest = {
      id: String(msg.handover.id || restartId || "").trim() || null,
      pid: Number(msg.handover.pid) || null,
      port: Number(msg.handover.port) || port || null,
      host: String(msg.handover.host || "").trim() || null,
    };
    // THE OUTGOING SUPERVISOR GIVES THE LOG UP AS PART OF THE RESTART (row 1645). The successor's supervisor is
    // started by the restart helper and wants this lock to be its first owner; an outgoing supervisor that keeps
    // it until its own child has exited makes that successor wait, and a child that exits NOT cleanly used to
    // never give it up at all - the successor waited out its whole timeout and the handover record ended failed
    // while the board was back. Released here, the moment the panel says a replacement is on the way.
    if (!handoverInProgress && lockHeld) {
      releaseLock();
      say("out", `the panel announced a replacement (restart ${handoverRequest.id || "un-named"}) - released the log lock for its successor`);
    }
  });
  thisChild.once("spawn", () => {
    try {
      validatePaths(pidFile, outLog, errLog);
      writePid(pidFile, thisChild.pid);
      if (process.connected) process.send({ pid: thisChild.pid });
    } catch (e) { finish(e); }
  });
  thisChild.once("exit", (code, signal) => {
    const dead = thisChild.pid;
    const how = signal || `code ${code}`;
    // The helper waiting on this restart cannot read an exit code from a pid: the process that is gone says
    // nothing about how it went, so the supervisor says it while it still knows. One line, once, per exit: the
    // ladder used to repeat the exit line in its own sentence, so every death read as two.
    if (process.connected) { try { process.send({ exit: { pid: dead, code, signal } }); } catch { /* the channel belongs to whoever started this supervisor */ } }
    // A HANDOVER IS A REQUEST, NOT A CLEAN EXIT (row 1645). The panel says so twice: a record beside the pid file,
    // written before it exits and safe from the exit, and a message on this channel, which arrives first when it
    // arrives at all. Either one is enough - and it is enough however the panel went. The old rule read only a
    // CLEAN exit as a handover, so a panel that died with a code during its own restart was read as a crash: this
    // supervisor kept the log lock and respawned, the successor's supervisor waited out its timeout against a live
    // owner and the record ended "failed" while the board was back. Now the request decides, and the exit shape
    // only says what to write in the record.
    const announced = handoverRequest || requestedHandover(dead);
    if (announced && !finished) { holdHandover(dead, announced, { how: code === 0 && !signal ? "cleanly" : `with ${how}` }); return; }
    if (code === 0 && !signal) {
      return; // clean and no replacement asked for: the close handler finishes as it always has
    }
    if (!policy.enabled) { say("err", `panel ${dead} exited (${how}) - respawns are off for this supervisor`); return; }
    if (budgetLeft() <= 0) {
      say("err", `panel ${dead} exited (${how})`);
      return finish(new Error(`panel restart budget exhausted (${policy.max} respawns in ${policy.windowMs} ms) - leaving recovery to the watchdog`));
    }
    scheduleRespawn(dead, { code, signal });
  });
  thisChild.once("close", () => { childClosed = true; maybeFinishAfterClose(); });
}

// ---- the handover, held open until it is PROVED ------------------------------------------------------------
// Phase 1: the pid file must name a different process (the launcher writes it after it starts the replacement's
// supervisor). Phase 2: the port must answer within the deadline. A replacement that dies before it binds is a
// failed handover, and this supervisor - still holding the watch, though not the log file - respawns on the
// ladder, which is the recovery the five-minute watchdog tick used to be the only owner of.
// The panel's own line in the record, read at the clean exit: `requested`, written by lib/restart-controller.js
// with this panel's pid, its helper's pid and the port. Stale or another process's request is not a handover.
function requestedHandover(deadPid) {
  if (!logDir) return null;
  let rec = null;
  try { rec = readHandover(logDir); } catch { return null; }
  if (!rec || rec.state !== "requested") return null;
  if (Number(rec.pid) && Number(rec.pid) !== Number(deadPid)) return null;
  const at = Date.parse(String(rec.at || ""));
  if (!Number.isFinite(at) || Date.now() - at > 10 * 60_000) return null;
  return { id: rec.id || null, pid: Number(rec.helper) || null, port: Number(rec.port) || null, host: rec.host || null };
}

// IS A HANDOVER STILL OPEN AROUND THIS START? A record in a mid-handover state, younger than the freshness window
// the requested-handover rule already uses, written by somebody other than this supervisor. It answers one
// question - "may I roll the log?" - and nothing else, so an old `bound` or `failed` record is not a handover.
const MID_HANDOVER = new Set(["requested", "launched", "holding", "unproved"]);
function openHandover(dir) {
  let rec = null;
  try { rec = readHandover(dir); } catch { return null; }
  if (!rec || !MID_HANDOVER.has(String(rec.state || ""))) return null;
  const at = Date.parse(String(rec.at || ""));
  if (!Number.isFinite(at) || Date.now() - at > 10 * 60_000) return null;
  if (Number(rec.pid) && Number(rec.pid) === process.pid) return null;
  return rec;
}

function holdHandover(deadPid, announced = null, { how = "cleanly" } = {}) {
  if (finished || handoverInProgress) return;
  const req = announced || handoverRequest || {};
  const target = Number(req.port) || port || 0;
  handoverRequest = null;
  handoverInProgress = true;
  const started = Date.now();
  // The replacement's own supervisor is about to start and wants this lock: hold the watch, not the file. This is
  // also the release for an exit that was NOT clean - the announcement on the channel may be the only one this
  // supervisor ever got, and the successor must not wait on a lock nobody is going to need.
  releaseLock();
  say("out", `panel ${deadPid} exited ${how} after asking for a replacement - holding this supervisor until the replacement answers on ${target ? `port ${target}` : "the port it was not told about"}`);
  record({
    id: req.id || restartId,
    state: "holding",
    by: "supervisor",
    pid: null,
    helper: req.pid || null,
    port: target || null,
    reason: `panel ${deadPid} exited ${how} with a replacement on the way - the handover is held until the port answers`,
  });

  const fail = (reason, extra = {}) => {
    handoverInProgress = false;
    record({ state: "failed", by: "supervisor", reason, ...extra });
    if (!policy.enabled) return finish(new Error(`handover failed: ${reason}`));
    if (budgetLeft() <= 0) {
      return finish(new Error(`handover failed: ${reason}; panel restart budget exhausted (${policy.max} respawns in ${policy.windowMs} ms) - leaving recovery to the watchdog`));
    }
    const successor = Number(extra.pid);
    if (successor && pidAlive(successor)) {
      // It is alive and merely slow. Killing it would race its bind, and its own supervisor owns it: say so and
      // leave recovery where it already is, instead of pretending a second launch is safe.
      say("err", `handover failed: ${reason} - pid ${successor} is still alive, so its own supervisor owns the retry; this supervisor is done`);
      return finish();
    }
    say("err", `handover failed: ${reason} - respawning on the existing ladder`);
    scheduleRespawn(successor || deadPid, { label: `handover failed: ${reason} (panel ${deadPid})` });
  };

  // Phase 1: who is the replacement? The pid file is the ledger both sides already use. The grace is the
  // launcher's own flush window; past it a launcher that is alive but has produced no pid is a wedge, not a boot,
  // so phase 1 has a deadline of its own - an unbounded wait is how a held watch becomes a second silent board.
  const graceUntil = started + handoverTimingMs.graceMs;
  const watchUntil = graceUntil + handoverTimingMs.bindMs;
  const findSuccessor = (done) => {
    let current = null;
    try { current = readPid(pidFile); } catch { current = undefined; }
    if (Number(current) && Number(current) !== Number(deadPid)) return done(Number(current));
    if (Date.now() >= graceUntil) {
      const launcher = Number(req.pid);
      if (!launcher || !pidAlive(launcher)) {
        return fail(`no replacement took the pid file within ${Math.round(handoverTimingMs.graceMs / 1000)}s - the launcher${launcher ? ` (pid ${launcher})` : ""} died before it started one`);
      }
      if (Date.now() >= watchUntil) {
        return fail(`launcher ${launcher} is still alive but no replacement took the pid file within ${Math.round((watchUntil - started) / 1000)}s - the launch is wedged`);
      }
    }
    setTimeout(() => findSuccessor(done), HANDOVER_STEP_MS);
  };

  findSuccessor(async (successor) => {
    say("out", `the pid file names pid ${successor} - waiting up to ${Math.round(handoverTimingMs.bindMs / 1000)}s for it to answer on port ${target || "(none)"}`);
    if (!target) {
      handoverInProgress = false;
      record({ state: "unproved", by: "supervisor", pid: successor, reason: "no port was passed to this supervisor, so the bind could not be checked; the replacement's own supervisor owns it" });
      return finish();
    }
    const guard = await import("./port-guard.js");
    const deadline = Date.now() + handoverTimingMs.bindMs;
    let watched = successor;
    const step = async () => {
      if (finished) return;
      // A replacement's own supervisor may have revived it under a new pid: follow the ledger, never a stale pid.
      let current = null;
      try { current = readPid(pidFile); } catch { current = undefined; }
      if (Number(current) && Number(current) !== Number(deadPid) && Number(current) !== watched) {
        say("out", `the pid file now names pid ${current}, not ${watched} - following the newer replacement`);
        watched = Number(current);
      }
      if (!pidAlive(watched)) {
        return fail(`pid ${watched} exited before it bound port ${target}`, { pid: watched });
      }
      const hosts = guard.probeHosts ? guard.probeHosts("127.0.0.1") : ["127.0.0.1"];
      for (const host of hosts) {
        if (await guard.portAnswers(host, target)) {
          const ms = Date.now() - started;
          handoverInProgress = false;
          record({ state: "bound", by: "supervisor", pid: watched, port: target, reason: null, ms });
          say("out", `handover proved: pid ${watched} is serving on ${host}:${target} after ${ms}ms`);
          return finish();
        }
      }
      if (Date.now() >= deadline) {
        return fail(`pid ${watched} was alive but had not bound port ${target} after ${Math.round(handoverTimingMs.bindMs / 1000)}s`, { pid: watched });
      }
      setTimeout(() => { step().catch((e) => fail(`the handover check threw: ${String((e && e.message) || e)}`, { pid: watched })); }, HANDOVER_STEP_MS);
    };
    step().catch((e) => fail(`the handover check threw: ${String((e && e.message) || e)}`, { pid: successor }));
  });
}

async function main() {
  const dir = validatePaths(pidFile, outLog, errLog);
  logDir = dir;
  // NOTHING IS WRITTEN BEFORE THE LOCK IS ASKED FOR, and that is deliberate (row 1645). A fresh start rolls the
  // previous run's file aside, and `roll()` only moves a NON-EMPTY file - so a line written here would turn a fresh
  // start's empty-file roll into a rename that strands every other process's handle on the err log (the restart
  // helper holds one; its last line is the one that says why a replacement died). A successor that has to WAIT is
  // the one case that needs a line before it owns anything, and `takeLock`'s onWait writes exactly that line.
  await takeLock();
  // THE ROLL BELONGS TO THE OWNER (row 1645). This logger used to be built BEFORE the lock was taken, so a
  // successor that was still waiting moved the active files out from under the supervisor that held them - two
  // writers of one roll, exactly the gap this row is about. And a successor of a restart does not roll AT ALL
  // (lib/panel-log.cjs `roll: false`): the helper still has a handle on the err log, and the roll would move the
  // file out from under the line that says why a replacement died.
  const midHandover = openHandover(dir);
  log = new RotatingPanelLog(dir, { roll: !midHandover });
  waitedFor = null;
  ticker();
  // Recheck after the lock, including against a log path substituted while waiting.
  validatePaths(pidFile, outLog, errLog);
  // One line, always: an err log that does not exist cannot be read afterwards, and the incident's was empty. A
  // reader asking "what happened to the replacement" has to find the file, not an ENOENT - and this line says how
  // long the lock took, so the handover's own cost is in the record and not only in the process's memory.
  say("err", `holding the log lock after ${waitedFrom ? `${Date.now() - waitedFrom}ms` : "0ms"}${waitedFor ? ` (it was owned by ${ownerLine(waitedFor)})` : ""} - watching ${path.basename(serverPath)}${port ? ` on port ${port}` : ""} (supervisor ${process.pid})`);
  launchChild();
  // A descendant may inherit a pipe. Do not keep the old logger and its lock forever after the panel exits -
  // unless this supervisor is holding a handover, which is the one case where the panel's exit is not the end.
  process.on("disconnect", () => { if (childClosed && !handoverInProgress) finish(); });
  process.on("message", (msg) => {
    if (msg && typeof msg.log === "string") {
      try { log.write("out", msg.log); if (process.connected) process.send({ logged: true }); } catch (e) { finish(e); }
    }
  });
}

main().catch(finish);
