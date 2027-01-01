// THE REAPER READS THE TREE, AND SIZES THE BUDGET BY KIND (queue row 1116), AND THE GATEWAY SAYS WHOSE CHILD IS WHOSE
// (queue row 1716).
//
// MEASURED: row 1112's first run was stopped at 30m05s with "nothing on the run's stream for 1020s (the 600s quiet
// window) and the run was past its 1800s budget", while the tree's own file mtimes read 09:13, 09:16, 09:17, 09:18 and
// 09:20 - five files written INSIDE that silence. The run was working inside one long command; the panel measured a
// STREAM, not the work. And six of the last seven turnover runs were past 1800s, so the budget itself was too small for
// the kind of work a turnover row is.
//
// MEASURED AGAIN, and the other way round, 2026-12-31 on run 7bb89d14: two runs the 00:43 panel bounce killed kept a
// running chip for two hours, and the reaper printed `reap stood down` for a `node.exe` whose command line still named
// the tree - the DEAD run's own lander child, parent gone, no event stream. So a process is not evidence of life: the
// gateway is, and the same status read that refuses a hold (queue row 1022) decides what a child means.
//
// The contract these cases pin:
//
//   1. a run with a LIVE CHILD in its tree is not reaped at the quiet window, even past budget, and the exemption is
//      journaled once per run naming the child AND the gateway's own answer it rests on;
//   2. a run whose tree was WRITTEN inside the window is not reaped, and the journal names the path;
//   3. a run whose tree is genuinely still and whose stream is silent IS reaped, and its sentence names the tree
//      evidence (no live child, no write, the newest file) - unchanged by row 1716, because there is no child to
//      attribute;
//   4. a turnover job with no stated budget reads 5400 and an implementation job 3600, while a job with no kind at all
//      keeps the panel's 1800;
//   5. a stated budget still wins over the kind's default;
//   6. THE QUEUE ROW 1716 CASE: a run the gateway has no record of, whose dead child still holds the tree, is REAPED,
//      the child is named as an ORPHAN, and the decision (leave, by default) is on the card and in the record - never
//      `reap stood down`;
//   7. `orphanPolicy: "kill"` kills it instead, through an injected killer, saying what it cost - and is refused while
//      another live run holds the same tree;
//   8. a gateway that cannot be asked reaps NOTHING on a child nobody can attribute: it says it could not tell, and
//      after the bounded window it reaps and LEAVES the child.
//
// Steps are short and every case is a direct file: `node --test test/reaper-tree-liveness.test.js`.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs, orphanSentenceOf } from "../lib/jobs.js";
import {
  attributeChildren,
  gatewayLiveness,
  liveChildren,
  namesTree,
  newestWriteInTree,
  RUN_ALIVE,
  RUN_DEAD,
  RUN_UNANSWERED,
  treeLiveness,
} from "../lib/tree-liveness.js";
import { RUN_BUDGET_BY_KIND } from "../lib/run-budget.js";

// lib/jobs.js reads the Hermes store for a card's title and stats; keep it out of the reader's own state.
process.env.HERMES_HOME = await mkdtemp(path.join(os.tmpdir(), "wtgui-tree-live-home-"));

const MIN = 60_000;
const THREAD = "wtgui-a-long-command-worker-4b7e12";
const answer = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const notFound = (body = { error: "not_found" }) => answer(body, 404);

// The gateway's status document as `GET /v1/runs/<id>` answers it, `updated_at` in epoch SECONDS. `stale` is the shape
// that reaches the tree read: the gateway still HOLDS the run but its clock has not moved since the panel last heard
// it, so the hold (queue row 1022) does not fire and the tree evidence is what decides.
const runDoc = ({ status = "running", updatedAt = (Date.now() - 40 * MIN) / 1000, lastEvent = "tool.completed" } = {}) => ({
  object: "hermes.run",
  run_id: "run_long_command_1",
  status,
  updated_at: updatedAt,
  created_at: updatedAt - 3600,
  last_event: lastEvent,
});

