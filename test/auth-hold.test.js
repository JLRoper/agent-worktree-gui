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
//   * the window doubles per refusal and stops at the ceiling;
//   * EVERY decision is one line on the shared logger (queue row 1270): a skip with the minutes left and the
//     refusal count per pass, the probe allowed once per window, a hold taken, a hold extended with both windows,
//     and the two releases, the old wording kept;
//   * the book is cached in the state directory and a restart over it still holds the project, with its count, and
//     drops an entry whose hold already ended;
//   * a corrupt book is one line and an empty book, and the panel boots.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Scheduler } from "../lib/scheduler.js";
import {
  answered,
  cleared,
  configure,
  reset as resetAuth,
  heldFor,
  failuresFor,
  failed as authFailed,
  load,
  AUTH_HOLD_MAX_MS,
} from "../lib/auth-hold.js";
import { heldBack as hostHeld, failed as hostFailed, reset as resetHosts, configure as configureHosts } from "../lib/remote-backoff.js";
import { startPanel, waitFor } from "../tools/panel-testkit.mjs";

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

// ---- every decision is one line (queue row 1270) ---------------------------------------------------------------
// The hold is only worth taking if the log can say afterwards how many dials it saved. So: a skip per pass with the
// countdown in it, the probe allowed once per window, the hold taken, the hold extended with both windows, and the
// two releases. The wording of the three lines that already existed is pinned here too, because the reader's greps
// are part of the contract.
test("every decision is one line: skip, probe, hold, hold extended, and the two releases", () => {
  resetAuth();
  resetHosts();
  let clock = 2_000_000_000;
  const lines = [];
  configure({ clock: () => clock, sink: (line) => lines.push(line), warnSink: (line) => lines.push(line) });
  const count = (re) => lines.filter((line) => re.test(line)).length;

  // The second consecutive refusal is the HOLD TAKEN, in the sentence it has always used.
  authFailed(alpha.path, { reason: PUBLICKEY, at: clock });
  authFailed(alpha.path, { reason: PUBLICKEY, at: clock });
  assert.equal(count(/the project is held for 1 min \(refusal 2\)/), 1, "the hold line names the minutes and the refusal, in its old wording");

  // A pass that comes due inside the hold is the SKIP: one line per pass, with the minutes left and the count.
  clock += 30_000;
  assert.ok(heldFor(alpha.path, clock), "still held at half a minute");
  assert.equal(
    count(/fetch skipped for .*alpha: 1 min left on the auth hold after 2 refusal\(s\)/),
    1,
    "the skip names the project, the minutes left and the refusal count",
  );
  assert.ok(heldFor(alpha.path, clock), "the next pass is held too");
  assert.equal(count(/fetch skipped for /), 2, "a held project skipped on a second pass is a second line");

  // The hold ends: the pass it allows is the PROBE, and it is written once for that window.
  clock += 30_000;
  assert.equal(heldFor(alpha.path, clock), false, "the probe is allowed");
  assert.equal(count(/fetch probe for .*alpha: the auth hold ended after 2 refusal\(s\) - this pass is the probe/), 1);
  assert.equal(heldFor(alpha.path, clock + 1), false);
  assert.equal(count(/fetch probe for /), 1, "the same window's probe is one decision, not one per query");

  // A refusal inside a LIVE hold is the EXTENSION, and it names the old window and the new one.
  authFailed(beta.path, { reason: PUBLICKEY, at: clock });
  authFailed(beta.path, { reason: PUBLICKEY, at: clock });
  clock += 30_000;
  authFailed(beta.path, { reason: PUBLICKEY, at: clock });
  assert.equal(
    count(/fetch refused for .*beta: .*the hold extends from 1 min to 2 min \(refusal 3\)/),
    1,
    "the extension names the old window, the new one and the refusal count",
  );

  // A fetch that answers releases it, and a person clearing the note releases it: one line each, old wording kept.
  answered(alpha.path);
  assert.equal(count(/was accepted again after 2 refusal\(s\)/), 1, "the release by success keeps its wording");
  cleared(beta.path, "a person cleared the note");
  assert.equal(count(/is over: a person cleared the note/), 1, "the release by a person names the act");
  assert.equal(count(/^auth hold book:/), 0, "and no line was written about a book this test never attached");
});

