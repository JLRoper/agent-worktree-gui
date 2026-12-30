// The lifecycle tools/panel-testkit.mjs owns, proved where a test can see it.
//
// The registry: a panel is recorded when it starts, a test's own stop() takes it out again, and one sweep stops
// whatever is left - which is the body of the file-level hook. The hook itself (ONE `after()` per file, registered
// when the kit is evaluated, never per test) is shown end to end by tools/panel-boot-proof.mjs: a converted file with
// every per-test hook stripped, plus a boot that throws before it can stop, still exits on its own.
//
// THE DOOR, AND WHAT HAPPENS WHEN A CHILD IGNORES IT (row 1660). A sandbox panel is spawned with
// PANEL_PARENT_WATCH_STDIN=1, so a CLOSED STDIN is its own shutdown: the same `shutdown(0)` that SIGINT and SIGTERM
// call, which flushes the job store, stops the pipelines and kills the children the panel started. stop() used to
// `child.kill()` straight away, which on Windows is TerminateProcess - the panel runs no handler, its children are
// never stopped, and it is left for the next pretest sweep (and the worker that landed PR #1724) to find. These
// fixtures pin the three things that fix must keep: the door ends the child with its pid gone and its port free; a
// child that ignores the door is killed and NAMED with its pid and port, in the same line the reaper prints; and a
// startPanel() that fails after its child is up still stops that child instead of leaving it for a sweep.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { pidAlive } from "../lib/port-holder.js";
import { boot, freePort, panelsBooted, reapLine, startPanel, stopBootedPanels, waitFor } from "../tools/panel-testkit.mjs";

// One file-level hook, registered once and never per test: boot()'s registry, swept after the last test.
after(stopBootedPanels);

const answers = async (base) => {
  try {
    return (await fetch(`${base}/api/health`)).ok;
  } catch {
    return false;
  }
};

// Is the port free right now? Asked by BINDING it: a pid that is gone proves the process left, and only a listener on
// the port proves the address went with it.
const portFree = (port) =>
  new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(true)));
  });

// A panel whose child IGNORES the closed stdin: it answers /api/health like a panel, holds the port like a panel, and
// never looks at its stdin - which is the shape a child with a bad stdin handler has, and the one the kill fallback
// exists for. `startPanel({ root })` boots any checkout, so the fixture is a checkout of one file.
const fakePanelRoot = (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-fake-panel-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  writeFileSync(
    path.join(root, "server.js"),
    [
      '// A panel that never watches its stdin: the closed door is not noticed, so it lingers until it is killed.',
      'const fs = require("node:fs");',
      'const http = require("node:http");',
      'const cfg = JSON.parse(fs.readFileSync(process.env.PANEL_CONFIG, "utf8"));',
      "const server = http.createServer((req, res) => {",
      '  if (req.url === "/api/health") { res.writeHead(200, { "content-type": "application/json" }); res.end(\'{"ok":true}\'); return; }',
      "  res.writeHead(404);",
      "  res.end();",
      "});",
      'server.listen(cfg.port, "127.0.0.1", () => process.stdout.write("fake panel listening\\n"));',
      "setInterval(() => {}, 1000);",
      "",
    ].join("\n"),
    "utf8",
  );
  return root;
};

test("boot() records the child it started, and a test's own stop() takes it back out", async (t) => {
  const first = await boot();
  const second = await boot();
  t.after(() => first.stop());
  t.after(() => second.stop());

  assert.deepEqual(
    panelsBooted().map((panel) => panel.pid),
    [first.pid, second.pid],
    "both panels are registered, in the order they booted",
  );

  await first.stop();
  assert.equal(
    panelsBooted().some((panel) => panel.pid === first.pid),
    false,
    "a panel a test stopped itself is not the file-level sweep's business",
  );
  assert.equal(
    panelsBooted().some((panel) => panel.pid === second.pid),
    true,
    "the other one is still registered for the sweep",
  );
});

test("stopBootedPanels() stops whatever a test forgot, and the port goes quiet", async () => {
  const panel = await boot();
  assert.equal(await answers(panel.base), true, "the panel answers before the sweep");

  const stopped = await stopBootedPanels();
  assert.deepEqual(
    stopped.map((entry) => ({ pid: entry.pid, stopped: entry.stopped })),
    [{ pid: panel.pid, stopped: true }],
    "the sweep names the child it stopped",
  );
  assert.deepEqual(panelsBooted(), [], "and the registry is empty");
  assert.equal(await answers(panel.base), false, "nothing is listening on the panel's port any more");
});