// A panel watching one card in a real (empty) tree, with the gateway stubbed. `treeRead` is what the reaper's tree
// question is answered with (absent means the REAL read, with the process table stated empty so no case here depends on
// what this machine happens to be running). `gateway` is the runs API's answer: a document, `"unreachable"`, or a
// function of the url - default `runDoc()` with a frozen clock, which is the case where the tree decides.
//
// `bootSettle: false` IS PART OF THE HARNESS: the panel's boot backstop (lib/jobs/tree-record.js `settleBootRuns`) fires
// 1.5s after load and asks the gateway about every live card it can see, so a sweep slower than that (a real process
// table read is seconds on this host) would have `unknown` written over the card mid-case by a different subject.
// `childProbeFor` states the child's own probe instead of reading this machine's table.
async function panel(t, { config = {}, card = {}, treeRead = undefined, gateway = undefined, orphanPolicy = undefined, killPidFor = undefined } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-tree-live-"));
  const tree = path.join(dir, "the-tree");
  await writeFile(path.join(dir, "seed.txt"), "seed\n");
  await mkdir(tree, { recursive: true });
  const logs = [];
  const calls = [];
  const killed = [];
  const jobs = new Jobs({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      apiServer: { url: "http://gateway.test", key: "test-key" },
      jobMaxRuntimeSeconds: 7200,
      defaultCwd: dir,
      bootSettle: false,
      orphanPolicy,
      childProbeFor: async (pid, { child = null } = {}) => ({
        pid: Number(pid),
        exists: child?.exists === false ? false : true,
        name: String((child && child.name) || "node.exe"),
        commandLine: String((child && child.commandLine) || ""),
        at: new Date().toISOString(),
      }),
      killPidFor:
        killPidFor ||
        (async (pid) => {
          killed.push(Number(pid));
          return { ok: true, how: "taskkill /T /F (stub)" };
        }),
      treeLivenessFor: treeRead === undefined ? async ({ tree: where, since }) => treeLiveness({ tree: where, since, rows: [] }) : treeRead,
      ...config,
    },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
    children: { killScope: () => 0 },
  });
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ url: href, method: init.method || "GET" });
    if (href.endsWith("/stop")) return answer({ ok: true });
    if (href.endsWith("/v1/capabilities")) return answer({ features: {}, version: "test" });
    if (/\/v1\/runs\/[^/]+$/.test(href)) {
      if (typeof gateway === "function") return gateway(href, init);
      if (gateway === "unreachable") return Promise.reject(new Error("connect ECONNREFUSED 127.0.0.1:1"));
      if (gateway === "gone") return notFound();
      if (gateway === "no-verdict") return answer({ ok: true });
      return answer(gateway || runDoc());
    }
    return answer({ ok: true });
  };
  t.after(async () => {
    globalThis.fetch = real;
    for (const key of ["titleSweep", "approvalSweep", "approvalReconcile", "statsTimer", "persistTimer"]) {
      if (jobs[key]) clearInterval(jobs[key]);
      if (jobs[key]) clearTimeout(jobs[key]);
    }
    for (const j of jobs.jobs.values()) {
      clearInterval(j.poller);
      clearTimeout(j.timer);
      clearInterval(j.statsTimer);
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const job = {
    id: "job-long-command",
    thread: THREAD,
    runId: "run_long_command_1",
    status: "running",
    prompt: "do the long thing",
    model: "test/model",
    budget: null,
    cwd: tree,
    branch: "wtgui/a-long-command-4b7e12",
    startedAt: new Date(Date.now() - 90 * MIN).toISOString(),
    lastEventAt: Date.now() - 30 * MIN,
    lines: [{ kind: "init", text: "run run_long_command_1", at: Date.now() - 90 * MIN }],
    streamOpen: true,
    ...card,
  };
  jobs.jobs.set(job.id, job);
  return { jobs, job, logs, calls, killed, dir, tree };
}

const stops = (calls) => calls.filter((c) => c.url.endsWith("/stop") && c.method === "POST");

// THE MEASURED ORPHAN: a lander child, its run gone from the gateway, the tree on its command line. The path is
// written relative because the real one carried this machine's drive root, and tools/absolute-paths.mjs refuses a
// line a reader cannot open - the shape that matters here is `--tree <a worktree>`, not whose disk it was on.
const LANDER = {
  pid: 36980,
  name: "node.exe",
  startedAt: "2026-12-31T00:44:12.000Z",
  commandLine:
    "node tools/land-pr-command.mjs 1744 --tree .worktrees/20261230_1844_ASSISTANT-3_stampOwner",
};

// ---------------------------------------------------------------------------------------------
// 1. a live child in the tree, for a run the gateway still holds: work, not a stall
// ---------------------------------------------------------------------------------------------
test("a live run's child mid-test is not reaped, and the stand-down quotes the gateway's own answer", async (t) => {
  const { jobs, job, logs, calls } = await panel(t, {
    treeRead: async () => ({ live: [{ pid: 4242, name: "node.exe", startedAt: new Date(Date.now() - 20 * MIN).toISOString() }], fresh: null }),
  });
  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });

  assert.deepEqual(reaped, [], "nothing was stopped");
  assert.equal(job.status, "running", "the card stays live");
  assert.equal(stops(calls).length, 0, "the gateway was never asked to stop it");
  assert.equal(job.treeExempt?.live?.[0]?.pid, 4242, "the exemption records the child it saw");
  assert.match(job.treeExempt.reason, /pid 4242/, "and the record names it");
  // THE AUTHORITY IT RELIED ON (queue row 1716), quoted from the same read that refused the hold: without this the
  // stand-down rests on a command line again, which is the defect the case above this one measured.
  assert.equal(job.treeExempt?.gateway?.verdict, "alive", "the stand-down records the gateway's verdict");
  assert.match(job.treeExempt.gateway.why, /the gateway says run run_long_command_1 is running/, "and quotes its words");
  // The clock rides between the two halves when the gateway has one, so the halves are asserted rather than the whole
  // sentence: a reader re-checks the run a minute later by `updated_at`, which "running" alone cannot answer.
  assert.match(job.treeExempt.reason, /the gateway says run run_long_command_1 is running(, its clock last moved [^,]+,)? so a child naming the tree can be that run's work/, "the sentence leads with the authority");
  assert.ok(logs.some((l) => l.startsWith(`run ${job.id}: reap stood down`) && /pid 4242/.test(l)), "the journal names the child");
  assert.ok(!job.reaped, "and no reap record was written");
  assert.ok(!job.reaped?.orphans, "nothing was called an orphan");
});

test("the exemption is journaled once per run, not once per sweep tick", async (t) => {
  const { jobs, job, logs } = await panel(t, {
    treeRead: async () => ({ live: [{ pid: 5150, name: "node.exe", startedAt: null }], fresh: null }),
  });
  await jobs.sweepStalledRuns({ now: Date.now() });
  await jobs.sweepStalledRuns({ now: Date.now() });
  const lines = logs.filter((l) => l.startsWith(`run ${job.id}: reap stood down`));
  assert.equal(lines.length, 1, "one line for the run, however many passes it survives");
  assert.equal(job.status, "running");
});

// ---------------------------------------------------------------------------------------------
// 2. a fresh write inside the window: the defect row 1112 measured
// ---------------------------------------------------------------------------------------------
test("a run whose tree was written inside the window is not reaped, and the journal names the path", async (t) => {
  const { jobs, job, logs, calls, tree } = await panel(t);
  // Exactly row 1112: the stream has said nothing for 30 minutes and a file lands in the tree now.
  await writeFile(path.join(tree, "half-written.js"), "the worker's edit, in the silence\n");

  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });
  assert.deepEqual(reaped, [], "a tree that was just written is a run that is working");
  assert.equal(job.status, "running");
  assert.equal(stops(calls).length, 0);
  assert.match(job.treeExempt?.fresh?.path || "", /half-written\.js$/, "the evidence is the path itself");
  assert.ok(logs.some((l) => /half-written\.js was written/.test(l) && /inside the window/.test(l)), `the journal names the path and its age: ${logs.join(" | ")}`);
});

