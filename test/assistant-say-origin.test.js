// The say door carries the SENDING SEAT (queue row 1204).
//
// POST /api/assistant/say is the reader's door: a say with no `from` starts a turn stamped as the reader's, and the
// card stays bare. A say with `from` names the assistant that sent it, and the turn records the SAME shape
// lib/assistant/apply.js already writes for a MESSAGE line - {kind: "assistant-message", from, name, id, thread} - so
// the head's seat chip is drawn from the record and not from prose. An unknown `from` is a 400 that starts NO turn:
// a typo must never be filed as the reader's own words.
//
// Driven through the REAL server.js route on a booted panel (tools/panel-testkit.mjs), against a stub Runs API, so
// what is read here is the job the store kept - not a call argument.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { post, startPanel } from "../tools/panel-testkit.mjs";

// The one capability the create path probes, then a run that completes at once. Anything else answers the shape a
// session read expects; none of it is under test here.
async function stubGateway() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ version: "stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } }));
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ run_id: "stub-run-1", status: "running" }));
      });
      return;
    }
    if (/^\/v1\/runs\/[^/]+\/events$/.test(url.pathname)) {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write(`event: run.completed\ndata: ${JSON.stringify({ event: "run.completed", output: "done", exit_code: 0 })}\n\n`);
      return res.end();
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ run_id: "stub-run-1", status: "completed" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop: () =>
      new Promise((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

async function jobsNow(base) {
  const r = await fetch(`${base}/api/jobs`);
  assert.equal(r.status, 200, "GET /api/jobs answers");
  const body = await r.json();
  return body.jobs || [];
}

test("a say with `from` stamps the sending seat; without it the turn is the reader's; an unknown seat is a 400", async (t) => {
  const gw = await stubGateway();
  const panel = await startPanel({ config: { apiServer: { url: gw.url, key: "sandbox-key" } } });
  t.after(async () => {
    await panel.stop();
    await gw.stop();
  });

  // A second seat, so `from` has a record to resolve that is not Assistant #1.
  const created = await post(panel.base, "/api/assistant/assistants", { body: { roleId: "assistant-agent-manager" } });
  assert.equal(created.status, 201, created.text.slice(0, 300));
  const sender = created.json.created;
  assert.equal(sender.id, "assistant-2");

  // 1. THE SENDER'S TURN. The text carries the old preamble on purpose: the record, not the prose, is what the chip
  // reads, and the renderer retires that one leading preamble from the head's line.
  const sentText = "From Assistant #2, take the queue row and report";
  const said = await post(panel.base, "/api/assistant/say", {
    body: { text: sentText, assistantId: "assistant-1", from: sender.id },
  });
  assert.equal(said.status, 202, said.text.slice(0, 300));
  assert.ok(said.json.job?.id, "the answer names the turn it started");
  const fromJobs = (await jobsNow(panel.base)).find((j) => j.id === said.json.job.id);
  assert.ok(fromJobs, "the turn is in the store");
  assert.deepEqual(
    fromJobs.origin,
    { kind: "assistant-message", from: sender.id, name: sender.name, id: sender.id, thread: sender.threadId },
    "the origin is the shape lib/assistant/apply.js writes, so the seat chip draws the sender",
  );
  assert.equal(fromJobs.assistantId, "assistant-1", "it is a turn on the receiving assistant's thread");
  assert.equal(fromJobs.prompt, sentText, "the stored prompt keeps every word - the strip is render-only");

  // 2. THE READER'S TURN, unchanged. No `from` means no origin, which is the bare card the reader has always had.
  const typed = await post(panel.base, "/api/assistant/say", {
    body: { text: "a plain reader message", assistantId: sender.id },
  });
  assert.equal(typed.status, 202, typed.text.slice(0, 300));
  const typedJob = (await jobsNow(panel.base)).find((j) => j.id === typed.json.job.id);
  assert.ok(typedJob, "the reader's turn is in the store");
  assert.equal(typedJob.origin, null, "a say with no `from` stays the reader's - no seat chip, no regression");
  assert.equal(typedJob.prompt, "a plain reader message");

  // 3. AN UNKNOWN SEAT IS REFUSED BEFORE ANY TURN EXISTS. The id is a typo, not a seat: a silent fallback to the
  // reader (or to Assistant #1) would put words in somebody's mouth.
  const refused = await post(panel.base, "/api/assistant/say", {
    body: { text: "this must not become a turn", assistantId: "assistant-1", from: "assistant-99" },
  });
  assert.equal(refused.status, 400, "an unknown `from` is a 400");
  assert.match(refused.json.error, /no assistant answers to "assistant-99"/);
  const stranded = (await jobsNow(panel.base)).filter((j) => j.prompt === "this must not become a turn");
  assert.equal(stranded.length, 0, "no turn was started for the refused say");
});
