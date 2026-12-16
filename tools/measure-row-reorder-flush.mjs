#!/usr/bin/env node
// MEASURE: what the board's row-reorder flush costs, and what a keystroke pays for landing inside it.
//
//   node tools/measure-row-reorder-flush.mjs --busy                 # the reader's page shape, scans every 5 s
//   node tools/measure-row-reorder-flush.mjs --busy --keys 200 --runs 3 --json out.json
//   node tools/measure-row-reorder-flush.mjs --busy --flush-only     # the flush arm alone, no typing
//
// WHY. Row #1155, from row #1154's report (docs/reports/composer-typing-2.30.2.html, harness
// tools/measure-composer-typing.mjs in .worktrees/researchTypingAgentSComposerSometimes-d7452e): typing into the
// composer is at the frame floor, and what the reader "sometimes" feels is the board's own work landing between the
// key and its frame. With the panel's scans running every 5 s, every 6.4 s burst held ONE task of 51 to 73 ms and the
// trace named it `flush` at public/board/row-order.js:463 - the rAF batch in queueRow, which drains every pending row
// through placeRow and then re-ranks the folders, all in a single task. This harness is that instrument, aimed at
// that path.
//
// WHAT IT MEASURES, per arm:
//
//   typing      200 keys one at a time 32 ms apart into the composer: keydown -> the next animation frame, p50/p95/max
//               (the same instrument as row #1154's report, so the two numbers are comparable), the CDP trace's
//               keydown -> first Paint beside it, and every RunTask over 16 ms with its largest contained FunctionCall
//               (function, url, line) - the flush's own attribution.
//   flush       every row the board holds is queued through the page's own queueRow, one batch, and placeRow is wrapped
//               to record each call's start and duration. The batch's cost is reported as blocks: consecutive
//               placeRow calls whose next start follows the previous one inside 1.5 ms (no task boundary can run
//               between them) are one block, and the trace's RunTask table is the cross-check. A same-batch drain is
//               ONE block; a flush bounded per frame is several, each inside the budget.
//   idle        a window of the same length with no keys, so the panel's own clocks can be subtracted from a burst.
//
// The fixture is the panel: this script boots the real server.js on a free port with its own store, builds 24 real git
// projects with three linked worktrees each, seeds the assistant's thread with a long conversation (so the docked chat
// pane draws it), and - with --busy - leaves the panel's own scans at 5 s so one lands inside every burst. Every POST
// that could send, queue or steer is held and answered 500; nothing it types is submitted.
//
// It asserts nothing and exits 0 with a table: the numbers belong in a report.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const flag = (name) => argv.includes(name);

const KEYS = Number(opt("--keys", 200));
const RUNS = Number(opt("--runs", 3));
const TURNS = Number(opt("--turns", 60));
const LINES = Number(opt("--lines", 200));
const PROJECTS = Number(opt("--projects", 24));
const WORKDIR = path.resolve(opt("--workdir", path.join(process.env.TEMP || "/tmp", "wag-row-reorder-flush")));
const JSON_OUT = opt("--json", "");
const KEEP = flag("--keep");
const FLUSH_ONLY = flag("--flush-only");
// How many project sections the page draws OPEN before measuring. The reader's board has the project he is reading
// open (and every live row in focus mode), and an open project is what makes placeRow build a row and its detail
// instead of taking the collapsed early return. 0 measures a board where every section is folded.
const OPEN = Number(opt("--open", 1));
// A board whose own scans run inside the burst: what the reader's page is doing most of the time, and the one thing a
// quiet fixture cannot show. 5 s cadences put one full scan and its row frames inside every 6.4 s burst.
const BUSY = flag("--busy");
const KEY_DELAY = Number(opt("--key-delay", 32));
const THREAD = "panel-assistant";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
function summary(values) {
  const s = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return { n: 0, p50: null, p95: null, max: null };
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: r2(q(0.5)), p95: r2(q(0.95)), max: r2(s[s.length - 1]) };
}
const git = (cwd, a) =>
  execFileSync("git", ["-c", "user.name=perf", "-c", "user.email=perf@localhost", "-c", "commit.gpgsign=false", ...a], {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });

// ---- the fixture: real repositories, real linked worktrees ------------------------------------------------------
// The board enumerates projects and rows with git, so a fabricated list would measure a different program. N projects
// with three worktrees each is the "full projects list" the reader has; built once under --workdir (a worktree is
// ~0.4 s on Windows) and reused by every later run.
async function buildFixture(root, projects) {
  const repos = path.join(root, "repos");
  const marker = path.join(root, "fixture.json");
  if (existsSync(marker)) {
    try {
      const saved = JSON.parse(readFileSync(marker, "utf8"));
      if (saved.projects === projects && existsSync(saved.repo)) return { repos, repo: saved.repo, built: false };
    } catch {
      /* rebuild */
    }
  }
  if (existsSync(root)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  mkdirSync(repos, { recursive: true });
  const started = Date.now();
  let first = null;
  for (let i = 1; i <= projects; i += 1) {
    const repo = path.join(repos, `proj-${String(i).padStart(2, "0")}`);
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    writeFileSync(path.join(repo, "README.md"), `# project ${i}\n`);
    writeFileSync(path.join(repo, ".gitignore"), ".worktrees/\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "first"]);
    for (let w = 1; w <= 3; w += 1) git(repo, ["worktree", "add", "-q", "-b", `wt-${w}`, path.join(repo, ".worktrees", `w${w}`), "HEAD"]);
    first = first || repo;
  }
  writeFileSync(marker, JSON.stringify({ projects, repo: first, builtAt: new Date().toISOString() }));
  return { repos, repo: first, built: true, buildMs: Date.now() - started };
}

// ---- the long conversation --------------------------------------------------------------------------------------
// A thread's turns are jobs, and the card draws the newest open with the earlier ones as one request line each - so a
// "long conversation" is many turns with a long console on the newest, which is what the reader has open.
function seedJobs(file, { turns, lines, cwd }) {
  const at = Date.parse("2026-12-15T09:00:00.000Z");
  const jobs = [];
  let lid = 1;
  for (let t = 1; t <= turns; t += 1) {
    const rows = [];
    for (let i = 0; i < lines; i += 1) {
      rows.push({
        kind: i % 9 === 0 ? "tool" : "text",
        text: `turn ${t} line ${i}: the agent reads the file, writes a sentence, and the console draws it at this width, which wraps it twice.`,
        lid: lid++,
        at: at + t * 60_000 + i * 900,
      });
    }
    rows.push({ kind: "result", text: "done", lid: lid++, at: at + t * 60_000 + lines * 900 + 200 });
    jobs.push({
      id: `seed${String(t).padStart(4, "0")}`,
      thread: THREAD,
      turn: t,
      reply: t > 1,
      existing: true,
      assistant: true,
      prompt: `turn ${t}: read the board and tell me what moved`,
      cwd,
      worktree: null,
      ownerPath: null,
      projectPath: null,
      status: "done",
      exitCode: 0,
      startedAt: new Date(at + t * 60_000).toISOString(),
      endedAt: new Date(at + t * 60_000 + lines * 900 + 200).toISOString(),
      lines: rows,
    });
  }
  writeFileSync(file, JSON.stringify({ savedAt: new Date().toISOString(), jobs }));
  return jobs.length;
}

// ---- the page-side instrument -----------------------------------------------------------------------------------
// One init script, run before any page script. It records keydown -> next frame for keys that land in the composer,
// PerformanceObserver long tasks, and the node totals either side of a window. window.__wagReset() / __wagRead() cut
// every window the same way.
function pageInstrument() {
  const W = window;
  if (W.__wag) return;
  const round = (n) => (Number.isFinite(n) ? Math.round(n * 100) : null);
  function summary(values) {
    const s = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    if (!s.length) return { n: 0, p50: null, p95: null, max: null };
    const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    return { n: s.length, p50: round(q(0.5)), p95: round(q(0.95)), max: round(s[s.length - 1]) };
  }
  const live = { keydownToFrame: [], tasks: [], keys: 0 };
  W.__wag = { live };

  // ---- the per-key latency: keydown -> the next animation frame ------------------------------------------------
  // Capture phase on document runs before the composer's own handler, so t0 is the key's arrival. The rAF callback
  // runs at the start of the frame that paints the key. Only keys whose target is inside a .reply-box count.
  document.addEventListener(
    "keydown",
    (e) => {
      const box = e.target && e.target.closest ? e.target.closest(".reply-box") : null;
      if (!box) return;
      const t0 = performance.now();
      live.keys += 1;
      requestAnimationFrame(() => live.keydownToFrame.push(performance.now() - t0));
    },
    true,
  );

  // ---- long tasks ---------------------------------------------------------------------------------------------
  try {
    if (typeof PerformanceObserver === "function") {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) live.tasks.push(e.duration);
      }).observe({ type: "longtask", buffered: false });
    }
  } catch {
    /* not supported: the trace's RunTask table still answers this */
  }

  W.__wagReset = () => {
    live.keydownToFrame = [];
    live.tasks = [];
    live.keys = 0;
    return true;
  };
  W.__wagRead = () => ({
    keys: live.keys,
    keydownToFrame: summary(live.keydownToFrame),
    longTasks: { count: live.tasks.length, list: live.tasks.map(round), max: live.tasks.length ? round(Math.max(...live.tasks)) : null },
    nodes: document.getElementsByTagName("*").length,
  });
}