// ---------------------------------------------------------------------------------------------
// 3. a genuinely still tree with NO child: still a stall, and the sentence still says so - unchanged
// ---------------------------------------------------------------------------------------------
test("a quiet run whose tree is still IS reaped, and its sentence names the tree evidence", async (t) => {
  const { jobs, job, tree } = await panel(t);
  const old = Math.round((Date.now() - 4 * 60 * MIN) / 1000);
  await writeFile(path.join(tree, "notes.md"), "work from the morning\n");
  await utimes(path.join(tree, "notes.md"), old, old);

  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });
  assert.equal(reaped.length, 1, "quiet, past budget, and its tree is still: a stall");
  assert.equal(job.status, "interrupted");
  assert.match(job.error, /nothing on the run's stream for 30m 00s/, "the stream half still reads as it did");
  assert.match(job.error, /past its 1800s budget/, "and the budget half");
  assert.match(job.error, /its tree was still: no live child and nothing written under it since the window opened/, "THE THIRD FACT: the tree was read and it was still");
  assert.match(job.error, /the newest file is .*notes\.md/, "and the evidence names the file it looked at");
  assert.equal(job.termination?.by, "reaper");
  assert.ok(job.termination?.treeStill?.tree, "the termination carries the tree it read");
  assert.match(job.summary?.completion?.reason || jobs.summary(job).completion?.reason || "", /its tree was still/, "and the card's own sentence says it too");
  // A RUN WITH NO CHILD AT ALL IS UNCHANGED (queue row 1716, case 3): no orphan is named because none was read.
  assert.equal(job.reaped?.orphans, undefined, "no orphan is recorded on a card that had no child");
  assert.ok(!/ORPHAN/.test(job.error), "and the sentence says nothing about an orphan");
  assert.equal(job.orphanWait, null, "and no wait was taken");
});

