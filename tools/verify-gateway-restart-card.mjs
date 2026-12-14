// HARNESS: THE CARD WHOSE GATEWAY DIED (queue row KEY-741984).
//
// WHAT WAS WRONG. The gateway died twice in one morning (errors.log 09:00:18 "Previous gateway life (pid=33164)
// exited UNCLEANLY", 09:02:23 "CRITICAL ... event loop missed 3 consecutive liveness probes; ... exiting with code
// 75", the replacement up at 09:03:06). On the board a card kept saying `running` for a run nobody had any more:
// the stream ended, the status endpoint answered 404, and the panel read that as "nothing to do" - `poll()` answered
// a 404 with a bare `return`, and `follow()` ended its loop on a 404 and left the card to that poller.
//
// WHAT THIS PROVES, against a stub Runs API on a real socket and the real Jobs class from this checkout:
//
//   1. CLEAN CLOSE, run gone - the card settles `interrupted` + `runGone` inside the budget, the reason line names
//      the boot that answered (and its uptime), the record's reason carries the same, and the text that had already
//      streamed is still on the card;
//   2. EVERY STATUS READ REFUSED - the card settles `interrupted` (not gone: nothing was learned about the run, so
//      the re-attach chip stays), the reason says how many reads were made and that there is no boot to quote;
//   3. EVENTS 404 AFTER A FIRST DELIVERY - same settle as (1), with the boot quoted;
//   4. ONE 404 THEN RUNNING - the card goes on running: a gateway mid-restart is not a lost run;
//   5. A RUN THE GATEWAY STILL HAS - never written off by a stream close.
//
// The object every assertion reads is `jobs.summary(job)` - the shape GET /api/jobs serves the page - so the reason
// line checked here is the one the card draws (`error`), the chip is the one it offers (`runGone`), and the record is
// the completion payload it writes.
//
//   node tools/verify-gateway-restart-card.mjs
//   node tools/verify-gateway-restart-card.mjs --root <dir>   # another checkout (a `git archive` export)
//
// Exit codes: 0 every assertion held; 1 one failed.
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));

