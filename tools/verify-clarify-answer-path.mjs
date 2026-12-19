// THE READER'S OWN PATH, END TO END, ON A SCRATCH CARD (queue row 1287).
//
//   node tools/verify-clarify-answer-path.mjs
//
// WHAT THIS PROVES. The reader's failing act was answering a clarify card while the panel's pollers were running: the
// card sat on "sending your answer, one moment ..." until it expired, because POST /api/jobs/answer waited behind four
// polled reads that each started their own whole-store fold. This tool answers a scratch card of its OWN - a job seeded
// into a sandbox panel's store, with a stub gateway behind it so the delivery really completes - twice:
//
//   quiet    the answer with nothing else asking the panel anything: the route's own cost.
//   loaded   the answer while the page's own pollers run at their own cadences: the reader's case.
//
// It then reads the card back and requires it settled, so the number is a delivered answer and not a fast refusal. The
// two numbers, and the difference between them, are what the report quotes. Nothing here touches the reader's panel or
// a real clarify card: own port, own data directory, own store, own stub gateway.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startPanel } from "./panel-testkit.mjs";

let checks = 0;
const say = (ok, name, extra = "") => {
  checks += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? `: ${extra}` : ""}`);
  if (!process.exitCode) process.exitCode = ok ? 0 : 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (n) => Math.round(n * 10) / 10;

// ---- the stub gateway ----------------------------------------------------------------------------------------
// The four answers the panel's answer path reads: the run (still waiting, holding one clarify control), the clarify
// POST (accepted), and a 404 for anything else. A real gateway is not needed to prove the PANEL's path; it is needed
// only to make the delivery land, which is what this stub is for.
let clarifyPosts = 0;
const gateway = createServer((req, res) => {
  const url = String(req.url || "");
  const send = (code, body) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) {
    return send(200, { id: "run_scratch", status: "waiting", execution_generation: 1, pending_controls: [{ kind: "clarify", id: "prompt_scratch" }] });
  }
  if (req.method === "POST" && /^\/v1\/runs\/[^/]+\/clarify$/.test(url)) {
    clarifyPosts += 1;
    return send(200, { ok: true, status: "resolved" });
  }
  return send(404, { error: "no such route", path: url });
});
await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
const gatewayPort = gateway.address().port;

// ---- the store, with ONE scratch card of this tool's own ------------------------------------------------------
const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-answer-path-"));
const state = path.join(dir, "state");
mkdirSync(path.join(state, "assistants"), { recursive: true });
const ids = ["assistant-1", "assistant-2", "assistant-3"];
const settings = { seconds: 3_600, enabled: false, rules: {} };
writeFileSync(path.join(state, "assistants.json"), `${JSON.stringify({ version: 1, assistants: ids.map((id, i) => ({ id, name: `Assistant #${i + 1}`, threadId: `panel-${id}`, settings })) }, null, 2)}\n`, "utf8");
writeFileSync(path.join(state, "assistant.json"), `${JSON.stringify({ version: 1, settings, watches: [], alerts: [], journal: [] }, null, 2)}\n`, "utf8");
const at = new Date().toISOString();
const scratch = {
  id: "scratch-card-1",
  runId: "run_scratch",
  thread: "scratch-thread",
  status: "running",
  startedAt: at,
  title: "a scratch card the answer path can be measured on",
  question: { key: "scratch-card-1/prompt_scratch", requestId: "prompt_scratch", text: "which direction?", choices: ["one", "two", "three", "four"], deadline: Date.now() + 600_000, askedAt: at },
  lines: [{ at, text: "a line" }],
};
writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify({ version: 1, jobs: [scratch] }, null, 2)}\n`, "utf8");
const trees = path.join(dir, "trees");
mkdirSync(trees, { recursive: true });
for (const id of ids) {
  const tasks = [];
  for (let i = 1; i <= 120; i += 1) {
    const tree = path.join(trees, `${id}-${i}`);
    mkdirSync(tree, { recursive: true });
    tasks.push({ id: i, title: `row ${i} of ${id}`, state: "done", worktree: String(tree).replace(/\\/g, "/"), files: [], threads: [] });
  }
  mkdirSync(path.join(state, "assistants", id), { recursive: true });
  writeFileSync(path.join(state, "assistants", id, "queue.json"), `${JSON.stringify({ version: 1, nextId: 121, tasks }, null, 2)}\n`, "utf8");
}
writeFileSync(path.join(state, "clarify-history.json"), `${JSON.stringify({ version: 1, seq: 1, entries: [{ seq: 1, key: scratch.question.key, at, assistantId: "assistant-1", assistantName: "Assistant #1", thread: "scratch-thread", jobId: scratch.id, question: scratch.question.text, choices: scratch.question.choices, status: "open" }] }, null, 2)}\n`, "utf8");