test("a card with no tree is reaped without claiming a tree it did not read", async (t) => {
  const { jobs, job } = await panel(t, { card: { cwd: null, worktreePath: null, ownerPath: null } });
  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });
  assert.equal(reaped.length, 1);
  assert.ok(!/its tree was still/.test(job.error), "no tree was read, so no tree is claimed");
});

// ---------------------------------------------------------------------------------------------
// 4. THE QUEUE ROW 1716 CASE: the dead run's child is an ORPHAN, and the reaper acts on it
// ---------------------------------------------------------------------------------------------
test("a run the gateway has no record of is reaped, and its dead child is NAMED as an orphan, not stood down for", async (t) => {
  const { jobs, job, logs, calls, killed } = await panel(t, {
    gateway: "gone",
    treeRead: async () => ({ live: [LANDER], fresh: null }),
  });
  // The chip state BEFORE: a live card whose stream has been silent past the window and past its budget.
  const before = jobs.summary(job).stuck;
  assert.equal(before?.state, "quiet", "before: the card reads quiet");
  assert.equal(before?.overBudget, true, "before: and past its budget");
  assert.equal(job.status, "running", "before: and it is still wearing a running chip");
  // The row's own tree hold, written the way a POST writes it: this is what blocks a re-cut until it is released.
  jobs.noteRunHold(job);
  assert.ok(jobs.runLedger.entryFor(job.runId), "before: the run's tree is held by the ledger");

  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });

  // AFTER: reaped in one pass, the chip gone, the tree free, and the child named.
  assert.equal(reaped.length, 1, "ONE pass reaps it - the two hours of standing down are the defect");
  assert.equal(job.status, "interrupted", "after: the running chip is gone");
  // THE CHIP, AFTER: the quiet readout that was on the card before is gone and a `reaped` readout stands in its place,
  // carrying the reason a reader needs - the same record `stuckOf` has always drawn for a reaped card.
  const after = jobs.summary(job).stuck;
  assert.equal(after?.state, "reaped", "after: the card reads reaped, not quiet");
  assert.match(after?.reason || "", /ORPHAN of the terminated run/, "and the readout carries the orphan it left");
  assert.equal(jobs.runLedger.entryFor(job.runId), null, "after: the tree is released, so a re-cut or a re-issue can happen");
  assert.equal(job.reapHeld, null, "no hold was taken");
  assert.equal(job.orphanWait, null, "no wait was taken: the gateway answered (404)");
  assert.equal(job.reaped?.gateway?.known, false, "the record says what the gateway answered");
  assert.equal(job.termination?.treeStill?.gateway?.verdict, "dead", "and the verdict the tree read was made against");

  // NOT `reap stood down`: the sentence says ORPHAN, names the pid and the command line, and says what was done.
  assert.match(job.error, /the gateway has no record of run run_long_command_1 \(HTTP 404\)/, `the reason quotes the gateway: ${job.error}`);
  assert.match(job.error, /ORPHAN of the terminated run/, "and names the process an orphan");
  assert.match(job.error, /pid 36980, node\.exe/, "by pid and name, never a bare pid");
  assert.match(job.error, /land-pr-command\.mjs/, "and by the command line a reader can re-check");
  assert.ok(!/reap stood down/.test(logs.join("\n")), "the reaper did NOT stand down");
  assert.ok(logs.some((l) => /orphan left: pid 36980/.test(l)), `the journal names the orphan and the action: ${logs.join(" | ")}`);
  assert.ok(job.lines.some((l) => /orphan left: pid 36980/.test(l.text || "")), "and so does the card's own console");

  // THE DECISION, MADE OUT LOUD AND RECORDED (leave is the default, and it says what it costs).
  const orphan = job.reaped?.orphans?.[0];
  assert.equal(orphan?.pid, 36980);
  assert.equal(orphan?.action, "left", "the default policy leaves it");
  assert.match(orphan?.why || "", /left it running: the reaper did not start it/, "and the record states the cost of leaving");
  assert.match(orphan?.why || "", /busy tree directory on Windows/, "including the price of the default");
  assert.equal(orphan?.exists, true, "and the probe beside it says whether the pid was still there");
  assert.equal(orphan?.startedBeforeLastEvent, true, "corroboration: it started before the last thing the panel heard");
  assert.deepEqual(killed, [], "nothing was killed: the default does not kill");
  assert.equal(stops(calls).length, 1, "the gateway was still asked to stop the run it no longer has");
});

