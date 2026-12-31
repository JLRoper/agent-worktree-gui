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
  return runAgainst(`http://127.0.0.1:${port}`, name, ["-TickWindowSeconds", "2", "-MinTicks", "2", "-RequestTimeoutSeconds", "2", "-ConnectionTimeoutSeconds", "2"]);
}

// One run of the check against any base URI, with the bounds and the window the caller names. The
// elapsed time is measured here as well as inside the check: the whole point of row 1801 is that a
// 3 s setting was observed at 12.9 s, so a test has to look at the clock from outside too.
function runAgainst(baseUri, name, extra = [], { env = {}, timeoutMs = 90_000 } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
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
        baseUri,
        "-LogFile",
        path.join(TEMP, `${name}.log`),
        ...extra,
      ],
      { windowsHide: true, env: { ...process.env, ...env } },
    );
    let out = "";
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      resolve(result);
    };
    const guard = setTimeout(() => {
      child.kill();
      finish({ code: null, out: `${out}\n[killed by the test after ${timeoutMs} ms]`, elapsed: Date.now() - started });
    }, timeoutMs);
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("error", (error) => finish({ code: null, out: `${out}\n${error.message}`, elapsed: Date.now() - started }));
    child.on("close", (code) => finish({ code, out, elapsed: Date.now() - started }));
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
        assert.match(out, /connect=2s/, "a pass names the connect bound it ran under, beside the request bound");
        assert.match(out, /readMs=\d+/, "a pass names what its read cost");
        assert.match(out, /PANEL-WATCHDOG-FIRST-GET at=\d+/, "the first GET is marked on stdout for the launcher");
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

// ROW 1801, PART 1. The host recorded "TIMEOUT after 12918ms - the configured HttpClient.Timeout of
// 3 seconds" - a 3 s setting observed four times over. The defect is not that the check waited; it is
// that nothing was bounding what it waited on. So the proof is a clock: a connect to an address that
// never answers must come back at ABOUT its own bound. 10.255.255.1 is a TEST-NET-style black hole
// for this purpose (nothing routes it and nothing answers it); WAG_BLACKHOLE_URI overrides it for a
// host where that address behaves differently.
test("a black-holed address returns near its own bound, not three or four times it", { skip: PWSH_PROBLEM }, async () => {
  const baseUri = process.env.WAG_BLACKHOLE_URI || "http://10.255.255.1:7331";
  const { code, out, elapsed } = await runAgainst(baseUri, "blackhole", [
    "-TickWindowSeconds",
    "2",
    "-MinTicks",
    "2",
    "-ConnectionTimeoutSeconds",
    "2",
    "-RequestTimeoutSeconds",
    "2",
  ]);
  assert.equal(code, 1, `a bound that is spent is a failed pass, read: ${out}`);
  assert.match(out, /FAIL (TIMEOUT|UNREACHABLE) after \d+ms \(bound 2000ms, connect 2000ms\)/, out);
  const observed = Number((out.match(/FAIL (?:TIMEOUT|UNREACHABLE) after (\d+)ms/) || [])[1]);
  assert.ok(Number.isFinite(observed), `the failure must print an elapsed time: ${out}`);
  assert.ok(observed <= 4000, `two seconds is the bound and two times it is the ceiling: the check observed ${observed}ms`);
  if (/FAIL TIMEOUT/.test(out)) {
    assert.ok(observed >= 1800, `a spent bound is spent: the check waited only ${observed}ms of 2000ms`);
  }
  // The whole process, startup included, still has to be far under the launcher's ceiling: this is
  // the shape a healthy pass cannot approach, so a bound that is real also keeps the cadence clear.
  assert.ok(elapsed < 15_000, `the pass cost ${elapsed}ms end to end, which no ceiling of 60 s could excuse`);
});

// ROW 1801, PART 3. The launcher records its own spawn instant and passes it in the environment; the
// check turns it into startupMs on its verdict line, so a healthy pass carries what pwsh's startup
// cost and a hang has a baseline to be compared with.
test("the launcher's spawn instant becomes startupMs on the verdict line", { skip: PWSH_PROBLEM }, async () => {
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
        const launchedAt = Date.now() - 2000;
        const { code, out } = await runAgainst(
          `http://127.0.0.1:${port}`,
          "startup",
          ["-TickWindowSeconds", "1", "-MinTicks", "1", "-RequestTimeoutSeconds", "2", "-ConnectionTimeoutSeconds", "2"],
          { env: { PANEL_WATCHDOG_LAUNCH_MS: String(launchedAt) } },
        );
        assert.equal(code, 0, out);
        const startup = Number((out.match(/startupMs=(\d+)/) || [])[1]);
        assert.ok(Number.isFinite(startup), `the verdict line must carry startupMs: ${out}`);
        assert.ok(startup >= 1000, `startupMs is measured from the launcher's instant, not from the check's own clock: ${out}`);
      },
    );
  } finally {
    clearInterval(timer);
  }
});

test("both bounds are the file's own, and a failure prints the elapsed time beside them", async () => {
  const ps1 = await readFile(SCRIPT, "utf8");
  assert.match(ps1, /\[int\]\$ConnectionTimeoutSeconds = 3/, "the connect bound is a parameter with the 3 s default");
  assert.match(ps1, /ConnectTimeout = \[TimeSpan\]::FromMilliseconds/, "the connect bound is set on the socket handler itself");
  assert.match(ps1, /Timeout = \[TimeSpan\]::FromMilliseconds\(\$script:RequestBoundMs\)/, "the request bound is set on the client");
  assert.match(ps1, /\{0\} after \{1\}ms \(\{2\}\)/, "the failure line carries the elapsed time beside the bounds");
  assert.match(ps1, /PANEL-WATCHDOG-FIRST-GET at=/, "the first GET is marked for the launcher");
  assert.doesNotMatch(ps1, /\bexit 3\b/, "3 is the launcher's did-not-run code; the check cannot return it");
});