// ---- the flush probe: every placeRow call, timed, on the page's own path -----------------------------------------
// placeRow is a top-level function declaration in a classic script, so it is a global property and queueRow's own call
// resolves through it: a wrapper here sees the flush's work without editing public/**.
function flushProbe() {
  const W = window;
  if (W.__flushProbe) return;
  const probe = { calls: [], starts: [], wrapped: false };
  W.__flushProbe = probe;
  W.__flushWrap = () => {
    if (probe.wrapped || typeof W.placeRow !== "function") return false;
    const orig = W.placeRow;
    W.placeRow = function (...args) {
      const t0 = performance.now();
      try {
        return orig.apply(this, args);
      } finally {
        const dur = performance.now() - t0;
        probe.calls.push(round2(dur));
        probe.starts.push(round2(t0));
      }
    };
    probe.wrapped = true;
    return true;
  };
  W.__flushReset = () => {
    probe.calls.length = 0;
    probe.starts.length = 0;
    return true;
  };
  W.__flushRead = () => {
    const starts = probe.starts.slice();
    const calls = probe.calls.slice();
    // A task boundary cannot fall between two synchronous calls, so a gap under 1.5 ms means the same block. A frame
    // boundary is at least a vsync away (4 to 16 ms), so the split is unambiguous on this page.
    const blocks = [];
    let cur = null;
    for (let i = 0; i < starts.length; i += 1) {
      const start = starts[i];
      const end = start + calls[i];
      if (cur && start - cur.end < 1.5) {
        cur.end = end;
        cur.calls += 1;
      } else {
        cur = { start, end, calls: 1 };
        blocks.push(cur);
      }
    }
    const span = (b) => round2(b.end - b.start);
    return {
      calls: calls.length,
      totalMs: round2(calls.reduce((a, b) => a + b, 0)),
      maxCallMs: calls.length ? round2(Math.max(...calls)) : null,
      drainMs: starts.length ? round2(starts[starts.length - 1] + calls[calls.length - 1] - starts[0]) : null,
      blocks: blocks.map((b) => ({ calls: b.calls, ms: span(b) })),
      maxBlockMs: blocks.length ? round2(Math.max(...blocks.map(span))) : null,
    };
  };
  function round2(n) {
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  }
}

// ---- the trace --------------------------------------------------------------------------------------------------
async function trace(session, fn) {
  const events = [];
  const got = (e) => events.push(...e.value);
  session.on("Tracing.dataCollected", got);
  const done = new Promise((res) => session.once("Tracing.tracingComplete", res));
  await session.send("Tracing.start", {
    categories: "devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame,blink.user_timing,v8.execute",
    transferMode: "ReportEvents",
  });
  try {
    await fn();
  } finally {
    await session.send("Tracing.end");
    await done;
    session.off("Tracing.dataCollected", got);
  }
  return events;
}

