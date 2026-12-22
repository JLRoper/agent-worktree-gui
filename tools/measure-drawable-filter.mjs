#!/usr/bin/env node
// MEASURE: what the reconcile's drawable filter costs, and whether the drawn set moved (queue row 1395).
//
//   node tools/measure-drawable-filter.mjs                          # both arms, 12 reconciles + 7 DOM steps per arm
//   node tools/measure-drawable-filter.mjs --json out.json --keep
//   node tools/measure-drawable-filter.mjs --arm after              # one arm, for a quick look
//
// WHY. Row 1385's worker removed the scroll plan's own geometry read and measured what the frame still paid: the
// reconcile's drawable filter, `tableHidesRow` (public/app.js) once per key, and each call rebuilt the project's
// chart split (public/charts.js `rowTopHidden` -> `chartTopSplit` -> `chartTopOrder` -> `rowActivityAt`). A 69 row
// table sorted its rows 69 times: 14.4 to 22.9 ms of a 14.8 to 26.3 ms reconcile (the numbers live in
// docs/reports/pane-scroll-plan-layout-3.43.36.html, section 5). This harness is the same instrument brought to bear
// on the fix: it counts the filter's calls and times the reconcile on both builds, and then proves from the DOM that
// the rows the table draws did not change.
//
// WHAT IT MEASURES, per arm, on ONE server, ONE fixture and ONE browser:
//
//   reconcile   a 240 px scroll, then the sweep frame it asked for. Every `applyRowWindow` call in that window is one
//               sample: its own duration, the `tableHidesRow` calls it made, the `chartTopSplit` calls behind them and
//               the `rowActivityAt` calls behind those (one chart sort asks about every row of the project).
//   the steps   SEVEN steps per arm, the drawn set read from the DOM at each: top, middle and bottom of the 69 row
//               list; a resize narrower and a resize back wider; a scroll written in the same frame as a scan-shaped
//               write (the page's own placeRow on three rows, then the scroll, so the sweep reconciles over a dirty
//               document); and one settle step after that collision. Each step reports the keys the DOM holds, the
//               slice the page's own window book says it should hold, the holes between them, and the largest
//               vertical gap inside the band in row heights - a hole is a gap of two rows where one should be.
//
// THE ARMS are the base commit's two client files against this tree's, served over the SAME panel by request
// routing, so nothing but the files under test differs. Both arms carry an `__armDraw` marker the harness reads back
// out of the page: a mis-routed arm is a loud failure, not a plausible table.
//
// The fixture is real: one git project with 68 linked worktrees, so its table draws 69 rows (the checkout plus 68).
// Every POST that could send, queue or steer is held and answered 500.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const flag = (name) => argv.includes(name);

const ROWS = Number(opt("--rows", 68)); // worktrees; the table draws these plus the checkout = 69
const FRAMES = Number(opt("--frames", 12));
const ROUNDS = Number(opt("--rounds", 2));
// THE BASE ARM IS THE BRANCH'S MERGE BASE, not whatever main is at the time of the run: main moves under a
// branch, and a base arm taken from a newer main would measure other lanes' work beside this one. --base pins it.
const BASE_OPT = opt("--base", "");
const WORKDIR = path.resolve(opt("--workdir", path.join(process.env.TEMP || "/tmp", "wag-drawable-filter")));
const JSON_OUT = opt("--json", "");
const KEEP = flag("--keep");
const ONLY = opt("--arm", "");
const VIEWPORT = { width: Number(opt("--width", 1440)), height: Number(opt("--height", 900)) };
const NARROW = { width: Number(opt("--narrow", 1100)), height: VIEWPORT.height };

// The two client files this row changes. A CHANGED FILE THAT IS NOT LISTED HERE IS AN ARM THAT MEASURES NOTHING, so
// the list is asserted against the branch's diff below rather than trusted.
const CLIENT_FILES = ["public/charts.js", "public/board/row-window.js"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
function summary(values) {
  const s = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return { n: 0, p50: null, min: null, max: null };
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: r2(q(0.5)), min: r2(s[0]), max: r2(s[s.length - 1]) };
}
const gitOut = (args) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    .split(String.fromCharCode(13))
    .join("")
    .trim();
const git = (cwd, a) =>
  execFileSync("git", ["-c", "user.name=perf", "-c", "user.email=perf@localhost", "-c", "commit.gpgsign=false", ...a], {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });

// The base arm's commit, resolved once: the pinned --base, else this branch's merge base with main (BASE_OPT above).
const BASE = BASE_OPT || gitOut(["merge-base", "HEAD", "main"]);
const BASE_REF = BASE_OPT ? BASE_OPT : `${BASE} (the merge base of HEAD and main)`;