// ---- the book survives a node restart (queue row 1270) --------------------------------------------------------
// A fresh module instance over the same file is what a node service restart is, so this is the real shape: write the
// hold, drop the module, load the file back, and the project is still held with the count that took it there.
test("a hold written to the state directory is still held, with its failure count, after a restart", async () => {
  resetAuth();
  const dir = mkdtempSync(join(tmpdir(), "auth-hold-restart-"));
  const file = join(dir, "state", "auth-holds.json");
  let clock = 3_000_000_000;
  const lines = [];
  configure({ clock: () => clock, sink: (line) => lines.push(line), warnSink: (line) => lines.push(line) });

  const opened = load({ file, at: clock });
  assert.equal(opened.loaded, 0);
  assert.match(lines.join("\n"), /no file at .*auth-holds\.json - starting with an empty book/, "a missing file is one line");

  authFailed(alpha.path, { remote: "origin", reason: PUBLICKEY, at: clock });
  authFailed(alpha.path, { remote: "origin", reason: PUBLICKEY, at: clock });
  clock += 30_000;
  assert.ok(heldFor(alpha.path, clock), "held in this process");
  assert.ok(existsSync(file), "the book was written on the change, not at shutdown");

  const saved = JSON.parse(readFileSync(file, "utf8"));
  const row = saved.holds.find((hold) => hold.path === alpha.path);
  assert.ok(row, "the project is in the file");
  assert.equal(row.failures, 2, "the failure count is in the file, not only the hold end");
  assert.equal(row.until, 3_000_000_000 + 60_000, "and the hold end is");

  // The restart: a fresh module instance, no memory, the same file.
  const fresh = await import(`../lib/auth-hold.js?restart=${Date.now()}`);
  const restarted = [];
  fresh.configure({ clock: () => clock, sink: (line) => restarted.push(line), warnSink: (line) => restarted.push(line) });
  const out = fresh.load({ file, at: clock });
  assert.equal(out.loaded, 1, "one hold was read back");
  const still = fresh.heldFor(alpha.path, clock);
  assert.ok(still, "the project is still held after the restart: the pass does not redial it");
  assert.equal(still.failures, 2, "with its failure count");
  assert.equal(fresh.failuresFor(alpha.path), 2);

  // The escalation continues rather than restarting at one refusal: a third refusal while the hold is live is the
  // two minute window, which is what a count reset to one would have made a first refusal instead.
  const third = fresh.failed(alpha.path, { reason: PUBLICKEY, at: clock + 30_000 });
  assert.equal(third.failures, 3, "the count carried on from two");
  assert.equal(third.holdMs, 120_000, "so the window doubled instead of starting over");
});

test("an entry whose hold has already ended is dropped on load, and one still counting is kept", async () => {
  resetAuth();
  const dir = mkdtempSync(join(tmpdir(), "auth-hold-expiry-"));
  const file = join(dir, "state", "auth-holds.json");
  let clock = 4_000_000_000;
  const lines = [];
  configure({ clock: () => clock, sink: (line) => lines.push(line), warnSink: (line) => lines.push(line) });
  load({ file, at: clock });

  authFailed(alpha.path, { reason: PUBLICKEY, at: clock });
  authFailed(alpha.path, { reason: PUBLICKEY, at: clock }); // held for one minute
  authFailed(beta.path, { reason: PUBLICKEY, at: clock }); // one refusal, no hold yet
  assert.ok(heldFor(alpha.path, clock), "alpha is held");

  // Five minutes later: alpha's window is long past, beta's count is not a hold at all.
  clock += 5 * 60_000;
  const fresh = await import(`../lib/auth-hold.js?expiry=${Date.now()}`);
  const restarted = [];
  fresh.configure({ clock: () => clock, sink: (line) => restarted.push(line), warnSink: (line) => restarted.push(line) });
  const out = fresh.load({ file, at: clock });
  assert.deepEqual(out.expired, [alpha.path], "the hold that ended is named");
  assert.equal(out.dropped, 1);
  assert.equal(out.loaded, 1, "the count with no hold is kept");
  assert.equal(fresh.heldFor(alpha.path, clock), false, "the dropped hold allows the dial immediately");
  assert.equal(fresh.failuresFor(alpha.path), 0, "and its count is gone with it");
  assert.equal(fresh.failuresFor(beta.path), 1, "a refusal count in progress is not a hold and is kept");
  assert.match(restarted.join("\n"), /dropped the expired hold on .*alpha \(2 refusal\(s\), it ended 4 min ago\)/);
  assert.match(restarted.join("\n"), /1 hold\(s\) loaded from .*auth-holds\.json, 1 expired dropped/);

  // The kept count is an escalation, not a fresh start: beta's NEXT refusal holds it at once.
  const next = fresh.failed(beta.path, { reason: PUBLICKEY, at: clock });
  assert.equal(next.failures, 2);
  assert.equal(next.holdMs, 60_000, "the count survived the load, so the next refusal holds");
});

