// test/panel-watchdog.test.js - a panel check must prove a TICK, not a listening socket (row 1571).
//
// The finding this pins is row 1569's: panel-watchdog.ps1 asked Get-NetTCPConnection for a
// LISTENING socket and exited 0, so 58 five-minute passes looked at a panel whose loop had been
// held for 4h 40m 55s and every one of them logged nothing. A socket proves a process exists.
// The check under test reads the loop-lag sampler's `samples` counter from /api/diagnostics
// twice and fails when it has not moved, so four fixtures cover the shapes that matter:
//
//   moving  the counter advances on a timer                        -> exit 0, PASS
//   silent  a socket that accepts and never answers                -> exit 1 inside the timeout
//   frozen  a normal answer whose sampler counter never moves       -> exit 1, STALE
//   stopped a normal answer with loopLag.running false             -> exit 1, NOT-RUNNING
//
// Each run passes -LogFile under this test's temp directory; nothing here writes ~/.wag.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const SCRIPT = path.join(import.meta.dirname, "..", "tools", "panel-watchdog.ps1");
const TEMP = await mkdtemp(path.join(os.tmpdir(), "wtgui-panel-watchdog-"));

after(async () => {
  await rm(TEMP, { recursive: true, force: true });
});

// Skip the whole file where pwsh is not installed: this is a Windows check, and a test that
// cannot start its subject must say so rather than pass by doing nothing.
function pwshProblem() {
  try {
    const run = spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "exit 0"], {
      windowsHide: true,
      timeout: 15_000,
    });
    if (run.error) return `pwsh could not start: ${run.error.message}`;
    if (run.status !== 0) return `pwsh exited ${run.status}`;
    return false;
  } catch (error) {
    return String((error && error.message) || error);
  }
}
const PWSH_PROBLEM = pwshProblem();

function listening(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function runCheck(port, name) {
  return new Promise((resolve) => {
    const child = spawn(
      "pwsh",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        SCRIPT,
        "-BaseUri",
        `http://127.0.0.1:${port}`,
        "-TickWindowSeconds",
        "2",
        "-MinTicks",
        "2",
        "-RequestTimeoutSeconds",
        "2",
        "-LogFile",
        path.join(TEMP, `${name}.log`),
      ],
      { windowsHide: true },
    );
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("error", (error) => resolve({ code: null, out: `${out}\n${error.message}` }));
    child.on("close", (code) => resolve({ code, out }));
  });
}

// One diagnostics answer, with the fields the check reads. `samples` is a function so a fixture
// can either move its counter or freeze it.
function diagnostics({ samples, running = true, pid = 9001 }) {
  return JSON.stringify({
    ok: true,
    pid,
    version: "fixture",
    uptimeSeconds: 1,
    activity: "idle",
    loopLag: { sampleMs: 250, running, samples },
  });
}

async function withHttp(handler, run) {
  const server = http.createServer(handler);
  const port = await listening(server);
  try {
    return await run(port);
  } finally {
    server.close();
  }
}

test("a panel whose tick moves passes", { skip: PWSH_PROBLEM }, async () => {
  let samples = 1000;
  const timer = setInterval(() => (samples += 1), 50);
  timer.unref();
  try {
    await withHttp(
      (_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(diagnostics({ samples }));
      },
      async (port) => {
        const { code, out } = await runCheck(port, "moving");
        assert.equal(code, 0, out);
        assert.match(out, / PASS /);
        const delta = Number((out.match(/delta=(\d+)/) || [])[1]);
        assert.ok(delta >= 2, `the pass must name a real delta, read: ${out}`);
        const log = await readFile(path.join(TEMP, "moving.log"), "utf8");
        assert.match(log, / PASS /, "the verdict must reach the durable log");
      },
    );
  } finally {
    clearInterval(timer);
  }
});

test("a listening socket that never answers fails inside the timeout", { skip: PWSH_PROBLEM }, async () => {
  const server = net.createServer(() => {
    // Accept the connection and never write a byte: the exact shape a held loop has from the
    // outside, where the kernel still completes the handshake.
  });
  const port = await listening(server);
  try {
    const started = Date.now();
    const { code, out } = await runCheck(port, "silent");
    const elapsed = Date.now() - started;
    assert.equal(code, 1, out);
    assert.match(out, /FAIL TIMEOUT/, out);
    assert.ok(elapsed < 15_000, `a silent socket must fail inside the bounded request, took ${elapsed}ms`);
    const log = await readFile(path.join(TEMP, "silent.log"), "utf8");
    assert.match(log, /FAIL TIMEOUT/, "the timeout must reach the durable log");
  } finally {
    server.close();
  }
});

test("an answer whose tick stamp is stale fails even though it answers normally", { skip: PWSH_PROBLEM }, async () => {
  await withHttp(
    (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(diagnostics({ samples: 900 }));
    },
    async (port) => {
      const { code, out } = await runCheck(port, "frozen");
      assert.equal(code, 1, out);
      assert.match(out, /FAIL STALE/, out);
      assert.match(out, /unchanged/, out);
      const log = await readFile(path.join(TEMP, "frozen.log"), "utf8");
      assert.match(log, /FAIL STALE/, "the stale verdict must reach the durable log");
    },
  );
});

test("an answer from a stopped sampler fails without waiting for a window", { skip: PWSH_PROBLEM }, async () => {
  await withHttp(
    (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(diagnostics({ samples: 900, running: false }));
    },
    async (port) => {
      const { code, out } = await runCheck(port, "stopped");
      assert.equal(code, 1, out);
      assert.match(out, /FAIL NOT-RUNNING/, out);
    },
  );
});
