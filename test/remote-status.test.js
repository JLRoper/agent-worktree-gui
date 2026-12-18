// A REMOTE THAT RESETS THE HANDSHAKE GOES ON A BACKOFF (queue row 1246).
//
// The row measured ten projects on this host answering every fetch with `kex_exchange_identification: read:
// Connection reset by peer`, and a fetch pass that spent its budget on them every pass. lib/remote-status.js is the
// book: a remote whose fetch answers a reset or a kex failure is skipped for the next N passes (N doubles on the next
// failure, capped), and the count and reason are named on /api/build.
//
// This file drives the real `fetchPass()` and `maybeFetch()` with a stub git, so what is asserted is the scheduler's
// own decision to dial or not to dial:
//
//   - a reset puts the remote on the book, named with its failure count and reason;
//   - the next N passes do not dial it at all, and the skips are counted;
//   - the pass after the window probes it exactly once (no retry behind the probe), and a second failure widens the
//     window instead of restarting it;
//   - a healthy remote is never held, and a per-repo answer (an auth refusal) is not a reset shape.
import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_SEED_FILE, Hosts } from "../lib/hosts.js";
import * as remoteStatus from "../lib/remote-status.js";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";

const KEX = "kex_exchange_identification: read: Connection reset by peer";

function harness({ backoffPasses = 3, answer = {} } = {}) {
  remoteStatus.reset();
  remoteStatus.configure({ backoffPasses, maxBackoffPasses: 8, clock: () => Date.now(), sink: () => {} });

  const store = new Store();
  const projects = [
    { name: "flaky", path: "C:/fixture/flaky", remote: "origin", mainBranch: "main", tier: "recent" },
    { name: "healthy", path: "C:/fixture/healthy", remote: "origin", mainBranch: "main", tier: "recent" },
  ];
  for (const project of projects) {
    store.ensureProject(project);
    store.patchProject(project.name, { path: project.path, remote: project.remote, mainBranch: project.mainBranch });
  }
  const calls = [];
  const scheduler = new Scheduler({
    config: {
      projects,
      // 0 means "always due": every pass wants every repo, which is the shape that spent the budget.
      fetchSeconds: 0,
      fetchRetryMs: 200,
      fetchConcurrency: 1,
      fetchStaggerMs: 0,
      fetchPassSeconds: 30,
      scanMode: "all",
      threads: 1,
    },
    store,
    pool: { isBusy: () => false, meta: async () => ({ meta: {}, trees: [] }), run: async () => null },
    getProjects: () => projects,
    hosts: new Hosts({ file: null, seedFile: DEFAULT_SEED_FILE }),
    traffic: { hasPending: () => false },
  });
  // The stub git: the flaky remote answers KEX until `answer.flaky` says otherwise, the healthy one always fetches.
  scheduler.gitIn = async (cwd) => {
    calls.push(cwd);
    if (String(cwd).endsWith("flaky") && answer.flaky !== "ok") return { ok: false, out: "", err: KEX };
    return { ok: true, out: "" };
  };
  return { scheduler, store, calls, projects };
}

const flakyCalls = (calls) => calls.filter((cwd) => String(cwd).endsWith("flaky")).length;
const healthyCalls = (calls) => calls.filter((cwd) => String(cwd).endsWith("healthy")).length;

test("a reset puts the remote on the book, named with its count and reason", async () => {
  const { scheduler, calls } = harness();
  await scheduler.fetchPass();

  // The first failure a remote ever makes still gets its one retry (a burst reset is transient), so the pass saw two
  // attempts - and the second is the one that put it on the book.
  assert.equal(flakyCalls(calls), 2, "the first failure is retried once, as it always was");
  const book = remoteStatus.snapshot();
  assert.equal(book.held.length, 1, "exactly one remote is named");
  const entry = book.held[0];
  assert.match(entry.project, /flaky$/, "and it is the flaky one");
  assert.equal(entry.failures, 1, "with its failure count");
  assert.match(entry.reason, /kex_exchange_identification/, "and the reason the remote gave");
  assert.equal(entry.windowPasses, 3, "the window is the configured N passes");
  assert.equal(entry.held, true);
  assert.equal(scheduler.stats.fetchSkips, 0, "the pass that failed has not skipped anything yet");
});

test("the next N passes do not dial it, and the skips are counted", async () => {
  const { scheduler, calls } = harness();
  await scheduler.fetchPass(); // pass 1: the failure
  const afterFirst = flakyCalls(calls);

  for (let i = 0; i < 3; i += 1) await scheduler.fetchPass(); // passes 2..4: inside the window
  assert.equal(flakyCalls(calls), afterFirst, "the flaky remote was not dialed once inside the window");
  assert.equal(healthyCalls(calls), 4, "the healthy remote was fetched on every pass");
  assert.equal(scheduler.stats.fetchSkips, 3, "three passes skipped it, and the count says so");
  assert.equal(scheduler.stats.fetchPasses, 4, "four passes ran");

  const entry = remoteStatus.snapshot().held.find((h) => /flaky$/.test(h.project));
  assert.equal(entry.skippedPasses, 3, "the book names how many passes the window cost");
  assert.equal(entry.passesLeft, 1, "one pass is left in the window");
  assert.equal(entry.held, true, "so the pass after it is the probe");
});

test("the pass after the window probes once and widens the window on a second failure", async () => {
  const { scheduler, calls } = harness();
  await scheduler.fetchPass();
  for (let i = 0; i < 3; i += 1) await scheduler.fetchPass();
  const before = flakyCalls(calls);

  await scheduler.fetchPass(); // the probe
  assert.equal(flakyCalls(calls) - before, 1, "the probe is exactly one attempt, with no retry behind it");
  const entry = remoteStatus.snapshot().held.find((h) => /flaky$/.test(h.project));
  assert.equal(entry.failures, 2, "the second failure is counted");
  assert.equal(entry.windowPasses, 6, "and the window widened to 2N rather than starting over at N");
  assert.equal(entry.held, true);
});

test("an answer clears the book, and a per-repo answer is never a reset shape", async () => {
  const { scheduler, calls } = harness({ answer: { flaky: "ok" } });
  await scheduler.fetchPass();
  assert.equal(remoteStatus.snapshot().held.length, 0, "a healthy fetch names nobody");
  assert.equal(flakyCalls(calls), 1);

  // The classifier: the handshake shapes hold, the fixable per-repo answers do not.
  for (const text of [KEX, "Connection reset by peer", "ssh_exchange_identification: Connection closed by remote host", "write: Broken pipe"]) {
    assert.equal(remoteStatus.isResetShape(text), true, `"${text}" is a reset shape`);
  }
  for (const text of ["remote: HTTP Basic: Access denied", "Repository not found", "could not resolve host: nowhere.invalid", "no token in BITBUCKET_SEFL_TOKEN"]) {
    assert.equal(remoteStatus.isResetShape(text), false, `"${text}" is not a reset shape`);
  }
  // And a remote the reader forces is dialed even while the book holds it: a deliberate act is the probe.
  const forced = harness({ answer: { flaky: "ok" } });
  remoteStatus.openPass();
  remoteStatus.failed(forced.projects[0].path, { remote: "origin", reason: KEX });
  assert.ok(remoteStatus.heldFor(forced.projects[0].path), "held for the timer");
  await forced.scheduler.fetchPass({ force: true });
  assert.equal(flakyCalls(forced.calls), 1, "a forced pass dials the held remote");
  assert.equal(remoteStatus.snapshot().held.length, 0, "and its answer clears the book");
});
