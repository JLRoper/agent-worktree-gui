// THE BOOT PASS MUST SHARE THE LOOP (queue row 1246).
//
// The row measured the 06:21 restart on this host: the bounce took 23 s and the boot pass took 52.7 s, holding the
// loop 18 times for 33.6 s in total (worst 3274 ms) while 34 requests waited through it (worst 19996 ms). The largest
// of those holds were MAIN-THREAD git spawns the boot did per project - the turnover prune and the turnover check,
// two `for-each-ref` calls per project, both cold on every restart.
//
// This file drives the real `bootPass()` (lib/scheduler-lifecycle.js) over a fixture fleet and asserts the two things
// the row asks for:
//
//   1. the pass chunks: the loop regains control between chunks, and the longest gap between two turns stays under
//      lib/boot-budget.js's stall limit - with a turnover hook wired that WOULD hold the loop for 300 ms if the boot
//      still called it, which is the shape a Windows process spawn has on this host (0.6-4.7 s, test/meta-off-loop);
//   2. the pass reports what it cost: `bootMs`, the per-phase split, and `slices`, and lib/boot-timing.js hands the
//      same numbers to /api/build.
//
// The fixtures are pure: a stub pool answers each project's meta and tree list, the store seeds one row per tree so a
// `cached` boot takes its real path, and no git runs.
import assert from "node:assert/strict";
import test from "node:test";

import { BOOT_SLICE_MS, BOOT_STALL_LIMIT_MS } from "../lib/boot-budget.js";
import { bootTimingOf } from "../lib/boot-timing.js";
import { DEFAULT_SEED_FILE, Hosts } from "../lib/hosts.js";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";

const PROJECTS = 24;
const TREES_EACH = 16;

// A 300 ms synchronous hold. This is the fixture's stand-in for one main-thread spawn under the endpoint filter - the
// work the boot used to do 41 times over, which no yield can split. It is what makes the first case a real gate: if
// the pass still calls the hook, the sampler below sees one 300 ms hold and the case is red.
const HOOK_HOLD_MS = 300;
const busy = (ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    /* the point is to hold the loop */
  }
};

// A sampler, not a profiler: a 5 ms timer whose lateness is the cost one turn of the loop paid.
function sampler({ periodMs = 1 } = {}) {
  const lags = [];
  let expected = performance.now() + periodMs;
  let timer = null;
  let stopped = false;
  const tick = () => {
    const at = performance.now();
    lags.push(Math.max(0, at - expected));
    expected = at + periodMs;
    if (!stopped) timer = setTimeout(tick, periodMs);
  };
  timer = setTimeout(tick, periodMs);
  return () => {
    stopped = true;
    clearTimeout(timer);
    return { samples: lags.length, max: Math.max(0, ...lags) };
  };
}

function harness({ projects = PROJECTS, treesEach = TREES_EACH } = {}) {
  const store = new Store();
  const calls = { turnover: 0, rows: 0, meta: 0 };
  const list = [];
  for (let p = 0; p < projects; p += 1) {
    const path = `C:/fixture/boot-chunk/p${p}`;
    // A project that NAMES a turnover branch: the prune and the check are the reads this case is about, and a project
    // with no entry costs neither of them (lib/project-turnover.js turnoverBranchesOf).
    const project = { name: `p${p}`, path, remote: "origin", mainBranch: "main", tier: "recent", turnoverBranches: [{ branch: "turnover" }] };
    list.push(project);
    store.patchProject(project.name, { path, remote: project.remote, mainBranch: project.mainBranch, metaAt: new Date().toISOString() });
    for (let t = 0; t < treesEach; t += 1) {
      const treePath = `${path}${t === 0 ? "" : `/.worktrees/t${t}`}`;
      // One row per tree, as the tree cache seeds a `cached` boot: the pass then maps and boards, and reads no row.
      store.seedCached({
        project: project.name,
        path: treePath,
        branch: `b${p}-${t}`,
        sha: "0".repeat(12),
        readAt: new Date().toISOString(),
        lastCommit: new Date().toISOString(),
      });
    }
  }
  const scheduler = new Scheduler({
    config: { projects: list, scanMode: "all", threads: 4, bootMode: "cached", bootRowsPerProject: 10, bootBacklogSeconds: 120, fetchSeconds: -1 },
    store,
    pool: {
      isBusy: () => false,
      meta: async (project) => {
        calls.meta += 1;
        // The pool's round trip, in miniature: a meta job is a worker's answer, so the pass waits on it.
        await new Promise((resolve) => setTimeout(resolve, 2));
        const idx = Number(String(project.name).slice(1));
        return {
          meta: { remoteRef: "origin/main", hasRemote: true, remoteTip: "abc1234", metaAt: new Date().toISOString() },
          trees: Array.from({ length: treesEach }, (_, t) => ({ path: `${project.path}${t === 0 ? "" : `/.worktrees/t${t}`}`, branch: `b${idx}-${t}` })),
        };
      },
      run: async ({ wtPath }) => {
        calls.rows += 1;
        return { path: wtPath, name: "t", branch: "b", head: "0".repeat(12), ahead: 0, behind: 0, dirty: 0, untracked: 0 };
      },
    },
    getProjects: () => list,
    hosts: new Hosts({ file: null, seedFile: DEFAULT_SEED_FILE }),
    // The turnover pair, wired the way server.js wires them, but each one HOLDS THE LOOP for 300 ms. On the boot path
    // this is the 41-project spawn block the row measured; off it, it is a read whose turn is forced first.
    pruneTurnover: async () => {
      calls.turnover += 1;
      busy(HOOK_HOLD_MS);
      return { ok: true, dropped: [] };
    },
    checkTurnover: async () => {
      calls.turnover += 1;
      busy(HOOK_HOLD_MS);
      return { ok: true };
    },
    traffic: { hasPending: () => false },
  });
  scheduler.sessionRoots = async () => new Map();
  scheduler.claudeRoots = async () => new Map();
  scheduler.onBootSlice = () => {};
  return { scheduler, store, calls, list };
}