test("orphanPolicy kill kills the orphan through ONE kill, and says what that choice costs", async (t) => {
  const { jobs, job, killed, logs } = await panel(t, {
    gateway: "gone",
    orphanPolicy: "kill",
    treeRead: async () => ({ live: [LANDER], fresh: null }),
  });
  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });
  assert.equal(reaped.length, 1);
  assert.deepEqual(killed, [36980], "exactly one kill, on the orphan's own pid");
  assert.equal(job.reaped?.orphans?.[0]?.action, "killed");
  assert.match(job.reaped.orphans[0].why, /killed it \(taskkill \/T \/F \(stub\)\)/, "the record says how");
  assert.match(job.error, /killed it/, "and the card's sentence says it was killed");
  assert.ok(logs.some((l) => /orphan killed: pid 36980/.test(l)), "the journal says killed, not left");
});

test("the kill policy is refused while ANOTHER live run holds the same tree", async (t) => {
  const { jobs, job, tree, killed } = await panel(t, {
    gateway: "gone",
    orphanPolicy: "kill",
    treeRead: async () => ({ live: [LANDER], fresh: null }),
  });
  // A second live run in the same tree is a collision the panel permits; the process this command line names can be
  // THAT run's child, so the kill is refused and says why.
  jobs.jobs.set("job-the-other-one", {
    id: "job-the-other-one",
    thread: "wtgui-the-other-run-aaaaaa",
    runId: "run_the_other_one",
    status: "running",
    prompt: "the other run in the same tree",
    cwd: tree,
    startedAt: new Date().toISOString(),
    lastEventAt: Date.now(),
    lines: [],
  });
  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });
  assert.equal(reaped.length, 1, "the dead run is still reaped");
  assert.deepEqual(killed, [], "but nothing was killed");
  assert.equal(job.reaped?.orphans?.[0]?.action, "left");
  assert.match(job.reaped.orphans[0].why, /another live run \(job-the-other-one\) holds the same tree/, "and the refusal names the run");
});

// ---------------------------------------------------------------------------------------------
// 5. the gateway cannot be asked: nothing reaped on an attribution nobody made
// ---------------------------------------------------------------------------------------------
test("a gateway that cannot be asked reaps nothing on a child nobody can attribute - it says it could not tell", async (t) => {
  const { jobs, job, logs } = await panel(t, {
    gateway: "unreachable",
    treeRead: async () => ({ live: [{ ...LANDER, pid: 9696 }], fresh: null }),
  });
  const first = await jobs.sweepStalledRuns({ now: Date.now() });
  assert.deepEqual(first, [], "nothing is reaped while the child cannot be attributed");
  assert.equal(job.status, "running", "the card keeps its chip");
  assert.equal(jobs.summary(job).orphanWait?.pids?.[0], 9696, "the card carries the wait and the pid");
  assert.match(job.orphanWait.reason, /the gateway could not be asked about run run_long_command_1/, "naming the gateway's failure");
  assert.match(job.orphanWait.reason, /cannot be attributed to the run/, "and why nothing was done");
  assert.equal(logs.filter((l) => l.startsWith(`run ${job.id}: reap waited`)).length, 1, "said once, not once per pass");
  // A SECOND pass inside the window: still nothing, and no second line.
  assert.deepEqual(await jobs.sweepStalledRuns({ now: Date.now() + 15_000 }), []);
  assert.equal(logs.filter((l) => l.startsWith(`run ${job.id}: reap waited`)).length, 1, "the wait is journaled once");
  // THE WINDOW EXPIRES: the gateway never answered, so the pass reaps and LEAVES the child, named. This is the bound
  // that separates "cannot tell, ask again" from the two-hour silent stand-down.
  const later = await jobs.sweepStalledRuns({ now: Date.now() + 61_000 });
  assert.equal(later.length, 1, "after the bounded window the reap happens");
  assert.equal(job.status, "interrupted");
  assert.equal(job.orphanWait, null, "and the wait is spent");
  assert.equal(job.reaped?.orphans?.[0]?.pid, 9696);
  assert.equal(job.reaped.orphans[0].action, "left", "left, because no kill policy was asked for");
  assert.match(job.error, /ORPHAN of the terminated run/, "the process is still named, as what it is");
});