// ---- the two arms' bytes -----------------------------------------------------------------------------------------
function armFiles(name) {
  const dir = path.join(WORKDIR, "arms", name);
  mkdirSync(dir, { recursive: true });
  const files = [];
  for (const rel of CLIENT_FILES) {
    const body = name === "base" ? gitOut(["show", `${BASE}:${rel}`]) : readFileSync(path.join(ROOT, rel), "utf8");
    if (!body) throw new Error(`${name}: ${rel} is empty - the arm would migrate silently to the other build`);
    const marker = `\n;window.__armDraw=(window.__armDraw||[]).concat([${JSON.stringify(`${name}:${rel}`)}]);\n`;
    const file = path.join(dir, path.basename(rel));
    writeFileSync(file, body + marker, "utf8");
    files.push({ rel, file, bytes: Buffer.byteLength(body) });
  }
  return { name, dir, files };
}

// ---- the fixture: one real repository with 68 linked worktrees ---------------------------------------------------
async function buildFixture(root, rows) {
  const repos = path.join(root, "repos");
  const marker = path.join(root, "fixture.json");
  if (existsSync(marker)) {
    try {
      const saved = JSON.parse(readFileSync(marker, "utf8"));
      if (saved.rows === rows && existsSync(saved.repos)) return { repos, repo: saved.repo, built: false };
    } catch {
      /* rebuild */
    }
  }
  if (existsSync(root)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  mkdirSync(repos, { recursive: true });
  const started = Date.now();
  const repo = path.join(repos, "draw-69");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  writeFileSync(path.join(repo, "README.md"), "# the 69 row table\n");
  writeFileSync(path.join(repo, ".gitignore"), ".worktrees/\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "first"]);
  for (let w = 1; w <= rows; w += 1) {
    git(repo, ["worktree", "add", "-q", "-b", `wt-${String(w).padStart(2, "0")}`, path.join(repo, ".worktrees", `w${String(w).padStart(2, "0")}`), "HEAD"]);
  }
  writeFileSync(marker, JSON.stringify({ rows, repos, repo, builtAt: new Date().toISOString() }));
  return { repos, repo, built: true, buildMs: Date.now() - started };
}

// ---- the page instrument, installed before any page script ------------------------------------------------------
// The frame recorder is an init script because the sweep asks for its frame through `requestAnimationFrame` and the
// only way to time THAT callback is to wrap the request. The filter counters are plain numbers here; the functions
// that move them are wrapped after the page is up (wrapPageFns), because a classic script's top-level `function` is a
// window property and the page's own calls resolve through the global object.
function pageInstrument() {
  const W = window;
  if (W.__df) return;
  W.__df = { c: { hides: 0, splits: 0, acts: 0, held: 0 }, reconciles: [], frames: [], current: null, plans: 0 };
  const realRaf = W.requestAnimationFrame.bind(W);
  W.requestAnimationFrame = function (fn) {
    return realRaf(function (ts) {
      const rec = { ms: 0, applies: 0, reconciled: 0 };
      W.__df.current = rec;
      const t0 = performance.now();
      try {
        return fn(ts);
      } finally {
        rec.ms = performance.now() - t0;
        W.__df.current = null;
        if (rec.reconciled > 0 && W.__df.frames.length < 5000) W.__df.frames.push(rec);
      }
    });
  };
}

function wrapPageFns() {
  const W = window;
  const counter = (name, key) => {
    const real = W[name];
    if (typeof real !== "function") return false;
    W[name] = function () {
      W.__df.c[key] += 1;
      return real.apply(this, arguments);
    };
    return true;
  };
  const counted = {
    hides: counter("tableHidesRow", "hides"),
    splits: counter("chartTopSplit", "splits"),
    acts: counter("rowActivityAt", "acts"),
    held: counter("chartHeldKeys", "held"),
  };
  const realPlan = W.rowWindowPlan;
  if (typeof realPlan === "function") {
    W.rowWindowPlan = function () {
      W.__df.plans += 1;
      return realPlan.apply(this, arguments);
    };
  }
  const realApply = W.applyRowWindow;
  if (typeof realApply === "function") {
    W.applyRowWindow = function (project) {
      const before = { ...W.__df.c };
      const t0 = performance.now();
      const out = realApply.apply(this, arguments);
      const ms = performance.now() - t0;
      W.__df.reconciles.push({
        project,
        ms,
        out: Boolean(out),
        hides: W.__df.c.hides - before.hides,
        splits: W.__df.c.splits - before.splits,
        acts: W.__df.c.acts - before.acts,
        held: W.__df.c.held - before.held,
      });
      if (W.__df.current) {
        W.__df.current.applies += 1;
        if (out) W.__df.current.reconciled += 1;
      }
      return out;
    };
  }
  return counted;
}

// ---- main -------------------------------------------------------------------------------------------------------
const fixture = await buildFixture(path.join(WORKDIR, "fixture"), ROWS);
console.log(
  fixture.built
    ? `fixture: 1 project x ${ROWS} worktrees (${ROWS + 1} rows) built in ${Math.round(fixture.buildMs / 1000)} s`
    : `fixture: 1 project x ${ROWS} worktrees, reused`,
);

const arms = { before: armFiles("base"), after: armFiles("branch") };
const changed = gitOut(["diff", "--name-only", `${BASE}...HEAD`]).split("\n").filter(Boolean);
const missing = CLIENT_FILES.filter((rel) => !changed.includes(rel));
if (missing.length) console.log(`WARNING  the branch's diff does not touch ${missing.join(", ")} - an arm cannot differ there`);

const runDir = path.join(WORKDIR, "panel");
mkdirSync(path.join(runDir, "logs"), { recursive: true });
const { startPanel } = await import(pathToFileURL(path.join(ROOT, "tools/panel-testkit.mjs")).href);
const { withBrowser } = await import(pathToFileURL(path.join(ROOT, "tools/browser.mjs")).href);
const panel = await startPanel({
  dir: runDir,
  keep: KEEP,
  root: ROOT,
  config: {
    scanRoots: [fixture.repos],
    threads: 2,
    // EVERY ROW IS DRAWN: the chart's top N would hold 59 of the 69 back and the table would not be the 69 row list
    // this row is about. Off (0) is also the setting under which rowTopHidden still works the split out - the cost
    // the row names - so the two arms measure the same work.
    chartTopCount: 0,
    worktreeSeconds: 3600,
    liveSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    registrySeconds: 3600,
    refreshSeconds: 3600,
    fetchSeconds: -1,
    assistant: { enabled: false },
    dataDir: path.join(runDir, "data"),
    scratchDir: path.join(runDir, "scratch"),
    assistantsFile: path.join(runDir, "logs", "assistants.json"),
    defaultCwd: fixture.repo,
    remoteBranchPolicy: "local-only",
  },
});

const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const head = gitOut(["rev-parse", "--short=8", "HEAD"]);
const baseSha = gitOut(["rev-parse", "--short=8", BASE]);
const result = {
  at: new Date().toISOString(),
  version,
  head,
  base: { ref: BASE_REF, sha: baseSha },
  fixture: { projects: 1, worktrees: ROWS, rows: ROWS + 1 },
  viewport: VIEWPORT,
  narrow: NARROW,
  changedFiles: changed,
  arms: {},
  steps: {},
  compare: null,
  errors: [],
};
console.log(`panel: ${panel.base}  branch ${head}  base ${BASE_REF} ${baseSha}  version ${version}`);
console.log(`diff vs ${BASE_REF}: ${changed.length} file(s)`);

// A ONE-ARM RUN STILL TAKES TWO ROUNDS: the control (that arm against itself) is what says which differences are the
// board's own noise, so a single round has nothing to compare and reports no control at all.
const order = ONLY
  ? Array.from({ length: Math.max(2, ROUNDS) }, () => ONLY)
  : ["after", "before", "before", "after"].slice(0, Math.max(2, ROUNDS));
result.order = order;

const loadArm = async (page, arm) => {
  for (const { rel, file } of arm.files) {
    const name = path.basename(rel);
    const pattern = new RegExp(`/${name.replace(/\./g, "\\.")}(\\?|$)`);
    const body = readFileSync(file, "utf8");
    await page.route(pattern, (route) => route.fulfill({ status: 200, contentType: "application/javascript", body }));
  }
  for (const p of ["**/api/agents/reply", "**/api/assistant/say", "**/api/jobs/steer", "**/api/held-replies", "**/api/agents"]) {
    await page.route(p, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by measure-drawable-filter" }) }));
  }
  await page.addInitScript(pageInstrument);
  await page.goto(panel.base + "/", { waitUntil: "domcontentloaded", timeout: 120_000 });
  // THE STORE, not the markup: the boot pass walks the repo and every worktree with git.
  const wantRows = ROWS + 1;
  const waitedAt = Date.now();
  await page.waitForFunction((want) => (typeof state !== "undefined" ? state.rows.size >= want : false), wantRows, { timeout: 420_000 });
  const waitedMs = Date.now() - waitedAt;
  await page.evaluate(() => {
    for (const name of state.projects.keys()) if (typeof toggleProject === "function" && !state.expandedProjects.has(name)) toggleProject(name);
  });
  await page.waitForFunction(() => document.querySelectorAll("#projects tr.row").length >= 4, undefined, { timeout: 120_000 });
  await page.waitForTimeout(1500);
  const served = await page.evaluate(() => {
    const marker = window.__armDraw || [];
    return {
      marker,
      tables: document.querySelectorAll("#projects tbody[data-tbody]").length,
      drawn: document.querySelectorAll("tr.row").length,
      rows: state.rows.size,
      top: typeof chartTopLimit === "function" ? chartTopLimit() : null,
    };
  });
  const want = arm.files.map((f) => `${arm.name}:${f.rel}`);
  const got = served.marker.map((m) => m.replace(/^base:/, "before:").replace(/^branch:/, "after:")).sort();
  const expected = want.map((m) => m.replace(/^base:/, "before:").replace(/^branch:/, "after:")).sort();
  if (JSON.stringify(got) !== JSON.stringify(expected)) {
    throw new Error(`arm ${arm.name} was not served what it asked for: page carries ${JSON.stringify(served.marker)}`);
  }
  if (!(await page.evaluate(() => document.visibilityState === "visible"))) throw new Error("the page is not visible");
  const wrapped = await page.evaluate(wrapPageFns);
  await page.evaluate(() => {
    window.__dfReset = () => {
      __df.c = { hides: 0, splits: 0, acts: 0, held: 0 };
      __df.reconciles = [];
      __df.frames = [];
      __df.plans = 0;
    };
  });
  return { served, wrapped, waitedMs };
};

// One reconcile: a 240 px scroll, then the two frames that let the sweep run and settle.
const sampleScroll = (page) =>
  page.evaluate(async () => {
    const before = __df.reconciles.length;
    __df.frames = [];
    const up = (Number(window.scrollY) || 0) > 400 ? -240 : 240;
    window.scrollBy(0, up);
    await new Promise((r) => requestAnimationFrame(() => r()));
    await new Promise((r) => requestAnimationFrame(() => r()));
    const calls = __df.reconciles.slice(before);
    const frame = __df.frames.reduce((best, f) => (f.ms > (best ? best.ms : -1) ? f : best), null);
    // THE RECONCILE'S OWN DURATION is the call that really moved the table (applyRowWindow answering true). A sweep
    // also lands one apply per table that found nothing to move, and those are the "one comparison per key" ones.
    const moved = calls.filter((c) => c.out);
    return {
      calls: calls.length,
      moved: moved.length,
      ms: moved.length ? Math.max(...moved.map((c) => c.ms)) : calls.length ? Math.max(...calls.map((c) => c.ms)) : null,
      hides: calls.reduce((n, c) => n + c.hides, 0),
      splits: calls.reduce((n, c) => n + c.splits, 0),
      acts: calls.reduce((n, c) => n + c.acts, 0),
      held: calls.reduce((n, c) => n + c.held, 0),
      out: calls.map((c) => c.out),
      frameMs: frame ? frame.ms : null,
      scrollY: window.scrollY,
    };
  });

// One step's drawn set, read from the DOM and judged against the page's own window book.
//
// TWO ANSWERS, because they are two mechanisms. The DRAWN SET is every key the table draws at all (the book's own
// `drawn` list, 69 of them): that is what the drawable filter decides. The DOM holds only the slice the viewport
// covers, which is the window's answer and depends on a measured row height - so the DOM is judged on its own terms
// (the slice it should hold, no hole, no blank band) and compared to the other arm with a tolerance on the slice's
// overlap, never key for key.
const capture = (page) =>
  page.evaluate(() => {
    const tbody = document.querySelector("#projects tbody[data-tbody]");
    const project = tbody ? tbody.getAttribute("data-tbody") : null;
    const trs = tbody ? [...tbody.querySelectorAll("tr.row")] : [];
    const domKeys = trs.map((tr) => tr.dataset.key);
    const book = typeof rowWindows !== "undefined" && project ? rowWindows.get(project) : null;
    const drawn = book && Array.isArray(book.drawn) ? book.drawn : null;
    const slice = drawn ? drawn.slice(book.start, book.end) : null;
    const domSet = new Set(domKeys);
    const holes = slice ? slice.filter((k) => !domSet.has(k)) : null;
    const extras = slice ? domKeys.filter((k) => !slice.includes(k)) : null;
    const bandTop = 0;
    const bandBottom = window.innerHeight;
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, h: r.height };
    };
    const rowRects = trs.map((tr) => ({ key: tr.dataset.key, ...box(tr) }));
    const inBand = rowRects.filter((r) => r.bottom > bandTop && r.top < bandBottom);
    let maxGap = 0;
    for (let i = 1; i < inBand.length; i += 1) {
      const gap = inBand[i].top - inBand[i - 1].bottom;
      if (gap > maxGap) maxGap = gap;
    }
    const rowH = rowRects.length ? rowRects[0].h : 0;
    // THE BAND IS FILLED when the table's own box plus everything in it leaves no blank strip: every tbody child that
    // overlaps the band contributes its overlap, and a row that is not in the DOM but is not stood for by a spacer is
    // exactly the strip that comes back missing.
    const body = tbody ? box(tbody) : null;
    const coverTop = body ? Math.max(bandTop, body.top) : bandTop;
    const coverBottom = body ? Math.min(bandBottom, body.bottom) : bandBottom;
    let filled = 0;
    if (tbody && coverBottom > coverTop) {
      for (const el of tbody.children) {
        const r = box(el);
        const overlap = Math.min(r.bottom, coverBottom) - Math.max(r.top, coverTop);
        if (overlap > 0) filled += overlap;
      }
    }
    const bandCovered = Math.max(0, coverBottom - coverTop);
    const round2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
    return {
      project,
      domKeys,
      drawn,
      slice,
      holes,
      extras,
      count: domKeys.length,
      drawnTotal: drawn ? drawn.length : null,
      start: book ? book.start : null,
      end: book ? book.end : null,
      scrollY: round2(window.scrollY),
      innerH: window.innerHeight,
      docH: document.documentElement.scrollHeight,
      rowH: round2(rowH),
      maxGap: round2(maxGap),
      gapRows: rowH ? round2(maxGap / rowH) : null,
      bandCovered: round2(bandCovered),
      unfilled: round2(bandCovered - filled),
      unfilledRows: rowH ? round2((bandCovered - filled) / rowH) : null,
      tableTop: body ? round2(body.top) : null,
      tableBottom: body ? round2(body.bottom) : null,
    };
  });

// SEVEN STEPS PER ARM. Three are the list's own ends, two are a resize each way, one places a scroll in the same
// frame as a scan-shaped write, and one settles the collision. The step's run is split across node and the page
// because a viewport is a Playwright call and everything else is the page's own.
const STEPS = [
  { name: "top", node: null, page: () => window.scrollTo(0, 0) },
  { name: "middle", node: null, page: () => window.scrollTo(0, Math.round((document.documentElement.scrollHeight - window.innerHeight) / 2)) },
  { name: "bottom", node: null, page: () => window.scrollTo(0, document.documentElement.scrollHeight) },
  { name: "resize-narrow", node: "narrow", page: () => {} },
  { name: "resize-wide", node: "wide", page: () => {} },
  {
    name: "scroll-during-scan",
    node: null,
    // A scan-shaped write (the page's own placeRow on three rows) in a rAF, then the scroll written in the same task:
    // the scroll event lands before that frame's callbacks, so the sweep reconciles a table whose document the write
    // has just dirtied - the collision row 1385's card describes.
    page: () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => {
          const keys = [...state.rows.keys()].slice(0, 3);
          for (const k of keys) {
            const row = state.rows.get(k);
            const project = row && row.project;
            if (row && project && typeof placeRow === "function") placeRow(project, row, { flash: false });
          }
          window.scrollBy(0, 200);
          resolve();
        });
      }),
  },
  { name: "settle", node: null, page: () => {} },
];

