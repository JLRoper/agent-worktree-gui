#!/usr/bin/env node
// tools/capture-header-stats.mjs - the photograph and the numbers for the header bar's eleven facts (queue row 1391).
//
// THE CLAIM. The bar printed eleven facts on one line, always, from two template strings - and a reader who wanted the
// row-write rate had no way to keep it while dropping the scan cadence. This landing gives every fact a NAME, one slot
// on the bar and one checkbox in Settings > Display > Header bar; the bar keeps three (live, running, the project
// count) and the other eight are read behind a chevron. The gain is a NUMBER, not an impression: this tool measures the
// words the bar prints BEFORE (the checkout named by --before) and AFTER (this tree), on the same fixture.
//
// WHAT IT PROVES, in order:
//   1. THE DEFAULT BAR DRAWS EXACTLY THREE FACTS - live, running and the project count - and hides the other eight. It
//      also measures the bar's painted fact text, so the shortening is a count of characters rather than a feeling.
//   2. THE CHOICE IS ONE CHECKBOX EACH, AND IT STICKS: rowWrites and turns are switched on through the Settings >
//      Display checkboxes a reader presses, the bar draws five facts at once, and a RELOAD still draws five (the key in
//      this browser, not a variable in the page).
//   3. THE POPOVER LISTS ALL ELEVEN with the value each is drawing - the eight that are off included - grouped Status,
//      Telemetry and Build, and the frame the board is drawn from in its foot.
//   4. A READER WHO TURNS EVERYTHING OFF gets an empty bar and the chevron, which is a legal state: no fact, no
//      special case, and the popover still reads every one of them.
//   5. THE BEFORE HALF (only when --before names an older checkout): the same fixture on that tree printed ONE composed
//      line with no chevron at all. Skipped, and said to be skipped, when no --before is given - a pair of pictures with
//      only an after in it is not a comparison.
//
//   node tools/capture-header-stats.mjs                          # docs/assets/header-stats/*.png
//   node tools/capture-header-stats.mjs --out <dir> --json <f>   # elsewhere, and the readback a report cites
//   node tools/capture-header-stats.mjs --before <dir>           # the BEFORE half, on a git-archive of the old tree
//
// Sandbox only, like every other harness here: a throwaway scan root with three hand-made repos, its own state folder,
// and a stub gateway. The live panel and the live gateway are never touched. Exits 2 when there is no Playwright, so
// "not photographed" can never read as green.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadPlaywright } from "./browser.mjs";
import { makeGateway } from "./reset-harness.mjs";
import { git, startPanel } from "./panel-testkit.mjs";
import { captureDir } from "./capture-dir.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const OUT = captureDir("header-stats", "docs/assets/header-stats");
const JSON_OUT = opt("--json", "");
const ROOT = path.resolve(opt("--root", process.cwd()));
// THE CHECKOUT THE BAR USED TO BE (git archive of the base, unpacked): with it the run photographs the pair and
// measures both. Never required: the after half is the proof, the before half is the control.
const BEFORE = opt("--before", "") ? path.resolve(process.cwd(), opt("--before", "")) : "";
mkdirSync(OUT, { recursive: true });

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-NOT-RUN  the header bar's facts were not photographed.");
  console.log("  re-run with a Playwright install, e.g. PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/capture-header-stats.mjs");
  process.exit(2);
}

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const SEC = 1000;

// THREE REPOS IN THE SANDBOX'S SCAN ROOT, so the project count is a real number and the board is a board. Each carries
// a branch of the panel's own naming, which is also what gives the row's tree list something to draw.
const REPOS = ["alpha-board", "beta-scanner", "gamma-notes"];
function seedRepos(dir) {
  const repos = path.join(dir, "repos");
  mkdirSync(repos, { recursive: true });
  for (const [i, name] of REPOS.entries()) {
    const repo = path.join(repos, name);
    mkdirSync(repo, { recursive: true });
    writeFileSync(path.join(repo, "README.md"), `# ${name}\n`, "utf8");
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["add", "-A"]);
    git(repo, ["-c", "user.email=sandbox@example.invalid", "-c", "user.name=header-stats", "commit", "-q", "-m", "one"]);
    git(repo, ["branch", `20261222_0${i + 1}00_probe-${name}`]);
  }
  return repos;
}

