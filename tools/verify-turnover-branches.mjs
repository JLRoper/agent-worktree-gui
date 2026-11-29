// tools/verify-turnover-branches.mjs - the gate for row 650: a project's turnover branches are READ, LISTED and SAVED
// as the keyed list, and a cut that names an initiative resolves to THAT initiative's branch.
//
//   node tools/verify-turnover-branches.mjs
//
// WHY IT EXISTS. The chip read `turnoverBranch` (the singular) and the bar wrote one name back, so a project whose
// branches are filed one per initiative was drawn as one branch and flattened to one by pressing save. The reader
// ruled the shape on 2026-11-28: one branch per (project, initiative), the key is the initiative id, and a cut that
// names none is refused rather than starting from the first entry.
//
// WHAT IT ASSERTS, in the order the report names them:
//   1. the read answers the list, with the singular as the legacy mirror (first entry);
//   2. a list save answers `legacy: false` and leaves config.json holding `turnoverBranches` and NO `turnoverBranch`;
//   3. the cut's own read (/api/branch-kinds) resolves a key to its branch, and with no key answers NO branch and says
//      why instead of pinning the first one;
//   4. a REAL cut through /api/worktree/child, naming an initiative id and asking for main, cuts the initiative's
//      branch as the container and the child from it - and the cut book records that parent;
//   5. the page's chip lists every branch with its key (text, aria-label, title) and its bar draws one row per branch,
//      with a screenshot at 1440x900.
//
// It never touches the developer's panel: a sandbox repo and a sandbox config under the OS temp dir.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startPanel, git, configureRepo, waitFor, waitForState } from "./panel-testkit.mjs";
import { loadPlaywright, openPage } from "./browser.mjs";

const PROJECT = "turnover-keyed-demo";
const SOURCE = { dir: "cut-source-aaaa11", branch: "wtgui/cut-source-aaaa11" };
// The shapes the reader's own record uses: a legacy release branch keyed by its task, and seven initiative branches.
const ENTRIES = [
  { branch: "20261127_2134_TASK-405_the-module-separation", key: "task 405" },
  { branch: "20261127_1422_TASK-371_the-initiative-tag", key: "init_mwrhmpv3_g96jpk" },
  { branch: "20261127_2128_TASK-403_row-403-is-the-complete", key: "init_mx0hbwc0_eqq4ly" },
  { branch: "20261128_0930_WAMGUI-1_module-separation-public", key: "init_mx0kuw7b_hon5pn" },
  { branch: "20261128_0930_WAMGUI-2_front-end-modules", key: "init_mx00msss_9nrhb0" },
  { branch: "20261128_0930_WAMGUI-3_css-surfaces", key: "init_mwzz1b8q_kghl61" },
  { branch: "20261128_0930_WAMGUI-4_wave-lane", key: "init_mwzzx70x_wgatuc" },
  { branch: "20261128_0930_WAMGUI-5_clarify-juggling", key: "init_mwv8r2m6_uqt8gk" },
];
const CUT_KEY = "init_mwzz1b8q_kghl61";
const CUT_PARENT = ENTRIES.find((e) => e.key === CUT_KEY).branch;