const settle = async (page) => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await page.waitForTimeout(180);
};

try {
  for (const armName of order) {
    const arm = arms[armName];
    result.arms[armName] = result.arms[armName] || { rounds: [], scroll: [], steps: [] };
    const round = { at: new Date().toISOString(), served: null, page: null, scroll: [], steps: [], errors: [] };
    await withBrowser(
      async ({ page, pageErrors, consoleErrors }) => {
        const { served, wrapped, waitedMs } = await loadArm(page, arm);
        round.served = served.marker;
        round.wrapped = wrapped;
        round.waitedMs = waitedMs;
        round.page = await page.evaluate(() => ({
          projects: state.projects.size,
          rows: state.rows.size,
          tables: document.querySelectorAll("#projects tbody[data-tbody]").length,
          drawnRows: document.querySelectorAll("tr.row").length,
          expanded: state.expandedProjects.size,
          chartTop: typeof chartTopLimit === "function" ? chartTopLimit() : null,
          heldKeys: typeof heldRowCount === "function" && state.projects.size ? heldRowCount([...state.projects.keys()][0]) : null,
          docHeight: document.documentElement.scrollHeight,
          visibility: document.visibilityState,
        }));
        // ONE WARM-UP RECONCILE, then the samples: the first scroll after a paint pays a compile no other does.
        await sampleScroll(page);
        await page.waitForTimeout(120);
        for (let i = 0; i < FRAMES; i += 1) {
          round.scroll.push(await sampleScroll(page));
          await page.waitForTimeout(120);
        }
        // The seven steps, each read from the DOM after it has settled.
        for (const step of STEPS) {
          if (step.node === "narrow") await page.setViewportSize(NARROW);
          if (step.node === "wide") await page.setViewportSize(VIEWPORT);
          await page.evaluate(step.page);
          await settle(page);
          round.steps.push({ name: step.name, viewport: await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight })), ...(await capture(page)) });
        }
        round.errors = [...pageErrors, ...consoleErrors].slice(0, 20);
        if (round.errors.length) console.log(`  ${armName}: ${round.errors.length} page error(s): ${round.errors[0]}`);
      },
      { viewport: VIEWPORT },
    );
    result.arms[armName].rounds.push(round);
    result.arms[armName].scroll.push(...round.scroll);
    result.arms[armName].steps.push(...round.steps);
    const s = round.scroll.filter((x) => Number.isFinite(x.ms));
    console.log(
      `${armName.padEnd(6)} scan-wait ${Math.round((round.waitedMs || 0) / 1000)}s tables ${round.page.tables} rows ${round.page.rows} drawn ${round.page.drawnRows} top ${round.page.chartTop} doc ${round.page.docHeight}px  ` +
        `reconcile ${summary(s.map((x) => x.ms)).p50} ms (${summary(s.map((x) => x.moved)).p50} moved), filter calls ${summary(s.map((x) => x.hides)).p50}, splits ${summary(s.map((x) => x.splits)).p50}, activity ${summary(s.map((x) => x.acts)).p50}  ` +
        `steps ${round.steps.length}`,
    );
  }
} finally {
  await panel.stop();
}

