// THE CLICK INSTRUMENT ARMS ITSELF, REFUSES A BOARD WITH NOTHING TO PRESS, AND CAN BE RE-TAKEN FOR THE PRICE OF ONE RUN.
//
//   node tools/verify-click-arm.mjs [--keep] [--json <file>]
//   node tools/verify-click-arm.mjs --full-board --dir <sandbox> [--rounds 5] [--warm] [--json <file>]
//
// WHAT THIS GUARDS. tools/measure-main-loop.mjs ran TWICE at 625 of 625 rows and both attempts died on its own
// precondition, verbatim `no real row on the board: []` (queue row 1527, PR #1607). The board was full and the DOM
// was empty, because a fresh page draws a `tr.row` only under an OPEN project section, and the phase that walked one
// open (`folds`) is skipped by `--only clicks`: the arm asked for a row the page had never been given a reason to
// draw. The repair is in the harness, not the page (the shipped default section state stays closed), and its halves
// must hold together:
//
//   1. ARMED. A board with rows but no open section is armed before the click: the harness opens the folder, opens
//      the project carrying the most real rows, and WAITS until those rows are drawn. On a board that is one click
//      away from working, the instrument must produce samples - not an error.
//   2. REFUSED. A board with NO rows at all must still refuse in the same sentence rather than publish a 0 ms
//      sample. An arm that always "succeeds" would turn the precondition into a number nobody can trust.
//   3. FOLDER-COLLAPSED. `--force-collapsed-folder` boots the page with the root's key in its own `wm.collapsedRoots`
//      storage, which is the ONLY way the arm's folder half ever runs: the shipped page has every folder open, so
//      both earlier proofs recorded `opened.folder: false` and the branch was never exercised.
//   4. EVERY SECTION OPEN. The arm also measures the click with every project expanded (the app's own Expand all),
//      because every number it published before this was one project open.
//   5. THE QUIET READING. Each sample is taken after the scan queue drains, and the instrument's `clickSummary`
//      names which sample a reader should compare against the 3.41.2 baseline: the quiet one, never the spread taken
//      while scans were applying.
//
// THE COST MODE (`--full-board`, queue row KEY-741984). A full board has to be built and read before it can be
// clicked, and on this host 625 rows cost 36 minutes 45 seconds from the seed call to 625 of 625 read. So the arm is
// made repeatable by keeping the board WARM: `--full-board --dir <sandbox>` builds the 625-row fixture once, boots a
// sandbox on it, waits until every row is read, then takes the arm TWICE against that same live panel and reports the
// wall clock of each run. `--warm --dir <sandbox>` is the tomorrow path: the same fixture, no rebuild, booted again.
//
// All sandboxes are throwaway repos with hand-cut worktrees, their own PANEL_CONFIG, port and logs, and an apiServer
// pointed at a dead port. The live panel and the live gateway are never touched. Without a Playwright install the
// script says BROWSER-HALF-NOT-RUN and exits 2 rather than passing on a half that never ran.
//
// Exit code: 0 every check passes, 1 a check failed, 2 no browser half.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { loadPlaywright, notRun } from "./browser.mjs";
import { ROOT, git, startPanel } from "./panel-testkit.mjs";

const run = promisify(execFile);
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const KEEP = argv.includes("--keep");
const JSON_OUT = opt("--json", "");
const ROUNDS = 2;

// ---- the cost mode's own flags --------------------------------------------------------------------------------
const FULL_BOARD = argv.includes("--full-board");
const WARM = argv.includes("--warm");
const DIR_OPT = opt("--dir", "");
const RUN_ROUNDS = Number(opt("--rounds", 5));
const FULL_PROJECTS = Number(opt("--projects", 25));
const FULL_ROWS = Number(opt("--rows", 25)); // per project, checkout included: 25 x 25 = 625

let failures = 0;
let checks = 0;
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);

