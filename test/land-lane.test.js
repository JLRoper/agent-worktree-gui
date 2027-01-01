// THE LANDING LANE'S FOUR GUARDS, EACH ONE ABLE TO GO RED ON ITS OWN (queue row 1823).
//
// The lane shipped in PR #1838 (3.92.15) with no test file: its own PR body opened with "no test file is in this PR,
// so nothing is pinned by the suite and the gate was not run". Four guards went into production held by nothing, and
// one of them decides whether a dead holder can be broken - the guard whose failure either wedges every future landing
// or lets two landings collide. This file is that test file. It pins, one test per behaviour:
//
//   - ACQUIRE: a second landing on the same repository does not proceed while the first holds the lane, and the proof
//     is that it WAITS (every poll still reads the first landing's record, and no byte of it is rewritten) rather than
//     that it errors - it then takes the lane in its turn, after the first releases it;
//   - the lane is keyed per repository, so two repositories do not queue behind each other and two spellings of one
//     repository name are one lane;
//   - a second landing in the SAME process is refused by name rather than waiting on itself, which is the one wait that
//     could never end;
//   - a DEAD HOLDER IS BROKEN: a holder whose pid is gone on this host is broken by name, its record kept aside, and
//     the lane taken with no wait at all;
//   - a LIVE HOLDER IS NEVER BROKEN, both by pid and by age: the refusal names it, its record is untouched, and no
//     record is kept aside. A foreign holder's pid is never even asked, because another host's pid says nothing here;
//   - the stale bound is the second arm of the same rule, and it outranks a live pid: a same-host holder whose
//     heartbeat has passed LANE_STALE_MS is broken by the age it names, not by a liveness it passed;
//   - WAIT: the wait is BOUNDED. It refuses when the bound expires, quotes the bound and the wait, sleeps in 2 s steps
//     to one minute and 10 s steps after it, never sleeps past the remaining time, and the default bound is LANE_WAIT_MS
//     (30 minutes) when the caller names none;
//   - RELEASE ONLY ITS OWN RECORD: a landing that did not hold the lane cannot release it, a stale release from a
//     previous run of the same process cannot clear the current holder (pid and host match, started_at does not), a
//     second release is a no-op that removes nothing, and a heartbeat from a run whose record is gone cannot write it
//     back.
//
// THE CLOCK AND THE LIVENESS CHECK ARE STAND-INS, NEVER A SLEEP. `now`, `isAlive` and `sleep` are the parameters
// `acquireLandingLane` already takes for exactly this, so every wait below is arithmetic on a fake clock and the file
// answers in well under a second: tonight's receipts show the lane's neighbours at 585 to 1239 s
// (test/land-pr-repo.test.js), and a test that slept would be a test nobody keeps. Liveness is a set of pids, so a
// dead holder is a pid nobody claims and no process has to die to prove it.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  LANE_DIR,
  LANE_SCHEMA,
  LANE_STALE_MS,
  LANE_WAIT_MS,
  acquireLandingLane,
  laneFile,
  laneKeyOf,
  readLandingLane,
} from "../lib/landing-receipt.js";

const REPO = "JLRoper/agent-worktree-gui";
const OTHER_REPO = "IA/ai-pipeline-gui";
const HOST = "host-a";
const DEAD = 9999;
const AT = "2027-01-01T20:00:00.000Z";

const stateDir = () => mkdtempSync(path.join(os.tmpdir(), "wag-land-lane-"));
const key = () => laneKeyOf({ repo: REPO });

/** A fake clock: `now` reads it, `sleep` advances it and records every step it was asked for. */
function clockAt(iso = AT) {
  const clock = { ms: Date.parse(iso), base: Date.parse(iso), sleeps: [] };
  clock.now = () => new Date(clock.ms);
  clock.sleep = (ms) => {
    clock.sleeps.push(ms);
    clock.ms += ms;
  };
  clock.waited = () => clock.ms - clock.base;
  clock.total = () => clock.sleeps.reduce((a, b) => a + b, 0);
  return clock;
}

/** The liveness check: exactly these pids are live, every other pid is gone. */
const alive = (...pids) => (pid) => pids.map(Number).includes(Number(pid));

/** One landing, with the stand-ins this file always uses. */
const take = (dir, clock, extra = {}) =>
  acquireLandingLane({
    stateDir: dir,
    repo: REPO,
    tree: "C:/t/one",
    host: HOST,
    now: clock.now,
    sleep: clock.sleep,
    isAlive: alive(),
    ...extra,
  });

