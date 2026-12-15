// THE SALVAGE COMMIT: a run the panel reaps or loses never leaves uncommitted work behind.
//
// Measured 2026-12-03: a worker run in a cut tree was reaped mid-edit. The tree stayed dirty with no commit of its
// own, and every gate that reads the tree then called it unfinished in one direction and finished in the other - a
// SPAWN IN refused it as "already finished" (NO COMMITS), a fresh cut refused it as unfit (twelve dirty files), and
// the work could be neither continued nor replaced. The panel itself can settle the tree: when it ends a run, the
// files that run wrote are committed on its branch, in the tree, with a message naming the row and the run.
//
// What this file pins:
//
//   1. a run the quiet-window reaper stops leaves a commit `wip: row <id> salvaged from run <run>` and a clean tree;
//   2. a tree with nothing to save gets no empty commit;
//   3. a run the panel LOSES (a gateway restart) gets the same salvage;
//   4. the reader's own checkout is never committed into, even when a card points at it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";

const MIN = 60_000;
const EMAIL = ["salvage", "example.invalid"].join(String.fromCharCode(64));

const slash = (p) => String(p).replace(/\\/g, "/");

// A real repository on main and one real worktree cut from it: the salvage has to be a git commit in that tree, so
// the fixture is git rather than a string.
function repo(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-reap-salvage-"));
  const git = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, "-c", "user.name=Salvage Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Salvage Fixture");
  git(dir, "config", "user.email", EMAIL);
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "config", "core.autocrlf", "false");
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "seed.txt"), "the base's own work\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "the base's own work");
  const tree = slash(path.join(dir, ".worktrees", "salvage-tree"));
  git(dir, "worktree", "add", "-q", "-b", "wtgui/salvage-tree", tree, "main");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return { dir, tree, git };
}

const answer = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// The panel watching one card, with the gateway stubbed so the reap's stop and the loss's probe never leave the box.
async function panel(t, { card = {} } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-reap-salvage-home-"));
  const logs = [];
  const jobs = new Jobs({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      apiServer: { url: "http://gateway.test", key: "test-key" },
      jobMaxRuntimeSeconds: 7200,
      defaultCwd: dir,
      // THE TREE IS STATED STILL (queue row 1116): every case here writes its files from the test process seconds
      // before the sweep, which is exactly the fresh write a WORKING run leaves. The subject is the salvage, so the
      // tree half of the reaper's question is answered instead of read.
      treeLivenessFor: () => ({ live: [], fresh: null }),
    },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
    children: { killScope: () => 0 },
  });
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const at = String(url);
    if (at.endsWith("/stop")) return answer({ ok: true });
    if (at.endsWith("/v1/capabilities")) return answer({ features: {}, version: "test" });
    if (at.includes("/v1/runs/")) return answer({ id: "run-salvage-1", status: "interrupted" });
    return answer({ ok: true });
  };
  t.after(async () => {
    globalThis.fetch = real;
    for (const key of ["titleSweep", "approvalSweep", "approvalReconcile", "statsTimer", "persistTimer"]) {
      if (jobs[key]) clearInterval(jobs[key]);
      if (jobs[key]) clearTimeout(jobs[key]);
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const job = {
    id: "job-salvage-1",
    thread: "wtgui-a-salvaged-worker-91ab2c",
    runId: "run-salvage-1",
    status: "running",
    prompt: "write the change",
    model: "test/model",
    budget: 1800,
    queueRow: 899,
    cwd: null,
    startedAt: new Date(Date.now() - 60 * MIN).toISOString(),
    lastEventAt: Date.now() - 30 * MIN,
    lines: [{ kind: "init", text: "run run-salvage-1", at: Date.now() - 60 * MIN }],
    streamOpen: true,
    ...card,
  };
  jobs.jobs.set(job.id, job);
  return { jobs, job, logs, dir };
}

test("1. a reaped run leaves a salvage commit naming the row and the run, and a clean tree", async (t) => {
  const r = repo(t);
  writeFileSync(path.join(r.tree, "half-written.js"), "the worker's unfinished edit\n");
  writeFileSync(path.join(r.tree, "docs", "notes.md"), "what the worker found\n");
  assert.notEqual(r.git(r.tree, "status", "--porcelain"), "", "the fixture starts dirty");

  const { jobs, job } = await panel(t, { card: { cwd: r.tree } });
  const reaped = await jobs.sweepStalledRuns({ now: Date.now() });
  assert.equal(reaped.length, 1, "the quiet run past its budget is reaped");
  assert.equal(job.status, "interrupted", "the card settles");

  assert.equal(r.git(r.tree, "status", "--porcelain"), "", "no reap leaves uncommitted work");
  assert.equal(r.git(r.tree, "log", "-1", "--format=%s"), "wip: row 899 salvaged from run run-salvage-1", "the commit names the row and the run");
  assert.equal(r.git(r.tree, "show", "HEAD:half-written.js"), "the worker's unfinished edit", "the worker's files are what was saved");
  assert.equal(r.git(r.tree, "rev-list", "--count", "main..HEAD"), "1", "one salvage commit, and no more");
});

test("2. a tree with nothing to save gets no empty commit", async (t) => {
  const r = repo(t);
  const before = r.git(r.tree, "rev-parse", "HEAD");
  const { jobs } = await panel(t, { card: { cwd: r.tree } });
  await jobs.sweepStalledRuns({ now: Date.now() });
  assert.equal(r.git(r.tree, "rev-parse", "HEAD"), before, "a clean tree is left exactly as it was");
});

test("3. a run the panel loses to a gateway restart gets the same salvage", async (t) => {
  const r = repo(t);
  writeFileSync(path.join(r.tree, "still-here.js"), "work a restart must not lose\n");
  const { jobs, job } = await panel(t, { card: { cwd: r.tree } });
  job.status = "interrupted";
  job.termination = { by: "gateway", detail: "the gateway restarted" };
  await jobs.stopInterruptedRuns([job], { reason: "the gateway restarted while this was running" });

  assert.equal(r.git(r.tree, "status", "--porcelain"), "", "a lost run's files are committed too");
  assert.equal(r.git(r.tree, "log", "-1", "--format=%s"), "wip: row 899 salvaged from run run-salvage-1", "with the same sentence");
  assert.equal(r.git(r.tree, "show", "HEAD:still-here.js"), "work a restart must not lose", "and the work itself");
});

test("4. the reader's own checkout is never committed into", async (t) => {
  const r = repo(t);
  writeFileSync(path.join(r.dir, "reader-edit.txt"), "the reader's own file\n");
  const before = r.git(r.dir, "rev-parse", "HEAD");
  const { jobs } = await panel(t, { card: { cwd: r.dir, baseCheckout: true, thread: "wtgui-a-salvaged-worker-91ab2c" } });
  await jobs.sweepStalledRuns({ now: Date.now() });
  assert.equal(r.git(r.dir, "rev-parse", "HEAD"), before, "the checkout gets no commit");
  assert.match(r.git(r.dir, "status", "--porcelain"), /^\?\? reader-edit\.txt$/m, "and keeps the reader's file untracked");
});
