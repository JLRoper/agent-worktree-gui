// THE CLICK INSTRUMENT ARMS ITSELF, AND STILL REFUSES A BOARD WITH NOTHING TO PRESS.
//
//   node tools/verify-click-arm.mjs [--keep] [--json <file>]
//
// WHAT THIS GUARDS. tools/measure-main-loop.mjs ran TWICE at 625 of 625 rows and both attempts died on its own
// precondition, verbatim `no real row on the board: []` (queue row 1527, PR #1607). The board was full and the DOM
// was empty, because a fresh page draws a `tr.row` only under an OPEN project section, and the phase that walked one
// open (`folds`) is skipped by `--only clicks`: the arm asked for a row the page had never been given a reason to
// draw. The repair is in the harness, not the page (the shipped default section state stays closed), and it has two
// halves that must hold together:
//
//   1. ARMED. A board with rows but no open section is armed before the click: the harness opens the folder, opens
//      the project carrying the most real rows, and WAITS until those rows are drawn. On a board that is one click
//      away from working, the instrument must produce samples - not an error.
//   2. REFUSED. A board with NO rows at all must still refuse in the same sentence rather than publish a 0 ms
//      sample. An arm that always "succeeds" would turn the precondition into a number nobody can trust.
//
// Both shapes are booted here on sandboxes of their own (a throwaway repo with hand-cut worktrees, and a scan root
// with nothing in it), with their own PANEL_CONFIG, port and logs, and an apiServer pointed at a dead port. The live
// panel and the live gateway are never touched. Without a Playwright install the script says BROWSER-HALF-NOT-RUN and
// exits 2 rather than passing on a half that never ran.
//
// Exit code: 0 every check passes, 1 a check failed, 2 no browser half.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { loadPlaywright, notRun } from "./browser.mjs";
import { ROOT, git, startPanel } from "./panel-testkit.mjs";

const run = promisify(execFile);
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const KEEP = argv.includes("--keep");
const JSON_OUT = opt("--json", "");
const ROUNDS = 2;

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
  git(where, ["-c", "user.name=verify", "-c", "user.email=verify@localhost", "commit", "-q", "-m", message]);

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
async function measure(base, outFile) {
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      [path.join(ROOT, "tools/measure-main-loop.mjs"), "--base", base, "--only", "clicks", "--click-rounds", String(ROUNDS), "--viewport", "1440x900", "--out", outFile],
      { cwd: ROOT, timeout: 600_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
    );
    return { ok: true, stdout, stderr, json: JSON.parse(readFileSync(outFile, "utf8")) };
  } catch (err) {
    let json = null;
    if (existsSync(outFile)) {
      try {
        json = JSON.parse(readFileSync(outFile, "utf8"));
      } catch {
        /* an unreadable JSON is reported as the child's own failure */
      }
    }
    return { ok: false, stdout: err.stdout || "", stderr: err.stderr || String(err.message || err), json };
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
    note(`samples: ${JSON.stringify(rounds.map((r) => ({ round: r.round, ms: r.ms, rows: r.board && r.board.rowsInState, drawn: r.board && r.board.drawn, liveRuns: r.board && r.board.liveRuns })))}`);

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
    const errs = (json.phases.errors || []).filter((e) => e.name === "rowExpand");
    check(errs.length === 0, "the row-expand phase reported no error on a board that has rows", JSON.stringify(errs));
    await panel.stop();
    return { json, arm, rounds };
  } finally {
    if (!KEEP) rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

// ---- ARM TWO: a board with no rows at all, which must still refuse ---------------------------------------------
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

const armed = await armHalf();
const refused = await refuseHalf();

const summary = {
  at: new Date().toISOString(),
  version: JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version,
  head: git(ROOT, ["rev-parse", "--short=8", "HEAD"]),
  rounds: ROUNDS,
  armed: armed && {
    arm: armed.arm,
    samples: armed.rounds.map((r) => ({ round: r.round, ms: r.ms, taskMs: r.taskMs, layoutMs: r.layoutMs, board: r.board })),
  },
  refused: refused && { arm: refused.arm, err: refused.err },
  checks,
  failures,
};
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(summary, null, 1), "utf8");
console.log(`\n${failures ? "FAIL" : "OK"}  ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
