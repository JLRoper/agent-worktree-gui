// THE SWEEP THAT KEEPS A KILLED TEST RUN FROM LEAVING A BOARD BEHIND: tools/reap-test-panels.mjs.
//
// What this file pins:
//   * a sandbox file with no pid, no port or no readable start is not a candidate (a hand-edited file kills nothing);
//   * ownership is re-proven against the live process — the command line, the port the panel answered on, and a
//     creation time close to the file's start — so a recycled PID is not enough;
//   * POSIX proves it by the process cwd instead of a port;
//   * a young sandbox and an unproven one are left alone; a dead one's own temp directory is removed (no process to
//     kill, and nothing can be writing to it).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { DEFAULT_MAX_AGE_MS, ownedByProof, readSandbox, selectDead, selectDue } from "../tools/reap-test-panels.mjs";

const NOW = Date.parse("2026-11-29T06:00:00.000Z");
const OLD = new Date(NOW - DEFAULT_MAX_AGE_MS - 60_000).toISOString();
const sandbox = (over = {}) => ({
  pid: 4242,
  port: 50123,
  dir: path.join(os.tmpdir(), "wtgui-test-abc123"),
  startedAt: OLD,
  startedAtMs: Date.parse(OLD),
  ...over,
});

test("a sandbox file needs a pid, a port and a readable start", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-reap-"));
  try {
    writeFileSync(path.join(dir, "sandbox.json"), JSON.stringify({ pid: 12, port: 5000, startedAt: OLD, dir }));
    const read = readSandbox(dir);
    assert.equal(read.pid, 12);
    assert.equal(read.port, 5000);
    assert.equal(read.startedAtMs, Date.parse(OLD));

    for (const bad of [{ port: 5000, startedAt: OLD }, { pid: "x", port: 5000, startedAt: OLD }, { pid: 12, startedAt: OLD }, { pid: 12, port: 5000, startedAt: "not a date" }]) {
      writeFileSync(path.join(dir, "sandbox.json"), JSON.stringify(bad));
      assert.equal(readSandbox(dir), null, JSON.stringify(bad));
    }
    writeFileSync(path.join(dir, "sandbox.json"), "{not json");
    assert.equal(readSandbox(dir), null);
    rmSync(path.join(dir, "sandbox.json"));
    assert.equal(readSandbox(dir), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Windows proof: the live process names server.js, the sandbox port, and a matching creation time", () => {
  const s = sandbox();
  assert.equal(ownedByProof(s, { commandLine: `"C:\\node.exe" server.js`, ports: [50123], creationDate: s.startedAt }), true);
  assert.equal(ownedByProof(s, { commandLine: `"C:\\node.exe" server.js`, ports: [50999], creationDate: s.startedAt }), false, "the port is the panel's, not another server's");
  assert.equal(ownedByProof(s, { commandLine: `"C:\\node.exe" some-other.js`, ports: [50123], creationDate: s.startedAt }), false, "a node process that is not a panel");
  assert.equal(ownedByProof(s, { commandLine: `"C:\\node.exe" server.js`, ports: [50123], creationDate: new Date(s.startedAtMs - 10 * 60_000).toISOString() }), false, "a recycled PID starts at a different time");
  assert.equal(ownedByProof(s, { commandLine: `"C:\\node.exe" server.js`, ports: [50123] }), false, "no creation time is no proof");
  assert.equal(ownedByProof(s, null), false);
});

test("POSIX proof: the live process cwd is the sandbox", () => {
  const s = sandbox();
  assert.equal(ownedByProof(s, { commandLine: "node server.js", cwd: s.dir }), true);
  assert.equal(ownedByProof(s, { commandLine: "node server.js", cwd: path.join(os.tmpdir(), "elsewhere") }), false);
  assert.equal(ownedByProof(s, { commandLine: "node other.js", cwd: s.dir }), false);
});

test("the selection leaves young, dead and unproven sandboxes alone", () => {
  const old = sandbox({ pid: 1 });
  const young = sandbox({ pid: 2, startedAt: new Date(NOW).toISOString(), startedAtMs: NOW });
  const dead = sandbox({ pid: 3 });
  const unproven = sandbox({ pid: 4 });
  const alive = new Set([1, 2, 4]);
  const due = selectDue([old, young, dead, unproven], {
    now: NOW,
    alive: (pid) => alive.has(pid),
    owns: (s) => s.pid !== 4,
  });
  assert.deepEqual(due.map((s) => s.pid), [1]);
});

test("a dead sandbox is due for its directory to be removed; a live or young one is not", () => {
  const oldDead = sandbox({ pid: 9 });
  const oldAlive = sandbox({ pid: 10 });
  const youngDead = sandbox({ pid: 11, startedAt: new Date(NOW).toISOString(), startedAtMs: NOW });
  const dead = selectDead([oldDead, oldAlive, youngDead], { now: NOW, alive: (pid) => pid === 10 });
  assert.deepEqual(dead.map((s) => s.pid), [9]);
});
