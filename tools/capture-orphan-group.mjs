// tools/capture-orphan-group.mjs - the photograph set for the orphan group (queue row 1175).
//
//   node tools/capture-orphan-group.mjs --out docs/assets/orphan-group
//
// WHY IT EXISTS. The regression this row repairs was a picture: about twenty `container` rows in agent-worktree-gui's
// chart, every one of them a branch that existed only on the remote, none of them running anything, each drawn as if
// a feature waited there. A sentence saying "they are folded now" is not evidence; this is the same page, on a
// fixture with exactly that shape, photographed folded, open, and behind its delete card.
//
// THE FIXTURE IS THE SHAPE, not a mock: a real repository with a real bare remote, three branches pushed to it and
// then deleted locally (remote-only, the twenty rows' shape), one branch that exists only locally (a container before
// its first push - it must keep its own row), and one branch with a worktree standing on it (a container in use - it
// must keep its own row too). The panel's own turnover pass reads those refs and stamps the facts the page folds on;
// nothing here writes a facts record by hand.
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
const OUT = captureDir("orphan-group", "docs/assets/orphan-group");
const PROJECT = "orphan-demo";

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-NOT-RUN  the orphan group was not photographed.");
  console.log("  re-run with a Playwright install, e.g. PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/capture-orphan-group.mjs");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

