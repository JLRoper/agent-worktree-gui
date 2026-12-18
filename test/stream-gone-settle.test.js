// A CARD WHOSE RUN THE GATEWAY STILL KNOWS BUT NO LONGER STREAMS (queue row 1234).
//
// The measured defect, 2026-12-18 04:35Z on the live panel: a run's event fetch answered 404, the card fell back to a
// status poll and stayed `running` for ever. Row 1224's run had ALREADY LANDED (PR #1334, main 3.8.3) while its card
// still read running, holding a tree and a queue slot; two other runs on the same panel kept `stream: open` and
// advanced normally, so the gateway was healthy and the gap was per-run.
//
// The three answers these cases pin, in the order the runs API gives them:
//
//   * events 404 and the run read says the run ENDED   -> the card settles on the run's own status (completed here,
//     which is the card's `done`), its files are saved, its park is withdrawn, its tree is released, and the card
//     says it was resolved without a stream;
//   * events 404 and the runs API cannot be read       -> the card is `unknown`: not live, not settled, retryable,
//     holding nothing, with the tree left exactly where it is;
//   * events 404 and the runs API has no record of it  -> the card settles `interrupted` with `runGone`, and the
//     poller stops, so no path leaves a card polling for ever.
//
//   node --test test/stream-gone-settle.test.js
//
// WHAT IS DRIVEN: a real `Jobs` store over real HTTP against a stub Runs API - `follow()` and `poll()` run as
// shipped. One case uses a real git tree so "files saved" is a commit read back with git, not a claim.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs, liveJobsInTree } from "../lib/jobs.js";
import { git } from "../tools/panel-testkit.mjs";

process.env.HERMES_HOME = await mkdtemp(path.join(os.tmpdir(), "wtgui-stream-gone-home-"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RUN = "run_zombiecard1234";

async function waitFor(fn, { timeoutMs = 10_000, stepMs = 20, what = "condition" } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > until) throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}`);
    await sleep(stepMs);
  }
}

// The gateway, as the two routes the panel reads answer it. `run` is what GET /v1/runs/<id> says:
//   "completed" / "running"  a JSON run record with that status
//   "404"                    the gateway has no record of the run
//   "503"                    the runs API answers, and refuses to describe it
// `events` is always "gone": the transport was freed, which is the 404 this row is about.
function makeGateway({ run = "completed" } = {}) {
  const state = { events: 0, reads: 0 };
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      return json(res, 200, { version: "stream-gone-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } });
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (!m) return json(res, 404, { error: { message: "not found" } });
    if ((m[2] || "") === "/events") {
      state.events += 1;
      return json(res, 404, { error: { message: `Run not found: ${m[1]}`, code: "run_not_found" } });
    }
    state.reads += 1;
    if (run === "404") return json(res, 404, { error: { message: `Run not found: ${m[1]}`, code: "run_not_found" } });
    if (run === "503") return json(res, 503, { error: { message: "the runs API is not answering" } });
    return json(res, 200, {
      object: "hermes.run",
      run_id: m[1],
      status: run,
      updated_at: Date.now() / 1000,
      created_at: Date.now() / 1000 - 600,
      last_event: "run.completed",
    });
  });
  return {
    state,
    listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))),
    close: () => {
      server.closeAllConnections?.();
      return new Promise((r) => server.close(() => r()));
    },
  };
}

// A live card, in the panel's own tree shape (`<repo>/.worktrees/<name>`), with a real dirty git tree when the case
// needs one - salvageRun commits inside a tree this panel cut and leaves every other directory alone.
async function liveCard(t, { port, tree = null }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-stream-gone-"));
  const logs = [];
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json"), apiServer: { url: `http://127.0.0.1:${port}`, key: "stub-key" }, defaultCwd: dir, jobStallQuietMinutes: 10, jobMaxRuntimeSeconds: 7200 },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
    children: { killScope: () => 0 },
    // The production budget is six reads over about thirty seconds. The same schedule, five milliseconds apart, so a
    // test measures the decision and not the wait.
    runStatusRetry: { attempts: 3, delaysMs: [5, 5], timeoutMs: 200 },
  });
  const card = {
    id: "zombie01",
    thread: "wtgui-row-1234-zombie-card",
    turn: 1,
    status: "running",
    runId: RUN,
    cwd: tree || dir,
    lines: [{ kind: "init", text: `run ${RUN}`, at: Date.now() }],
    startedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    budget: 3000,
    artifacts: [],
  };
  jobs.jobs.set(card.id, card);
  t.after(async () => {
    for (const j of jobs.jobs.values()) {
      clearInterval(j.poller);
      clearTimeout(j.timer);
      clearInterval(j.statsTimer);
      try {
        j.ctrl?.abort();
      } catch {
        /* already closed */
      }
    }
    clearInterval(jobs.titleSweep);
    clearInterval(jobs.approvalSweep);
    clearInterval(jobs.approvalReconcile);
    await rm(dir, { recursive: true, force: true });
  });
  return { jobs, job: jobs.jobs.get(card.id), logs, dir };
}

