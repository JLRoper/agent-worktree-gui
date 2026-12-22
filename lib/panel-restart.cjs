// The detached helper a panel restart leaves behind.
//
// The panel cannot spawn its own replacement and then exit: the replacement would try to bind the port the
// outgoing process is still holding, and the restart would leave the board down. So the panel starts THIS
// process detached instead, and it makes the port bindable before it launches server.js:
//
//   1. the outgoing panel is given a SHORT flush window, and only when it ASKED to exit (the `graceful` word in
//      argv, which the panel passes because it calls its own shutdown right after spawning this helper). Sessions
//      live in the Hermes gateway and re-attach to the replacement, so the wait protects nothing but the panel's
//      own JSON stores: 2 s by default, not 20. A pid nobody asked to exit is not waited for at all - the port is
//      taken at once, which is what the measured bounce at 04:30:43Z needed (20 s of blind waiting, then a kill);
//   2. it stops any OTHER process still LISTENING on the port that reads as this panel (a stray `server.js` from
//      an earlier bounce). A holder that does not read as a panel is named in the log and left alone
//      (lib/port-holder.js has the rule, and lib/port-guard.js the incident). Who is listening is a question the
//      OS answers by running `netstat`, and that read costs seconds on this host: one that did not come back is
//      asked again rather than read as "nobody is listening" (row 1436);
//   3. it launches server.js, writes its pid into the pid file, and waits for the port to answer AS THE PID IT
//      LAUNCHED - logging either "serving on port N" or the failure by name, because a replacement that died on
//      EADDRINUSE used to leave no line anywhere in the panel's log at all. An answer alone is not the verdict: a
//      stranger's listener answers a probe exactly as a replacement does, so the listener pid netstat names is
//      matched against the child's own (row 1433). A stranger still holding the port at the deadline is named.
//   4. DID IT ANSWER? "Launched" is not a listener (2026-12-16: pid 57804 launched, never bound, and left an
//      empty err log because this helper's own stdio was `ignore`). The wait is a BIND CHECK with a deadline,
//      it stops the moment the replacement is gone instead of waiting the deadline out, and its verdict - with
//      the exit code when one was reported and the tail of the err log when one was not - goes into the handover
//      record (lib/panel-handover.cjs) and into the err log itself.
//
//   node lib/panel-restart.cjs <server.js> <server.pid> <out.log> <err.log> <parentPid> [port] [host] [graceful]
//
// A supervisor captures the replacement's pipes and writes the actual panel pid into the usual pid file.
// The panel passes the restart's id in PANEL_RESTART_ID, so the record can name the bounce it belongs to.
"use strict";
// The helper's own clock: from this script starting to the outgoing pid being gone. It is what the restart test
// asserts on, because it does not charge the path for node's own boot - seconds on a loaded box, and nothing the
// helper can influence.
const startedAt = Date.now();
const fs = require("node:fs");
const path = require("node:path");
const { launchSupervisor, validatePaths, acquire, RotatingPanelLog } = require("./panel-log.cjs");
const { createExitBook } = require("./exit-notice.cjs");
const { writeHandover, tailOf } = require("./panel-handover.cjs");

