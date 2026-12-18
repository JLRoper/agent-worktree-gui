// THE FETCH PASS DIALS ONE HOST AT A PACE (queue row 1269).
//
// The pass has always started its LANES a few hundred ms apart (`fetchStaggerMs`), but nothing spaced the DIALS:
// four lanes reaching one host were four SSH handshakes in the same second, and 112 projects on git.sefl.com at
// fetchSeconds 1800 could burst hard enough that a host which was already flapping read the burst as a brute-force
// attempt to the LAN sensor. lib/scheduler.js now holds one `hostDialAt` entry per host and claims the host's next
// slot before every new dial, the transient retry included.
//
// This file drives the real `fetchPass()` and `maybeFetch()` with a stub git, so what is asserted is the scheduler's
// own pacing rather than a timer:
//
//   - three projects on one host dial one interval apart, and all three complete;
//   - a project on another host dials at once while the first host is in flight and a second project on it waits in
//     the gate, and a host with no recent dial waits for nothing;
//   - the transient retry goes through the same gate (its gap is the interval, not fetchRetryMs) and still happens.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

import { DEFAULT_SEED_FILE, Hosts } from "../lib/hosts.js";
import * as remoteStatus from "../lib/remote-status.js";
import { reset as resetAuthHold } from "../lib/auth-hold.js";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";

// The interval the gate is given in these tests, and the floor a spacing assertion accepts. Timers may fire a few
// ms early; 90 of 120 is still a gap no two ungated dials could produce.
const INTERVAL = 120;
const SPACED = 90;

beforeEach(() => {
  remoteStatus.reset();
  resetAuthHold();
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The real Hosts document (hosts.seed.json) is what resolves a project's remoteUrl to a host id, exactly as the
// panel does: git.sefl.com answers `sefl-bitbucket`, github.com answers `github`.
function harness({ projects, answer = null, cfg = {} } = {}) {
  const store = new Store();
  for (const project of projects) {
    store.ensureProject(project);
    store.patchProject(project.name, { path: project.path, remote: project.remote, mainBranch: project.mainBranch });
  }
  const starts = [];
  const scheduler = new Scheduler({
    config: {
      projects,
      // 0 means "always due": every project in this file wants its fetch on the pass that runs.
      fetchSeconds: 0,
      fetchConcurrency: 4,
      fetchStaggerMs: 0,
      fetchPassSeconds: 30,
      fetchHostIntervalMs: INTERVAL,
      scanMode: "all",
      threads: 1,
      ...cfg,
    },
    store,
    pool: { isBusy: () => false, meta: async () => ({ meta: {}, trees: [] }), run: async () => null },
    getProjects: () => projects,
    hosts: new Hosts({ file: null, seedFile: DEFAULT_SEED_FILE }),
    traffic: { hasPending: () => false },
  });
  // The stub git. Every entry is a dial: it is recorded before the answer, because the spacing is between the
  // starts of the fetches and not between their endings.
  scheduler.gitIn = async (cwd) => {
    starts.push({ cwd, at: Date.now() });
    return answer ? answer(cwd) : { ok: true, out: "" };
  };
  return { scheduler, store, starts };
}

const onSefl = (name) => ({
  name,
  path: `fixture/${name}`,
  remote: "origin",
  remoteUrl: `ssh://git@git.sefl.com/it/${name}.git`,
  mainBranch: "main",
  tier: "recent",
});

const onGithub = (name) => ({
  name,
  path: `fixture/${name}`,
  remote: "origin",
  remoteUrl: `git@github.com:JLRoper/${name}.git`,
  mainBranch: "main",
  tier: "recent",
});

test("three projects on one host dial one interval apart and all three complete", async () => {
  const projects = [onSefl("alpha"), onSefl("beta"), onSefl("gamma")];
  const { scheduler, starts } = harness({ projects });

  await scheduler.fetchPass();

  assert.equal(starts.length, 3, "each project was dialled exactly once");
  const times = starts.map((s) => s.at).sort((a, b) => a - b);
  for (let i = 1; i < times.length; i += 1) {
    const gap = times[i] - times[i - 1];
    assert.ok(gap >= SPACED, `dial ${i + 1} started ${gap}ms after the one before it; the gate's interval is ${INTERVAL}ms`);
  }
  assert.equal(scheduler.stats.fetches, 3, "all three fetches completed");
  for (const project of projects) {
    assert.ok(scheduler.lastFetch.has(project.path), `${project.name} carries the success stamp`);
  }
});

test("a second host is not delayed by a held one, and a quiet host waits for nothing", async () => {
  const slow = onSefl("slow");
  const queued = onSefl("queued");
  const other = onGithub("other");
  const { scheduler } = harness({
    projects: [slow, queued, other],
    answer: async (cwd) => {
      // The first dial holds its lane long enough that the second project on the host is still waiting in the gate
      // when the other host is asked.
      if (String(cwd).endsWith("slow")) await sleep(INTERVAL * 2);
      return { ok: true, out: "" };
    },
  });

  const slowFetch = scheduler.maybeFetch(slow, true);
  const queuedFetch = scheduler.maybeFetch(queued, true);
  await sleep(20);
  assert.equal(scheduler.hostDialAt.size, 1, "the first host has one entry while its dial is in flight");

  const t0 = Date.now();
  await scheduler.maybeFetch(other, true);
  const waited = Date.now() - t0;
  assert.ok(waited < INTERVAL / 2, `the quiet host's dial waited ${waited}ms behind the held host`);

  await Promise.all([slowFetch, queuedFetch]);
  assert.equal(scheduler.hostDialAt.size, 2, "the gate holds one entry per host, no more");
  assert.equal(scheduler.stats.fetches, 3, "all three complete");
});

test("the transient retry is spaced by the gate and still happens", async () => {
  const reset = onSefl("reset");
  let calls = 0;
  const starts = [];
  const { scheduler } = harness({
    projects: [reset],
    // Far below the gate's interval: if the retry fired on fetchRetryMs the two dials would be 10ms apart.
    cfg: { fetchRetryMs: 10 },
    answer: () => {
      calls += 1;
      starts.push(Date.now());
      return calls === 1
        ? { ok: false, out: "", err: "kex_exchange_identification: read: Connection reset by peer" }
        : { ok: true, out: "" };
    },
  });

  await scheduler.fetchPass();

  assert.equal(calls, 2, "the transient reset still got its one retry");
  const gap = starts[1] - starts[0];
  assert.ok(gap >= SPACED, `the retry started ${gap}ms after the first attempt; the gate's interval is ${INTERVAL}ms`);
  assert.equal(scheduler.stats.fetches, 1, "the retry's success is the fetch");
});
