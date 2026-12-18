// THE FETCH PASS DIALS ONE HOST AT A PACE, AND EACH HOST HAS ITS OWN (queue rows 1269 and 1081).
//
// The pass has always started its LANES a few hundred ms apart (`fetchStaggerMs`), but nothing spaced the DIALS:
// four lanes reaching one host were four SSH handshakes in the same second, and 112 projects on git.sefl.com at
// fetchSeconds 1800 could burst hard enough that a host which was already flapping read the burst as a brute-force
// attempt to the LAN sensor. lib/scheduler.js holds one `hostDialAt` entry per host and claims the host's next slot
// before every new dial, the transient retry included.
//
// Row 1081 is the second half: 400 ms is 150 connections a minute and git.sefl.com takes about eighteen to twenty
// before it resets at the banner, so the ONE pace was still wrong for the ONE host that resets. The pace now comes
// from the host's record (`dialIntervalMs`, hosts.seed.json), 400 ms stays the fleet default for every other host, and
// the pass budget is sized by the queue at those paces so a 786 s sweep is not cut off by a flat 60 s deadline.
//
// This file drives the real `fetchPass()` and `maybeFetch()` with a stub git, so what is asserted is the scheduler's
// own pacing rather than a timer:
//
//   - the shipped seed gives git.sefl.com six seconds and every other host the fleet default, and a flat configured
//     pace does not unpace the host that names its own;
//   - three projects on one host dial one interval apart, and all three complete;
//   - a project on another host dials at once while the first host is in flight and a second project on it waits in
//     the gate, and a host with no recent dial waits for nothing;
//   - the transient retry goes through the same gate (its gap is the host's interval, not fetchRetryMs) and still
//     happens;
//   - the pass budget is the queue at the hosts' paces (131 projects at 6 s is 786 s), capped at the fetch cycle, and
//     the pass's own deadline is that number rather than the flat `fetchPassSeconds`.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { readFileSync } from "node:fs";

import { DEFAULT_SEED_FILE } from "../lib/hosts.js";
import * as remoteStatus from "../lib/remote-status.js";
import { reset as resetAuthHold } from "../lib/auth-hold.js";
import { Scheduler, hostDialInterval } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";

// The interval these tests give git.sefl.com's record, and the floor a spacing assertion accepts. Timers may fire a
// few ms early; 90 of 120 is still a gap no two ungated dials could produce.
const INTERVAL = 120;
const SPACED = 90;