// ---- the tables --------------------------------------------------------------------------------------------------
const block = (armName) => {
  const a = result.arms[armName];
  if (!a) return null;
  const s = a.scroll.filter((x) => Number.isFinite(x.ms));
  return {
    rounds: a.rounds.length,
    rows: a.rounds[0]?.page?.rows || null,
    drawnRows: a.rounds[0]?.page?.drawnRows || null,
    chartTop: a.rounds[0]?.page?.chartTop ?? null,
    docHeight: a.rounds[0]?.page?.docHeight || null,
    reconcile: {
      samples: s.length,
      ms: summary(s.map((x) => x.ms)),
      filterCalls: summary(s.map((x) => x.hides)),
      splits: summary(s.map((x) => x.splits)),
      activityCalls: summary(s.map((x) => x.acts)),
      heldLookups: summary(s.map((x) => x.held)),
      frameMs: summary(s.map((x) => x.frameMs)),
      reconciles: summary(s.map((x) => x.calls)),
      moved: summary(s.map((x) => x.moved)),
    },
    // ONE ROUND'S SEVEN STEPS is the proof; a second round of the same seven is the confirmation, and both rounds of
    // an arm are kept so the report can show what an arm does against ITSELF (the control below).
    steps: a.rounds[0]?.steps || [],
    stepsRounds: a.rounds.map((r) => r.steps),
    raw: a.rounds.map((r) => ({
      served: r.served,
      page: r.page,
      reconcileMs: r.scroll.map((x) => r2(x.ms)),
      filterCalls: r.scroll.map((x) => x.hides),
      splits: r.scroll.map((x) => x.splits),
      activity: r.scroll.map((x) => x.acts),
      frameMs: r.scroll.map((x) => r2(x.frameMs)),
    })),
  };
};
result.summary = { before: block("before"), after: block("after") };