let checks = 0;
let failures = 0;
const ok = (name, cond, detail = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${detail ? `: ${detail}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
};
const note = (text) => console.log(`      ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const RUN = "run_gateway_restart_verify";
const HALF = "the half answer the gateway had already sent";
const BOOT = "7f3a9c-after-restart";
const BUDGET_MS = 30_000; // the row's promise: every path settles within 30s
// The schedule a verifier can spend: production is six reads over about half a minute (lib/run-status-retry.js),
// and this run must not spend that five times over.
const FAST = { attempts: 6, delaysMs: [50, 50, 50, 50, 50], timeoutMs: 500 };

const { Jobs } = await import(pathToFileURL(path.join(TREE, "lib/jobs.js")).href);

// One stub Runs API. `mode` decides what the events route does and what the status route answers - the three shapes
// the row names, plus the two the fix must NOT break.
async function gateway(mode) {
  const gone = { error: { code: "run_unknown", message: "no such run" }, boot_id: BOOT, uptime_seconds: 12 };
  const asks = { events: 0, status: 0 };
  const server = createServer(async (req, res) => {
    const json = (data, code = 200) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(data));
    if (req.url === "/v1/capabilities") return json({ features: { run_submission: true, run_events_sse: true } });
    if (req.url === "/v1/runs" && req.method === "POST") {
      for await (const chunk of req) void chunk;
      return json({ run_id: RUN });
    }
    if (/\/events$/.test(req.url)) {
      asks.events += 1;
      if (mode === "events-404" && asks.events >= 2) return json(gone, 404);
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write(`data: ${JSON.stringify({ event: "message.delta", delta: HALF, seq: 1 })}\n\n`);
      return res.end(); // no `run.*` terminal event: the process that would have sent one is gone
    }
    if (/^\/v1\/runs\/[^/]+$/.test(req.url) && req.method === "GET") {
      asks.status += 1;
      if (mode === "status-rejects") return req.destroy();
      if (mode === "alive") return json({ run_id: RUN, status: "running" });
      if (mode === "events-404" && asks.status === 1) return json({ run_id: RUN, status: "running" });
      if (mode === "stall" && asks.status > 1) return json({ run_id: RUN, status: "running" });
      return json(gone, 404);
    }
    if (/\/stop$/.test(req.url)) return json({ ok: true });
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}`, asks };
}

// One card, started the way the panel starts one, on its own store and its own HERMES_HOME (no gateway_state.json:
// the boot a card quotes must come from the ANSWER here, which is what a build that knows its own boot can give).
async function card(mode) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-verify-restart-"));
  const home = process.env.HERMES_HOME;
  process.env.HERMES_HOME = path.join(dir, "hermes");
  const gw = await gateway(mode);
  const logs = [];
  const jobs = new Jobs({
    config: { apiServer: { url: gw.url, key: "verify-key" }, jobsFile: path.join(dir, "jobs.json") },
    onLog: (m) => logs.push(String(m)),
    onEvent: () => {},
    runStatusRetry: FAST,
  });
  // Everything this card opened, closed by hand: this is a script, not a test runner, so nothing else will.
  const stop = async () => {
    for (const j of jobs.jobs.values()) {
      clearTimeout(j.timer);
      clearInterval(j.poller);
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
    clearTimeout(jobs.persistTimer);
    gw.server.closeAllConnections();
    await new Promise((r) => gw.server.close(r));
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    if (home === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = home;
  };
  const began = Date.now();
  const summary = await jobs.create({ prompt: "work a long turn", thread: "wtgui-verify-restart-card", cwd: dir, existing: true, remoteWrite: "none" });
  const job = jobs.get(summary.id);
  const settle = async (deadline = Date.now() + BUDGET_MS) => {
    while (Date.now() < deadline) {
      if (job.status !== "running" && job.status !== "starting") break;
      await sleep(10);
    }
    return { summary: jobs.summary(job), took: Date.now() - began };
  };
  const waitStatusReads = async (n, deadline = Date.now() + 10_000) => {
    while (gw.asks.status < n && Date.now() < deadline) await sleep(10);
  };
  return { jobs, job, logs, asks: gw.asks, settle, waitStatusReads, stop };
}

const textOf = (s) => (s?.lines || []).map((l) => String(l.text || "")).join("\n");
const cases = [];

// ---- 1. a clean close, and the run is really gone -------------------------------------------------------------
{
  const c = await card("clean-close");
  try {
    const { summary, took } = await c.settle();
    note(`clean close: settled in ${took}ms after ${c.asks.status} status read(s)`);
    ok("1 clean close: the card closes instead of hanging", summary.status === "interrupted", `status ${summary.status}`);
    ok("1 clean close: inside the row's 30s budget", took < BUDGET_MS, `${took}ms`);
    ok("1 clean close: the re-attach chip is not offered", summary.runGone === true, `runGone ${summary.runGone}`);
    ok("1 clean close: the reason names the restart", /the gateway restarted while this was running/.test(summary.error || ""), (summary.error || "").slice(0, 120));
    ok("1 clean close: the reason quotes the boot that answered", String(summary.error || "").includes(BOOT), BOOT);
    ok("1 clean close: …and how long it has been up", /up 12s/.test(summary.error || ""));
    ok("1 clean close: the record's reason carries the same boot", String(summary.completion?.reason || "").includes(BOOT), (summary.completion?.reason || "").slice(0, 120));
    ok("1 clean close: the text already streamed is kept", textOf(summary).includes(HALF));
    ok("1 clean close: the journal names the gone run", c.logs.some((m) => /the gateway no longer has this run/.test(m)));
    cases.push({ name: "clean close + run gone", verdict: summary.status, ms: took });
  } finally {
    await c.stop();
  }
}

// ---- 2. every status read refused -----------------------------------------------------------------------------
{
  const c = await card("status-rejects");
  try {
    const { summary, took } = await c.settle();
    note(`status refused: settled in ${took}ms after ${c.asks.status} status read(s)`);
    ok("2 refused: the card still settles", summary.status === "interrupted", `status ${summary.status}`);
    ok("2 refused: inside the budget", took < BUDGET_MS, `${took}ms`);
    ok("2 refused: the run is NOT claimed gone, so the chip stays", !summary.runGone, `runGone ${summary.runGone}`);
    ok("2 refused: the reason says how many reads were made", /6 reads/.test(summary.error || ""), (summary.error || "").slice(0, 160));
    ok("2 refused: …and that no boot can be quoted", /no boot to quote/.test(summary.error || ""));
    ok("2 refused: the text already streamed is kept", textOf(summary).includes(HALF));
    cases.push({ name: "status reads refused", verdict: summary.status, ms: took });
  } finally {
    await c.stop();
  }
}

// ---- 3. an events 404 after the first delivery ----------------------------------------------------------------
{
  const c = await card("events-404");
  try {
    const { summary, took } = await c.settle();
    note(`events 404: settled in ${took}ms after ${c.asks.events} events ask(s), ${c.asks.status} status read(s)`);
    ok("3 events 404: the card settles", summary.status === "interrupted", `status ${summary.status}`);
    ok("3 events 404: the run is gone and the chip is not offered", summary.runGone === true);
    ok("3 events 404: the reason quotes the fresh boot", String(summary.error || "").includes(BOOT), (summary.error || "").slice(0, 160));
    ok("3 events 404: the half answer is kept", textOf(summary).includes(HALF));
    ok("3 events 404: the events route was re-asked before it 404'd", c.asks.events >= 2, `${c.asks.events} asks`);
    cases.push({ name: "events 404 after delivery", verdict: summary.status, ms: took });
  } finally {
    await c.stop();
  }
}

// ---- 4. one 404, then the run is there again ------------------------------------------------------------------
{
  const c = await card("stall");
  try {
    await c.waitStatusReads(2);
    await sleep(200);
    const summary = c.jobs.summary(c.job);
    ok("4 stall: a single 404 is ridden out, the card keeps running", summary.status === "running", `status ${summary.status}`);
    ok("4 stall: nothing was written off", !summary.error, summary.error || "");
    ok("4 stall: the panel asked again", c.asks.status >= 2, `${c.asks.status} reads`);
    cases.push({ name: "one 404, then running", verdict: summary.status, ms: 0 });
  } finally {
    await c.stop();
  }
}

// ---- 5. a run the gateway still has is never written off ------------------------------------------------------
{
  const c = await card("alive");
  try {
    await c.waitStatusReads(1);
    await sleep(200);
    const summary = c.jobs.summary(c.job);
    ok("5 alive: the card stays live", summary.status === "running", `status ${summary.status}`);
    ok("5 alive: no write-off wording", !summary.error, summary.error || "");
    ok("5 alive: the text is still drawn", textOf(summary).includes(HALF));
    cases.push({ name: "run still in the gateway", verdict: summary.status, ms: 0 });
  } finally {
    await c.stop();
  }
}

console.log("");
for (const c of cases) console.log(`      ${c.name}: ${c.verdict}${c.ms ? ` in ${c.ms}ms` : ""}`);
console.log(`\n${checks - failures}/${checks} checks held (${TREE})`);
process.exit(failures ? 1 : 0);
