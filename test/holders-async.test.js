// ONE PROCESS SPAWN PER TURN, AND A CACHE WRITE THE PASS WAITS FOR (queue row 1767).
//
// Row 1758's stack sampler measured the discovery pass holding the panel's one thread 570 ms with 348 of 349 samples
// idle - no JS at the top, so the loop was inside something native. The two native waits discover itself performs are
// named here and bounded:
//
//   1. `execFile` runs CreateProcess on the calling thread BEFORE it answers its promise (measured 2026-12-31 on this
//      host: 40 to 121 ms per spawn), and `probe` started FOUR of them in one turn. `spreadSpawns` starts one per turn,
//      so a hold is bounded to a single process creation and the four children still run concurrently.
//   2. `saveCache` was `mkdirSync` + `writeFileSync`. It is `fs/promises` now, and discovery AWAITS it - the case below
//      is the regression test: a save that has not landed when the pass resolves is a pass a reader can read stale.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { ProjectRegistry } from "../lib/projects.js";
import { Store } from "../lib/store.js";

// The helper this row ADDS is read from the module at call time, so this file loads on the base (where spreadSpawns
// does not exist) and the two cases that use it fail on the MISSING BEHAVIOUR. The discovery and cache cases below are
// pure behaviour and fail on the base on their own assertions.
const spreadSpawns = async (...args) => {
  const mod = await import("../lib/projects.js");
  if (typeof mod.spreadSpawns !== "function") throw new Error("lib/projects.js exports no spreadSpawns: one process spawn per turn is not implemented");
  return mod.spreadSpawns(...args);
};

const root = mkdtempSync(path.join(os.tmpdir(), "wag-holders-async-"));
test.after(() => rmSync(root, { recursive: true, force: true }));

const baseRoot = path.join(root, "roots").replace(/\\/g, "/");

/** One repository folder, the only shape discovery walks: a directory with a `.git` DIRECTORY inside it. */
function makeRepo(name, parent = baseRoot) {
  const dir = path.join(parent, name);
  mkdirSync(path.join(dir, ".git"), { recursive: true });
  writeFileSync(path.join(dir, "README.md"), `# ${name}\n`);
  return { root: parent.replace(/\\/g, "/"), dir: dir.replace(/\\/g, "/") };
}

/** A repeating immediate, so a test can say how many turns passed between two calls without guessing a start time. */
function counter() {
  const state = { ticks: 0, on: true };
  const tick = () => {
    state.ticks += 1;
    if (state.on) setImmediate(tick);
  };
  setImmediate(tick);
  return state;
}

/** The git seam: an answer per call, no process. `seen` records which turn each call started in. */
function fakeGit({ seen = [], turnFlag = () => false, answer = () => ({ ok: false, out: "" }) } = {}) {
  return async (dir, args) => {
    seen.push({ command: args[0], afterTurn: turnFlag() });
    return answer(args);
  };
}

test("spreadSpawns starts each call on its own turn, and all of them before any is awaited", async () => {
  let turned = false;
  setImmediate(() => {
    turned = true;
  });
  const started = [];
  const turns = [];
  const results = await spreadSpawns([
    () => {
      turns.push(turned);
      started.push("a");
      return Promise.resolve("a");
    },
    () => {
      turns.push(turned);
      started.push("b");
      return Promise.resolve("b");
    },
    () => {
      turns.push(turned);
      started.push("c");
      return Promise.resolve("c");
    },
  ]);
  assert.deepEqual(results, ["a", "b", "c"], "the answers keep the order they were asked in");
  assert.deepEqual(started, ["a", "b", "c"], "every call was started (the children run concurrently)");
  assert.deepEqual(turns, [false, true, true], "only the first spawn shares a turn with the caller; the rest get their own");
});

test("spreadSpawns passes a rejection through to the caller", async () => {
  await assert.rejects(
    spreadSpawns([
      () => Promise.resolve("ok"),
      () => Promise.reject(new Error("spawn failed")),
    ]),
    /spawn failed/,
  );
});

test("discovery starts one git process per turn, not four in one", async () => {
  const repo = makeRepo("one-repo", path.join(root, "scan-one").replace(/\\/g, "/"));
  const seen = [];
  const ticks = counter();
  const registry = new ProjectRegistry({
    getConfig: () => ({ scanRoots: [repo.root], projects: [] }),
    store: new Store(),
    onLog: () => {},
    cacheFile: path.join(root, "state-a", "projects.json"),
    tierFile: path.join(root, "state-a", "tiers.json"),
    git: fakeGit({ seen, turnFlag: () => ticks.ticks }),
  });
  await registry.discover();
  ticks.on = false;
  const probeCalls = seen.filter((call) => ["for-each-ref", "remote", "symbolic-ref", "rev-parse"].includes(call.command));
  assert.equal(probeCalls.length, 4, "a new repository is probed with four git reads");
  // A TURN BETWEEN EVERY TWO SPAWNS: the repeating immediate's count must advance from one call to the next, which is
  // what `spreadSpawns` buys - no single hold carries four CreateProcess calls (row 1767).
  for (let i = 1; i < probeCalls.length; i += 1) {
    assert.ok(
      probeCalls[i].afterTurn > probeCalls[i - 1].afterTurn,
      `spawn ${i + 1} started ${probeCalls[i].afterTurn - probeCalls[i - 1].afterTurn} turn(s) after spawn ${i}: every spawn gets its own`,
    );
  }
});

test("a discovery pass does not resolve before its cache write has landed", async () => {
  const repo = makeRepo("two-repo", path.join(root, "scan-two").replace(/\\/g, "/"));
  const cacheFile = path.join(root, "state-b", "projects.json");
  // A save that takes a turn longer than the pass: the pass must still not resolve until it is on disk.
  class SlowCacheRegistry extends ProjectRegistry {
    async saveCache() {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return super.saveCache();
    }
  }
  const registry = new SlowCacheRegistry({
    getConfig: () => ({ scanRoots: [repo.root], projects: [] }),
    store: new Store(),
    onLog: () => {},
    cacheFile,
    tierFile: path.join(root, "state-b", "tiers.json"),
    git: fakeGit(),
  });
  await registry.discover();
  assert.equal(existsSync(cacheFile), true, "the cache is written by the time the pass answers");
  const saved = JSON.parse(readFileSync(cacheFile, "utf8"));
  assert.deepEqual(saved.projects.map((project) => project.name), ["two-repo"]);
  assert.equal(typeof saved.savedAt, "string");
});

test("saveCache answers a promise and writes the list it holds", async () => {
  const cacheFile = path.join(root, "state-c", "projects.json");
  const registry = new ProjectRegistry({
    getConfig: () => ({ scanRoots: [baseRoot], projects: [] }),
    store: new Store(),
    onLog: () => {},
    cacheFile,
    tierFile: path.join(root, "state-c", "tiers.json"),
    git: fakeGit(),
  });
  registry.list = [{ name: "kept", path: "/repos/kept" }];
  const answer = registry.saveCache();
  assert.equal(typeof answer?.then, "function", "the write is asynchronous: the loop is not held for it");
  await answer;
  assert.deepEqual(JSON.parse(readFileSync(cacheFile, "utf8")).projects, [{ name: "kept", path: "/repos/kept" }]);
});