// A gap exactly as lib/turn-latency.js writes one: the result's instant, the next call's, the interval, the part a
// person held, and the kind that decides which side it counts on.
let cursor = 0;
const gap = (ms) => {
  const from = now - 2 * 60 * 60 * 1000 + cursor * SEC;
  cursor += Math.round(ms / SEC) + 2;
  return { from: iso(from), at: iso(from + ms), ms, waitMs: 0, kind: "thinking" };
};

// TWO LIVE RUNS with completed gaps (so the turn figure has a real median and p95) and one brand-new run that has
// closed none. `interrupted` with a run id is the shape the boot reconcile asks the stub gateway about; `running` here
// would be rewritten to `unknown` on load and never come back.
const SEED = [
  { id: "stats-rapid-1391", thread: "wtgui-header-stats-rapid-1391", runId: "run_stats_rapid", minutesAgo: 9, gaps: [gap(6 * SEC), gap(8 * SEC), gap(10 * SEC)] },
  { id: "stats-steady-1391", thread: "wtgui-header-stats-steady-1391", runId: "run_stats_steady", minutesAgo: 6, gaps: [gap(12 * SEC), gap(14 * SEC)] },
  { id: "stats-new-1391", thread: "wtgui-header-stats-new-1391", runId: "run_stats_new", minutesAgo: 2, gaps: [] },
];

const card = ({ id, thread, runId, minutesAgo, gaps }) => ({
  id,
  thread,
  turn: 1,
  prompt: `the header bar's facts: ${id}`,
  displayPrompt: `the header bar's facts: ${id}`,
  // No cwd and no owner: the card belongs to the unattached list, which draws every card the same way.
  cwd: null,
  worktree: false,
  worktreePath: null,
  projectPath: null,
  ownerPath: null,
  branch: null,
  runId,
  status: "interrupted",
  exitCode: null,
  startedAt: iso(now - minutesAgo * 60_000),
  endedAt: iso(now - minutesAgo * 60_000 + 60_000),
  model: "deepseek/deepseek-v4.1-flash-1214",
  lines: [{ kind: "text", lid: 1, at: now - minutesAgo * 60_000 + 900, text: "Working." }],
  artifacts: [],
  attachments: [],
  subagents: [],
  gapRecords: gaps,
  parkWaits: [],
});

const runsFor = (cards) => Object.fromEntries(cards.map((c) => [c.runId, { run_id: c.runId, status: "running", admission_id: null, execution_generation: 1, pending_controls: [] }]));

// A SEEDED ROW-WRITE HISTORY, so the bar's own figure and its sparkline have a sample on the first paint: the ring
// (lib/eps-ring.js) loads what the last process recorded and serves the newest sample as `current`.
const epsHistory = () => ({
  version: 1,
  intervalSeconds: 60,
  samples: [
    { startAt: iso(now - 180_000), at: iso(now - 120_000), seconds: 60, events: 6, eps: 0.1, gapSeconds: 0 },
    { startAt: iso(now - 120_000), at: iso(now - 60_000), seconds: 60, events: 9, eps: 0.15, gapSeconds: 0 },
    { startAt: iso(now - 60_000), at: iso(now), seconds: 60, events: 12, eps: 0.2, gapSeconds: 0 },
  ],
});

let failures = 0;
const ok = (label, pass, said = "") => {
  console.log(`${pass ? "ok  " : "FAIL"} ${label}${said ? `  ${said}` : ""}`);
  if (!pass) failures += 1;
};

