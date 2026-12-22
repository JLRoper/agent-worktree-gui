#!/usr/bin/env node
// MEASURE: the fit's layout reads per repaint, before and after one read pass (queue row 1425).
//
//   node tools/measure-fit-pass.mjs                          # both arms, 132 projects, 4 rounds ABBA
//   node tools/measure-fit-pass.mjs --projects 24 --rows 3   # a smaller board, for a quick look
//   node tools/measure-fit-pass.mjs --arm after --rounds 2   # one arm
//   node tools/measure-fit-pass.mjs --json out.json --keep
//   node tools/measure-fit-pass.mjs --boot-ms 1200000        # pin the boot wait on a host with other numbers
//
// THE BOOT WAIT IS MEASURED (row 1442). A cold boot of the 132-project / 724-row board took 674 s on this host (132
// projects at 254 s, every row at 674 s), against a 420 s constant that killed the arm before it sampled anything. The
// wait is now the two measured rates for this board's shape times 1.6 headroom (about 1,078 s at the wide defaults),
// and --boot-ms pins it. The panel is shared by every arm, so only the first boot is cold: the rest read its snapshot
// cache, which is the "warm sandbox reused between arms" the row asks for. A boot that STILL times out prints how many
// projects and rows it reached and writes that into the JSON, instead of dying with one timeout line.
//
// WHY. Row 1398's worker named what its landing left behind: `fitTarget` and `applyStickOffset` were 322.8 + 341.7 ms
// of layout reads on one 691 row board with 132 projects open, and they read one table at a time rather than one pass
// per repaint. Each of those reads happens with the previous table's widths already written, so each one flushes the
// layout: the cost is a flush a table, not a measurement a table. This harness is the instrument for the fix - it
// counts the layout reads a repaint takes and times the same repaint on both builds, and then proves from the DOM that
// the drawn set and the header geometry did not move.
//
// WHAT IT MEASURES, per arm, on ONE server, ONE fixture and ONE browser:
//
//   repaint   the page's own renderAll(), which is what a snapshot landing runs: one frame that repaints every
//             project's table. Counted beside it: getBoundingClientRect calls, clientWidth reads, getComputedStyle
//             calls and window.scrollY reads - every one of them a layout read - and the fits themselves.
//   attribution  one more repaint with a stack captured per read, split into the reads taken inside `fitTarget` and
//             the ones inside the two stick functions, so "the fit's own reads" is a number and not a subtraction.
//   the steps SEVEN steps per arm, the drawn set read from the DOM at each: top, middle and bottom of the long list; a
//             resize both ways; a scroll written in the same frame as a scan-shaped write; and one settle step after
//             that collision. Each step also records every table's header geometry - --thead-stick-top, --head1-h,
//             --proj-head-h, is-scroll and the planned column widths - because the pass moved WHEN those are read and
//             must not have moved what they say.
//
// THE ARMS are the merge base's client files against this tree's, served over the SAME panel by request routing, so
// nothing but the files under test differs. Both arms carry an `__armFit` marker the harness reads back out of the
// page: a mis-routed arm is a loud failure, not a plausible table.
//
// The fixture is real: N git projects, each with R linked worktrees, and the FIRST project carrying a long list of its
// own - a board with many projects open (the fit's per-table work) and one long list to step through (the drawn set).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const flag = (name) => argv.includes(name);

const PROJECTS = Number(opt("--projects", 132)); // the row's board: 132 projects open
const ROWS = Number(opt("--rows", 4)); // worktrees per project
const LONG = Number(opt("--long", 68)); // the first project's own list: the long one the steps walk
const FRAMES = Number(opt("--frames", 6));
const ROUNDS = Number(opt("--rounds", 4));
// THE BASE ARM IS THE BRANCH'S MERGE BASE, not whatever main is at the time of the run: main moves under a branch,
// and a base arm taken from a newer main would measure other lanes' work beside this one. --base pins it.
const BASE_OPT = opt("--base", "");
const WORKDIR = path.resolve(opt("--workdir", path.join(process.env.TEMP || "/tmp", "wag-fit-pass")));
const JSON_OUT = opt("--json", "");
const KEEP = flag("--keep");
const ONLY = opt("--arm", "");
const VIEWPORT = { width: Number(opt("--width", 1440)), height: Number(opt("--height", 900)) };
const NARROW = { width: Number(opt("--narrow", 1100)), height: VIEWPORT.height };
// THE BOOT WAIT IS DERIVED FROM A MEASUREMENT, not pinned at a constant: a cold boot of this harness's own 132-project
// board reached 132 projects at 254 s and all 724 rows at 674 s on this host (queue row 1442, measured on the same
// sandbox with the same fixture). The 420 s constant this replaced was 1.6x too short, so the wide arm died in its own
// wait on every run and published nothing. The two rates below carry that measurement; the wait is their sum times
// 1.6, with the old constant as a floor for a small board. --boot-ms pins an absolute wait for a host whose numbers
// differ, and the panel is shared by every arm, so only the FIRST boot is cold: the rest read its snapshot cache.
const BOOT_MS_OPT = Number(opt("--boot-ms", 0));
const BOOT_S_PER_PROJECT = 254 / 132; // discovery: 254 s for 132 projects
const BOOT_S_PER_ROW = (674 - 254) / 724; // row scan: the other 420 s for 724 rows
const BOOT_HEADROOM = 1.6;
const BOOT_FLOOR_MS = 420_000;

