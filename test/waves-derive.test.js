// The wave state is DERIVED from its members on every read - never stored, and never able to read green while a
// member is still running.
//
// This file is the acceptance test the brief names, in three parts:
//
//   1. THREE MEMBERS, THREE STATES. A wave of three tasks that are queued, running and done reads `running`; when the
//      running one finishes and every member's PR is MERGED, the SAME RECORD reads `done` - the record did not change,
//      the members did.
//   2. NO GREEN WHILE A MEMBER RUNS. A met exit gate cannot make the wave `done` while any member is running. That is
//      the reader's own acceptance clause, and it is asserted for a met pr-merged exit and for every other state the
//      fold can reach.
//   3. NO WAVE-STATE FIELD, ANYWHERE. The store refuses one: a record carrying `state` reads without it, and the view
//      has no field on disk to disagree with the fold. The test reads the raw file back to prove nothing was written.
//   4. A COMMAND GATE RUNS ITS ARGV (queue row 1701). The one validated check with no evaluator is read now: exit 0
//      closes the wave, exit 1 holds it open, a command that cannot run or is killed at its bound is an error and not
//      a failing measurement, no shell is used, and the output is kept somewhere a person can read why.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Waves, deriveWaveState, forgetWaveGateCommands, readWaveGate, waveCommandDir, waveCommandLogFile, waveGateCommandsIdle, waveView } from "../lib/waves.js";

const member = (id, state, over = {}) => ({
  id,
  title: `task ${id}`,
  state,
  project: "proj",
  worktree: `/work/proj/.worktrees/t${id}`,
  pipeline: null,
  pr: null,
  hasRow: true,
  dirty: 0,
  ahead: 1,
  verdict: null,
  ...over,
});

const wave = (over = {}) => ({
  id: "wave_01",
  initiativeId: "init_a",
  position: 1,
  title: "The read path",
  entryGate: null,
  exitGate: { check: "pr-merged" },
  template: null,
  auto: false,
  ...over,
});

const view = (members, over = {}, evidenceFor = null) => waveView({ wave: wave(over), members, evidenceFor });

// The live evidence a gate reads (lib/wave-evidence.js): the PR through the API and the landing by content. The
// stored `pr.state` on a member is what the lane DRAWS; these are what the gate BELIEVES.
const mergedEvidence = (number = 7, over = {}) => ({
  number,
  pr: { number, state: "MERGED", mergedAt: "2026-11-21T00:00:00.000Z", headRefOid: "a".repeat(40) },
  why: null,
  landing: { state: "landed", why: "origin/main 1234567 holds the recorded sha's content in 1 file", main: "origin/main" },
  ...over,
});
const openEvidence = (number = 9) => ({ number, pr: { number, state: "OPEN", mergedAt: null, headRefOid: "b".repeat(40) }, why: null, landing: { state: "unknown", why: "the pull request did not land", main: "origin/main" } });
const evidenceFor = (byId) => (member) => byId[member.id] || null;

test("three members queued, running and done draw running - from the members alone", () => {
  const drawn = view([member(1, "queued"), member(2, "running"), member(3, "done")]);
  assert.equal(drawn.state, "running");
  assert.equal(drawn.stateWord, "running");
  assert.equal(drawn.stateWhy, "#2 is running");
  assert.deepEqual(
    drawn.members.map((m) => m.state),
    ["queued", "running", "done"],
  );
});

test("the same record reads done once the running member finishes and every PR reads MERGED with its content on main", () => {
  const merged = { number: 7, state: "MERGED" };
  const evidence = evidenceFor({ 1: mergedEvidence(7), 2: mergedEvidence(8), 3: mergedEvidence(9) });
  const drawn = view([member(1, "done", { pr: merged }), member(2, "done", { pr: merged }), member(3, "done", { pr: merged })], {}, evidence);
  assert.equal(drawn.state, "done");
  assert.match(drawn.stateWhy, /exit gate reads met/);
  assert.equal(drawn.gates.exit.state, "met");
  assert.match(drawn.gates.exit.why, /holds the recorded sha/);
});

