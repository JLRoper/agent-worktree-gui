#!/usr/bin/env node
// The worktree chart's row window under a CHILD GROUP: does the reader's scroll stay where they put it?
//
//   node tools/verify-child-row-scroll.mjs                       # both arms, fixture board, both pane widths
//   node tools/verify-child-row-scroll.mjs --arm branch          # one arm
//   node tools/verify-child-row-scroll.mjs --base origin/main     # the build to compare against
//   node tools/verify-child-row-scroll.mjs --json out.json        # keep the ledger
//   node tools/verify-child-row-scroll.mjs --panel http://127.0.0.1:7331 --with Menu --without ai-development-factory
//                                                                # the READER's board instead of a fixture
//   node tools/verify-child-row-scroll.mjs --rail                # the narrower pane (the assistant rail open)
//
// WHY. Queue row 1485. The reader reports the chart "sticking and bouncing" on scroll whenever child worktree groups
// are on screen, and asks whether the children break the row window's load-in/load-out maths. This tool measures before
// anything is changed, and then proves the fix:
//
//   (1) one project WITH child groups and one WITHOUT, recording EVERY animation frame while the page scrolls down
//       through that table and back up: scrollTop, scrollHeight, clientHeight, the drawn row count, each pad's height,
//       and the plan's own inputs (start, end, total, rowH, the pads it asked for);
//   (2) every frame where scrollTop moved and neither end of the window did (the STICK), and every frame where
//       scrollHeight changed while scrollTop was being written (the BOUNCE);
//   (3) the two tables side by side, so the child path can be named as the cause or cleared;
//   (4) the pad the page DRAWS: the DOM's own spacer heights against the real heights of the rows those pads stand
//       for, and the error in pixels per child row. The plan's own numbers travel beside them, so a pad that does not
//       match its plan is a page defect this run names rather than an average (queue row 1486: the frame record used to
//       carry `start * rowH`, the uniform estimate row 1485's plan replaced, and read +443.7 px for a 40 px pad).
//
// THE TWO PANE WIDTHS are the board's own width, never the window's: the assistant rail is a flex item beside main, so
// opening it narrows the board (measured 1568 -> 1088 px in this run) and re-flows every row. Each case prints the
// measured board and table width, and the resolved scrollport, so a width that did not move is visible as parity.
//
// THE ARMS are the base commit's public/board/row-window.js against this tree's, served over the SAME panel by request
// routing, so nothing but the file under test differs. Both arms carry a marker the page reads back, and an arm that
// was not served is a loud failure rather than a plausible table.
//
// EXIT CODES: 0 every invariant held; 1 an invariant failed; 2 the run did not measure what it claims (no Playwright,
// a fixture that never reached the page, an arm that was not served).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const flag = (name) => argv.includes(name);

const BASE = opt("--base", "origin/main");
const ONLY = opt("--arm", "");
const PANEL = opt("--panel", "");
const JSON_OUT = opt("--json", "");
const KEEP = flag("--keep");
const RAIL = flag("--rail");
// The folded pass is ON unless --no-fold: a group of children folded shut is the case the child path gets wrong.
const FOLD_FLAG = !flag("--no-fold");
const JSON_LIVE = flag("--json-live");
const WORKDIR = path.resolve(opt("--workdir", path.join(process.env.TEMP || "/tmp", "wag-child-row-scroll")));
const STEPS = Number(opt("--steps", 12));
const VIEW = { width: Number(opt("--width", 1600)), height: Number(opt("--height", 950)) };
// The reader's own names when the run drives a live board; the fixture's when it boots one.
const WITH_NAME = opt("--with", "Menu");
const WITHOUT_NAME = opt("--without", "ai-development-factory");

