#!/usr/bin/env node
// MEASURE: how often a frame reads the board's scroll band, and what a frame costs on a board with many projects open.
//
//   node tools/measure-band-read.mjs                       # 12 projects, both arms, 4 rounds ABBA
//   node tools/measure-band-read.mjs --projects 20 --rows 8 --frames 12 --json out.json
//   node tools/measure-band-read.mjs --arm after --rounds 2   # one arm, for a quick look
//
// WHY. Queue row 1357, from row 1342's worker: the windowed plan read `window.scrollY`/`window.innerHeight` once per
// project TABLE, so a board with many projects open paid that read N times in a frame whose band was identical for all
// of them. Each of those properties is a layout read: after the previous table's rows are written the document is
// dirty and the read is what flushes it, so the duplicate is a duplicate flush. This harness is the instrument and the
// before/after pair: it counts the reads per frame on the real page and times the same frame on both builds.
//
// WHAT IT MEASURES, per arm, on ONE server, ONE fixture and ONE browser:
//
//   scroll frame   a 240 px scroll, then the sweep frame the scroll listener asked for. The frame is identified by the
//                  rAF callback that ran at least one applyRowWindow, and its duration is that callback's own. Counts
//                  beside it: band reads, plan calls, getBoundingClientRect calls, and tables the frame really
//                  reconciled (an applyRowWindow that answered true).
//   repaint        the page's own renderAll(), which is what a snapshot landing runs: one frame that repaints every
//                  project's table. Timed around the call; the same counts.
//
// THE ARMS are the base commit's three client files against this tree's, served over the SAME panel by request
// routing, so nothing but the files under test differs (the '--serve' trick the console probes use, applied to three
// paths). Both arms are fulfilled from files on disk and BOTH carry an `__armBand` marker that the harness reads back
// out of the page - a mis-routed arm is a loud failure, not a plausible table.
//
// The fixture is real: N git projects, each with R linked worktrees, discovered and drawn by the panel's own scan.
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

const PROJECTS = Number(opt("--projects", 12));
const ROWS = Number(opt("--rows", 8));
const FRAMES = Number(opt("--frames", 10));
const ROUNDS = Number(opt("--rounds", 4));
const BASE = opt("--base", "origin/main");
const WORKDIR = path.resolve(opt("--workdir", path.join(process.env.TEMP || "/tmp", "wag-band-read")));
const JSON_OUT = opt("--json", "");
const KEEP = flag("--keep");
const ONLY = opt("--arm", "");
const VIEWPORT = { width: Number(opt("--width", 1440)), height: Number(opt("--height", 900)) };

// The three client files this row changes. A CHANGED FILE THAT IS NOT LISTED HERE IS AN ARM THAT MEASURES NOTHING, so
// the list is asserted against the branch's diff below rather than trusted.
const CLIENT_FILES = ["public/board/row-window.js", "public/board/row-order.js", "public/board/anchor.js", "public/app.js"];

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

// ---- the two arms' bytes -----------------------------------------------------------------------------------------
// The base arm is an export of the base commit's three files, written under --workdir so every round serves the same
// bytes. The branch arm is this tree's own file. Both get a marker that names the arm, which the page reads back.
function armFiles(name) {
  const dir = path.join(WORKDIR, "arms", name);
  mkdirSync(dir, { recursive: true });
  const files = [];
  for (const rel of CLIENT_FILES) {
    const body = name === "base" ? gitOut(["show", `${BASE}:${rel}`]) : readFileSync(path.join(ROOT, rel), "utf8");
    if (!body) throw new Error(`${name}: ${rel} is empty - the arm would migrate silently to the other build`);
    const marker = `\n;window.__armBand=(window.__armBand||[]).concat([${JSON.stringify(`${name}:${rel}`)}]);\n`;
    const file = path.join(dir, path.basename(rel));
    writeFileSync(file, body + marker, "utf8");
    files.push({ rel, file, bytes: Buffer.byteLength(body) });
  }
  return { name, dir, files };
}