function parseTrace(events, base) {
  const kdAll = events.filter((e) => e.name === "EventDispatch" && e.args?.data?.type === "keydown" && e.pid);
  // A typing burst is anchored by its first keydown; a flush arm has no keys at all, so the main thread is the pid/tid
  // carrying the most RunTask events (the renderer's main thread).
  let pid = kdAll[0]?.pid;
  let tid = kdAll[0]?.tid;
  if (pid === undefined) {
    // ...and with no keys, the renderer's main thread is the one whose RunTask events carry the most total time.
    const totals = new Map();
    for (const e of events) {
      if (e.name !== "RunTask" || !e.pid) continue;
      const k = `${e.pid}:${e.tid}`;
      totals.set(k, (totals.get(k) || 0) + (e.dur || 0));
    }
    let best = null;
    let most = -1;
    for (const [k, total] of totals) if (total > most) { most = total; best = k; }
    if (best) {
      const [p, t] = best.split(":").map(Number);
      pid = p;
      tid = t;
    }
  }
  const keydowns = kdAll.filter((k) => k.pid === pid).sort((a, b) => a.ts - b.ts);
  const paints = events.filter((e) => e.name === "Paint" && e.pid === pid).sort((a, b) => a.ts - b.ts);
  const toPaint = [];
  const toPaintEnd = [];
  for (const k of keydowns) {
    const p = paints.find((x) => x.ts >= k.ts);
    if (p) {
      toPaint.push((p.ts - k.ts) / 1000);
      toPaintEnd.push((p.ts + (p.dur || 0) - k.ts) / 1000);
    }
  }
  const runs = events
    .filter((e) => e.name === "RunTask" && e.pid === pid && e.tid === tid && (e.dur || 0) > 16000)
    .sort((a, b) => (b.dur || 0) - (a.dur || 0));
  const tasks = runs.slice(0, 20).map((t) => {
    const inside = events.filter((e) => e.pid === pid && e.tid === tid && e.ts >= t.ts && e.ts + (e.dur || 0) <= t.ts + t.dur);
    const call = inside.filter((e) => e.name === "FunctionCall" && e.args?.data?.url).sort((a, b) => (b.dur || 0) - (a.dur || 0))[0];
    const ev = inside.filter((e) => e.name === "EventDispatch").sort((a, b) => (b.dur || 0) - (a.dur || 0))[0];
    // What the task was made of: a frame task carries every rAF callback of that frame, so the largest one names the
    // task while the rest of it belongs to other work. The three largest functions are kept so the report can say which.
    const parts = inside
      .filter((e) => e.name === "FunctionCall" && (e.dur || 0) > 0)
      .sort((a, b) => (b.dur || 0) - (a.dur || 0))
      .slice(0, 3)
      .map((c) => ({
        ms: r2((c.dur || 0) / 1000),
        fn: c.args?.data?.functionName || "(anonymous)",
        url: String(c.args?.data?.url || "").replace(base, ""),
        line: c.args?.data?.lineNumber ?? null,
      }));
    return {
      ms: r2((t.dur || 0) / 1000),
      fn: call?.args?.data?.functionName || null,
      url: String(call?.args?.data?.url || "").replace(base, ""),
      line: call?.args?.data?.lineNumber ?? null,
      event: ev?.args?.data?.type || null,
      inside: parts,
    };
  });
  return {
    keydowns: keydowns.length,
    paint: summary(toPaint),
    paintEnd: summary(toPaintEnd),
    tasks,
    over16: runs.length,
    over50: runs.filter((t) => (t.dur || 0) > 50000).length,
  };
}

// ---- main -------------------------------------------------------------------------------------------------------
const fixture = await buildFixture(path.join(WORKDIR, "fixture"), PROJECTS);
console.log(fixture.built ? `fixture: ${PROJECTS} projects built in ${fixture.buildMs} ms` : `fixture: ${PROJECTS} projects, reused`);

const runDir = path.join(WORKDIR, "panel");
mkdirSync(path.join(runDir, "logs"), { recursive: true });
mkdirSync(path.join(runDir, "assistant-cwd"), { recursive: true });
const seeded = seedJobs(path.join(runDir, "logs", "jobs.json"), { turns: TURNS, lines: LINES, cwd: path.join(runDir, "assistant-cwd") });