test("a boot pass over many fixture trees hands the loop back between chunks", async () => {
  const { scheduler, calls, list } = harness();
  const lag = sampler();
  const report = await scheduler.bootPass();
  const loop = lag();

  assert.ok(report, "the pass returned its own report");
  assert.equal(report.projects, list.length, "every fixture project was walked");
  assert.equal(report.trees, PROJECTS * TREES_EACH, "and every tree was enumerated");
  // THE ASSERTION THE ROW ASKS FOR: no single hold over the limit. With the turnover hooks wired to a 300 ms hold,
  // this is red for a pass that still calls them (which is what the boot did before this change), and it is the same
  // measurement the panel's own loop-lag sampler makes.
  assert.ok(
    loop.max < BOOT_STALL_LIMIT_MS,
    `the longest hold was ${Math.round(loop.max)}ms, over the ${BOOT_STALL_LIMIT_MS}ms the boot may hold the loop`,
  );
  assert.ok(loop.samples >= 10, `the sampler ran across the pass (${loop.samples} sample(s)), so the max above is a measurement and not a gap`);
  // The turnover reads are OFF the boot by design (a spawn cannot be chunked, only kept off the pass); the tick's
  // normal pass does them. This is the removal, asserted rather than described.
  assert.equal(calls.turnover, 0, "a boot pass does not read the turnover registry");
  // Chunking is visible: every phase boundary and every project boundary took a turn, so a 10-project fleet cannot
  // report single digits.
  assert.ok(report.slices >= list.length, `the pass took ${report.slices} slice(s) for ${list.length} project(s)`);
  assert.ok(report.totalMs >= 0 && report.at, "bootMs and the moment are on the report");
});

test("the boot's numbers reach /api/build's shape: bootMs, the phases, and the slice count", async () => {
  const { scheduler } = harness({ projects: 4, treesEach: 5 });
  const before = bootTimingOf(scheduler);
  assert.equal(before.bootMs, null, "before a pass there is nothing to report, and it says so rather than guessing");
  assert.ok(before.phases && before.phases.metaMs === 0, "the phase keys exist even when empty");

  const report = await scheduler.bootPass();
  const boot = bootTimingOf(scheduler);
  assert.equal(boot.bootMs, report.totalMs, "the panel reads the same bootMs the log line printed");
  assert.equal(bootTimingOf(report).bootMs, report.totalMs, "and the report object alone answers the same");
  assert.equal(boot.projects, 4);
  assert.equal(boot.trees, 20);
  assert.ok(boot.slices > 0, "and how many times it handed the loop back");
  for (const key of ["metaMs", "reconcileMs", "boardMs", "remoteMs", "rowsMs"]) {
    assert.ok(Number.isFinite(boot.phases[key]) && boot.phases[key] >= 0, `phase ${key} is a number`);
  }
  assert.equal(boot.sliceMs, BOOT_SLICE_MS);
  assert.equal(boot.stallLimitMs, BOOT_STALL_LIMIT_MS);
  assert.ok(boot.slowest.length > 0, "the heaviest projects are named");
});

test("a background pass still reads the turnover registry, and gives the loop a turn before each read", async () => {
  const { scheduler, calls } = harness({ projects: 2, treesEach: 3 });
  // A 1 ms timer is the "is the loop alive" probe: it can only fire if the pass hands the loop back between the two
  // turnover reads, which are 300 ms holds each.
  let ticks = 0;
  const probe = setInterval(() => {
    ticks += 1;
  }, 1);
  let ticksAtFirst = 0;
  let ticksAtSecond = 0;
  try {
    const prune = scheduler.pruneTurnover;
    const check = scheduler.checkTurnover;
    scheduler.pruneTurnover = async (project) => {
      if (calls.turnover === 0) ticksAtFirst = ticks;
      return prune(project);
    };
    scheduler.checkTurnover = async (project) => {
      if (ticksAtSecond === 0) ticksAtSecond = ticks;
      return check(project);
    };
    await scheduler.fullPass({ rows: false });
  } finally {
    clearInterval(probe);
  }
  assert.equal(calls.turnover, 4, "both reads ran for both projects");
  assert.ok(ticksAtSecond > ticksAtFirst, `the loop ran between the prune and the check (${ticksAtFirst} -> ${ticksAtSecond} tick(s))`);
});