test("a score that says MERGED is not evidence: with no live read the gate answers cannot tell", () => {
  // The row's own word, MERGED, on every member - and no evidence reader. The gate must not believe it.
  const merged = { number: 7, state: "MERGED" };
  const drawn = view([member(1, "done", { pr: merged }), member(2, "done", { pr: merged })]);
  assert.equal(drawn.gates.exit.state, "unknown");
  assert.equal(drawn.gates.exit.met, false);
  assert.notEqual(drawn.state, "done");
});

test("a met exit gate cannot read done or closed while any member is still running", () => {
  const merged = { number: 7, state: "MERGED" };
  // Two members have merged; the third is still running. The exit read alone says the running member's PR is open.
  const members = [member(1, "done", { pr: merged }), member(2, "done", { pr: merged }), member(3, "running", { pr: { number: 9, state: "OPEN" } })];
  const evidence = evidenceFor({ 1: mergedEvidence(7), 2: mergedEvidence(8), 3: openEvidence(9) });
  const exit = readWaveGate({ check: "pr-merged" }, members, evidence);
  assert.equal(exit.state, "unmet", "the running member's PR reads OPEN through the API, so the gate is not met either");
  const drawn = view(members, {}, evidence);
  assert.equal(drawn.state, "running");
  assert.notEqual(drawn.state, "done");
  assert.notEqual(drawn.state, "ready");

  // Even a gate a caller hands back as MET cannot outrank the running member: the fold settles running first.
  const alwaysMet = () => ({ check: "pr-merged", state: "met", met: true, closed: true, cannotTell: false, why: "stubbed met" });
  const forced = deriveWaveState({ wave: wave(), members, readGate: alwaysMet });
  assert.equal(forced.state, "running");
  // ...and the same hold for every one of the four task states while a run is live.
  for (const other of ["queued", "parked", "done"]) {
    const withRun = deriveWaveState({ wave: wave(), members: [member(1, other), member(2, "running")], readGate: alwaysMet });
    assert.equal(withRun.state, "running", `a running member beside a ${other} one still reads running`);
  }
});

test("a met exit closes the wave even with a member still queued - but never while one runs", () => {
  const clean = { exitGate: { check: "clean" } };
  const queuedFollowUp = view([member(1, "done"), member(2, "done"), member(3, "queued")], clean);
  assert.equal(queuedFollowUp.state, "done", "the design's own row: a wave can exit while a member is queued for a follow-up");
  // The same members, one of them running, are held.
  const held = view([member(1, "done"), member(2, "done"), member(3, "running")], clean);
  assert.equal(held.state, "running");
});

test("blocked means parked and none running", () => {
  assert.equal(view([member(1, "queued"), member(2, "parked")]).state, "blocked");
  assert.equal(view([member(1, "parked"), member(2, "running")]).state, "running");
  assert.equal(view([member(1, "done", { pr: { number: 1, state: "MERGED" } }), member(2, "parked")]).state, "blocked");
});

test("entry gate: met is ready, not met is unentered, unreadable is unknown", () => {
  const ready = view([member(1, "queued")], { entryGate: { check: "clean" }, exitGate: null });
  assert.equal(ready.state, "ready");
  assert.equal(ready.gates.entry.state, "met");

  const dirty = view([member(1, "queued", { dirty: 2 })], { entryGate: { check: "clean" }, exitGate: null });
  assert.equal(dirty.state, "unentered");
  assert.match(dirty.stateWhy, /not met/);

  const blind = view([member(1, "queued", { hasRow: false })], { entryGate: { check: "clean" }, exitGate: null });
  assert.equal(blind.state, "unknown");
  assert.equal(blind.gates.entry.state, "unknown");
  assert.match(blind.stateWhy, /cannot be read/);
});