test("a corrupt book is logged once and ignored, and the fetch path keeps working", () => {
  resetAuth();
  const dir = mkdtempSync(join(tmpdir(), "auth-hold-corrupt-"));
  const stateDir = join(dir, "state");
  mkdirSync(stateDir, { recursive: true });
  const file = join(stateDir, "auth-holds.json");
  writeFileSync(file, '{ "version": 1, "holds": [ this is not json', "utf8");
  let clock = 5_000_000_000;
  const lines = [];
  configure({ clock: () => clock, sink: (line) => lines.push(line), warnSink: (line) => lines.push(line) });

  const out = load({ file, at: clock });
  assert.equal(out.loaded, 0, "a corrupt file loads nothing");
  assert.ok(out.error, "and says why");
  assert.equal(lines.filter((line) => /could not read/.test(line)).length, 1, "it is logged once");
  assert.match(lines.join("\n"), /the book starts empty and the file is left as it is/);

  // The book still works, and the next change replaces the corrupt file rather than living beside it.
  authFailed(alpha.path, { reason: PUBLICKEY, at: clock });
  const rewritten = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(rewritten.holds[0].path, alpha.path, "the next change wrote a good file over the corrupt one");
  assert.equal(rewritten.holds[0].failures, 1);
});

test("the panel boots with a corrupt auth-hold book in its state directory", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "auth-hold-boot-"));
  mkdirSync(join(dir, "logs"), { recursive: true });
  writeFileSync(join(dir, "logs", "auth-holds.json"), "not json at all {", "utf8");
  const panel = await startPanel({ dir });
  t.after(() => panel.stop());

  const health = await fetch(`${panel.base}/api/health`);
  assert.equal(health.ok, true, "the panel answered: a corrupt cache never stops the boot");
  await waitFor(() => /auth hold book: could not read/.test(panel.log()), { what: "the boot said the book was corrupt" });
  assert.match(panel.log(), /auth-holds\.json/, "and named the file it ignored");
});

// The other half of the wiring: server.js must hand the module the path lib/paths.js derives, and the book it reads
// must arrive in the process that will fetch. A boot whose log says the hold was loaded is that proof.
test("the panel loads a held project from its state directory at boot", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "auth-hold-boot-held-"));
  mkdirSync(join(dir, "logs"), { recursive: true });
  const held = {
    // The book is keyed by a checkout path, and this one is the sandbox's own: a fixture that spells a drive-letter
    // path would be a path that exists on one machine only.
    path: join(dir, "held-project"),
    remote: "origin",
    failures: 3,
    until: Date.now() + 60 * 60_000,
    last: "git@git.sefl.com: Permission denied (publickey).",
    lastFailedAt: new Date().toISOString(),
    probedUntil: 0,
  };
  writeFileSync(
    join(dir, "logs", "auth-holds.json"),
    JSON.stringify({ version: 1, savedAt: new Date().toISOString(), holds: [held] }),
    "utf8",
  );
  const panel = await startPanel({ dir });
  t.after(() => panel.stop());

  await waitFor(() => /1 hold\(s\) loaded from/.test(panel.log()), { what: "the boot read the book back" });
  assert.match(panel.log(), /1 hold\(s\) loaded from .*auth-holds\.json/);
});
