#!/usr/bin/env node
// tools/verify-sweep-press.mjs - THE SWEEP'S PRESS ON THE PANEL, proved from the page at the board's own 1440x900.
//
// HARNESS: LIVE GATE            tracks main: `npm run verify:sweep-press`
//
//   node tools/verify-sweep-press.mjs [--shots <dir>]
//
// WHAT THIS GATE IS FOR (queue row 1719). Row 1710 landed the sweep of treeless local branches whose work has landed as
// `npm run sweep:branches`: a dry run, an audit, and an `--apply --plan` that re-measures every row. It had no press on
// the panel, so the chip that says "N turnover branches with no tree" was a number a reader could do nothing about
// from the surface that showed it. This gate drives the press that fixes that, and it measures the four things the row
// asks for:
//
//   1. THE PRESS IS DRAWN, beside the container count, as a real control with a box: the reader's own chip line carries
//      a `sweep...` button whose sentence says what it will and will not do.
//   2. THE FIRST PRESS IS A DRY RUN AND CHANGES NOTHING. One click opens the bar; the bar's block is the dry run's own
//      text, compared line for line with what the route answers (which is the text `npm run sweep:branches` prints -
//      test/sweep-branches-route.test.js pins that equality against the command's stdout). Every branch still resolves
//      at the tip it had, read from git after the click.
//   3. THE LIST NAMES EACH BRANCH WITH ITS PROOF, and a kept branch's refusal is on screen VERBATIM - the dirty tree's
//      sentence is the tool's own, character for character, and the branch a worktree stands on says where.
//   4. THE SECOND PRESS IS THE SWEEP. The bar's remove control posts the plan the dry run named; pile 1 leaves, every
//      kept branch stays at its own tip, the dirty tree keeps its uncommitted bytes, and the bar's own lines become the
//      press's answer (removed / REFUSED, the command's words).
//
// Sandbox only, like every gate here: a throwaway clone with hand-cut branches and worktrees, its own PANEL_CONFIG and
// data directory, and an apiServer pointed at a dead port. The live panel and the live gateway are never touched, and no
// real branch of this repo is ever a candidate: the fixture is the only checkout the press can see.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { ROOT, freePort, git, ran, startPanel } from "./panel-testkit.mjs";

const args = process.argv.slice(2);
const shotArg = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const HERE = import.meta.dirname;
const SHOTS = shotArg ? path.resolve(shotArg) : path.join(HERE, "..", ".shots", "sweep-press");
mkdirSync(SHOTS, { recursive: true });

let checks = 0;
let failures = 0;
const results = [];
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);

const BRANCHES = {
  squash: "squash/topic",
  unique: "only/work",
  dirty: "dirty/branch",
  container: "wtgui/sweepFixture-9f2a1c",
};
const gitPath = (p) => String(p).split(String.fromCharCode(92)).join("/");

