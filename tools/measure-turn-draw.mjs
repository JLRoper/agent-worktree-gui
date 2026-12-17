#!/usr/bin/env node
// MEASURE: what the assistant pane's turn draw costs, and whether one frame can pay it.
//
//   node tools/measure-turn-draw.mjs                          # this tree, 1 and 5 open turns
//   node tools/measure-turn-draw.mjs --root <base export>      # the same arm against another checkout
//   node tools/measure-turn-draw.mjs --open 1,3,5 --json out.json
//
// WHY. Row #1157, from row #1156's report (docs/reports/project-section-rebuild-2.30.4.html), named the assistant pane
// drawing a turn at 47.13 ms - a frame whose largest FUNCTION call was conversation.js's queueJobsRefresh rAF, i.e.
// one whole conversation card rebuilt in one task. This instrument draws that card through the page's own entry,
// with the number of open turns the reader actually has, and reads the frame from the CDP trace: the RunTask total,
// how much of it is layout and style, and the largest contained FunctionCalls with url:line.
//
// WHAT IT MEASURES, per arm (one arm = one number of open turns):
//
//   draw      `window.__assistantRenderChat(thread)` - the assistant pane's own renderer - called with the signature
//             moved so it rebuilds, three times warm. JS milliseconds, the page's own clock.
//   frame     the same rebuild inside a CDP trace: every RunTask over 8 ms on the main thread, its Layout and
//             UpdateLayoutTree shares, and its four largest FunctionCalls (function, url:line).
//   markup    the drawn card's outerHTML length and hash. Two builds that draw the same turn report the same hash;
//             a rebuild that carries unchanged turns reports the hash of the one-go draw it replaced.
//
// The fixture is the panel: this script boots the real server.js on a free port with its own store, builds N real git
// projects with three linked worktrees each (reusing one already built), seeds one thread of 60 turns x 200 lines so
// the docked chat pane has a card to draw, and holds every POST that could send, queue or steer.
//
// It asserts nothing and exits 0 with a table: the numbers belong in a report.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const flag = (name) => argv.includes(name);

const ROOT = path.resolve(opt("--root", path.resolve(HERE, "..")));
const PROJECTS = Number(opt("--projects", 24));
const TURNS = Number(opt("--turns", 60));
const LINES = Number(opt("--lines", 200));
const OPEN = String(opt("--open", "1,5")).split(",").map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0);
const WORKDIR = path.resolve(opt("--workdir", path.join(process.env.TEMP || "/tmp", "wag-turn-draw")));
const JSON_OUT = opt("--json", "");
const KEEP = flag("--keep");
const THREAD = "panel-assistant";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const hash = (s) => createHash("sha256").update(String(s)).digest("hex").slice(0, 16);

const git = (cwd, a) =>
  execFileSync("git", ["-c", "user.name=perf", "-c", "user.email=perf@localhost", "-c", "commit.gpgsign=false", ...a], {
    cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8",
  });

// ---- the fixture: real repositories, real linked worktrees ------------------------------------------------------
function buildFixture(root, projects) {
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

// ---- the conversation the pane draws ----------------------------------------------------------------------------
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
        lid: lid++, at: at + t * 60_000 + i * 900,
      });
    }
    rows.push({ kind: "result", text: "done", lid: lid++, at: at + t * 60_000 + lines * 900 + 200 });
    jobs.push({
      id: `seed${String(t).padStart(4, "0")}`, thread: THREAD, turn: t, reply: t > 1, existing: true, assistant: true,
      prompt: `turn ${t}: read the board and tell me what moved`, cwd, worktree: null, ownerPath: null, projectPath: null,
      status: "done", exitCode: 0,
      startedAt: new Date(at + t * 60_000).toISOString(),
      endedAt: new Date(at + t * 60_000 + lines * 900 + 200).toISOString(),
      lines: rows,
    });
  }
  writeFileSync(file, JSON.stringify({ savedAt: new Date().toISOString(), jobs }));
  return jobs.length;
}

