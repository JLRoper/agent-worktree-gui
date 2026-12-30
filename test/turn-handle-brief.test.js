// THE TURN HANDLE REACHES A WORKER (queue row 1630, completing row 1621's wiring).
//
// Row 1621 shipped the chip, the scoped handle `@turn <jobId>:<lid>` and the on-demand read `GET /api/turn/<jobId>:<lid>`,
// and it wrote the line that tells an assistant about them (`turnHandleLine`, then exported from lib/jobs.js because
// that file was held by another run). The line reached the ASSISTANT's standing brief and nothing else: a worker was
// handed a handle by the reader and told nothing about how to resolve it. A chip whose text nobody is told to read is
// not a feature.
//
// What this file pins, one test per claim the row makes:
//
//   1. A WORKER'S PREAMBLE CARRIES THE LINE - exactly once, written by the one function that owns its wording, naming
//      the PANEL'S OWN PORT (a run in a shell needs a URL it can call, not a path that only means something in a tab)
//      and the scoped example. Read off a stub Runs API that records what was POSTed: "what the worker reads" is the
//      claim, not what a constant says.
//   2. THE LINE IS ABSENT WHEN THE PANEL RUNS WITHOUT THAT ROUTE - the gate is the mount, not a setting, so a panel
//      whose store was never told the path (no turn-read row in server.js) writes nothing, and the rest of the brief is
//      untouched. A brief teaching a route that answers 404 spends a call to learn what the panel already knew.
//   3. A TURN WITH NO TREE CARRIES NONE - the assistant's own run works in no directory, and its copy of the line is
//      the standing brief's (lib/assistant/briefing.js), not the worker's.
//   4. THE MOUNT AND THE LINE ARE ONE FACT, AND THE ROUTE STILL REFUSES A BARE LID - server.js records the path on the
//      store beside the table row that mounts the handler (so the two cannot drift), and a REAL panel answers that
//      prefix: a bare lid is a 404 that names `<jobId>:<lid>`, and a scoped handle for a turn the panel never ran is a
//      404 that names the job it looked for. The wiring is proved against the panel that serves it, not against the
//      source alone.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Jobs } from "../lib/jobs.js";
import { TURN_READ_EXAMPLE, turnHandleLine } from "../lib/turn-read.js";
import { TURN_READ_PATH } from "../routes/turn-read.js";
import { boot, configureRepo, git as runGit, readSource, stopBootedPanels } from "../tools/panel-testkit.mjs";

// The net under the per-test stop: a panel this file booted and never stopped is stopped here, so a failed test can
// never park the worker (tools/panel-boot-proof.mjs is the proof that shape exits on its own).
after(stopBootedPanels);

// Off this box's own Hermes install: a run body is what is under test.
process.env.HERMES_HOME = mkdtempSync(path.join(tmpdir(), "wtgui-turnbrief-home-"));
process.env.API_SERVER_KEY = "";

// The line's opening words are its identity: the count of this substring is how "exactly once" is measured, where an
// `includes` would pass on a second copy.
const OPENER = "A message may carry a turn handle";

const git = (dir, args) => runGit(dir, args);

// A cutting fixture states its KIND (lib/branch-kind.js, the guardrail); `research` is the kind that may stand at the
// repository root.
const KIND = "research";

function makeRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-turnbrief-repo-"));
  git(dir, ["init", "-q", "-b", "main"]);
  configureRepo(dir);
  writeFileSync(path.join(dir, "README.md"), "# turn handle brief sandbox\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "first"]);
  return dir;
}

const sweep = (...dirs) => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch {
      /* background measureTree git handle on Windows; OS temp is throwaway */
    }
  }
};

const countOf = (body, needle) => String(body || "").split(needle).length - 1;