// The client files this row changes. A CHANGED FILE THAT IS NOT LISTED HERE IS AN ARM THAT MEASURES NOTHING, so the
// list is asserted against the branch's diff below rather than trusted.
const CLIENT_FILES = ["public/app.js", "public/board/columns.js"];
// The functions whose reads the attribution counts. The base arm has no stickReadings (it is this row's split of
// applyStickOffset), so both names are asked and whichever is absent counts 0.
const FIT_FNS = ["fitTarget", "stickReadings", "applyStickOffset"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const r1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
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

// The base arm's commit, resolved once: the pinned --base, else this branch's merge base with main.
const BASE = BASE_OPT || gitOut(["merge-base", "HEAD", "main"]);
const BASE_REF = BASE_OPT ? BASE_OPT : `${BASE} (the merge base of HEAD and main)`;

// ---- the two arms' bytes -----------------------------------------------------------------------------------------
// The base arm is an export of the base commit's files, written under --workdir so every round serves the same bytes.
// The branch arm is this tree's own file. Both get a marker that names the arm, which the page reads back.
function armFiles(name) {
  const dir = path.join(WORKDIR, "arms", name);
  mkdirSync(dir, { recursive: true });
  const files = [];
  for (const rel of CLIENT_FILES) {
    const body = name === "base" ? gitOut(["show", `${BASE}:${rel}`]) : readFileSync(path.join(ROOT, rel), "utf8");
    if (!body) throw new Error(`${name}: ${rel} is empty - the arm would migrate silently to the other build`);
    const marker = `\n;window.__armFit=(window.__armFit||[]).concat([${JSON.stringify(`${name}:${rel}`)}]);\n`;
    const file = path.join(dir, path.basename(rel));
    writeFileSync(file, body + marker, "utf8");
    files.push({ rel, file, bytes: Buffer.byteLength(body) });
  }
  return { name, dir, files };
}

// ---- the fixture: real repositories, real linked worktrees ------------------------------------------------------
// The board enumerates projects and rows with git, so a fabricated list would measure a different program. The first
// project carries the long list; every other one carries ROWS, which is the "many projects open" the fit pays for.
async function buildFixture(root, projects, rows, long) {
  const repos = path.join(root, "repos");
  const marker = path.join(root, "fixture.json");
  if (existsSync(marker)) {
    try {
      const saved = JSON.parse(readFileSync(marker, "utf8"));
      if (saved.projects === projects && saved.rows === rows && saved.long === long && existsSync(saved.repos)) {
        return { repos, repo: saved.repo, built: false };
      }
    } catch {
      /* rebuild */
    }
  }
  if (existsSync(root)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  mkdirSync(repos, { recursive: true });
  const started = Date.now();
  let first = null;
  for (let i = 1; i <= projects; i += 1) {
    const repo = path.join(repos, `proj-${String(i).padStart(3, "0")}`);
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    writeFileSync(path.join(repo, "README.md"), `# project ${i}\n`);
    writeFileSync(path.join(repo, ".gitignore"), ".worktrees/\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "first"]);
    const want = i === 1 ? long : rows;
    for (let w = 1; w <= want; w += 1) {
      git(repo, ["worktree", "add", "-q", "-b", `wt-${w}`, path.join(repo, ".worktrees", `w${w}`), "HEAD"]);
    }
    first = first || repo;
  }
  writeFileSync(marker, JSON.stringify({ projects, rows, long, repos, repo: first, builtAt: new Date().toISOString() }));
  return { repos, repo: first, built: true, buildMs: Date.now() - started };
}

// ---- the page instrument, installed before any page script ------------------------------------------------------
// Every layout read this row is about is one of four things, and each is counted where it happens rather than at the
// function that asks for it: a rect, a clientWidth, a computed style, or the scroll position. Counting the FUNCTION
// would miss a read taken any other way, and a classic script's top-level `function` is not reliably the call the
// page's own body makes (V8 may bind it to a slot), which is why the attribution captures a stack instead.
function pageInstrument() {
  const W = window;
  if (W.__fp) return;
  W.__fp = {
    on: false,
    stack: false,
    c: { gbcr: 0, cw: 0, gcs: 0, scrollY: 0 },
    a: { fit: 0, other: 0 },
    calls: { fitTarget: 0, stickReadings: 0, applyStickOffset: 0 },
  };
  const realBox = Element.prototype.getBoundingClientRect;
  const realCw = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth");
  const realGcs = W.getComputedStyle;
  const ownScroll = Object.getOwnPropertyDescriptor(W, "scrollY");
  const fromScroll = ownScroll && typeof ownScroll.get === "function" ? ownScroll : Object.getOwnPropertyDescriptor(Window.prototype, "scrollY");
  const attribute = () => {
    if (!W.__fp.stack || !W.__fp.on) return;
    let stack = "";
    try {
      stack = String(new Error().stack || "");
    } catch {
      stack = "";
    }
    if (/fitTarget|stickReadings|applyStickOffset/.test(stack)) W.__fp.a.fit += 1;
    else W.__fp.a.other += 1;
  };
  Element.prototype.getBoundingClientRect = function () {
    if (W.__fp.on) {
      W.__fp.c.gbcr += 1;
      attribute();
    }
    return realBox.apply(this, arguments);
  };
  if (realCw && typeof realCw.get === "function") {
    Object.defineProperty(Element.prototype, "clientWidth", {
      configurable: true,
      get() {
        if (W.__fp.on) {
          W.__fp.c.cw += 1;
          attribute();
        }
        return realCw.get.call(this);
      },
    });
  }
  W.getComputedStyle = function () {
    if (W.__fp.on) {
      W.__fp.c.gcs += 1;
      attribute();
    }
    return realGcs.apply(this, arguments);
  };
  try {
    Object.defineProperty(W, "scrollY", {
      configurable: true,
      get() {
        if (W.__fp.on) W.__fp.c.scrollY += 1;
        return fromScroll && typeof fromScroll.get === "function" ? fromScroll.get.call(W) : 0;
      },
      set(v) {
        if (fromScroll && typeof fromScroll.set === "function") fromScroll.set.call(W, v);
        else W.scrollTo(0, Number(v) || 0);
      },
    });
  } catch (err) {
    W.__fp.scrollYError = String((err && err.message) || err);
  }
}

// The shipped functions, wrapped AFTER the page is up, so the call counts are the page's own where the binding allows
// it. The attribution above does not depend on this working; these numbers are the cross-check.
function wrapPageFns() {
  const W = window;
  const ok = {};
  // The list is inline: this function is serialised into the page, so it cannot reach a node-side binding.
  for (const name of ["fitTarget", "stickReadings", "applyStickOffset"]) {
    const real = W[name];
    if (typeof real !== "function") {
      ok[name] = false;
      continue;
    }
    W[name] = function () {
      if (W.__fp.on) W.__fp.calls[name] += 1;
      return real.apply(this, arguments);
    };
    ok[name] = true;
  }
  return ok;
}

// ---- main -------------------------------------------------------------------------------------------------------
const fixture = await buildFixture(path.join(WORKDIR, "fixture"), PROJECTS, ROWS, LONG);
console.log(
  fixture.built
    ? `fixture: ${PROJECTS} projects x ${ROWS} worktrees, the first with ${LONG} (${PROJECTS * (ROWS + 1) + (LONG - ROWS)} rows) built in ${Math.round(fixture.buildMs / 1000)} s`
    : `fixture: ${PROJECTS} projects x ${ROWS} worktrees, the first with ${LONG}, reused`,
);

const arms = { before: armFiles("base"), after: armFiles("branch") };
// THE WORKING TREE, not HEAD: this harness runs before the change is committed as often as after, and an arm that
// measures uncommitted bytes has to say so in its own list.
const changed = gitOut(["diff", "--name-only", BASE]).split("\n").filter(Boolean);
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
    // EVERY ROW IS DRAWN: the chart's top N would hold most of the long list back and the table would not be the list
    // the steps walk. Off (0) is also the setting under which the chart still works its split out.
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
const wantRows = PROJECTS * (ROWS + 1) + Math.max(0, LONG - ROWS);
// The wait itself: the measured rates for this board's shape, 1.6x headroom, never below the old 420 s floor.
const bootMeasuredS = PROJECTS * BOOT_S_PER_PROJECT + wantRows * BOOT_S_PER_ROW;
const BOOT_MS = BOOT_MS_OPT > 0 ? BOOT_MS_OPT : Math.max(BOOT_FLOOR_MS, Math.round(bootMeasuredS * BOOT_HEADROOM * 1000));
const BOOT_BASIS =
  BOOT_MS_OPT > 0
    ? `--boot-ms ${BOOT_MS_OPT}`
    : `1.6x the measured cold boot (132 projects at 254 s, 724 rows at 674 s) scaled to ${PROJECTS} projects / ${wantRows} rows = ${Math.round(bootMeasuredS)} s`;
const result = {
  at: new Date().toISOString(),
  version,
  head,
  base: { ref: BASE_REF, sha: baseSha },
  fixture: { projects: PROJECTS, worktrees: ROWS, longProjectWorktrees: LONG, rows: wantRows },
  boot: { waitMs: BOOT_MS, basis: BOOT_BASIS },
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
console.log(`boot wait: ${Math.round(BOOT_MS / 1000)} s (${BOOT_BASIS})`);

const order = ONLY ? Array.from({ length: Math.max(2, ROUNDS) }, () => ONLY) : ["after", "before", "before", "after"].slice(0, Math.max(2, ROUNDS));
result.order = order;

const loadArm = async (page, arm) => {
  for (const { rel, file } of arm.files) {
    const name = path.basename(rel);
    const pattern = new RegExp(`/${name.replace(/\./g, "\\.")}(\\?|$)`);
    const body = readFileSync(file, "utf8");
    await page.route(pattern, (route) => route.fulfill({ status: 200, contentType: "application/javascript", body }));
  }
  for (const p of ["**/api/agents/reply", "**/api/assistant/say", "**/api/jobs/steer", "**/api/agents"]) {
    await page.route(p, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by measure-fit-pass" }) }));
  }
  await page.addInitScript(pageInstrument);
  await page.goto(panel.base + "/", { waitUntil: "domcontentloaded", timeout: 120_000 });
  // THE STORE, not the markup: the boot pass walks every repo and every worktree with git.
  const waitedAt = Date.now();
  try {
    await page.waitForFunction((want) => (typeof state !== "undefined" ? state.rows.size >= want : false), wantRows, { timeout: BOOT_MS });
  } catch (waitErr) {
    // A BOOT THAT STILL TIMES OUT SAYS HOW FAR IT GOT. The first wide run died here with one timeout line and no
    // numbers, and the board's own progress had to be measured a second time, outside the harness, to learn it had
    // reached 200 rows. The read is best effort - a page whose script never loaded answers nulls - and the sentence
    // names the wait, the time spent and the store, so the next run has the one number it needs.
    const got = await page
      .evaluate(() => ({
        projects: typeof state !== "undefined" ? state.projects.size : null,
        rows: typeof state !== "undefined" ? state.rows.size : null,
        drawn: document.querySelectorAll("tr.row").length,
        tables: document.querySelectorAll("#projects tbody[data-tbody]").length,
        ready: document.readyState,
      }))
      .catch(() => null);
    const secs = Math.round((Date.now() - waitedAt) / 1000);
    const where = got
      ? `${got.projects} projects, ${got.rows} of ${wantRows} rows in the store, ${got.drawn} rows drawn in ${got.tables} tables (document ${got.ready})`
      : "the page could not be read at all, so not even the store is known";
    throw new Error(
      `arm ${arm.name} boot wait of ${Math.round(BOOT_MS / 1000)} s expired after ${secs} s with ${where}; ` +
        `the wait is ${BOOT_BASIS} - raise --boot-ms, or reuse a warm sandbox with --keep`,
    );
  }
  const waitedMs = Date.now() - waitedAt;
  await page.evaluate(() => {
    for (const name of state.projects.keys()) if (typeof toggleProject === "function" && !state.expandedProjects.has(name)) toggleProject(name);
  });
  await page.waitForFunction(() => document.querySelectorAll("#projects tr.row").length >= 4, undefined, { timeout: 120_000 });
  await page.waitForTimeout(1500);
  const served = await page.evaluate(() => ({
    marker: window.__armFit || [],
    tables: document.querySelectorAll("#projects tbody[data-tbody]").length,
    drawn: document.querySelectorAll("tr.row").length,
    rows: state.rows.size,
    projects: state.projects.size,
  }));
  const want = arm.files.map((f) => `${arm.name}:${f.rel}`).sort();
  const got = served.marker.map((m) => m.replace(/^base:/, "before:").replace(/^branch:/, "after:")).sort();
  const expected = want.map((m) => m.replace(/^base:/, "before:").replace(/^branch:/, "after:")).sort();
  if (JSON.stringify(got) !== JSON.stringify(expected)) {
    throw new Error(`arm ${arm.name} was not served what it asked for: page carries ${JSON.stringify(served.marker)}`);
  }
  if (!(await page.evaluate(() => document.visibilityState === "visible"))) throw new Error("the page is not visible");
  const wrapped = await page.evaluate(wrapPageFns);
  await page.evaluate(() => {
    window.__fpReset = () => {
      __fp.c = { gbcr: 0, cw: 0, gcs: 0, scrollY: 0 };
      __fp.a = { fit: 0, other: 0 };
      __fp.calls = { fitTarget: 0, stickReadings: 0, applyStickOffset: 0 };
    };
    window.__fpRead = () => ({
      ...__fp.c,
      fit: __fp.a.fit,
      other: __fp.a.other,
      calls: { ...__fp.calls },
      total: __fp.c.gbcr + __fp.c.cw + __fp.c.gcs + __fp.c.scrollY,
      scrollYError: __fp.scrollYError || null,
    });
  });
  return { served, wrapped, waitedMs };
};

// One repaint: the page's own renderAll(), counted from the call's first read to its last write.
const sampleRepaint = (page, { stack = false } = {}) =>
  page.evaluate((s) => {
    __fpReset();
    __fp.stack = s;
    __fp.on = true;
    const t0 = performance.now();
    try {
      renderAll();
    } finally {
      __fp.on = false;
      __fp.stack = false;
    }
    const ms = performance.now() - t0;
    return { ms, ...__fpRead() };
  }, stack);

// One step's drawn set and header geometry, read from the DOM and judged against the page's own window book.
const capture = (page) =>
  page.evaluate(() => {
    // THE LONG LIST IS CHOSEN FROM THE STORE, never from what the DOM happens to hold: a windowed table mounts only the
    // rows its band covers, so "the section with the most rows on screen" is a different project at the top of the page
    // than at the bottom (measured: the first pick returned a 3 row table while the list itself held 15).
    const perProject = new Map();
    for (const r of state.rows.values()) perProject.set(r.project, (perProject.get(r.project) || 0) + 1);
    let project = null;
    let most = 0;
    for (const [name, n] of perProject) if (n > most) { most = n; project = name; }
    const tbody = project ? document.querySelector(`#projects tbody[data-tbody="${CSS.escape(project)}"]`) : null;
    const trs = tbody ? [...tbody.querySelectorAll("tr.row")] : [];
    const domKeys = trs.map((tr) => tr.dataset.key);
    const book = typeof rowWindows !== "undefined" && project ? rowWindows.get(project) : null;
    const drawn = book && Array.isArray(book.drawn) ? book.drawn : null;
    const slice = drawn ? drawn.slice(book.start, book.end) : null;
    const domSet = new Set(domKeys);
    const holes = slice ? slice.filter((k) => !domSet.has(k)) : [];
    const extras = slice ? domKeys.filter((k) => !slice.includes(k)) : [];
    const bandBottom = window.innerHeight;
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, h: r.height };
    };
    const rects = trs.map((tr) => ({ key: tr.dataset.key, ...box(tr) }));
    const inBand = rects.filter((r) => r.bottom > 0 && r.top < bandBottom);
    let maxGap = 0;
    for (let i = 1; i < inBand.length; i += 1) {
      const gap = inBand[i].top - inBand[i - 1].bottom;
      if (gap > maxGap) maxGap = gap;
    }
    const rowH = rects.length ? rects[0].h : 0;
    // THE HEADER GEOMETRY: what the fit WROTE. Same numbers on both arms or the pass moved something it must not have.
    const tables = [...document.querySelectorAll("#projects tbody[data-tbody]")].map((tb) => {
      const table = tb.closest("table");
      const wrap = table ? table.parentElement : null;
      const ths = table && table.tHead && table.tHead.rows[0] ? [...table.tHead.rows[0].cells] : [];
      const sec = tb.closest("section.project");
      return {
        project: tb.getAttribute("data-tbody"),
        stick: table ? table.style.getPropertyValue("--thead-stick-top") : "",
        head1: sec ? sec.style.getPropertyValue("--head1-h") : "",
        head: sec ? sec.style.getPropertyValue("--proj-head-h") : "",
        scroll: wrap ? wrap.classList.contains("is-scroll") : false,
        widths: ths.map((th) => th.style.width).join(","),
      };
    });
    const round1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
    return {
      project,
      domKeys,
      count: domKeys.length,
      drawnTotal: drawn ? drawn.length : null,
      start: book ? book.start : null,
      end: book ? book.end : null,
      sliceCount: slice ? slice.length : null,
      holes,
      extras,
      scrollY: Math.round(window.scrollY),
      innerH: window.innerHeight,
      docH: document.documentElement.scrollHeight,
      rowH: round1(rowH),
      maxGap: round1(maxGap),
      gapRows: rowH ? round1(maxGap / rowH) : null,
      tables: tables.length,
      geometry: tables,
    };
  });

// SEVEN STEPS PER ARM. Three are the long list's own ends, two are a resize each way, one places a scroll in the same
// frame as a scan-shaped write, and one settles the collision. The three position steps aim at the LONG TABLE rather
// than at the document: a board with many projects open puts that table somewhere in the middle, and a step that
// scrolled to the page's own top measured a band the list was not in (drawn 0).
const LONG_KEY = `(() => {
  const per = new Map();
  for (const r of state.rows.values()) per.set(r.project, (per.get(r.project) || 0) + 1);
  let best = null;
  let most = 0;
  for (const [name, n] of per) if (n > most) { most = n; best = name; }
  return best;
})()`;
const longTable = (expr) => `(() => {
  const project = ${LONG_KEY};
  const tbody = project ? document.querySelector('#projects tbody[data-tbody="' + CSS.escape(project) + '"]') : null;
  if (!tbody) return;
  ${expr}
})()`;
const STEPS = [
  { name: "top", node: null, position: true, page: longTable("const top = tbody.getBoundingClientRect().top + window.scrollY; window.scrollTo(0, Math.max(0, top - 8));") },
  { name: "middle", node: null, position: true, page: longTable("const r = tbody.getBoundingClientRect(); window.scrollTo(0, Math.max(0, r.top + window.scrollY + r.height / 2 - window.innerHeight / 2));") },
  { name: "bottom", node: null, position: true, page: () => window.scrollTo(0, document.documentElement.scrollHeight) },
  { name: "resize-narrow", node: "narrow", page: () => {} },
  { name: "resize-wide", node: "wide", page: () => {} },
  {
    name: "scroll-during-scan",
    node: null,
    // A scan-shaped write (the page's own placeRow on three rows) in a rAF, then the scroll written in the same task:
    // the scroll event lands before that frame's callbacks, so the sweep reconciles a table whose document the write
    // has just dirtied.
    page: () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => {
          const keys = [...state.rows.keys()].slice(0, 3);
          for (const k of keys) {
            const row = state.rows.get(k);
            if (row && row.project && typeof placeRow === "function") placeRow(row.project, row, { flash: false });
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
  await page.waitForTimeout(200);
};

// THE LONG TABLE'S SELECTOR, resolved once per arm: the position steps are retried while that table has no mounted
// row, and the retry has to ask the DOM rather than assume the capture found one.
const longSelector = (page) =>
  page.evaluate(() => {
    const per = new Map();
    for (const r of state.rows.values()) per.set(r.project, (per.get(r.project) || 0) + 1);
    let best = null;
    let most = 0;
    for (const [name, n] of per) if (n > most) { most = n; best = name; }
    return best ? `#projects tbody[data-tbody="${CSS.escape(best)}"]` : null;
  });

let failure = null;
try {
  for (const armName of order) {
    const arm = arms[armName];
    result.arms[armName] = result.arms[armName] || { rounds: [], repaint: [], attrib: null, steps: [] };
    const round = { at: new Date().toISOString(), served: null, page: null, repaint: [], steps: [], errors: [] };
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
          docHeight: document.documentElement.scrollHeight,
          visibility: document.visibilityState,
        }));
        // ONE WARM-UP repaint, then the samples: the first repaint after a paint pays a compile no other does.
        await sampleRepaint(page);
        await sleep(120);
        for (let i = 0; i < FRAMES; i += 1) {
          round.repaint.push(await sampleRepaint(page));
          await sleep(120);
        }
        // The attribution: one repaint with a stack per read, split by the functions on it.
        round.attrib = await sampleRepaint(page, { stack: true });
        // The seven steps, each read from the DOM after it has settled. ONE SETTLE FIRST: the board's first paint places
        // 132 sections, and a position step taken before that placement measures a table at 0 and scrolls to the page's
        // top (measured on the after arm at 132 projects, where the windowed table had no row mounted yet).
        const longSel = await longSelector(page);
        await settle(page);
        for (const step of STEPS) {
          if (step.node === "narrow") await page.setViewportSize(NARROW);
          if (step.node === "wide") await page.setViewportSize(VIEWPORT);
          // A POSITION STEP IS RETRIED while the long table has no mounted row: the step aims at that table's own
          // rect, and an unmounted windowed table measures 0, so the first attempt can land on the page's top. The
          // retry re-reads the rect after a settle; capture still reports whatever the DOM holds, so an unreachable
          // step is a recorded 0 with its scroll position, never a hidden one.
          let reach = null;
          for (let attempt = 1; attempt <= (step.position ? 3 : 1); attempt += 1) {
            await page.evaluate(step.page);
            await settle(page);
            reach = await page
              .evaluate((sel) => {
                const tb = sel ? document.querySelector(sel) : null;
                return { y: Math.round(window.scrollY), longRows: tb ? tb.querySelectorAll("tr.row").length : null };
              }, longSel)
              .catch(() => null);
            if (reach) reach.attempt = attempt;
            if (!step.position || (reach && reach.longRows > 0)) break;
          }
          round.steps.push({ name: step.name, reach, viewport: await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight })), ...(await capture(page)) });
        }
        round.errors = [...pageErrors, ...consoleErrors].slice(0, 20);
        if (round.errors.length) console.log(`  ${armName}: ${round.errors.length} page error(s): ${round.errors[0]}`);
      },
      { viewport: VIEWPORT },
    );
    result.arms[armName].rounds.push(round);
    result.arms[armName].repaint.push(...round.repaint);
    if (!result.arms[armName].attrib) result.arms[armName].attrib = round.attrib;
    result.arms[armName].steps.push(...round.steps);
    const rp = round.repaint;
    console.log(
      `${armName.padEnd(6)} tables ${round.page.tables} projects ${round.page.projects} rows ${round.page.rows} drawn ${round.page.drawnRows} doc ${round.page.docHeight}px  ` +
        `boot ${Math.round((round.waitedMs || 0) / 1000)} s  ` +
        `repaint ${summary(rp.map((x) => x.ms)).p50} ms  reads ${summary(rp.map((x) => x.total)).p50} ` +
        `(rect ${summary(rp.map((x) => x.gbcr)).p50}, client ${summary(rp.map((x) => x.cw)).p50}, style ${summary(rp.map((x) => x.gcs)).p50}, scroll ${summary(rp.map((x) => x.scrollY)).p50})  ` +
        `fit reads ${round.attrib.fit} of ${round.attrib.total}  steps ${round.steps.length}`,
    );
  }
} catch (err) {
  // A failed arm still leaves a record: the reason goes into the JSON beside whatever rounds did complete, so a run
  // that never got its numbers says where it stopped instead of exiting with an empty log.
  failure = err;
  result.errors.push(String((err && err.stack) || err));
  console.log(`\nMEASURE FAILED: ${(err && err.message) || err}`);
} finally {
  await panel.stop();
}

