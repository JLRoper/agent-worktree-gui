// THE SHAPE GATE: a clarify the panel will not accept at all (reader's amendment to row 1078).
//
//   * a question body over 500 words, or fewer than four clickable choices, is bounced BACK to the asking agent
//     once with a one-line error naming the fix, and no card reaches the reader;
//   * the SECOND bad attempt is raised anyway, carrying a visible warning, because a parked run must never be
//     stranded behind a gate;
//   * a good ask passes untouched;
//   * a bounce that cannot be DELIVERED falls through to the card with the warning, which is the same promise.
//
// The gate is a panel policy (`new Jobs({ clarifyShape: true })`, set by server.js). A bare Jobs in every other test
// keeps the old behaviour, which is why the fixture cards those tests raise still measure and still answer.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { SHAPE_CHOICE_MIN, SHAPE_WORD_CAP, checkAsk, wordCount } from "../lib/clarify-shape.js";
import { waitFor } from "../tools/panel-testkit.mjs";

const quiet = () => {};
const iso = (ms) => new Date(ms).toISOString();
const FOUR = [
  "Finish: land this and stop (Recommended)",
  "Deeper: build the seam check",
  "Route: build the answer-to-row bridge",
  "Ask: park the build",
];
const TWO = ["the turn", "the agent"];
const LONG_QUESTION = `${"word ".repeat(SHAPE_WORD_CAP + 20).trim()}?`;

function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-gate-"));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

// The gateway the bounce posts to: it answers the run read (so `controlContext` has a prompt id) and records every
// clarify POST. `failBounce` makes the POST refuse, which is the case that must still raise a card.
async function gateway({ failBounce = false } = {}) {
  const posts = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const json = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "POST" && /^\/v1\/runs\/[^/]+\/clarify$/.test(url.pathname)) {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        let body = {};
        try {
          body = JSON.parse(raw || "{}");
        } catch {
          body = {};
        }
        posts.push({ path: url.pathname, body });
        if (failBounce) return json(500, { error: { message: "the gateway refused the bounce" } });
        return json(200, { ok: true });
      });
      return;
    }
    if (/^\/v1\/runs\/[^/]+$/.test(url.pathname)) {
      return json(200, { status: "running", execution_generation: 1, pending_controls: [] });
    }
    if (url.pathname === "/v1/capabilities") return json(200, { version: "gate-stub", features: {} });
    json(404, { error: { message: "not found" } });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    posts,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((r) => {
      server.closeAllConnections?.();
      server.close(() => r());
    }),
  };
}

function raise(jobs, { id = "job-1", prompt = "p-1", question = "which way next?", choices = FOUR, at = Date.UTC(2026, 11, 9, 12) } = {}) {
  const j = jobs.jobs.get(id) || {
    id,
    runId: `run-${id}`,
    thread: `thread-${id}`,
    status: "running",
    startedAt: iso(at),
    endedAt: null,
    lines: [],
    title: `card ${id}`,
    cwd: "C:/tree",
  };
  jobs.jobs.set(j.id, j);
  jobs.consume(j, { event: "clarify.request", prompt_id: prompt, question, choices, timeout_s: 600 });
  return j;
}

async function panel(t, opts = {}) {
  const dir = tempDir();
  const gw = await gateway(opts);
  const jobs = new Jobs({
    config: {
      jobsFile: path.join(dir.dir, "jobs.json"),
      clarifyHistoryFile: path.join(dir.dir, "clarify-history.json"),
      apiServer: { url: gw.url },
    },
    onLog: quiet,
    clarifyShape: true,
  });
  t.after(async () => {
    await gw.close();
    dir.done();
  });
  return { jobs, gw };
}

// ---- the judge itself -----------------------------------------------------------------------------------------------
test("the rule is 500 words and four clickable choices, and the error names both", () => {
  assert.equal(SHAPE_WORD_CAP, 500);
  assert.equal(SHAPE_CHOICE_MIN, 4);
  assert.equal(wordCount("one two three"), 3);
  assert.equal(wordCount("   "), 0);
  const bad = checkAsk({ question: LONG_QUESTION, choices: TWO });
  assert.equal(bad.ok, false);
  assert.match(bad.error, new RegExp(`Keep it under ${SHAPE_WORD_CAP} words and pass ${SHAPE_CHOICE_MIN} options as choices`));
  assert.match(bad.error, new RegExp(`${SHAPE_WORD_CAP + 20} words`), "the error says how far over the ask is");
  assert.match(bad.error, /offers 2 options/);
  assert.equal(bad.warning, bad.warning && bad.warning.length > 0 ? bad.warning : "missing", "a second bad ask has a warning to draw");
  const good = checkAsk({ question: "which way?", choices: FOUR });
  assert.equal(good.ok, true);
  assert.equal(good.error, "");
  assert.equal(good.warning, "");
  // A liftable numbered list counts as the options the card will draw.
  const lifted = checkAsk({ question: "which way? 1. a 2. b 3. c 4. d", choices: [], lifted: { options: ["a", "b", "c", "d"] } });
  assert.equal(lifted.ok, true);
  assert.equal(lifted.offered, 4);
});

