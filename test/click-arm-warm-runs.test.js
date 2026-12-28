// THE WARM RUN REFUSES RATHER THAN PUBLISHING A NUMBER (queue row KEY-741984).
//
// A warm reading is only worth having if it is taken on a board that is fully read and on a panel that is really
// there. tools/click-arm-warm-runs.mjs therefore has three refusals before it takes any arm, and each one is a
// sentence rather than a zero:
//
//   1. NO SANDBOX: no warm-panel.json in the sandbox directory (nothing was booted, or it was purged).
//   2. A DEAD PID: the record names a process that is gone (the fixture is still on disk; the panel is not).
//   3. A BOARD STILL READING: the panel answers, but fewer rows carry a verdict than the board holds. This is the
//      shape all three earlier attempts at this number died inside, so the refusal names the count and the queue.
//
// The stub panel here is a loopback HTTP server with the two routes the runner reads (/api/state and
// /api/diagnostics): no repository, no git, no browser. A refusal that "passed" by measuring nothing would be the
// defect this file exists to catch, so every case also asserts that no invocation was started (no "warm sandbox"
// line, no run file written).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "click-arm-warm-runs.mjs");

function runTool(dir, ...args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TOOL, "--dir", dir, ...args], { cwd: ROOT, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("exit", (code) => resolve({ code, stdout, stderr }));
  });
}

// A dead pid, found by reading the OS's own record: a process that has exited and whose handle nobody holds any more.
async function deadPid() {
  const child = spawn(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true, stdio: "ignore" });
  const pid = child.pid;
  await new Promise((r) => child.on("exit", r));
  return pid;
}

// The stub panel: `/api/state` with `read` of `rows` verdicts, `/api/diagnostics` with an idle queue.
async function stubPanel({ rows, read }) {
  const verdicts = Array.from({ length: rows }, (_, i) => ({ branch: `w${i}`, verdict: i < read ? "ON MAIN" : String.fromCharCode(8230) }));
  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/state") {
      res.end(JSON.stringify({ generatedAt: new Date().toISOString(), projects: [{ name: "arm-01", worktrees: verdicts }] }));
      return;
    }
    if (req.url === "/api/diagnostics") {
      res.end(JSON.stringify({ ok: true, version: "stub", pid: process.pid, scanQueue: { inFlight: 0, size: 0, completed: 1 } }));
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { port: server.address().port, close: () => new Promise((r) => server.close(r)) };
}

const record = (dir, extra) => writeFileSync(path.join(dir, "warm-panel.json"), JSON.stringify({ dir, version: "0.0.0-test", threads: 1, rows: 25, projects: 1, startedAt: new Date().toISOString(), ...extra }), "utf8");

test("no sandbox recorded: the run refuses and starts nothing", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-warm-refuse-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const res = await runTool(dir);
  assert.equal(res.code, 2, res.stdout);
  assert.match(res.stdout, /REFUSED: no warm sandbox recorded/);
  assert.doesNotMatch(res.stdout, /warm sandbox http/, "no invocation was started");
  assert.equal(existsSync(path.join(dir, "runs")), false, "nothing was written");
});

test("a dead pid: the refusal names it and keeps the fixture", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-warm-dead-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const pid = await deadPid();
  record(dir, { pid, port: 1, base: "http://127.0.0.1:1" });
  const res = await runTool(dir);
  assert.equal(res.code, 2, res.stdout);
  assert.match(res.stdout, new RegExp(`pid ${pid} is gone`));
  assert.match(res.stdout, /the fixture and the runs on disk are kept/);
  assert.equal(existsSync(path.join(dir, "runs")), false, "nothing was written");
});

test("a board still reading: the refusal names the count instead of taking an arm", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-warm-partial-"));
  mkdirSync(path.join(dir, "runs"), { recursive: true });
  const stub = await stubPanel({ rows: 8, read: 3 });
  t.after(async () => {
    await stub.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  record(dir, { pid: process.pid, port: stub.port, base: `http://127.0.0.1:${stub.port}` });
  const res = await runTool(dir);
  assert.equal(res.code, 2, res.stdout);
  assert.match(res.stdout, /REFUSED: the board is not read yet - 3 of 8 rows/);
  assert.match(res.stdout, /nothing was measured/);
  assert.doesNotMatch(res.stdout, /warm sandbox http/, "no invocation was started");
  assert.equal(existsSync(path.join(dir, "runs", "warm-summary.json")), false, "no summary was written");
});

test("a fully read board passes the refusal gate and names the sandbox", async (t) => {
  // The invocation itself needs Playwright and a real 625-row panel, so this test stops at the gate. That is the one
  // line that proves the runner got past all three refusals: it did NOT refuse the board, and it named the panel it
  // is about to measure. `--dry-run` takes the same gate and stops before spawning an invocation, so no browser and
  // no 625-row panel is needed to pin it.
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-warm-ready-"));
  mkdirSync(path.join(dir, "runs"), { recursive: true });
  const stub = await stubPanel({ rows: 8, read: 8 });
  t.after(async () => {
    await stub.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  record(dir, { pid: process.pid, port: stub.port, base: `http://127.0.0.1:${stub.port}` });
  const res = await runTool(dir, "--dry-run", "--json", path.join(dir, "runs", "never.json"));
  assert.equal(res.code, 0, res.stdout);
  assert.doesNotMatch(res.stdout, /REFUSED: the board is not read yet/, res.stdout);
  assert.match(res.stdout, /board 8\/8 read/, res.stdout);
  assert.match(res.stdout, /dry run: the sandbox is ready and nothing was measured/);
  assert.equal(existsSync(path.join(dir, "runs", "never.json")), false, "nothing was measured");
});
