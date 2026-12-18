// A REFUSED SSH KEY STOPS BEING REDIALLED, PER PROJECT (queue row 1268).
//
// The panel's fetch pass dials every ssh remote with the reader's own identity on the fetch cadence. An auth
// refusal was deliberately outside the HOST hold (a per-repo answer must not mute a host), and it was answered by
// the same handshake every cadence for ever until a host sensor counted the repeats as a brute-force attempt.
// lib/auth-hold.js holds the PROJECT instead: two consecutive refusals, then the host hold's own doubling rule
// (one minute, two, four ...) with a twelve hour ceiling, and a note that names the refusal and the minutes left.
//
// What this file pins:
//   * two consecutive refusals and the third pass spawns no git for that project, with the note naming the
//     refusal and its minutes left;
//   * a fetch that answers clears the count, the hold and the note;
//   * another project on the SAME host is still dialled (the host is not held);
//   * a person clearing the note ends the hold and the next pass is the probe;
//   * the window doubles per refusal and stops at the ceiling.
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Scheduler } from "../lib/scheduler.js";
import {
  configure,
  reset as resetAuth,
  heldFor,
  failuresFor,
  failed as authFailed,
  AUTH_HOLD_MAX_MS,
} from "../lib/auth-hold.js";
import { heldBack as hostHeld, failed as hostFailed, reset as resetHosts, configure as configureHosts } from "../lib/remote-backoff.js";

// The real shape git prints for a refused key: ssh's line first, then git's own sentence. The second line is what
// puts the failure in the transient list, which is why a refusal used to be retried once before it was recorded.
const PUBLICKEY = "git@git.sefl.com: Permission denied (publickey).\nfatal: Could not read from remote repository.";

const HOSTS = {
  projects: { alpha: { host: "sefl-bitbucket" }, beta: { host: "sefl-bitbucket" } },
  hosts: {},
};

const alpha = { name: "alpha", path: join(tmpdir(), "auth-hold-alpha"), remote: "origin" };
const beta = { name: "beta", path: join(tmpdir(), "auth-hold-beta"), remote: "origin" };

let at = 1_000_000_000;
configure({ clock: () => at, sink: () => {} });
configureHosts({ clock: () => at, sink: () => {} });

function harness({ err = PUBLICKEY } = {}) {
  const calls = [];
  const patches = [];
  const notes = new Map();
  const store = {
    patchProject(name, patch) {
      patches.push({ name, patch });
      if ("fetchNote" in patch) notes.set(name, patch.fetchNote);
    },
    fetchNoteFor: (name) => notes.get(name) ?? "",
  };
  const fake = {
    cfg: { fetchSeconds: 600, fetchRetryMs: 10 },
    hosts: HOSTS,
    lastFetch: new Map(),
    lastFetchFailed: new Map(),
    // The per-host dial gate's book (queue row 1269): a bare fake carries it exactly as a Scheduler does.
    hostDialAt: new Map(),
    stats: { fetches: 0, fetchSkips: 0 },
    store,
    gitIn: async (cwd, args) => {
      calls.push({ cwd, args });
      return err ? { ok: false, err } : { ok: true, out: "" };
    },
  };
  // `maybeFetch` reaches the prototype's `dialGate` (queue row 1269), so the fake has to be a Scheduler as far as
  // the method lookup is concerned; its fields are still the ones set above, and no constructor runs.
  Object.setPrototypeOf(fake, Scheduler.prototype);
  return { fake, calls, patches, notes };
}

const maybeFetch = (fake, project, force = false) => Scheduler.prototype.maybeFetch.call(fake, project, force);

test("two consecutive refusals hold the project: the third pass spawns no git, and the note names the refusal and its minutes", async () => {
  resetAuth();
  resetHosts();
  const { fake, calls, notes } = harness();

  await maybeFetch(fake, alpha); // refusal 1, on the cadence
  assert.equal(calls.length, 1);
  assert.match(notes.get("alpha"), /the SSH key was refused/, "the first refusal is named on the row");
  assert.equal(heldFor(alpha.path), false, "one refusal holds nothing");

  // The Fetch button's probe is a deliberate second attempt: it counts as the second consecutive refusal.
  await maybeFetch(fake, alpha, true);
  assert.equal(calls.length, 2);
  assert.equal(failuresFor(alpha.path), 2);
  const held = heldFor(alpha.path);
  assert.ok(held, "the second consecutive refusal holds the project");
  assert.equal(held.ms, 60_000, "it starts at the host hold's one minute");

  await maybeFetch(fake, alpha); // the third pass
  assert.equal(calls.length, 2, "the third pass spawned no git for the held project");
  assert.equal(fake.stats.fetchSkips, 1, "the pass counted the skip instead of silently spending the cadence");
  assert.match(notes.get("alpha"), /the SSH key was refused/, "the row still names the refusal");
  assert.match(notes.get("alpha"), /1 min left/, "and says how long the hold has left");
});