// ---- the tables --------------------------------------------------------------------------------------------------
const block = (armName) => {
  const a = result.arms[armName];
  if (!a) return null;
  const rp = a.repaint;
  // A round that died in its boot wait has no attribution and no samples: the block still has to be buildable, because
  // the run's JSON is written on a failure path too and a crash here would hide the boot sentence it just printed.
  const attrib = a.attrib || null;
  return {
    rounds: a.rounds.length,
    rows: a.rounds[0]?.page?.rows || null,
    tables: a.rounds[0]?.page?.tables || null,
    projects: a.rounds[0]?.page?.projects || null,
    docHeight: a.rounds[0]?.page?.docHeight || null,
    repaint: {
      samples: rp.length,
      ms: summary(rp.map((x) => x.ms)),
      reads: summary(rp.map((x) => x.total)),
      rect: summary(rp.map((x) => x.gbcr)),
      clientWidth: summary(rp.map((x) => x.cw)),
      computedStyle: summary(rp.map((x) => x.gcs)),
      scrollY: summary(rp.map((x) => x.scrollY)),
      calls: attrib ? attrib.calls : null,
      scrollYError: attrib ? attrib.scrollYError : null,
    },
    attrib: attrib ? { fitReads: attrib.fit, otherReads: attrib.other, total: attrib.total, calls: attrib.calls } : null,
    // ONE ROUND'S SEVEN STEPS is the proof; a second round of the same seven is the confirmation.
    steps: a.rounds[0]?.steps || [],
    stepsRounds: a.rounds.map((r) => r.steps),
    raw: a.rounds.map((r) => ({
      served: r.served,
      wrapped: r.wrapped,
      page: r.page,
      repaintMs: r.repaint.map((x) => r2(x.ms)),
      reads: r.repaint.map((x) => x.total),
      attrib: r.attrib ? { fit: r.attrib.fit, other: r.attrib.other, total: r.attrib.total, ms: r2(r.attrib.ms) } : null,
    })),
  };
};