// ---- the fixture: real repositories, real linked worktrees ------------------------------------------------------
// The board enumerates projects and rows with git, so a fabricated list would measure a different program. N projects
// with R worktrees each is the "many projects open" the row is about; built once under --workdir and reused.
async function buildFixture(root, projects, rows) {
  const repos = path.join(root, "repos");
  const marker = path.join(root, "fixture.json");
  if (existsSync(marker)) {
    try {
      const saved = JSON.parse(readFileSync(marker, "utf8"));
      if (saved.projects === projects && saved.rows === rows && existsSync(saved.repos)) return { repos, repo: saved.repo, built: false };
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
    for (let w = 1; w <= rows; w += 1) git(repo, ["worktree", "add", "-q", "-b", `wt-${w}`, path.join(repo, ".worktrees", `w${w}`), "HEAD"]);
    first = first || repo;
  }
  writeFileSync(marker, JSON.stringify({ projects, rows, repos, repo: first, builtAt: new Date().toISOString() }));
  return { repos, repo: first, built: true, buildMs: Date.now() - started };
}

// ---- the page instrument, installed before any page script ------------------------------------------------------
// The frame recorder is an init script because the sweep asks for its frame through `requestAnimationFrame` and the
// only way to time THAT callback is to wrap the request. `getBoundingClientRect` is counted here too: the plan's
// geometry read is the other per-table read in the same frame, and the report has to be able to say whether the band
// read or the geometry read is what the frame pays for.
function pageInstrument() {
  const W = window;
  if (W.__wag) return;
  W.__wag = {
    band: { calls: 0, ms: 0 },
    plan: { calls: 0, ms: 0 },
    scrollReads: 0,
    planScrollReads: 0,
    gbcr: 0,
    apply: 0,
    reconciled: 0,
    inPlan: 0,
    frames: [],
    current: null,
  };
  // THE READ ITSELF IS COUNTED, not the function that makes it: `window.scrollY` becomes an own accessor that counts
  // every read and delegates to the browser's own getter. Counting the band FUNCTION would miss a read taken some
  // other way (V8 binds a top-level function declaration in its own script to a slot, so replacing the property does
  // not always redirect the page's internal call), and the plan's scroll position is read for its table's offset as
  // well as for the band. `planScrollReads` is the reads taken while a rowWindowPlan call is on the stack.
  const own = Object.getOwnPropertyDescriptor(W, "scrollY");
  const from = own && typeof own.get === "function" ? own : Object.getOwnPropertyDescriptor(Window.prototype, "scrollY");
  try {
    Object.defineProperty(W, "scrollY", {
      configurable: true,
      get() {
        W.__wag.scrollReads += 1;
        if (W.__wag.inPlan) W.__wag.planScrollReads += 1;
        if (W.__wag.current) W.__wag.current.scrollReads += 1;
        return from && typeof from.get === "function" ? from.get.call(W) : 0;
      },
      set(v) {
        if (from && typeof from.set === "function") from.set.call(W, v);
        else W.scrollTo(0, Number(v) || 0);
      },
    });
  } catch (err) {
    W.__wag.scrollYError = String((err && err.message) || err);
  }
  const realRaf = W.requestAnimationFrame.bind(W);
  W.requestAnimationFrame = function (fn) {
    return realRaf(function (ts) {
      const rec = { ms: 0, band: 0, plan: 0, scrollReads: 0, gbcr: 0, reconciled: 0 };
      W.__wag.current = rec;
      const t0 = performance.now();
      try {
        return fn(ts);
      } finally {
        rec.ms = performance.now() - t0;
        W.__wag.current = null;
        if (rec.reconciled > 0 && W.__wag.frames.length < 5000) W.__wag.frames.push(rec);
      }
    });
  };
  const realBox = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    W.__wag.gbcr += 1;
    if (W.__wag.current) W.__wag.current.gbcr += 1;
    return realBox.apply(this, arguments);
  };
}