const failures = [];
const check = (ok, what, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? ` - ${detail}` : ""}`);
  if (!ok) failures.push(`${what}${detail ? ` - ${detail}` : ""}`);
};

function fixture(dir) {
  const repo = path.join(dir, "repos", PROJECT);
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  writeFileSync(path.join(repo, "README.md"), "# the keyed turnover sandbox\n", "utf8");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "seed the repository"]);
  for (const entry of ENTRIES) git(repo, ["branch", entry.branch, "main"]);
  const source = path.join(repo, ".worktrees", SOURCE.dir);
  mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
  git(repo, ["worktree", "add", "-q", "-b", SOURCE.branch, source, "main"]);
  return { repo, source };
}

const dir = mkdtempSync(path.join(os.tmpdir(), "wag-turnover-branches-"));
const fx = fixture(dir);
const bookFile = path.join(dir, "branch-parents.json");
writeFileSync(bookFile, "{}\n", "utf8");
console.log(`sandbox ${dir}`);

const panel = await startPanel({
  dir,
  config: {
    scanRoots: [path.dirname(fx.repo).replace(/\\/g, "/")],
    projects: [
      {
        name: PROJECT,
        path: fx.repo.replace(/\\/g, "/"),
        mainBranch: "main",
        turnoverBranches: ENTRIES.map((e) => ({ ...e })),
        turnoverPolicy: "one-per-feature",
      },
    ],
    branchParentsFile: bookFile,
    assistant: { enabled: false },
    threads: 1,
    worktreeSeconds: 60,
    midSeconds: 60,
    dormantSeconds: 60,
    slowSeconds: 60,
  },
});

let browser = null;
try {
  await waitForState(
    panel.base,
    (s) => {
      const p = (s.projects || []).find((x) => x.name === PROJECT);
      return p && (p.turnoverBranches || []).length === ENTRIES.length ? p : null;
    },
    "the project's eight keyed branches",
  );
  // The row's fast pass lands before its branch read does. /api/worktree/child refuses a row with no branch, so the cut
  // waits for the row to SAY its branch rather than for a timer.
  await waitForState(
    panel.base,
    (s) => {
      const p = (s.projects || []).find((x) => x.name === PROJECT);
      const source = (p?.worktrees || []).find((r) => String(r.path || "").replace(/\\/g, "/").toLowerCase().endsWith(SOURCE.dir));
      return source && source.branch === SOURCE.branch ? source : null;
    },
    "the cut source's branch",
  );

  // ---- 1: the read answers the list, and the singular is its first entry ----------------------------------------
  const read = await (await fetch(`${panel.base}/api/project-turnover?project=${PROJECT}`)).json();
  check(Array.isArray(read.turnoverBranches) && read.turnoverBranches.length === ENTRIES.length, "the read answers every branch", `${read.turnoverBranches?.length} of ${ENTRIES.length}`);
  check(read.turnoverBranches.every((e, i) => e.branch === ENTRIES[i].branch && e.key === ENTRIES[i].key), "each entry carries the key it serves, in order");
  check(read.turnoverBranch === ENTRIES[0].branch, "the singular is the legacy mirror of the first entry", String(read.turnoverBranch));

  // ---- 2: a list save writes the list and no singular -----------------------------------------------------------
  const saved = await (
    await fetch(`${panel.base}/api/project-turnover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: PROJECT, turnoverBranches: ENTRIES }),
    })
  ).json();
  check(saved.ok === true && saved.legacy === false, "a list save answers the list shape", `legacy=${JSON.stringify(saved.legacy)}`);
  check(Array.isArray(saved.turnoverBranches) && saved.turnoverBranches.length === ENTRIES.length, "the save answer carries every branch");
  const onDisk = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8"));
  const row = (onDisk.projects || []).find((p) => p.name === PROJECT) || {};
  check(Array.isArray(row.turnoverBranches) && row.turnoverBranches.length === ENTRIES.length, "config.json holds the list", `${row.turnoverBranches?.length || 0} entries`);
  check(!Object.hasOwn(row, "turnoverBranch"), "config.json carries NO singular after a list save", Object.hasOwn(row, "turnoverBranch") ? String(row.turnoverBranch) : "");

  // ---- 3: the cut's own read resolves a key, and refuses to pick for nobody -------------------------------------
  const byKey = await (await fetch(`${panel.base}/api/branch-kinds?project=${PROJECT}&key=${encodeURIComponent(CUT_KEY)}`)).json();
  check(byKey.turnoverBranch === CUT_PARENT, "branch-kinds resolves the initiative key to its branch", String(byKey.turnoverBranch));
  const noKey = await (await fetch(`${panel.base}/api/branch-kinds?project=${PROJECT}`)).json();
  check(noKey.turnoverBranch === null, "branch-kinds answers NO branch when the cut names no initiative", String(noKey.turnoverBranch));
  check(/one turnover branch per initiative/.test(String(noKey.note || "")), "and says why instead of pinning the first entry", String(noKey.note || ""));

  // ---- 4: a real cut, end to end -------------------------------------------------------------------------------
  const parentBefore = git(fx.repo, ["rev-parse", CUT_PARENT]).trim();
  const cut = await (
    await fetch(`${panel.base}/api/worktree/child`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: PROJECT, path: fx.source.replace(/\\/g, "/"), parent: "main", kind: "implementation", turnoverKey: CUT_KEY, name: "cut-by-initiative" }),
    })
  ).json();
  check(cut.ok === true, "the real cut was made", String(cut.error || ""));
  check(cut.container?.branch === CUT_PARENT, "the cut's container is the initiative's parent branch", String(cut.container?.branch));
  check(cut.parent === CUT_PARENT, "the child was cut FROM that parent", String(cut.parent));
  check(cut.kind === "implementation", "the cut is the implementation tree the request named", String(cut.kind));
  if (cut.branch) {
    const base = git(fx.repo, ["merge-base", CUT_PARENT, cut.branch]).trim();
    check(base === parentBefore, "the child's base commit is the parent's tip, untouched", `${base.slice(0, 8)} vs ${parentBefore.slice(0, 8)}`);
    const book = JSON.parse(readFileSync(bookFile, "utf8"));
    const rec = Object.values(book).find((r) => r && r.branch === cut.branch) || null;
    check(rec?.parent === CUT_PARENT, "the cut book records the initiative's branch as the parent", String(rec?.parent));
    check(rec?.kind === "implementation", "and the kind the request stated", String(rec?.kind));
  } else {
    check(false, "the cut named a branch", "no branch in the answer");
  }

  // ---- 5: the chip lists every branch with its key, and its bar draws them all ---------------------------------
  const pw = loadPlaywright();
  if (!pw) {
    console.log("BROWSER-HALF-NOT-RUN  the chip was not photographed (no Playwright install on this machine)");
    process.exitCode = 2;
  } else {
    browser = await pw.chromium.launch({ headless: true }).catch(async (err) => {
      if (!/Executable doesn't exist|headless[_-]shell/i.test(String((err && err.message) || err))) throw err;
      return pw.chromium.launch({ headless: true, channel: "chromium" });
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await openPage(page, panel.base, { selector: `section.project[data-project="${PROJECT}"]` });
    // The board draws a project collapsed until it is pressed open; the chip lives in the head line either way, but a
    // hidden node cannot be photographed. Press the head the reader presses.
    for (const head of await page.locator("section.project > .project-head[data-toggle-project]").all()) {
      const section = head.locator("xpath=..");
      const cls = await section.getAttribute("class");
      if (cls && cls.includes("collapsed")) await head.click();
    }
    const chip = page.locator(`[data-turnover-project="${PROJECT}"]`);
    await chip.waitFor({ state: "visible", timeout: 30_000 });
    const chipText = (await chip.textContent())?.trim() || "";
    check(chipText === `turnover: ${ENTRIES.length} branches`, "the chip's own text names the count, not one branch", chipText);
    const title = (await chip.getAttribute("title")) || "";
    const aria = (await chip.getAttribute("aria-label")) || "";
    const missingTitle = ENTRIES.filter((e) => !title.includes(`${e.branch} - key ${e.key}`));
    check(missingTitle.length === 0, "the chip's title lists every branch WITH the key it serves", missingTitle.map((e) => e.branch).join(", "));
    const missingAria = ENTRIES.filter((e) => !aria.includes(e.key));
    check(missingAria.length === 0, "and its aria-label names every initiative", missingAria.map((e) => e.key).join(", "));
    await chip.click();
    await waitFor(
      async () => (await page.locator(`[data-turnover-rows="${PROJECT}"] [data-turnover-row]`).count()) === ENTRIES.length,
      { timeoutMs: 20_000, what: "one row per branch in the bar" },
    );
    const rows = await page.evaluate((name) =>
      [...document.querySelectorAll(`[data-turnover-rows="${name}"] [data-turnover-row]`)].map((row) => ({
        branch: row.querySelector("[data-turnover-branch]")?.value || "",
        key: row.querySelector("[data-turnover-entry-key]")?.value || "",
      })),
    PROJECT);
    check(rows.length === ENTRIES.length, "the bar's selector draws one row per branch", `${rows.length} rows`);
    check(rows.every((r, i) => r.branch === ENTRIES[i].branch && r.key === ENTRIES[i].key), "every row carries its branch AND its key, not the first branch repeated", JSON.stringify(rows.map((r) => r.key)));
    const line = (await page.locator(`[data-turnover-bar="${PROJECT}"] [data-turnover-status]`).textContent())?.trim() || "";
    check(line.includes("one per initiative"), "the bar's line says the list is one per initiative", line.slice(0, 120));
    const out = path.resolve("docs/assets/turnover-branches");
    mkdirSync(out, { recursive: true });
    // Two pictures: the head line with the chip at the top of the viewport, and the bar's own rows. The chip's line is
    // what the reader reads without opening anything; the rows are the listing it opens.
    await chip.scrollIntoViewIfNeeded();
    const shotChip = path.join(out, "01-chip-and-bar-1440x900.png");
    await page.screenshot({ path: shotChip });
    console.log(`shot ${shotChip}`);
    const shotBar = path.join(out, "02-bar-every-branch-with-its-key-1440x900.png");
    await page.locator(`[data-turnover-bar="${PROJECT}"]`).screenshot({ path: shotBar });
    console.log(`shot ${shotBar}`);
    await page.close();
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  await panel.stop().catch(() => {});
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* a Windows handle on the sandbox is the OS's to release, not this gate's to fail on */
  }
}

console.log(failures.length ? `\n${failures.length} FAILED` : "\nall checks passed");
process.exitCode = failures.length ? 1 : process.exitCode || 0;