result.before = block("before");
result.after = block("after");

// ---- the comparison ---------------------------------------------------------------------------------------------
// The header geometry is compared BY PROJECT, never by position: the board's section order follows each project's
// activity, which drifts between rounds on the same fixture, and a positional compare calls that a moved header.
const geomOf = (step) => (step ? step.geometry : []);
const byProject = (step) => new Map(geomOf(step).map((g) => [g.project, g]));
function compareSteps(before, after) {
  const out = [];
  const names = before.map((s) => s.name);
  for (const name of names) {
    const a = before.find((s) => s.name === name);
    const b = after.find((s) => s.name === name);
    if (!a || !b) {
      out.push({ name, missing: true });
      continue;
    }
    const ga = byProject(a);
    const gb = byProject(b);
    const projects = [...new Set([...ga.keys(), ...gb.keys()])].sort();
    const moved = projects
      .filter((p) => JSON.stringify(ga.get(p) || null) !== JSON.stringify(gb.get(p) || null))
      .map((p) => ({ project: p, before: ga.get(p) || null, after: gb.get(p) || null }));
    // The SLICE is the window's answer and depends on a measured row height, so the two arms are compared on their
    // overlap rather than key for key (the tolerance the drawn-set rows before this one used).
    const sa = new Set(a.slice || []);
    const sb = new Set(b.slice || []);
    const shared = [...sa].filter((k) => sb.has(k)).length;
    const overlap = Math.max(sa.size, sb.size) ? shared / Math.max(sa.size, sb.size) : 1;
    out.push({
      name,
      project: a.project,
      holes: { before: a.holes.length, after: b.holes.length },
      extras: { before: a.extras.length, after: b.extras.length },
      drawn: { before: a.count, after: b.count },
      slice: { before: a.sliceCount, after: b.sliceCount },
      overlap,
      drawnTotal: { before: a.drawnTotal, after: b.drawnTotal },
      gapRows: { before: a.gapRows, after: b.gapRows },
      docH: { before: a.docH, after: b.docH },
      tables: { before: a.tables, after: b.tables },
      geometrySame: moved.length === 0 && ga.size > 0,
      geometryDiff: moved.slice(0, 6),
    });
  }
  return out;
}
if (result.before && result.after) {
  const steps = compareSteps(result.before.steps, result.after.steps);
  const holes = steps.reduce((n, s) => n + (s.holes?.before || 0) + (s.holes?.after || 0), 0);
  const geometrySame = steps.every((s) => s.geometrySame);
  const minOverlap = steps.reduce((n, s) => Math.min(n, s.overlap ?? 1), 1);
  result.compare = {
    steps,
    holes,
    geometrySame,
    minOverlap,
    repaint: { before: result.before.repaint.ms, after: result.after.repaint.ms },
    reads: { before: result.before.repaint.reads, after: result.after.repaint.reads },
    fitReads: { before: result.before.attrib.fitReads, after: result.after.attrib.fitReads },
  };
}