const { startPanel } = await import(pathToFileURL(path.join(ROOT, "tools/panel-testkit.mjs")).href);
const { withBrowser, loadPlaywright } = await import(pathToFileURL(path.join(ROOT, "tools/browser.mjs")).href);
const panel = await startPanel({
  dir: runDir,
  keep: KEEP,
  root: ROOT,
  config: {
    scanRoots: [fixture.repos],
    threads: 4,
    worktreeSeconds: BUSY ? 5 : 3600,
    liveSeconds: BUSY ? 5 : 3600,
    midSeconds: BUSY ? 5 : 3600,
    dormantSeconds: BUSY ? 5 : 3600,
    slowSeconds: 3600,
    registrySeconds: 3600,
    refreshSeconds: 3600,
    fetchSeconds: -1,
    assistant: { enabled: false, cwd: path.join(runDir, "assistant-cwd") },
    dataDir: path.join(runDir, "data"),
    scratchDir: path.join(runDir, "scratch"),
    assistantsFile: path.join(runDir, "logs", "assistants.json"),
    defaultCwd: fixture.repo,
    remoteBranchPolicy: "local-only",
  },
});
console.log(`panel: ${panel.base} (${PROJECTS} projects, ${seeded} seeded turns)`);
if (!loadPlaywright()) {
  console.log("no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)");
  await panel.stop();
  process.exit(2);
}

