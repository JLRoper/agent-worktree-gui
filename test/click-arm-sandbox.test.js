// THE WARM SANDBOX HAS TO BE SOMEONE ELSE'S PANEL: its own port, its own state, and one panel only.
//
// This is the rule the 625-row click arm rests on (queue row KEY-741984): a second listener on the reader's store would
// clobber jobs, queues and rules, so the sandbox tool is tested on the three things that keep it separate, plus the
// lifecycle that makes a measurement repeatable.
//
//   1. ITS OWN PORT. The record's port is neither 7331 nor the live panel's, and the pid that answers on it is the pid
//      the record names.
//   2. ITS OWN STATE. The config the panel was booted with sits inside the sandbox, which is the one fact lib/paths.js
//      needs to keep a PANEL_CONFIG instance's state in `<dir of that config>/logs` instead of `~/.wag`. The three
//      state files it names are asserted to be under the sandbox, never under the live data directory.
//   3. ONE PANEL. A second `boot` reports the panel it found and starts nothing: two listeners on one fixture would
//      race for the same worktrees.
//
// Then `stop` ends it and names what it left: the fixture is still on disk, the record is still on disk, and nothing
// answers on the port. The live panel's pid and version are read before and after the whole lifecycle and must be the
// same pair - that is the proof the reader's board was not touched by this test.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { LIVE_PORT, liveBase, readRecord } from "../tools/click-arm-sandbox.mjs";

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "click-arm-sandbox.mjs");

const tool = (dir, ...args) =>
  run(process.execPath, [TOOL, ...args], {
    cwd: ROOT,
    env: { ...process.env, CLICK_ARM_SANDBOX: dir },
    timeout: 120_000,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });

const getJson = async (base, route) => (await fetch(`${base}${route}`, { signal: AbortSignal.timeout(8000) })).json();

function listening(port, ms = 1500) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    const done = (ok) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(ms, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}

const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
};

test("a warm sandbox boots on its own port and state, refuses a second panel, and stops clean", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-warm-sandbox-"));
  const live = liveBase();
  const liveBefore = live ? await getJson(live, "/api/diagnostics") : null;
  t.after(async () => {
    // A test that fails midway must not leave the panel listening: the stop is idempotent and the tree is removed.
    await tool(dir, "stop", "--purge").catch(() => {});
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
  });

  const booted = await tool(dir, "boot", "--projects", "1", "--rows", "2", "--threads", "1");
  assert.match(booted.stdout, /warm sandbox:/, booted.stdout);

  // ---- 1. its own port, and the pid that answers there is the record's --------------------------------------------
  const rec = readRecord(dir);
  assert.ok(rec, "the boot recorded warm-panel.json");
  assert.notEqual(rec.port, LIVE_PORT, "the sandbox must never take the live panel's port");
  if (live) assert.notEqual(rec.base, live, "the sandbox must never be the live panel's address");
  assert.equal(rec.dir, path.resolve(dir), "the record names the sandbox it booted");
  const diag = await getJson(rec.base, "/api/diagnostics");
  assert.equal(diag.pid, rec.pid, "the pid on the port is the pid the record names");
  assert.equal(diag.version, rec.version, "the version the record read at boot is the version that answers");

  // ---- 2. its own state, by the rule lib/paths.js applies to a PANEL_CONFIG instance -----------------------------
  const cfgPath = path.join(dir, "config.json");
  assert.equal(rec.configPath, cfgPath, "the panel was started with this sandbox's own config");
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  assert.equal(Number(cfg.port), rec.port, "the config's port is the port the record took");
  for (const key of ["jobsFile", "assistantFile", "projectsCacheFile"]) {
    const value = String(cfg[key] || "");
    assert.ok(value, `the config names ${key}`);
    assert.ok(path.resolve(value).toLowerCase().startsWith(path.resolve(dir).toLowerCase()), `${key} is under the sandbox, not the reader's store: ${value}`);
  }
  assert.ok(existsSync(path.join(dir, "logs")), "the panel created its state directory inside the sandbox");

  // ---- 3. one panel: a second boot reports the panel it found and starts nothing ----------------------------------
  const again = await tool(dir, "boot", "--projects", "1", "--rows", "2", "--threads", "1");
  assert.match(again.stdout, /already warm/, again.stdout);
  assert.equal(readRecord(dir).pid, rec.pid, "a second boot did not replace the panel");

  // ---- stop: ends it, names what it left, and the port really closes ---------------------------------------------
  const stopped = await tool(dir, "stop");
  assert.match(stopped.stdout, /stopped: pid/, stopped.stdout);
  assert.match(stopped.stdout, /left on disk/, stopped.stdout);
  assert.equal(await listening(rec.port), false, "the sandbox's port is closed after stop");
  assert.equal(pidAlive(rec.pid), false, "the sandbox's pid is gone after stop");
  assert.ok(existsSync(path.join(dir, "repos")), "the fixture is kept, and the stop said so");
  assert.ok(existsSync(path.join(dir, "warm-panel.json")), "the record is kept so the next boot can read it");

  // ---- the reader's panel, unchanged ----------------------------------------------------------------------------
  if (live && liveBefore) {
    const liveAfter = await getJson(live, "/api/diagnostics");
    assert.equal(liveAfter.pid, liveBefore.pid, "the live panel's pid is unchanged by the whole lifecycle");
    assert.equal(liveAfter.version, liveBefore.version, "the live panel's version is unchanged by the whole lifecycle");
  }
});