// ---- the print ---------------------------------------------------------------------------------------------------
const line = (label, b, a, unit = "") => `${label.padEnd(34)} ${String(b).padStart(9)} -> ${String(a).padStart(9)}${unit}`;
if (result.before && result.after) {
  console.log("");
  console.log("THE REPAINT (median of the samples, one renderAll each)");
  console.log(line("repaint total (ms)", result.before.repaint.ms.p50, result.after.repaint.ms.p50));
  console.log(line("layout reads", result.before.repaint.reads.p50, result.after.repaint.reads.p50));
  console.log(line("  getBoundingClientRect", result.before.repaint.rect.p50, result.after.repaint.rect.p50));
  console.log(line("  clientWidth", result.before.repaint.clientWidth.p50, result.after.repaint.clientWidth.p50));
  console.log(line("  getComputedStyle", result.before.repaint.computedStyle.p50, result.after.repaint.computedStyle.p50));
  console.log(line("  window.scrollY", result.before.repaint.scrollY.p50, result.after.repaint.scrollY.p50));
  console.log(line("reads inside the fit", result.before.attrib.fitReads, result.after.attrib.fitReads));
  console.log(line("reads elsewhere", result.before.attrib.otherReads, result.after.attrib.otherReads));
  console.log("");
  console.log("THE DRAWN SET AND THE HEADER GEOMETRY, STEP BY STEP (7 steps per arm)");
  for (const s of result.compare.steps) {
    if (!s.drawn) {
      console.log(`  ${String(s.name).padEnd(18)} not reached on one arm - a boot or a step failed before it was read`);
      continue;
    }
    console.log(
      `  ${String(s.name).padEnd(18)} drawn ${String(s.drawn.before).padStart(4)}/${String(s.drawn.after).padStart(4)}  ` +
        `slice ${String(s.slice.before).padStart(3)}/${String(s.slice.after).padStart(3)}  holes ${s.holes.before}/${s.holes.after}  ` +
        `extras ${s.extras.before}/${s.extras.after}  gap ${s.gapRows.before}/${s.gapRows.after} rows  doc ${s.docH.before}/${s.docH.after}px  ` +
        `geometry ${s.geometrySame ? "same" : "MOVED"}`,
    );
    if (!s.geometrySame) console.log(`      ${JSON.stringify(s.geometryDiff)}`);
  }
  console.log(`  holes ${result.compare.holes}, geometry ${result.compare.geometrySame ? "same on every step" : "MOVED on at least one step"}`);
}

if (JSON_OUT) {
  writeFileSync(JSON_OUT, JSON.stringify(result, null, 1), "utf8");
  console.log(`\njson: ${JSON_OUT}`);
}
// Exit 0 is "the same rows drawn and the same geometry at every step". 3 is "a hole or a moved number was found". 1 is
// "an arm did not finish" - the MEASURE FAILED line above says where, and the JSON carries the reason. A one-arm run
// reports its steps and exits on the holes alone: there is nothing to compare it against.
const alone = !(result.before && result.after);
const holes = alone
  ? [...(result[ONLY || "after"]?.steps || [])].reduce((n, s) => n + s.holes.length, 0)
  : result.compare.holes;
const moved = alone ? false : !result.compare.geometrySame;
process.exit(failure ? 1 : holes === 0 && !moved ? 0 : 3);