// ---------------------------------------------------------------------------------------------
// 6. the budget, sized by kind
// ---------------------------------------------------------------------------------------------
test("a turnover job with no stated budget reads 5400 and an implementation job 3600", async (t) => {
  const { jobs, tree, job } = await panel(t);
  jobs.rememberParent(tree, "wtgui/a-turnover-4b7e12", "main", { kind: "turnover", container: true });
  const turnover = { ...job, cwd: tree, branch: "wtgui/a-turnover-4b7e12", budget: null };
  assert.equal(jobs.runKindFor(turnover), "turnover", "the kind is the tree's own record");
  assert.equal(jobs.budgetSecondsFor(turnover), RUN_BUDGET_BY_KIND.turnover);
  assert.equal(jobs.budgetSecondsFor(turnover), 5400, "a turnover row that lands a feature is not a thirty-minute job");

  jobs.rememberParent(tree, "wtgui/an-implementation-4b7e12", "main", { kind: "implementation" });
  const impl = { ...turnover, branch: "wtgui/an-implementation-4b7e12" };
  assert.equal(jobs.runKindFor(impl), "implementation");
  assert.equal(jobs.budgetSecondsFor(impl), 3600);

  jobs.rememberParent(tree, "wtgui/a-research-4b7e12", "main", { kind: "research" });
  assert.equal(jobs.budgetSecondsFor({ ...turnover, branch: "wtgui/a-research-4b7e12" }), 5400, "research reads the same 5400");

  const unstated = { ...turnover, cwd: path.join(path.dirname(tree), "a-tree-with-no-record"), branch: "wtgui/no-record-ffffff", kind: null };
  assert.equal(jobs.runKindFor(unstated), null, "no record and no stated kind is a real answer - null");
  assert.equal(jobs.budgetSecondsFor(unstated), jobs.stallBudgetSeconds, "and the panel's own number stands");
  assert.equal(jobs.budgetSecondsFor(unstated), 1800, "which is today's 1800");
});

test("a stated budget still wins over the kind's default", async (t) => {
  const { jobs, tree, job } = await panel(t);
  jobs.rememberParent(tree, "wtgui/a-turnover-4b7e12", "main", { kind: "turnover", container: true });
  const stated = { ...job, cwd: tree, branch: "wtgui/a-turnover-4b7e12", budget: 900 };
  assert.equal(jobs.budgetSecondsFor(stated), 900, "the card's own number, not the kind's 5400");
  const card = { ...stated, budget: 7200 };
  assert.equal(jobs.budgetSecondsFor(card), 7200, "and a larger one too");
});

test("the quiet chip reads the kind's budget, so the card and the reap agree", async (t) => {
  const { jobs, tree, job } = await panel(t, { card: { startedAt: new Date(Date.now() - 40 * MIN).toISOString(), lastEventAt: Date.now() - 20 * MIN } });
  jobs.rememberParent(tree, "wtgui/a-turnover-4b7e12", "main", { kind: "turnover", container: true });
  job.branch = "wtgui/a-turnover-4b7e12";
  const stuck = jobs.summary(job).stuck;
  assert.equal(stuck?.state, "quiet");
  assert.equal(stuck?.budgetSeconds, 5400, "a 40 minute turnover run is still INSIDE its kind's budget");
  assert.equal(stuck?.overBudget, false);
});

// ---------------------------------------------------------------------------------------------
// 7. the module's own reads: the gateway's verdict, the child attribution, and the tree walk
// ---------------------------------------------------------------------------------------------
test("the gateway's answer becomes one of three verdicts, and each quotes its own evidence", () => {
  assert.equal(gatewayLiveness({ reachable: true, known: true, status: "running", updatedAt: 1 }).verdict, RUN_ALIVE);
  assert.match(gatewayLiveness({ reachable: true, known: true, status: "running", updatedAt: 1, runId: "run_1" }).why, /the gateway says run run_1 is running/);
  // A run it NAMES as ended is dead: nothing can be doing its work.
  assert.equal(gatewayLiveness({ reachable: true, known: true, status: "failed" }).verdict, RUN_DEAD);
  assert.equal(gatewayLiveness({ reachable: true, known: true, status: "unknown" }).verdict, RUN_DEAD, "the gateway's own unknown word is not life");
  // A run it has NO RECORD OF is dead, and that is the shape the measured case answered.
  assert.equal(gatewayLiveness({ reachable: true, known: false, http: 404, runId: "run_1" }).verdict, RUN_DEAD);
  assert.match(gatewayLiveness({ reachable: true, known: false, http: 404, runId: "run_1" }).why, /no record of run run_1 \(HTTP 404\)/);
  // No answer is not a verdict in either direction.
  assert.equal(gatewayLiveness({ reachable: false, error: "connect ECONNREFUSED" }).verdict, RUN_UNANSWERED);
  assert.equal(gatewayLiveness({ reachable: true, known: null, status: 500 }).verdict, RUN_UNANSWERED);
  assert.match(gatewayLiveness({ reachable: false, error: "connect ECONNREFUSED", runId: "run_1" }).why, /could not be asked about run run_1/);
});

