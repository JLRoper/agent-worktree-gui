// tools/capture-turnover-released.mjs - the photograph of a released turnover entry (queue row 1390).
//
//   node tools/capture-turnover-released.mjs --out docs/assets/turnover-released
//
// WHY A PICTURE AT ALL. The row's claim is about a DRAWING: a released entry is one grey row - the branch, the word
// `released`, the pull request's page - and never a sentence, and it is not in the gone table. A character count
// (tools/turnover-release.mjs --measure) proves the sentences are shorter; it cannot show that the row reads as one line
// of three facts. This takes that picture from the panel's own page, on a fixture whose shape is the defect: six
// turnover names whose branches were merged into main and deleted, one that still exists, and no hand-written board
// record anywhere - the page draws from the same snapshot it always reads.
//
// THE FIXTURE IS THE SHAPE, not a mock: a real repository, a real bare remote, six branches that are really created,
// really merged into main and really deleted (that is what a merged pull request does here), and the release stamps
// written where a save would write them (the store's config.json). The panel's own turnover check reads those refs, so
// `released` in the picture is the resolver's answer, not a fixture flag.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPlaywright, openPage } from "./browser.mjs";
import { git, startPanel, waitFor, waitForState } from "./panel-testkit.mjs";
import { captureDir } from "./capture-dir.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const OUT = captureDir("turnover-released", "docs/assets/turnover-released");
const PROJECT = "released-demo";
const MERGED_AT = "2026-12-17T01:10:10.000Z";

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-NOT-RUN  the released row was not photographed.");
  console.log("  re-run with a Playwright install, e.g. PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/capture-turnover-released.mjs");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

