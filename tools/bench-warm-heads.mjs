#!/usr/bin/env node
// WHAT THE 4 s POLLS COST, at 400 and 1000 rows (queue row 1667).
//
// The warm heads were landed for their BYTES: the clarify popup's count tick carries a light page instead of the store,
// and the queue pane reads a head instead of the whole queue. Both of those reads still DERIVE from the whole store on
// every tick, so the question this tool answers is the one the bytes do not: what does one tick cost the server, and how
// much does one tick put on the wire?
//
//   node tools/bench-warm-heads.mjs                      # 400 and 1000 rows, five samples each
//   node tools/bench-warm-heads.mjs --rows 400 --samples 5 --json out.json
//   node tools/bench-warm-heads.mjs --rows 400,1000
//
// WHAT IS MEASURED, and where:
//
//   clarify   the REAL route (routes/clarify-history.js) over a REAL ClarifyHistory store on disk with N entries, the
//             newest three open and the rest answered - the shape a busy panel reaches. Three reads, because they are
//             the three the panel makes or could make: `?cards=1&head=50` (the count tick, every 4 s, popup open or
//             closed), `?head=50` (the head on its own, the read the route's comment describes), and `?limit=50` (the
//             page the popup used to open on, kept as the reference the head is compared with).
//   queue     the REAL route (routes/assistant-queue.js) over the REAL Assistant (lib/assistant/queue-ops.js) and a
//             queue file of N rows. Two reads: `?head=30` (the pane's read on every jobs frame and every 4 s backstop)
//             and the full read (the reference). A QUEUE FILE IS CAPPED AT 200 ROWS on the way in AND on the way out
//             (lib/assistant/queue.js TASK_CAP), so the 400 and 1000 row runs report the rows the store actually
//             accepted: the queue cannot grow past the cap, whatever is written into the file.
//
// HOW: one sample is one answered request, timed with performance.now() around the route call and measured by the
// bytes the route serialises. The FIRST sample is COLD - the process has not run this read yet - and the rest are WARM;
// both are printed, and `warm` is the median of the warm samples, never their mean (one GC pause must not become the
// number). A second reading, `batch`, runs the same read twenty times back to back and divides: a single request on
// this host can land inside a timer tick, and twenty cannot.
//
// WHAT IT IS NOT: a gate. It asserts nothing and exits 0 with a table; the numbers belong in the report and the PR.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { ClarifyHistory, CLARIFY_HEAD_DEFAULT } from "../lib/clarify-history.js";
import { Assistant } from "../lib/assistant.js";
import { TASK_CAP } from "../lib/assistant/queue.js";
import { createClarifyHistoryRoutes } from "../routes/clarify-history.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { QUEUE_HEAD_DONE } from "../lib/assistant/queue-ops.js";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const SAMPLES = Math.max(2, Number(opt("--samples", 5)) || 5);
const BATCH = Math.max(5, Number(opt("--batch", 20)) || 20);
const ROWS = String(opt("--rows", "400,1000"))
  .split(",")
  .map((n) => Math.floor(Number(n) || 0))
  .filter((n) => n > 0);
const JSON_OUT = opt("--json", "");
const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const median = (list) => {
  const xs = [...list].sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
};
const bytes = (v) => Buffer.byteLength(JSON.stringify(v), "utf8");
const kb = (n) => `${(Number(n) / 1024).toFixed(1)} KB`;

