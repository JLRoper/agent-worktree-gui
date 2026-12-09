import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import panelLog from "../lib/panel-log.cjs";

const { launchSupervisor } = panelLog;
const paths = (dir) => ["server.pid", "server.out.log", "server.err.log"].map((name) => path.join(dir, name));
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
  const script = path.join(dir, "fake-server.cjs");
  writeFileSync(script, `const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(pidFile)}, "999999");
process.exit(7);`);
  const { supervisor, exit, err } = await launch(t, dir, script);
  assert.equal(await exit, 0);
  await waitFor(() => gone(supervisor.pid));
  const errText = readFileSync(err, "utf8");
  assert.equal(countOf(errText, "exited (code 7)"), 1);
  assert.match(errText, /pid file names 999999, not the dead panel/);
  assert.equal(countOf(errText, "respawning in"), 0);
});