const [serverPath, pidFile, outLog, errLog, parentPidArg, portArg, hostArg, gracefulArg] = process.argv.slice(2);
const parentPid = Number(parentPidArg) || 0;
const port = Number(portArg || process.env.PANEL_PORT) || 0;
const host = String(hostArg || process.env.PANEL_HOST || "127.0.0.1");
const restartId = String(process.env.PANEL_RESTART_ID || "").trim() || null;
// Did the outgoing panel ASK to exit? Only lib/restart.js says yes, and only because it calls `shutdown` right
// after spawning this helper. Anything else that starts a helper - a hand run, a supervisor, a stray - takes the
// port at once, because a pid nobody asked to leave is not one to sit waiting on.
const graceful = /^(1|true|yes|graceful|shutdown)$/i.test(String(gracefulArg ?? "").trim());
// The flush window a graceful shutdown gets: the panel closes its listener and exits (its own ceiling in
// server.js `shutdown` is 2 s), and what the next boot still needs is the JSON stores, not the socket. Also the
// window the port guard gets to see a dying socket let go, and env-overridable for a machine that needs more.
const flushMs = Number(process.env.HERMES_PANEL_RESTART_WAIT_MS) || 2_000;
const bindMaxMs = Number(process.env.HERMES_PANEL_RESTART_BIND_MS) || 20_000;
const bindStepMs = 200;
// THE EXIT NOTICE IS A CONDITION, NOT A DELAY (row 1424). A pid that `pidAlive` reports as gone and the exit code
// the supervisor sends are two clocks: ours reads the OS, the code is a message that crosses an IPC channel and a
// loaded machine delivers it after the pid is already gone. The dead verdict used to be written on the first clock
// alone, so a replacement that died at once produced a record with no code - one run in eight at the suite's
// concurrency, zero alone. `lib/exit-notice.cjs` is the book the verdict waits on, and this ceiling bounds a
// channel that is alive and silent; the wait itself ends the moment the notice arrives.
const exitNoticeMs = Number(process.env.HERMES_PANEL_RESTART_EXIT_MS) || 4_000;

// This helper's lines go to STDERR, and the panel gives this process a file handle on the err log when it spawns
// it (lib/restart-controller.js). That is the whole point of the change: a helper that dies - a crash, a bad
// module, a kill - leaves node's own traceback in the same file as its own notes, instead of writing to a pipe
// nobody holds. `stdio: "ignore"` is what made the incident's err log empty.
const notes = [];
const say = (text) => {
  const line = `${new Date().toISOString().slice(11, 19)} panel-restart: ${text}\n`;
  notes.push(line);
  try {
    process.stderr.write(line);
  } catch {
    /* no console, and no file behind it */
  }
};

// Did our stderr land in a real file? If it did, every line is already in the err log and there is nothing left
// for `done()` to persist (a hand run, where stderr is a console, still needs the old path).
const stderrIsFile = (() => {
  try {
    return fs.fstatSync(2).isFile();
  } catch {
    return false;
  }
})();

let logDir = null;
const dirOf = () => logDir || path.dirname(path.resolve(pidFile));
const record = (patch) => {
  try {
    return writeHandover(dirOf(), { id: restartId, port: port || null, by: "helper", ...patch });
  } catch {
    return null;
  }
};

let supervisor;
// The book the dead verdict waits on: notices recorded by the launch's listener, the channel's close, and the
// wait itself (lib/exit-notice.cjs).
const exits = createExitBook({ ceilingMs: exitNoticeMs });
const noteExit = (exit) => exits.notice(exit);
const closeChannel = () => exits.close();
async function done(code) {
  let persisted = stderrIsFile;
  if (!persisted && supervisor?.connected) {
    persisted = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 3000);
      supervisor.once("message", (msg) => { clearTimeout(timer); resolve(Boolean(msg?.logged)); });
      supervisor.send({ log: notes.join("") }, (e) => { if (e) { clearTimeout(timer); resolve(false); } });
    });
    if (supervisor.connected) supervisor.disconnect();
  }
  if (!persisted) {
    try {
      const dir = validatePaths(pidFile, outLog, errLog);
      const release = await acquire(dir);
      try { new RotatingPanelLog(dir).write("err", notes.join("")); } finally { release(); }
    } catch (e) {
      try { process.stderr.write(`panel-restart: could not persist diagnostics: ${e.message}\n`); } catch { /* no console */ }
    }
  }
  process.exit(code);
}