const dirs = [];
const tempDir = (tag) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wag-bench-${tag}-`));
  dirs.push(dir);
  return dir;
};

// ---- the clarify store ---------------------------------------------------------------------------------------------
// The same shape tools/verify-clarify-head.mjs seeds: the newest rows open (their turn is parked), the older ones
// answered or timed out, and every row carrying the question and the labels the popup draws.
const NOW = Date.now() - 60_000;
const iso = (ms) => new Date(ms).toISOString();
const QUESTION =
  "the run is parked on this question and the reader has to choose a direction before it can go on, so the row carries the sentence the agent wrote and every label it offered";
const CHOICES = ["the turn that asked", "only the agent", "Finish: land it", "Ask: one more thing"];
const OPEN = new Set([1, 2, 3]);

function clarifyFixture(rows) {
  const dir = tempDir("clarify");
  // THE STORE'S OWN KEEP IS 400 (lib/clarify-history.js CLARIFY_HISTORY_KEEP): a 1000 row fixture is above the ceiling
  // the shipped store holds, and is seeded at `keep: rows` only to measure how the reads SCALE - the 400 row run is the
  // one at the shipped ceiling.
  const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json"), now: () => NOW, keep: rows });
  for (let i = 1; i <= rows; i += 1) {
    const key = `clarify:job-${i}:prompt-${i}`;
    store.ask({
      key,
      requestId: `prompt-${i}`,
      jobId: `job-${i}`,
      thread: `thread-${i}`,
      agent: `the clarify gate's agent ${i}`,
      tree: `wt-clarify-${i}`,
      assistantId: "assistant-3",
      assistantName: "Assistant #3",
      question: `Question ${i}: ${QUESTION}`,
      choices: CHOICES,
      askedAt: iso(NOW - (rows - i) * 60_000),
      base: "/worktrees/x",
    });
    if (OPEN.has(rows - i + 1)) continue;
    if (i % 20 === 0) store.closed(key, { why: "timed out", at: iso(NOW - (rows - i) * 60_000 + 60_000) });
    else store.answered(key, { answer: CHOICES[i % CHOICES.length], at: iso(NOW - (rows - i) * 60_000 + 30_000) });
  }
  const parked = new Map(
    [...OPEN].map((n) => [rows - n + 1, { id: `job-${rows - n + 1}`, status: "waiting", thread: `thread-${rows - n + 1}` }]),
  );
  const jobs = {
    clarifyHistory: store,
    list: () => [...parked.values()],
    get: (id) => parked.get(Number(String(id || "").replace(/^job-/, ""))) || null,
    busyFor: () => ({ held: false }),
    onLog: () => {},
  };
  const answers = [];
  const route = createClarifyHistoryRoutes({
    jobs,
    sendJson: (_res, status, body) => answers.push({ status, body }),
    readBody: async () => ({}),
    authorised: () => true,
    config: {},
    now: () => NOW,
    sendReask: async () => ({ ok: false, error: "nothing is re-asked here" }),
  });
  const read = async (q) => {
    const at = answers.length;
    await route({ method: "GET", url: q }, {}, "/api/clarify/history", new URL(`http://127.0.0.1${q}`));
    const out = answers[answers.length - 1];
    if (answers.length !== at + 1 || !out) throw new Error(`the clarify route answered nothing for ${q}`);
    return out;
  };
  return { store, read, rows: store.count() };
}

