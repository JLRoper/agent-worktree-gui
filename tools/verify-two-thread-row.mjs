// HARNESS: LIVE GATE
// The Queue pane's agent lines each carry their OWN run and state, and the row's run id rides on its own thread.
//
//   node tools/verify-two-thread-row.mjs
//
// THE BUG THIS GATE PINS. A queue row carries `threads[]` (every agent that has carried it, first first) and one
// `runId`. The card used to treat the NEWEST thread as "the row's thread", so a row whose live run sat on the first
// thread and whose cancelled duplicate was linked after it drew the dead line with the ROW's running state and the
// LIVE run id: a cancelled duplicate read as a second RUNNING worker, and the id that proves the live run was on the
// line that had none. The row must still read running from its live run; only the lines change.
//
// WHAT IS PROVED HERE, on the real page and not on a sliced string:
//   1. the queue route decorates the seeded two-thread row from the REAL job store: `runBy` "run", `runStatus`
//      "queued" (a live run), `runThread` the LIVE thread - the field the line attribution reads;
//   2. the pane draws one line per thread, in record order;
//   3. the live thread's line reads a running pill and carries the LIVE run id;
//   4. the cancelled duplicate's line reads not-running and carries ITS OWN run id, never the live one;
//   5. the row badge still says running - it is driven by the live run, not by the newest thread.
//
// A sandbox of its own: `tools/panel-testkit.mjs` gives it a throwaway data directory and a free port; the queue is
// seeded through the route's own file path and the job store through `config.jobsFile`, `assistant.enabled` is false
// and `apiServer` is a dead port so nothing can spawn or revive a run. The live board on 7331 is never touched.
import { execSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ROOT, freePort, waitFor } from "./panel-testkit.mjs";
import { loadPlaywright } from "./browser.mjs";
import { captureDir } from "./capture-dir.mjs";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 180_000);
const watchdog = setTimeout(() => {
  try {
    process.stderr.write(`WATCHDOG: ${WATCHDOG_MS}ms elapsed without the run finishing.\n`);
  } catch {
    /* nothing left to do */
  }
  process.exit(1);
}, WATCHDOG_MS);