test("a check the panel validates but does not evaluate reads unknown, never met", () => {
  // The names with no evaluator yet. `command` is EVALUATED now (queue row 1701) and its own cases are below, so it is
  // deliberately absent from this list: its absence from the fold is exactly what this case used to pin.
  for (const check of ["branch-exists", "pushed", "pr-head", "pr-approved", "pr-comments", "reviewers-exact", "branch-name"]) {
    const gate = { check };
    const read = readWaveGate(gate, [member(1, "queued")]);
    assert.equal(read.state, "unknown", `${check} has no evaluator yet`);
    assert.equal(read.met, false, `${check} cannot pass`);
    assert.match(read.why, /no evaluator/);
  }
  // `command` no longer answers "no evaluator": a gate with no argv is an error about the gate itself.
  const bare = readWaveGate({ check: "command", argv: [] }, [member(1, "queued")]);
  assert.equal(bare.state, "unknown");
  assert.equal(bare.met, false);
  assert.match(bare.why, /names no argv/);
  assert.doesNotMatch(bare.why, /no evaluator/);
});

// ---- the command gate (queue row 1701) ------------------------------------------------------------------------------
// One read starts the run and answers cannot tell; the memo settles; the next read carries the verdict. That order is
// the contract (a gate never holds the panel's thread), so every case below is written the same way.
async function runGate(gate, members) {
  const first = readWaveGate(gate, members);
  await waveGateCommandsIdle();
  return { first, read: readWaveGate(gate, members) };
}