// ---- the drawn set: the two arms, step by step -------------------------------------------------------------------
// THE PROOF IS THE SET, NOT THE ORDER OR THE PIXELS. The board's live ranking (`applyRowRank`, smoothed over events)
// decides the order rows are drawn in, and the measured row height decides how many fit the band; both move between
// two loads of the SAME build (the control below shows it). What cannot move is which rows the table draws at all -
// the filter's answer - so each step compares that set exactly, and judges the DOM on its own facts: every key the
// book's slice names is in the document, nothing else is, no two-row gap inside the band, and no blank strip.
const keySet = (list) => JSON.stringify([...(list || [])].sort());
const sideOf = (s) =>
  s && {
    scrollY: s.scrollY,
    docH: s.docH,
    count: s.count,
    drawnTotal: s.drawnTotal,
    start: s.start,
    end: s.end,
    holes: (s.holes || []).length,
    extras: (s.extras || []).length,
    gapRows: s.gapRows,
    unfilledRows: s.unfilledRows,
  };
function compareSteps(before, after) {
  const out = [];
  const n = Math.max((before || []).length, (after || []).length);
  for (let i = 0; i < n; i += 1) {
    const b = before?.[i] || null;
    const a = after?.[i] || null;
    const cleanSide = (s) =>
      s ? !(s.holes || []).length && !(s.extras || []).length && s.gapRows < 1.5 && s.unfilledRows < 1 : true;
    const overlap = (x, y) => {
      if (!x.length || !y.length) return 0;
      const set = new Set(x);
      const shared = y.filter((k) => set.has(k)).length;
      return Math.round((shared / Math.max(x.length, y.length)) * 1000) / 1000;
    };
    out.push({
      name: (b || a).name,
      before: sideOf(b),
      after: sideOf(a),
      clean: Boolean((b || a) && cleanSide(b) && cleanSide(a)),
      // The filter's own answer, at every step: the same rows drawn, whatever the band is doing.
      sameDrawn: b && a ? keySet(b.drawn) === keySet(a.drawn) : null,
      // The DOM's slice, compared with a tolerance: one row height's difference fits one row more or fewer.
      sliceOverlap: b && a ? overlap(b.slice || [], a.slice || []) : null,
      sameSlice: Boolean(b && a && keySet(b.slice) === keySet(a.slice)),
      sameWindow: Boolean(b && a && b.start === a.start && b.end === a.end),
      sameOrder: Boolean(b && a && JSON.stringify(b.domKeys) === JSON.stringify(a.domKeys)),
      // The page's scroll position and document height are the board's arithmetic over that measured row height, so
      // they are reported as deltas and never demanded: a 1 px row is 69 px of document.
      placeDelta: b && a ? { scrollY: Math.round((a.scrollY - b.scrollY) * 100) / 100, docH: a.docH - b.docH } : null,
    });
  }
  return out;
}
const bothArms = Boolean(result.summary.before && result.summary.after);
const singleArm = bothArms ? [] : result.summary.after?.steps || result.summary.before?.steps || [];
const steps = bothArms ? compareSteps(result.summary.before.steps, result.summary.after.steps) : compareSteps(null, singleArm);
const stepsRepeat = bothArms
  ? compareSteps(result.summary.before.stepsRounds[1] || [], result.summary.after.stepsRounds[1] || [])
  : [];