// The one client file this row changes. A CHANGED FILE THAT IS NOT LISTED HERE IS AN ARM THAT MEASURES NOTHING, so the
// list is checked against the branch's diff below rather than trusted. Queue row 1487 added public/board/anchor.js: at
// rail width the page's reading anchor was holding a card inside the sticky assistant rail, and the compensated writes
// it produced are this row's second question - an arm that serves only the row window would judge the engine against
// the panel's own anchor and read every one of them as the page's.
const CLIENT_FILES = ["public/board/row-window.js", "public/board/project-row.js", "public/board/anchor.js"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gitOut = (args) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    .split(String.fromCharCode(13))
    .join("")
    .trim();
const git = (cwd, a) =>
  execFileSync("git", ["-c", "user.name=crs", "-c", "user.email=crs@localhost", "-c", "commit.gpgsign=false", ...a], {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });

// ---- the arms ---------------------------------------------------------------------------------------------------
function armFiles(name) {
  const dir = path.join(WORKDIR, "arms", name);
  mkdirSync(dir, { recursive: true });
  const files = [];
  for (const rel of CLIENT_FILES) {
    const body = name === "base" ? gitOut(["show", `${BASE}:${rel}`]) : readFileSync(path.join(ROOT, rel), "utf8");
    if (!body) throw new Error(`${name}: ${rel} is empty - the arm would migrate silently to the other build`);
    const marker = `\n;window.__armChildScroll=(window.__armChildScroll||[]).concat([${JSON.stringify(`${name}:${rel}`)}]);\n`;
    const file = path.join(dir, path.basename(rel));
    writeFileSync(file, body + marker, "utf8");
    files.push({ rel, file, bytes: Buffer.byteLength(body) });
  }
  return { name, dir, files };
}

// ---- the fixture: two real repositories, one with child groups, one flat ----------------------------------------
// A child row hangs under its parent only when the project's CUT BOOK records the cut (lib/parent-line.js `recorded`,
// read through lib/worktrees.js recordedParentFor), which is exactly what the panel writes when it cuts a tree. So the
// fixture writes the cut book the panel would have written, and the page's own grouping does the rest: the parents get
// a fold control and their children hang one indent in, which is what makes the two row heights differ.
const GROUPS = Number(opt("--groups", 6));
const KIDS = Number(opt("--kids", 7));
const FLAT = Number(opt("--flat", 48));

function buildFixture(root) {
  const marker = path.join(root, "fixture.json");
  if (existsSync(marker)) {
    try {
      const saved = JSON.parse(readFileSync(marker, "utf8"));
      // THE MARKER MUST CARRY THE CUT BOOK (queue row 1486). A marker written by the first version of this file held
      // only the paths, so a second run reused the repositories and then wrote `undefined` as the book the panel reads
      // at boot - the fixture arm crashed before its first case, which made the red-then-green pair that this row needs
      // impossible to run twice. A marker without the book is a stale marker: rebuild it.
      if (saved.groups === GROUPS && saved.kids === KIDS && saved.flat === FLAT && saved.book && saved.withKids && existsSync(saved.repos)) {
        return { ...saved, built: false };
      }
    } catch {
      /* rebuild */
    }
  }
  if (existsSync(root)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const repos = path.join(root, "repos");
  mkdirSync(repos, { recursive: true });
  const started = Date.now();
  const book = {};
  const seed = (repo) => {
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    writeFileSync(path.join(repo, "README.md"), `# ${path.basename(repo)}\n`);
    writeFileSync(path.join(repo, ".gitignore"), ".worktrees/\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "first"]);
  };
  // WITH child groups: 6 parents, 7 children each, every child recorded in the cut book against its parent.
  const withKids = path.join(repos, "with-kids");
  seed(withKids);
  for (let p = 1; p <= GROUPS; p += 1) {
    const pb = `wave-${String(p).padStart(2, "0")}`;
    const pp = path.join(withKids, ".worktrees", pb);
    git(withKids, ["worktree", "add", "-q", "-b", pb, pp, "HEAD"]);
    for (let c = 1; c <= KIDS; c += 1) {
      const cb = `${pb}-kid-${String(c).padStart(2, "0")}`;
      const cp = path.join(withKids, ".worktrees", cb);
      git(withKids, ["worktree", "add", "-q", "-b", cb, cp, pb]);
      book[`tree:${cp.replace(/\\/g, "/").toLowerCase()}`] = { parent: pb, branch: cb, tree: cp, at: new Date().toISOString() };
    }
  }
  // WITHOUT children: the same number of rows, every branch cut from the project base, so nothing attaches.
  const flat = path.join(repos, "flat");
  seed(flat);
  for (let w = 1; w <= FLAT; w += 1) {
    const b = `wt-${String(w).padStart(2, "0")}`;
    git(flat, ["worktree", "add", "-q", "-b", b, path.join(flat, ".worktrees", b), "HEAD"]);
  }
  const out = { groups: GROUPS, kids: KIDS, flat: FLAT, repos, withKids, flatRepo: flat, book, rows: { with: GROUPS * (KIDS + 1) + 1, without: FLAT + 1 }, built: true, buildMs: Date.now() - started, builtAt: new Date().toISOString() };
  writeFileSync(marker, JSON.stringify({ groups: GROUPS, kids: KIDS, flat: FLAT, repos, withKids, flatRepo: flat, rows: out.rows, builtAt: out.builtAt, book }), "utf8");
  return out;
}

// ---- the page instruments --------------------------------------------------------------------------------------
// The recorder runs INSIDE the page: one entry per animation frame, and a write log for every scrollTop the page's own
// scripts (or the browser) move. The frame record carries exactly the numbers this row asks for, plus the plan's own
// inputs, so a frame names its own cause.
const installRecorder = () => {
  window.__frs = { frames: [], writes: [], stop: false, on: false, tb: null, name: null, want: null };
  const S = window.__frs;
  // WHO wrote scrollTop. A setter wrapper names a JS writer and its caller; a move with NO entry is the browser's own
  // scroll anchoring, which is the writer a pure-CSS/height change produces.
  const d = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
  if (d && d.set) {
    Object.defineProperty(Element.prototype, "scrollTop", {
      configurable: true,
      get: d.get,
      set(v) {
        if (S.on) {
          const st = String(new Error().stack || "").split("\n").slice(1, 4).join(" | ");
          S.writes.push({ at: Math.round(performance.now()), v: Math.round(Number(v)), kind: "scrollTop", st: st.replace(/\s+/g, " ").slice(0, 220) });
        }
        return d.set.call(this, v);
      },
    });
  }
  const wst = window.scrollTo.bind(window);
  const wsb = window.scrollBy.bind(window);
  window.scrollTo = function (...a) {
    if (S.on) S.writes.push({ at: Math.round(performance.now()), v: JSON.stringify(a).slice(0, 60), kind: "scrollTo", st: String(new Error().stack || "").split("\n").slice(1, 4).join(" | ").replace(/\s+/g, " ").slice(0, 200) });
    return wst(...a);
  };
  window.scrollBy = function (...a) {
    if (S.on) S.writes.push({ at: Math.round(performance.now()), v: JSON.stringify(a).slice(0, 60), kind: "scrollBy", st: String(new Error().stack || "").split("\n").slice(1, 4).join(" | ").replace(/\s+/g, " ").slice(0, 200) });
    return wsb(...a);
  };
  const rec = () => {
    if (S.stop) return;
    if (S.on) {
      const tbody = S.tb;
      const name = S.name;
      const port = typeof rowWindowPort === "function" ? rowWindowPort(tbody) : null;
      const sc = port || document.scrollingElement;
      const e = typeof rowWindowEntry === "function" ? rowWindowEntry(name) : null;
      const tb = tbody.getBoundingClientRect();
      const pads = [...tbody.querySelectorAll("tr.row-window-gap")].map((g) => ({ where: g.dataset.windowGap, h: Math.round(g.getBoundingClientRect().height * 100) / 100 }));
      const trs = [...tbody.querySelectorAll("tr.row")];
      const rowH = e && Number(e.rowH) > 0 ? Number(e.rowH) : 29;
      S.frames.push({
        at: Math.round(performance.now()),
        want: S.want,
        y: Math.round(sc.scrollTop * 100) / 100,
        sh: sc.scrollHeight,
        ch: sc.clientHeight,
        port: port ? String(port.className || "").slice(0, 24) : "page",
        drawn: trs.length,
        kids: trs.filter((t) => t.classList.contains("is-child")).length,
        start: e ? e.start : null,
        end: e ? e.end : null,
        total: e && e.drawn ? e.drawn.length : null,
        rowH: Math.round(rowH * 100) / 100,
        // THE PAD THE PAGE DRAWS (queue row 1486). These two were `start * rowH` and `(total - end) * rowH` - the
        // uniform estimate row 1485's plan replaced - so this table judged the page against arithmetic the page no
        // longer runs. On a folded group it was wrong in both directions at once: the hidden children are mounted and
        // display:none, so `heights` recorded them at 0 and the real sum charged them 0, while the estimate charged one
        // whole row each. The fixed arm therefore read +443.7 px for pads that stood 40 px. The pad heights are read
        // back from the DOM the plan wrote, and the plan's own numbers travel beside them so a pad that does not match
        // its plan is a page defect the run names instead of averaging away. Only a page that keeps the per-row height
        // book records its plan's spacers, so the pre-fix build carries no plan number and is judged on the DOM alone.
        above: pads.filter((p) => p.where === "above").reduce((a, p) => a + p.h, 0),
        below: pads.filter((p) => p.where === "below").reduce((a, p) => a + p.h, 0),
        planAbove: e && e.heights instanceof Map && Number.isFinite(Number(e.above)) ? Number(e.above) : null,
        planBelow: e && e.heights instanceof Map && Number.isFinite(Number(e.below)) ? Number(e.below) : null,
        pads,
        padSum: pads.reduce((a, p) => a + p.h, 0),
        tbTop: Math.round(tb.top * 10) / 10,
        tbH: Math.round(tb.height * 10) / 10,
        // THE WIDTH THE ROW BOOK WAS SUMMED AT (queue row 1487). A row's height is a fact about the width it was
        // measured at, and the board changes width with no window resize: the rail opens and narrows the table, the
        // column re-fit widens it back. A pad summed from a height booked at another width is the mid-pass frame this
        // row reproduces, so the width travels with every frame.
        tableW: tbody.parentElement ? Math.round(Number(tbody.parentElement.clientWidth) || 0) : 0,
        realDrawn: Math.round(trs.reduce((a, t) => a + t.getBoundingClientRect().height, 0) * 10) / 10,
        firstKey: trs[0] ? String(trs[0].dataset.key || "") : null,
        lastKey: trs.length ? String(trs[trs.length - 1].dataset.key || "") : null,
        heights: trs.reduce((a, t) => ((a[t.dataset.key] = Math.round(t.getBoundingClientRect().height * 10) / 10), a), {}),
        kidOf: trs.reduce((a, t) => ((a[t.dataset.key] = t.classList.contains("is-child") ? 1 : 0), a), {}),
      });
    }
    requestAnimationFrame(rec);
  };
  requestAnimationFrame(rec);
};

// One settled reading, after the sweep has run: the frame the READER is looking at.
const readSettled = () => {
  const S = window.__frs;
  const tbody = S.tb;
  const name = S.name;
  const port = typeof rowWindowPort === "function" ? rowWindowPort(tbody) : null;
  const sc = port || document.scrollingElement;
  const e = typeof rowWindowEntry === "function" ? rowWindowEntry(name) : null;
  const tb = tbody.getBoundingClientRect();
  const table = tbody.parentElement.getBoundingClientRect();
  const pads = [...tbody.querySelectorAll("tr.row-window-gap")].map((g) => ({ where: g.dataset.windowGap, h: Math.round(g.getBoundingClientRect().height * 100) / 100 }));
  const trs = [...tbody.querySelectorAll("tr.row")];
  const rowH = e && Number(e.rowH) > 0 ? Number(e.rowH) : 29;
  const band = typeof rowWindowBand === "function" ? rowWindowBand(port) : null;
  const anchorEl = typeof anchorState !== "undefined" && anchorState ? anchorState.el : null;
  return {
    want: S.want,
    at: Math.round(performance.now()),
    y: Math.round(sc.scrollTop * 100) / 100,
    sh: sc.scrollHeight,
    ch: sc.clientHeight,
    port: port ? String(port.className || "").slice(0, 24) : "page",
    drawn: trs.length,
    kids: trs.filter((t) => t.classList.contains("is-child")).length,
    start: e ? e.start : null,
    end: e ? e.end : null,
    total: e && e.drawn ? e.drawn.length : null,
    rowH: Math.round(rowH * 100) / 100,
    // THE PAD THE PAGE DRAWS (queue row 1486). These two were `start * rowH` and `(total - end) * rowH` - the
    // uniform estimate row 1485's plan replaced - so this table judged the page against arithmetic the page no
    // longer runs. On a folded group it was wrong in both directions at once: the hidden children are mounted and
    // display:none, so `heights` recorded them at 0 and the real sum charged them 0, while the estimate charged one
    // whole row each. The fixed arm therefore read +443.7 px for pads that stood 40 px. The pad heights are read
    // back from the DOM the plan wrote, and the plan's own numbers travel beside them so a pad that does not match
    // its plan is a page defect the run names instead of averaging away. Only a page that keeps the per-row height
    // book records its plan's spacers, so the pre-fix build carries no plan number and is judged on the DOM alone.
    above: pads.filter((p) => p.where === "above").reduce((a, p) => a + p.h, 0),
    below: pads.filter((p) => p.where === "below").reduce((a, p) => a + p.h, 0),
    planAbove: e && e.heights instanceof Map && Number.isFinite(Number(e.above)) ? Number(e.above) : null,
    planBelow: e && e.heights instanceof Map && Number.isFinite(Number(e.below)) ? Number(e.below) : null,
    pads,
    padSum: pads.reduce((a, p) => a + p.h, 0),
    tbTop: Math.round(tb.top * 10) / 10,
    tbH: Math.round(tb.height * 10) / 10,
    // THE WIDTH THE ROW BOOK WAS SUMMED AT (queue row 1487), and the book itself: the frame that stands a pad on a
    // stale child-row height is named by the key, the height the book holds and the height the row measures.
    tableW: tbody.parentElement ? Math.round(Number(tbody.parentElement.clientWidth) || 0) : 0,
    bookH: e && e.heights instanceof Map ? Object.fromEntries(e.heights) : null,
    avgH: e && Number(e.avgH) > 0 ? Math.round(Number(e.avgH) * 100) / 100 : null,
    // WHAT THE PAGE'S ANCHOR IS HOLDING (queue row 1487): the element it re-finds, where it stands in the viewport
    // and the baseline it is corrected against. A compensated scroll is the anchor holding the reader's place when
    // that element moves with the page; a node that does not move with the page (a card in the sticky rail) turns
    // every compensation into the reader's own scroll written a second time.
    anchor: typeof anchorState !== "undefined" && anchorState ? {
      target: anchorState.target ? `${anchorState.target.kind}:${anchorState.target.id}` : null,
      top: Math.round(anchorEl && anchorEl.isConnected && anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect().top : 0),
      base: anchorState.top,
      height: anchorState.height,
      y: Math.round(window.scrollY),
      // WHERE the held node lives (queue row 1487). `inRail` is the node the sticky assistant rail draws - it never
      // moves with the page, so a compensation holding it is the reader's scroll written twice. `inMain` is the page's
      // own scrolling content, the only place a compensation can legitimately hold the reader.
      inRail: Boolean(anchorEl && anchorEl.closest && anchorEl.closest("#assistant")),
      inMain: Boolean(anchorEl && anchorEl.closest && anchorEl.closest("main")),
    } : null,
    tableTop: Math.round(table.top * 10) / 10,
    tableH: Math.round(table.height * 10) / 10,
    realDrawn: Math.round(trs.reduce((a, t) => a + t.getBoundingClientRect().height, 0) * 10) / 10,
    band: band ? { top: Math.round(band.top), bottom: Math.round(band.bottom) } : null,
    keys: trs.map((t) => t.dataset.key),
    heights: trs.reduce((a, t) => ((a[t.dataset.key] = Math.round(t.getBoundingClientRect().height * 10) / 10), a), {}),
    kidOf: trs.reduce((a, t) => ((a[t.dataset.key] = t.classList.contains("is-child") ? 1 : 0), a), {}),
    foldHidden: trs.filter((t) => t.classList.contains("is-fold-hidden")).length,
  };
};

// ---- main ------------------------------------------------------------------------------------------------------
let fixture = null;
let panel = null;
const runDir = path.join(WORKDIR, "panel");
mkdirSync(path.join(runDir, "logs"), { recursive: true });
if (PANEL) {
  panel = { base: PANEL.replace(/\/$/, ""), live: true };
  console.log(`fixture: none - driving the board at ${panel.base}`);
} else {
  fixture = buildFixture(path.join(WORKDIR, "fixture"));
  console.log(fixture.built ? `fixture: ${GROUPS} groups x ${KIDS} children + ${FLAT} flat worktrees built in ${Math.round(fixture.buildMs / 1000)} s` : `fixture: reused (${fixture.rows.with} + ${fixture.rows.without} rows)`);
  // THE CUT BOOK IS WRITTEN BEFORE THE PANEL BOOTS: the page's grouping reads it through the server, and a book written
  // afterwards is a book the first paint never saw.
  mkdirSync(path.join(runDir, "logs"), { recursive: true });
  writeFileSync(path.join(runDir, "logs", "branch-parents.json"), JSON.stringify(fixture.book, null, 1), "utf8");
}

const arms = {};
for (const name of ONLY ? [ONLY] : ["base", "branch"]) arms[name] = armFiles(name);
const changed = gitOut(["diff", "--name-only", `${BASE}...HEAD`, "--"]).split("\n").filter(Boolean);
const dirty = gitOut(["diff", "--name-only"]).split("\n").filter(Boolean);
const untouched = gitOut(["diff", "--name-only", `${BASE}`, "--"]).split("\n").filter(Boolean);
const touched = [...new Set([...changed, ...dirty, ...untouched])];
const missing = CLIENT_FILES.filter((rel) => !touched.includes(rel));
if (missing.length) console.log(`WARNING  the tree does not differ from ${BASE} in ${missing.join(", ")} - the two arms cannot differ there`);

if (!PANEL) {
  const { startPanel } = await import(pathToFileURL(path.join(ROOT, "tools/panel-testkit.mjs")).href);
  panel = await startPanel({
    dir: runDir,
    keep: KEEP,
    root: ROOT,
    config: {
      scanRoots: [fixture.repos],
      threads: 2,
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
      branchParentsFile: path.join(runDir, "logs", "branch-parents.json"),
      defaultCwd: fixture.withKids,
      remoteBranchPolicy: "local-only",
    },
  });
}
const { withBrowser } = await import(pathToFileURL(path.join(ROOT, "tools/browser.mjs")).href);
const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const head = gitOut(["rev-parse", "--short=8", "HEAD"]);
const baseSha = gitOut(["rev-parse", "--short=8", BASE]);
const result = {
  at: new Date().toISOString(),
  version,
  head,
  base: { ref: BASE, sha: baseSha },
  fixture: PANEL ? { live: true, panel: panel.base } : { groups: GROUPS, kids: KIDS, flat: FLAT, rows: fixture.rows },
  view: VIEW,
  rail: RAIL,
  arms: {},
  cases: [],
  failures: [],
  errors: [],
};
console.log(`panel: ${panel.base}  tree ${head}  base ${BASE} ${baseSha}  version ${version}`);
console.log(`pane widths: ${RAIL ? "rail OPEN (narrow)" : "rail CLOSED (wide)"}  view ${VIEW.width}x${VIEW.height}`);

async function serveArm(page, arm) {
  for (const { rel, file } of arm.files) {
    const name = path.basename(rel);
    const body = readFileSync(file, "utf8");
    await page.route(new RegExp(`/${name.replace(/\./g, "\\.")}(\\?|$)`), (route) => route.fulfill({ status: 200, contentType: "application/javascript", body }));
  }
  // Nothing that could send, queue or steer is reachable from this page.
  for (const p of ["**/api/agents/reply", "**/api/assistant/say", "**/api/jobs/steer", "**/api/held-replies", "**/api/agents"]) {
    await page.route(p, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by verify-child-row-scroll" }) }));
  }
}

async function runCase(page, { arm, project, label, fold = false }) {
  // ONE table in the document: every other project folded, the chart's top N off, so the scroll this case drives is
  // this table's own span and nothing else competes for the height.
  const setup = await page.evaluate(async (name) => {
    // THE FOLD BOOK STARTS EMPTY (queue row 1487, finish). `state.foldedParents` is remembered in localStorage
    // ("wtgui.foldedParents"), so in a run that serves both arms from one page the second arm's FOLDED case pressed an
    // ALREADY folded group - it unfolded it (fold delta +414 px) and the case measured the opposite of what its name
    // says. A case that claims a fold folds a group that was open.
    if (state.foldedParents) state.foldedParents.clear();
    try { localStorage.removeItem("wtgui.foldedParents"); } catch { /* private mode */ }
    for (const n of state.projects.keys()) if (state.expandedProjects.has(n)) toggleProject(n);
    state.settings.chartTopCount = 0;
    state.unfiledMode = false;
    state.reviewMode = false;
    renderAll();
    await new Promise((r) => setTimeout(r, 300));
    if (!state.expandedProjects.has(name)) toggleProject(name);
    renderAll();
    await new Promise((r) => setTimeout(r, 900));
    const sec = document.querySelector(`section.project[data-project="${name}"]`);
    const tbody = sec.querySelector("tbody[data-tbody]");
    window.__frs.tb = tbody;
    window.__frs.name = name;
    const port = rowWindowPort(tbody) || null;
    const sc = port || document.scrollingElement;
    const table = tbody.parentElement.getBoundingClientRect();
    const portTop = port ? port.getBoundingClientRect().top : 0;
    const portH = port ? port.clientHeight : sc.clientHeight;
    const top = sc.scrollTop + (table.top - portTop);
    return {
      board: Math.round(document.querySelector("#projects").getBoundingClientRect().width),
      table: Math.round(tbody.parentElement.getBoundingClientRect().width),
      chartTopCount: state.settings.chartTopCount,
      port: port ? String(port.className || "").slice(0, 24) : "page",
      portH,
      tableH: Math.round(table.height),
      lo: Math.max(0, Math.round(top - 30)),
      hi: Math.round(top + table.height - portH + 30),
      rows: state.rows.size,
      total: rowWindowEntry(name) ? rowWindowEntry(name).drawn.length : null,
      rowH: rowWindowEntry(name) ? rowWindowEntry(name).rowH : null,
      pageSH: document.scrollingElement.scrollHeight,
      pageY: Math.round(window.scrollY),
      // The height book the plan sums its spacers from: a case that measured nothing is a case to report, not to judge.
      book: rowWindowEntry(name) && rowWindowEntry(name).heights ? rowWindowEntry(name).heights.size : null,
      // THE WIDTHS THE BOOK HOLDS (queue row 1487): an entry stamped with a width other than the table's own is an
      // entry the plan now answers with the table's mean. Counted per width so a transient measure is visible.
      bookAt: (() => {
        const ent = rowWindowEntry(name);
        if (!ent || !(ent.heights instanceof Map)) return null;
        const out = {};
        for (const v of ent.heights.values()) {
          const w = v && typeof v === "object" ? v.w : "old";
          out[w] = (out[w] || 0) + 1;
        }
        return out;
      })(),
      avgH: rowWindowEntry(name) ? Math.round(Number(rowWindowEntry(name).avgH || 0) * 100) / 100 : null,
    };
  }, project);
  if (!(setup.total > 0)) throw new Error(`${label}: ${project} planned ${setup.total} rows - the table never drew`);
  // THE FOLD, THROUGH THE PAGE'S OWN CONTROL. A group of children folded shut draws nothing; the plan used to stand for
  // it at a whole row's height each, which is the blank band the reader met. Pressing the row's own button is the
  // reader's path, and it is pressed through the DOM so the driver never scrolls anything into view.
  let foldPress = null;
  if (fold) {
    foldPress = await page.evaluate(async () => {
      const tbody = window.__frs.tb;
      const before = document.scrollingElement.scrollHeight;
      const btn = tbody.querySelector("tr.row.is-parent .btn-row-fold");
      if (!btn) return { found: false };
      const label = btn.getAttribute("aria-label");
      btn.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 500))));
      return { found: true, label, shBefore: before, shAfter: document.scrollingElement.scrollHeight, delta: document.scrollingElement.scrollHeight - before, foldHidden: [...tbody.querySelectorAll("tr.row.is-fold-hidden")].length };
    });
    if (!foldPress.found) throw new Error(`${label}: no fold control in the table, so the folded case did not run`);
  }
  // The table's own span, re-read when the fold moved it: the pass must drive the table the reader is looking at.
  if (fold && foldPress && foldPress.found) {
    const again = await page.evaluate(() => {
      const tbody = window.__frs.tb;
      const port = rowWindowPort(tbody) || null;
      const sc = port || document.scrollingElement;
      const table = tbody.parentElement.getBoundingClientRect();
      const portTop = port ? port.getBoundingClientRect().top : 0;
      const portH = port ? port.clientHeight : sc.clientHeight;
      const top = sc.scrollTop + (table.top - portTop);
      return { tableH: Math.round(table.height), lo: Math.max(0, Math.round(top - 30)), hi: Math.round(top + table.height - portH + 30), portH };
    });
    setup.tableH = again.tableH;
    setup.lo = again.lo;
    setup.hi = again.hi;
    setup.portH = again.portH;
  }
  const span = Math.max(1, setup.hi - setup.lo);
  const step = Math.max(1, Math.round(span / STEPS));
  const ys = [];
  for (let y = setup.lo; y <= setup.hi; y += step) ys.push(y);
  if (ys[ys.length - 1] !== setup.hi) ys.push(setup.hi);
  const down = ys.slice();
  const up = [...ys.slice(0, -1)].reverse();

  await page.evaluate(() => {
    window.__frs.frames.length = 0;
    window.__frs.writes.length = 0;
    // WHERE THE PAGE STOOD WHEN THE PASS STARTED (queue row 1487, finish). The first down request is `setup.lo`, so a
    // step measured from that request is zero - and no compensated write on the first frame could ever be accepted.
    // The reader's real move into the first frame is from the position the page held before it, which is this.
    window.__frs.startY = Math.round(window.scrollY);
    window.__frs.on = true;
  });
  const settled = [];
  for (const [phase, list] of [["down", down], ["up", up]]) {
    for (const y of list) {
      const got = await page.evaluate(async (to) => {
        window.__frs.want = to;
        const S = window.__frs;
        const port = typeof rowWindowPort === "function" ? rowWindowPort(S.tb) : null;
        const sc = port || document.scrollingElement;
        sc.scrollTop = to;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
        return Math.round(sc.scrollTop * 100) / 100;
      }, y);
      const snap = await page.evaluate(readSettled);
      settled.push({ phase, want: y, ...snap });
      void got;
    }
  }
  const run = await page.evaluate(() => {
    window.__frs.on = false;
    const e = rowWindowEntry(window.__frs.name);
    const bookAt = (() => {
      if (!e || !(e.heights instanceof Map)) return null;
      const out = {};
      for (const v of e.heights.values()) {
        const w = v && typeof v === "object" ? v.w : "old";
        out[w] = (out[w] || 0) + 1;
      }
      return out;
    })();
    return { frames: window.__frs.frames, writes: window.__frs.writes, startY: window.__frs.startY, book: e && e.heights ? e.heights.size : null, bookAt, avgH: e ? Math.round(Number(e.avgH || 0) * 100) / 100 : null };
  });
  return { setup, step, down, up, settled, frames: run.frames, writes: run.writes, startY: run.startY, foldPress, bookEnd: run.book, bookAtEnd: run.bookAt, avgEnd: run.avgH };
}