const panel = await startPanel({
  dir: path.join(dir, "panel"),
  token: "answer-path",
  freeze: false,
  config: {
    dataDir: dir,
    jobsFile: path.join(state, "jobs.json"),
    assistantFile: path.join(state, "assistant.json"),
    assistantsFile: path.join(state, "assistants.json"),
    scanRoots: [path.join(dir, "no-projects")],
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    liveSeconds: 3600,
    refreshSeconds: 3600,
    fetchSeconds: -1,
    registrySeconds: 3600,
    assistant: { enabled: false },
    apiServer: { url: `http://127.0.0.1:${gatewayPort}`, key: "stub" },
    remoteBranchPolicy: "local-only",
  },
});
const headers = { "x-panel-token": "answer-path", "content-type": "application/json" };
const get = async (url) => {
  const t0 = performance.now();
  const res = await fetch(panel.base + url, { headers });
  const text = await res.text();
  return { ms: performance.now() - t0, status: res.status, text };
};
const answer = async () => {
  const t0 = performance.now();
  const res = await fetch(`${panel.base}/api/jobs/answer`, {
    method: "POST",
    headers,
    body: JSON.stringify({ id: scratch.id, requestId: "prompt_scratch", answer: "one", by: "reader" }),
  });
  const body = await res.json().catch(() => ({}));
  return { ms: performance.now() - t0, status: res.status, body };
};

try {
  await sleep(2_500); // let the panel's boot passes finish
  // The card as the page sees it: one read, so the answer is pressed against a card that is really drawn.
  const drawn = await get("/api/clarify/history?limit=50");
  say(drawn.status === 200 && String(drawn.text).includes("scratch-card-1"), "the scratch card reads on the history route", `${r1(drawn.ms)} ms`);

  // QUIET: nothing else asking the panel anything.
  const quiet = await answer();
  say(quiet.status === 200 && quiet.body?.ok === true, "the answer lands on a quiet panel", `status ${quiet.status} in ${r1(quiet.ms)} ms`);
  const settledQuiet = await get("/api/clarify/history?cards=1");
  say(!String(settledQuiet.text).includes('"state":"open"'), "the card reads closed after the answer", `${r1(settledQuiet.ms)} ms`);
  const postsAfterQuiet = clarifyPosts;
  say(postsAfterQuiet >= 1, "the answer reached the gateway (one clarify POST)", `posts ${postsAfterQuiet}`);

  // A SECOND card, so the loaded measurement answers a card nobody has pressed yet.
  const second = { ...scratch, id: "scratch-card-2", question: { ...scratch.question, key: "scratch-card-2/prompt_scratch" }, questionDone: null };
  const store = JSON.parse(readFileSync(path.join(state, "jobs.json"), "utf8"));
  store.jobs.push(second);
  writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify(store, null, 2)}\n`, "utf8");

  // LOADED: the page's own cadences, as public/ runs them.
  const startedAt = Date.now();
  const timers = [];
  const pollers = [
    { url: "/api/clarify/history?limit=1", everyMs: 4_000 },
    { url: "/api/clarify/history?cards=1", everyMs: 4_000 },
    { url: "/api/collisions/history?limit=1", everyMs: 4_000 },
    { url: "/api/assistant/element", everyMs: 5_000 },
    { url: "/api/assistant/queue", everyMs: 2_000 }, // wrung harder than the page: the queue pane's 20 s clock alone
    { url: "/api/jobs", everyMs: 1_000 },
  ];
  const seen = [];
  for (const p of pollers) {
    const fire = async () => {
      if (Date.now() - startedAt > 12_000) return;
      seen.push(await get(p.url));
      if (Date.now() - startedAt > 12_000) return;
      timers.push(setTimeout(() => void fire(), p.everyMs));
    };
    timers.push(setTimeout(() => void fire(), 20));
  }
  await sleep(1_200);
  const loaded = await answer();
  for (const t of timers) clearTimeout(t);
  say(loaded.status === 200 && loaded.body?.ok === true, "the answer lands while the pollers run", `status ${loaded.status} in ${r1(loaded.ms)} ms`);
  const worstPoll = seen.reduce((n, s) => Math.max(n, s.ms), 0);
  console.log(`\nanswer path: quiet ${r1(quiet.ms)} ms, loaded ${r1(loaded.ms)} ms, ${seen.length} polls beside it (worst ${r1(worstPoll)} ms), clarify POSTs ${clarifyPosts}`);
  say(clarifyPosts >= 2, "both answers reached the gateway", `posts ${clarifyPosts}`);
  say(loaded.ms < 2_000, "the answer under the page's pollers stays under 2 s", `${r1(loaded.ms)} ms`);
} finally {
  await panel.stop();
  await new Promise((resolve) => gateway.close(resolve));
  rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

console.log(`\n${checks} checks`);
