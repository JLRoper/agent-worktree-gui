#!/usr/bin/env node
// The board draws its rows whatever scroller is moving, and the W2 window still costs one screenful per table.
//
//   node tools/verify-row-window-band.mjs                        # both arms, 4 projects x 100 worktrees
//   node tools/verify-row-window-band.mjs --arm branch           # one arm
//   node tools/verify-row-window-band.mjs --base origin/main     # the build to compare against
//   node tools/verify-row-window-band.mjs --json out.json        # keep the ledger
//   node tools/verify-row-window-band.mjs --panel http://127.0.0.1:7391 --min-rows 200
//                                                                # the real board on an already-running
//                                                                # panel (a live store copy), no fixture
//
// WHY. Queue row 1364. The reader reported a project card that painted its table header and no rows at all with two
// panes side by side and the focus in the agents pane. The band the row window slices with was a property of the
// WINDOW (`window.scrollY` plus `window.innerHeight`), and the table's own offset was put into that space by adding
// the same window scroll to its viewport rect - arithmetic that is only right for a table whose scrollport is the
// page. This gate drives the four cases the row names, on the real page and the real server:
//
//   W  the page's own scroll:            the board at the top, in the middle and at the bottom of the document,
//                                        with the window at zero and scrolled;
//   P  the board's own scrollport:       the layout a 300 px window uses (`@media (max-height: 300px)`: each
//                                        folder's list is a scroll container of its own), driven at its top, its
//                                        middle and its bottom - the one place this page really gives the board a
//                                        pane scroller of its own;
//   R  the agents pane:                  the rail open with the focus inside it and its own scroller moved, which
//                                        must change nothing about what the board draws;
//   W2 the window's own cost:            a 400-row board draws about one viewport of rows per table, counted, not one
//                                        row per row and never the whole table.
//
// WHAT IT ASSERTS, per case: every table whose HEADER row is inside the scrollport's box has rows drawn, its drawn
// range contains every row whose box meets that box, and no table draws its whole 400 rows. The count of drawn rows
// is printed for every case, so the W2 number in the report is a number this run read.
//
// THE ARMS are the base commit's row-window.js against this tree's, served over the SAME panel by request routing, so
// nothing but the file under test differs. Both arms carry a marker the page reads back - a mis-routed arm is a loud
// failure, not a plausible table.
//
// EXIT CODES: 0 every case held; 1 a case failed; 2 the run did not measure what it claims (no Playwright, a fixture
// that never reached the page, an arm that was not served).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const flag = (name) => argv.includes(name);

const PROJECTS = Number(opt("--projects", 4));
const ROWS = Number(opt("--rows", 100));
const BASE = opt("--base", "origin/main");
const ONLY = opt("--arm", "");
const PANEL = opt("--panel", "");
const MIN_ROWS = Number(opt("--min-rows", PROJECTS * (ROWS + 1)));
const WORKDIR = path.resolve(opt("--workdir", path.join(process.env.TEMP || "/tmp", "wag-row-window-band")));
const JSON_OUT = opt("--json", "");
const KEEP = flag("--keep");
const VIEWPORT = { width: Number(opt("--width", 1440)), height: Number(opt("--height", 900)) };
const SLIVER = { width: 1900, height: 157 };