function buildFixture(dir) {
  const origin = path.join(dir, "origin");
  const work = path.join(dir, "work");
  mkdirSync(origin, { recursive: true });
  git(origin, ["init", "-q", "--bare", "-b", "main"]);
  git(dir, ["clone", "-q", origin, work]);
  const write = (name, text) => writeFileSync(path.join(work, name), text);
  write("a.txt", "one\n");
  write("b.txt", "b1\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "first"]);
  git(work, ["push", "-q", "-u", "origin", "main"]);
  // 1. A SQUASH LANDING: ancestry says unmerged, the bytes are on main.
  git(work, ["checkout", "-q", "-b", BRANCHES.squash, "main"]);
  write("a.txt", "two\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "feat: the squash topic"]);
  git(work, ["checkout", "-q", "main"]);
  write("a.txt", "two\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "feat: the squash topic (rewritten on main)"]);
  git(work, ["push", "-q", "origin", "main"]);
  // 2. WORK NOBODY LANDED: kept as the only copy.
  git(work, ["checkout", "-q", "-b", BRANCHES.unique, "main"]);
  write("c.txt", "unique\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "wip: never landed"]);
  git(work, ["checkout", "-q", "main"]);
  // 3. THE PROJECT'S TURNOVER BRANCH, standing with no worktree: it is what the header's "1 turnover branch with no
  //    tree" chip counts, and the press this gate drives sits beside that chip.
  git(work, ["checkout", "-q", "-b", BRANCHES.container, "main"]);
  write("k.txt", "container line\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "chore: the container line"]);
  git(work, ["checkout", "-q", "main"]);
  // 4. A DIRTY TREE: kept by the fact that matters, and the refusal this gate reads off the screen.
  const dirtyTree = path.join(dir, "dirty-tree");
  git(work, ["worktree", "add", "-q", "-b", BRANCHES.dirty, dirtyTree, "main"]);
  writeFileSync(path.join(dirtyTree, "a.txt"), "one dirty\n");
  return { work, dirtyTree };
}

const playwright = loadPlaywright();
if (!playwright) {
  console.log(notRun("the sweep's press", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)"));
  process.exit(2);
}

const dir = mkdtempSync(path.join(tmpdir(), "wtgui-sweep-press-"));
const { work, dirtyTree } = buildFixture(dir);
const token = "sweep-press-gate";
const panel = await startPanel({
  dir,
  token,
  config: {
    scanRoots: [path.join(dir, "repos")],
    projects: [
      {
        name: "sweep-proof",
        path: work,
        remote: "origin",
        mainBranch: "main",
        turnoverBranches: [{ branch: BRANCHES.container, key: "" }],
      },
    ],
    fetchSeconds: 3600,
    refreshSeconds: 3600,
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    apiServer: { url: `http://127.0.0.1:${await freePort()}`, key: "sandbox-key" },
    assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
  },
});
note(`sandbox panel ${panel.base} (pid ${panel.pid})`);
note(`fixture checkout ${work}`);

const tipsOf = (names) => Object.fromEntries(names.map((name) => [name, git(work, ["rev-parse", `refs/heads/${name}`])]));
const WATCHED = [BRANCHES.squash, BRANCHES.unique, BRANCHES.dirty, BRANCHES.container];
const before = tipsOf(WATCHED);
const dirtyBefore = String(readFileSync(path.join(dirtyTree, "a.txt"), "utf8"));

let shotRun = null;
try {
  await withBrowser(async ({ page, pageErrors }) => {
    const SEL = (project) => `section.project[data-project="${project}"]`;
    await openPage(page, panel.base, { selector: SEL("sweep-proof") });
    await page.setViewportSize({ width: 1440, height: 900 });
    // The board draws a project header from its own rows; wait for the chip line itself.
    await page.waitForSelector(`${SEL("sweep-proof")} [data-chips]`, { timeout: 60_000 });
    await page.waitForSelector(`${SEL("sweep-proof")} [data-sweep-project]`, { timeout: 60_000 });
    await page.evaluate(() => {
      const sec = document.querySelector('section.project[data-project="sweep-proof"]');
      if (sec && sec.classList.contains("collapsed")) sec.querySelector(".project-head")?.click();
    }).catch(() => {});

    // ---- 1. THE PRESS IS DRAWN, beside the count, as a real control --------------------------------------------
    const strip = await page.evaluate(() => {
      const sec = document.querySelector('section.project[data-project="sweep-proof"]');
      const chips = sec?.querySelector("[data-chips]");
      const btn = sec?.querySelector("[data-sweep-project]");
      const capsule = [...(chips?.children || [])].find((c) => /turnover branch(es)? with no tree/.test(c.textContent || ""));
      const box = btn?.getBoundingClientRect();
      return {
        capsule: capsule ? (capsule.textContent || "").trim() : "",
        label: btn ? (btn.textContent || "").trim() : "",
        title: btn ? btn.getAttribute("title") || "" : "",
        aria: btn ? btn.getAttribute("aria-label") || "" : "",
        expanded: btn ? btn.getAttribute("aria-expanded") : null,
        box: box ? { w: Math.round(box.width), h: Math.round(box.height) } : null,
        rightOfCapsule: Boolean(capsule && box && box.left >= capsule.getBoundingClientRect().left),
      };
    });
    check(Boolean(strip.capsule), "the header draws the count the press answers", strip.capsule);
    check(strip.label === "sweep..." && strip.box && strip.box.w >= 40 && strip.box.h >= 14, "a real sweep control is drawn beside it, with a box", `${strip.label} ${JSON.stringify(strip.box)}`);
    check(/NOTHING is removed until you press the bar's remove control/.test(strip.title), "its sentence says what it will and will not do", strip.title.slice(0, 90));
    check(strip.expanded === "false", "it starts closed", String(strip.expanded));
    check(strip.rightOfCapsule, "it sits at or to the right of the count, on the same line", JSON.stringify(strip.box));
    await page.screenshot({ path: path.join(SHOTS, "01-press-in-the-chips-1440.png") });

    // ---- 2. THE FIRST PRESS: a dry run, and its text is the route's --------------------------------------------
    const routeAnswer = await page.evaluate(() => fetch("/api/sweep/branches?project=sweep-proof").then((r) => r.json()));
    await page.click(`${SEL("sweep-proof")} [data-sweep-project]`);
    await page.waitForSelector(`${SEL("sweep-proof")} [data-sweep-bar]`, { timeout: 30_000 });
    await page
      .waitForFunction(
        () => {
          const pre = document.querySelector('section.project[data-project="sweep-proof"] [data-sweep-plan]');
          return Boolean(pre && /PILE 1 - landed/.test(pre.textContent || ""));
        },
        { timeout: 120_000 },
      )
      .catch(() => {});
    const drawn = await page.evaluate(() => {
      const sec = document.querySelector('section.project[data-project="sweep-proof"]');
      const bar = sec?.querySelector("[data-sweep-bar]");
      const pre = bar?.querySelector("[data-sweep-plan]");
      const status = bar?.querySelector("[data-sweep-status]");
      const go = bar?.querySelector("[data-sweep-apply]");
      const box = pre?.getBoundingClientRect();
      const goBox = go?.getBoundingClientRect();
      return {
        text: pre ? pre.textContent || "" : "",
        status: status ? (status.textContent || "").trim() : "",
        goLabel: go ? (go.textContent || "").trim() : "",
        goDisabled: Boolean(go && go.disabled),
        goTitle: go ? go.getAttribute("title") || "" : "",
        preBox: box ? { w: Math.round(box.width), h: Math.round(box.height) } : null,
        goBox: goBox ? { w: Math.round(goBox.width), h: Math.round(goBox.height) } : null,
        preScrolls: pre ? pre.scrollHeight > pre.clientHeight + 1 : false,
        aria: sec?.querySelector("[data-sweep-project]")?.getAttribute("aria-expanded"),
      };
    });
    const wantLines = (routeAnswer.lines || []).join("\n");
    check(drawn.text === wantLines, "the bar's block IS the dry run's text, line for line with the route's answer", `${drawn.text.length} chars vs ${wantLines.length}`);
    check(/nothing has been removed/.test(drawn.status), "the bar says, on its own line, that nothing has been removed", drawn.status);
    check(/removable now \(pile 1\)/.test(drawn.status), "…and how many the press would remove", drawn.status.slice(0, 120));
    check(Boolean(drawn.preBox && drawn.preBox.w > 400 && drawn.preBox.h > 40), "the plan is drawn as a real block at 1440", JSON.stringify(drawn.preBox));
    check(drawn.aria === "true", "the press reads as open while its bar is up", String(drawn.aria));
    // 3. EACH BRANCH IS NAMED WITH ITS PROOF, and a kept branch's refusal is the tool's own sentence.
    const squashRow = (routeAnswer.rows || []).find((r) => r.branch === BRANCHES.squash);
    check(Boolean(squashRow && squashRow.deletable === "sweep"), "the squash landing is pile 1 in the drawn plan", squashRow?.why || "missing");
    check(drawn.text.includes(`  ${BRANCHES.squash}: ${squashRow?.why || ""}`), "…and its own line carries the proof beside the name", `  ${BRANCHES.squash}: ${String(squashRow?.why || "").slice(0, 60)}`);
    const dirtyNeedle = `  ${BRANCHES.dirty}: its tree has uncommitted changes (${gitPath(dirtyTree)})`;
    check(drawn.text.includes(dirtyNeedle), "a branch kept by a dirty tree shows the tool's refusal verbatim, on the screen", dirtyNeedle);
    check(/^  main: a worktree stands on it \(/.test(drawn.text.split("\n").find((one) => one.startsWith("  main:")) || ""), "a branch a worktree stands on is kept, and the line says where", drawn.text.split("\n").find((one) => one.startsWith("  main:")) || "");
    check(!drawn.goDisabled && /^remove 1 branch$/.test(drawn.goLabel), "the second press names the ONE branch it would remove", `${drawn.goLabel}, disabled=${drawn.goDisabled}`);
    check(/re-measured first/.test(drawn.goTitle), "…and its sentence says every row is re-measured", drawn.goTitle.slice(0, 80));
    await page.locator(`${SEL("sweep-proof")} [data-sweep-bar]`).screenshot({ path: path.join(SHOTS, "02-the-dry-run-drawn-1440.png") });
    await page.screenshot({ path: path.join(SHOTS, "03-the-dry-run-in-the-board-1440.png") });

    // THE FIRST PRESS CHANGED NOTHING: git, not the page, is the witness.
    const afterDry = tipsOf(WATCHED);
    check(JSON.stringify(afterDry) === JSON.stringify(before), "the first press changed nothing: every branch still resolves at its own tip", JSON.stringify(afterDry) === JSON.stringify(before) ? "4 tips unchanged" : `${JSON.stringify(before)} -> ${JSON.stringify(afterDry)}`);
    check(String(readFileSync(path.join(dirtyTree, "a.txt"), "utf8")) === dirtyBefore, "the dirty tree still holds its uncommitted bytes after the dry run");

    // ---- 4. THE SECOND PRESS IS THE SWEEP ----------------------------------------------------------------------
    await page.click(`${SEL("sweep-proof")} [data-sweep-apply]`);
    await page
      .waitForFunction(
        () => {
          const pre = document.querySelector('section.project[data-project="sweep-proof"] [data-sweep-plan]');
          return Boolean(pre && /sweep-landed-branches: removed \d+/.test(pre.textContent || ""));
        },
        { timeout: 120_000 },
      )
      .catch(() => {});
    const pressed = await page.evaluate(() => {
      const bar = document.querySelector('section.project[data-project="sweep-proof"] [data-sweep-bar]');
      const pre = bar?.querySelector("[data-sweep-plan]");
      const status = bar?.querySelector("[data-sweep-status]");
      const go = bar?.querySelector("[data-sweep-apply]");
      return {
        text: pre ? pre.textContent || "" : "",
        status: status ? (status.textContent || "").trim() : "",
        goLabel: go ? (go.textContent || "").trim() : "",
        goDisabled: Boolean(go && go.disabled),
      };
    });
    check(/sweep-landed-branches: removed 1, refused 0/.test(pressed.text), "the press's own line: removed 1, refused 0", (pressed.text.match(/sweep-landed-branches: removed [^\n]*/) || [""])[0]);
    check(/  removed squash\/topic: removed - /.test(pressed.text), "the removed branch is named, in the command's words", (pressed.text.match(/  removed [^\n]*/) || [""])[0].slice(0, 110));
    check(/removed 1, refused 0/.test(pressed.status), "the bar's sentence says what the press did", pressed.status.slice(-90));
    check(pressed.goDisabled && /nothing left to remove/.test(pressed.goLabel), "the control cannot be pressed a third time", `${pressed.goLabel}, disabled=${pressed.goDisabled}`);
    const afterPress = tipsOf([BRANCHES.unique, BRANCHES.dirty, BRANCHES.container]);
    check(
      afterPress[BRANCHES.unique] === before[BRANCHES.unique] && afterPress[BRANCHES.dirty] === before[BRANCHES.dirty] && afterPress[BRANCHES.container] === before[BRANCHES.container],
      "every kept branch is still there, at its own tip",
      Object.entries(afterPress).map(([k, v]) => `${k} ${String(v).slice(0, 7)}`).join(" · "),
    );
    check(ran(work, ["rev-parse", "--verify", "--quiet", `refs/heads/${BRANCHES.squash}`]) === false, "the pile-1 branch is gone from the checkout");
    check(String(readFileSync(path.join(dirtyTree, "a.txt"), "utf8")) === dirtyBefore, "the dirty tree's bytes survived the press");
    await page.locator(`${SEL("sweep-proof")} [data-sweep-bar]`).screenshot({ path: path.join(SHOTS, "04-the-press-answer-1440.png") });
    await page.screenshot({ path: path.join(SHOTS, "05-after-the-press-1440.png") });
    check(pageErrors.length === 0, "the page threw nothing while the press ran", pageErrors.join(" | ") || "no page errors");
    shotRun = { screenshots: SHOTS };
  }, { viewport: { width: 1440, height: 900 } });
} finally {
  panel.stop();
  for (const tree of [dirtyTree]) {
    try {
      git(work, ["worktree", "remove", "--force", tree]);
    } catch {
      // the directory removal below is the real cleanup
    }
  }
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // a fixture Windows still holds is the reaper's problem, not this gate's
  }
}

console.log("");
console.log(`${checks - failures}/${checks} checks pass`);
if (shotRun) note(`screenshots: ${shotRun.screenshots}`);
process.exit(failures ? 1 : 0);