// ---- the fixture -------------------------------------------------------------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wag-released-capture-"));
const repo = path.join(dir, "repos", PROJECT);
const remote = path.join(dir, "remote.git");
mkdirSync(repo, { recursive: true });
mkdirSync(remote, { recursive: true });
git(remote, ["init", "-q", "--bare", "-b", "main"]);
git(repo, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# released row sandbox\n", "utf8");
git(repo, ["add", "-A"]);
git(repo, ["commit", "-q", "-m", "seed the sandbox repo"]);
git(repo, ["remote", "add", "origin", remote]);
git(repo, ["push", "-q", "-u", "origin", "main"]);

// SIX LANDED CONTAINERS: each one really worked on a branch, really merged into main, and the branch was really deleted
// afterwards. That is exactly what the host does to a merged pull request's head, and it is why the name is left holding
// nothing.
const LANDED = [
  { branch: "20261210_0900_KEY-741984_settingsPersist", file: "settings.txt", pr: 1294 },
  { branch: "20261211_0151_KEY-741984_looksPersist", file: "looks.txt", pr: 1301 },
  { branch: "20261212_1040_KEY-741984_rowDrag", file: "drag.txt", pr: 1310 },
  { branch: "20261214_1215_KEY-741984_chartFold", file: "fold.txt", pr: 1322 },
  { branch: "20261215_0830_KEY-741984_consoleClear", file: "clear.txt", pr: 1338 },
  { branch: "20261216_1600_KEY-741984_settingsTabs", file: "tabs.txt", pr: 1345 },
];
for (const landed of LANDED) {
  git(repo, ["checkout", "-q", "-b", landed.branch, "main"]);
  writeFileSync(path.join(repo, landed.file), `work on ${landed.file}\n`, "utf8");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", `${landed.branch}: the work`]);
  git(repo, ["push", "-q", "-u", "origin", landed.branch]);
  git(repo, ["checkout", "-q", "main"]);
  // The merge that lands it, then the head is gone - the shape the host leaves behind on a squash merge.
  git(repo, ["merge", "-q", "--no-ff", "-m", `Merge ${landed.branch}`, landed.branch]);
  git(repo, ["push", "-q", "origin", "main"]);
  git(repo, ["push", "-q", "origin", "--delete", landed.branch]);
  git(repo, ["branch", "-D", landed.branch]);
}

// ONE CONTAINER STILL IN USE, so the picture shows the two states side by side rather than a list where nothing resolves.
const LIVE = "20261222_0447_KEY-741984_stillOpenWork";
git(repo, ["checkout", "-q", "-b", LIVE, "main"]);
writeFileSync(path.join(repo, "open.txt"), "work in flight\n", "utf8");
git(repo, ["add", "-A"]);
git(repo, ["commit", "-q", "-m", "work in flight"]);
git(repo, ["push", "-q", "-u", "origin", LIVE]);
git(repo, ["checkout", "-q", "main"]);

const panel = await startPanel({
  dir,
  config: {
    scanRoots: [path.join(dir, "repos").replace(/\\/g, "/")],
    projects: [
      {
        name: PROJECT,
        path: repo.replace(/\\/g, "/"),
        mainBranch: "main",
        // The list a save writes: the live name, and the six names carrying the release stamp a landing leaves.
        turnoverBranches: [
          { branch: LIVE },
          ...LANDED.map((landed) => ({ branch: landed.branch, releasedAt: MERGED_AT, releasedPr: landed.pr })),
        ],
        turnoverPolicy: "free",
      },
    ],
    assistant: { enabled: false },
  },
});

const cleanup = async () => {
  await panel.stop?.();
  rmSync(dir, { recursive: true, force: true });
};

const readProject = async () => {
  const st = await fetch(`${panel.base}/api/state`).then((r) => r.json());
  return (st.projects || []).find((p) => p.name === PROJECT) || null;
};

const shaped = await waitForState(
  panel.base,
  (snap) => {
    const p = (snap.projects || []).find((x) => x.name === PROJECT);
    return Boolean(p && Array.isArray(p.turnoverReleased) && p.turnoverReleased.length === LANDED.length && (p.turnoverBranches || []).length === 1);
  },
  "the project's released entries",
  { timeout: 90_000 },
);
const measured = await readProject();
if (!shaped) {
  console.log("RELEASED-NOT-READ  the state read did not carry the six released entries; nothing was photographed.");
  console.log(`  offered: ${JSON.stringify((measured?.turnoverBranches || []).map((r) => r.branch))}`);
  console.log(`  absent: ${JSON.stringify((measured?.turnoverAbsent || []).map((r) => r.branch))}`);
  console.log(`  released: ${JSON.stringify((measured?.turnoverReleased || []).map((r) => r.branch))}`);
  await cleanup();
  process.exit(2);
}
console.log(`state read: ${(measured.turnoverBranches || []).length} offered, ${(measured.turnoverAbsent || []).length} absent, ${(measured.turnoverReleased || []).length} released`);
for (const row of measured.turnoverReleased) console.log(`  released ${row.branch} -> #${row.releasedPr} ${row.releasedAt}${row.prUrl ? `  ${row.prUrl}` : "  (no PR page: no host mapping in the sandbox)"}`);

// ---- the photographs ----------------------------------------------------------------------------------------------
const shots = [];
const result = await pw.chromium.launch();
try {
  const context = await result.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await openPage(page, panel.base);
  await page.waitForSelector("#projects", { state: "attached", timeout: 30_000 });
  await page.waitForSelector(`section.project[data-project="${PROJECT}"]`, { state: "attached", timeout: 90_000 });
  const head = `section.project[data-project="${PROJECT}"] .project-head[data-toggle-project]`;
  if ((await page.locator(head).first().getAttribute("aria-expanded")) !== "true") await page.locator(head).first().click();
  await page.waitForFunction(() => document.querySelectorAll("tr.row[data-key]").length >= 1, null, { timeout: 90_000 });

  // The chip is the reader's own control, pressed once: the bar opens and its own read answers.
  await page.click(`[data-turnover-chip="${PROJECT}"]`);
  await page.waitForSelector(`[data-turnover-bar="${PROJECT}"]`, { state: "attached", timeout: 60_000 });
  await waitFor(() => page.locator(`[data-turnover-released-row]`).count().then((n) => n === LANDED.length), {
    timeoutMs: 45_000,
    what: "the released rows drawn",
    silent: true,
  });
  await page.waitForTimeout(300);

  const barText = (await page.locator(`[data-turnover-bar="${PROJECT}"] [data-turnover-status]`).innerText()).trim();
  const drawn = await page.evaluate((name) => {
    const bar = document.querySelector(`[data-turnover-bar="${name}"]`);
    const rows = [...(bar?.querySelectorAll("[data-turnover-released-row]") || [])];
    return {
      text: (bar?.innerText || "").replace(/\s+/g, " ").trim(),
      chars: (bar?.innerText || "").length,
      released: rows.map((el) => el.innerText.replace(/\s+/g, " ").trim()),
      goneRows: bar?.querySelectorAll("[data-turnover-gone-row]")?.length || 0,
      goneToggle: bar?.querySelector("[data-turnover-gone-toggle]")?.innerText || "",
      links: rows.map((el) => el.querySelector("a")?.getAttribute("href") || ""),
    };
  }, PROJECT);

  const shot = async (name, target) => {
    const file = path.join(OUT, name);
    if (target === "bar") await page.locator(`[data-turnover-bar="${PROJECT}"]`).screenshot({ path: file });
    else await page.locator(`section.project[data-project="${PROJECT}"]`).screenshot({ path: file });
    shots.push(file);
    return file;
  };
  await shot("turnover-released-bar.png", "bar");
  await shot("turnover-released-project.png", "project");

  console.log("");
  console.log(`status line   ${barText}`);
  console.log(`bar text      ${drawn.chars} characters, drawn`);
  console.log(`released rows ${drawn.released.length}, one line each:`);
  for (const line of drawn.released) console.log(`  ${line}`);
  console.log(`gone rows     ${drawn.goneRows} drawn${drawn.goneToggle ? ` (toggle reads "${drawn.goneToggle}")` : " and no toggle: nothing vanished on this fixture"}`);
  console.log(`pr links      ${drawn.links.filter(Boolean).length} of ${drawn.links.length} (the sandbox maps no host, so the number prints without a page)`);
  console.log("");
  for (const file of shots) console.log(`shot ${file}`);
} finally {
  await result.close();
  await cleanup();
}