// THE CONTROL: each arm against itself, round 1's seven steps against round 2's. Whatever moves here (the drawn order
// of the same rows, a document height by a row) is the board's own noise and cannot be this change's doing.
const control = {
  before: compareSteps(result.summary.before?.stepsRounds?.[0] || [], result.summary.before?.stepsRounds?.[1] || []),
  after: compareSteps(result.summary.after?.stepsRounds?.[0] || [], result.summary.after?.stepsRounds?.[1] || []),
};
const tally = (list) => ({
  steps: list.length,
  sameDrawn: list.every((s) => s.sameDrawn !== false),
  sameSlice: list.every((s) => s.sameSlice),
  sameWindow: list.every((s) => s.sameWindow),
  minOverlap: list.reduce((m, s) => (s.sliceOverlap == null ? m : Math.min(m, s.sliceOverlap)), 1),
  clean: list.every((s) => s.clean),
  sameOrder: list.filter((s) => s.sameOrder).length,
  holes: list.reduce((n, s) => n + ((s.before?.holes || 0) + (s.after?.holes || 0)), 0),
  extras: list.reduce((n, s) => n + ((s.before?.extras || 0) + (s.after?.extras || 0)), 0),
  maxGapRows: list.reduce((m, s) => Math.max(m, s.before?.gapRows || 0, s.after?.gapRows || 0), 0),
  maxUnfilledRows: list.reduce((m, s) => Math.max(m, s.before?.unfilledRows || 0, s.after?.unfilledRows || 0), 0),
  drawnSizes: [...new Set(list.flatMap((s) => [s.before?.drawnTotal, s.after?.drawnTotal]).filter((n) => n != null))],
  differing: list.filter((s) => s.sameDrawn === false || !s.clean).map((s) => s.name),
});
result.steps = steps;
result.stepsRepeat = stepsRepeat;
result.control = { before: tally(control.before), after: tally(control.after) };
result.compare = {
  arms: bothArms ? 2 : 1,
  ...tally(steps),
  // The repeat is reported, not required: it is the same seven steps on a second load of each arm.
  repeat: stepsRepeat.length ? tally(stepsRepeat) : null,
};