// ROW 1660, fixture 1: a sandbox panel stopped through the kit leaves NO pid and NO port. The stop is in a finally,
// which is the shape every start must have: an assertion that throws before the happy path must not strand the child.
test("a sandbox panel stopped through stop() ends on the stdin door, with its pid gone and its port free", async (t) => {
  const panel = await startPanel();
  let report = null;
  try {
    assert.equal(await answers(panel.base), true, "the sandbox panel is up before it is stopped");
    assert.equal(pidAlive(panel.pid), true, "and its child is a live process");
  } finally {
    report = await panel.stop();
  }

  assert.equal(report.how, "the stdin door", "closing stdin is the panel's own shutdown, and it was enough");
  assert.deepEqual(report.reaped, [], "nothing had to be killed, so nothing is named");
  assert.equal(pidAlive(panel.pid), false, "the child's pid is gone");
  assert.equal(await waitFor(() => portFree(panel.port), { timeoutMs: 8000, stepMs: 100 }), true, `port ${panel.port} is free`);
  assert.equal(existsSync(panel.dir), false, "and a keep: false sandbox directory went with it");
  t.diagnostic(`pid ${panel.pid} port ${panel.port} ended on ${report.how}`);
});

// ROW 1660, fixture 2: a child that ignores the closed stdin cannot be left for a sweep. stop() kills it, and the kill
// is NAMED - pid and port, in the same words tools/reap-test-panels.mjs prints for a panel a later run finds.
test("a panel that ignores the closed stdin is killed, and the reap line names its pid and port", async (t) => {
  const panel = await startPanel({ root: fakePanelRoot(t) });
  const pid = panel.pid;
  const port = panel.port;
  const printed = [];
  let report = null;
  const realLog = console.log;
  try {
    assert.equal(await answers(panel.base), true, "the fake panel is up before it is stopped");
    console.log = (...args) => printed.push(args.join(" "));
    report = await panel.stop();
  } finally {
    console.log = realLog;
  }

  assert.equal(report.how, "killed after the door failed", "the door was tried first, and the kill is what ended it");
  assert.equal(report.pid, pid);
  assert.equal(report.port, port);

  // THE LINE THE READER GETS, whether they read the console or the handle: the pid, the port, the sandbox, and why.
  const why = "the child ignored the closed stdin";
  const want = reapLine({ pid, port, dir: panel.dir, why });
  assert.deepEqual(report.reaped, [{ pid, port, dir: panel.dir, why, line: want }], "the stop records what it reaped");
  assert.equal(printed.length, 1, "and printed exactly the one line");
  assert.equal(printed[0], want, "the printed line is the record");
  assert.match(want, new RegExp(`^reaped pid ${pid} port ${port} `), "named the way tools/reap-test-panels.mjs names a sweep's find");

  assert.equal(pidAlive(pid), false, "the child is gone, not left to a sweep");
  assert.equal(await waitFor(() => portFree(port), { timeoutMs: 8000, stepMs: 100 }), true, `port ${port} is free`);
});

// ROW 1660, fixture 3: EVERY EXIT PATH. A startPanel() that fails after its child is already listening used to
// `child.kill()` and throw, which on Windows is a panel that ran no handler, kept its whole child tree, and was left
// running behind a throw nobody reads. The failure now goes through the same stop, so the port is quiet when the
// promise rejects. A directory named `sandbox.json` is how the write after the health answer is made to fail.
test("a startPanel() that fails after the child is up stops that child before it throws", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  mkdirSync(path.join(dir, "sandbox.json"));
  const port = await freePort();

  await assert.rejects(
    startPanel({ dir, port, keep: true }),
    (error) => /EISDIR|EPERM|EACCES/.test(String(error?.code || error?.message || "")),
    "the boot fails on the sandbox record it cannot write",
  );
  assert.equal(await waitFor(() => portFree(port), { timeoutMs: 8000, stepMs: 100 }), true, `port ${port} is quiet after the failed boot`);
});