let failures = 0;
let checks = 0;
const check = (name, got, want) => {
  checks += 1;
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (!pass) failures += 1;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const note = (text) => console.log(`      ${text}`);
const slash = (p) => String(p || "").replace(/\\/g, "/");
const listenersOn = (port) => {
  let out = "";
  try {
    out = execSync("netstat -ano", { encoding: "utf8", windowsHide: true });
  } catch (e) {
    out = String((e && e.stdout) || "");
  }
  return out.split(/\r?\n/).filter((l) => l.includes(`:${port} `) && l.includes("LISTENING")).length;
};

// The two threads a row can hold after a cancelled duplicate: the live run is on the FIRST, the duplicate on the
// LAST - which is what makes "the newest thread" the wrong answer.
const LIVE_THREAD = "wtgui-two-thread-live-4b1c";
const DEAD_THREAD = "wtgui-two-thread-cancelled-9d2e";
const LIVE_RUN = "run_two_thread_live";
const DEAD_RUN = "run_two_thread_cancelled";
const now = Date.now();
const iso = (min) => new Date(now - min * 60_000).toISOString();
const SEED = [
  {
    id: 1,
    title: "the two-thread row",
    state: "running",
    files: [],
    project: "agent-worktree-gui",
    // The record's own shape: `thread` is the legacy first entry, `threads` the whole history, `runId` the run the
    // row is on. A cancelled duplicate was linked AFTER the live run, so the list ends on the dead thread.
    thread: LIVE_THREAD,
    threads: [LIVE_THREAD, DEAD_THREAD],
    runId: LIVE_RUN,
    attempts: 2,
  },
];
// The panel's own job store, as `load()` reads it. `queued` is a LIVE queue status (lib/assistant/queue-read.js
// LIVE_RUN_STATUS) and is NOT one of the three the restore pass writes off, so the seeded live run stays live without
// a gateway to re-attach it to. `cancelled` is terminal and stays exactly as written.
const JOBS = [
  { id: LIVE_RUN, runId: LIVE_RUN, thread: LIVE_THREAD, status: "queued", startedAt: iso(6), prompt: "the live attempt", lines: [] },
  { id: DEAD_RUN, runId: DEAD_RUN, thread: DEAD_THREAD, status: "cancelled", startedAt: iso(8), endedAt: iso(5), prompt: "the cancelled duplicate", lines: [] },
];

let panel = null;
let browser = null;
try {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-two-thread-"));
  const repos = path.join(dir, "repos");
  const home = path.join(dir, "hermes-home");
  const configDir = path.join(dir, "panel");
  const cwdDir = path.join(dir, "panel-cwd");
  const stateDir = path.join(dir, "state");
  for (const d of [repos, home, configDir, path.join(configDir, "logs"), cwdDir, stateDir]) mkdirSync(d, { recursive: true });

  const liveBefore = listenersOn(7331);
  const port = await freePort();
  ok("the sandbox port is not the live one", port !== 7331, `port ${port}`);
  note(`temp root ${dir}`);

  const jobsFile = path.join(stateDir, "jobs.json");
  writeFileSync(jobsFile, `${JSON.stringify({ jobs: JOBS }, null, 1)}\n`, "utf8");
  const configPath = path.join(configDir, "config.json");
  writeFileSync(
    configPath,
    `${JSON.stringify(
      {
        port,
        host: "127.0.0.1",
        scanRoots: [repos],
        refreshSeconds: 30,
        worktreeSeconds: 30,
        midSeconds: 30,
        threads: 1,
        scanMode: "all",
        defaultCwd: cwdDir,
        jobsFile,
        projectsCacheFile: path.join(configDir, "logs", "projects.json"),
        apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
        assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  const base = `http://127.0.0.1:${port}`;
  const panelLog = [];
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PANEL_CONFIG: configPath, HERMES_HOME: home, PANEL_TOKEN: "" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (d) => panelLog.push(...String(d).split(/\r?\n/).filter(Boolean)));
  child.stderr.on("data", (d) => panelLog.push(...String(d).split(/\r?\n/).filter(Boolean)));
  panel = {
    base,
    stop: async () => {
      child.kill();
      await waitFor(() => child.exitCode !== null || child.signalCode !== null, { timeoutMs: 15_000, stepMs: 200, what: "the panel to exit" });
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
      } catch {
        /* Windows can hold a file for a moment; the verdict does not depend on the cleanup */
      }
    },
  };
  const up = await waitFor(async () => (await fetch(`${base}/api/health`)).ok, { timeoutMs: 90_000, stepMs: 300, what: "the sandbox panel to answer /api/health" });
  if (!up) throw new Error(`the sandbox panel never came up on ${base}\n${panelLog.slice(-15).join("\n")}`);
  ok("the sandbox is bound on its own port", listenersOn(port) >= 1, `${listenersOn(port)} listener(s) on :${port}`);

  const GET = async (p) => {
    const r = await fetch(`${base}${p}`);
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const POST = async (p, body) => {
    const r = await fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  console.log("\n== 1. the route decorates the seeded row from the real job store ==");
  const first = await GET("/api/assistant/queue?assistantId=assistant-1");
  const file = first.body?.queue?.file;
  ok("the route names the queue file it will read", Boolean(file), slash(file));
  writeFileSync(file, `${JSON.stringify({ version: 1, nextId: 2, tasks: SEED }, null, 1)}\n`, "utf8");
  const seeded = (await GET("/api/assistant/queue?assistantId=assistant-1")).body?.queue || null;
  const row = (seeded?.tasks || [])[0] || null;
  check("one running row, nothing stale", [seeded?.counts?.running, seeded?.counts?.stale], [1, 0]);
  check("the row's verdict is read from the run it names", [row?.runBy, row?.runStatus], ["run", "queued"]);
  check("the row says which thread its run is on", row?.runThread, LIVE_THREAD);
  note(`threads ${JSON.stringify(row?.threads)} - the live run is on the FIRST, a cancelled duplicate is the last`);

  console.log("\n== 2. the pane draws one line per thread, each with its own state ==");
  const dock = await POST("/api/settings/general", { dockMode: "floating" });
  ok("the float is the frame this gate drives", dock.status === 200 && dock.body?.settings?.dockMode === "floating", JSON.stringify(dock.body?.settings?.dockMode || dock.body?.error));
  const pw = loadPlaywright();
  if (!pw) throw new Error("BROWSER-HALF-NOT-RUN - no Playwright install; set PANEL_PLAYWRIGHT_ROOT to a dir holding node_modules/playwright");
  const pageErrors = [];
  browser = await pw.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (e) => pageErrors.push(`pageerror: ${String((e && e.message) || e)}`));
  page.on("console", (m) => {
    if (m.type() === "error") pageErrors.push(`console.error: ${m.text()}`);
  });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#btn-assistant", { state: "visible" });
  await page.click("#btn-assistant");
  await page.waitForSelector("#assistant", { state: "visible" });
  await page.waitForSelector('#as-subtabs [data-as-subtab="queue"]', { state: "visible" });
  await page.click('#as-subtabs [data-as-subtab="queue"]');
  await page.waitForSelector("#as-queue:not(.hidden)");
  const painted = await waitFor(() => page.locator('#as-queue .as-task[data-as-qrow="1"] .as-task-agent').count().then((n) => (n === 2 ? n : 0)), {
    timeoutMs: 25_000,
    stepMs: 200,
    what: "the two agent lines",
  });
  ok("the row paints one agent line per thread", painted === 2, `${await page.locator('#as-queue .as-task[data-as-qrow="1"] .as-task-agent').count()} line(s)`);

  const lines = await page.$$eval('#as-queue .as-task[data-as-qrow="1"] .as-task-agent', (els) =>
    els.map((el) => ({
      thread: el.dataset.asQopen || "",
      // The stopped chip is a <button> with the re-attach glyph in a child span: the WORD is the button's first text node.
      pill: (el.querySelector(".pill")?.firstChild?.textContent || "").trim(),
      pillClass: el.querySelector(".pill")?.className || "",
      run: el.dataset.asQopen ? (el.querySelector(".as-task-agent-run")?.dataset.asQrun || "") : "",
      runText: (el.querySelector(".as-task-agent-run")?.textContent || "").trim(),
      mark: el.querySelector(".as-agent-mark")?.className || "",
      // The line's own box is proof it was laid out on the page, not just present in a template.
      height: Math.round(el.getBoundingClientRect().height),
    })),
  );
  const badge = await page.$eval('#as-queue .as-task[data-as-qrow="1"] .as-task-state', (el) => ({ text: (el.textContent || "").trim(), cls: el.className }));
  const live = lines.find((l) => l.thread === LIVE_THREAD) || null;
  const dead = lines.find((l) => l.thread === DEAD_THREAD) || null;
  check("the lines are in record order", lines.map((l) => l.thread), [LIVE_THREAD, DEAD_THREAD]);
  ok("both lines were laid out", lines.every((l) => l.height > 0), JSON.stringify(lines.map((l) => l.height)));
  check("the live thread reads running", [live?.pill, /pill-running/.test(live?.pillClass || "")], ["running", true]);
  check("…and carries the live run id", [live?.run, live?.runText], [LIVE_RUN, LIVE_RUN]);
  check("the cancelled duplicate reads not-running, not a second RUNNING worker", [dead?.pill, /is-running/.test(dead?.mark || "")], ["not-running", false]);
  check("…and carries its OWN run id", [dead?.run, dead?.runText], [DEAD_RUN, DEAD_RUN]);
  ok("the live run id is not on the dead line", Boolean(dead) && !dead.run.includes(LIVE_RUN) && !JSON.stringify(dead).includes(LIVE_RUN), `dead line run ${dead?.run}`);
  check("the row badge is still driven by the live run", [badge.text, /is-running/.test(badge.cls)], ["running", true]);

  console.log("\n== 3. the picture, for the reader ==");
  const shots = captureDir("two-thread-row-2026-11-29", "docs/reports/two-thread-row-2026-11-29");
  mkdirSync(shots, { recursive: true });
  const shot = path.join(shots, "two-thread-row.png");
  const card = await page.$('#as-queue .as-task[data-as-qrow="1"]');
  await card.screenshot({ path: shot, animations: "disabled" });
  ok("the row's own pixels are saved", true, slash(path.relative(ROOT, shot)));

  ok("the page raised no error", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
  const liveAfter = listenersOn(7331);
  check("the live board on 7331 was not touched", [liveAfter, liveBefore], [liveBefore, liveBefore]);
} catch (err) {
  failures += 1;
  console.log(`FAIL  ${String((err && err.message) || err)}`);
} finally {
  clearTimeout(watchdog);
  try {
    if (browser) await browser.close();
  } catch {
    /* the verdict does not depend on the browser closing cleanly */
  }
  try {
    if (panel) await panel.stop();
  } catch {
    /* same */
  }
  console.log(`\n${failures ? "FAILED" : "OK"} - ${checks - failures}/${checks} checks passed`);
  process.exitCode = failures ? 1 : 0;
}