test("a child is filed by the verdict: live only for a run the gateway holds, an orphan for one it does not", () => {
  const child = { pid: 7, name: "node.exe" };
  assert.deepEqual(attributeChildren([child], RUN_ALIVE).live, [child], "alive: the child counts as work");
  assert.deepEqual(attributeChildren([child], RUN_ALIVE).orphans, [], "and is not an orphan");
  assert.deepEqual(attributeChildren([child], RUN_DEAD).live, [], "dead: the child is not work");
  assert.deepEqual(attributeChildren([child], RUN_DEAD).orphans, [child], "it is an orphan");
  assert.deepEqual(attributeChildren([child], RUN_UNANSWERED).unattributed, [child], "unanswered: nobody said whose it is");
  assert.deepEqual(attributeChildren([], RUN_DEAD), { live: [], orphans: [], unattributed: [] });
});

test("the orphan's sentence names the pid, the command line and the decision, and nothing when there is none", () => {
  assert.equal(orphanSentenceOf([]), "", "no orphans, no sentence");
  const said = orphanSentenceOf([{ pid: 36980, name: "node.exe", commandLine: "node tools/land-pr-command.mjs 1744", action: "left", why: "left it running" }]);
  assert.match(said, /an ORPHAN of the terminated run/);
  assert.match(said, /pid 36980, node\.exe/);
  assert.match(said, /land-pr-command\.mjs 1744/);
  assert.match(said, /left it running/);
});

test("a command line names a tree in either separator form, and a short path never matches", () => {
  assert.equal(namesTree("node /work/.worktrees/row-1/lib/x.js", "/work/.worktrees/row-1"), true);
  assert.equal(namesTree("git -C \\work\\.worktrees\\row-1 status", "/work/.worktrees/row-1/"), true);
  assert.equal(namesTree("node /work/.worktrees/row-10/x.js", "/work/.worktrees/row-1"), true, "a prefix match is still work in a nested path");
  assert.equal(namesTree("powershell Get-CimInstance Win32_Process", "/work/.worktrees/row-1"), false);
  assert.equal(namesTree("node server.js", "/x"), false, "a two character tree is a substring of half the machine");
});

test("the live children leave out the reader's own census call", () => {
  const rows = [
    { pid: 10, name: "node.exe", created: null, commandLine: "node /t/.worktrees/r1/build.js" },
    { pid: 11, name: "pwsh.exe", created: null, commandLine: "pwsh -Command Get-CimInstance Win32_Process" },
    { pid: 12, name: "node.exe", created: null, commandLine: "node server.js" },
  ];
  const live = liveChildren({ rows, tree: "/t/.worktrees/r1" });
  assert.deepEqual(live.map((c) => c.pid), [10], "the tree's own child, and nothing else");
});

test("the walk finds the newest write and prunes what is not the run's work", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-walk-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  await writeFile(path.join(dir, "old.txt"), "morning\n");
  const old = Math.round((Date.now() - 3 * 60 * MIN) / 1000);
  await utimes(path.join(dir, "old.txt"), old, old);
  const { mkdir } = await import("node:fs/promises");
  await mkdir(path.join(dir, "node_modules", "left-pad"), { recursive: true });
  await writeFile(path.join(dir, "node_modules", "left-pad", "index.js"), "module.exports = 1\n");

  const read = await newestWriteInTree(dir, { since: Date.now() - 10 * MIN });
  assert.equal(read.fresh, null, "a dependency write is not the run's work");
  assert.match(read.newest.path, /old\.txt$/, "and the newest real file is the one the run wrote this morning");

  await writeFile(path.join(dir, "src.js"), "the edit inside the silence\n");
  const after = await newestWriteInTree(dir, { since: Date.now() - 10 * MIN });
  assert.match(after.fresh?.path || "", /src\.js$/, "a file written now IS the evidence");
});