// The shipped functions, wrapped AFTER the page is up. A classic script's top-level `function` is a window property
// and its internal callers resolve through the global object, so these wrappers see the page's own calls (the scroll
// accessor above is what the counts are judged on, because it cannot be bound around).
function wrapPageFns() {
  const W = window;
  const timed = (name, bucket) => {
    const real = W[name];
    if (typeof real !== "function") return false;
    W[name] = function () {
      const t0 = performance.now();
      const out = real.apply(this, arguments);
      const ms = performance.now() - t0;
      W.__wag[bucket].calls += 1;
      W.__wag[bucket].ms += ms;
      if (W.__wag.current) W.__wag.current[bucket] += 1;
      return out;
    };
    return true;
  };
  const ok = { band: timed("rowWindowBand", "band"), plan: timed("rowWindowPlan", "plan") };
  // The plan's own reads are attributed by a stack flag, so they are counted even if the wrapper above is bypassed.
  const planReal = W.rowWindowPlan;
  if (typeof planReal === "function") {
    W.rowWindowPlan = function () {
      W.__wag.inPlan += 1;
      try {
        return planReal.apply(this, arguments);
      } finally {
        W.__wag.inPlan -= 1;
      }
    };
  }
  const realApply = W.applyRowWindow;
  if (typeof realApply === "function") {
    W.applyRowWindow = function () {
      W.__wag.apply += 1;
      const out = realApply.apply(this, arguments);
      if (out) {
        W.__wag.reconciled += 1;
        if (W.__wag.current) W.__wag.current.reconciled += 1;
      }
      return out;
    };
    ok.apply = true;
  }
  return ok;
}

// ---- main -------------------------------------------------------------------------------------------------------
const fixture = await buildFixture(path.join(WORKDIR, "fixture"), PROJECTS, ROWS);
console.log(
  fixture.built
    ? `fixture: ${PROJECTS} projects x ${ROWS} worktrees built in ${Math.round(fixture.buildMs / 1000)} s`
    : `fixture: ${PROJECTS} projects x ${ROWS} worktrees, reused`,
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
  base: { ref: BASE, sha: baseSha },
  fixture: { projects: PROJECTS, worktreesPerProject: ROWS },
  viewport: VIEWPORT,
  changedFiles: changed,
  arms: {},
  errors: [],
};
console.log(`panel: ${panel.base}  branch ${head}  base ${BASE} ${baseSha}  version ${version}`);
console.log(`diff vs ${BASE}: ${changed.length} file(s)`);

const order = ONLY ? [ONLY] : ["after", "before", "before", "after"].slice(0, Math.max(2, ROUNDS));
result.order = order;