// A tree of this test's own and a state directory of its own: a gate's output is written under WAG_STATE_DIR, and a test
// that wrote into the reader's real state directory is a test with a side effect nobody asked for.
function commandCase(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-waves-command-"));
  const saved = process.env.WAG_STATE_DIR;
  process.env.WAG_STATE_DIR = path.join(dir, "state");
  forgetWaveGateCommands();
  t.after(() => {
    if (saved === undefined) delete process.env.WAG_STATE_DIR;
    else process.env.WAG_STATE_DIR = saved;
    forgetWaveGateCommands();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, worktree: path.join(dir, ".worktrees", "w1") };
}

test("exit 0 closes the wave and exit 1 holds it open - the same done members, the same record", async (t) => {
  const { worktree } = commandCase(t);
  const members = [member(1, "done", { worktree }), member(2, "done", { worktree }), member(3, "done", { worktree })];
  const pass = { check: "command", argv: [process.execPath, "-e", "console.log('GATE PASS - all three numbers hold'); process.exit(0)"] };

  const first = readWaveGate(pass, members);
  assert.equal(first.state, "unknown", "a read never waits for the child it starts");
  assert.match(first.why, /started it in/);
  await waveGateCommandsIdle();
  const read = readWaveGate(pass, members);
  assert.equal(read.state, "met");
  assert.equal(read.met, true);
  assert.match(read.why, /exited 0/);
  assert.match(read.why, /GATE PASS - all three numbers hold/);
  // THE DEFECT THIS REPAIRS: every member done, the gate command passes, and the wave reads DONE instead of cannot tell.
  const closed = waveView({ wave: wave({ exitGate: pass }), members });
  assert.equal(closed.state, "done");
  assert.match(closed.stateWhy, /exit gate reads met/);

  const fail = { check: "command", argv: [process.execPath, "-e", "console.log('GATE FAIL - 1 of 3 numbers fail: loop max 2562 ms'); process.exit(1)"] };
  const held = await runGate(fail, members);
  assert.equal(held.first.state, "unknown");
  assert.equal(held.read.state, "unmet");
  assert.equal(held.read.met, false);
  assert.match(held.read.why, /exited 1/);
  assert.match(held.read.why, /GATE FAIL - 1 of 3 numbers fail: loop max 2562 ms/);
  const drawn = waveView({ wave: wave({ exitGate: fail }), members });
  assert.notEqual(drawn.state, "done", "the same members, a failing measurement: the wave is not closed");
  assert.equal(drawn.gates.exit.state, "unmet");
  // ...and the WAVE's own sentence says why it is open, not that it waits for a press.
  assert.match(drawn.stateWhy, /its exit gate reads not met/);
  assert.match(drawn.stateWhy, /GATE FAIL/);
  // THE CLOSE NOBODY AUTHORED A GATE FOR IS UNCHANGED: these members with no gate still close on their membership.
  const plain = waveView({ wave: wave({ exitGate: null }), members });
  assert.equal(plain.state, "done");
  assert.match(plain.stateWhy, /closes on its membership/);
  // WHERE THE WHY IS KEPT: one log per (argv, directory) under the panel's state directory, and the sentence names it.
  const log = waveCommandLogFile({ argv: fail.argv, cwd: waveCommandDir(members).dir });
  assert.ok(existsSync(log), `the run's output is kept at ${log}`);
  assert.match(readFileSync(log, "utf8"), /GATE FAIL - 1 of 3 numbers fail: loop max 2562 ms/);
  assert.ok(held.read.why.includes(log), "the gate's sentence names the file a person can open");
});

test("a command that cannot run is an error - never a pass, never a failing measurement", async (t) => {
  const { worktree } = commandCase(t);
  const members = [member(1, "done", { worktree })];
  const missing = { check: "command", argv: ["no-such-tool-wag-1701", "--gate"] };
  const first = readWaveGate(missing, members);
  assert.equal(first.state, "unknown", "the read that starts it cannot tell either");
  await waveGateCommandsIdle();
  const read = readWaveGate(missing, members);
  assert.equal(read.state, "unknown");
  assert.equal(read.met, false, "a command that never ran must not pass");
  assert.equal(read.cannotTell, true, "the panel's error word is cannot tell - it is not a failing measurement");
  assert.match(read.why, /could not be run/);
  assert.match(read.why, /ENOENT/);
  const drawn = waveView({ wave: wave({ exitGate: missing }), members });
  assert.notEqual(drawn.state, "done");
  assert.equal(drawn.gates.exit.state, "unknown");

  // THE ROW'S OWN MEASUREMENT: npm is a .cmd on Windows and a shell-free runner gets ENOENT for it, which is why W17's
  // stored argv is the node form. The sentence says so rather than leaving a reader to guess.
  if (process.platform === "win32") {
    const npm = { check: "command", argv: ["npm", "run", "verify:latency", "--", "--gate"] };
    const npmRun = await runGate(npm, members);
    assert.equal(npmRun.read.state, "unknown");
    assert.match(npmRun.read.why, /ENOENT/);
    assert.match(npmRun.read.why, /\.cmd/);
  }
});

test("a run killed at its bound, and a code the gate cannot place, are both errors", async (t) => {
  const { worktree } = commandCase(t);
  const members = [member(1, "done", { worktree })];
  const slow = { check: "command", argv: [process.execPath, "-e", "setTimeout(() => {}, 30000)"] };
  readWaveGate(slow, members, null, { timeoutMs: 400 });
  await waveGateCommandsIdle();
  const killed = readWaveGate(slow, members, null, { timeoutMs: 400 });
  assert.equal(killed.state, "unknown");
  assert.equal(killed.met, false);
  assert.match(killed.why, /killed by the runner/);
  assert.match(killed.why, /its bound is 400 ms/);
  assert.match(killed.why, /no exit code was left/);
  // The fold agrees, read through the SAME bound: an unmeasurable gate cannot close a wave. (A second bound would be a
  // second run, which is the whole point of the memo's key.)
  const held = deriveWaveState({ wave: wave({ exitGate: slow }), members, readGate: (gate, list, evidence) => readWaveGate(gate, list, evidence, { timeoutMs: 400 }) });
  assert.notEqual(held.state, "done");

  // 2 is the tool's own REFUSED ("nothing is claimed") and 3 is outside the vocabulary: neither is a failing
  // measurement, and neither may pass.
  for (const [code, said] of [[2, "GATE REFUSED - no panel answered /api/diagnostics"], [3, ""]]) {
    const odd = { check: "command", argv: [process.execPath, "-e", `console.log(${JSON.stringify(said)}); process.exit(${code})`] };
    const run = await runGate(odd, members);
    assert.equal(run.read.state, "unknown", `exit ${code} is not a measurement`);
    assert.equal(run.read.met, false);
    assert.match(run.read.why, new RegExp(`exited ${code}`));
    assert.match(run.read.why, /nothing is claimed/);
  }
});

test("a verdict older than the freshness bound is refreshed, and is still quoted while the refresh runs", async (t) => {
  const { worktree } = commandCase(t);
  const members = [member(1, "done", { worktree })];
  const gate = { check: "command", argv: [process.execPath, "-e", "process.exit(0)"] };
  await runGate(gate, members);
  assert.equal(readWaveGate(gate, members, null, { ttlMs: 60_000 }).state, "met");
  // A zero bound makes every verdict stale: the read answers what it measured AND starts one refresh.
  const stale = readWaveGate(gate, members, null, { ttlMs: 0 });
  assert.equal(stale.state, "met", "a stale verdict is quoted, never withdrawn");
  assert.match(stale.why, /freshness bound/);
  await waveGateCommandsIdle();
  const again = readWaveGate(gate, members, null, { ttlMs: 60_000 });
  assert.equal(again.state, "met");
  assert.doesNotMatch(again.why, /freshness bound/);
});

test("a command runs in the project root its members' trees sit under, and refuses to guess", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-waves-root-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = dir.replace(/\\/g, "/");
  // Two members, two trees, ONE root: the root is where the wave's project lives, not either member's branch.
  assert.equal(waveCommandDir([member(1, "done", { worktree: `${root}/.worktrees/a` }), member(2, "done", { worktree: `${root}/.worktrees/b` })]).dir, root);
  // No tree named: cannot tell, and the sentence says why.
  assert.match(waveCommandDir([member(1, "done", { worktree: null })]).why, /no member names a tree/);
  // Two projects: cannot tell rather than picking one, and both are named.
  const two = waveCommandDir([member(1, "done", { worktree: `${root}/.worktrees/a` }), member(2, "done", { worktree: "/elsewhere/proj/.worktrees/b" })]);
  assert.equal(two.dir, undefined);
  assert.match(two.why, /2 project roots/);
  assert.match(two.why, /elsewhere\/proj/);
  // A root that is gone: cannot tell, never a run in a directory that is not there.
  assert.match(waveCommandDir([member(1, "done", { worktree: `${root}-gone-1701/.worktrees/a` })]).why, /does not exist/);
});