test("a fetch that answers clears the count, the hold and the note", async () => {
  resetAuth();
  resetHosts();
  const { fake, calls, notes } = harness();
  await maybeFetch(fake, alpha);
  await maybeFetch(fake, alpha, true);
  assert.ok(heldFor(alpha.path));

  fake.gitIn = async (cwd, args) => {
    calls.push({ cwd, args });
    return { ok: true, out: "" };
  };
  await maybeFetch(fake, alpha, true); // the probe answers
  assert.equal(heldFor(alpha.path), false, "the hold is gone");
  assert.equal(failuresFor(alpha.path), 0, "the consecutive count starts over");
  assert.equal(notes.get("alpha"), null, "the row's note is cleared");

  // A fresh refusal after the success is a FIRST refusal again: it must not hold on its own.
  fake.gitIn = async (cwd, args) => {
    calls.push({ cwd, args });
    return { ok: false, err: PUBLICKEY };
  };
  await maybeFetch(fake, alpha, true);
  assert.equal(failuresFor(alpha.path), 1);
  assert.equal(heldFor(alpha.path), false, "the count really started over");
});

test("another project on the same host is still dialled while one is held", async () => {
  resetAuth();
  resetHosts();
  const { fake, calls } = harness();
  await maybeFetch(fake, alpha);
  await maybeFetch(fake, alpha, true);
  assert.ok(heldFor(alpha.path), "alpha is held");

  await maybeFetch(fake, beta); // a normal pass for the other repo on the same host
  assert.equal(calls.length, 3, "beta was dialled");
  assert.equal(calls.at(-1).cwd, beta.path);
  assert.equal(heldFor(beta.path), false, "beta is not held by alpha's refusal");
  assert.equal(hostHeld("sefl-bitbucket"), false, "and the host is not held either");
});

test("a person clearing the note ends the hold, and the next pass is the probe", async () => {
  resetAuth();
  resetHosts();
  const { fake, calls, notes } = harness();
  await maybeFetch(fake, alpha);
  await maybeFetch(fake, alpha, true);
  assert.ok(heldFor(alpha.path));

  fake.store.patchProject("alpha", { fetchNote: null }); // what clearing the note does
  await maybeFetch(fake, alpha); // a normal pass
  assert.equal(heldFor(alpha.path), false, "clearing the note cleared the hold");
  assert.equal(calls.length, 3, "and that pass was the probe, not a skipped one");
  assert.match(notes.get("alpha"), /the SSH key was refused/, "its refusal is recorded again from the first one");
  assert.equal(failuresFor(alpha.path), 1);
});

test("the window is the host hold's own doubling, then climbs to the twelve hour ceiling", () => {
  resetAuth();
  resetHosts();
  const authSteps = [];
  const hostSteps = [];
  authFailed(alpha.path, { reason: PUBLICKEY, at });
  hostFailed("sefl-bitbucket", PUBLICKEY); // a host failure at the same instant, for the parity comparison
  assert.equal(heldFor(alpha.path), false, "nothing before the second");
  assert.equal(hostHeld("sefl-bitbucket"), false);

  // Five more failures, each a full day apart so every round is a fresh probe: the two books must agree minute for
  // minute on the windows both of them have (the host hold stops at half an hour, this one keeps climbing).
  for (let i = 0; i < 5; i += 1) {
    at += 24 * 60 * 60_000;
    authSteps.push(authFailed(alpha.path, { reason: PUBLICKEY, at }).holdMs);
    hostFailed("sefl-bitbucket", PUBLICKEY);
    hostSteps.push(hostHeld("sefl-bitbucket").ms);
  }
  assert.deepEqual(authSteps, hostSteps, "the same doubling as the host hold");
  assert.deepEqual(authSteps, [60_000, 120_000, 240_000, 480_000, 960_000]);

  let last = 0;
  for (let i = 0; i < 8; i += 1) {
    at += 24 * 60 * 60_000;
    last = authFailed(alpha.path, { reason: PUBLICKEY, at }).holdMs;
  }
  assert.equal(last, AUTH_HOLD_MAX_MS, "the ceiling is twelve hours");
  assert.equal(AUTH_HOLD_MAX_MS, 12 * 60 * 60_000);
});