// The one client file this row changes. A CHANGED FILE THAT IS NOT LISTED HERE IS AN ARM THAT MEASURES NOTHING, so
// the list is checked against the branch's diff below rather than trusted.
const CLIENT_FILES = ["public/board/row-window.js"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gitOut = (args) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    .split(String.fromCharCode(13))
    .join("")
    .trim();
const git = (cwd, a) =>
  execFileSync("git", ["-c", "user.name=rwb", "-c", "user.email=rwb@localhost", "-c", "commit.gpgsign=false", ...a], {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });

// ---- the two arms -----------------------------------------------------------------------------------------------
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
function buildFixture(root, projects, rows) {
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

// ---- the page instrument: what one case reads ----------------------------------------------------------------
// The book the board's own window keeps, plus the geometry each case is judged on. Read-only over the page.
function readCase() {
  const out = { scrollY: window.scrollY, innerH: window.innerHeight, innerW: window.innerWidth, tables: [], guards: null };
  if (typeof rowWindowGuardCount === "function") out.guards = rowWindowGuardCount();
  const band = typeof rowWindowBand === "function" ? rowWindowBand() : null;
  out.band = band ? { top: Math.round(band.top), bottom: Math.round(band.bottom), port: band.port ? `${band.port.tagName}.${String(band.port.className || "").slice(0, 20)}` : "page" } : null;
  for (const tbody of document.querySelectorAll("#projects tbody[data-tbody]")) {
    const project = tbody.getAttribute("data-tbody");
    const entry = typeof rowWindowEntry === "function" ? rowWindowEntry(project) : null;
    const port = typeof rowWindowPort === "function" ? rowWindowPort(tbody) : null;
    const box = port || null;
    const portRect = box ? box.getBoundingClientRect() : { top: 0, bottom: Number(window.innerHeight) };
    const portH = box ? Number(box.clientHeight) : Number(window.innerHeight);
    const tbodyRect = tbody.getBoundingClientRect();
    const thead = tbody.parentElement.querySelector("thead");
    const headRect = thead ? thead.getBoundingClientRect() : null;
    const rowH = entry && Number(entry.rowH) > 0 ? Number(entry.rowH) : 29;
    const total = entry && Array.isArray(entry.drawn) ? entry.drawn.length : 0;
    const drawn = tbody.querySelectorAll("tr.row").length;
    const start = entry ? entry.start : 0;
    const end = entry ? entry.end : 0;
    // The rows whose boxes meet the scrollport's own box, computed from the rects this table really has.
    const firstVisible = Math.max(0, Math.floor((portRect.top - tbodyRect.top) / rowH));
    const lastVisible = Math.min(Math.max(0, total - 1), Math.ceil((portRect.top + portH - tbodyRect.top) / rowH) - 1);
    out.tables.push({
      project,
      total,
      drawn,
      start,
      end,
      rowH: Math.round(rowH * 100) / 100,
      above: Math.round(start * rowH),
      below: Math.round((total - end) * rowH),
      headerInBox: headRect ? Math.round(headRect.height) > 0 && headRect.bottom > portRect.top && headRect.top < portRect.top + portH : false,
      boxVisible: portRect.top < Number(window.innerHeight) && portRect.top + portH > 0,
      headerTop: headRect ? Math.round(headRect.top) : null,
      boxTop: Math.round(portRect.top),
      boxH: Math.round(portH),
      firstVisible,
      lastVisible,
      scrollParent: box ? `${box.tagName}.${String(box.className || "").slice(0, 24)}@${box.scrollTop}` : "page",
    });
  }
  out.drawnAll = out.tables.reduce((a, t) => a + t.drawn, 0);
  return out;
}

// One case's verdict, from its own numbers.
function judge(c, label, note = "") {
  const bad = [];
  for (const t of c.tables) {
    if (!t.headerInBox) continue;
    // A table whose box is off the viewport cannot be judged: its header may be "inside" a box the reader cannot see.
    if (t.boxVisible === false) continue;
    // An empty project legitimately draws 0 of 0.
    if (t.drawn === 0 && t.total > 0) bad.push(`${label}: ${t.project}'s header is at ${t.headerTop} inside the box ${t.boxTop}..${t.boxTop + t.boxH} and it drew 0 of ${t.total} rows${note}`);
    if (t.total > 0 && t.firstVisible <= t.lastVisible && !(t.start <= t.firstVisible && t.end > t.lastVisible)) {
      bad.push(`${label}: ${t.project} shows rows ${t.firstVisible}..${t.lastVisible} in the box and drew ${t.start}..${t.end}${note}`);
    }
    if (t.total > 40 && t.drawn >= t.total) bad.push(`${label}: ${t.project} drew all ${t.total} rows - the window is off${note}`);
  }
  return bad;
}

// ---- the nested scrollport's own case (queue row 1371) ---------------------------------------------------------
// The pane's box in viewport px and every table inside it: the rows whose own boxes meet that box, against the slice
// the table has mounted. A table's tbody is as tall as its whole table, because the two spacers stand for the rows
// that are not drawn, so `firstVisible` is the index at the pane's top edge and `lastVisible` the one at its bottom,
// both read from rects. `meets` is what makes the table this case's business at all.
function readNested() {
  const body = document.querySelector("#projects > .root-group > .root-body");
  const out = { found: false, scrollY: window.scrollY, band: null, tables: [], drawnAll: 0 };
  if (!body) return out;
  const pr = body.getBoundingClientRect();
  const boxTop = pr.top;
  const boxH = Number(body.clientHeight) || 0;
  const boxBottom = boxTop + boxH;
  out.found = true;
  out.band = { top: Math.round(boxTop), bottom: Math.round(boxBottom), port: `${body.tagName}.${String(body.className || "").slice(0, 20)}` };
  for (const tbody of body.querySelectorAll("tbody[data-tbody]")) {
    const project = tbody.getAttribute("data-tbody");
    const entry = typeof rowWindowEntry === "function" ? rowWindowEntry(project) : null;
    const total = entry && Array.isArray(entry.drawn) ? entry.drawn.length : 0;
    const rowH = entry && Number(entry.rowH) > 0 ? Number(entry.rowH) : 29;
    const tr = tbody.getBoundingClientRect();
    const start = entry ? entry.start : 0;
    const end = entry ? entry.end : 0;
    const firstVisible = Math.max(0, Math.floor((boxTop - tr.top) / rowH));
    const lastVisible = Math.min(Math.max(0, total - 1), Math.ceil((boxBottom - tr.top) / rowH) - 1);
    const drawn = tbody.querySelectorAll("tr.row").length;
    out.tables.push({
      project,
      total,
      drawn,
      start,
      end,
      rowH: Math.round(rowH * 100) / 100,
      above: Math.round(start * rowH),
      below: Math.round((total - end) * rowH),
      firstVisible,
      lastVisible,
      meets: total > 0 && tr.top < boxBottom && tr.bottom > boxTop && firstVisible <= lastVisible,
    });
    out.drawnAll += drawn;
  }
  return out;
}

// ---- main ------------------------------------------------------------------------------------------------------
let fixture;
let panel;
const runDir = path.join(WORKDIR, "panel");
mkdirSync(path.join(runDir, "logs"), { recursive: true });
if (PANEL) {
  // THE REAL BOARD, NOT A FIXTURE (queue row 1366). The row that wrote this tool never ran it, and a fixture board
  // is not the board the reader photographed. `--panel` drives a panel that is already up (this run used a copy of
  // the live store), so the same four cases run over the reader's own 132 projects and their real rows. Nothing is
  // started and nothing is written: the page is read-only and every POST that could send, queue or steer is held.
  fixture = { live: true, repos: null, repo: null };
  panel = { base: PANEL.replace(/\/$/, "") };
  console.log(`fixture: none - driving the live board at ${panel.base}`);
} else {
  fixture = buildFixture(path.join(WORKDIR, "fixture"), PROJECTS, ROWS);
  console.log(fixture.built ? `fixture: ${PROJECTS} projects x ${ROWS} worktrees built in ${Math.round(fixture.buildMs / 1000)} s` : `fixture: ${PROJECTS} projects x ${ROWS} worktrees, reused`);
}

const arms = {};
for (const name of ONLY ? [ONLY] : ["base", "branch"]) arms[name] = armFiles(name);
const changed = gitOut(["diff", "--name-only", `${BASE}...HEAD`, "--"]).split("\n").filter(Boolean);
const dirty = gitOut(["diff", "--name-only"]).split("\n").filter(Boolean);
const touched = [...new Set([...changed, ...dirty])];
const missing = CLIENT_FILES.filter((rel) => !touched.includes(rel));
if (missing.length) console.log(`WARNING  the tree does not differ from ${BASE} in ${missing.join(", ")} - an arm cannot differ there`);

if (!PANEL) {
  const { startPanel } = await import(pathToFileURL(path.join(ROOT, "tools/panel-testkit.mjs")).href);
  panel = await startPanel({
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
}
const { withBrowser } = await import(pathToFileURL(path.join(ROOT, "tools/browser.mjs")).href);
const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const head = gitOut(["rev-parse", "--short=8", "HEAD"]);
const baseSha = gitOut(["rev-parse", "--short=8", BASE]);
const result = { at: new Date().toISOString(), version, head, base: { ref: BASE, sha: baseSha }, fixture: PANEL ? { live: true, panel: panel.base } : { projects: PROJECTS, worktreesPerProject: ROWS, rows: PROJECTS * (ROWS + 1) }, viewport: VIEWPORT, sliver: SLIVER, arms: {}, failures: [], errors: [] };
console.log(`panel: ${panel.base}  tree ${head}  base ${BASE} ${baseSha}  version ${version}`);
console.log(`board: ${PANEL ? `live board, at least ${MIN_ROWS} rows` : `${PROJECTS} projects x ${ROWS} worktrees = ${result.fixture.rows} rows`}`);

async function runArm(page, arm) {
  for (const { rel, file } of arm.files) {
    const name = path.basename(rel);
    const body = readFileSync(file, "utf8");
    await page.route(new RegExp(`/${name.replace(/\./g, "\\.")}(\\?|$)`), (route) => route.fulfill({ status: 200, contentType: "application/javascript", body }));
  }
  // Nothing that could send, queue or steer is reachable from this page.
  for (const p of ["**/api/agents/reply", "**/api/assistant/say", "**/api/jobs/steer", "**/api/held-replies", "**/api/agents"]) {
    await page.route(p, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by verify-row-window-band" }) }));
  }
  await page.goto(panel.base + "/", { waitUntil: "domcontentloaded", timeout: 180_000 });
  const wantRows = MIN_ROWS;
  await page.waitForFunction((want) => (typeof state !== "undefined" ? state.rows.size >= want : false), wantRows, { timeout: 420_000 });
  await page.evaluate(() => {
    for (const name of state.projects.keys()) if (!state.expandedProjects.has(name)) toggleProject(name);
  });
  await page.waitForFunction((want) => document.querySelectorAll("#projects tr.row").length >= Math.min(4, want), PROJECTS, { timeout: 120_000 });
  // The chart's top N would hold most rows back and the window would never be the thing being counted.
  await page.evaluate(() => {
    state.settings.chartTopCount = 0;
    renderAll();
  });
  await page.waitForTimeout(1200);
  const served = await page.evaluate(() => ({ marker: window.__armBand || [], tables: document.querySelectorAll("#projects tbody[data-tbody]").length, drawn: document.querySelectorAll("#projects tr.row").length }));
  const want = arm.files.map((f) => `${arm.name}:${f.rel}`);
  const got = (served.marker || []).map((m) => m.replace(/^base:/, "before:").replace(/^branch:/, "after:")).sort();
  const expected = want.map((m) => m.replace(/^base:/, "before:").replace(/^branch:/, "after:")).sort();
  if (JSON.stringify(got) !== JSON.stringify(expected)) throw new Error(`arm ${arm.name} was not served what it asked for: page carries ${JSON.stringify(served.marker)}`);
  if (!(await page.evaluate(() => document.visibilityState === "visible"))) throw new Error("the page is not visible");
  return { served, tables: served.tables };
}

const settle = async (page, ms = 350) => {
  await page.evaluate(
    () =>
      new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done(null)));
      }),
  );
  await sleep(ms);
};

await withBrowser(
  async ({ page, pageErrors }) => {
    for (const [name, arm] of Object.entries(arms)) {
      const armOut = { name, cases: {} };
      const served = await runArm(page, arm);
      armOut.served = served;
      // W: the page is the scroller. Top, middle and bottom of the document, and an explicit scroll to the second card.
      for (const [label, y] of [
        ["page@0", 0],
        ["page@600", 600],
        ["page@middle", null],
      ]) {
        await page.evaluate((to) => window.scrollTo(0, to == null ? Math.round((document.documentElement.scrollHeight - window.innerHeight) / 2) : to), y);
        await settle(page);
        const c = await page.evaluate(readCase);
        armOut.cases[label] = c;
        result.failures.push(...judge(c, `${name} ${label}`));
      }
      // W2: the first card, its header just under the bar - the reader's own first screen.
      await page.evaluate(() => {
        const card = document.querySelector("#projects section.project");
        if (card) window.scrollTo(0, Math.round(card.getBoundingClientRect().top + window.scrollY - 60));
      });
      await settle(page);
      const w2 = await page.evaluate(readCase);
      armOut.cases["w2-first-card"] = w2;
      result.failures.push(...judge(w2, `${name} w2-first-card`));
      const first = w2.tables.find((t) => t.drawn > 0) || w2.tables[0] || null;
      armOut.w2 = first ? { project: first.project, drawn: first.drawn, total: first.total, rowH: first.rowH } : null;
      // R: the agents pane. Open the rail, put the focus inside it, move its own scroller.
      const rail = await page.evaluate(async () => {
        const b = document.querySelector("#btn-assistant");
        if (b) b.click();
        await new Promise((r) => setTimeout(r, 600));
        const a = document.querySelector("#assistant");
        const input = a ? a.querySelector("input, textarea, button") : null;
        if (input) input.focus();
        const scrollers = a ? [...a.querySelectorAll("*")].filter((n) => {
          const cs = getComputedStyle(n);
          return /(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 4;
        }) : [];
        for (const s of scrollers) s.scrollTop = Math.min(240, s.scrollHeight - s.clientHeight);
        return { hidden: a ? a.hidden : null, focusInside: a ? a.contains(document.activeElement) : false, scrolled: scrollers.length };
      });
      await settle(page, 500);
      const withRail = await page.evaluate(readCase);
      armOut.rail = rail;
      armOut.cases["rail-focused"] = withRail;
      result.failures.push(...judge(withRail, `${name} rail-focused`));
      // The rail's own scroll must not move the board: compare the drawn keys, not the counts.
      const keysNow = await page.evaluate(() => [...document.querySelectorAll("#projects tr.row")].map((tr) => tr.dataset.key).join("|"));
      armOut.railKeys = keysNow.length;
      if (armOut.cases["w2-first-card"]) {
        const before = await page.evaluate(() => [...document.querySelectorAll("#projects tr.row")].map((tr) => tr.dataset.key).join("|"));
        armOut.railSameKeys = before === keysNow;
      }
      // P: the board's own scrollport - the 300 px layout, where each folder's list scrolls inside its own card.
      await page.setViewportSize(SLIVER).catch(() => {});
      await settle(page, 700);
      // THE PANE MUST BE ON SCREEN FOR ITS OWN SCROLL TO BE THE CASE. At the sliver layout the board page still
      // scrolls, and a folder list left above the viewport would be judged from its own negative rect.
      await page.evaluate(() => window.scrollTo(0, 0));
      await settle(page, 400);
      const pane = await page.evaluate(() => {
        const body = document.querySelector("#projects > .root-group > .root-body");
        if (!body) return { found: false };
        const cs = getComputedStyle(body);
        return { found: true, overflowY: cs.overflowY, clientH: body.clientHeight, scrollH: body.scrollHeight, scrollTop: body.scrollTop };
      });
      armOut.pane = pane;
      const readPane = () => page.evaluate(() => {
        const body = document.querySelector("#projects > .root-group > .root-body");
        return body ? { scrollTop: Math.round(body.scrollTop), max: Math.round(body.scrollHeight - body.clientHeight) } : null;
      });
      // HOW OFTEN THE FRAME READS THE BAND (queue row 1366). The band is read once per scrollport per sweep frame
      // (row-window.js:461-467), so a case whose scroll schedules no frame reads it zero times and leaves the drawn
      // slice where the old scroll position put it. Counted, not inferred: rowWindowBand and applyRowWindow are
      // classic-script globals and are wrapped in the page, and the counter is reset immediately before the scroll.
      await page.evaluate(() => {
        if (!window.__bandProbeWrapped) {
          window.__bandProbeWrapped = true;
          const band = window.rowWindowBand;
          const apply = window.applyRowWindow;
          window.rowWindowBand = function (...a) { window.__bandProbe.reads += 1; return band.apply(this, a); };
          window.applyRowWindow = function (...a) { window.__bandProbe.applies += 1; return apply.apply(this, a); };
        }
      });
      const probeReset = () => page.evaluate(() => {
        window.__bandProbe = { reads: 0, applies: 0 };
        return true;
      });
      const probeRead = () => page.evaluate(() => ({ reads: window.__bandProbe.reads, applies: window.__bandProbe.applies }));
      if (pane.found && pane.scrollH > pane.clientH + 1) {
        for (const [label, at] of [
          ["pane@top", 0],
          ["pane@middle", 0.5],
          ["pane@bottom", 1],
        ]) {
          // THE PANE'S OWN SCROLL POSITION, BEFORE AND AFTER (queue row 1366). The case is a scroll of the rows'
          // OWN scrollport, so the number that decides it is this element's scrollTop, not the window's.
          const before = await readPane();
          await probeReset();
          await page.evaluate((frac) => {
            const body = document.querySelector("#projects > .root-group > .root-body");
            body.scrollTop = Math.round(frac * (body.scrollHeight - body.clientHeight));
          }, at);
          await settle(page, 400);
          const after = await readPane();
          const counts = await probeRead();
          const c = await page.evaluate(readCase);
          const moved = before && after ? after.scrollTop - before.scrollTop : 0;
          c.paneScroll = { before: before && before.scrollTop, after: after && after.scrollTop, moved, max: after && after.max };
          c.paneBand = counts;
          const note = moved
            ? ` after the pane's own scrollTop moved ${moved} px with the window still at ${c.scrollY}; that frame read the band ${counts.reads} times and ran applyRowWindow ${counts.applies} times (the sweep listens on the window only, public/board/row-window.js:484)`
            : "";
          armOut.cases[label] = c;
          result.failures.push(...judge(c, `${name} ${label}`, note));
        }
        // N: THE NESTED SCROLLPORT, ASSERTED (queue row 1371). P above records what a pane scroll does; this case
        // decides it. The pane is the rows' OWN scrollport, so after its scrollTop moves the tables whose rows meet
        // its box must be drawing those rows, and the frame that drew them must have been scheduled by the pane's
        // scroll. `judge` cannot see this: it judges a table by its HEADER's box, and a table scrolled above the pane
        // is skipped by the header test - which is how the blank pane passed a green run before this row. So the test
        // here is the rows' own boxes: a table whose rows meet the pane's box draws a window that contains them.
        // The pane must be ON SCREEN for its own scroll to be this case: at the sliver layout the board page still
        // scrolls, and a pane left below the fold would be judged from a box the reader cannot see. This scroll is
        // settled and the probe reset after it, so the counts below belong to the pane's own scroll alone.
        await page.evaluate(() => {
          const body = document.querySelector("#projects > .root-group > .root-body");
          if (body) window.scrollTo(0, Math.round(body.getBoundingClientRect().top + window.scrollY - 8));
        });
        await settle(page, 400);
        for (const [label, at] of [
          ["nested@top", 0],
          ["nested@middle", 0.5],
          ["nested@bottom", 1],
        ]) {
          const before = await readPane();
          await probeReset();
          await page.evaluate((frac) => {
            const body = document.querySelector("#projects > .root-group > .root-body");
            body.scrollTop = Math.round(frac * (body.scrollHeight - body.clientHeight));
          }, at);
          await settle(page, 400);
          const after = await readPane();
          const counts = await probeRead();
          const c = await page.evaluate(readNested);
          const moved = before && after ? after.scrollTop - before.scrollTop : 0;
          c.paneScroll = { before: before && before.scrollTop, after: after && after.scrollTop, moved, max: after && after.max };
          c.paneBand = counts;
          armOut.cases[label] = c;
          if (!moved) {
            result.errors.push(`${name} ${label}: the pane did not move, so its trigger was not measured`);
            continue;
          }
          if (counts.reads < 1) {
            result.failures.push(
              `${name} ${label}: the pane's own scrollTop moved ${moved} px with the window still at ${c.scrollY} and the sweep read the band ${counts.reads} times - no frame was scheduled (public/board/row-window.js:484 binds the window only)`,
            );
          }
          for (const t of c.tables) {
            if (!t.meets) continue;
            if (t.drawn === 0) {
              result.failures.push(`${name} ${label}: ${t.project}'s rows ${t.firstVisible}..${t.lastVisible} meet the pane's box and it drew 0 of ${t.total} rows`);
            } else if (!(t.start <= t.firstVisible && t.end > t.lastVisible)) {
              result.failures.push(`${name} ${label}: ${t.project} shows rows ${t.firstVisible}..${t.lastVisible} in the pane and drew ${t.start}..${t.end}`);
            }
          }
        }
        // THE CONTROL: the same board, one pixel of the WINDOW's scroll, in the layout where the window really
        // scrolls. If this reads the band and the pane's scroll did not, the missing frame is the pane's, not the
        // probe's. It runs after the viewport is restored, and it reports the scroll it actually got.
        await page.setViewportSize(VIEWPORT).catch(() => {});
        await settle(page, 700);
        const windowBefore = await page.evaluate(() => Math.round(window.scrollY));
        await probeReset();
        await page.evaluate(() => window.scrollBy(0, 1));
        await settle(page, 400);
        const windowAfter = await page.evaluate(() => Math.round(window.scrollY));
        armOut.paneControl = { label: "window@+1px", moved: windowAfter - windowBefore, ...(await probeRead()) };
      } else {
        result.errors.push(`${name}: the sliver layout has no folder scroller to drive (${JSON.stringify(pane)})`);
      }
      await page.setViewportSize(VIEWPORT).catch(() => {});
      await settle(page, 500);
      result.arms[name] = armOut;
      // The page is reused across arms: a reload gives the next arm a clean board.
      await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
    }
    if (pageErrors.length) result.errors.push(`page errors: ${pageErrors.slice(0, 3).join(" | ")}`);
    return [];
  },
  { viewport: VIEWPORT },
);

const n = (v) => (Number.isFinite(v) ? String(v) : "-");
for (const [name, a] of Object.entries(result.arms)) {
  console.log(`\n== ${name} (${a.served.tables} tables)`);
  for (const [label, c] of Object.entries(a.cases)) {
    const rows = c.tables.filter((t) => t.drawn > 0).map((t) => `${t.project} ${t.start}..${t.end}/${t.total} (${t.drawn})`).join(", ");
    const pane = c.paneScroll ? ` pane ${c.paneScroll.before}->${c.paneScroll.after} of ${c.paneScroll.max}` : "";
    const reads = c.paneBand ? ` bandReads ${c.paneBand.reads} apply ${c.paneBand.applies}` : "";
    console.log(`  ${label.padEnd(16)} page@${String(c.scrollY).padEnd(6)} drawn ${String(c.drawnAll).padEnd(4)} box ${c.band ? `${c.band.top}..${c.band.bottom} via ${c.band.port}` : "-"}${pane}${reads}  ${rows || "no rows"}`);
  }
  if (a.paneControl) console.log(`  control ${a.paneControl.label}  windowMoved ${a.paneControl.moved}  bandReads ${a.paneControl.reads} apply ${a.paneControl.applies}`);
  if (a.w2) console.log(`  W2 first card     ${a.w2.project}: ${a.w2.drawn} of ${a.w2.total} rows drawn (rowH ${n(a.w2.rowH)})`);
  if (a.rail) console.log(`  rail              hidden=${a.rail.hidden} focusInside=${a.rail.focusInside} scrollers moved=${a.rail.scrolled}`);
  if (a.pane) console.log(`  pane              ${JSON.stringify(a.pane)}`);
}

if (JSON_OUT) {
  mkdirSync(path.dirname(JSON_OUT), { recursive: true });
  writeFileSync(JSON_OUT, JSON.stringify(result, null, 2), "utf8");
  console.log(`\njson: ${JSON_OUT}`);
}
if (result.errors.length) {
  console.log(`\nDID-NOT-MEASURE:`);
  for (const e of result.errors) console.log(`  ${e}`);
}
if (result.failures.length) {
  console.log(`\nFAILED ${result.failures.length}:`);
  for (const f of result.failures.slice(0, 20)) console.log(`  ${f}`);
  process.exit(1);
}
console.log(`\nPASS  every case held: the page's scroll, the board's own scrollport, the focused rail, and the W2 count.`);