test("a file written after a walk has returned reads as fresh on the next one (row 1843)", async (t) => {
  // THE RISK THIS PINS SHUT. The row offered an answer cached on the tree's own mtime, and the way that fix goes wrong
  // is a write the cache cannot see: an edit to a file that already exists moves the FILE's mtime and leaves every
  // directory's mtime alone, so a key built from directories would answer from before the write. The walk keeps no
  // answer between calls, and this case holds it to that in the dangerous direction - the first walk reads `fresh:
  // null`, and a false null is what reaps a working run.
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-walk-fresh-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const now = Date.now();
  const since = now - MIN;
  const at = (msAgo) => Math.round((now - msAgo) / 1000);

  await writeFile(path.join(dir, "notes.md"), "first\n");
  await utimes(path.join(dir, "notes.md"), at(3 * MIN), at(3 * MIN));
  const filled = await newestWriteInTree(dir, { since });
  assert.equal(filled.fresh, null, "the tree has written nothing inside the window");
  assert.match(filled.newest.path, /notes\.md$/, "and the newest file is the one from three minutes ago");

  // A REWRITE of the file that already existed: no directory's mtime moves for this, which is measured on NTFS and
  // is the whole reason no mtime-keyed answer is kept here.
  await writeFile(path.join(dir, "notes.md"), "second, and longer than the first\n");
  await utimes(path.join(dir, "notes.md"), at(10_000), at(10_000));
  const rewritten = await newestWriteInTree(dir, { since });
  assert.match(rewritten.fresh?.path || "", /notes\.md$/, "a file written after the answer was filled is FRESH");
  assert.equal(rewritten.fresh.mtimeMs, at(10_000) * 1000, "and it carries the mtime the write gave it, not the one the first walk read");

  // A NEW file two levels down: its own directory's mtime moves and the root's does not, so a key built on the root
  // alone would have missed this one too.
  await mkdir(path.join(dir, "a", "b"), { recursive: true });
  await writeFile(path.join(dir, "a", "b", "late.txt"), "later\n");
  await utimes(path.join(dir, "a", "b", "late.txt"), at(5_000), at(5_000));
  const afterNew = await newestWriteInTree(dir, { since });
  assert.match(afterNew.fresh?.path || "", /late\.txt$/, "the new file is the newest write, wherever it was written");
  assert.match(afterNew.newest.path, /late\.txt$/);

  // NOTHING WRITTEN, NOTHING CHANGED: the same answer, so the freshness above is a fresh read and not a moving target.
  const quiet = await newestWriteInTree(dir, { since });
  assert.deepEqual(quiet, afterNew, "a tree nothing touched answers the same answer");
});

test("the walk answers the same at width 1 as at width 32, over the three trees the row names (row 1843)", async (t) => {
  // THE CONCURRENCY PIN. Width is how many stats are in flight, and nothing else: a batching bug here would change the
  // answer for a tree with a deep node_modules, a tree a file was just written in, or a tree nothing touched.
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-walk-width-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const now = Date.now();
  const at = (msAgo) => Math.round((now - msAgo) / 1000);

  // a tree nothing touched
  await mkdir(path.join(dir, "untouched", "deeper"), { recursive: true });
  await writeFile(path.join(dir, "untouched", "deeper", "quiet.txt"), "still\n");
  await utimes(path.join(dir, "untouched", "deeper", "quiet.txt"), at(5 * MIN), at(5 * MIN));
  // a tree with a deep node_modules: 40 files in five levels, none of them the run's work
  let deep = path.join(dir, "node_modules");
  for (let i = 0; i < 5; i += 1) {
    deep = path.join(deep, `level${i}`);
    await mkdir(deep, { recursive: true });
    for (let f = 0; f < 8; f += 1) await writeFile(path.join(deep, `dep${f}.js`), "module.exports = 1\n");
  }
  // a tree a file was just written in, and a third level that exists only to make the walk descend
  await mkdir(path.join(dir, "src", "inner", "innermost"), { recursive: true });
  await writeFile(path.join(dir, "src", "inner", "innermost", "old.js"), "old\n");
  await utimes(path.join(dir, "src", "inner", "innermost", "old.js"), at(4 * MIN), at(4 * MIN));
  await writeFile(path.join(dir, "src", "inner", "pictureViewer.js"), "the file just written\n");
  await utimes(path.join(dir, "src", "inner", "pictureViewer.js"), at(1_000), at(1_000));

  const since = now - MIN;
  const serial = await newestWriteInTree(dir, { since, width: 1 });
  const batched = await newestWriteInTree(dir, { since, width: 32 });
  assert.deepEqual(batched, serial, "width changes how many calls are in flight and nothing about the answer");
  assert.match(batched.fresh?.path || "", /pictureViewer\.js$/, "the file just written is the fresh one");
  assert.equal(batched.truncated, false);
  assert.doesNotMatch(JSON.stringify(batched), /node_modules/, "the dependency tree is not walked at either width");
  assert.equal(batched.walked, serial.walked, "and the same entries were counted");
});

test("an entry past the cap is not walked, and the walk says so (row 1843)", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-walk-cap-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  await mkdir(path.join(dir, "many"), { recursive: true });
  for (let i = 0; i < 30; i += 1) await writeFile(path.join(dir, "many", `f${i}.txt`), "x\n");

  const capped = await newestWriteInTree(dir, { cap: 10 });
  assert.equal(capped.walked, 10, "the cap is the number of entries read, not a hint");
  assert.equal(capped.truncated, true, "a walk that stopped early says so, and a caller can see it did");

  const whole = await newestWriteInTree(dir, { cap: 1000 });
  assert.equal(whole.walked, 31, "one directory and thirty files, counted once each");
  assert.equal(whole.truncated, false);
});