// ---- the bounce ----------------------------------------------------------------------------------------------------
test("an over-500-word ask bounces once with the error text, and no card reaches the reader", async (t) => {
  const { jobs, gw } = await panel(t);
  const j = raise(jobs, { question: LONG_QUESTION, choices: FOUR });
  const sent = await waitFor(() => gw.posts[0], { timeoutMs: 8_000, stepMs: 20, what: "the bounce POST" });
  assert.ok(sent, "the bounce was posted to the run's clarify endpoint");
  assert.equal(sent.path, "/v1/runs/run-job-1/clarify");
  assert.match(String(sent.body.answer || ""), /Keep it under 500 words and pass 4 options as choices/);
  assert.equal(j.question ?? null, null, "nothing was raised for the reader");
  assert.equal(j.questionDone ?? null, null, "a bounce is not an answer either");
  assert.ok(j.clarifyShapeBounce, "the one bounce is recorded, so a replay cannot spend a second");
  assert.equal(j.clarifyShapeBounce.words > SHAPE_WORD_CAP, true);
  assert.equal(jobs.clarifyHistory.list().entries.length, 0, "the history never saw the ask");
});

test("an ask with two choices bounces, and the error says how many it offered", async (t) => {
  const { jobs, gw } = await panel(t);
  const j = raise(jobs, { question: "which of these?", choices: TWO });
  const sent = await waitFor(() => gw.posts[0], { timeoutMs: 8_000, stepMs: 20, what: "the bounce POST" });
  assert.ok(sent, "the two-choice ask was bounced");
  assert.match(String(sent.body.answer || ""), /it offers 2 options/);
  assert.match(String(sent.body.answer || ""), /Keep it under 500 words and pass 4 options as choices/);
  assert.equal(j.question ?? null, null);
  assert.equal(jobs.clarifyHistory.list().entries.length, 0);
});

test("the SECOND bad attempt raises the card with a visible shape warning, and sends no second bounce", async (t) => {
  const { jobs, gw } = await panel(t);
  const j = raise(jobs, { question: "which of these?", choices: TWO });
  await waitFor(() => gw.posts[0], { timeoutMs: 8_000, stepMs: 20, what: "the first bounce" });
  raise(jobs, { id: "job-1", prompt: "p-2", question: "still only two?", choices: TWO });
  assert.ok(j.question, "the second bad ask is raised: a parked run is never stranded");
  assert.equal(j.question.choices.length, 2, "the run's own choices are copied verbatim");
  assert.match(String(j.question.shape?.warning || ""), /shape warning: this ask broke the rule twice/);
  assert.match(String(j.question.shape?.warning || ""), /under 500 words and 4 options/);
  assert.equal(j.question.shape.ok, false);
  assert.equal(gw.posts.length, 1, "one bounce per ask, and no more");
  assert.equal(jobs.clarifyHistory.list().entries.length, 1, "the raised card is in the history");
  assert.match(String(jobs.clarifyHistory.list().entries[0].shape?.warning || ""), /shape warning/, "and the row carries it");
});

test("a good ask passes untouched: no bounce, no warning, the card is raised as it arrived", async (t) => {
  const { jobs, gw } = await panel(t);
  const j = raise(jobs, { question: "which way next?", choices: FOUR });
  assert.ok(j.question, "the card is raised");
  assert.equal(j.question.shape.ok, true);
  assert.equal(String(j.question.shape.warning || ""), "");
  assert.equal(j.question.choices.length, 4);
  assert.equal(j.clarifyShapeBounce, undefined, "nothing was bounced");
  assert.equal(gw.posts.length, 0, "the gateway was never asked to take a bounce");
});

test("a bounce that cannot be delivered raises the card with the warning instead of stranding the run", async (t) => {
  const { jobs, gw } = await panel(t, { failBounce: true });
  const j = raise(jobs, { question: "which of these?", choices: TWO });
  const sent = await waitFor(() => gw.posts[0], { timeoutMs: 8_000, stepMs: 20, what: "the bounce POST" });
  assert.ok(sent, "the panel tried to bounce");
  const raised = await waitFor(() => j.question, { timeoutMs: 8_000, stepMs: 20, what: "the fallback card" });
  assert.ok(raised, "the card was raised after the bounce failed");
  assert.match(String(j.question.shape?.warning || ""), /shape warning/);
  assert.equal(jobs.clarifyHistory.list().entries.length, 1);
});

test("with the gate off, a two-choice card is raised exactly as before, with no bounce", async (t) => {
  const dir = tempDir();
  const gw = await gateway();
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir.dir, "jobs.json"), clarifyHistoryFile: path.join(dir.dir, "clarify-history.json"), apiServer: { url: gw.url } },
    onLog: quiet,
  });
  t.after(async () => {
    await gw.close();
    dir.done();
  });
  const j = raise(jobs, { question: "which of these?", choices: TWO });
  assert.ok(j.question, "a bare Jobs keeps the old behaviour");
  assert.equal(String(j.question.shape?.warning || ""), "");
  assert.equal(gw.posts.length, 0);
});