// A tree this panel cut, with one uncommitted file: the salvage is what turns it into a commit.
async function cutTree(dir) {
  const tree = path.join(dir, ".worktrees", "zombiecard1234");
  await mkdir(tree, { recursive: true });
  git(tree, ["init", "-q", "-b", "main"]);
  await writeFile(path.join(tree, "README.md"), "seed\n", "utf8");
  git(tree, ["add", "README.md"]);
  git(tree, ["commit", "-q", "-m", "seed"]);
  await writeFile(path.join(tree, "work.txt"), "the turn's unfinished work\n", "utf8");
  return tree;
}

test("events 404 + a run the gateway has ENDED: the card settles completed, not running, and says it was resolved without a stream", async (t) => {
  const gateway = makeGateway({ run: "completed" });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job, logs, dir } = await liveCard(t, { port });
  const tree = await cutTree(dir);
  job.cwd = tree;

  assert.equal(job.status, "running", "the card starts live, exactly as the measured zombie did");

  void jobs.follow(job);
  await waitFor(() => job.status !== "running", { what: "the lost stream to settle the card" });

  // THE ACCEPTANCE: completed, not running. `done` is the card's word for a run the gateway reported completed.
  assert.equal(job.status, "done", "the card settles on the run's own ended status");
  assert.equal(gateway.state.events, 1, "the events route was asked once and not retried: the transport is never re-created");
  assert.equal(job.runGone, undefined, "a completed run is not a gone run");

  // THE MARK THE CARD CARRIES: the ending was found, not watched.
  const mark = jobs.summary(job).resolvedWithoutStream;
  assert.ok(mark, "the card records that it was resolved without a stream");
  assert.equal(mark.runId, RUN);
  assert.equal(mark.runStatus, "completed");
  assert.equal(mark.status, "done");
  assert.match(mark.why, /404/);
  assert.ok(job.lines.some((l) => /resolved without a stream/.test(String(l.text || ""))), "and says so on the console");

  // FILES SAVED, the way the reader's stop saves them, and the tree released.
  assert.ok(mark.salvage?.sha, "the uncommitted file was saved before the card was written");
  assert.equal(git(tree, ["status", "--porcelain"]).trim(), "", "the tree is clean after the salvage");
  assert.match(git(tree, ["log", "-1", "--format=%s"]), /^wip: salvaged from run run_zombiecard1234$/);
  assert.equal(mark.released?.freed, true, "the tree is no longer held by this run");
  assert.deepEqual(liveJobsInTree(jobs.list(), tree), [], "and nothing on the board holds it");

  // NO PATH POLLS FOR EVER: the poller a lost stream used to leave behind is not running.
  assert.ok(!job.poller, "the card is not left polling a run it has already settled");
  await sleep(150);
  assert.equal(job.status, "done", "and a later tick cannot reopen it");
  assert.ok(logs.some((l) => /resolved without a stream/.test(l)), "the journal names the decision");
});