const playwright = loadPlaywright();
if (!playwright) {
  console.log(notRun("the click instrument's row arm", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)"));
  process.exit(2);
}

// ---- the fixture: real repos with real linked worktrees, so a row is a thing git named ---------------------------
const commit = (where, message) =>
  git(where, ["-c", "user.name=verify", "-c", "user.email=verify@localhost", "commit", "-q", "-m", message]).toString();

function buildRepos(repos, { projects, rows }) {
  mkdirSync(repos, { recursive: true });
  for (let i = 1; i <= projects; i += 1) {
    const repo = path.join(repos, `arm-${String(i).padStart(2, "0")}`);
    git(repos, ["init", "-q", "-b", "main", repo]);
    writeFileSync(path.join(repo, "README.md"), `# arm fixture ${i}\n`, "utf8");
    writeFileSync(path.join(repo, ".gitignore"), ".worktrees/\n", "utf8");
    git(repo, ["add", "-A"]);
    commit(repo, "seed the arm fixture");
    for (let w = 1; w < rows; w += 1) git(repo, ["worktree", "add", "-q", "-b", `wt-${w}`, path.join(repo, ".worktrees", `w${w}`), "HEAD"]);
  }
}

// ---- one instrument run against one sandbox ---------------------------------------------------------------------
async function measure(base, outFile, { rounds = ROUNDS, extra = [] } = {}) {
  const startedAt = Date.now();
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      [
        path.join(ROOT, "tools/measure-main-loop.mjs"),
        "--base",
        base,
        "--only",
        "clicks",
        "--click-rounds",
        String(rounds),
        "--viewport",
        "1440x900",
        "--out",
        outFile,
        ...extra,
      ],
      { cwd: ROOT, timeout: 1_800_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
    );
    return { ok: true, stdout, stderr, wallMs: Date.now() - startedAt, json: JSON.parse(readFileSync(outFile, "utf8")) };
  } catch (err) {
    let json = null;
    if (existsSync(outFile)) {
      try {
        json = JSON.parse(readFileSync(outFile, "utf8"));
      } catch {
        /* an unreadable JSON is reported as the child's own failure */
      }
    }
    return { ok: false, stdout: err.stdout || "", stderr: err.stderr || String(err.message || err), wallMs: Date.now() - startedAt, json };
  }
}

const panelConfig = (repos, extra = {}) => ({
  scanRoots: [repos],
  threads: 1,
  fetchSeconds: -1,
  assistant: { enabled: false },
  ...extra,
});