// ---- the trace reader -------------------------------------------------------------------------------------------
function parseRuns(events, base) {
  const totals = new Map();
  for (const e of events) {
    if (e.name !== "RunTask" || !e.pid) continue;
    const k = `${e.pid}:${e.tid}`;
    totals.set(k, (totals.get(k) || 0) + (e.dur || 0));
  }
  let best = null;
  let most = -1;
  for (const [k, t] of totals) if (t > most) { most = t; best = k; }
  if (!best) return [];
  const [pid, tid] = best.split(":").map(Number);
  return events
    .filter((e) => e.name === "RunTask" && e.pid === pid && e.tid === tid && (e.dur || 0) > 8000)
    .sort((a, b) => (b.dur || 0) - (a.dur || 0))
    .slice(0, 8)
    .map((t) => {
      const inside = events.filter((e) => e.pid === pid && e.tid === tid && e.ts >= t.ts && e.ts + (e.dur || 0) <= t.ts + t.dur);
      const sum = (name) => r2(inside.filter((e) => e.name === name).reduce((a, b) => a + (b.dur || 0), 0) / 1000);
      const calls = inside
        .filter((e) => e.name === "FunctionCall" && (e.dur || 0) > 0)
        .sort((a, b) => (b.dur || 0) - (a.dur || 0))
        .slice(0, 4)
        .map((c) => ({
          ms: r2((c.dur || 0) / 1000),
          fn: c.args?.data?.functionName || "(anonymous)",
          url: String(c.args?.data?.url || "").replace(base, ""),
          line: c.args?.data?.lineNumber ?? null,
        }));
      return { ms: r2((t.dur || 0) / 1000), layoutMs: sum("Layout"), styleMs: sum("UpdateLayoutTree"), paintMs: sum("Paint"), calls };
    });
}

async function traced(session, fn) {
  await session.send("Tracing.start", {
    categories: "devtools.timeline,disabled-by-default-devtools.timeline,v8.execute",
    transferMode: "ReportEvents",
  });
  const events = [];
  const got = (e) => events.push(...e.value);
  session.on("Tracing.dataCollected", got);
  const done = new Promise((res) => session.once("Tracing.tracingComplete", res));
  try {
    await fn();
  } finally {
    await session.send("Tracing.end");
    await done;
    session.off("Tracing.dataCollected", got);
  }
  return events;
}

// ---- main -------------------------------------------------------------------------------------------------------
const fixture = buildFixture(path.join(WORKDIR, "fixture"), PROJECTS);
console.log(`fixture: ${PROJECTS} projects, ${fixture.built ? `built in ${fixture.buildMs} ms` : "reused"}`);

const runDir = path.join(WORKDIR, "panel");
mkdirSync(path.join(runDir, "logs"), { recursive: true });
mkdirSync(path.join(runDir, "assistant-cwd"), { recursive: true });
const seeded = seedJobs(path.join(runDir, "logs", "jobs.json"), { turns: TURNS, lines: LINES, cwd: path.join(runDir, "assistant-cwd") });