test("events 404 + a runs API that cannot be read: the card reads unknown, holds nothing, and keeps its tree", async (t) => {
  const gateway = makeGateway({ run: "503" });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job } = await liveCard(t, { port });
  const tree = job.cwd;

  void jobs.follow(job);
  await waitFor(() => job.status !== "running", { what: "the unreadable runs API to leave the card unresolved" });

  // THE ACCEPTANCE: unknown, not running and not written off. The read that failed is recorded beside it.
  assert.equal(job.status, "unknown", "a read that could not reach the gateway is not a verdict on the run");
  assert.equal(jobs.summary(job).unresolved, true);
  assert.equal(job.awaitingGateway, true, "the question is still owed, so a later pass asks it again");
  assert.equal(job.liveness?.verdict, "unanswered");
  assert.equal(job.liveness?.http, 503);
  assert.equal(jobs.summary(job).live, null, "an unresolved card is not live");

  // HOLDS NOTHING, BUT THE TREE STILL STANDS: the run may be executing in it, so nothing is released or deleted.
  assert.equal(job.released, undefined, "no release was recorded");
  assert.equal(jobs.summary(job).resolvedWithoutStream, null, "and no ending was invented");
  assert.equal(job.cwd, tree, "the card keeps the tree it was working in");
  assert.ok(existsSync(tree), "the tree is still on disk");
  assert.deepEqual(liveJobsInTree(jobs.list(), tree), [], "the card holds no tree while the question is open");

  // NOT LEFT POLLING: an unanswerable poll is stopped, and the orphan sweep is the retry.
  assert.ok(!job.poller, "the poller is stopped");
});

test("events 404 + a run the gateway has no record of: the card settles interrupted, and the poller stops", async (t) => {
  const gateway = makeGateway({ run: "404" });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job } = await liveCard(t, { port });

  void jobs.follow(job);
  await waitFor(() => job.status !== "running", { what: "the gone run to settle the card" });

  assert.equal(job.status, "interrupted");
  assert.equal(job.runGone, true, "there is nothing left to re-attach to");
  assert.ok(!job.poller, "a settled card keeps no poller");
  assert.match(String(job.error || ""), /no longer has run/, "the card says what the gateway answered");
});

test("a card whose stream was gone settles with the same mark when a later poll finds the run ended", async (t) => {
  const gateway = makeGateway({ run: "completed" });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job } = await liveCard(t, { port });
  // The state noteStreamGone leaves: the events route answered 404, the card is polled, and the run has now ended in
  // the gateway. The poll is how a long run that outlived its transport is finally heard.
  job.streamGone = true;
  job.streamMode = "poll";
  job.streamOpen = false;

  await jobs.poll(job);
  assert.equal(job.status, "done", "the poll settles the card on the run's own ending");
  const mark = jobs.summary(job).resolvedWithoutStream;
  assert.ok(mark, "and the card carries the mark a stream-gone ending gets");
  assert.match(String(mark.why || ""), /status read found the run ended/);
  assert.ok(!job.poller, "and it stops polling");
});

test("a poll-only card whose runs API cannot be reached stops polling and reads unknown", async (t) => {
  const gateway = makeGateway({ run: "503" });
  const port = await gateway.listen();
  t.after(() => gateway.close());
  const { jobs, job } = await liveCard(t, { port });
  // A gateway without the events capability: the status poll is this card's ONLY evidence (streamMode "poll").
  job.streamMode = "poll";
  job.streamOpen = false;

  const verdict = await jobs.poll(job);
  assert.equal(verdict?.verdict, "unreachable");
  assert.equal(job.status, "unknown", "the poll is not a place to retry for ever with nothing written");
  assert.equal(jobs.summary(job).live, null);
  assert.ok(!job.poller, "and no interval is left ticking");
});
