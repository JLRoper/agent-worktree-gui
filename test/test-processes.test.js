// THE TEST THAT PINS WHY A KILLED RUN LEFT ITS CHILDREN BEHIND, AND THE TWO RULES THAT STOP IT.
//
// WHY THIS IS A TEST. Row 993's evidence is the failure: a stopped changed-set run left 39 `node` test processes on
// this host, and the next seven tests failed as load flakes that pass 33 of 33 on a quiet machine. Both halves of
// the fix are decisions about LIVE pids, so both are proved here against real processes rather than argued about
// in a comment: the reaper's rule on a fixture table, and the sentinel's kill against a child this test starts.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { MAX_TEST_CONCURRENCY, testConcurrency } from "../tools/test-concurrency.mjs";
import { isTestProcess, norm, orphanCandidates, reapOrphans } from "../tools/test-processes.mjs";
import { main as sentinelMain, parseArgs, sentence } from "../tools/test-sentinel.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SENTINEL = path.join(ROOT, "tools", "test-sentinel.mjs");
const A_FILE = path.join(ROOT, "test", "absolute-paths.test.js");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return Boolean(e && e.code === "EPERM");
  }
};

// A real process whose command line carries the marker the rule reads, without running any test: `node -e` takes the
// rest as its own argv after `--`, so the pid is a live `--test` line the sentinel can prove and kill.
function startFakeTestProcess() {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)", "--", "--test", A_FILE], {
    stdio: "ignore",
    windowsHide: true,
  });
  return child;
}

// A pid that is certainly gone: a short-lived node, waited for. Nothing guarantees Windows will not recycle it,
// which is exactly why the sentinel re-proves the target's own command line before it kills.
async function deadPid() {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore", windowsHide: true });
  await new Promise((resolve) => child.on("exit", resolve));
  return child.pid;
}

test("a test process is one that names this tree and a test runner, and a panel is not one", () => {
  // The fixture roots are absolute but not machine paths: the rule is one string compared against another, and a drive
  // letter would name the machine that wrote this line without adding anything the rule reads.
  const root = "/fixtures/wtgui";
  assert.equal(isTestProcess({ commandLine: `"node.exe" ${root}/test/a.test.js` }, root), false, "a per-file worker alone carries no marker");
  assert.equal(isTestProcess({ commandLine: `node --test --test-concurrency=8 ${root}/test/a.test.js` }, root), true, "a runner names its tree and --test");
  assert.equal(isTestProcess({ commandLine: `node ${root}/tools/test-changed.mjs --base origin/main` }, root), true, "the changed-set tool is a runner");
  assert.equal(isTestProcess({ commandLine: `node ${root}/tools/test-module.mjs lib/jobs.js` }, root), true, "the module tool is a runner");
  assert.equal(isTestProcess({ commandLine: `node ${root}/server.js` }, root), false, "a panel is not");
  assert.equal(isTestProcess({ commandLine: `node /elsewhere/test/a.test.js --test` }, root), false, "another tree's runner is not ours");
  assert.equal(isTestProcess({ commandLine: "" }, root), false);
  assert.equal(isTestProcess(null, root), false);
  // The comparison is on the path only, so the platform's own separators and case cannot hide a process.
  assert.equal(norm("\\\\Host\\A\\b\\"), "//host/a/b");
});

test("the orphan rule takes a test process whose parent is gone and never one whose parent is alive", () => {
  const root = "/tree";
  const rows = [
    { pid: 10, ppid: 400, commandLine: "node --test /tree/test/a.test.js" }, // parent 400 is gone: the runner was killed
    { pid: 11, ppid: 10, commandLine: "node /tree/test/a.test.js" }, // a worker of the dead runner: no marker
    { pid: 12, ppid: 900, commandLine: "node --test /tree/test/b.test.js" }, // parent 900 is alive
    { pid: 13, ppid: 901, commandLine: "node --test /other/test/c.test.js" }, // not this tree
    { pid: 14, ppid: 902, commandLine: "node /tree/server.js" }, // a panel, not a runner
    { pid: 15, ppid: 1, commandLine: "node --test /tree/test/d.test.js" }, // reparented to nothing that can own it
  ];
  const picked = orphanCandidates(rows, { root, alive: (pid) => pid === 900 || pid === 901 || pid === 902 });
  assert.deepEqual(picked.map((p) => p.pid), [10, 15]);
  const none = orphanCandidates(rows, { root, alive: () => true });
  assert.deepEqual(none.map((p) => p.pid), [15], "only a process with no parent at all is an orphan when every pid answers alive");
  assert.deepEqual(orphanCandidates(rows, { root, alive: () => false, self: 10 }).map((p) => p.pid), [12, 15], "the reaper never names itself");
});

test("the reaper kills exactly the orphans it proved, and a probe that cannot answer kills nothing", () => {
  const root = "/tree";
  const rows = [
    { pid: 20, ppid: 1, commandLine: "node --test /tree/test/a.test.js" },
    { pid: 21, ppid: 902, commandLine: "node --test /tree/test/b.test.js" },
  ];
  const killed = [];
  const result = reapOrphans({
    root,
    probe: () => rows,
    alive: (pid) => pid === 902,
    kill: (pid) => {
      killed.push(pid);
      return true;
    },
  });
  assert.deepEqual(killed, [20]);
  assert.equal(result.rows, 2);
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(reapOrphans({ root, probe: () => [], kill: () => assert.fail("nothing to kill") }).killed, []);
});