beforeEach(() => {
  remoteStatus.reset();
  resetAuthHold();
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SEED = JSON.parse(readFileSync(DEFAULT_SEED_FILE, "utf8"));

// THE PACE IS A FIELD OF THE HOST RECORD, so a test gives the host one instead of a config number: the shipped seed's
// own document, with the pace under test written onto the records that need it. `keepSeedPace` leaves the shipped
// numbers alone, which is what the arithmetic test reads.
function seedDoc({ sefl = INTERVAL, github = null, keepSeedPace = false } = {}) {
  const doc = JSON.parse(JSON.stringify(SEED));
  if (!keepSeedPace) {
    doc.hosts["sefl-bitbucket"].dialIntervalMs = sefl;
    if (github === null) delete doc.hosts.github.dialIntervalMs;
    else doc.hosts.github.dialIntervalMs = github;
  }
  return doc;
}

// The real Hosts document resolves a project's remoteUrl to a host id, exactly as the panel does: git.sefl.com answers
// `sefl-bitbucket`, github.com answers `github`.
function harness({ projects, answer = null, cfg = {}, doc = seedDoc() } = {}) {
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
      scanMode: "all",
      threads: 1,
      ...cfg,
    },
    store,
    pool: { isBusy: () => false, meta: async () => ({ meta: {}, trees: [] }), run: async () => null },
    getProjects: () => projects,
    hosts: doc,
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

test("the shipped seed paces git.sefl.com at six seconds and leaves every other host at 400 ms", () => {
  assert.equal(typeof SEED.hosts["sefl-bitbucket"].dialIntervalMs, "number", "the seed ships the field, not a note");
  assert.equal(hostDialInterval(SEED, {}, "sefl-bitbucket"), 6000, "ten dials a minute on the host that resets");
  assert.equal(hostDialInterval(SEED, {}, "github"), 400, "every other host keeps the pace this module always had");
  assert.equal(hostDialInterval(SEED, {}, "path:/some/unmapped"), 400, "a project no host record resolves is unpaced");
  assert.equal(
    hostDialInterval(SEED, { fetchHostIntervalMs: 400 }, "sefl-bitbucket"),
    6000,
    "a flat configured pace does not unpace the host that names its own",
  );
  assert.equal(hostDialInterval(SEED, { fetchHostIntervalMs: 1500 }, "github"), 1500, "a host that names none takes the install's pace");
  assert.equal(hostDialInterval(SEED, { fetchRetryMs: 300 }, "github"), 300, "and the old retry pause when that is all there is");
  assert.equal(hostDialInterval({ hosts: { "sefl-bitbucket": { dialIntervalMs: 0 } } }, {}, "sefl-bitbucket"), 0, "0 turns the gate off for that host");
  assert.equal(hostDialInterval({ hosts: { "sefl-bitbucket": { dialIntervalMs: "soon" } } }, {}, "sefl-bitbucket"), 400, "a pace that is not a number is no pace");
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
  // The two hosts are on DIFFERENT paces: git.sefl.com at a sixth of a second, github at the fleet's 400 ms. The
  // slow host's own chain must not delay the fast one, which is the rule the per-host map exists to keep.
  const { scheduler } = harness({
    projects: [slow, queued, other],
    doc: seedDoc({ sefl: INTERVAL, github: 400 }),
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

test("the pass budget is the queue at the hosts' pace, capped at the fetch cycle", () => {
  // The row's arithmetic, in the shipped numbers: 131 projects on git.sefl.com at its own six seconds.
  const fleet = Array.from({ length: 131 }, (_, i) => onSefl(`p${i}`));
  const { scheduler } = harness({ projects: fleet, doc: seedDoc({ keepSeedPace: true }), cfg: { fetchSeconds: 1800 } });
  assert.equal(scheduler.passBudgetMs(fleet), 786_000, "131 dials at 6 s is 786 s, inside the 1800 s cycle");
  assert.ok(scheduler.passBudgetMs(fleet) < 1800 * 1000, "and the sweep fits the cycle that made the queue due");

  // A configured budget above the paced cost still wins: an install that raised fetchPassSeconds keeps its number.
  const generous = harness({ projects: fleet, doc: seedDoc({ keepSeedPace: true }), cfg: { fetchSeconds: 1800, fetchPassSeconds: 900 } });
  assert.equal(generous.scheduler.passBudgetMs(fleet), 900_000, "the configured budget is a FLOOR, not a cap");

  // A cycle too short for the sweep is the one case the budget still cuts, and the rest stay due for the next pass.
  const tight = harness({ projects: fleet, doc: seedDoc({ keepSeedPace: true }), cfg: { fetchSeconds: 600 } });
  assert.equal(tight.scheduler.passBudgetMs(fleet), 600_000, "a sweep cannot run past the cycle that made it due");

  // Two hosts: the cost of both chains, because a lane dials one repo at a time.
  const mixed = [...fleet, ...Array.from({ length: 20 }, (_, i) => onGithub(`g${i}`))];
  const two = harness({ projects: mixed, doc: seedDoc({ keepSeedPace: true }), cfg: { fetchSeconds: 1800 } });
  assert.equal(two.scheduler.passBudgetMs(mixed), 786_000 + 20 * 400, "sefl's six seconds plus github's 400 ms");
});

test("the pass takes its deadline from passBudgetMs, so a paced sweep is not cut by the flat budget", async () => {
  const projects = Array.from({ length: 8 }, (_, i) => onSefl(`paced${i}`));
  const { scheduler, starts } = harness({
    projects,
    doc: seedDoc({ sefl: INTERVAL }),
    cfg: { fetchPassSeconds: 1, fetchSeconds: 1800 },
  });

  // The WIRE rather than the number (passBudgetMs's own arithmetic is asserted above, with the row's 786 s): a
  // deadline already gone stops the pass before its first dial, and one far enough ahead lets the whole queue through.
  // On the flat deadline this file replaced, a forced budget had no effect at all and all eight dials ran.
  scheduler.passBudgetMs = () => 0;
  await scheduler.fetchPass();
  assert.equal(starts.length, 0, "no dial starts past the pass's deadline");

  scheduler.passBudgetMs = () => 60_000;
  await scheduler.fetchPass();
  assert.equal(starts.length, 8, "every project in the queue was dialled");
  assert.equal(scheduler.stats.fetches, 8, "and every fetch completed");
  const times = starts.map((s) => s.at).sort((a, b) => a - b);
  for (let i = 1; i < times.length; i += 1) {
    const gap = times[i] - times[i - 1];
    assert.ok(gap >= SPACED, `dial ${i + 1} started ${gap}ms after the one before it; the host's interval is ${INTERVAL}ms`);
  }
});