// ---- one sandbox: three repos, a seeded store, a stub gateway, the panel, the page ---------------------------------
async function sandbox({ name, root = ROOT }) {
  const dir = path.join(process.cwd(), `.shots-header-stats-${name}-${Date.now()}`);
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  const repos = seedRepos(dir);
  const cards = SEED.map(card);
  writeFileSync(path.join(dir, "logs", "jobs.json"), `${JSON.stringify({ version: 1, savedAt: iso(now), jobs: cards })}\n`, "utf8");
  const epsFile = path.join(dir, "logs", "eps-history.json");
  writeFileSync(epsFile, `${JSON.stringify(epsHistory())}\n`, "utf8");
  const gateway = await makeGateway();
  gateway.state.runs = runsFor(cards);
  const panel = await startPanel({
    dir,
    root,
    config: {
      scanRoots: [repos],
      worktreeSeconds: 60,
      midSeconds: 60,
      dormantSeconds: 60,
      slowSeconds: 60,
      refreshSeconds: 60,
      fetchSeconds: 60,
      threads: 1,
      apiServer: { url: gateway.url, key: "sandbox-key" },
      epsHistoryFile: epsFile,
      assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
    },
  });
  return {
    dir,
    panel,
    async stop() {
      await panel.stop?.();
      await gateway.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    },
  };
}

// THE BAR, AS A READER READS IT: the words each fact slot holds, which of them are DRAWN, the measured length of the
// fact text, and the chevron. `innerText` is what the browser says is on the page, so a slot with `hidden` contributes
// nothing - which is exactly the measurement the row asks for (before: one composed string; after: three facts).
const MEASURE = () => {
  const ids = ["config-line", "stream-state", "stream-rate", "stream-writes", "stream-pace"];
  // `innerText` IS the measurement: it is what the browser says is on the page, so a slot carrying `hidden` (a fact
  // the reader switched off) contributes NOTHING. The computed display is checked FIRST because `innerText` falls back
  // to `textContent` on an element that has no box at all - which reported an all-off bar as a full one here once.
  const words = (el) => {
    if (!el) return "";
    if (getComputedStyle(el).display === "none") return "";
    return String(el.innerText || "").replace(/\s+/g, " ").trim();
  };
  const parts = ids.map((id) => words(document.getElementById(id))).filter(Boolean);
  const facts = parts.join(" · ");
  const slots = [...document.querySelectorAll("[data-top-stat]")].map((el) => ({
    name: el.getAttribute("data-top-stat"),
    text: words(el),
    drawn: getComputedStyle(el).display !== "none",
    title: el.getAttribute("title") || "",
  }));
  const bar = document.querySelector("header.topbar");
  const pop = document.getElementById("topstats-pop");
  const btn = document.getElementById("btn-top-stats");
  return {
    facts,
    len: facts.length,
    drawn: slots.filter((s) => s.drawn).map((s) => s.name),
    off: slots.filter((s) => !s.drawn).map((s) => s.name),
    slots,
    barH: bar ? +bar.getBoundingClientRect().height.toFixed(1) : 0,
    chevron: Boolean(btn),
    popoverShut: pop ? pop.hasAttribute("hidden") : null,
    key: (() => {
      try {
        return localStorage.getItem("wm.headerStatsOff");
      } catch {
        return "storage refused";
      }
    })(),
  };
};

const POPOVER = () => {
  const pop = document.getElementById("topstats-pop");
  if (!pop) return null;
  const r = pop.getBoundingClientRect();
  // THE BAR'S OWN SLOTS, READ IN THIS SAME CALL: the popover is a projection of them, and two reads a second apart
  // would compare a number with itself after a scan moved it (the pool's inFlight did exactly that once).
  const slots = [...document.querySelectorAll("[data-top-stat]")].map((el) => ({
    name: el.getAttribute("data-top-stat"),
    text: getComputedStyle(el).display === "none" ? "" : String(el.innerText || "").replace(/\s+/g, " ").trim(),
    hidden: el.hasAttribute("hidden"),
  }));
  return {
    hidden: pop.hasAttribute("hidden"),
    w: +r.width.toFixed(1),
    h: +r.height.toFixed(1),
    slots,
    groups: [...pop.querySelectorAll("[data-topstats-group]")].map((g) => ({
      name: g.getAttribute("data-topstats-group"),
      rows: [...g.querySelectorAll("[data-pop-stat]")].map((row) => ({
        name: row.getAttribute("data-pop-stat"),
        value: ((row.querySelector("[data-pop-value]") || {}).textContent || "").replace(/\s+/g, " ").trim(),
        hidden: row.hasAttribute("hidden"),
      })),
    })),
    frame: ((document.getElementById("topstats-frame") || {}).textContent || "").trim(),
  };
};