// The per-case verdict. Every number here is read from the case's own frames.
function judge(c, label) {
  const bad = [];
  const rows = c.settled;
  const lastY = rows.length ? rows[rows.length - 1].y : 0;
  void lastY;
  // (a) THE BOUNCE: the page's content height changed while scrollTop was being written. Measured settle-to-settle.
  const heightMoves = [];
  for (let i = 1; i < rows.length; i += 1) {
    const dsh = rows[i].sh - rows[i - 1].sh;
    const dy = Math.round((rows[i].y - rows[i - 1].y) * 100) / 100;
    if (Math.abs(dy) > 0.5 && dsh !== 0) heightMoves.push({ phase: rows[i].phase, want: rows[i].want, dy, dsh, from: rows[i - 1].sh, to: rows[i].sh });
  }
  c.heightMoves = heightMoves;
  // (b) THE WRITE THAT WAS NOT HONOURED: the reader asked for a position and the page settled somewhere else. A request
  // past the document's own end is a CLAMP, not a bounce - the page cannot scroll further - so those frames are counted
  // apart and never held against the page.
  //
  // A COMPENSATED WRITE IS NOT A LOST ONE (queue row 1487). With the rail open the page's own anchor re-scrolls to keep
  // the node the reader is on where it was while the content above it changes (the row window's spacers converging as
  // rows are measured). The harness's exact `want` is not a reader's intent, and holding the page to it would call the
  // anchor's work a defect. The write is accepted as COMPENSATED only when all three of these hold:
  //   * a `compensateAnchor` write lands in this step (the recorder names the writer by stack);
  //   * the anchor's node is the PAGE's scrolling content (`inMain`, and never the sticky rail's), because only a node
  //     the page's scroll moves can be the reader's place;
  //   * the node stands at its own baseline afterwards (`top == base`), so the compensation really held it;
  //   * the write is SMALLER than the reader's own move in this step. An anchor that writes back the whole step is not
  //     holding a place, it is pinning the page: measured at rail width before anchor.js stopped reading the reader's
  //     scroll as its own, steps of 32 px settled 31, 101 ... 452 px short, and an acceptance rule without this bound
  //     would have called every one of them a hold.
  // Everything else stays a lost write: an unattributed scroll, one the rail's sticky card caused (the bounce row
  // 1487 names and anchor.js no longer adopts), or one that undid the reader's move.
  const lost = [];
  const comps = [];
  const clamps = [];
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const d = Math.round((r.y - r.want) * 100) / 100;
    if (Math.abs(d) <= 1) continue;
    const maxY = Math.max(0, r.sh - r.ch);
    if (r.want > maxY + 1) {
      clamps.push({ phase: r.phase, want: r.want, got: r.y, maxY });
      continue;
    }
    const prevAt = i > 0 && Number.isFinite(rows[i - 1].at) ? rows[i - 1].at - 2 : 0;
    const attributed = (c.writes || []).some((w) => /compensateAnchor/.test(String(w.st || "")) && Number(w.at) >= prevAt && Number(w.at) <= Number(r.at) + 2);
    const held = Boolean(r.anchor && r.anchor.inMain && !r.anchor.inRail && Math.abs(Number(r.anchor.top) - Number(r.anchor.base)) <= 1);
    // THE STEP IS THE MOVE THE READER MADE, INCLUDING THE FIRST ONE (queue row 1487, finish). `setup.lo` IS the first
    // down request, so a step measured from it is zero and no compensated write on that frame can ever be accepted:
    // the ai-development-factory case's one 4 px hold was refused by that arithmetic alone. The first down frame steps
    // from the position the page held when the pass started (`startY`); every later frame steps from the previous
    // settled position, and the first up frame from the last down one. The pin bound below is unchanged.
    const stepFrom = i > 0 && rows[i - 1].phase === r.phase ? Number(rows[i - 1].y) : Number(r.phase === "down" ? c.startY : rows[i - 1] && rows[i - 1].y);
    const step = Number.isFinite(stepFrom) ? Math.abs(r.want - stepFrom) : 0;
    const smallerThanStep = step >= 3 ? Math.abs(d) <= step - 3 : false;
    if (attributed && held && smallerThanStep) comps.push({ phase: r.phase, want: r.want, got: r.y, delta: d, step, anchor: r.anchor.target, top: r.anchor.top, base: r.anchor.base });
    else lost.push({ phase: r.phase, want: r.want, got: r.y, delta: d, step, anchor: r.anchor ? r.anchor.target : null, inRail: r.anchor ? r.anchor.inRail : null, attributed, smallerThanStep });
  }
  c.compensated = comps;
  c.lostWrites = lost;
  c.clamps = clamps;
  // (c) A BACKWARD STEP WHILE GOING DOWN: the invariant the fix must hold.
  const retro = [];
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i].phase !== "down") continue;
    const dy = Math.round((rows[i].y - rows[i - 1].y) * 100) / 100;
    if (dy < -1) retro.push({ want: rows[i].want, dy, from: rows[i - 1].y, to: rows[i].y });
  }
  c.retro = retro;
  // (d) THE STICK: scrollTop moved more than a row and NEITHER end of the window did, while the window covers less than
  // the whole table (a table drawn whole has nothing left to load in, and that is not a stick).
  const stick = [];
  for (let i = 1; i < rows.length; i += 1) {
    const dy = Math.round((rows[i].y - rows[i - 1].y) * 100) / 100;
    if (Math.abs(dy) <= (Number(rows[i].rowH) || 29)) continue;
    if (rows[i].start === rows[i - 1].start && rows[i].end === rows[i - 1].end) {
      const whole = rows[i].start === 0 && rows[i].end === rows[i].total;
      if (!whole) stick.push({ phase: rows[i].phase, want: rows[i].want, dy, start: rows[i].start, end: rows[i].end, drawn: rows[i].drawn, total: rows[i].total });
    }
  }
  c.stick = stick;
  // (e) THE BLANK BAND: rows remain below, the drawn rows stop above the band's bottom, and a pad stands where the
  // reader's next rows belong.
  const blank = [];
  for (const r of rows) {
    if (!r.band || !r.total) continue;
    if (r.drawn === 0) {
      blank.push({ phase: r.phase, want: r.want, why: "no rows drawn", total: r.total, band: r.band, tbTop: r.tbTop });
      continue;
    }
    const lastDrawnBottom = r.tbTop + r.realDrawn;
    const rowsBelow = r.total - r.end;
    if (rowsBelow > 0 && lastDrawnBottom < r.band.bottom - 1) {
      blank.push({ phase: r.phase, want: r.want, why: "pad below while the band has room", rowsBelow, lastDrawnBottom: Math.round(lastDrawnBottom), bandBottom: r.band.bottom, pad: r.pads.find((p) => p.where === "below")?.h ?? null });
    }
  }
  c.blank = blank;
  // (f) THE PAD THE PAGE DRAWS against the real heights of the rows it stands for (queue row 1486). The pads are the
  // DOM's own heights - what the reader sees - and `planAbove`/`planBelow` are the plan's numbers, so a pad that does
  // not match its plan is named as well. A hidden row's height is only a fact once THIS PASS has drawn it: the first
  // frames of a pass stand their pads on rows the table has never painted, and the plan's own answer for those is the
  // table's MEAN (row 1485's `rowWindowHeights`). Such a frame is counted and REPORTED as an estimate and kept out of
  // the verdict, because the run would otherwise hold the page to a pixel number it never measured. A row this pass
  // has already drawn - a folded child mounted at 0 included - is exact, and those frames are the verdict.
  const known = new Map();
  const kidOf = new Map();
  for (const r of rows) for (const [k, v] of Object.entries(r.kidOf || {})) kidOf.set(k, v);
  let worstPad = null;
  let worstEstimated = null;
  let estimated = 0;
  let childErrSum = 0;
  let childErrN = 0;
  const padMismatch = [];
  for (const r of rows) {
    if (!r.total || !Array.isArray(r.keys) || !Array.isArray(c.order) || !c.order.length) {
      for (const [k, h] of Object.entries(r.heights || {})) known.set(k, h);
      continue;
    }
    const drawnSet = new Set(r.keys);
    const hiddenKeys = c.order.filter((k) => !drawnSet.has(k));
    // THE STALE ENTRY, NAMED (queue row 1487). The frame's pad is summed from the page's own height book, so when the
    // book holds a height for a hidden row that this pass has already measured differently, that key IS the frame's
    // error. Recorded only against the keys the pass has drawn (a row it never measured is an estimate).
    const suspects = [];
    if (r.bookH) {
      for (const k of hiddenKeys) {
        const rec = r.bookH[k];
        // The book is a plain number on the build before this row and `{h, w}` from it on (queue row 1487): the width
        // the entry was read at travels with the height, so the frame can say WHICH width it is standing on.
        const book = rec && typeof rec === "object" ? rec.h : rec;
        const stampW = rec && typeof rec === "object" ? rec.w : null;
        // An entry stamped with another width is not a fact about this frame - the page answers it with the table's
        // mean, exactly as it does a row it has never measured - so it is an ESTIMATE below, never a stale height to
        // name here (the same build that keeps the book would otherwise be held to a pixel it refused to measure).
        const foreign = stampW != null && r.tableW != null && Number(stampW) !== Number(r.tableW);
        const real = known.get(k);
        if (foreign || book == null || real == null) continue;
        const deltaBook = Math.round((Number(book) - Number(real)) * 10) / 10;
        if (Math.abs(deltaBook) > 0.5) suspects.push({ key: k, book: Math.round(Number(book) * 100) / 100, atW: stampW, tableW: r.tableW ?? null, known: real, delta: deltaBook, child: kidOf.get(k) || 0, kind: kidOf.get(k) ? "child" : "parent" });
      }
    }
    let realHidden = 0;
    let frameEstimated = 0;
    const kidHeights = [...known.entries()].filter(([k]) => kidOf.get(k)).map(([, h]) => h).sort((a, b) => a - b);
    const parHeights = [...known.entries()].filter(([k]) => !kidOf.get(k)).map(([, h]) => h).sort((a, b) => a - b);
    const medOf = (a) => (a.length ? a[Math.floor(a.length / 2)] : null);
    const fallback = (k) => (kidOf.get(k) ? medOf(kidHeights) : medOf(parHeights)) ?? r.rowH;
    for (const k of hiddenKeys) {
      const h = known.get(k);
      const rec = r.bookH ? r.bookH[k] : null;
      const foreign = Boolean(rec && typeof rec === "object" && r.tableW != null && Number(rec.w) !== Number(r.tableW));
      if (h == null || foreign) {
        estimated += 1;
        frameEstimated += 1;
        realHidden += fallback(k);
      } else realHidden += h;
    }
    const padSum = r.above + r.below;
    const err = Math.round((padSum - realHidden) * 10) / 10;
    const hiddenKids = hiddenKeys.filter((k) => kidOf.get(k)).length;
    const frame = {
      phase: r.phase,
      want: r.want,
      above: r.above,
      below: r.below,
      planAbove: r.planAbove,
      planBelow: r.planBelow,
      padSum,
      realHidden: Math.round(realHidden * 10) / 10,
      err,
      estimated: frameEstimated,
      hiddenKids,
      hiddenParents: hiddenKeys.length - hiddenKids,
      rowH: r.rowH,
      tableW: r.tableW ?? null,
      perChild: hiddenKids ? Math.round((err / hiddenKids) * 100) / 100 : null,
      // The keys the book held at a height this pass has already measured differently (queue row 1487): the frame's
      // error named, not averaged.
      suspects: suspects.length ? suspects : null,
      suspectPx: suspects.length ? Math.round(suspects.reduce((a, s) => a + s.delta, 0) * 10) / 10 : null,
    };
    // THE PLAN REACHES THE PAGE: when the entry carries the plan's own spacers, the pad the DOM holds must be them.
    if (r.planAbove != null || r.planBelow != null) {
      const planAbove = Number(r.planAbove) || 0;
      const planBelow = Number(r.planBelow) || 0;
      const dAbove = Math.abs(planAbove - Number(r.above || 0));
      const dBelow = Math.abs(planBelow - Number(r.below || 0));
      if (dAbove > 1.5 || dBelow > 1.5) padMismatch.push({ phase: r.phase, want: r.want, planAbove, planBelow, domAbove: r.above, domBelow: r.below });
    }
    if (frameEstimated) {
      if (!worstEstimated || Math.abs(err) > Math.abs(worstEstimated.err)) worstEstimated = frame;
    } else if (!worstPad || Math.abs(err) > Math.abs(worstPad.err)) worstPad = frame;
    if (hiddenKids) {
      childErrSum += err;
      childErrN += 1;
    }
    r.pad = frame;
    for (const [k, h] of Object.entries(r.heights || {})) known.set(k, h);
  }
  c.padBook = {
    worst: worstPad,
    worstEstimated,
    estimatedRows: estimated,
    childPxPerRow: worstPad && worstPad.hiddenKids ? worstPad.perChild : null,
    framesWithChildren: childErrN,
    padMismatch,
    // Every frame whose pad error is named by a book entry the pass already measured differently (queue row 1487).
    suspects: rows.filter((r) => r.pad && r.pad.suspects && Math.abs(r.pad.err) > 2).map((r) => ({ phase: r.phase, want: r.want, err: r.pad.err, tableW: r.pad.tableW, suspects: r.pad.suspects })),
  };
  // ---- the verdicts -------------------------------------------------------------------------------------------
  const swing = rows.length ? Math.max(...rows.map((r) => r.tbH)) - Math.min(...rows.map((r) => r.tbH)) : 0;
  c.swing = Math.round(swing * 10) / 10;
  if (retro.length) bad.push(`${label}: ${retro.length} backward step(s) while scrolling DOWN (worst ${Math.min(...retro.map((r) => r.dy))} px)`);
  if (c.stick.length) bad.push(`${label}: ${c.stick.length} stick frame(s) - scrollTop moved and neither end of the window did`);
  if (c.blank.length) bad.push(`${label}: ${c.blank.length} frame(s) with a blank band where rows belong`);
  if (c.lostWrites.length) bad.push(`${label}: ${c.lostWrites.length} scroll write(s) not honoured and not a compensated anchor write (worst ${Math.max(...c.lostWrites.map((l) => Math.abs(l.delta)))} px${c.lostWrites.some((l) => l.inRail) ? "; one held a node in the sticky rail" : ""})`);
  if (c.padBook.padMismatch.length) {
    const worst = c.padBook.padMismatch.reduce((a, m) => Math.max(a, Math.abs(m.planAbove - Number(m.domAbove || 0)), Math.abs(m.planBelow - Number(m.domBelow || 0))), 0);
    bad.push(`${label}: ${c.padBook.padMismatch.length} frame(s) where the pad the page draws is not the plan's own spacer (worst ${Math.round(worst * 10) / 10} px) - the plan did not reach the page`);
  }
  if (worstPad && Math.abs(worstPad.err) > 2) {
    const named = worstPad.suspects && worstPad.suspects.length ? `; the book holds ${worstPad.suspects.slice(0, 3).map((s) => `${s.kind} ${s.key.split("/").pop()} at ${s.book}${s.atW != null ? ` (booked at ${s.atW} px)` : ""} while it measures ${s.known} (table ${worstPad.tableW} px)`).join(", ")}` : "";
    bad.push(`${label}: the pads the page draws stand ${worstPad.err} px away from the rows they hide (${worstPad.hiddenKids} child rows in them, ${worstPad.perChild} px per child row${named})`);
  }
  return bad;
}