// Poll until the replacement answers on the port AS ITSELF, or until it is gone. Both outcomes are facts about the
// handover, and the one thing the old code could not tell apart was "still booting" from "died a second after the
// launch". A port that answers is also no evidence of WHO answers it (row 1433): a stranger's listener answers a
// probe exactly as a replacement does, so the verdict asks the OS which pid holds the port and only the pid this
// helper spawned makes the handover bound. A stranger still holding it at the deadline is named in the verdict,
// because "the child never bound" and "the port is somebody else's" are the two facts a reader needs apart.
async function waitForBind({ alive, answers, listens, hosts, timeoutMs, stepMs = bindStepMs, pid }) {
  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  let strangers = [];
  for (;;) {
    if (!alive(pid)) return { kind: "dead" };
    for (const h of hosts || [host]) {
      if (!(await answers(h, port))) continue;
      let holders = [];
      try {
        holders = (await listens(h)) || [];
      } catch {
        // The OS refused to name the listener: that is not evidence the replacement took the port, so the wait
        // continues rather than calling a handover bound on an answer it cannot attribute.
        holders = [];
      }
      if (holders.includes(Number(pid))) return { kind: "bound", host: h };
      strangers = holders.filter((p) => Number(p) !== Number(pid));
    }
    if (Date.now() >= deadline) return { kind: "timeout", alive: alive(pid), strangers };
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

// ROW 1436: A READ THAT DID NOT COME BACK IS NOT "NOBODY IS LISTENING".
// The release step below learns who holds the port from `netstat -ano`, a subprocess that walks the whole TCP
// table: 2.1 s on this host when it is idle, and 0.5 s to 16.2 s under a saturated one (16 reads measured on
// 2026-12-22, one of them killed by `run`'s own 15 s bound and returning nothing). `lib/port-holder.js`
// `listeningBindings` drops the command's error, so a read that did not finish and a port with no listener reach
// releasePort as the same empty list - and the release then reports "answered on 127.0.0.1 but no process reports
// as LISTENING ... left alone" while a stray `server.js` is serving there. That is the file's 6-way red: the
// helper starts the replacement into a port it never freed.
//
// So the reads the release asks through are PATIENT: a tool that did not come back is a question that was not
// answered, and it is asked again. Two facts come out of it and both are logged - how many questions were asked,
// and how many went unanswered - because "nobody is listening" may only be said by a read that answered.
function patientReads(run) {
  const seen = { asked: 0, unanswered: 0 };
  const exec = async (bin, args, opts = {}) => {
    seen.asked += 1;
    const first = await run(bin, args, opts);
    if (first.ok) return first;
    // One more ask, at once, with the same bound: the first was a tool that did not finish (a spawn under load, a
    // table that took longer than its own 15 s), not a fact about the port.
    seen.unanswered += 1;
    seen.asked += 1;
    return run(bin, args, opts);
  };
  return { exec, seen };
}

// The release step, as one testable unit: the read above, and the release's own rule kept where it lives
// (lib/port-holder.js `releasePort`, `panelEvidence`, `stopPid`). Only the reads are ours to change here.
async function releaseForReplacement({ holder, port, host, serverPath, waitMs, onLog }) {
  const reads = patientReads(holder.run);
  const released = await holder.releasePort({ port, host, serverPath, waitMs, tree: false, onLog, exec: reads.exec });
  return { released, reads: reads.seen };
}

async function main() {
  // The module that asks who holds the port is ESM, like the rest of lib/: this helper is CommonJS because it is
  // spawned as a plain script, so it loads the rule rather than restating it.
  const holder = await import("./port-holder.js");
  const guard = await import("./port-guard.js");
  logDir = path.dirname(path.resolve(pidFile));

  // Is the pid that spawned this helper the thing holding the port? netstat answers that in milliseconds, and a
  // pid LISTENING on this panel's port is this panel - the cheap evidence comes first, because asking powershell
  // what a pid is can cost seconds and this helper is on the clock.
  const parentHoldsPort = async () => {
    if (!port || !holder.pidAlive(parentPid)) return false;
    return (await holder.listeningPids(port)).includes(Number(parentPid));
  };

  // ---- 1. the panel that asked for the bounce ------------------------------------------------------------
  if (parentPid) {
    if (!graceful) {
      // Nobody asked this pid to exit, so there is nothing to flush. The wait here used to run the full window
      // anyway: 20 s blind, protecting only stores the replacement re-reads as it boots. Take the port instead.
      const listening = await parentHoldsPort();
      if (listening) {
        // ONE pid, never the tree (`tree: false`): this helper is a child of that panel, and a /T kill
        // would take the helper - and the replacement launch - down with it (lib/port-holder.js has the rule).
        const out = await holder.stopPid(parentPid, { tree: false });
        say(out.ok
          ? `pid ${parentPid} held port ${port} and no graceful shutdown was asked for - took the port at once (${out.how}, ${Date.now() - startedAt}ms)`
          : `pid ${parentPid} held port ${port} and no graceful shutdown was asked for, and it could NOT be stopped (${out.how})`);
      } else if (holder.pidAlive(parentPid)) {
        say(`pid ${parentPid} is still running and no graceful shutdown was asked for - not waiting for it; the port guard below decides what holds port ${port}`);
      }
    } else {
      const gone = await holder.waitForPidGone(parentPid, { timeoutMs: flushMs, stepMs: 100 });
      if (!gone) {
        // The flush window is spent. Whether it holds the port is a fresh question: a panel that closed its
        // listener and then wedged in a store write is still gone from the port, and that is cheap to see.
        const listening = await parentHoldsPort();
        const seen = listening ? { command: "", image: "" } : await holder.processInfo(parentPid);
        const why = listening ? `server.js (it holds port ${port})` : holder.panelEvidence({ ...seen, serverPath });
        if (why) {
          const out = await holder.stopPid(parentPid, { tree: false });
          say(out.ok
            ? `the outgoing panel (pid ${parentPid}) was still running ${Math.round(flushMs / 1000)}s after the restart was asked for - stopped it (${out.how})`
            : `the outgoing panel (pid ${parentPid}) was still running after ${Math.round(flushMs / 1000)}s and could NOT be stopped (${out.how})`);
        } else {
          say(`pid ${parentPid} is still running but does not read as a panel (${seen.image || "no command line to read"}) - not killing it`);
        }
      }
    }
  }

  // ---- 2. anything else on the port ----------------------------------------------------------------------
  if (port) {
    // The same short window, and one pid per stop: this helper is a child of the outgoing panel, so a tree kill
    // here can take the helper (and the launch it has not done yet) with it. The reads are patient (row 1436):
    // a `netstat` that did not finish is asked again, and the log below says how many unanswered asks there were.
    const { released, reads } = await releaseForReplacement({ holder, port, host, serverPath, waitMs: flushMs, onLog: say });
    if (!released.freed) {
      say(reads.unanswered
        ? `port ${port} is still not free, and ${reads.unanswered} of ${reads.asked} reads of the OS listener table did not answer - starting anyway; a boot that cannot bind names the holder in its refusal`
        : `port ${port} is still not free - starting anyway; a boot that cannot bind names the holder in its refusal`);
    }
  }

  // ---- 3. the replacement ---------------------------------------------------------------------------------
  let launched;
  try {
    launched = await launchSupervisor(serverPath, pidFile, outLog, errLog, { port, restartId, onExit: noteExit });
  } catch (e) {
    const why = `the replacement's supervisor did not start: ${String((e && e.message) || e)}`;
    record({ state: "failed", by: "helper", pid: null, reason: why, stderr: tailOf(errLog) });
    say(why);
    return done(1);
  }
  supervisor = launched.supervisor;
  supervisor.once("exit", closeChannel);
  supervisor.once("disconnect", closeChannel);
  const child = { pid: launched.pid };
  // The supervisor reports the replacement's exit with its code, because the exit code is the one fact this
  // helper cannot read from a pid: a process that is gone says nothing about how it went. The notice is
  // delivered to `noteExit` by the launch's own listener (lib/panel-log.cjs), so it cannot be dropped between
  // the resolve above and this line.
  say(`launched ${serverPath} as pid ${child.pid}${port ? ` for port ${port}` : ""}`);
  record({ state: "launched", by: "helper", pid: child.pid, helper: process.pid, port: port || null, reason: null });

  // ---- 4. did it take the port? ---------------------------------------------------------------------------
  if (!port) return done(0);
  const hosts = guard.probeHosts ? guard.probeHosts(host) : [host];
  const waited = await waitForBind({
    pid: child.pid,
    hosts,
    timeoutMs: bindMaxMs,
    alive: holder.pidAlive,
    answers: (h, p) => guard.portAnswers(h, p),
    // WHO answers, not just that something does: the pids the OS names as LISTENING on this port, filtered to the
    // address the probe reached, so the only verdict that calls the handover bound is the child's own pid (row 1433).
    listens: (h) => holder.listeningPids(port, { host: h }),
  });
  if (waited.kind === "bound") {
    say(`pid ${child.pid} is serving on ${waited.host}:${port} (${Date.now() - startedAt}ms from the helper's start)`);
    record({ state: "bound", by: "helper", pid: child.pid, port, host: waited.host, reason: null, ms: Date.now() - startedAt });
    return done(0);
  }
  // THE DEAD VERDICT WAITS FOR THE SUPERVISOR'S NOTICE (row 1424). `pidAlive` is this helper's clock and the
  // exit code is the supervisor's message: when both are read, the pid is regularly gone a moment before the
  // notice that says how it went. Waiting on the notice (not on a delay) is what keeps the code in the record.
  const notice = waited.kind === "dead" ? await exits.waitFor(child.pid) : exits.seen(child.pid);
  const code = notice && Number.isFinite(Number(notice.code)) ? Number(notice.code) : null;
  const signal = notice && notice.signal ? String(notice.signal) : null;
  const how = code === null && !signal ? "exited" : `exited (${signal || `code ${code}`})`;
  if (waited.kind === "dead") {
    const why = `pid ${child.pid} ${how} before it bound port ${port} - the previous listener is still serving; see ${errLog}`;
    record({ state: "failed", by: "helper", pid: child.pid, code, signal, port, reason: why, stderr: tailOf(errLog) });
    say(why);
    if (code === null && !signal) say("the replacement's exit code was not reported by its supervisor - the tail of the err log above is the evidence there is");
    return done(1);
  }
  const slow = `pid ${child.pid} is still starting after ${Math.round(bindMaxMs / 1000)}s and has not bound port ${port} yet`;
  // WHO answers the port instead is the fact that separates a slow boot from a stranger's listener (row 1433): the
  // old verdict could not tell them apart, and called a handover bound on the stranger's answer.
  const held = waited.strangers && waited.strangers.length
    ? ` - port ${port} is answered by pid ${waited.strangers.join(", ")}, not by pid ${child.pid}`
    : "";
  record({ state: "failed", by: "helper", pid: child.pid, port, reason: `${slow}${held} - it is alive, so its own supervisor owns the retry`, stderr: tailOf(errLog) });
  say(`${slow}${held}`);
  return done(0);
}

// ROW 1436: the two rules above are exported for their own proof - a case driven end to end cannot make `netstat`
// time out on cue, so the reads are driven with a stub that does. Only the entry point starts a handover: an
// import of this file (a test) runs nothing, and it still writes no line to the panel's err log.
module.exports = { patientReads, releaseForReplacement };

if (require.main === module) {
  main().catch((e) => {
    const why = `failed: ${String((e && e.message) || e)}`;
    try { record({ state: "failed", by: "helper", reason: why, stderr: tailOf(errLog) }); } catch { /* best effort */ }
    say(why);
    done(1);
  });
}