// ---- the queue store -----------------------------------------------------------------------------------------------
// A row shaped like a filed one: the prose and the bodies the head DROPS, plus the fields a card draws that it keeps.
function queueFixture(rows) {
  const dir = tempDir("queue");
  const assistantFile = path.join(dir, "assistant.json");
  writeFileSync(
    assistantFile,
    JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }),
  );
  const tasks = [];
  for (let id = 1; id <= rows; id += 1) {
    const done = id % 20 !== 0;
    tasks.push({
      id,
      title: `row ${id} - ${done ? "finished work with the chips its card draws" : "work in hand"}`,
      detail: `${QUESTION} ${QUESTION} ${QUESTION} (#${id})`,
      state: done ? "done" : id % 2 === 0 ? "queued" : "running",
      createdBy: "reader",
      createdAt: iso(NOW - (rows - id) * 60_000),
      startedAt: iso(NOW - (rows - id) * 60_000 + 60_000),
      doneAt: done ? iso(NOW - (rows - id) * 60_000 + 120_000) : null,
      doneBy: done ? "panel" : null,
      worktree: `/worktrees/2026-december-${id}-tree`,
      files: ["public/board/queue-detail.js", "public/board/queue-row.js"],
      threads: done ? [`thread-${id}`] : [],
      thread: done ? `thread-${id}` : null,
      threadTrees: done ? { [`thread-${id}`]: { path: `/worktrees/2026-december-${id}-tree`, project: "agent-worktree-gui" } } : {},
      trees: [{ path: `/worktrees/2026-december-${id}-tree`, branch: `2026-12-${id}`, kind: "turnover", reason: "the cut", at: iso(NOW - rows * 60_000) }],
      cut: done ? { tree: `/worktrees/2026-december-${id}-tree`, branch: `2026-12-${id}`, runId: `run_${id}`, thread: `thread-${id}`, at: iso(NOW - rows * 60_000) } : null,
      runAttempts: done ? [{ runId: `run_${id}`, at: iso(NOW), status: "done" }] : [],
      reason: "the reader's own note about why this row was filed, and what a wrong version of it looks like",
      attempts: done ? 1 : 0,
      order: null,
      notice: false,
    });
  }
  const queueFile = path.join(dir, "assistants", "assistant-1", "queue.json");
  mkdirSync(path.dirname(queueFile), { recursive: true });
  writeFileSync(queueFile, JSON.stringify({ version: 2, nextId: rows + 1, tasks }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  const answers = [];
  const route = createQueueRoutes({
    assistant,
    config: {},
    sendJson: (_res, status, body) => answers.push({ status, body }),
    readBody: async () => ({}),
    authorised: () => true,
  });
  const read = async (q) => {
    const at = answers.length;
    await route({ method: "GET", url: q }, {}, "/api/assistant/queue", new URL(`http://127.0.0.1${q}`));
    const out = answers[answers.length - 1];
    if (answers.length !== at + 1 || !out) throw new Error(`the queue route answered nothing for ${q}`);
    return out;
  };
  const stop = () => {
    for (const timer of [assistant?.persistTimer, assistant?.wakeTimer, assistant?.timer, assistant?.settleTimer]) clearTimeout(timer);
  };
  return { read, stop, written: rows };
}

// ---- one read, five samples and a batch --------------------------------------------------------------
async function sample(read, q) {
  const once = async () => {
    const t0 = performance.now();
    const out = await read(q);
    return { ms: performance.now() - t0, bytes: bytes(out.body), status: out.status };
  };
  const all = [];
  for (let i = 0; i < SAMPLES; i += 1) all.push(await once());
  const warm = all.slice(1).map((s) => s.ms);
  // THE BATCH: the same read, back to back, divided - one request can land inside a timer tick.
  const t0 = performance.now();
  for (let i = 0; i < BATCH; i += 1) await read(q);
  const batchMs = (performance.now() - t0) / BATCH;
  return {
    ms: all.map((s) => r2(s.ms)),
    coldMs: r2(all[0].ms),
    warmMs: r2(median(warm)),
    batchMs: r2(batchMs),
    bytes: all[0].bytes,
  };
}

// ---- the run -----------------------------------------------------------------------------------------------------
console.log(`bench-warm-heads: ${SAMPLES} samples each (first COLD, the rest WARM, median of the warm), one batch of ${BATCH}`);
const report = { at: new Date().toISOString(), samples: SAMPLES, batch: BATCH, rows: [] };
for (const rows of ROWS) {
  const clarify = clarifyFixture(rows);
  const queue = queueFixture(rows);
  const row = {
    asked: rows,
    clarifyRows: clarify.rows,
    queueWritten: queue.written,
    clarify: {},
    queue: {},
  };
  row.clarify.tick = await sample(clarify.read, `/api/clarify/history?cards=1&head=${CLARIFY_HEAD_DEFAULT}`);
  row.clarify.headOnly = await sample(clarify.read, `/api/clarify/history?head=${CLARIFY_HEAD_DEFAULT}`);
  row.clarify.page = await sample(clarify.read, `/api/clarify/history?limit=${CLARIFY_HEAD_DEFAULT}`);
  // THE SHAPE the route actually answered, so a table never reads as a claim it did not measure.
  const tickBody = (await clarify.read(`/api/clarify/history?cards=1&head=${CLARIFY_HEAD_DEFAULT}`)).body;
  const headBody = (await clarify.read(`/api/clarify/history?head=${CLARIFY_HEAD_DEFAULT}`)).body;
  row.clarify.tickFields = Object.keys(tickBody).sort();
  row.clarify.headFields = Object.keys(headBody).sort();

  row.queue.head30 = await sample(queue.read, `/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`);
  row.queue.full = await sample(queue.read, "/api/assistant/queue?assistantId=assistant-1");
  const headBodyQ = (await queue.read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body;
  row.queue.headRows = headBodyQ.queue.tasks.length;
  row.queue.storeRows = headBodyQ.queue.counts.total;
  row.queue.headFields = Object.keys(headBodyQ.queue.tasks[0] || {}).sort();
  queue.stop();
  report.rows.push(row);

  console.log("");
  console.log(`== ${rows} rows asked  (clarify store ${row.clarifyRows} entries of a keep of ${clarify.store.keep}; queue file ${row.queueWritten}, store accepted ${row.queue.storeRows} of a cap of ${TASK_CAP})`);
  const line = (label, s) =>
    console.log(
      `   ${label.padEnd(18)} ${kb(s.bytes).padStart(9)}  cold ${String(s.coldMs).padStart(7)} ms  warm ${String(s.warmMs).padStart(7)} ms  batch ${String(s.batchMs).padStart(7)} ms/read`,
    );
  line("clarify tick", row.clarify.tick);
  line("clarify head only", row.clarify.headOnly);
  line("clarify page", row.clarify.page);
  line("queue head 30", row.queue.head30);
  line("queue full", row.queue.full);
  console.log(`   clarify tick fields ${row.clarify.tickFields.join(",")}`);
  console.log(`   clarify head fields ${row.clarify.headFields.join(",")}`);
  console.log(`   queue head: ${row.queue.headRows} rows carried of ${row.queue.storeRows} in the store, ${row.queue.headFields.length} fields per row`);
}

for (const dir of dirs) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // a temp dir that will not go is the OS's; the numbers are already printed
  }
}
if (JSON_OUT) {
  writeFileSync(JSON_OUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nwrote ${JSON_OUT}`);
}
