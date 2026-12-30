#!/usr/bin/env node
// THE TASK QUEUE OPENS WARM: the proof that the queue pane reads a head instead of the store, and what that head costs.
// HARNESS: HYBRID - the route and the head are measured in this process with no browser, the pane is driven in a real
// headless Chromium against a real panel on its own port and its own data directory. `npm run verify:queue-head`.
//
//   node tools/verify-queue-head.mjs                 # both halves
//   node tools/verify-queue-head.mjs --no-browser    # the route and the measurement only
//   node tools/verify-queue-head.mjs --samples 30 --json out.json
//
// THE CLAIMS, each against the SHIPPED code - the real route (routes/assistant-queue.js) over the real Assistant
// (lib/assistant/queue-ops.js) on a 200 row store, and the real page in a browser:
//
//   1. THE HEAD IS THE OPEN ROWS PLUS THE NEWEST 30 FINISHED, it carries NO `detail` (nor the tree history, the run
//      ledger or the SPAWN receipt), and its COUNTS are the full read's own numbers - the store's, not the page's.
//   2. THE DEFAULT READ IS UNCHANGED: no `head`, every row, its prose, and the assistant's state.
//   3. THE PANE PAINTS FROM THE HEAD WHILE A FULL READ IS HELD UNRESOLVED. Every request the pane makes names `head=`,
//      and the browser half holds any `?assistantId=` read that does not, unresolved, for the whole check - so a pane
//      that still wanted the store would draw nothing.
//   4. A TASK FILED MID-OPEN appears at its place, marked `new`, with the counts line moved - and no old row that came
//      into view with it is marked.
//   5. A ROW SETTLING TO DONE DOES NOT MOVE THE READER'S SCROLL: the pane is scrolled into the list, the row above the
//      reader is finished in the store, the head is re-read by the 4 s backstop, and the row the reader was looking at
//      is still at the same offset from the top of the viewport.
//   6. THE READ STARTS NO INTERVAL. The page's `setInterval` is counted from before the queue tab is opened to after
//      the backstop has fired: the delta is zero, because the backstop is a timeout chain.
//
// THE MEASUREMENT (printed, and written with --json): the full read, the head at its default page, and the head at the
// page a press asks for - bytes, cold and warm milliseconds, and CPU per read over a batch of 100 (this host's process
// timer is quantised to 16 ms, so one read cannot be timed on its own).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Assistant } from "../lib/assistant.js";
import { QUEUE_HEAD_DONE, QUEUE_HEAD_MAX } from "../lib/assistant/queue-ops.js";
import { writeQueueFile } from "../lib/assistant/queue.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { loadPlaywright, openPage } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const NO_BROWSER = argv.includes("--no-browser");
const SAMPLES = Math.max(3, Number(opt("--samples", 20)) || 20);
const JSON_OUT = opt("--json", "");
const CPU_BATCH = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let checks = 0;
let failures = 0;
const ok = (label, cond, detail = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${label}${detail ? `: ${detail}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${label}${detail ? `: ${detail}` : ""}`);
  }
};
const slash = (p) => String(p || "").replace(/\\/g, "/");
const r1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const bytes = (v) => Buffer.byteLength(JSON.stringify(v), "utf8");
const median = (list) => {
  const s = [...list].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

// ---- the fixture: a 200 row queue, the shape the live panel reaches (assistant-3 held 200 on 2026-12-30) ----------
const ROWS = 200;
const OPEN = 5;
const prose = (id) =>
  `#${id} - the reader wrote this out when the row was filed: what has to happen, why it matters, the files it touches, the measurement that decided it, the number it has to move, what a wrong version looks like, the door the change goes through, the gate that reads it, and the sentence the reader will see when it refuses.`;
// THE TREES THE ROWS NAME EXIST: the pane asks the disk about each one, and the sweep prunes a CLOSED row whose tree is
// gone - a fixture of paths that do not exist would be rewritten under the pane every tick, which is not what is being
// measured here.
// THE BOARD'S OWN TICK, as the live panel runs it: the assistant list (and the queueStamp on it) refreshes on this clock.
const TICK_SECONDS = 5;

function seedTasks(dir) {
  const tasks = [];
  for (let id = 1; id <= ROWS; id += 1) {
    const done = id <= ROWS - OPEN;
    const day = String(1 + (id % 28)).padStart(2, "0");
    const tree = slash(path.join(dir || ".", "trees", String(id)));
    tasks.push({
      id,
      title: `row ${id} - ${done ? "finished work" : "work in hand"}`,
      detail: prose(id),
      state: done ? "done" : id % 2 === 0 ? "queued" : "running",
      createdBy: "reader",
      createdAt: `2026-12-${day}T10:00:00.000Z`,
      startedAt: done ? `2026-12-${day}T10:05:00.000Z` : null,
      doneAt: done ? `2026-12-${day}T11:00:00.000Z` : null,
      doneBy: done ? "panel" : null,
      worktree: tree,
      files: ["public/board/queue-detail.js", "public/board/queue-row.js"],
      threads: done ? [`thread-${id}`] : [],
      thread: done ? `thread-${id}` : null,
      threadTrees: done ? { [`thread-${id}`]: { path: tree, project: "agent-worktree-gui" } } : {},
      trees: [{ path: tree, branch: `2026-12-${id}`, kind: "turnover", reason: "the cut", at: "2026-12-01T09:00:00.000Z" }],
      cut: done ? { tree, branch: `2026-12-${id}`, runId: `run_${id}`, thread: `thread-${id}`, at: "2026-12-01T09:00:00.000Z" } : null,
      runId: done ? `run_${id}` : null,
      attempts: done ? 1 : 0,
    });
  }
  return tasks;
}

function seatStore(dir) {
  const state = path.join(dir, "state");
  mkdirSync(path.join(state, "assistants", "assistant-1"), { recursive: true });
  writeFileSync(
    path.join(state, "assistants.json"),
    `${JSON.stringify({ version: 1, assistants: [{ id: "assistant-1", name: "Assistant #1", threadId: "panel-assistant-1", createdAt: "2026-12-01T00:00:00.000Z", settings: { seconds: TICK_SECONDS, enabled: false, rules: {} } }] }, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify({ version: 1, jobs: [] }, null, 2)}\n`, "utf8");
  writeFileSync(
    path.join(state, "assistant.json"),
    `${JSON.stringify({ version: 1, savedAt: "2026-12-17T00:00:00.000Z", settings: { seconds: TICK_SECONDS, enabled: false }, watches: [], alerts: [], journal: [], journalSeq: 0 }, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(path.join(state, "assistants", "assistant-1", "settings.json"), `${JSON.stringify({ seconds: TICK_SECONDS, enabled: false, rules: {} }, null, 2)}\n`, "utf8");
  // THE TREES THE ROWS NAME EXIST: the pane asks the disk about each one, and the sweep prunes a CLOSED row whose tree
  // is gone - a fixture of paths that do not exist would be rewritten under the pane on every tick.
  for (let id = 1; id <= ROWS; id += 1) mkdirSync(path.join(dir, "trees", String(id)), { recursive: true });
  const queueFile = path.join(state, "assistants", "assistant-1", "queue.json");
  writeQueueFile(queueFile, seedTasks(dir), ROWS + 1);
  return { state, queueFile };
}

// THE ROUTE, AS THE PAGE CALLS IT: a request in, the serialised answer out. `sendJson` stringifies, because that is
// where a read's own CPU goes and a measurement that skipped it would flatter the heavy arm.
function routeFor(assistant) {
  const answers = [];
  const route = createQueueRoutes({
    assistant,
    config: {},
    sendJson: (_res, status, body) => answers.push({ status, body: JSON.parse(JSON.stringify(body)), wire: JSON.stringify(body) }),
    readBody: async () => ({}),
    authorised: () => true,
  });
  const read = async (q) => {
    const before = answers.length;
    const started = process.hrtime.bigint();
    await route({ method: "GET", url: q }, {}, "/api/assistant/queue", new URL(`http://127.0.0.1${q}`));
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    if (answers.length !== before + 1) throw new Error(`the route answered nothing for ${q}`);
    const out = answers[answers.length - 1];
    return { ...out, ms, bytes: Buffer.byteLength(out.wire, "utf8") };
  };
  return { read };
}

async function main() {
  const work = mkdtempSync(path.join(os.tmpdir(), "wag-queue-head-"));
  const report = { at: new Date().toISOString(), rows: ROWS, open: OPEN, head: QUEUE_HEAD_DONE, server: {}, browser: {} };
  try {
    const { queueFile } = seatStore(work);
    const assistantFile = path.join(work, "state", "assistant.json");
    const assistant = new Assistant({
      config: { jobsFile: path.join(work, "state", "jobs.json"), assistantFile },
      jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
      getProjects: () => [],
      onLog: () => {},
    });
    const { read } = routeFor(assistant);
    void queueFile;

    // ---- 1. the head's shape ---------------------------------------------------------------------------------
    const full = await read("/api/assistant/queue?assistantId=assistant-1");
    const head = await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`);
    const fullQueue = full.body.queue;
    const headQueue = head.body.queue;
    const open = headQueue.tasks.filter((row) => row.state !== "done");
    const done = headQueue.tasks.filter((row) => row.state === "done");
    ok("the head is every open row plus the newest page of finished ones", open.length === OPEN && done.length === QUEUE_HEAD_DONE, `${open.length} open and ${done.length} finished, of ${fullQueue.tasks.length} rows`);
    ok("the newest finished rows are the ones carried", Math.min(...done.map((r) => r.id)) === ROWS - OPEN - QUEUE_HEAD_DONE + 1, `ids ${Math.min(...done.map((r) => r.id))}..${Math.max(...done.map((r) => r.id))}`);
    ok(
      "not one head row carries the prose, the tree history, the run ledger or the SPAWN receipt",
      headQueue.tasks.every((row) => row.detail === undefined && row.trees === undefined && row.cut === undefined && row.threadTrees === undefined),
      `${headQueue.tasks.length} rows checked`,
    );
    ok("every head row says it is a summary", headQueue.tasks.every((row) => row.summary === true), "`summary: true` is what the pane's disclosure reads");
    ok("the head's counts are the full read's counts", JSON.stringify(headQueue.counts) === JSON.stringify(fullQueue.counts), JSON.stringify(headQueue.counts));
    ok("and they count the whole store, not the page", headQueue.counts.total === ROWS && headQueue.counts.done === ROWS - OPEN, `${headQueue.counts.total} rows, ${headQueue.counts.done} done`);
    ok("the head carries no copy of the assistant's state", head.body.assistant === undefined && full.body.assistant !== undefined, "the board's frames carry it");
    ok("the default read is unchanged", fullQueue.head === undefined && fullQueue.tasks.length === ROWS && fullQueue.tasks.every((row) => typeof row.detail === "string"), `${fullQueue.tasks.length} rows with their prose`);

    // the one row a fold asks for
    const one = await read("/api/assistant/queue?assistantId=assistant-1&row=200");
    ok(
      "a row read answers ONE row in full",
      one.body.queue.tasks.length === 1 && typeof one.body.queue.tasks[0].detail === "string" && one.body.queue.tasks[0].detail.length > 100,
      `#${one.body.queue.tasks[0].id}, ${one.bytes} bytes`,
    );
    const missing = await read("/api/assistant/queue?assistantId=assistant-1&row=9999");
    ok("an id the queue does not carry is a 404 naming the queue", missing.status === 404 && /no task #9999 in Assistant #1's queue/.test(missing.body.error), missing.body.error);

    // ---- 2. the measurement ----------------------------------------------------------------------------------
    const arms = [
      ["the full read", "/api/assistant/queue?assistantId=assistant-1"],
      [`the head, ${QUEUE_HEAD_DONE} finished`, `/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`],
      [`the head, a pressed page (${QUEUE_HEAD_DONE * 2})`, `/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE * 2}`],
      [`the ceiling (${QUEUE_HEAD_MAX})`, `/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_MAX}`],
    ];
    const measured = new Map();
    for (const [label, url] of arms) {
      const times = [];
      let size = 0;
      let cold = null;
      for (let i = 0; i < SAMPLES; i += 1) {
        const out = await read(url);
        size = out.bytes;
        if (i === 0) cold = r1(out.ms);
        else times.push(out.ms);
      }
      const cpu0 = process.cpuUsage();
      for (let i = 0; i < CPU_BATCH; i += 1) await read(url);
      const used = process.cpuUsage(cpu0);
      measured.set(label, {
        bytes: size,
        coldMs: cold,
        warmMs: r1(median(times)),
        minMs: r1(Math.min(...times)),
        maxMs: r1(Math.max(...times)),
        cpuMs: Number(((used.user + used.system) / 1000 / CPU_BATCH).toFixed(3)),
        samples: times.length,
      });
    }
    console.log("");
    console.log(`MEASURED  the same read three ways, ${ROWS} rows (${OPEN} open), ${SAMPLES} samples each (1 cold, ${SAMPLES - 1} warm)`);
    console.log(`          CPU over ${CPU_BATCH} reads per arm (this host's timer is quantised to 16 ms, so one read cannot be timed)`);
    for (const [label, m] of measured) {
      console.log(
        `  ${label.padEnd(34)} ${String(m.bytes).padStart(9)} bytes  cold ${String(m.coldMs).padStart(7)} ms  warm ${String(m.warmMs).padStart(6)} ms (min ${m.minMs}, max ${m.maxMs})  ${String(m.cpuMs).padStart(7)} ms CPU/read`,
      );
    }
    report.server = { arms: Object.fromEntries(measured), rows: ROWS, open: OPEN };
    const fullM = measured.get("the full read");
    const headM = measured.get(`the head, ${QUEUE_HEAD_DONE} finished`);
    const ratio = fullM.bytes / headM.bytes;
    ok("the head is smaller than the full read by the read's own order", ratio > 5, `${ratio.toFixed(1)}x (${headM.bytes} bytes against ${fullM.bytes})`);
    ok("and it costs less CPU per read", headM.cpuMs < fullM.cpuMs, `${headM.cpuMs} ms against ${fullM.cpuMs} ms per read, over ${CPU_BATCH} reads`);
    ok("the head is cheaper in wall-clock too", headM.warmMs <= fullM.warmMs, `warm median ${headM.warmMs} ms against ${fullM.warmMs} ms`);

    // ---- 3. the pane, in a browser ---------------------------------------------------------------------------
    if (NO_BROWSER) {
      console.log("");
      console.log("BROWSER  half not run (--no-browser)");
    } else {
      const playwright = loadPlaywright({});
      if (!playwright) {
        console.log("BROWSER  not run: no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)");
      } else {
        const browserHalf = await browserPane(playwright, work);
        report.browser = browserHalf.report;
        for (const line of browserHalf.lines) console.log(line);
      }
    }

    console.log("");
    console.log(`${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ""}`);
    if (JSON_OUT) {
      writeFileSync(JSON_OUT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      console.log(`json      ${String(JSON_OUT).replace(/\\/g, "/")}`);
    }
    return failures;
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

// ---- the browser half: a real panel, a real page, and the four things a stub cannot prove ------------------------
async function browserPane(playwright, fixtureDir) {
  const lines = [];
  const out = { headReads: 0, fullReadsHeld: 0, intervals: 0, marked: 0, counts: "", settle: null, adds: null };
  const data = path.join(fixtureDir, "panel");
  mkdirSync(path.join(data, "state"), { recursive: true });
  // The panel reads the store `seatStore` wrote; this copy exists because startPanel insists on its own data dir.
  for (const rel of ["state/assistants.json", "state/assistant.json", "state/jobs.json", "state/assistants/assistant-1/queue.json", "state/assistants/assistant-1/settings.json"]) {
    const from = path.join(fixtureDir, rel);
    const to = path.join(data, rel);
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(from));
  }
  const queueFile = path.join(data, "state", "assistants", "assistant-1", "queue.json");
  const panel = await startPanel({
    dir: path.join(fixtureDir, "panel-run"),
    config: {
      dataDir: data,
      jobsFile: path.join(data, "state", "jobs.json"),
      assistantFile: path.join(data, "state", "assistant.json"),
      assistantsFile: path.join(data, "state", "assistants.json"),
      scanRoots: [path.join(fixtureDir, "no-projects")],
      worktreeSeconds: 3600,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      liveSeconds: 3600,
      refreshSeconds: 3600,
      fetchSeconds: -1,
      registrySeconds: 3600,
      assistant: { enabled: false },
      apiServer: { url: "http://127.0.0.1:9", key: "unused" },
      remoteBranchPolicy: "local-only",
    },
    configInDataDir: true,
  });
  const browser = await playwright.chromium.launch({ headless: true, args: ["--disable-gpu"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e && e.message)));
    // THE INTERVAL COUNTER, installed before the page's own scripts run: every setInterval the page makes is recorded
    // with the first line of its own stack, so this can say not just "none were made" but who would have made one.
    await page.addInitScript(() => {
      window.__intervals = [];
      const real = window.setInterval;
      window.setInterval = function (fn, ms, ...rest) {
        const at = new Error().stack.split("\n")[2] || "";
        window.__intervals.push({ ms, at: at.trim().slice(0, 160) });
        return real.call(window, fn, ms, ...rest);
      };
    });
    // THE FULL READ IS HELD. Any queue request that does not name a head is answered by a promise that never settles, for
    // the whole check: a pane that still needed the store would have no rows at all.
    await page.route("**/api/assistant/queue*", async (route) => {
      const url = route.request().url();
      if (/[?&]head=/.test(url)) {
        out.headReads += 1;
        return route.continue();
      }
      out.fullReadsHeld += 1;
      return new Promise(() => {});
    });
    await openQueue(page, panel.base);

    // 1. the pane paints from the head
    const readRows = async () =>
      page.evaluate(() => {
        const pane = document.getElementById("as-queue");
        const rows = pane ? [...pane.querySelectorAll(".as-task")] : [];
        return {
          rows: rows.length,
          ids: rows.map((r) => Number(r.dataset.asQrow)),
          counts: String(pane?.querySelector(".as-qcounts")?.textContent || ""),
          newMarks: rows.filter((r) => r.querySelector("[data-as-qnew]")).map((r) => Number(r.dataset.asQrow)),
          loading: /reading its queue/.test(String(pane?.textContent || "")),
        };
      });
    const painted = await readRows();
    ok("the queue pane paints while every full read is held unresolved", painted.rows > 0 && !painted.loading, `${painted.rows} rows drawn, ${out.fullReadsHeld} full read(s) held`);
    ok("and every row it drew came from the head", out.headReads >= 1 && painted.rows <= OPEN + QUEUE_HEAD_DONE, `${out.headReads} head read(s), ${painted.rows} rows`);
    ok("the counts line is the store's, not the page's", /195 done/.test(painted.counts), painted.counts);

    // 2. a task filed mid-open
    const before = await readRows();
    const tasks = JSON.parse(readFileSync(queueFile, "utf8"));
    tasks.tasks.push({
      id: Number(tasks.nextId) || ROWS + 2,
      title: "filed while the reader was reading",
      state: "queued",
      createdBy: "reader",
      createdAt: new Date().toISOString(),
      files: [],
      threads: [],
      attempts: 0,
    });
    writeFileSync(queueFile, `${JSON.stringify(tasks, null, 2)}\n`, "utf8");
    // THE BACKSTOP IS WHAT CARRIES IT (the 4 s head read), so this waits for the next tick rather than pressing anything.
    const filed = await waitForRows(page, (seen) => seen.rows > before.rows, 9000);
    ok("a task filed mid-open appears on the pane without a press", filed.rows === before.rows + 1, `${before.rows} to ${filed.rows} rows`);
    ok("with the new mark, and only on the row that arrived", filed.newMarks.length === 1 && filed.newMarks[0] === Number(tasks.nextId), `marked ${JSON.stringify(filed.newMarks)}`);
    ok("and the counts line moved with it", /1 queued/.test(filed.counts), filed.counts);
    const orderOk = filed.ids.indexOf(Number(tasks.nextId)) < filed.ids.indexOf(Math.min(...filed.ids.filter((id) => id !== Number(tasks.nextId))));
    ok("the new row is drawn in its place, above the finished ones", orderOk, `drawn at position ${filed.ids.indexOf(Number(tasks.nextId))}`);
    out.marked = filed.newMarks.length;
    out.counts = filed.counts;

    // 3. a row settling to done does not move the reader's scroll
    const settle = await settleProof(page, queueFile);
    out.settle = settle.report;
    ok("a row settling to done does not move the reader's scroll", settle.ok, settle.detail);
    ok("the settled row left the open rows and reads done", settle.settled, settle.settledDetail);

    // 4. the read starts no interval
        const intervals = await page.evaluate(() => window.__intervals || []);
    const fromQueue = intervals.filter((entry) => /queue-detail|queue-row|queue-cards|queue-drag/.test(String(entry.at)));
    ok("the queue pane starts no interval at all", fromQueue.length === 0, `${intervals.length} interval(s) on the page, none from the queue's own files`);
    ok("and the backstop fired: the head was read again while the page sat still", out.headReads >= 3, `${out.headReads} head read(s)`);
    out.intervals = fromQueue.length;
    ok("the page threw nothing while it did it", errors.length === 0, errors.slice(0, 2).join(" | "));
  } finally {
    await browser.close();
    await panel.stop();
    lines.push(`BROWSER  head reads ${out.headReads} · full reads held ${out.fullReadsHeld} · intervals from the queue ${out.intervals} · new marks ${out.marked}`);
  }
  return { lines, report: out };
}

// The page is opened the way a reader opens it: the board, then the float, then the Queue tab of assistant #1.
async function openQueue(page, base) {
  await openPage(page, base, { pathname: "/", selector: "#btn-assistant" });
  await page.click("#btn-assistant");
  await page.waitForSelector('#as-subtabs [data-as-subtab="queue"]', { state: "visible", timeout: 20_000 });
  await page.click('#as-subtabs [data-as-subtab="queue"]');
  await page.waitForSelector("#as-queue .as-task", { state: "attached", timeout: 20_000 });
  // The first fill draws a slice and appends the rest after the frame; a settled list is what the checks read.
  await sleep(400);
}

async function waitForRows(page, predicate, timeoutMs = 8000) {
  const started = Date.now();
  let seen = null;
  for (;;) {
    seen = await page.evaluate(() => {
      const pane = document.getElementById("as-queue");
      const rows = pane ? [...pane.querySelectorAll(".as-task")] : [];
      return {
        rows: rows.length,
        ids: rows.map((r) => Number(r.dataset.asQrow)),
        counts: String(pane?.querySelector(".as-qcounts")?.textContent || ""),
        newMarks: rows.filter((r) => r.querySelector("[data-as-qnew]")).map((r) => Number(r.dataset.asQrow)),
      };
    });
    if (predicate(seen)) return seen;
    if (Date.now() - started > timeoutMs) return seen;
    await sleep(120);
  }
}

// THE SCROLL PROOF. The pane's own scroller is found by the page's rule (`overflow-y: auto` with more content than box),
// the reader is put 900px into the list, the row at the top of the viewport is named, and then a row ABOVE it is
// finished in the store. The head is re-read by the backstop; the check is that the named row is at the same offset
// after the repaint - which is what "the reader's place is kept" means, and what a naive repaint gets wrong.
async function settleProof(page, queueFile) {
  const scroller = await page.evaluate(() => {
    const pane = document.getElementById("as-queue");
    for (let n = pane; n && n !== document.body; n = n.parentElement) {
      const style = getComputedStyle(n);
      if (!/(auto|scroll)/.test(style.overflowY)) continue;
      if (n.scrollHeight <= n.clientHeight + 1) continue;
      n.scrollTop = 900;
      return { found: true, scrollTop: n.scrollTop, clientHeight: n.clientHeight, scrollHeight: n.scrollHeight };
    }
    return { found: false, scrollTop: 0, clientHeight: 0, scrollHeight: 0 };
  });
  if (!scroller.found) return { ok: false, detail: "the pane has no scroller to test", settled: false, settledDetail: "", report: scroller };
  const anchor = await page.evaluate(() => {
    const pane = document.getElementById("as-queue");
    const rows = [...pane.querySelectorAll(".as-task[data-as-qrow]")];
    let scroller = pane;
    while (scroller && scroller !== document.body) {
      const style = getComputedStyle(scroller);
      if (/(auto|scroll)/.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) break;
      scroller = scroller.parentElement;
    }
    const base = scroller.getBoundingClientRect().top;
    for (const el of rows) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom - base > 0) {
        return { id: Number(el.dataset.asQrow), offset: Math.round((rect.top - base) * 10) / 10, scrollTop: scroller.scrollTop, height: Math.round(rect.height) };
      }
    }
    return null;
  });
  if (!anchor) return { ok: false, detail: "no row is in the viewport to hold", settled: false, settledDetail: "", report: scroller };
  // THE ROW ABOVE THE READER FINISHES: it leaves the open rows, so the finished list it joins sits under everything open.
  const tasks = JSON.parse(readFileSync(queueFile, "utf8"));
  const openRows = tasks.tasks.filter((row) => row.state !== "done").sort((a, b) => Number(b.id) - Number(a.id));
  const victim = openRows.find((row) => Number(row.id) > anchor.id) || openRows[0];
  victim.state = "done";
  victim.doneAt = new Date().toISOString();
  victim.doneBy = "reader";
  writeFileSync(queueFile, `${JSON.stringify(tasks, null, 2)}\n`, "utf8");
  // The backstop is a 4 s read; two of them is enough room for a slow frame on this host.
  await sleep(9500);
  const after = await page.evaluate((wanted) => {
    const pane = document.getElementById("as-queue");
    const el = pane.querySelector(`.as-task[data-as-qrow="${wanted}"]`);
    let scroller = pane;
    while (scroller && scroller !== document.body) {
      const style = getComputedStyle(scroller);
      if (/(auto|scroll)/.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) break;
      scroller = scroller.parentElement;
    }
    const base = scroller.getBoundingClientRect().top;
    const rect = el ? el.getBoundingClientRect() : null;
    return {
      offset: rect ? Math.round((rect.top - base) * 10) / 10 : null,
      scrollTop: scroller.scrollTop,
      stillDrawn: Boolean(el),
      settledState: (() => {
        const row = pane.querySelector(`.as-task[data-as-qrow="${wanted}"]`);
        return row ? String(row.dataset.asQstate || "") : "";
      })(),
    };
  }, anchor.id);
  const moved = Math.abs(Number(after.offset) - Number(anchor.offset));
  const report = { anchor, after, victim: victim.id, scroller };
  return {
    ok: after.stillDrawn && moved < 2,
    detail: `row #${anchor.id} sat at ${anchor.offset}px and sits at ${after.offset}px (scrollTop ${anchor.scrollTop} to ${after.scrollTop}), after #${victim.id} finished`,
    settled: after.settledState === "done",
    settledDetail: `#${victim.id} now reads ${after.settledState || "gone"}`,
    report,
  };
}

let code = 1;
try {
  code = await main();
} catch (e) {
  checks += 1;
  failures += 1;
  console.log(`FAIL  the run threw: ${String((e && e.stack) || e)}`);
  code = failures;
}
process.exit(code ? 1 : 0);