// The smallest gateway that accepts a run and records its body (the shape test/report-brief.test.js uses).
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
      req.on("data", (c) => (raw += c));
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
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    submitted,
    last: () => String(submitted[submitted.length - 1]?.input || ""),
    stop: () =>
      new Promise((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

// `mounted` is the panel's mount record: server.js sets `jobs.turnReadPath` beside the PREFIX_MOUNTS row that builds
// routes/turn-read.js. A Jobs built without it is a panel whose route table carries no turn row - the case the absent
// line is for - and one built with it is every real panel.
function makeJobs(dir, url, { port = 0, mounted = "" } = {}) {
  const jobs = new Jobs({
    config: { port, apiServer: { url }, jobsFile: path.join(dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 3600 },
    onEvent: () => {},
    onLog: () => {},
  });
  if (mounted) jobs.turnReadPath = mounted;
  jobs.dispose = () => {
    for (const j of jobs.jobs.values()) {
      clearTimeout(j.timer);
      clearTimeout(j.persistTimer);
      clearInterval(j.poller);
      clearInterval(j.statsTimer);
      try {
        j.ctrl?.abort();
      } catch {
        /* an aborted stream is the point */
      }
    }
    clearTimeout(jobs.persistTimer);
  };
  return jobs;
}

test("a worker's preamble carries the turn handle line, on the panel's own port and with the scoped example", async (t) => {
  const stub = await stubGateway();
  const repo = makeRepo();
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-turnbrief-jobs-"));
  const jobs = makeJobs(dir, stub.url, { port: 8123, mounted: TURN_READ_PATH });
  t.after(async () => {
    jobs.dispose();
    await stub.stop();
    sweep(dir, repo);
  });

  const job = await jobs.create({ prompt: "answer the turn the reader pointed at", cwd: repo, existing: false, project: "fixture", kind: KIND });
  assert.notEqual(job.status, "failed", `the run was accepted: ${job.error || ""}`);
  const body = stub.last();
  assert.ok(body.includes("Work in "), `this is a worker's brief, not the assistant's turn:\n${body}`);

  assert.equal(countOf(body, OPENER), 1, `the line rides this turn exactly once:\n${body}`);
  // It is the one function's text, byte for byte, so a second wording cannot appear in a brief.
  assert.ok(body.includes(turnHandleLine(8123)), `the brief carries lib/turn-read.js's own sentence:\n${body}`);
  assert.match(body, /`@turn <jobId>:<lid>`/, "the handle's scoped shape is named");
  assert.match(body, /127\.0\.0\.1:8123\/api\/turn\/<jobId>:<lid>\?before=5&after=5/, "the read is a URL on the PANEL's own port, with the windowed example");
  assert.ok(body.includes(TURN_READ_EXAMPLE), "the example is the module's own constant, not a second copy");
  assert.match(body, /A bare lid is refused, so always the scoped <jobId>:<lid>/, "and the refusal is stated, so a model does not try a bare lid");
  // The panel's own port, never the default: a panel on 8123 that names 7331 sends every worker to another process.
  assert.equal(body.includes("127.0.0.1:7331"), false, `the line does not fall back to the default port:\n${body}`);
});

test("a panel that runs without the turn-read route writes no line, and the rest of the brief is untouched", async (t) => {
  const stub = await stubGateway();
  const repo = makeRepo();
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-turnbrief-noroute-"));
  const jobs = makeJobs(dir, stub.url, { port: 8123 });
  t.after(async () => {
    jobs.dispose();
    await stub.stop();
    sweep(dir, repo);
  });

  const job = await jobs.create({ prompt: "answer the turn the reader pointed at", cwd: repo, existing: false, project: "fixture", kind: KIND });
  assert.notEqual(job.status, "failed", `the run was accepted: ${job.error || ""}`);
  const body = stub.last();
  assert.match(body, /Work in \S+/, `the brief still renders:\n${body}`);
  assert.equal(countOf(body, OPENER), 0, `no mount, no line:\n${body}`);
  assert.equal(body.includes("@turn <jobId>:<lid>"), false, "not even the handle's shape");
  assert.ok(body.includes("DELIVERABLES"), "the paragraphs beside it still ride");
});

test("a turn with no tree carries no turn handle line, because it has no route of its own to name", async (t) => {
  const stub = await stubGateway();
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-turnbrief-assistant-"));
  const jobs = makeJobs(dir, stub.url, { port: 8123, mounted: TURN_READ_PATH });
  t.after(async () => {
    jobs.dispose();
    await stub.stop();
    sweep(dir);
  });

  await jobs.create({ prompt: "read the board", cwd: dir, anchorCwd: false });
  const body = stub.last();
  assert.equal(countOf(body, OPENER), 0, `an assistant turn's copy is its standing brief's, not the worker's:\n${body}`);
});

test("server.js records the mount beside the row it mounts, and a real panel's route refuses a bare lid", async (t) => {
  // THE TWO HALVES ARE ONE FACT. The line is computed from `jobs.turnReadPath`, so the path has to be recorded by the
  // same file that mounts the handler, at the table that mounts it - otherwise a build could serve the route and brief
  // nothing, or brief a route it does not serve.
  const server = readSource("server.js");
  assert.ok(server.includes("jobs.turnReadPath = TURN_READ_PATH;"), "server.js records the mounted path on the store");
  assert.ok(server.includes("prefix: TURN_READ_PATH,"), "…and mounts the handler under that same constant");
  assert.match(
    server,
    /jobs\.turnReadPath = TURN_READ_PATH;\s*\nconst PREFIX_MOUNTS = \[/,
    "the record sits at the table it describes, not somewhere a later edit can leave behind",
  );

  // …and a REAL panel answers it. The bare lid is the case the brief warns about, and the refusal has to still be a
  // 404 that names the form; the scoped handle for a turn this panel never ran is a 404 that names the job.
  // `boot` is the test-facing door: it registers the panel for this file's sweep and unrefs its pipes, so a test file
  // that boots one is never parked by it after its last result (the hang `tools/panel-boot-proof.mjs` exists for).
  const panel = await boot({});
  t.after(() => panel.stop());

  const bare = await fetch(`${panel.base}${TURN_READ_PATH}/88`);
  assert.equal(bare.status, 404, "a bare lid is refused, not guessed at");
  const bareBody = await bare.json();
  assert.match(String(bareBody.message || ""), /bare line id/, "…in words that name why");
  assert.match(String(bareBody.message || ""), /<jobId>:<lid>/, "…and the form that is expected");
  assert.equal(bareBody.looked?.handle, "88", "…and what arrived");

  const scoped = await fetch(`${panel.base}${TURN_READ_PATH}/55c62038:88`);
  assert.equal(scoped.status, 404, "a scoped handle for a turn this panel never ran is a 404 too");
  const scopedBody = await scoped.json();
  assert.match(String(scopedBody.message || ""), /no turn "55c62038" is in this panel's job store/, "…naming the job it looked for");

  // The line the brief writes and the route the panel answers are the same path, on the same port: the panel's own.
  assert.ok(turnHandleLine(panel.port).includes(`${panel.base}${TURN_READ_EXAMPLE}`), "the line names the live panel's own origin and path");
});