test("the row-fact checks answer from the row, with cannot-tell apart from not-met", () => {
  assert.equal(readWaveGate({ check: "clean" }, [member(1, "queued", { dirty: 0 })]).state, "met");
  assert.equal(readWaveGate({ check: "clean" }, [member(1, "queued", { dirty: 1 })]).state, "unmet");
  assert.equal(readWaveGate({ check: "clean" }, [member(1, "queued", { hasRow: false })]).state, "unknown");
  assert.equal(readWaveGate({ check: "commits", min: 2 }, [member(1, "queued", { ahead: 3 })]).state, "met");
  assert.equal(readWaveGate({ check: "commits", min: 2 }, [member(1, "queued", { ahead: 1 })]).state, "unmet");
});

test("the PR checks read the API, never the row's stored state word", () => {
  const open = evidenceFor({ 1: openEvidence(1) });
  const gone = evidenceFor({ 1: mergedEvidence(1, { pr: { number: 1, state: "DECLINED", mergedAt: null, headRefOid: "c".repeat(40) } }) });
  // The stored word says OPEN but the API says MERGED: the API wins, and the row's word is not consulted at all.
  const storedOpen = member(1, "queued", { pr: { number: 1, state: "OPEN" } });
  assert.equal(readWaveGate({ check: "pr-merged" }, [storedOpen], evidenceFor({ 1: mergedEvidence(1) })).state, "met");
  // The stored word says MERGED but the API says OPEN: the API wins the other way too.
  const storedMerged = member(1, "done", { pr: { number: 1, state: "MERGED" } });
  assert.equal(readWaveGate({ check: "pr-merged" }, [storedMerged], open).state, "unmet");
  // No PR recorded: cannot tell, never met - regardless of what the row claims.
  assert.equal(readWaveGate({ check: "pr-merged" }, [member(1, "done", { pr: { number: 1, state: "MERGED" } })]).state, "unknown");
  assert.equal(readWaveGate({ check: "pr-merged" }, [member(1, "done")]).state, "unknown");
  assert.equal(readWaveGate({ check: "pr-open" }, [member(1, "queued")], open).state, "met");
  assert.equal(readWaveGate({ check: "pr-open" }, [member(1, "queued")], gone).state, "unmet");
  // A PR that reads MERGED but whose landing cannot be read is cannot tell: merged is not the same fact as on main.
  const mergedNoLanding = evidenceFor({ 1: mergedEvidence(1, { landing: { state: "unknown", why: "the clone does not hold the sha", main: "origin/main" } }) });
  assert.equal(readWaveGate({ check: "pr-merged" }, [member(1, "done")], mergedNoLanding).state, "unknown");
  // A PR that reads MERGED and whose content is NOT on main is not met: the merge did not land the content.
  const mergedNotLanded = evidenceFor({ 1: mergedEvidence(1, { landing: { state: "not-landed", why: "origin/main differs in lib/a.js", main: "origin/main" } }) });
  assert.equal(readWaveGate({ check: "pr-merged" }, [member(1, "done")], mergedNotLanded).state, "unmet");
  // Every member has to answer: one merged member and one with no PR is cannot-tell, not met.
  assert.equal(
    readWaveGate({ check: "pr-merged" }, [member(1, "done"), member(2, "queued")], evidenceFor({ 1: mergedEvidence(1) })).state,
    "unknown",
  );
  // One definite not-met outranks one cannot-tell: the gate is definitely not closed.
  assert.equal(
    readWaveGate({ check: "pr-merged" }, [member(1, "done"), member(2, "done")], evidenceFor({ 1: openEvidence(1) })).state,
    "unmet",
  );
});