// ---- ARM ONE: a board with rows and every project section closed, which is the shape that failed ---------------
async function armHalf() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-click-arm-"));
  const repos = path.join(dir, "repos");
  try {
    buildRepos(repos, { projects: 2, rows: 6 });
    const panel = await startPanel({
      dir,
      keep: true,
      root: ROOT,
      freeze: { ageMs: 20 * 24 * 60 * 60 * 1000 },
      config: panelConfig(repos, { tierSeed: "recent" }),
    });
    note(`armed sandbox ${panel.base} (2 projects, 6 rows each, every section closed on load)`);
    const out = path.join(dir, "armed.json");
    const res = await measure(panel.base, out);
    const json = res.json;
    check(Boolean(json), "the instrument wrote its JSON", res.ok ? "exit 0" : res.stderr.split("\n").slice(-2).join(" "));
    if (!json) return null;

    const arm = json.phases.rowArm || null;
    const rounds = (json.phases.rowExpand || []).filter((r) => typeof r.ms === "number");
    note(`arm: ${JSON.stringify({ how: arm && arm.how, target: arm && arm.target && arm.target.project, before: arm && arm.before, after: arm && arm.after })}`);
    note(`samples: ${JSON.stringify(rounds.map((r) => ({ round: r.round, ms: r.ms, quiet: r.quiet, rows: r.board && r.board.rowsInState, drawn: r.board && r.board.drawn })))}`);

    check(Boolean(arm), "the arm recorded what it did");
    check(arm && arm.how === "opened", "the arm OPENED a section (a --only clicks run has no folds phase to do it)", arm && arm.how);
    check(arm && arm.before && arm.before.drawn === 0, "the page really did start with no row drawn", JSON.stringify(arm && arm.before && { drawn: arm.before.drawn, rowsInState: arm.before.rowsInState }));
    check(arm && arm.target && arm.target.real > 0, "the arm chose a project carrying real rows", JSON.stringify(arm && arm.target));
    check(arm && arm.after && arm.after.real > 0, "real rows were in the DOM after the arm", JSON.stringify(arm && arm.after && { drawn: arm.after.drawn, real: arm.after.real }));
    check(rounds.length === ROUNDS, `every click round produced a sample (${ROUNDS} asked)`, `${rounds.length} sample(s)`);
    check(
      rounds.every((r) => Number.isFinite(r.ms) && r.ms >= 0 && r.paints > 0),
      "each sample is a measured click-to-paint (finite ms, at least one Paint)",
      rounds.map((r) => `${r.ms}ms/${r.paints}p`).join(" "),
    );
    check(
      rounds.every((r) => r.board && r.board.rowsInState > 0 && r.board.real > 0 && typeof r.board.liveRuns === "number"),
      "each sample carries the board it was taken on (rows in state, real rows drawn, live runs)",
      rounds.map((r) => JSON.stringify(r.board)).join(" "),
    );

    // ---- the quiet reading is its own reading --------------------------------------------------------------
    check(Boolean(json.phases.clickSummary), "the instrument summarized which sample is comparable");
    const summary = json.phases.clickSummary || null;
    note(`clickSummary: ${JSON.stringify(summary && { quiet: summary.quiet, busy: summary.busy, comparable: summary.comparable })}`);
    check(
      rounds.every((r) => typeof r.quiet === "boolean" && typeof r.quietWhy === "string" && r.scanBefore && r.scanAfter),
      "every sample says whether it was quiet, why not, and the scan queue before and after",
      rounds.map((r) => `${r.ms}ms quiet=${r.quiet}`).join(" "),
    );
    check(
      Boolean(summary) && summary.rule.includes("inFlight 0") && summary.rule.includes("size 0") && summary.rule.includes("liveRuns 0"),
      "the rule the split is made by is stated in the summary (idle queue before, nothing applying, no live run)",
      summary && summary.rule,
    );
    check(
      Boolean(summary) && Number.isFinite(summary.comparable && summary.comparable.ms),
      "a comparable reading is NAMED when the board is quiet",
      summary && JSON.stringify(summary.comparable),
    );
    check(
      Boolean(summary) &&
        summary.samples.length === rounds.length &&
        summary.samples.every((s) => summary.quiet.rounds.includes(s.round) === s.quiet),
      "the sample list and the quiet set agree",
      summary && JSON.stringify(summary.samples.map((s) => ({ round: s.round, quiet: s.quiet }))),
    );

    // ---- every section open --------------------------------------------------------------------------------
    const allOpen = json.phases.rowExpandAllOpen || null;
    note(`rowExpandAllOpen: ${JSON.stringify(allOpen && { skipped: allOpen.skipped, ms: allOpen.ms, expandedProjects: allOpen.expandedProjects, projectsInState: allOpen.projectsInState, allSectionsOpen: allOpen.allSectionsOpen, drawn: allOpen.board && allOpen.board.drawn })}`);
    check(Boolean(allOpen) && !allOpen.skipped, "the instrument took a number with EVERY section open", allOpen && allOpen.skipped ? allOpen.skipped : "taken");
    check(Boolean(allOpen) && allOpen.allSectionsOpen === true, "every project was really expanded at the sample", allOpen && `${allOpen.expandedProjects} of ${allOpen.projectsInState} expanded`);
    check(Boolean(allOpen) && Number.isFinite(allOpen.ms) && allOpen.ms >= 0, "the every-section-open sample is a measured click-to-paint", allOpen && `${allOpen.ms}ms`);
    check(Boolean(allOpen) && allOpen.board && allOpen.board.drawn > 0, "that sample carries its board (rows drawn, expanded count)", allOpen && JSON.stringify(allOpen.board));

    const errs = (json.phases.errors || []).filter((e) => e.name === "rowExpand" || e.name === "rowExpandAllOpen");
    check(errs.length === 0, "the row-expand phases reported no error on a board that has rows", JSON.stringify(errs));
    await panel.stop();
    return { json, arm, rounds, summary, allOpen };
  } finally {
    if (!KEEP) rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

// ---- ARM TWO: a browser that boots with the folder COLLAPSED (the branch no proof had ever reached) -------------
async function folderHalf() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-click-folder-"));
  const repos = path.join(dir, "repos");
  try {
    buildRepos(repos, { projects: 2, rows: 6 });
    const panel = await startPanel({
      dir,
      keep: true,
      root: ROOT,
      freeze: { ageMs: 20 * 24 * 60 * 60 * 1000 },
      config: panelConfig(repos, { tierSeed: "recent" }),
    });
    note(`collapsed-folder sandbox ${panel.base} (2 projects, 6 rows each, the root's key in wm.collapsedRoots)`);
    const out = path.join(dir, "folder.json");
    const res = await measure(panel.base, out, { extra: ["--force-collapsed-folder"] });
    const json = res.json;
    check(Boolean(json), "the instrument wrote its JSON with a collapsed folder", res.ok ? "exit 0" : res.stderr.split("\n").slice(-2).join(" "));
    if (!json) return null;

    const forced = json.phases.forcedFolder || null;
    const arm = json.phases.rowArm || null;
    const rounds = (json.phases.rowExpand || []).filter((r) => typeof r.ms === "number");
    note(`forcedFolder: ${JSON.stringify(forced && { everyRootCollapsed: forced.everyRootCollapsed, drawn: forced.drawn, rowsInState: forced.rowsInState, roots: forced.roots })}`);
    note(`arm: ${JSON.stringify(arm && { how: arm.how, opened: arm.opened, before: arm.before && { drawn: arm.before.drawn, rowsInState: arm.before.rowsInState }, after: arm.after && { drawn: arm.after.drawn, real: arm.after.real } })}`);

    check(Boolean(forced) && forced.everyRootCollapsed === true, "the page really booted with every folder collapsed", forced && JSON.stringify(forced.roots));
    check(Boolean(forced) && forced.drawn === 0 && forced.rowsInState > 0, "the collapsed folder drew no rows while the board held them", forced && `drawn ${forced.drawn}, rowsInState ${forced.rowsInState}`);
    check(Boolean(arm) && arm.before && arm.before.drawn === 0, "the arm started from that empty DOM", arm && JSON.stringify(arm.before && { drawn: arm.before.drawn, rowsInState: arm.before.rowsInState }));
    check(Boolean(arm) && arm.opened && arm.opened.folder === true, "THE ARM OPENED THE FOLDER (the branch no earlier proof reached)", arm && JSON.stringify(arm.opened));
    check(Boolean(arm) && arm.opened && arm.opened.project === true, "and then the project inside it", arm && JSON.stringify(arm.opened));
    check(Boolean(arm) && arm.after && arm.after.real > 0, "real rows were in the DOM after the arm", arm && JSON.stringify(arm.after && { drawn: arm.after.drawn, real: arm.after.real }));
    check(rounds.length === ROUNDS, `every round produced a sample behind a folder the arm opened (${ROUNDS} asked)`, `${rounds.length} sample(s)`);
    check(
      rounds.every((r) => Number.isFinite(r.ms) && r.paints > 0 && r.board && r.board.drawn > 0),
      "each sample is a measured click-to-paint with a board beside it",
      rounds.map((r) => `${r.ms}ms/${r.paints}p drawn=${r.board && r.board.drawn}`).join(" "),
    );
    const errs = (json.phases.errors || []).filter((e) => e.name === "rowExpand");
    check(errs.length === 0, "the row-expand phase reported no error behind a collapsed folder", JSON.stringify(errs));
    await panel.stop();
    return { json, forced, arm, rounds };
  } finally {
    if (!KEEP) rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

// ---- ARM THREE: a board with no rows at all, which must still refuse -------------------------------------------
async function refuseHalf() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-click-empty-"));
  const repos = path.join(dir, "repos");
  try {
    // A SCAN ROOT WITH NOTHING IN IT: zero projects, zero sections, zero rows. The instrument must still reach its
    // click arm and refuse there in its own words (before the boot path could say "no section" it died on a Playwright
    // timeout, which is a crash rather than a refusal).
    mkdirSync(repos, { recursive: true });
    const panel = await startPanel({ dir, keep: true, root: ROOT, config: panelConfig(repos) });
    note(`empty sandbox ${panel.base} (scan root with no repository in it: no project, no row)`);
    const out = path.join(dir, "empty.json");
    const res = await measure(panel.base, out);
    const json = res.json;
    check(Boolean(json), "the instrument wrote its JSON on an empty board", res.ok ? "exit 0" : res.stderr.split("\n").slice(-2).join(" "));
    if (!json) return null;

    const arm = json.phases.rowArm || null;
    const rounds = (json.phases.rowExpand || []).filter((r) => typeof r.ms === "number");
    const err = (json.phases.errors || []).find((e) => e.name === "rowExpand");
    note(`arm: ${JSON.stringify({ armed: arm && arm.armed, how: arm && arm.how })}`);
    note(`error: ${JSON.stringify(err || null)}`);

    check(rounds.length === 0, "NO sample was taken on a board with no rows (a 0 ms reading would be a lie)", `${rounds.length} sample(s)`);
    check(json.phases.boot && json.phases.boot.sectionSeen === false, "the boot path reported a board with no section (not a crash)");
    check(Boolean(err), "the row-expand phase refused");
    check(
      Boolean(err) && String(err.error).startsWith("no real row on the board: []"),
      "the refusal is the instrument's own sentence, verbatim",
      err ? String(err.error).slice(0, 120) : "",
    );
    check(Boolean(arm) && arm.armed === false, "the arm reported it could not arm the board", JSON.stringify(arm && { armed: arm.armed, how: arm.how, before: arm.before }));
    check(Boolean(err) && String(err.error).includes("(arm:"), "the refusal names what the arm tried", err ? String(err.error).slice(-160) : "");
    await panel.stop();
    return { json, arm, err };
  } finally {
    if (!KEEP) rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

// ---- THE COST MODE: a 625-row board, read once, armed twice ---------------------------------------------------
// The arm cannot be repeatable until the BOARD is: 625 rows cost 36 min 45 s to read on this host, and every arm run
// before this one paid that price again. So the fixture, the boot and the read are measured once, and the arm is then
// taken TWICE against the same live panel. The second run's wall clock is the price of a repeatable arm; the first
// read is the price of the board, and it is paid once per warm sandbox lifetime.
const ELLIPSIS = String.fromCharCode(8230); // the panel's own "not read yet" verdict

async function boardReading(base) {
  const r = await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(60_000) });
  const state = await r.json();
  const rows = [];
  for (const p of state.projects || []) for (const w of p.worktrees || []) rows.push(w);
  const read = rows.filter((w) => w.verdict && w.verdict !== ELLIPSIS).length;
  let queue = null;
  try {
    const d = await (await fetch(`${base}/api/diagnostics`, { signal: AbortSignal.timeout(20_000) })).json();
    queue = { inFlight: d.scanQueue?.inFlight ?? null, size: d.scanQueue?.size ?? null, completed: d.scanQueue?.completed ?? null };
  } catch {
    /* the queue reading is beside the fact, never the fact */
  }
  return { projects: (state.projects || []).length, rows: rows.length, read, queue };
}

async function waitFullRead(base, { deadlineMs = 45 * 60 * 1000, stepMs = 5000, what = "every row read" } = {}) {
  const startedAt = Date.now();
  const timeline = [];
  let last = await boardReading(base);
  const settled = (b) => b.rows > 0 && b.read === b.rows && b.queue && b.queue.inFlight === 0 && b.queue.size === 0;
  const mark = () => timeline.push({ atMs: Date.now() - startedAt, projects: last.projects, rows: last.rows, read: last.read, queue: last.queue });
  mark();
  while (!settled(last) && Date.now() - startedAt < deadlineMs) {
    await new Promise((r) => setTimeout(r, stepMs));
    last = await boardReading(base);
    const prev = timeline[timeline.length - 1];
    if (!prev || prev.rows !== last.rows || prev.read !== last.read) mark();
  }
  return { settled: settled(last), ms: Date.now() - startedAt, ...last, timeline: timeline.slice(0, 4).concat(timeline.length > 8 ? timeline.slice(-4) : timeline.slice(4)) };
}

async function costHalf({ dir, rounds, warm }) {
  const repos = path.join(dir, "repos");
  const out = {};
  if (!warm) {
    const buildAt = Date.now();
    if (existsSync(path.join(repos, "arm-01"))) {
      note(`fixture already on disk at ${repos}, not rebuilt`);
      out.fixture = { built: false, dir, projects: FULL_PROJECTS, rows: FULL_PROJECTS * FULL_ROWS };
    } else {
      buildRepos(repos, { projects: FULL_PROJECTS, rows: FULL_ROWS });
      out.fixture = { built: true, dir, projects: FULL_PROJECTS, rows: FULL_PROJECTS * FULL_ROWS, ms: Date.now() - buildAt };
      note(`built ${FULL_PROJECTS} repositories x ${FULL_ROWS} rows (${FULL_PROJECTS * FULL_ROWS} rows) in ${Math.round(out.fixture.ms / 1000)}s`);
    }
  } else {
    out.fixture = { built: false, warm: true, dir, projects: FULL_PROJECTS, rows: FULL_PROJECTS * FULL_ROWS };
    note(`warm boot of the fixture at ${repos}`);
  }

  // THE FIRST READ IS THE PRICE OF THE BOARD, and it is timed on its own.
  const panel = await startPanel({
    dir,
    keep: true,
    reuseConfig: true,
    root: ROOT,
    freeze: { ageMs: 20 * 24 * 60 * 60 * 1000 },
    config: panelConfig(repos, { tierSeed: "recent" }),
  });
  note(`full-board sandbox ${panel.base} (dir ${dir})`);
  const board = await waitFullRead(panel.base);
  out.board = { ms: board.ms, projects: board.projects, rows: board.rows, read: board.read, settled: board.settled, timeline: board.timeline };
  note(
    `board: ${board.read} of ${board.rows} rows read, ${board.projects} project(s), in ${Math.round(board.ms / 1000)}s${board.settled ? "" : " (NOT settled)"}`,
  );
  check(board.rows > 0 && board.read === board.rows, "every row on the 625-row board carries a reading before the first arm", `${board.read} of ${board.rows}`);
  check(board.settled === true, "the scan queue was empty when the board was declared read", JSON.stringify(board.queue));

  // TWO ARMS ON THE SAME LIVE PANEL. The second one is the number this row exists for.
  const runA = await measure(panel.base, path.join(dir, "clicks-1.json"), { rounds, extra: ["--quiet-wait", "180000"] });
  note(`run 1: ${Math.round(runA.wallMs / 1000)}s, ${(runA.json?.phases?.rowExpand || []).filter((r) => typeof r.ms === "number").length} sample(s)`);
  const runB = await measure(panel.base, path.join(dir, "clicks-2.json"), { rounds, extra: ["--quiet-wait", "180000"] });
  note(`run 2: ${Math.round(runB.wallMs / 1000)}s, ${(runB.json?.phases?.rowExpand || []).filter((r) => typeof r.ms === "number").length} sample(s)`);
  out.runs = [
    { run: 1, wallMs: runA.wallMs, ok: runA.ok, json: path.join(dir, "clicks-1.json"), summary: runA.json?.phases?.clickSummary || null, allOpen: runA.json?.phases?.rowExpandAllOpen || null, errors: runA.json?.phases?.errors || [] },
    { run: 2, wallMs: runB.wallMs, ok: runB.ok, json: path.join(dir, "clicks-2.json"), summary: runB.json?.phases?.clickSummary || null, allOpen: runB.json?.phases?.rowExpandAllOpen || null, errors: runB.json?.phases?.errors || [] },
  ];
  check(runA.ok && Boolean(runA.json), "the first arm on the warm board wrote its JSON", runA.ok ? "exit 0" : String(runA.stderr).split("\n").slice(-2).join(" "));
  check(runB.ok && Boolean(runB.json), "the second arm on the same warm board wrote its JSON", runB.ok ? "exit 0" : String(runB.stderr).split("\n").slice(-2).join(" "));
  for (const [i, armRun] of [runA, runB].entries()) {
    const samples = (armRun.json?.phases?.rowExpand || []).filter((r) => typeof r.ms === "number");
    check(samples.length === rounds, `run ${i + 1} produced all ${rounds} samples`, `${samples.length} sample(s)`);
    check(
      samples.every((s) => s.board && s.board.rowsInState === board.rows),
      `run ${i + 1} measured on the full board (${board.rows} rows in state)`,
      samples.map((s) => s.board && s.board.rowsInState).join(","),
    );
    const allOpen = armRun.json?.phases?.rowExpandAllOpen || null;
    check(Boolean(allOpen) && !allOpen.skipped && allOpen.allSectionsOpen === true, `run ${i + 1} took a number with every section open`, allOpen && `${allOpen.expandedProjects} of ${allOpen.projectsInState} expanded`);
  }
  const comparable = out.runs[1].summary?.comparable || null;
  check(Boolean(comparable) && Number.isFinite(comparable.ms), "run 2 names a comparable quiet reading", JSON.stringify(comparable));
  note(`run 2 comparable: ${JSON.stringify(comparable)}`);
  note(`run 2 quiet set: ${JSON.stringify(out.runs[1].summary?.quiet || null)}`);
  note(`run 2 busy set: ${JSON.stringify(out.runs[1].summary?.busy || null)}`);

  await panel.stop();
  return out;
}

const armed = await armHalf();
const folded = await folderHalf();
const refused = await refuseHalf();
let cost = null;
if (FULL_BOARD) {
  if (!DIR_OPT) {
    console.log("FAIL  --full-board needs --dir <sandbox> (the fixture is not deleted for you: the warm board is the point)");
    failures += 1;
    checks += 1;
  } else {
    cost = await costHalf({ dir: path.resolve(DIR_OPT), rounds: RUN_ROUNDS, warm: WARM });
  }
} else if (DIR_OPT || WARM) {
  console.log("      (--dir/--warm only mean something with --full-board; ignored)");
}

const summary = {
  at: new Date().toISOString(),
  version: JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version,
  head: git(ROOT, ["rev-parse", "--short=8", "HEAD"]),
  rounds: ROUNDS,
  armed: armed && {
    arm: armed.arm,
    samples: armed.rounds.map((r) => ({ round: r.round, ms: r.ms, taskMs: r.taskMs, layoutMs: r.layoutMs, board: r.board, quiet: r.quiet, quietWhy: r.quietWhy, scanBefore: r.scanBefore, scanAfter: r.scanAfter })),
    clickSummary: armed.summary,
    allOpen: armed.allOpen,
  },
  folded: folded && {
    forcedFolder: folded.forced,
    arm: folded.arm,
    samples: folded.rounds.map((r) => ({ round: r.round, ms: r.ms, paints: r.paints, board: r.board })),
  },
  refused: refused && { arm: refused.arm, err: refused.err },
  cost,
  checks,
  failures,
};
if (JSON_OUT) {
  mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true });
  writeFileSync(JSON_OUT, JSON.stringify(summary, null, 1), "utf8");
}
console.log(`\n${failures ? "FAIL" : "OK"}  ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