const loadArm = async (page, arm) => {
  for (const { rel, file } of arm.files) {
    const name = path.basename(rel);
    const pattern = new RegExp(`/${name.replace(/\./g, "\\.")}(\\?|$)`);
    const body = readFileSync(file, "utf8");
    await page.route(pattern, (route) => route.fulfill({ status: 200, contentType: "application/javascript", body }));
  }
  for (const p of ["**/api/agents/reply", "**/api/assistant/say", "**/api/jobs/steer", "**/api/held-replies", "**/api/agents"]) {
    await page.route(p, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by measure-band-read" }) }));
  }
  await page.addInitScript(pageInstrument);
  await page.goto(panel.base + "/", { waitUntil: "domcontentloaded", timeout: 120_000 });
  // THE STORE, not the markup: the boot pass walks every repo and every worktree with git, and a page that has begun
  // drawing is not a page that has finished scanning (a first run sampled 18 of 108 rows and measured a board the
  // reader never sees). One row per worktree plus the project's own row.
  const wantRows = PROJECTS * (ROWS + 1);
  const waitedAt = Date.now();
  await page.waitForFunction((want) => (typeof state !== "undefined" ? state.rows.size >= want : false), wantRows, { timeout: 420_000 });
  const waitedMs = Date.now() - waitedAt;
  // Open EVERY project section: the row is about a board with many projects open, and only an open section runs the
  // windowed plan at all.
  await page.evaluate(() => {
    for (const name of state.projects.keys()) if (typeof toggleProject === "function" && !state.expandedProjects.has(name)) toggleProject(name);
  });
  await page.waitForFunction(
    (want) => document.querySelectorAll("#projects tr.row").length >= Math.min(4, want),
    PROJECTS,
    { timeout: 120_000 },
  );
  await page.waitForTimeout(1500);
  const served = await page.evaluate(() => {
    const marker = window.__armBand || [];
    return { marker, tables: document.querySelectorAll("#projects tbody[data-tbody]").length, drawn: document.querySelectorAll("tr.row").length };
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
    window.__wagReset = () => {
      __wag.band = { calls: 0, ms: 0 };
      __wag.plan = { calls: 0, ms: 0 };
      __wag.scrollReads = 0;
      __wag.planScrollReads = 0;
      __wag.gbcr = 0;
      __wag.apply = 0;
      __wag.reconciled = 0;
      __wag.frames = [];
    };
    window.__wagRead = () => ({
      band: __wag.band.calls,
      bandMs: __wag.band.ms,
      plan: __wag.plan.calls,
      planMs: __wag.plan.ms,
      scrollReads: __wag.scrollReads,
      planScrollReads: __wag.planScrollReads,
      gbcr: __wag.gbcr,
      apply: __wag.apply,
      reconciled: __wag.reconciled,
      scrollYError: __wag.scrollYError || null,
      frames: __wag.frames.map((f) => ({ ms: f.ms, band: f.band, plan: f.plan, scrollReads: f.scrollReads, gbcr: f.gbcr })),
    });
  });
  return { served, wrapped, waitedMs };
};

const sampleScroll = (page) =>
  page.evaluate(async () => {
    __wagReset();
    const top = (Number(window.scrollY) || 0) > 400 ? -240 : 240;
    const t0 = performance.now();
    window.scrollBy(0, top);
    // Two frames: the page's sweep is queued by the scroll listener, and the second proves the first settled.
    await new Promise((r) => requestAnimationFrame(() => r()));
    await new Promise((r) => requestAnimationFrame(() => r()));
    const ms = performance.now() - t0;
    const read = __wagRead();
    const sweep = read.frames.reduce((best, f) => (f.ms > (best ? best.ms : -1) ? f : best), null);
    return {
      wallMs: ms,
      band: read.band,
      bandMs: read.bandMs,
      plan: read.plan,
      planMs: read.planMs,
      scrollReads: read.scrollReads,
      planScrollReads: read.planScrollReads,
      gbcr: read.gbcr,
      apply: read.apply,
      reconciled: read.reconciled,
      frameMs: sweep ? sweep.ms : null,
      frameScrollReads: sweep ? sweep.scrollReads : null,
      frames: read.frames.length,
    };
  });

const sampleRepaint = (page) =>
  page.evaluate(() => {
    __wagReset();
    const t0 = performance.now();
    renderAll();
    const ms = performance.now() - t0;
    const read = __wagRead();
    return {
      wallMs: ms,
      band: read.band,
      bandMs: read.bandMs,
      plan: read.plan,
      planMs: read.planMs,
      scrollReads: read.scrollReads,
      planScrollReads: read.planScrollReads,
      gbcr: read.gbcr,
      apply: read.apply,
      reconciled: read.reconciled,
    };
  });

// ---- what a read costs at all -----------------------------------------------------------------------------------
// The counts say how MANY reads a frame takes; this says what ONE costs, because the two reads in a plan are not
// equally expensive. Each iteration writes one style (which is what leaves the document dirty after a table's rows
// are rebuilt) and then reads: `window.scrollY` for the band, `getBoundingClientRect` for the table's offset. If the
// scroll read answers without laying out and the rect read cannot, then a per-table band read was cheap waste while a
// per-table geometry read is the frame's real cost - which is the verdict this row has to report either way.
const readCost = (page) =>
  page.evaluate(() => {
    const box = document.querySelector("#projects section.project") || document.body;
    let flip = 0;
    const dirty = () => {
      flip = 1 - flip;
      box.style.paddingTop = flip ? "1px" : "0px";
    };
    const perRead = (fn, n) => {
      // One warm-up pass, so the first iteration's compile and style work is not the number.
      for (let i = 0; i < 5; i += 1) {
        dirty();
        fn();
      }
      const t0 = performance.now();
      for (let i = 0; i < n; i += 1) {
        dirty();
        fn();
      }
      return (performance.now() - t0) / n;
    };
    const n = 40;
    return {
      samples: n,
      scrollYPerReadMs: perRead(() => window.scrollY, n),
      rectPerReadMs: perRead(() => box.getBoundingClientRect(), n),
      table: box.dataset.project || null,
      docHeight: document.documentElement.scrollHeight,
    };
  });

try {
  for (const armName of order) {
    const arm = arms[armName];
    result.arms[armName] = result.arms[armName] || { rounds: [], scroll: [], repaint: [] };
    const round = { at: new Date().toISOString(), served: null, page: null, scroll: [], repaint: [], errors: [] };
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
          nodes: document.getElementsByTagName("*").length,
          docHeight: document.documentElement.scrollHeight,
          visibility: document.visibilityState,
        }));
        for (let i = 0; i < FRAMES; i += 1) {
          round.scroll.push(await sampleScroll(page));
          await page.waitForTimeout(120);
        }
        for (let i = 0; i < FRAMES; i += 1) {
          round.repaint.push(await sampleRepaint(page));
          await page.waitForTimeout(120);
        }
        round.errors = [...pageErrors, ...consoleErrors].slice(0, 20);
        if (round.errors.length) console.log(`  ${armName}: ${round.errors.length} page error(s): ${round.errors[0]}`);
        // Last in the round: it leaves a padding on one section, so it must not precede a measurement.
        round.readCost = await readCost(page);
      },
      { viewport: VIEWPORT },
    );
    result.arms[armName].rounds.push(round);
    result.arms[armName].scroll.push(...round.scroll);
    result.arms[armName].repaint.push(...round.repaint);
    const s = round.scroll;
    const p = round.repaint;
    console.log(
      `${armName.padEnd(6)} scan-wait ${Math.round((round.waitedMs || 0) / 1000)}s tables ${round.page.tables} rows ${round.page.rows} drawn ${round.page.drawnRows} doc ${round.page.docHeight}px  ` +
        `scroll: band/frame ${summary(s.map((x) => x.band)).p50} frame ${summary(s.map((x) => x.frameMs)).p50} ms  ` +
        `repaint: band ${summary(p.map((x) => x.band)).p50} frame ${summary(p.map((x) => x.wallMs)).p50} ms`,
    );
  }
} finally {
  await panel.stop();
}

