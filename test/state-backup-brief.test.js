// The STATE BACKUPS paragraph - the convention reaches a worker in its own brief, not only in a doc.
//
// The defect this paragraph prevents is a NAME: `cp queue.json queue.json.bak-<epoch milliseconds>` filled one
// assistant's state directory with seventeen thirteen digit numerals, a plain `ls` handed them to the provider's PII
// filter, and the next request was refused with a content-filter 403. A rule a model is never told is a rule it will
// not follow, so this file pins the paragraph against what a stub Runs API actually received:
//
//   1. a tree run carries it exactly once, with the `backups/` directory, the `YYYYMMDD-HHMM` stamp and the tool;
//   2. the assistant's own turn (`anchorCwd: false`) carries neither the heading nor the text, because that turn
//      works in no tree and backs nothing up.
//
// The body is read off the request, not off the constant: "what the worker reads" is the claim.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs, STATE_BACKUP_BRIEF } from "../lib/jobs.js";
import { configureRepo, git as runGit } from "../tools/panel-testkit.mjs";

// Off this box's own Hermes install: a run body is what is under test.
process.env.HERMES_HOME = mkdtempSync(path.join(tmpdir(), "wtgui-statebackup-home-"));
process.env.API_SERVER_KEY = "";

const HEADING = "STATE BACKUPS - a backup of a state file is a short stamp under `backups/`, never a millisecond epoch:";

const git = (dir, args) => runGit(dir, args);

function makeRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-statebackup-repo-"));
  git(dir, ["init", "-q", "-b", "main"]);
  configureRepo(dir);
  writeFileSync(path.join(dir, "README.md"), "# state backup brief sandbox\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "first"]);
  return dir;
}

const sweep = (...dirs) => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch {
      /* a background git handle on Windows; OS temp is throwaway */
    }
  }
};

const countOf = (body, needle) => String(body || "").split(needle).length - 1;

async function stubGateway() {
  const submitted = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ version: "stub", features: { run_submission: true, run_events_sse: true } }));
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        try {
          submitted.push(JSON.parse(raw || "{}"));
        } catch {
          submitted.push({});
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ run_id: `stub-run-${submitted.length}`, status: "running" }));
      });
      return;
    }
    if (/^\/v1\/runs\/[^/]+\/events$/.test(url.pathname)) {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write(`event: run.completed\ndata: ${JSON.stringify({ event: "run.completed", output: "done", exit_code: 0 })}\n\n`);
      return res.end();
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ run_id: "stub-run-0", status: "completed" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    last: () => String(submitted[submitted.length - 1]?.input || ""),
    stop: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

function makeJobs(dir, url) {
  const jobs = new Jobs({
    config: { apiServer: { url }, jobsFile: path.join(dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 3600 },
    onEvent: () => {},
    onLog: () => {},
  });
  jobs.dispose = () => {
    for (const job of jobs.jobs.values()) {
      clearTimeout(job.timer);
      clearTimeout(job.persistTimer);
      clearInterval(job.poller);
      clearInterval(job.statsTimer);
      try {
        job.ctrl?.abort();
      } catch {
        /* an aborted stream is the point */
      }
    }
    clearTimeout(jobs.persistTimer);
  };
  return jobs;
}

test("a tree run is told how to name a state backup, exactly once", async (t) => {
  const stub = await stubGateway();
  const repo = makeRepo();
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-statebackup-jobs-"));
  const jobs = makeJobs(dir, stub.url);
  t.after(async () => {
    jobs.dispose();
    await stub.stop();
    sweep(dir, repo);
  });

  const job = await jobs.create({
    prompt: "back up the queue before rewriting it",
    cwd: repo,
    existing: false,
    project: "fixture",
    kind: "research",
  });
  assert.notEqual(job.status, "failed", `the run was accepted: ${job.error || ""}`);
  const body = stub.last();
  assert.ok(body.includes("Work in "), `this is a worker's brief, not the assistant's turn:\n${body}`);

  assert.equal(countOf(body, HEADING), 1, `the paragraph rides this turn exactly once:\n${body}`);
  assert.match(body, /a `backups\/` subdirectory of the directory the live file belongs to/);
  assert.match(body, /`<file>\.<YYYYMMDD-HHMM>`/, "the short stamp is named");
  assert.match(body, /`node tools\/state-backup\.mjs <file>`/, "the tool is named");
  assert.match(body, /eleven or more digits/, "the reason is on the paragraph");
  assert.equal(countOf(STATE_BACKUP_BRIEF, HEADING), 1, "the constant carries the heading once");
});

test("the assistant's own turn carries no state-backup paragraph it has no tree for", async (t) => {
  const stub = await stubGateway();
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-statebackup-assistant-"));
  const jobs = makeJobs(dir, stub.url);
  t.after(async () => {
    jobs.dispose();
    await stub.stop();
    sweep(dir);
  });

  await jobs.create({ prompt: "read the board", cwd: dir, anchorCwd: false });
  const body = stub.last();
  assert.equal(countOf(body, HEADING), 0, `an assistant turn backs nothing up and must not carry it:\n${body}`);
  assert.equal(body.includes("STATE BACKUPS"), false, "not even the heading");
});