const { startPanel } = await import(pathToFileURL(path.join(ROOT, "tools/panel-testkit.mjs")).href);
const { withBrowser, loadPlaywright } = await import(pathToFileURL(path.join(ROOT, "tools/browser.mjs")).href);
const panel = await startPanel({
  dir: runDir, keep: KEEP, root: ROOT,
  config: {
    scanRoots: [fixture.repos], threads: 4,
    worktreeSeconds: 3600, liveSeconds: 3600, midSeconds: 3600, dormantSeconds: 3600,
    slowSeconds: 3600, registrySeconds: 3600, refreshSeconds: 3600, fetchSeconds: -1,
    assistant: { enabled: false, cwd: path.join(runDir, "assistant-cwd") },
    dataDir: path.join(runDir, "data"), scratchDir: path.join(runDir, "scratch"),
    assistantsFile: path.join(runDir, "logs", "assistants.json"),
    defaultCwd: fixture.repo, remoteBranchPolicy: "local-only",
  },
});
const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
// An EXPORT of a base has no .git (git archive writes no repository), so the commit label is asked for rather than
// derived: a run against a base names its sha with --label, and a checkout answers for itself.
let head = String(opt("--label", "") || "").trim();
if (!head) {
  try {
    head = execFileSync("git", ["rev-parse", "--short=8", "HEAD"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    head = "(export)";
  }
}
console.log(`panel: ${panel.base} | root ${ROOT} | ${version} at ${head} | ${seeded} seeded turns`);
if (!loadPlaywright()) {
  console.log("no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)");
  await panel.stop();
  process.exit(2);
}

const result = { root: ROOT, base: panel.base, version, head, turns: TURNS, lines: LINES, arms: [], errors: [] };
await withBrowser(
  async ({ page, context }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(String((e && (e.stack || e.message)) || e).slice(0, 400)));
    for (const p of ["**/api/agents/reply", "**/api/assistant/say", "**/api/jobs/steer", "**/api/held-replies", "**/api/agents"]) {
      await page.route(p, async (route) => {
        await sleep(200);
        return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by measure-turn-draw" }) });
      });
    }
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
    await page.waitForFunction(
      () => [...document.querySelectorAll('#assistant [data-subpane="chat"] .reply-box')].some((b) => b.getBoundingClientRect().width > 40),
      null, { timeout: 120_000 },
    );
    await page.waitForTimeout(1500);
    const visible = await page.evaluate(() => document.visibilityState);
    if (visible !== "visible") throw new Error(`the page is not visible (${visible})`);
    console.log(`page: ${await page.evaluate(() => document.getElementsByTagName("*").length)} nodes, assistant pane open`);

    const session = await context.newCDPSession(page);
    for (const open of OPEN) {
      // The card the reader has: the newest `open` turns unfolded, through the page's own turn-open record.
      const shapes = await page.evaluate((n) => {
        const conv = conversations().find((c) => c.thread === "panel-assistant");
        state.turnOpen.clear();
        for (const t of conv.turns.slice(-n)) state.turnOpen.set(t.id, true);
        return { turns: conv.turns.length, opening: n };
      }, open);
      const js = [];
      let markup = null;
      for (let i = 0; i < 3; i += 1) {
        const one = await page.evaluate((k) => {
          state.turnOpen.set("warm" + k, Boolean(k % 2)); // moves the signature: the pane rebuilds
          const t0 = performance.now();
          window.__assistantRenderChat("panel-assistant");
          const ms = performance.now() - t0;
          const card = document.querySelector('#assistant .job[data-thread="panel-assistant"]');
          return { ms: Math.round(ms * 100) / 100, html: card ? card.outerHTML : "" };
        }, i);
        js.push(one.ms);
        markup = one.html;
      }
      // One traced rebuild, plus a frame for the layout of the swap to land inside the window.
      const events = await traced(session, async () => {
        await page.evaluate(() => {
          state.turnOpen.set("trace", true);
          return new Promise((res) => requestAnimationFrame(() => {
            window.__assistantRenderChat("panel-assistant");
            requestAnimationFrame(() => requestAnimationFrame(res));
          }));
        });
      });
      const runs = parseRuns(events, panel.base);
      const arm = {
        open, convTurns: shapes.turns,
        js, jsMedian: js.slice().sort((a, b) => a - b)[1] ?? null,
        markupBytes: markup ? markup.length : null, markupHash: markup ? hash(markup) : null,
        runs,
      };
      result.arms.push(arm);
      console.log(`\nopen ${open}: draw JS ${js.join(", ")} ms (median ${arm.jsMedian}) | card ${arm.markupBytes} B ${arm.markupHash}`);
      for (const take of runs) {
        console.log(`  TASK ${String(take.ms).padStart(7)} ms  layout ${String(take.layoutMs).padStart(6)}  style ${String(take.styleMs).padStart(5)}  paint ${String(take.paintMs).padStart(5)}`);
        for (const c of take.calls) console.log(`      ${String(c.ms).padStart(7)} ms  ${c.fn} ${c.url}:${c.line ?? ""}`);
      }
    }
    result.errors = errors.slice(0, 5);
    return {};
  },
  { viewport: { width: 1760, height: 1000 } },
);

const worst = result.arms.flatMap((a) => a.runs).filter((x) => x.ms > 16);
console.log(`\nversion ${result.version} at ${result.head} (${ROOT})`);
for (const a of result.arms) console.log(`open ${a.open}: JS median ${a.jsMedian} ms, ${a.runs.filter((x) => x.ms > 16).length} task(s) over 16 ms of ${a.runs.length} traced`);
console.log(`tasks over 16 ms: ${worst.length}${worst.length ? ` (${worst.map((x) => x.ms).join(", ")})` : ""}`);
console.log(`markup: ${result.arms.map((a) => `open ${a.open} ${a.markupHash}`).join(" | ")}`);
console.log(`errors: ${result.errors.length}${result.errors.length ? ` (${result.errors.join(" | ")})` : ""}`);
if (JSON_OUT) {
  writeFileSync(path.resolve(JSON_OUT), JSON.stringify(result, null, 2));
  console.log(`json: ${path.resolve(JSON_OUT)}`);
}
await panel.stop();
process.exit(0);