test("a wave with a member abandoned for a NAMED reason closes as abandoned, and names the member and the reason", () => {
  const reason = "the upstream feed was retired, so this member has nothing to land";
  const members = [member(1, "done", { pr: { number: 7, state: "MERGED" } }), member(2, "queued", { abandoned: { reason, by: "roper", at: "2026-11-21T10:00:00.000Z" } })];
  const evidence = evidenceFor({ 1: mergedEvidence(7), 2: mergedEvidence(8) });
  const drawn = view(members, {}, evidence);
  assert.equal(drawn.state, "abandoned");
  assert.equal(drawn.gates.exit.state, "abandoned");
  assert.equal(drawn.gates.exit.closed, true);
  assert.equal(drawn.gates.exit.met, false, "abandoned is closed, never met/done");
  // The sentence names WHICH member and WHY, in the gate and in the wave's own why.
  assert.match(drawn.gates.exit.why, /#2/);
  assert.match(drawn.gates.exit.why, new RegExp(reason.slice(0, 24)));
  assert.match(drawn.stateWhy, /#2/);
  assert.match(drawn.stateWhy, /upstream feed was retired/);
  // The lane draws the member as abandoned, not as the queued state the row happens to carry.
  assert.equal(drawn.members[1].abandoned.reason, reason);
  // A wave that reads abandoned is closed: it is not running, not ready and not a pass.
  assert.notEqual(drawn.state, "done");
  assert.equal(drawn.gates.exit.met, false);
});

test("an unnamed abandonment is a status word: it cannot close the gate, and the gate answers cannot tell", () => {
  const evidence = evidenceFor({ 1: mergedEvidence(7), 2: mergedEvidence(8) });
  // A bare `true`, blank reason and an empty object all carry no reason. (An ABSENT field is not abandonment at all,
  // and is covered by every other member in this file.)
  for (const bare of [true, { reason: "   " }, {}]) {
    const members = [member(1, "done", { pr: { number: 7, state: "MERGED" } }), member(2, "queued", { abandoned: bare })];
    const drawn = view(members, {}, evidence);
    assert.equal(drawn.gates.exit.state, "unknown", `abandoned: ${JSON.stringify(bare)} is not a decision`);
    assert.notEqual(drawn.state, "abandoned");
    assert.notEqual(drawn.state, "done");
  }
});

test("an abandoned member closes any exit gate as abandoned, including a row-fact one, and is never counted clean", () => {
  const members = [member(1, "done", { dirty: 0 }), member(2, "queued", { dirty: 2, abandoned: { reason: "the feed was retired" } })];
  const drawn = view(members, { exitGate: { check: "clean" }, entryGate: null });
  assert.equal(drawn.gates.exit.state, "abandoned");
  assert.equal(drawn.state, "abandoned");
  assert.match(drawn.gates.exit.why, /#2 was abandoned: the feed was retired/);
  // ...and the dirty tree of the abandoned member is not read as an unmet gate either: it is closed, not failed.
  assert.notEqual(drawn.gates.exit.state, "unmet");
});

test("an abandoned member still RUNNING holds the wave: abandonment does not outrank a live run", () => {
  const members = [member(1, "running", { abandoned: { reason: "stopped by the reader" } }), member(2, "done", { pr: { number: 7, state: "MERGED" } })];
  const drawn = view(members, {}, evidenceFor({ 1: mergedEvidence(8), 2: mergedEvidence(7) }));
  assert.equal(drawn.state, "running");
  assert.notEqual(drawn.state, "abandoned");
});

test("an abandoned member parked for a named reason does not block the wave, and an unnamed one still does", () => {
  const named = view([member(1, "parked", { abandoned: { reason: "moved to wave 3" } }), member(2, "done", { pr: { number: 7, state: "MERGED" } })], {}, evidenceFor({ 1: mergedEvidence(8), 2: mergedEvidence(7) }));
  assert.notEqual(named.state, "blocked");
  assert.equal(named.state, "abandoned");
  const unnamed = view([member(1, "parked"), member(2, "done", { pr: { number: 7, state: "MERGED" } })], {}, evidenceFor({ 1: mergedEvidence(8), 2: mergedEvidence(7) }));
  assert.equal(unnamed.state, "blocked");
});

test("main-moved is judged BY CONTENT: a squash-rewritten sha still closes, and ancestry is never the test", () => {
  // The landing read says landed, with `ancestor: false` - exactly a squash landing. The gate must read met.
  const squash = evidenceFor({
    1: mergedEvidence(7, { landing: { state: "landed", why: "origin/main 1234567 holds the recorded sha's content in 2 files; the sha is not an ancestor of main, so this was judged by content, not ancestry", main: "origin/main", ancestor: false } }),
  });
  const read = readWaveGate({ check: "main-moved" }, [member(1, "done")], squash);
  assert.equal(read.state, "met");
  assert.match(read.why, /not an ancestor/);
  assert.match(read.why, /judged by content/);
  // Content that is NOT on main is not met, whatever the PR's state says.
  const absent = evidenceFor({ 1: mergedEvidence(7, { landing: { state: "not-landed", why: "origin/main differs from the recorded sha in lib/a.js", main: "origin/main" } }) });
  assert.equal(readWaveGate({ check: "main-moved" }, [member(1, "done")], absent).state, "unmet");
  // No landing read at all is cannot tell.
  assert.equal(readWaveGate({ check: "main-moved" }, [member(1, "done")], evidenceFor({ 1: mergedEvidence(7, { landing: null }) })).state, "unknown");
  // A read against a different main than the gate names is cannot tell, not a comparison of two refs.
  const other = evidenceFor({ 1: mergedEvidence(7, { landing: { state: "landed", why: "ok", main: "origin/develop" } }) });
  const mismatched = readWaveGate({ check: "main-moved", main: "main" }, [member(1, "done")], other);
  assert.equal(mismatched.state, "unknown");
  assert.match(mismatched.why, /origin\/develop/);
});

test("a gate whose evidence read THROWS is cannot tell, never met", () => {
  const thrower = () => {
    throw new Error("the git child died");
  };
  for (const check of ["pr-merged", "pr-open", "main-moved"]) {
    const read = readWaveGate({ check }, [member(1, "done", { pr: { number: 7, state: "MERGED" } })], thrower);
    assert.equal(read.state, "unknown", `${check} must not pass on a throwing reader`);
    assert.equal(read.met, false);
    assert.equal(read.cannotTell, true);
    assert.match(read.why, /threw/);
  }
  // The same at the fold: a throwing reader cannot turn a wave green, and the wave stays out of done.
  const drawn = waveView({ wave: wave(), members: [member(1, "done", { pr: { number: 7, state: "MERGED" } })], evidenceFor: thrower });
  assert.notEqual(drawn.state, "done");
  assert.equal(drawn.gates.exit.state, "unknown");
});

test("an evidence value that carries its own error is cannot tell too, never met", () => {
  const err = evidenceFor({ 1: { error: "the host answered 502", pr: null, landing: null } });
  const read = readWaveGate({ check: "pr-merged" }, [member(1, "done")], err);
  assert.equal(read.state, "unknown");
  assert.match(read.why, /502/);
});

test("no member and no gate: empty wins before any gate is read", () => {
  const drawn = view([], { entryGate: { check: "clean" }, exitGate: { check: "pr-merged" } });
  assert.equal(drawn.state, "empty");
  assert.equal(drawn.gates.entry.state, "none");
  assert.equal(drawn.gates.exit.state, "none");
});

test("a null entry gate opens by hand (ready), and a null exit gate closes on membership", () => {
  const drawn = view([member(1, "queued")], { entryGate: null, exitGate: null });
  assert.equal(drawn.state, "ready");
  assert.equal(drawn.gates.exit.state, "none");
  assert.match(drawn.gates.exit.why, /closes when every member is closed/);
  // THE CLOSE NOBODY AUTHORED A GATE FOR: every member closed is the close, and the state says how it got there.
  const closed = view([member(1, "done"), member(2, "done")], { entryGate: null, exitGate: null });
  assert.equal(closed.state, "done");
  assert.match(closed.stateWhy, /closes on its membership/);
  // A named abandonment closes a member; a bare one is a status word and closes nothing.
  const named = view([member(1, "done"), member(2, "queued", { abandoned: { reason: "the feed was retired" } })], { entryGate: null, exitGate: null });
  assert.equal(named.state, "done");
  assert.match(named.stateWhy, /1 abandoned for a named reason/);
  const bare = view([member(1, "done"), member(2, "queued", { abandoned: true })], { entryGate: null, exitGate: null });
  assert.equal(bare.state, "ready");
  // A GATE THAT WAS AUTHORED STILL DECIDES: membership alone never closes a wave that names an exit gate.
  const gated = view([member(1, "done")], { exitGate: { check: "pr-merged" } });
  assert.notEqual(gated.state, "done");
});

test("the wave record on disk has NO state field, and a hand-written one is not read as state", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-waves-derive-"));
  const file = path.join(dir, "waves.json");
  const record = { ...wave(), state: "done", doneAt: "2026-11-21T00:00:00.000Z" };
  writeFileSync(file, `${JSON.stringify({ version: 1, byInitiative: { init_a: [record] } }, null, 2)}\n`, "utf8");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const s = new Waves({ file, log: () => {} });
  const [loaded] = s.wavesFor("init_a");
  assert.equal("state" in loaded, false, "the store's record shape carries no state");
  assert.equal("doneAt" in loaded, false);
  // The fold, not the record, decides: one running member still reads running.
  const drawn = waveView({ wave: loaded, members: [member(1, "running")] });
  assert.equal(drawn.state, "running");
  // And no read wrote anything back.
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).byInitiative.init_a[0], record);
});

test("a task that names its own pipeline keeps it; one that names none inherits the wave's template", () => {
  const inherited = view([member(1, "queued"), member(2, "queued", { pipeline: "my-own-pipeline" })], { template: "poc-to-uat" });
  assert.equal(inherited.members[0].pipeline, "poc-to-uat");
  assert.equal(inherited.members[0].pipelineFrom, "wave");
  assert.equal(inherited.members[1].pipeline, "my-own-pipeline");
  assert.equal(inherited.members[1].pipelineFrom, "task");
});