let exitCode = 0;
try {
  await withBrowser(
    async ({ page, pageErrors }) => {
      for (const [name, arm] of Object.entries(arms)) {
        const armOut = { name, cases: [] };
        await serveArm(page, arm);
        // THE NARROW PANE IS THE PAGE'S OWN RAIL, FROM BOOT (queue row 1486). `--rail` used to change nothing but this
        // run's label, so the narrow arm had never run. The rail is opened the way the reader has it - the remembered
        // `wm.assistantOpen` flag, read by the page at boot - because opening it after the board has drawn moves the
        // layout under the pass and its own async render lands pixels above the anchor mid-scroll (8 to 11
        // `compensateAnchor` writes a pass): that would measure this run's own poke at the page, not the narrow pane.
        if (RAIL) await page.addInitScript(() => { try { localStorage.setItem("wm.assistantOpen", "1"); } catch { /* private mode */ } });
        await page.goto(panel.base + "/", { waitUntil: "domcontentloaded", timeout: 180_000 });
        if (!PANEL) {
          await page.waitForFunction(() => typeof state !== "undefined" && state.rows && state.rows.size >= 20, null, { timeout: 240_000 });
        } else {
          await page.waitForFunction(() => typeof state !== "undefined" && state.rows && state.rows.size > 0, null, { timeout: 240_000 });
        }
        await page.waitForTimeout(1500);
        const served = await page.evaluate(() => ({ marker: window.__armChildScroll || [], tables: document.querySelectorAll("#projects tbody[data-tbody]").length }));
        const want = arm.files.map((f) => `${arm.name}:${f.rel}`).sort();
        const got = (served.marker || []).slice().sort();
        if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`arm ${arm.name} was not served: page carries ${JSON.stringify(served.marker)}`);
        if (RAIL) {
          const rail = await page.evaluate(async () => {
            const el = document.querySelector("#assistant");
            const board = document.querySelector("#projects");
            return {
              open: Boolean(state.assistantOpen) && !(el && el.hidden),
              by: "wm.assistantOpen at boot",
              board: board ? Math.round(board.getBoundingClientRect().width) : null,
            };
          });
          if (!rail.open) throw new Error(`arm ${arm.name}: --rail asked for the narrow pane and the assistant rail is not open at boot (${JSON.stringify(rail)})`);
          if (!(rail.board > 0)) throw new Error(`arm ${arm.name}: --rail opened the rail but the board did not resolve a width (${JSON.stringify(rail)})`);
          result.railPane = rail;
          console.log(`rail: open, by ${rail.by}, board ${rail.board} px`);
        }
        await page.evaluate(installRecorder);
        const names = PANEL ? [WITH_NAME, WITHOUT_NAME] : ["with-kids", "flat"];
        for (const project of names) {
          const folded = FOLD_FLAG && project === names[0];
          for (const kind of folded ? ["plain", "fold"] : ["plain"]) {
            const label = `${name} ${RAIL ? "rail" : "wide"} ${project}${kind === "fold" ? " FOLDED" : ""}`;
            const c = await runCase(page, { arm, project, label, fold: kind === "fold" });
            // The table's own order, for the pad book below.
            const order = await page.evaluate((n) => (rowWindowEntry(n) && rowWindowEntry(n).drawn ? rowWindowEntry(n).drawn : []), project);
            c.order = order;
            const bad = judge(c, label);
            result.failures.push(...bad);
            const summary = {
              label,
              phase: kind,
              board: c.setup.board,
              table: c.setup.table,
              port: c.setup.port,
              rows: c.setup.total,
              rowH: c.setup.rowH,
              tableH: c.setup.tableH,
              swing: c.swing,
              heightMoves: c.heightMoves.length,
              worstHeightMove: c.heightMoves.length ? Math.max(...c.heightMoves.map((h) => Math.abs(h.dsh))) : 0,
              lostWrites: c.lostWrites.length,
              worstLost: c.lostWrites.length ? Math.max(...c.lostWrites.map((l) => Math.abs(l.delta))) : 0,
              compensated: c.compensated.length,
              worstCompensated: c.compensated.length ? Math.max(...c.compensated.map((l) => Math.abs(l.delta))) : 0,
              compensatedAnchors: [...new Set(c.compensated.map((l) => l.anchor))].slice(0, 4),
              clamps: c.clamps.length,
              retro: c.retro.length,
              stick: c.stick.length,
              blank: c.blank.length,
              worstPadErr: c.padBook.worst ? c.padBook.worst.err : null,
              estimatedPadErr: c.padBook.worstEstimated ? c.padBook.worstEstimated.err : null,
              padWriteMismatch: c.padBook.padMismatch.length,
              childPxPerRow: c.padBook.childPxPerRow,
              estimatedRows: c.padBook.estimatedRows,
              book: c.setup.book,
              bookEnd: c.bookEnd,
              bookAt: c.setup.bookAt,
              bookAtEnd: c.bookAtEnd,
              avgH: c.setup.avgH,
              foldDelta: c.foldPress && c.foldPress.found ? c.foldPress.delta : null,
              foldLabel: c.foldPress && c.foldPress.found ? c.foldPress.label : null,
            };
            armOut.cases.push({ summary, detail: c });
            console.log(
              `${label.padEnd(38)} board=${String(c.setup.board).padEnd(5)} table=${String(c.setup.table).padEnd(5)} port=${c.setup.port.padEnd(5)} rows=${String(c.setup.total).padEnd(3)} rowH=${String(c.setup.rowH).padEnd(8)} swing=${String(c.swing).padEnd(6)} shMoves=${String(summary.heightMoves).padEnd(3)} lost=${String(summary.lostWrites).padEnd(3)} worstLost=${String(summary.worstLost).padEnd(5)} comp=${String(summary.compensated).padEnd(3)} worstComp=${String(summary.worstCompensated).padEnd(5)} clamp=${String(summary.clamps).padEnd(2)} retro=${String(summary.retro).padEnd(2)} stick=${String(summary.stick).padEnd(2)} blank=${String(summary.blank).padEnd(2)} padErr=${String(summary.worstPadErr).padEnd(7)} estErr=${String(summary.estimatedPadErr).padEnd(7)} padWrite=${String(summary.padWriteMismatch).padEnd(2)} px/child=${String(summary.childPxPerRow).padEnd(6)} book=${summary.book}/${summary.bookEnd} bookAt=${JSON.stringify(summary.bookAt)}/${JSON.stringify(summary.bookAtEnd)} avgH=${summary.avgH} foldΔ=${summary.foldDelta}`,
            );
          }
        }
        result.arms[name] = armOut;
      }
      if (pageErrors.length) result.errors.push(...pageErrors);
      return null;
    },
    { viewport: VIEW },
  );
} catch (err) {
  result.errors.push(String((err && err.stack) || err));
  console.error(String((err && err.stack) || err));
  exitCode = 2;
} finally {
  if (panel && typeof panel.stop === "function") await panel.stop().catch(() => {});
}

if (JSON_OUT) writeFileSync(path.resolve(JSON_OUT), JSON.stringify(result, null, 1), "utf8");
if (JSON_LIVE) writeFileSync(path.resolve(JSON_LIVE), JSON.stringify(result, null, 1), "utf8");
console.log("");
if (result.errors.length) {
  for (const e of result.errors) console.log(`ERROR  ${e}`);
  if (!result.failures.length) exitCode = 2;
}
for (const f of result.failures) console.log(`FAIL  ${f}`);
if (!result.failures.length && !result.errors.length) console.log("PASS  every case held: no backward step on a downward scroll, no stick frame, no blank band, every scroll write honoured or compensated by the page's anchor holding a node in `main` at its own baseline, every pad the page draws is the plan's own spacer, and those pads are within 2 px of the rows they hide (requests past the document end are counted as clamps, not failures; a frame whose pad stands on a row this pass never drew is reported as an estimate, not a failure)");
process.exit(exitCode || (result.failures.length ? 1 : 0));