const describeTree = (dir) => {
  try {
    return { version: JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version || null };
  } catch {
    return { version: null };
  }
};

const browser = await pw.chromium.launch();
const report = { at: new Date().toISOString(), after: describeTree(ROOT), before: BEFORE ? describeTree(BEFORE) : null, cases: {} };
try {
  // ---- CASE 0: THE BAR THIS LANDING REPLACED (only when --before names an older checkout) -------------------------
  if (!BEFORE) {
    console.log("skip  no --before checkout given, so the pair's before half was not photographed");
  } else {
    const box0 = await sandbox({ name: "before", root: BEFORE });
    try {
      const context = await browser.newContext({ viewport: { width: 1341, height: 900 }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", (e) => pageErrors.push(String(e)));
      await page.goto(box0.panel.base, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.waitForFunction(() => typeof state !== "undefined" && state.projects && state.projects.size > 0, null, { timeout: 45_000 });
      await page.waitForFunction(() => typeof state !== "undefined" && Boolean(state.stats && state.stats.eps && state.stats.eps.current), null, { timeout: 45_000 });
      await page.waitForTimeout(1200);
      const before0 = await page.evaluate(MEASURE);
      report.cases.before = before0;
      console.log(JSON.stringify({ facts: before0.facts, len: before0.len }, null, 2));
      ok("the old bar printed its eleven facts as one composed line", /v\d+\.\d+\.\d+ · \d+ project\(s\) · cheap fields every/.test(before0.facts), `${before0.len} chars`);
      ok("...and it had no chevron and no slots to switch", before0.chevron === false && before0.slots.length === 0);
      await page.locator("header.topbar").screenshot({ path: path.join(OUT, "00-before-bar.png") });
      ok("no page errors on the old bar", pageErrors.length === 0, pageErrors.join(" | "));
      await page.close();
    } finally {
      await box0.stop();
    }
  }

  // ---- CASE A: the default bar, the two switched on, and the popover ---------------------------------------------
  const boxA = await sandbox({ name: "default" });
  try {
    const context = await browser.newContext({ viewport: { width: 1341, height: 900 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    await page.goto(boxA.panel.base, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(() => typeof state !== "undefined" && state.projects && state.projects.size > 0, null, { timeout: 45_000 });
    await page.waitForFunction(() => typeof state !== "undefined" && Boolean(state.pool), null, { timeout: 45_000 });
    await page.waitForTimeout(1500);

    // ---- 1. THE DEFAULT BAR ---------------------------------------------------------------------------------------
    const dflt = await page.evaluate(MEASURE);
    report.cases.default = dflt;
    console.log(JSON.stringify({ facts: dflt.facts, len: dflt.len, drawn: dflt.drawn }, null, 2));
    ok("the default bar draws exactly three facts", JSON.stringify([...dflt.drawn].sort()) === JSON.stringify(["live", "projects", "running"]), dflt.drawn.join(", "));
    ok("...and the other eight are off it", dflt.off.length === 8, dflt.off.join(", "));
    ok("...with no key stored: the defaults list, not a remembered choice", dflt.key === null, String(dflt.key));
    ok("...the chevron is there and the popover is shut", dflt.chevron === true && dflt.popoverShut === true);
    ok("...and the running count is a real one from the seeded runs", /^\d+ running$/.test(dflt.slots.find((s) => s.name === "running").text), dflt.slots.find((s) => s.name === "running").text);
    await page.locator("header.topbar").screenshot({ path: path.join(OUT, "01-bar-default.png") });

    // ---- 2. THE TWO SWITCHED ON, THROUGH THE CHECKBOXES A READER PRESSES -------------------------------------------
    await page.locator("#btn-settings").click();
    await page.locator("#settings-tab-display").click();
    for (const name of ["rowWrites", "turns"]) await page.locator(`#header-stat-${name}`).check({ force: true });
    await page.locator("#btn-settings-close").click();
    await page.waitForTimeout(500);
    const two = await page.evaluate(MEASURE);
    report.cases.switchedOn = two;
    console.log(JSON.stringify({ facts: two.facts, len: two.len, drawn: two.drawn }, null, 2));
    ok("two boxes put the row-write rate and the turn gaps on the bar", two.slots.find((s) => s.name === "rowWrites").drawn && two.slots.find((s) => s.name === "turns").drawn);
    ok("...five facts drawn, and the three defaults still among them", two.drawn.length === 5 && ["live", "projects", "running"].every((n) => two.drawn.includes(n)), two.drawn.join(", "));
    ok("...the row-write rate says what it counts, with its window", /^row writes [\d.]+\/s over \d+s/.test(two.slots.find((s) => s.name === "rowWrites").text), two.slots.find((s) => s.name === "rowWrites").text);
    ok("...and the turn figure carries its median, p95 and count", /^turns median .+ · p95 .+ \(\d+ gaps, \d+ turns?\)$/.test(two.slots.find((s) => s.name === "turns").text), two.slots.find((s) => s.name === "turns").text);
    await page.locator("header.topbar").screenshot({ path: path.join(OUT, "02-bar-row-writes-and-turns.png") });

    // THE CHOICE IS SAVED PER BROWSER, not kept in a page variable: a reload draws the same five.
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(() => typeof state !== "undefined" && state.projects && state.projects.size > 0, null, { timeout: 45_000 });
    await page.waitForTimeout(1200);
    const back = await page.evaluate(MEASURE);
    report.cases.afterReload = back;
    ok("the choice survives a reload: the same five facts, from this browser's key", JSON.stringify([...back.drawn].sort()) === JSON.stringify([...two.drawn].sort()), back.drawn.join(", "));
    ok("...and the key names exactly the six the reader left off", JSON.parse(back.key || "[]").length === 6, String(back.key));

    // ---- 3. THE POPOVER LISTS ALL ELEVEN --------------------------------------------------------------------------
    await page.locator("#btn-top-stats").click();
    await page.waitForTimeout(400);
    const pop = await page.evaluate(POPOVER);
    report.cases.popover = pop;
    console.log(JSON.stringify(pop, null, 2));
    const rows = pop.groups.flatMap((g) => g.rows);
    ok("the popover opens with all eleven facts", pop.hidden === false && rows.length === 11, `${rows.length} rows`);
    ok("...grouped Status, Telemetry, Build, in that order", JSON.stringify(pop.groups.map((g) => g.name)) === JSON.stringify(["Status", "Telemetry", "Build"]));
    ok("...every row has a live value (never a blank row)", rows.every((r) => r.value.length > 0), rows.filter((r) => !r.value.length).map((r) => r.name).join(", "));
    ok("...and no row is hidden, the eight that are off included", rows.every((r) => r.hidden === false));
    // THE PROJECTION: every value it prints is the words the bar's own slot holds, read in the same call.
    const mismatch = rows.filter((row) => {
      const slot = pop.slots.find((s) => s.name === row.name);
      return slot && slot.text && slot.text !== row.value;
    });
    ok("...and each value IS the slot's own words, read back rather than recomputed", mismatch.length === 0, mismatch.map((m) => `${m.name}: "${m.value}"`).join(", "));
    ok("...the row-write rate it shows is the one the bar is drawing", pop.groups.flatMap((g) => g.rows).find((r) => r.name === "rowWrites").value === two.slots.find((s) => s.name === "rowWrites").text);
    // THE FRAME THE NUMBERS REST ON, from the marker shape the stream hands the page: set, painted, read, and left in
    // place for the photograph - then put back.
    const frameFoot = await page.evaluate(() => {
      state.frame = { cached: true, at: new Date(Date.now() - 42_000).toISOString(), ageMs: 42_000 };
      paintConfigLine();
      return {
        foot: (document.getElementById("topstats-frame").textContent || "").trim(),
        title: (document.getElementById("config-line").title || "").trim(),
        hidden: document.getElementById("topstats-frame").hasAttribute("hidden"),
      };
    });
    report.cases.frameFoot = frameFoot;
    ok("...the frame the board is drawn from rides in its foot, and in the bar's own hover", /board frame cached · built 4[0-9]s ago/.test(frameFoot.foot) && frameFoot.hidden === false && /the frame the last panel process assembled/.test(frameFoot.title), frameFoot.foot);
    await page.locator("#topstats-pop").screenshot({ path: path.join(OUT, "03-popover.png") });
    await page.screenshot({ path: path.join(OUT, "04-page-popover.png") });
    await page.evaluate(() => {
      state.frame = null;
      paintConfigLine();
    });
    // Escape shuts it and leaves the caret on the chevron.
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    const afterEsc = await page.evaluate(() => ({ shut: document.getElementById("topstats-pop").hasAttribute("hidden"), focus: document.activeElement && document.activeElement.id }));
    ok("Escape shuts the popover and puts the caret back on the chevron", afterEsc.shut && afterEsc.focus === "btn-top-stats", JSON.stringify(afterEsc));

    // ---- 4. ALL ELEVEN OFF IS A LEGAL STATE -----------------------------------------------------------------------
    await page.evaluate(() => {
      const all = [...document.querySelectorAll("[data-header-stat]")].map((el) => el.getAttribute("data-header-stat"));
      localStorage.setItem("wm.headerStatsOff", JSON.stringify(all));
    });
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(() => typeof state !== "undefined" && state.projects && state.projects.size > 0, null, { timeout: 45_000 });
    await page.waitForTimeout(1200);
    const none = await page.evaluate(MEASURE);
    report.cases.allOff = none;
    ok("a reader who turns everything off gets an empty bar", none.drawn.length === 0 && none.len === 0, `"${none.facts}"`);
    ok("...and the chevron, which is not special-cased away", none.chevron === true);
    await page.locator("header.topbar").screenshot({ path: path.join(OUT, "05-bar-all-off.png") });
    // ...and the popover still reads every one of them.
    await page.locator("#btn-top-stats").click();
    await page.waitForTimeout(300);
    const popAll = await page.evaluate(POPOVER);
    report.cases.popoverAllOff = popAll;
    ok("...while the popover still reads all eleven", popAll.groups.flatMap((g) => g.rows).filter((r) => r.value.length > 0).length === 11);
    await page.locator("#topstats-pop").screenshot({ path: path.join(OUT, "06-popover-all-off.png") });

    ok("no page errors on the bar this landing draws", pageErrors.length === 0, pageErrors.join(" | "));
    report.pageErrors = pageErrors;
    await page.close();
  } finally {
    await boxA.stop();
  }

  // ---- THE COMPARISON, as numbers ----------------------------------------------------------------------------------
  if (report.cases.before && report.cases.default) {
    const beforeLen = report.cases.before.len;
    const afterLen = report.cases.default.len;
    report.measure = { beforeLen, afterLen, saved: beforeLen - afterLen, share: afterLen ? +(afterLen / beforeLen).toFixed(3) : null };
    console.log(`measure  the bar's painted facts: ${beforeLen} chars before, ${afterLen} after - ${beforeLen - afterLen} fewer (${Math.round((1 - afterLen / beforeLen) * 100)}%)`);
  }
} finally {
  await browser.close();
}

if (JSON_OUT) {
  mkdirSync(path.dirname(path.resolve(process.cwd(), JSON_OUT)), { recursive: true });
  writeFileSync(path.resolve(process.cwd(), JSON_OUT), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`readback ${JSON_OUT}`);
}
console.log(failures ? `FAILED  ${failures} check(s)` : "PASS  the header bar's facts were photographed and measured");
process.exit(failures ? 1 : 0);