test("the sentinel's verdicts are the whole rule", () => {
  assert.equal(sentence({ parentAlive: true, targetAlive: true, targetProven: true }), "keep");
  assert.equal(sentence({ parentAlive: true, targetAlive: true, targetProven: false }), "keep", "a live pair is never overruled");
  assert.equal(sentence({ parentAlive: false, targetAlive: true, targetProven: true }), "reap");
  assert.equal(sentence({ parentAlive: false, targetAlive: true, targetProven: false }), "done", "a pid alone is not proof");
  assert.equal(sentence({ parentAlive: false, targetAlive: false, targetProven: false }), "done");
  // The shell above the runner: a kill that stops at the wrapper leaves the runner alive and orphaned, which is the
  // shape this host left three processes in. Either ancestor going is the run's death.
  assert.equal(sentence({ parentAlive: true, upAlive: false, targetAlive: true, targetProven: true }), "reap");
  assert.equal(sentence({ parentAlive: true, upAlive: false, targetAlive: true, targetProven: false }), "done");
});

test("the sentinel parses the pair it guards and refuses to guard nothing", () => {
  assert.deepEqual(parseArgs(["--parent", "12", "--up", "10", "--target", "34", "--root", "/tree"]), {
    parent: 12,
    up: 10,
    target: 34,
    root: "/tree",
  });
  assert.equal(parseArgs(["--parent", "12", "--target", "34", "--root", "/tree"]).up, null, "a missing --up watches no shell");
  const kill = () => assert.fail("a missing pid must not kill anything");
  assert.equal(sentinelMain([], { kill, alive: () => true, probe: () => [] }), "done");
  assert.equal(sentinelMain(["--parent", "0", "--target", "3", "--root", "/tree"], { kill, alive: () => true, probe: () => [] }), "done");
});

test("a watcher whose parent is gone takes a real test process with it", async () => {
  const target = startFakeTestProcess();
  const t = target;
  try {
    await sleep(300);
    assert.ok(alive(t.pid), "the fake test process is up before the sentinel is asked to guard it");
    const gone = await deadPid();
    const started = Date.now();
    const res = spawnSync(process.execPath, [SENTINEL, "--parent", String(gone), "--target", String(t.pid), "--root", ROOT], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 20000,
    });
    assert.equal(res.status, 0, `the sentinel exits 0 (${res.stderr || res.stdout || ""})`);
    assert.ok(Date.now() - started < 15000, "the sentinel answers inside its own poll window, not at a timeout");
    await sleep(200);
    assert.equal(alive(t.pid), false, "the child of the dead run is gone");
  } finally {
    try {
      process.kill(t.pid, "SIGKILL");
    } catch {
      /* already gone, which is the point */
    }
  }
});

test("a watcher whose shell is gone takes the run with it even though the runner still lives", async () => {
  const target = startFakeTestProcess();
  try {
    await sleep(300);
    assert.ok(alive(target.pid), "the fake test process is up");
    const gone = await deadPid();
    const started = Date.now();
    // The runner (--parent) is this very test process and is alive; only the shell above it (--up) is gone, which is
    // the shape a terminal timeout leaves: the wrapper is killed and the run it started is reparented.
    const res = spawnSync(
      process.execPath,
      [SENTINEL, "--parent", String(process.pid), "--up", String(gone), "--target", String(target.pid), "--root", ROOT],
      { encoding: "utf8", windowsHide: true, timeout: 20000 },
    );
    assert.equal(res.status, 0, `the sentinel exits 0 (${res.stderr || res.stdout || ""})`);
    assert.ok(Date.now() - started < 15000, "it answers inside its poll window");
    await sleep(200);
    assert.equal(alive(target.pid), false, "the run whose wrapper was killed does not keep its children");
  } finally {
    try {
      process.kill(target.pid, "SIGKILL");
    } catch {
      /* already gone, which is the point */
    }
  }
});

test("a watcher whose parent is alive leaves the same process alone", async () => {
  const target = startFakeTestProcess();
  try {
    await sleep(300);
    // The sentinel watches THIS test process as its parent: alive, so the verdict is keep on every tick, and the
    // guard has to still be running when the 4s bound kills it - a watcher that exited on its first tick would leave
    // the target alive too, so the signal is what proves it was guarding rather than absent.
    const res = spawnSync(process.execPath, [SENTINEL, "--parent", String(process.pid), "--target", String(target.pid), "--root", ROOT], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 4000,
    });
    assert.equal(res.signal, "SIGTERM", `the watcher was still running at the bound (${res.status} ${res.stderr || res.stdout || ""})`);
    assert.equal(alive(target.pid), true, "a live parent never costs the child its life");
  } finally {
    try {
      process.kill(target.pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
});

test("the worker count is eight on this host, and a small machine is not oversubscribed", () => {
  assert.equal(MAX_TEST_CONCURRENCY, 8);
  assert.equal(testConcurrency(16), 8);
  assert.equal(testConcurrency(4), 4);
  assert.equal(testConcurrency(1), 1);
  assert.equal(testConcurrency(0), testConcurrency(), "a machine that cannot say falls back to its own parallelism");
  assert.ok(testConcurrency() >= 1 && testConcurrency() <= 8);
});
