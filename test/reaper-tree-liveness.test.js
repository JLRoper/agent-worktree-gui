// THE REAPER READS THE TREE, AND SIZES THE BUDGET BY KIND (queue row 1116).
//
// MEASURED: row 1112's first run was stopped at 30m05s with "nothing on the run's stream for 1020s (the 600s quiet
// window) and the run was past its 1800s budget", while the tree's own file mtimes read 09:13, 09:16, 09:17, 09:18 and
// 09:20 - five files written INSIDE that silence. The run was working inside one long command; the panel measured a
// STREAM, not the work. And six of the last seven turnover runs were past 1800s, so the budget itself was too small for
// the kind of work a turnover row is.
//
// The contract these cases pin:
//
//   1. a run with a LIVE CHILD in its tree is not reaped at the quiet window, even past budget, and the exemption is
//      journaled once per run naming the child;
//   2. a run whose tree was WRITTEN inside the window is not reaped, and the journal names the path;
//   3. a run whose tree is genuinely still and whose stream is silent IS reaped, and its sentence names the tree
//      evidence (no live child, no write, the newest file);
//   4. a turnover job with no stated budget reads 5400 and an implementation job 3600, while a job with no kind at all
//      keeps the panel's 1800;
//   5. a stated budget still wins over the kind's default.
//
// Steps are short and every case is a direct file: `node --test test/reaper-tree-liveness.test.js`.
import assert from "node:assert/strict";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { liveChildren, namesTree, newestWriteInTree, treeLiveness } from "../lib/tree-liveness.js";
import { RUN_BUDGET_BY_KIND } from "../lib/run-budget.js";

// lib/jobs.js reads the Hermes store for a card's title and stats; keep it out of the reader's own state.
process.env.HERMES_HOME = await mkdtemp(path.join(os.tmpdir(), "wtgui-tree-live-home-"));

const MIN = 60_000;
const THREAD = "wtgui-a-long-command-worker-4b7e12";
const answer = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// A panel watching one card in a real (empty) tree, with the gateway stubbed. `treeRead` is what the reaper's tree
// question is answered with: absent means the REAL read (lib/tree-liveness.js), with the process table stated empty so
// no case here depends on what this machine happens to be running.
async function panel(t, { config = {}, card = {}, treeRead = undefined } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-tree-live-"));
  const tree = path.join(dir, "the-tree");
  await writeFile(path.join(dir, "seed.txt"), "seed\n");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(tree, { recursive: true });
  const logs = [];
  const calls = [];
  const jobs = new Jobs({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      apiServer: { url: "http://gateway.test", key: "test-key" },
      jobMaxRuntimeSeconds: 7200,
      defaultCwd: dir,
      treeLivenessFor: treeRead === undefined ? async ({ tree: where, since }) => treeLiveness({ tree: where, since, rows: [] }) : treeRead,
      ...config,
    },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
    children: { killScope: () => 0 },
  });
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET" });
    if (String(url).endsWith("/stop")) return answer({ ok: true });
    if (String(url).endsWith("/v1/capabilities")) return answer({ features: {}, version: "test" });
    return answer({ ok: true });
  };
  t.after(async () => {
    globalThis.fetch = real;
    for (const key of ["titleSweep", "approvalSweep", "approvalReconcile", "statsTimer", "persistTimer"]) {
      if (jobs[key]) clearInterval(jobs[key]);
      if (jobs[key]) clearTimeout(jobs[key]);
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
  return { jobs, job, logs, calls, dir, tree };
}

const stops = (calls) => calls.filter((c) => c.url.endsWith("/stop") && c.method === "POST");

// ---------------------------------------------------------------------------------------------
// 1. a live child in the tree: work, not a stall
// ---------------------------------------------------------------------------------------------
test("a run with a live child in its tree is not reaped at the quiet window, even past budget", async (t) => {
  const { jobs, job, logs, calls } = await panel(t, {
    treeRead: async () => ({ live: [{ pid: 4242, name: "node.exe", startedAt: new Date(Date.now() - 20 * MIN).toISOString() }], fresh: null }),
  });
  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });

  assert.deepEqual(reaped, [], "nothing was stopped");
  assert.equal(job.status, "running", "the card stays live");
  assert.equal(stops(calls).length, 0, "the gateway was never asked to stop it");
  assert.equal(job.treeExempt?.live?.[0]?.pid, 4242, "the exemption records the child it saw");
  assert.match(job.treeExempt.reason, /pid 4242/, "and the record names it");
  assert.ok(logs.some((l) => l.startsWith(`run ${job.id}: reap stood down`) && /pid 4242/.test(l)), "the journal names the child");
  assert.ok(!job.reaped, "and no reap record was written");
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
// 3. a genuinely still tree: still a stall, and the sentence now says so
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
});

test("a card with no tree is reaped without claiming a tree it did not read", async (t) => {
  const { jobs, job } = await panel(t, { card: { cwd: null, worktreePath: null, ownerPath: null } });
  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });
  assert.equal(reaped.length, 1);
  assert.ok(!/its tree was still/.test(job.error), "no tree was read, so no tree is claimed");
});

// ---------------------------------------------------------------------------------------------
// 4. the budget, sized by kind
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
// 5. the module's own reads: the second half of the evidence, without a process table
// ---------------------------------------------------------------------------------------------
test("a command line names a tree in either slash form, and a short path never matches", () => {
  assert.equal(namesTree("node C:/work/.worktrees/row-1/lib/x.js", "C:\\work\\.worktrees\\row-1"), true);
  assert.equal(namesTree("git -C C:\\work\\.worktrees\\row-1 status", "C:/work/.worktrees/row-1/"), true);
  assert.equal(namesTree("node C:/work/.worktrees/row-10/x.js", "C:/work/.worktrees/row-1"), true, "a prefix match is still work in a nested path");
  assert.equal(namesTree("powershell Get-CimInstance Win32_Process", "C:/work/.worktrees/row-1"), false);
  assert.equal(namesTree("node server.js", "/x"), false, "a two character tree is a substring of half the machine");
});

test("the live children leave out the reader's own census call", () => {
  const rows = [
    { pid: 10, name: "node.exe", created: null, commandLine: "node C:/t/.worktrees/r1/build.js" },
    { pid: 11, name: "pwsh.exe", created: null, commandLine: "pwsh -Command Get-CimInstance Win32_Process" },
    { pid: 12, name: "node.exe", created: null, commandLine: "node server.js" },
  ];
  const live = liveChildren({ rows, tree: "C:/t/.worktrees/r1" });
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