/** A holder record written straight into the lane, which is how a holder that died without releasing reads. */
function seedHolder(dir, record) {
  const file = laneFile(dir, key());
  mkdirSync(path.dirname(file), { recursive: true });
  const doc = { schema: LANE_SCHEMA, key: key(), repo: REPO, base: "main", host: HOST, phase: "pre-flight", ...record };
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  return file;
}

/** The records a break kept aside, by name. Empty means nothing was broken. */
function keptAside(dir) {
  const at = path.join(dir, LANE_DIR);
  if (!existsSync(at)) return [];
  return readdirSync(at)
    .filter((n) => n.includes(".broken-"))
    .sort();
}

test("acquire: a second landing on one repository waits for the first and takes the lane in its turn", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    const firstLines = [];
    const first = take(dir, clock, { pr: 1838, row: 1823, pid: 4242, isAlive: alive(4242), onLine: (l) => firstLines.push(l) });
    assert.equal(first.ok, true, first.error);
    const file = laneFile(dir, key());
    assert.equal(first.path, file);
    assert.equal(file, path.join(dir, LANE_DIR, `${key()}.json`), "one file per repository key, under the state directory");
    assert.equal(readLandingLane(dir, key()).pid, 4242, "the lane names the landing that took it");
    assert.equal(firstLines.filter((l) => /^landing-lane: acquired /.test(l)).length, 1);

    // The second landing's own sleep is where the first one finishes. Until then every poll must read the FIRST's
    // record: waiting is proved by what the waiter sees, not by the fact that it eventually returns.
    const seen = [];
    const secondLines = [];
    let releasedAt = null;
    let releaseOut = null;
    const second = take(dir, clock, {
      pr: 1839,
      row: 1824,
      pid: 5555,
      waitMs: 600_000,
      isAlive: alive(4242),
      onLine: (l) => secondLines.push(l),
      sleep: (ms) => {
        seen.push(readLandingLane(dir, key()));
        clock.ms += ms;
        if (releasedAt === null && clock.waited() >= 40_000) {
          releasedAt = clock.waited();
          releaseOut = first.release();
        }
      },
    });

    assert.equal(second.ok, true, second.error);
    assert.equal(second.waited_ms, 40_000, "the second landing waited for the first, and says how long");
    assert.equal(releasedAt, 40_000);
    assert.deepEqual(releaseOut, { ok: true }, "the first landing released its own record");
    assert.equal(seen.length, 20, "20 polls of 2 s each before the lane came free");
    assert.deepEqual([...new Set(seen.map((r) => (r ? r.pid : null)))], [4242], "every poll read the first landing's record, never the waiter's");
    assert.equal(readLandingLane(dir, key()).pid, 5555, "the lane is the second landing's once it is taken");

    const holding = secondLines.find((l) => /^landing-lane: waiting for /.test(l));
    assert.ok(holding, "the wait is announced, not silent");
    assert.match(
      holding,
      /PR #1838 \(row 1823\), phase acquiring, pid 4242 on host-a since 2027-01-01 20:00:00 holds it; this run proves nothing and merges nothing until the lane is free \(wait bounded at 10m 0s\)$/,
      "the wait names the holder and its bound"
    );
    assert.match(
      secondLines.filter((l) => /^landing-lane: acquired /.test(l)).join("\n"),
      /for PR #1839 \(row 1824\).*after waiting 40\.0 s$/,
      "and the acquisition says it waited"
    );
    assert.equal(secondLines.filter((l) => /^landing-lane: waiting for /.test(l)).length, 1, "announced once, not every poll");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("acquire: the lane is keyed by repository, so two repositories never queue behind each other", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    const mine = take(dir, clock, { pr: 1838, pid: 4242 });
    const theirs = take(dir, clock, { repo: OTHER_REPO, pr: 12, row: 4, pid: 5555, tree: "C:/t/two" });
    assert.equal(mine.ok, true, mine.error);
    assert.equal(theirs.ok, true, theirs.error);
    assert.notEqual(mine.key, theirs.key);
    assert.equal(mine.waited_ms, 0);
    assert.equal(theirs.waited_ms, 0);
    assert.deepEqual(clock.sleeps, [], "neither repository waited for the other");
    assert.equal(existsSync(mine.path), true);
    assert.equal(existsSync(theirs.path), true);
    assert.equal(readLandingLane(dir, mine.key).repo, REPO);
    assert.equal(readLandingLane(dir, theirs.key).repo, OTHER_REPO);
    // Two spellings of one name are one lane: the key is folded before it names a file.
    assert.equal(laneKeyOf({ repo: "IA/AI-Pipeline-GUI" }), laneKeyOf({ repo: "ia/ai-pipeline-gui" }));
    assert.equal(laneKeyOf({ repo: "IA/AI-Pipeline-GUI" }), theirs.key);
    assert.deepEqual(mine.release(), { ok: true });
    assert.deepEqual(theirs.release(), { ok: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("acquire: a second landing in the same process is refused by name rather than waiting on itself", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    const first = take(dir, clock, { pr: 1838, pid: 4242 });
    assert.equal(first.ok, true, first.error);
    const lines = [];
    const second = take(dir, clock, { pr: 1839, pid: 4242, waitMs: 600_000, isAlive: () => true, onLine: (l) => lines.push(l) });
    assert.equal(second.ok, false, "the same pid and host is this run's own record, and waiting on it could never end");
    assert.match(second.error, /already holds the landing lane .*landing-lanes.*\.json, so a second landing in it would deadlock itself - run one landing per process$/);
    assert.equal(second.waited_ms, 0);
    assert.deepEqual(clock.sleeps, []);
    assert.deepEqual(lines, [], "it refused at once and never announced a wait");
    assert.equal(second.held_by.pid, 4242);
    assert.equal(readLandingLane(dir, key()).pid, 4242);
    assert.deepEqual(first.release(), { ok: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a dead holder: a pid that is gone on this host is broken by name, kept aside, and costs no wait", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    const file = seedHolder(dir, { pr: 1838, row: 1823, pid: DEAD, tree: "C:/t/dead", phase: "pre-flight", started_at: "2027-01-01T19:00:00.000Z", at: "2027-01-01T19:00:00.000Z" });
    const lines = [];
    const taken = take(dir, clock, { pr: 1839, row: 1824, pid: 5555, waitMs: 600_000, onLine: (l) => lines.push(l) });
    assert.equal(taken.ok, true, taken.error);
    assert.equal(taken.waited_ms, 0, "a dead holder is broken at once");
    assert.deepEqual(clock.sleeps, [], "and it costs not one sleep");
    assert.equal(taken.broke.length, 1);
    assert.equal(taken.broke[0].holder.pid, DEAD);
    assert.equal(taken.broke[0].why, "pid 9999 on this host is gone");
    assert.match(taken.broke[0].kept, /\.broken-20270101-200000$/, "the dead record is kept under a short stamp");
    assert.equal(existsSync(taken.broke[0].kept), true);
    const kept = JSON.parse(readFileSync(taken.broke[0].kept, "utf8"));
    assert.equal(kept.pid, DEAD, "the kept record is the dead holder's own, for whoever asks what happened");
    assert.equal(kept.phase, "pre-flight");
    assert.equal(readLandingLane(dir, key()).pid, 5555, "the lane is this run's after the break");
    assert.equal(existsSync(file), true);
    assert.match(
      lines.join("\n"),
      /landing-lane: broke a dead holder of .* - PR #1838 \(row 1823\), phase pre-flight, pid 9999 on host-a since 2027-01-01 19:00:00: pid 9999 on this host is gone; its record is kept at .*\.broken-20270101-200000, and nothing it did is trusted/
    );
    assert.deepEqual(taken.release(), { ok: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a live holder is never broken: the wait runs out, the refusal names it, and its record is untouched", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    const file = seedHolder(dir, { pr: 1838, row: 1823, pid: 4242, tree: "C:/t/live", phase: "pre-flight proved", started_at: "2027-01-01T19:59:00.000Z", at: "2027-01-01T20:00:00.000Z" });
    const before = readFileSync(file, "utf8");
    const held = readLandingLane(dir, key());
    const asked = [];
    const lines = [];
    const refused = take(dir, clock, {
      pr: 1839,
      row: 1824,
      pid: 5555,
      waitMs: 30_000,
      isAlive: (pid) => {
        asked.push(Number(pid));
        return true;
      },
      onLine: (l) => lines.push(l),
    });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /is held by PR #1838 \(row 1823\), phase pre-flight proved, pid 4242 on host-a .* and this run waited 30\.0 s for it - nothing was merged/);
    assert.match(refused.error, /pass --lane-wait <seconds> for a longer bounded wait/);
    assert.equal(refused.held_by.pid, 4242, "the refusal names the live holder");
    assert.deepEqual(refused.broke, [], "a live holder is never broken");
    assert.equal(asked.length, 16, "asked once per poll of the 30 s wait");
    assert.deepEqual([...new Set(asked)], [4242], "its liveness was asked, and the answer was live");
    assert.deepEqual(keptAside(dir), [], "nothing was set aside");
    assert.deepEqual(readLandingLane(dir, key()), held, "not one field of the holder's record was rewritten");
    assert.equal(readFileSync(file, "utf8"), before);
    assert.equal(file, refused.path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a foreign holder: its pid is never asked, and it is broken only once its heartbeat passes the stale bound", () => {
  const dir = stateDir();
  try {
    // Inside the bound: 30 minutes of no heartbeat is a landing doing work, not a dead one.
    const clock = clockAt();
    const file = seedHolder(dir, { pr: 1838, row: 1823, pid: 7777, host: "host-b", started_at: "2027-01-01T19:30:00.000Z", at: "2027-01-01T19:30:00.000Z" });
    const asked = [];
    const refused = take(dir, clock, {
      pr: 1839,
      pid: 5555,
      waitMs: 30_000,
      isAlive: (pid) => {
        asked.push(Number(pid));
        return false;
      },
    });
    assert.equal(refused.ok, false, "a foreign holder inside the bound is waited for, never broken");
    assert.match(refused.error, /pid 7777 on host-b/);
    assert.deepEqual(refused.broke, []);
    assert.deepEqual(asked, [], "another host's pid is not this host's to ask");
    assert.deepEqual(keptAside(dir), []);
    assert.equal(readLandingLane(dir, key()).pid, 7777);
    assert.equal(existsSync(file), true);

    // Past the bound: 61 minutes of no heartbeat is a holder nobody can vouch for, and it is broken by the age.
    seedHolder(dir, { pr: 1838, row: 1823, pid: 7777, host: "host-b", started_at: "2027-01-01T18:59:00.000Z", at: "2027-01-01T18:59:00.000Z" });
    const later = clockAt();
    const broken = take(dir, later, { pr: 1840, pid: 6666, isAlive: () => false });
    assert.equal(broken.ok, true, broken.error);
    assert.equal(broken.broke.length, 1);
    assert.equal(broken.broke[0].why, "its last heartbeat is 61m 0s old, past the 60m 0s stale bound");
    assert.equal(broken.broke[0].holder.pid, 7777);
    assert.equal(readLandingLane(dir, key()).pid, 6666);
    assert.deepEqual(broken.release(), { ok: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the stale bound outranks a live pid on this host, and the break names the age rather than a death", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    seedHolder(dir, { pr: 1838, row: 1823, pid: 4242, started_at: "2027-01-01T18:59:00.000Z", at: "2027-01-01T18:59:00.000Z" });
    const answers = [];
    const taken = take(dir, clock, {
      pr: 1839,
      pid: 5555,
      isAlive: (pid) => {
        answers.push([Number(pid), true]);
        return true;
      },
    });
    assert.equal(taken.ok, true, taken.error);
    assert.deepEqual(answers, [[4242, true]], "the holder's pid was asked and it answered live");
    assert.equal(taken.broke.length, 1);
    assert.equal(taken.broke[0].why, "its last heartbeat is 61m 0s old, past the 60m 0s stale bound");
    assert.doesNotMatch(taken.broke[0].why, /is gone/, "the break is the age rule's, not a dead pid's");
    assert.equal(LANE_STALE_MS, 60 * 60 * 1000);
    assert.equal(readLandingLane(dir, key()).pid, 5555);
    assert.deepEqual(taken.release(), { ok: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wait: the wait is bounded, and the bound it expires on is quoted in the refusal", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    seedHolder(dir, { pr: 1838, row: 1823, pid: 4242, started_at: "2027-01-01T19:59:00.000Z", at: "2027-01-01T20:00:00.000Z" });
    const lines = [];
    const refused = take(dir, clock, { pr: 1839, row: 1824, pid: 5555, waitMs: 600_000, isAlive: () => true, onLine: (l) => lines.push(l) });
    assert.equal(refused.ok, false);
    assert.equal(refused.waited_ms, 600_000, "it waited exactly the bound it was given");
    assert.equal(clock.total(), 600_000, "and slept 600 s in total, not more");
    assert.equal(clock.sleeps.length, 84, "30 polls of 2 s, then 54 of 10 s: the loop is bounded, not a spin");
    assert.deepEqual(clock.sleeps.slice(0, 30), Array(30).fill(2000));
    assert.deepEqual([...new Set(clock.sleeps.slice(30))], [10_000]);
    // No step ever overshoots the time left: the total is the bound, never the bound plus one step.
    let spent = 0;
    for (const step of clock.sleeps) {
      assert.ok(step <= 600_000 - spent, `a ${step} ms sleep with ${600_000 - spent} ms left would pass the bound`);
      spent += step;
    }
    assert.match(refused.error, /and this run waited 10m 0s for it - nothing was merged/);
    assert.match(refused.error, /pass --lane-wait <seconds> for a longer bounded wait/);
    assert.match(lines.join("\n"), /\(wait bounded at 10m 0s\)$/, "the wait announced the bound before it began");
    assert.equal(lines.filter((l) => /^landing-lane: waiting for /.test(l)).length, 1);
    assert.equal(readLandingLane(dir, key()).pid, 4242, "a refusal leaves the holder exactly as it found it");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wait: with no bound named the default is LANE_WAIT_MS, 30 minutes", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    seedHolder(dir, { pr: 1838, row: 1823, pid: 4242, started_at: "2027-01-01T19:59:00.000Z", at: "2027-01-01T20:00:00.000Z" });
    const lines = [];
    const refused = take(dir, clock, { pr: 1839, pid: 5555, isAlive: () => true, onLine: (l) => lines.push(l) });
    assert.equal(LANE_WAIT_MS, 30 * 60 * 1000);
    assert.equal(refused.ok, false);
    assert.equal(refused.waited_ms, LANE_WAIT_MS, "the default bound is what ended the wait");
    assert.equal(clock.total(), LANE_WAIT_MS);
    assert.match(refused.error, /waited 30m 0s for it/);
    assert.match(lines.join("\n"), /\(wait bounded at 30m 0s\)$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("release: a landing that did not hold the lane cannot release it", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    const held = take(dir, clock, { pr: 1838, pid: 4242 });
    assert.equal(held.ok, true, held.error);
    // Another landing now holds the lane. Its pid, its host and its own start are what the record says.
    seedHolder(dir, { pr: 1840, pid: 7777, started_at: "2027-01-01T20:05:00.000Z", at: "2027-01-01T20:05:00.000Z" });
    const out = held.release();
    assert.equal(out.ok, false);
    assert.equal(out.why, "the lane no longer names this run, so it was not released");
    assert.equal(existsSync(held.path), true, "the other landing's record survives");
    assert.equal(readLandingLane(dir, key()).pid, 7777);
    assert.equal(readLandingLane(dir, key()).started_at, "2027-01-01T20:05:00.000Z");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("release: a stale release from a previous run of this process cannot clear the current holder", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    const previous = take(dir, clock, { pr: 1838, pid: 4242 });
    assert.equal(previous.ok, true, previous.error);
    // The previous run's record was broken away without its release (a crash, a signal), and the same process -
    // same pid, same host - takes the lane five minutes later. Only started_at tells the two apart.
    rmSync(laneFile(dir, key()), { force: true });
    clock.ms += 5 * 60_000;
    const current = take(dir, clock, { pr: 1839, pid: 4242 });
    assert.equal(current.ok, true, current.error);
    assert.equal(readLandingLane(dir, key()).started_at, "2027-01-01T20:05:00.000Z");

    const stale = previous.release();
    assert.equal(stale.ok, false, "the previous run's release must not clear the run that holds the lane now");
    assert.equal(stale.why, "the lane no longer names this run, so it was not released");
    assert.equal(existsSync(current.path), true);
    assert.equal(readLandingLane(dir, key()).started_at, "2027-01-01T20:05:00.000Z");

    assert.deepEqual(current.release(), { ok: true }, "the holder's own release clears it");
    assert.equal(existsSync(current.path), false);
    assert.deepEqual(current.release(), { ok: true, already: true }, "and a second release removes nothing and says so");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("release: a heartbeat from a run whose record is gone cannot write it back", () => {
  const dir = stateDir();
  try {
    const clock = clockAt();
    const held = take(dir, clock, { pr: 1838, pid: 4242 });
    assert.equal(held.ok, true, held.error);
    assert.equal(held.touch("pre-flight"), true, "its own record takes its heartbeat");
    assert.equal(readLandingLane(dir, key()).phase, "pre-flight");
    rmSync(laneFile(dir, key()), { force: true });
    clock.ms += 60_000;
    assert.equal(held.touch("merge"), false, "a record that is gone is not recreated by a heartbeat");
    assert.equal(existsSync(held.path), false);
    // And with another landing's record in place, the heartbeat neither rewrites it nor moves its phase.
    seedHolder(dir, { pr: 1840, pid: 7777, phase: "pre-flight", started_at: "2027-01-01T20:05:00.000Z", at: "2027-01-01T20:05:00.000Z" });
    const before = readFileSync(held.path, "utf8");
    assert.equal(held.touch("merge"), false);
    assert.equal(readFileSync(held.path, "utf8"), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