// A zero from the split counter would be a wrapper that never saw the page's own calls, not a free split: the base
// arm must show the 69 it pays for, or the instrument is lying and the run is not a measurement.
const baseSplits = result.summary.before?.reconcile.splits.p50 ?? 0;
if (!ONLY && result.summary.before && !(baseSplits > 0)) {
  result.errors.push(`the base arm counted ${baseSplits} chartTopSplit calls per reconcile - the counter never saw them`);
}
// The list has to BE the 69 row list: a fixture that drew fewer would measure a different table.
const drawnArm = result.summary.before || result.summary.after;
if (!drawnArm || drawnArm.rows !== ROWS + 1) {
  result.errors.push(`the fixture drew ${drawnArm?.rows} rows, not the ${ROWS + 1} the run is about`);
}

console.log("");
console.log("PER RECONCILE (median over every sampled scroll in every round)");
for (const armName of ["before", "after"]) {
  const b = result.summary[armName];
  if (!b) continue;
  console.log(
    `  ${armName.padEnd(6)} reconcile ${b.reconcile.ms.p50} ms (min ${b.reconcile.ms.min}, max ${b.reconcile.ms.max})` +
      `, tableHidesRow ${b.reconcile.filterCalls.p50} calls` +
      `, chartTopSplit ${b.reconcile.splits.p50} calls` +
      `, rowActivityAt ${b.reconcile.activityCalls.p50} calls` +
      `, frame ${b.reconcile.frameMs.p50} ms` +
      `, rows ${b.drawnRows} of ${b.rows}`,
  );
}

