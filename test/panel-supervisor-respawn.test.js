import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import panelLog from "../lib/panel-log.cjs";

const { launchSupervisor } = panelLog;
const paths = (dir) => ["server.pid", "server.out.log", "server.err.log"].map((name) => path.join(dir, name));
// Ask the OS for a port that is free right now, then let go of it: a handover proof needs a port nobody else holds.
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});
// A pid that ran and exited: the launcher of a bounce that died, as the incident had one.
const gonePid = async () => {
  const child = spawn(process.execPath, ["-e", "0"], { windowsHide: true, stdio: "ignore" });
  await new Promise((resolve) => child.once("exit", resolve));
  return child.pid;
};
const recordIn = (dir) => JSON.parse(readFileSync(path.join(dir, "restart-handover.json"), "utf8"));
const temp = (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "panel-respawn-test-"));
  t.after(async () => {
    for (let attempt = 0; ; attempt++) {
      try { rmSync(dir, { recursive: true, force: true }); return; }
      catch (e) {
        if (attempt >= 50 || !["EPERM", "EBUSY", "ENOTEMPTY"].includes(e.code)) throw e;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  });
  return dir;
};
async function waitFor(predicate, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting for the supervisor");
}
const gone = (pid) => { try { process.kill(pid, 0); return false; } catch (e) { if (e.code === "ESRCH") return true; throw e; } };
const countOf = (text, needle) => text.split(needle).length - 1;
function envOverrides(t, env) {
  const prev = {};
  for (const [key, value] of Object.entries(env)) { prev[key] = process.env[key]; process.env[key] = value; }
  t.after(() => {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}
async function launch(t, dir, script) {
  const [pidFile, out, err] = paths(dir);
  const { supervisor, pid } = await launchSupervisor(script, pidFile, out, err);
  const exit = new Promise((resolve) => supervisor.once("exit", resolve));
  t.after(() => { try { supervisor.disconnect(); } catch {} try { process.kill(pid); } catch {} try { process.kill(supervisor.pid); } catch {} });
  supervisor.disconnect();
  return { supervisor, pid, exit, pidFile, out, err };
}

test("an abnormal child exit is respawned until the child exits cleanly", { timeout: 30000 }, async (t) => {
  envOverrides(t, { PANEL_SUPERVISOR_RESPAWN_DELAYS_MS: "20,20,20", PANEL_SUPERVISOR_RESPAWN_MAX: "5" });
  const dir = temp(t);
  const counter = path.join(dir, "count");
  const script = path.join(dir, "fake-server.cjs");
  writeFileSync(script, `const fs = require("node:fs");
const counter = ${JSON.stringify(counter)};
let n = 0; try { n = Number(fs.readFileSync(counter, "utf8")) || 0; } catch {}
n += 1; fs.writeFileSync(counter, String(n));
if (n < 3) process.exit(7);
process.exit(0);`);
  const { supervisor, exit, err } = await launch(t, dir, script);
  assert.equal(await exit, 0);
  assert.equal(readFileSync(counter, "utf8"), "3");
  await waitFor(() => gone(supervisor.pid));
  const errText = readFileSync(err, "utf8");
  assert.equal(countOf(errText, "exited (code 7)"), 2);
  assert.match(errText, /respawning in 20ms \(attempt 1\)/);
  assert.match(errText, /respawning in 20ms \(attempt 2\)/);
});

test("a respawn budget that runs out leaves recovery to the watchdog", { timeout: 30000 }, async (t) => {
  envOverrides(t, { PANEL_SUPERVISOR_RESPAWN_DELAYS_MS: "20,20", PANEL_SUPERVISOR_RESPAWN_MAX: "2" });
  const dir = temp(t);
  const script = path.join(dir, "fake-server.cjs");
  writeFileSync(script, "process.exit(7);");
  const { supervisor, exit, err } = await launch(t, dir, script);
  assert.equal(await exit, 1);
  await waitFor(() => gone(supervisor.pid));
  const errText = readFileSync(err, "utf8");
  assert.equal(countOf(errText, "exited (code 7)"), 3);
  assert.match(errText, /respawning in 20ms \(attempt 2\)/);
  assert.match(errText, /panel restart budget exhausted \(2 respawns in 600000 ms\)/);
});

test("a clean child exit is never respawned", { timeout: 30000 }, async (t) => {
  envOverrides(t, { PANEL_SUPERVISOR_RESPAWN_DELAYS_MS: "20,20", PANEL_SUPERVISOR_RESPAWN_MAX: "5" });
  const dir = temp(t);
  const script = path.join(dir, "fake-server.cjs");
  writeFileSync(script, `require("node:fs").writeSync(1, "served\\n"); process.exit(0);`);
  const { supervisor, exit, err, out } = await launch(t, dir, script);
  assert.equal(await exit, 0);
  await waitFor(() => gone(supervisor.pid));
  assert.match(readFileSync(out, "utf8"), /served/);
  const errText = readFileSync(err, "utf8");
  assert.equal(countOf(errText, "exited ("), 0);
  assert.equal(countOf(errText, "respawning"), 0);
});

test("a replacement that took the pid file stops the respawn", { timeout: 30000 }, async (t) => {
  envOverrides(t, { PANEL_SUPERVISOR_RESPAWN_DELAYS_MS: "20,20", PANEL_SUPERVISOR_RESPAWN_MAX: "5" });
  const dir = temp(t);
  const [pidFile] = paths(dir);
  const counter = path.join(dir, "launches");
  const script = path.join(dir, "fake-server.cjs");
  writeFileSync(script, `const fs = require("node:fs");
const counter = ${JSON.stringify(counter)};
let n = 0; try { n = Number(fs.readFileSync(counter, "utf8")) || 0; } catch {}
n += 1; fs.writeFileSync(counter, String(n));
fs.writeFileSync(${JSON.stringify(pidFile)}, "999999");
process.exit(7);`);
  const { supervisor, exit, err } = await launch(t, dir, script);
  assert.equal(await exit, 0);
  await waitFor(() => gone(supervisor.pid));
  const errText = readFileSync(err, "utf8");
  assert.equal(countOf(errText, "exited (code 7)"), 1, "one line for the death, not two - the ladder does not repeat it");
  assert.match(errText, /pid file names 999999, not the dead panel/);
  // The ladder announces a plan and the pid-file guard is what decides: no second child may run because of it.
  assert.equal(readFileSync(counter, "utf8"), "1");
});

// ---- the handover: a clean exit that is NOT the end of the watch ----------------------------------------
// On 2026-12-16 a queued restart handed the board to a replacement that died before it bound the port. The panel
// exited 0, the supervisor read that as a human stop and left, the replacement was orphaned, and recovery waited
// on the five-minute watchdog. These four cases are that timeline, each cut at a different point:
//
//   * the panel announces a replacement and it ANSWERS - the watch is held, the bind is the proof, and the record
//     says bound with the pid that answered;
//   * the launcher dies and no pid ever takes the file - the record says failed, names the dead launcher, and the
//     existing respawn ladder starts a panel instead of leaving the board to the watchdog;
//   * a successor is alive and never binds - it is named and left to its own supervisor, never raced with a
//     second launch;
//   * the same failure with the budget spent - recovery goes back to the watchdog, out loud.

test("a clean exit that announced a handover is held until the successor answers, and the record says bound", { timeout: 30000 }, async (t) => {
  envOverrides(t, { PANEL_SUPERVISOR_HANDOVER_GRACE_MS: "5000", HERMES_PANEL_RESTART_BIND_MS: "8000" });
  const dir = temp(t);
  const [pidFile, out] = paths(dir);
  const port = await freePort();
  const script = path.join(dir, "fake-server.cjs");
  // A panel that starts its successor (a real listener), names it in the pid file, announces the handover on the
  // IPC channel and only then exits 0 - the shape lib/restart-controller.js now produces.
  writeFileSync(script, `const fs = require("node:fs");
const { spawn } = require("node:child_process");
// Detached, because the successor of a real bounce is launched detached and must outlive the launcher: a
// plain child of a process that exits at once is taken down with it on this host.
const listener = spawn(process.execPath, ["-e", "require('node:http').createServer((q,s)=>s.end('ok')).listen(${port}, '127.0.0.1')"], { stdio: "ignore", detached: true, windowsHide: true });
listener.unref();
fs.writeFileSync(${JSON.stringify(pidFile)}, String(listener.pid));
process.send({ handover: { id: "handover-bound", pid: ${process.pid}, port: ${port} } }, () => process.exit(0));`);
  const { supervisor, exit } = await launch(t, dir, script);
  let successor = 0;
  try {
    assert.equal(await exit, 0, "the old supervisor stops cleanly once the replacement answers");
    await waitFor(() => gone(supervisor.pid));
    successor = Number(readFileSync(pidFile, "utf8").trim()) || 0;
    const rec = recordIn(dir);
    assert.equal(rec.state, "bound", "the record says the handover was proved, not merely launched");
    assert.equal(rec.pid, successor, "and names the pid that answered");
    assert.equal(rec.port, port);
    assert.ok(rec.history.some((h) => h.state === "holding"), "the history shows the watch being held first");
    const outText = readFileSync(out, "utf8");
    assert.match(outText, /exited cleanly after asking for a replacement/);
    assert.match(outText, /handover proved: pid \d+ is serving on 127\.0\.0\.1:\d+ after \d+ms/);
  } finally {
    if (successor) { try { process.kill(successor); } catch { /* already gone */ } }
  }
});

test("a handover whose launcher dies and takes no pid file is failed, named, and respawned", { timeout: 30000 }, async (t) => {
  // The incident, exactly: the panel exits 0 into a launcher that dies before any replacement exists. The grace is
  // short here so the case is a test, not a wait.
  envOverrides(t, {
    PANEL_SUPERVISOR_RESPAWN_DELAYS_MS: "20,20",
    PANEL_SUPERVISOR_RESPAWN_MAX: "5",
    PANEL_SUPERVISOR_HANDOVER_GRACE_MS: "300",
    HERMES_PANEL_RESTART_BIND_MS: "800",
  });
  const dir = temp(t);
  const [, , err] = paths(dir);
  const counter = path.join(dir, "launches");
  const dead = await gonePid();
  const port = await freePort();
  const script = path.join(dir, "fake-server.cjs");
  writeFileSync(script, `const fs = require("node:fs");
const counter = ${JSON.stringify(counter)};
let n = 0; try { n = Number(fs.readFileSync(counter, "utf8")) || 0; } catch {}
n += 1; fs.writeFileSync(counter, String(n));
if (n > 1) process.exit(0);
process.send({ handover: { id: "handover-orphan", pid: ${dead}, port: ${port} } }, () => process.exit(0));`);
  const { supervisor, exit } = await launch(t, dir, script);
  assert.equal(await exit, 0);
  await waitFor(() => gone(supervisor.pid));
  assert.equal(readFileSync(counter, "utf8"), "2", "the orphaned successor was respawned, not left for the five-minute watchdog");
  const rec = recordIn(dir);
  assert.equal(rec.state, "failed");
  assert.match(rec.reason, /no replacement took the pid file/);
  assert.match(rec.reason, new RegExp(`the launcher \\(pid ${dead}\\) died`), "the record names the launcher that died");
  assert.match(readFileSync(err, "utf8"), /handover failed: no replacement took the pid file[\s\S]*respawning in 20ms/);
});

test("a successor that is alive but never binds fails at the deadline, and is named rather than raced", { timeout: 30000 }, async (t) => {
  envOverrides(t, { PANEL_SUPERVISOR_HANDOVER_GRACE_MS: "5000", HERMES_PANEL_RESTART_BIND_MS: "1200" });
  const dir = temp(t);
  const [pidFile, , err] = paths(dir);
  const port = await freePort();
  const script = path.join(dir, "fake-server.cjs");
  writeFileSync(script, `const fs = require("node:fs");
const { spawn } = require("node:child_process");
const slow = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore", detached: true, windowsHide: true });
slow.unref();
fs.writeFileSync(${JSON.stringify(pidFile)}, String(slow.pid));
process.send({ handover: { id: "handover-slow", pid: ${process.pid}, port: ${port} } }, () => process.exit(0));`);
  const { supervisor, exit } = await launch(t, dir, script);
  let slow = 0;
  try {
    assert.equal(await exit, 0);
    await waitFor(() => gone(supervisor.pid));
    slow = Number(readFileSync(pidFile, "utf8").trim()) || 0;
    const rec = recordIn(dir);
    assert.equal(rec.state, "failed");
    assert.match(rec.reason, new RegExp(`pid ${slow} was alive but had not bound port ${port} after 1s`));
    assert.match(readFileSync(err, "utf8"), new RegExp(`pid ${slow} is still alive, so its own supervisor owns the retry`), "and it is never raced with a second launch");
    assert.equal(gone(slow), false, "the successor was not killed to make the record true");
  } finally {
    if (slow) { try { process.kill(slow); } catch { /* already gone */ } }
  }
});

test("a handover that fails with the budget spent hands recovery back to the watchdog, out loud", { timeout: 30000 }, async (t) => {
  envOverrides(t, {
    PANEL_SUPERVISOR_RESPAWN_DELAYS_MS: "20,20",
    PANEL_SUPERVISOR_RESPAWN_MAX: "0",
    PANEL_SUPERVISOR_HANDOVER_GRACE_MS: "300",
    HERMES_PANEL_RESTART_BIND_MS: "800",
  });
  const dir = temp(t);
  const [, , err] = paths(dir);
  const dead = await gonePid();
  const port = await freePort();
  const script = path.join(dir, "fake-server.cjs");
  writeFileSync(script, `process.send({ handover: { id: "handover-budget", pid: ${dead}, port: ${port} } }, () => process.exit(0));`);
  const { supervisor, exit } = await launch(t, dir, script);
  assert.equal(await exit, 1, "the supervisor leaves with a failure, not a silent success");
  await waitFor(() => gone(supervisor.pid));
  const errText = readFileSync(err, "utf8");
  assert.match(errText, /handover failed: no replacement took the pid file/);
  assert.match(errText, /panel restart budget exhausted \(0 respawns in 600000 ms\) - leaving recovery to the watchdog/);
  assert.equal(recordIn(dir).state, "failed");
});