// ---- the fixture -------------------------------------------------------------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wag-orphan-capture-"));
const repo = path.join(dir, "repos", PROJECT);
const remote = path.join(dir, "remote.git");
mkdirSync(repo, { recursive: true });
mkdirSync(remote, { recursive: true });
git(remote, ["init", "-q", "--bare", "-b", "main"]);
git(repo, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# orphan group sandbox\n", "utf8");
git(repo, ["add", "-A"]);
git(repo, ["commit", "-q", "-m", "seed the sandbox repo"]);
git(repo, ["remote", "add", "origin", remote]);
git(repo, ["push", "-q", "-u", "origin", "main"]);

// Three REMOTE-ONLY turnover branches: pushed, then their local heads deleted. This is the twenty rows' shape.
const ORPHANS = [
  { branch: "20261203_2250_KEY-741984_cleanupChipApply", file: "chip.txt", subject: "the chip apply landed weeks ago", commits: 4 },
  { branch: "20261204_0900_KEY-741984_clarifyPopupAnswer", file: "clarify.txt", subject: "the clarify popup answer", commits: 8 },
  { branch: "20261205_1100_KEY-741984_initiativesSelect", file: "initiatives.txt", subject: "initiatives select", commits: 2 },
];
for (const orphan of ORPHANS) {
  git(repo, ["checkout", "-q", "-b", orphan.branch, "main"]);
  for (let i = 1; i <= orphan.commits; i += 1) {
    writeFileSync(path.join(repo, orphan.file), `line ${i}\n`, "utf8");
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-q", "-m", i === orphan.commits ? orphan.subject : `work on ${orphan.file}, step ${i}`]);
  }
  git(repo, ["push", "-q", "-u", "origin", orphan.branch]);
  git(repo, ["checkout", "-q", "main"]);
  git(repo, ["branch", "-D", orphan.branch]);
}
// The ones that must KEEP their own row: a local-only head, and a worktree standing on its branch.
const LOCAL_ONLY = "20261217_0417_KEY-741984_queueReadCheap";
git(repo, ["branch", LOCAL_ONLY, "main"]);
const STANDING = "20261210_2105_KEY-741984_clarifyQueue";
const standingTree = path.join(repo, ".worktrees", "standing-container");
git(repo, ["worktree", "add", "-q", "-b", STANDING, standingTree, "main"]);

const panel = await startPanel({
  dir,
  config: {
    scanRoots: [path.join(dir, "repos").replace(/\\/g, "/")],
    projects: [
      {
        name: PROJECT,
        path: repo.replace(/\\/g, "/"),
        mainBranch: "main",
        turnoverBranches: [...ORPHANS.map((o) => ({ branch: o.branch })), { branch: LOCAL_ONLY }, { branch: STANDING }],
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

const shape = async () => {
  const st = await fetch(`${panel.base}/api/state`).then((r) => r.json());
  const project = (st.projects || []).find((p) => p.name === PROJECT) || null;
  const facts = Array.isArray(project?.turnoverContainers) ? project.turnoverContainers : [];
  return { st, project, facts };
};

const stamped = await waitForState(
  panel.base,
  (snap) => {
    const p = (snap.projects || []).find((x) => x.name === PROJECT);
    return Boolean(p && Array.isArray(p.turnoverContainers) && p.turnoverContainers.length >= 5);
  },
  "the project's container facts",
  { timeout: 60_000 },
);
if (!stamped) {
  console.log("FACTS-NOT-STAMPED  the turnover pass did not stamp the project's containers; nothing was photographed.");
  await cleanup();
  process.exit(2);
}
const measured = await shape();
console.log(`facts stamped for ${PROJECT}: ${measured.facts.length}`);
for (const fact of measured.facts) {
  console.log(`  ${fact.branch}: tree=${fact.tree} local=${fact.local} remote=${fact.remote} run=${fact.run} dirty=${fact.dirty} ahead=${fact.ahead}`);
}

// ---- the photographs ----------------------------------------------------------------------------------------------
const shots = [];
const result = await pw.chromium.launch();
try {
  const context = await result.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await openPage(page, panel.base);
  // The page's containers are `#projects` (public/index.html) and one `section.project` per project; there is no
  // `#board` element, so waiting on one would time out on a page that painted perfectly.
  await page.waitForSelector("#projects", { state: "attached", timeout: 30_000 });
  // The board draws rows once the first snapshot's rows are in hand, and a project's rows exist only while its head
  // is open - a COLLAPSED project paints its count and no <tr> at all. So the project is pressed open first (the
  // reader's own control, `.project-head[data-toggle-project]`), and only then is a row waited for: a harness that
  // waited on the group alone could not tell "folded wrong" from "the board never painted".
  await page.waitForSelector('section.project[data-project="' + PROJECT + '"]', { state: "attached", timeout: 90_000 });
  const head = 'section.project[data-project="' + PROJECT + '"] .project-head[data-toggle-project]';
  if ((await page.locator(head).first().getAttribute("aria-expanded")) !== "true") {
    await page.locator(head).first().click();
  }
  await page.waitForFunction(() => document.querySelectorAll("tr.row[data-key]").length >= 1, null, { timeout: 90_000 });
  const groupThere = await waitFor(() => page.locator("tr.row.is-orphan-group").count().then((n) => n > 0), {
    timeoutMs: 45_000,
    what: "the orphan group row",
    silent: true,
  });
  if (!groupThere) {
    const diag = await page.evaluate(() => ({
      rows: [...document.querySelectorAll("tr.row[data-key]")].map((el) => el.dataset.key),
      containers: document.querySelectorAll("tr.row.is-turnover-container").length,
      groupRows: document.querySelectorAll("tr.row.is-orphan-group").length,
      board: (document.querySelector("#board")?.innerText || "").slice(0, 400).replace(/\s+/g, " "),
    }));
    const now = await shape();
    console.log("GROUP-NOT-DRAWN  the board painted rows but no orphan group.");
    console.log(`  rows drawn: ${JSON.stringify(diag.rows)}`);
    console.log(`  container rows: ${diag.containers}, group rows: ${diag.groupRows}`);
    console.log(`  facts stamped: ${JSON.stringify(now.facts)}`);
    console.log(`  board text: ${diag.board}`);
    await page.locator(`section.project[data-project="${PROJECT}"]`).screenshot({ path: path.join(OUT, "debug-board.png") });
    console.log(`  debug shot: ${path.join(OUT, "debug-board.png")}`);
    await cleanup();
    process.exit(2);
  }

  const groupText = (await page.locator("tr.row.is-orphan-group .row-name").innerText()).trim();
  const foldedMembers = await page.locator("tr.row.is-child.is-fold-hidden").count();
  // The PROJECT's own section, never `section.project` first(): the page's first section is the New-agent-run form,
  // and a shot of that would be a picture of a spawn box with the group nowhere in it.
  const projectSection = `section.project[data-project="${PROJECT}"]`;
  // The board is a wide table in its own scroller. Pressing the group's control (the delete lives in the actions
  // column at the far right) scrolls that scroller, and a shot taken then shows the row's left half cut off. Every
  // photograph is taken from the left edge, which is where a reader reads a row from.
  const resetScroll = () =>
    page.evaluate(() => {
      for (const el of document.querySelectorAll("section.project .wt-scroll, section.project .wt-scroll *")) {
        if (el.scrollLeft) el.scrollLeft = 0;
      }
    });
  const shot = async (name) => {
    const file = path.join(OUT, name);
    await resetScroll();
    await page.waitForTimeout(120);
    await page.locator(projectSection).screenshot({ path: file });
    shots.push(file);
    return file;
  };
  await shot("orphan-group-folded.png");

  // Open the fold: the ordinary caret, pressed once.
  await page.click('tr.row.is-orphan-group .btn-row-fold');
  await waitFor(() => page.locator("tr.row.is-child").count().then((n) => n >= 3), { timeoutMs: 15_000, what: "the members drawn" });
  const memberBranches = await page.locator("tr.row.is-child .branch").allInnerTexts();
  const memberAhead = await page.locator("tr.row.is-child td.ahead").allInnerTexts();
  await page.waitForTimeout(400);
  await shot("orphan-group-open.png");

  // The delete card: the group's one control.
  await page.click("tr.row.is-orphan-group .btn-orphan-delete");
  await waitFor(() => page.locator("tr.row-orphan-delete").count().then((n) => n > 0), { timeoutMs: 15_000, what: "the delete card" });
  const lossLines = await page.locator("tr.row-orphan-delete .orphan-loss").allInnerTexts();
  const cardDeleteButtons = await page.locator("tr.row-orphan-delete .btn-del-yes").count();
  await page.waitForTimeout(400);
  await shot("orphan-delete-card.png");

  console.log("");
  console.log(`group row       ${groupText}`);
  console.log(`folded members  ${foldedMembers} rows drawn behind the fold`);
  console.log(`open members    ${memberBranches.map((b, i) => `${b.trim()} (${(memberAhead[i] || "").trim()})`).join(" | ")}`);
  console.log(`delete card     ${lossLines.length} loss lines, ${cardDeleteButtons} delete buttons`);
  for (const line of lossLines) console.log(`  ${line.trim()}`);
  console.log(`shots           ${shots.join(", ")}`);
  await context.close();
} finally {
  await result.close();
  await cleanup();
}
