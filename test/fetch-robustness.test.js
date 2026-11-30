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
import test from "node:test";

import { Scheduler } from "../lib/scheduler.js";

function harness({ fail = true } = {}) {
  const calls = [];
  const patches = [];
  const fake = {
    cfg: { fetchSeconds: 600 },
    hosts: null,
    lastFetch: new Map(),
    lastFetchFailed: new Map(),
    stats: { fetches: 0 },
    store: { patchProject: (name, patch) => patches.push({ name, patch }) },
    gitIn: async (cwd, args) => {
      calls.push({ cwd, args });
      return fail ? { ok: false, err: "fatal: Authentication failed for 'https://git.sefl.com/scm/citdev/sales-territory-poc.git/'" } : { ok: true, out: "" };
    },
  };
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