// ---- the table ---------------------------------------------------------------------------------------------------
const block = (armName) => {
  const a = result.arms[armName];
  if (!a) return null;
  const s = a.scroll.filter((x) => Number.isFinite(x.frameMs));
  const p = a.repaint;
  return {
    rounds: a.rounds.length,
    projects: a.rounds[0]?.page?.tables || null,
    rows: a.rounds[0]?.page?.rows || null,
    drawnRows: a.rounds[0]?.page?.drawnRows || null,
    docHeight: a.rounds[0]?.page?.docHeight || null,
    scroll: {
      frames: s.length,
      bandCallsPerFrame: summary(s.map((x) => x.band)),
      scrollReadsInFrame: summary(s.map((x) => x.frameScrollReads)),
      planScrollReadsPerFrame: summary(s.map((x) => x.planScrollReads)),
      bandMsPerFrame: summary(s.map((x) => x.bandMs)),
      planCallsPerFrame: summary(s.map((x) => x.plan)),
      gbcrPerFrame: summary(s.map((x) => x.gbcr)),
      reconciledTablesPerFrame: summary(s.map((x) => x.reconciled)),
      frameMs: summary(s.map((x) => x.frameMs)),
    },
    repaint: {
      frames: p.length,
      bandCallsPerFrame: summary(p.map((x) => x.band)),
      scrollReadsPerFrame: summary(p.map((x) => x.scrollReads)),
      planScrollReadsPerFrame: summary(p.map((x) => x.planScrollReads)),
      bandMsPerFrame: summary(p.map((x) => x.bandMs)),
      planCallsPerFrame: summary(p.map((x) => x.plan)),
      gbcrPerFrame: summary(p.map((x) => x.gbcr)),
      frameMs: summary(p.map((x) => x.wallMs)),
    },
    raw: a.rounds.map((r) => ({
      served: r.served,
      page: r.page,
      scrollFrameMs: r.scroll.map((x) => r2(x.frameMs)),
      scrollBand: r.scroll.map((x) => x.band),
      scrollReads: r.scroll.map((x) => x.frameScrollReads),
      scrollPlanReads: r.scroll.map((x) => x.planScrollReads),
      scrollGbcr: r.scroll.map((x) => x.gbcr),
      repaintMs: r.repaint.map((x) => r2(x.wallMs)),
      repaintBand: r.repaint.map((x) => x.band),
      repaintScrollReads: r.repaint.map((x) => x.scrollReads),
      repaintPlanReads: r.repaint.map((x) => x.planScrollReads),
    })),
  };
};
result.summary = { before: block("before"), after: block("after") };