const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const head = execFileSync("git", ["rev-parse", "--short=8", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
const result = { base: panel.base, version, head, keys: KEYS, keyDelay: KEY_DELAY, busy: BUSY, page: {}, runs: [], flush: [], idle: null, errors: [], fixture: { projects: PROJECTS, turns: TURNS, lines: LINES } };
let floorResult = null;

floorResult = await withBrowser(
  async ({ page, context }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(String((e && (e.stack || e.message)) || e).slice(0, 500)));
    for (const p of ["**/api/agents/reply", "**/api/assistant/say", "**/api/jobs/steer", "**/api/held-replies", "**/api/agents"]) {
      await page.route(p, async (route) => {
        await sleep(300);
        return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by measure-row-reorder-flush" }) });
      });
    }
    await page.addInitScript(pageInstrument);
    await page.addInitScript(flushProbe);
    const load = async () => {
      // A shared host runs other agents' browsers; a navigation can fail for want of resources rather than for a
      // reason in the page, so it is retried rather than read as a result.
      for (let attempt = 1; ; attempt += 1) {
        try {
          await page.goto(panel.base + "/", { waitUntil: "domcontentloaded" });
          break;
        } catch (err) {
          if (attempt >= 4) throw err;
          console.log(`load attempt ${attempt} failed (${String(err.message || err).split("\n")[0]}), retrying`);
          await sleep(3000);
        }
      }
      await page.waitForFunction(() => (typeof state !== "undefined" ? state.projects.size > 0 && state.rows.size > 0 : false), null, { timeout: 180_000 });
      await page.waitForTimeout(1200);
      if (!(await page.evaluate(() => Boolean(state.assistantOpen)))) await page.click("#btn-assistant");
      await page.waitForFunction(() => [...document.querySelectorAll('#assistant [data-subpane="chat"] .reply-box')].some((b) => b.getBoundingClientRect().width > 40), null, { timeout: 120_000 });
      await page.evaluate(() => {
        const b = document.getElementById("btn-pause");
        // The quiet arm pauses the panel's own updates; the busy arm must NOT, or the scan it is measuring is never
        // applied to the board.
        if (!window.__wagBusy && b && typeof state !== "undefined" && !state.paused) b.click();
      });
      await page.waitForTimeout(1500);
      // The reader's board is not fully folded: the project he is reading is open, and an open project is the shape
      // placeRow pays for. Open the first N sections with the page's own control and let the rebuild finish.
      if (OPEN > 0) {
        const opened = await page.evaluate((n) => {
          const names = [...state.projects.keys()].slice(0, n);
          for (const name of names) if (typeof toggleProject === "function" && !state.expandedProjects.has(name)) toggleProject(name);
          return names.length;
        }, OPEN);
        await page.waitForTimeout(600);
        console.log(`opened ${opened} project section(s)`);
      }
    };
    await page.addInitScript((busy) => {
      window.__wagBusy = busy;
    }, BUSY);
    await load();
    const visible = await page.evaluate(() => document.visibilityState);
    if (visible !== "visible") throw new Error(`the page is not visible (${visible})`);
    result.page = await page.evaluate(() => ({
      projects: state.projects.size,
      rows: state.rows.size,
      domRows: document.querySelectorAll("tr[data-key]").length,
      turns: document.querySelectorAll('#assistant [data-subpane="chat"] .turn').length,
      nodes: document.getElementsByTagName("*").length,
      paused: Boolean(state.paused),
      visibility: document.visibilityState,
    }));
    console.log(`page: ${result.page.projects} projects, ${result.page.rows} rows (${result.page.domRows} drawn), ${result.page.turns} turn heads, ${result.page.nodes} nodes, paused ${result.page.paused}`);
    // The page's own frame cadence, with no typing: if this is not ~16 ms the rAF half of the key instrument is measuring
    // the browser's frame scheduling rather than the page, and the trace's keydown -> Paint is the number to read.
    result.page.cadence = await page.evaluate(async () => {
      const ts = [];
      await new Promise((res) => {
        let n = 0;
        const step = () => {
          ts.push(performance.now());
          if (++n < 24) requestAnimationFrame(step);
          else res();
        };
        requestAnimationFrame(step);
      });
      const gaps = ts.slice(1).map((t, i) => Math.round((t - ts[i]) * 100) / 100);
      const sorted = [...gaps].sort((a, b) => a - b);
      return { median: sorted[Math.floor(sorted.length / 2)] ?? null, max: sorted.length ? sorted[sorted.length - 1] : null, focus: document.hasFocus() };
    });
    console.log(`frame cadence: median ${result.page.cadence.median} ms, max ${result.page.cadence.max} ms, document focused ${result.page.cadence.focus}`);

    const session = await context.newCDPSession(page);
    await session.send("Performance.enable");
    const letters = "the quick brown fox jumps over the lazy dog 0123456789 ".repeat(8).slice(0, KEYS);

    const box = async () => {
      const at = await page.evaluate(() => {
        const b = [...document.querySelectorAll('#assistant [data-subpane="chat"] .reply-box')].find((x) => x.getBoundingClientRect().width > 40);
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { x: Math.round(r.x + 20), y: Math.round(r.y + 12), thread: b.dataset.reply || null };
      });
      if (!at) throw new Error("the composer left the page");
      return at;
    };
    const focus = async () => {
      const at = await box();
      await page.mouse.click(at.x, at.y);
      return at;
    };

    // ---- the flush arm: every row the board holds, queued through its own queueRow ----------------------------
    const flushArm = async ({ label, traceIt = true }) => {
      const wrapped = await page.evaluate(() => window.__flushWrap());
      if (!wrapped) throw new Error("placeRow is not a global on this page");
      const queued = await page.evaluate(() => {
        const rows = [];
        for (const [, row] of state.rows) if (row && row.project) rows.push({ project: row.project, row });
        window.__flushReset();
        for (const r of rows) queueRow(r.project, r.row, {});
        return rows.length;
      });
      await page.waitForTimeout(400);
      const read = await page.evaluate(() => window.__flushRead());
      return { label, queued, ...read };
    };
    // One traced batch, then untraced repeats: the trace is what proves no task over 16 ms, the repeats are what say it
    // is not one lucky frame.
    const flushRows = [];
    {
      const events = await trace(session, async () => {
        flushRows.push(await flushArm({ label: "flush, every row on the board" }));
      });
      const traced = parseTrace(events, panel.base);
      flushRows[0].trace = { tasks: traced.tasks, over16: traced.over16, over50: traced.over50 };
      result.flush.push(flushRows[0]);
      const f = flushRows[0];
      console.log(
        `flush: queued ${f.queued}, placeRow calls ${f.calls}, total ${f.totalMs} ms, drain ${f.drainMs} ms, largest block ${f.maxBlockMs} ms in ${f.blocks.length} block(s), largest call ${f.maxCallMs} ms | trace tasks over 16 ms: ${traced.over16}`,
      );
      for (const t of traced.tasks) console.log(`  ${String(t.ms).padStart(7)} ms  ${t.event || "-"}  ${t.fn || "(unattributed)"} ${t.url}:${t.line ?? ""}`);
    }

    // ---- a key landing inside the flush --------------------------------------------------------------------
    // The reader's complaint, made causal: queue every row as one batch, then type into the composer as the flush
    // starts. Before the flush yielded, the key's frame could not begin until the whole batch was placed, so its
    // keydown -> Paint was the flush's own duration. The flush's blocks are read beside it.
    const collide = async ({ label }) => {
      await focus();
      let queued = 0;
      const events = await trace(session, async () => {
        queued = await page.evaluate(() => {
          const rows = [];
          for (const [, row] of state.rows) if (row && row.project) rows.push({ project: row.project, row });
          window.__flushReset();
          for (const r of rows) queueRow(r.project, r.row, {});
          return rows.length;
        });
        await page.keyboard.type("abc", { delay: 12 });
        await page.waitForTimeout(250);
      });
      const read = await page.evaluate(() => window.__flushRead());
      const traced = parseTrace(events, panel.base);
      return { label, queued, blocks: read.blocks, maxBlockMs: read.maxBlockMs, drainMs: read.drainMs, paint: traced.paint, paintEnd: traced.paintEnd, keydowns: traced.keydowns, tasks: traced.tasks, over16: traced.over16 };
    };

    const collided = await collide({ label: "key inside the flush" });
    result.collide = collided;
    console.log(
      `collide: queued ${collided.queued}, flush blocks ${collided.blocks.map((b) => `${b.calls} calls ${b.ms} ms`).join(", ")} | keydown -> Paint p95 ${collided.paint.p95} max ${collided.paint.max} over ${collided.keydowns} key(s) | tasks over 16 ms ${collided.over16}`,
    );

    const burst = async ({ label, traceIt = true }) => {
      const metrics = async () => {
        const m = (await session.send("Performance.getMetrics")).metrics;
        return Object.fromEntries(m.map((x) => [x.name, x.value]));
      };
      const m0 = await metrics();
      await focus();
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Backspace");
      await page.waitForTimeout(160);
      await page.evaluate(() => window.__wagReset());
      const typeAll = async () => {
        await page.keyboard.type(letters, { delay: KEY_DELAY });
        await page.waitForTimeout(200);
      };
      const events = traceIt ? await trace(session, typeAll) : (await typeAll(), []);
      const side = await page.evaluate(() => window.__wagRead());
      const traced = events.length ? parseTrace(events, panel.base) : null;
      const m1 = await metrics();
      const delta = (name) => r2((Number(m1[name]) || 0) - (Number(m0[name]) || 0));
      return {
        label,
        keys: side.keys,
        rAF: side.keydownToFrame,
        trace: traced ? { paint: traced.paint, paintEnd: traced.paintEnd, keydowns: traced.keydowns, tasks: traced.tasks, over16: traced.over16, over50: traced.over50 } : null,
        longTasks: side.longTasks,
        nodes: side.nodes,
        renderer: {
          scriptMs: r2(delta("ScriptDuration") * 1000),
          taskMs: r2(delta("TaskDuration") * 1000),
          layouts: delta("LayoutCount"),
          layoutMs: r2(delta("LayoutDuration") * 1000),
          styleRecalcs: delta("RecalcStyleCount"),
          styleMs: r2(delta("RecalcStyleDuration") * 1000),
        },
      };
    };

    const line = (row) =>
      `${String(row.label).slice(0, 34).padEnd(34)} rAF p50 ${String(row.rAF.p50 ?? "-").padStart(6)} p95 ${String(row.rAF.p95 ?? "-").padStart(6)} max ${String(row.rAF.max ?? "-").padStart(6)} | paint p95 ${String(row.trace?.paint.p95 ?? "-").padStart(6)} | tasks>16ms ${String(row.trace?.over16 ?? "-").padStart(2)} | long ${String(row.longTasks.count).padStart(2)} max ${String(row.longTasks.max ?? "-").padStart(6)}`;

    if (!FLUSH_ONLY) {
      for (let i = 1; i <= RUNS; i += 1) {
        const row = await burst({ label: `typing ${i}` });
        result.runs.push(row);
        console.log(line(row));
        for (const t of row.trace?.tasks || []) console.log(`  ${String(t.ms).padStart(7)} ms  ${t.event || "-"}  ${t.fn || "(unattributed)"} ${t.url}:${t.line ?? ""}`);
      }

      // ---- an idle window of the same length -------------------------------------------------------------------
      // The panel's own clocks still run inside a burst, so a window with no typing subtracts them: what is left is
      // the key's own work, and the flush's own tasks are visible here without a key in the way.
      await page.evaluate(() => window.__wagReset());
      await sleep(KEYS * KEY_DELAY + 200);
      const idle = await page.evaluate(() => window.__wagRead());
      result.idle = { label: `idle ${KEYS * KEY_DELAY} ms`, keys: idle.keys, longTasks: idle.longTasks, nodes: idle.nodes };
      console.log(`idle window ${KEYS * KEY_DELAY} ms: ${idle.longTasks.count} long task(s)${idle.longTasks.list.length ? ` (${idle.longTasks.list.join(", ")} ms)` : ""}`);
    }

    // ---- the floor: a blank page with a bare contenteditable, same instrument ----------------------------------
    // The instrument's own floor, so a number is never read as the page's cost when it is the frame's scheduling.
    const floorPage = await context.newPage();
    await floorPage.setContent('<div id="b" contenteditable="true" style="width:600px;height:80px;border:1px solid #ccc"></div>');
    await floorPage.evaluate(() => {
      window.__t = [];
      document.getElementById("b").focus();
      document.addEventListener(
        "keydown",
        () => {
          const t0 = performance.now();
          requestAnimationFrame(() => window.__t.push(performance.now() - t0));
        },
        true,
      );
    });
    await floorPage.keyboard.type(letters.slice(0, 120), { delay: KEY_DELAY });
    await floorPage.waitForTimeout(200);
    const floorSamples = await floorPage.evaluate(() => ({ rAF: window.__t, nodes: document.getElementsByTagName("*").length }));
    const floorRaf = summary(floorSamples.rAF);
    const floorNodes = floorSamples.nodes;
    await floorPage.close();
    console.log(`blank-page floor: rAF p50 ${floorRaf.p50} p95 ${floorRaf.p95} max ${floorRaf.max} over ${floorRaf.n} keys`);

    result.errors = errors.slice(0, 5);
    return { floor: { rAF: floorRaf, nodes: floorNodes, keys: floorRaf.n } };
  },
  { viewport: { width: 1760, height: 1000 } },
);
if (floorResult?.floor) result.floor = floorResult.floor;

console.log(`\nversion ${result.version} at ${result.head}, ${BUSY ? "busy (scans every 5 s)" : "quiet"} fixture`);
if (result.idle) console.log(`idle window: ${result.idle.longTasks.count} long task(s)${result.idle.longTasks.list.length ? ` (${result.idle.longTasks.list.join(", ")} ms)` : ""}`);
for (const row of result.runs) {
  console.log(`${row.label}: rAF p50 ${row.rAF.p50} p95 ${row.rAF.p95} max ${row.rAF.max} | paint p95 ${row.trace?.paint.p95} | tasks over 16 ms ${row.trace?.over16} (over 50 ms ${row.trace?.over50}) | renderer script ${row.renderer.scriptMs} ms, layout ${row.renderer.layouts}/${row.renderer.layoutMs} ms`);
}
if (result.floor) console.log(`blank-page floor: rAF p50 ${result.floor.rAF.p50} p95 ${result.floor.rAF.p95} max ${result.floor.rAF.max} over ${result.floor.keys} keys`);
console.log(`errors: ${result.errors.length}${result.errors.length ? ` (${result.errors.join(" | ")})` : ""}`);
if (JSON_OUT) {
  writeFileSync(path.resolve(JSON_OUT), JSON.stringify(result, null, 2));
  console.log(`json: ${path.resolve(JSON_OUT)}`);
}
await panel.stop();
process.exit(0);
