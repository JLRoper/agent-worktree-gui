// THE LS-REMOTE DIAL IS PACED BY THE HOST (queue row 1080).
//
// The PR-list refresh asks every project for its heads, so `remoteHeads` runs one `git ls-remote` per project per
// cache window: 131 projects on git.sefl.com is 131 new SSH connections, and the host accepts about eighteen to
// twenty a minute (docs/reports/ssh-fetch-burst-2026-12-18). The fetch pass took the per-host gate in row 1269; this
// file proves the branch read takes the SAME gate, on the SAME key, without touching the memo or the host backoff.
//
// The dials are real: each project is a throwaway repo, so `ls-remote --heads .` answers with its own branches and no
// network is used. The gate is the scheduler's own `dialGate`, so what is asserted is the shipped pacing rather than
// a timer written for the test.
//
//   - two projects on one host are spaced one interval apart and both read their heads;
//   - the memo still answers a second call without a second dial (and without a second claim);
//   - a held host claims no slot and is not dialled (the backoff is unchanged);
//   - a caller that hands in no gate keeps the unpaced read it always had;
//   - `remoteAnswers` passes this scheduler's gate, which is the wiring the row is about.
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { DEFAULT_SEED_FILE } from "../lib/hosts.js";
import { remoteHeads } from "../lib/project.js";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";
import * as backoff from "../lib/remote-backoff.js";
import { readFileSync } from "node:fs";

// The interval these tests give git.sefl.com's record (queue row 1081: the pace is a field of the HOST, so a test
// writes it there), and the floor a spacing assertion accepts: timers may fire a few ms early.
const INTERVAL = 120;
const SPACED = 90;

const dirs = [];
let hosts = null;

// The shipped seed's own document with git.sefl.com's pace set to this file's number: what `remoteHeads` resolves the
// key from, and what the scheduler's gate reads the interval from, are the same record.
function pacedSeed() {
  const doc = JSON.parse(readFileSync(DEFAULT_SEED_FILE, "utf8"));
  doc.hosts["sefl-bitbucket"].dialIntervalMs = INTERVAL;
  return doc;
}

beforeEach(() => {
  backoff.reset();
  hosts = pacedSeed();
});

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* a temp dir that a git child still holds: the OS reclaims it */
    }
  }
});

// A repo with two branches to list. `remote: "."` is what makes the read local: git answers its own refs/heads, so
// the test exercises the dial and its pacing with no remote at all.
function repo(tag) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wag-heads-gate-${tag}-`));
  dirs.push(dir);
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("-c", "user.email=test@example.test", "-c", "user.name=test", "commit", "-q", "--allow-empty", "-m", "one");
  git("branch", "feature");
  return dir;
}

// A project whose remoteUrl resolves to a host record, and whose git remote is the local repo above.
const onSefl = (name, dir) => ({
  name,
  path: dir,
  remote: ".",
  remoteUrl: `ssh://git@git.sefl.com/it/${name}.git`,
  mainBranch: "main",
});

const schedulerFor = () =>
  new Scheduler({
    // No pace in the config: the host record above is what the gate reads, exactly as it does in the panel.
    config: { projects: [], remoteCacheSeconds: 60, threads: 1, scanMode: "all" },
    store: new Store(),
    getProjects: () => [],
    hosts,
  });

// Records when each dial actually GOT its slot, which is after the gate's wait, not when it asked: that is the gap
// the host sees between two TCP connections.
function recordingGate(scheduler) {
  const claims = [];
  const gate = async (key) => {
    await scheduler.dialGate(key);
    claims.push({ key, at: Date.now() });
  };
  return { claims, gate };
}

test("two projects on one host are dialled one interval apart and both read their heads", async () => {
  const scheduler = schedulerFor();
  const { claims, gate } = recordingGate(scheduler);
  const pa = onSefl("alpha", repo("alpha"));
  const pb = onSefl("beta", repo("beta"));

  const [a, b] = await Promise.all([remoteHeads(pa, 60, hosts, gate), remoteHeads(pb, 60, hosts, gate)]);

  for (const [held, who] of [
    [a, "alpha"],
    [b, "beta"],
  ]) {
    assert.ok(held.has("main"), `${who} read its own main`);
    assert.ok(held.has("feature"), `${who} read its own feature branch`);
  }
  assert.deepEqual(
    claims.map((c) => c.key),
    ["sefl-bitbucket", "sefl-bitbucket"],
    "both dials were charged to the host id the fetch loop uses, not to the project path",
  );
  const gap = claims[1].at - claims[0].at;
  assert.ok(gap >= SPACED, `the second ls-remote started ${gap}ms after the first; the gate's interval is ${INTERVAL}ms`);
  assert.equal(scheduler.hostDialAt.size, 1, "one host, one entry: the two projects share one budget");
});

test("the memo still answers a second read without a second dial or a second claim", async () => {
  const scheduler = schedulerFor();
  const { claims, gate } = recordingGate(scheduler);
  const project = onSefl("memo", repo("memo"));

  const first = await remoteHeads(project, 60, hosts, gate);
  const second = await remoteHeads(project, 60, hosts, gate);

  assert.equal(claims.length, 1, "the cached answer cost one dial, not two");
  assert.deepEqual([...second].sort(), [...first].sort(), "the cached answer is the same set");
  assert.ok(first.has("main"));
});

test("a held host claims no slot and is not dialled", async () => {
  const scheduler = schedulerFor();
  const { claims, gate } = recordingGate(scheduler);
  const project = onSefl("held", repo("held"));

  // Two consecutive host-class failures are what hold a host (lib/remote-backoff.js, HOLD_AFTER_FAILURES); one is
  // only the first strike. Asserted, so this test cannot silently stop testing a hold.
  backoff.failed("sefl-bitbucket", "kex_exchange_identification: read: Connection reset by peer");
  backoff.failed("sefl-bitbucket", "kex_exchange_identification: read: Connection reset by peer");
  assert.ok(backoff.heldBack("sefl-bitbucket"), "the host is held before the read is asked");
  const held = await remoteHeads(project, 60, hosts, gate);

  assert.equal(held.size, 0, "a held host answers with the empty set the branch cell reads as unverified");
  assert.equal(claims.length, 0, "nothing was dialled, so nothing took the host's next slot");
  assert.equal(scheduler.hostDialAt.size, 0, "the gate was not even consulted");
});

test("a caller that hands in no gate keeps the unpaced read", async () => {
  const scheduler = schedulerFor();
  const project = onSefl("bare", repo("bare"));

  const heads = await remoteHeads(project, 60, hosts);

  assert.ok(heads.has("main"), "the read itself is unchanged");
  assert.equal(scheduler.hostDialAt.size, 0, "no scheduler, no gate, no claim");
});

test("remoteAnswers passes this scheduler's gate to the ls-remote it starts", async () => {
  const scheduler = schedulerFor();
  // No host mapping, so the read has nothing else to ask the network: prIndex answers an empty index and the key the
  // gate sees is the path key remoteHeads falls back to.
  const project = { name: "unmapped", path: repo("unmapped"), remote: ".", mainBranch: "main" };

  const answers = await scheduler.remoteAnswers(project);

  assert.ok(answers.heads.has("main"), "the heads came back through the scheduler's own reader");
  assert.ok(
    scheduler.hostDialAt.has(`path:${project.path}`),
    "the scheduler's gate claimed the slot, so the wiring is the one under test",
  );
});