console.log("");
console.log("THE DRAWN SET, STEP BY STEP (before vs after; holes are slice keys the DOM does not hold)");
for (const s of steps) {
  const of = (x) =>
    x
      ? `y${x.scrollY}/h${x.docH} ${x.count} rows [${x.start},${x.end}) holes ${x.holes} extras ${x.extras} gap ${x.gapRows} unfilled ${x.unfilledRows} rows`
      : "missing";
  console.log(`  ${s.name.padEnd(18)} ${s.sameDrawn && s.clean ? "SAME" : "DIFF"}  before ${of(s.before)}  |  after ${of(s.after)}  overlap ${s.sliceOverlap}`);
}
const orderNote = (t) => `${t.sameOrder}/${t.steps} in the same order`;
console.log(
  `  control  before vs itself ${tally(control.before).sameDrawn}/${control.before.length} same drawn set, ${orderNote(tally(control.before))}` +
    `  |  after vs itself ${tally(control.after).sameDrawn}/${control.after.length} same drawn set, ${orderNote(tally(control.after))}`,
);
console.log(
  `\nverdict: arms ${result.compare.arms}, steps ${result.compare.steps}, same drawn set ${result.compare.sameDrawn} (${result.compare.drawnSizes.join("/")} rows), ` +
    `min slice overlap ${result.compare.minOverlap}, holes ${result.compare.holes}, extras ${result.compare.extras}, ` +
    `max gap ${result.compare.maxGapRows} rows, max unfilled ${result.compare.maxUnfilledRows} rows, clean ${result.compare.clean}, ` +
    `order ${orderNote(result.compare)}` +
    (result.compare.repeat
      ? `\n  repeat: same drawn set ${result.compare.repeat.sameDrawn}, min overlap ${result.compare.repeat.minOverlap}, holes ${result.compare.repeat.holes}, clean ${result.compare.repeat.clean}`
      : "") +
    (result.compare.differing.length ? `\n  differing: ${result.compare.differing.join(", ")}` : ""),
);
if (result.errors.length) {
  console.log("\nERRORS:");
  for (const e of result.errors) console.log(`  ${e}`);
}

// A COMMITTED FILE NAMES NO FOLDER ON THIS MACHINE (tools/absolute-paths.mjs). The row keys are the fixture's own
// absolute paths, and they are masked to `<tree>/<worktree>` on the way out - the identity the proof needs is the last
// segment, and the evidence is read on a machine where that scratch folder does not exist.
const maskTree = (value) => {
  if (typeof value === "string") {
    if (!/[A-Za-z]:[\\/]/.test(value)) return value;
    const cut = Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\"));
    const head = value.includes("::") ? value.slice(0, value.indexOf("::") + 2) : "";
    return `${head}<tree>/${value.slice(cut + 1)}`;
  }
  if (Array.isArray(value)) return value.map(maskTree);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskTree(v)]));
  return value;
};

if (JSON_OUT) {
  mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true });
  writeFileSync(path.resolve(JSON_OUT), JSON.stringify(maskTree(result), null, 2), "utf8");
  const rel = path.relative(ROOT, path.resolve(JSON_OUT)).split("\\").join("/");
  console.log(`\njson: ${rel.startsWith("..") ? path.basename(JSON_OUT) : rel}`);
}

// Exit 0 is "the same rows drawn, the DOM clean at every step", 3 is "it moved or a hole was found". A one-arm run
// reports its steps and exits on the holes alone: there is nothing to compare it against.
const movedSet = bothArms && (!result.compare.sameDrawn || result.compare.minOverlap < 0.9);
const broken = result.errors.length || !result.compare.steps || movedSet || !result.compare.clean;
process.exitCode = broken ? 3 : 0;