// The per-read cost is the platform's, not either build's: every round measured it, so the table quotes the spread.
const costs = Object.values(result.arms).flatMap((a) => a.rounds.map((r) => r.readCost).filter(Boolean));
if (costs.length) {
  result.readCost = {
    samples: costs[0].samples,
    scrollYPerReadMs: summary(costs.map((c) => c.scrollYPerReadMs)),
    rectPerReadMs: summary(costs.map((c) => c.rectPerReadMs)),
    docHeight: costs[0].docHeight,
    table: costs[0].table,
  };
  console.log(
    `\nA READ AFTER A WRITE (${costs[0].samples} samples each, ${costs.length} rounds, doc ${costs[0].docHeight} px):` +
      ` window.scrollY ${summary(costs.map((c) => c.scrollYPerReadMs)).p50} ms, getBoundingClientRect ${summary(costs.map((c) => c.rectPerReadMs)).p50} ms`,
  );
}

console.log("");
console.log("PER FRAME (median over every sampled frame in every round)");
for (const armName of ["before", "after"]) {
  const b = result.summary[armName];
  if (!b) continue;
  console.log(
    `  ${armName.padEnd(6)} scroll: band ${b.scroll.bandCallsPerFrame.p50}/frame, scrollY reads ${b.scroll.scrollReadsInFrame.p50} (in plan ${b.scroll.planScrollReadsPerFrame.p50}), gbcr ${b.scroll.gbcrPerFrame.p50}, frame ${b.scroll.frameMs.p50} ms` +
      `  |  repaint: band ${b.repaint.bandCallsPerFrame.p50}/frame, scrollY reads ${b.repaint.scrollReadsPerFrame.p50} (in plan ${b.repaint.planScrollReadsPerFrame.p50}), gbcr ${b.repaint.gbcrPerFrame.p50}, frame ${b.repaint.frameMs.p50} ms`,
  );
}

if (JSON_OUT) {
  mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true });
  writeFileSync(path.resolve(JSON_OUT), JSON.stringify(result, null, 2), "utf8");
  console.log(`\njson: ${path.resolve(JSON_OUT)}`);
}
