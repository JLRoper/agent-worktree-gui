// TWO FETCH FAILURES, ONCE EACH PER CADENCE: a private HTTPS origin with no credential and a host that resets
// failed on every pass of the 2026-11-30 boot. lib/scheduler.js now holds a failed project for the fetch cadence and
// fetches a SEFL HTTPS origin through the SSH rewrite.
//
// What this file pins:
//   * a failed fetch is not dialled again on the timer inside the cadence, while the reader's Fetch button still probes;
//   * the SEFL HTTPS origin is fetched with git's `insteadOf` rewrite (the other hosts untouched);
//   * a success clears the failure stamp and a later failure re-arms it.
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { beforeEach } from "node:test";

import { Scheduler } from "../lib/scheduler.js";
import { reset as resetRemoteStatus } from "../lib/remote-status.js";
import { reset as resetAuthHold } from "../lib/auth-hold.js";

// Each test starts from a clean book. The fetch path keeps three module-level books now (the host hold, the reset
// book and the per-project refusal book, row 1268), and they are keyed by the checkout path: this file reuses one
// `project` path for every test, so a reset shape left behind by one test used to hold the next one out and read as
// "the retry never happened" (inherited red on main, repaired here with row 1268).
beforeEach(() => {
  resetRemoteStatus();
  resetAuthHold();
});

function harness({ fail = true } = {}) {
  const calls = [];
  const patches = [];
  const fake = {
    cfg: { fetchSeconds: 600, fetchRetryMs: 200 },
    hosts: null,
    lastFetch: new Map(),
    lastFetchFailed: new Map(),
    // The per-host dial gate's book (queue row 1269): a bare fake carries it exactly as a Scheduler does.
    hostDialAt: new Map(),
    stats: { fetches: 0 },
    store: { patchProject: (name, patch) => patches.push({ name, patch }) },
    gitIn: async (cwd, args) => {
      calls.push({ cwd, args });
      return fail ? { ok: false, err: "fatal: Authentication failed for 'https://git.sefl.com/scm/citdev/sales-territory-poc.git/'" } : { ok: true, out: "" };
    },
  };
  // `maybeFetch` reaches the prototype's `dialGate` (queue row 1269), so the fake has to be a Scheduler as far as
  // the method lookup is concerned; its fields are still the ones set above, and no constructor runs.
  Object.setPrototypeOf(fake, Scheduler.prototype);
  return { fake, calls, patches };
}

const project = { name: "proj", path: join(tmpdir(), "proj"), remote: "origin" };

test("a failed fetch is not dialled again inside the cadence, and the Fetch button still probes", async () => {
  const { fake, calls, patches } = harness();
  await Scheduler.prototype.maybeFetch.call(fake, project);
  assert.equal(calls.length, 1);
  assert.match(patches.at(-1).patch.fetchNote, /Authentication failed/, "the row carries the failure");
  await Scheduler.prototype.maybeFetch.call(fake, project);
  assert.equal(calls.length, 1, "the timer holds the failed project for the cadence");
  await Scheduler.prototype.maybeFetch.call(fake, project, true);
  assert.equal(calls.length, 2, "a deliberate Fetch button still probes");
});

test("the SEFL HTTPS origin is fetched through git's SSH rewrite", async () => {
  const { fake, calls, patches } = harness({ fail: false });
  await Scheduler.prototype.maybeFetch.call(fake, project);
  assert.deepEqual(calls[0].args.slice(0, 2), ["-c", "url.git@git.sefl.com:.insteadOf=https://git.sefl.com/scm/"]);
  assert.equal(calls[0].args[2], "fetch");
  assert.equal(fake.stats.fetches, 1);
  assert.equal(fake.lastFetchFailed.has(project.path), false);
  assert.equal(patches.at(-1).patch.fetchNote, null, "the note clears on success");
});

test("a success clears the failure stamp and a later failure re-arms it", async () => {
  const { fake, calls } = harness();
  await Scheduler.prototype.maybeFetch.call(fake, project);
  assert.equal(fake.lastFetchFailed.size, 1);
  fake.gitIn = async (cwd, args) => {
    calls.push({ cwd, args });
    return { ok: true, out: "" };
  };
  await Scheduler.prototype.maybeFetch.call(fake, project, true);
  assert.equal(fake.lastFetchFailed.has(project.path), false, "the success clears the cooldown");
  fake.gitIn = async (cwd, args) => {
    calls.push({ cwd, args });
    return { ok: false, err: "Connection reset by 10.243.19.152 port 22" };
  };
  await Scheduler.prototype.maybeFetch.call(fake, project, true);
  assert.equal(fake.lastFetchFailed.has(project.path), true, "a later failure re-arms it");
});

test("a transient SSH reset is retried once before it is recorded", async () => {
  let calls = 0;
  const patches = [];
  const fake = {
    cfg: { fetchSeconds: 600, fetchRetryMs: 200 },
    hosts: null,
    lastFetch: new Map(),
    lastFetchFailed: new Map(),
    // The per-host dial gate's book (queue row 1269): a bare fake carries it exactly as a Scheduler does.
    hostDialAt: new Map(),
    stats: { fetches: 0 },
    store: { patchProject: (name, patch) => patches.push({ name, patch }) },
    gitIn: async () =>
      ++calls === 1
        ? { ok: false, err: "kex_exchange_identification: read: Connection reset by peer" }
        : { ok: true, out: "" },
  };
  Object.setPrototypeOf(fake, Scheduler.prototype);
  await Scheduler.prototype.maybeFetch.call(fake, project);
  assert.equal(calls, 2, "the transient reset got one retry");
  assert.equal(fake.stats.fetches, 1);
  assert.equal(fake.lastFetchFailed.has(project.path), false);
  assert.equal(patches.at(-1).patch.fetchNote, null);
});

test("a fetch pass starts its lanes apart instead of in one tick", async () => {
  const starts = [];
  const fake = {
    cfg: { fetchSeconds: 600, fetchConcurrency: 2, fetchStaggerMs: 25 },
    fetching: false,
    lastFetch: new Map(),
    lastFetchFailed: new Map(),
    // The per-host dial gate's book (queue row 1269): a bare fake carries it exactly as a Scheduler does.
    hostDialAt: new Map(),
    // `fetchPass` counts the pass itself (lib/remote-status.js opens it there), so the fake carries the stats a
    // Scheduler always has; without them this test threw before it spawned a lane (inherited red on main, row 1268).
    stats: { fetchPasses: 0, fetchSkips: 0 },
    getProjects: () => [
      { name: "a", path: "a", remote: "origin", tier: "recent" },
      { name: "b", path: "b", remote: "origin", tier: "recent" },
    ],
    projectTier: () => "recent",
    maybeFetch: async () => {
      starts.push(Date.now());
      // A real fetch holds its lane for at least a handshake; an instant stub lets the first lane drain the whole
      // queue before the staggered second lane wakes, which would test nothing about the stagger.
      await new Promise((resolve) => setTimeout(resolve, 80));
    },
  };
  // `fetchPass` asks the prototype for its own pieces - the dial gate's book above, and the budget it sizes from the
  // queue and the hosts' paces (queue row 1081) - so the fake has to be a Scheduler as far as the method lookup is
  // concerned. Its fields are still the ones set here, and no constructor runs.
  Object.setPrototypeOf(fake, Scheduler.prototype);
  await Scheduler.prototype.fetchPass.call(fake);
  assert.equal(starts.length, 2);
  assert.ok(starts[1] - starts[0] >= 15, `lanes started ${starts[1] - starts[0]}ms apart`);
});
