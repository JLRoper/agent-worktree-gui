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
//   4. a REAL cut, in the two presses the product makes: the initiative's turnover branch is STARTED as the feature
//      container (POST /api/worktree/turnover-start, recorded `turnover`, local only), and an implementation is cut
//      FROM that container (POST /api/worktree/child) - and the cut book records the container as its parent. The
//      one press this check used to ask for - an implementation named with a main parent and a turnover key - is
//      refused by design (lib/branch-kind.js `implementationAtRootRefusal`) and /api/worktree/child never read a
//      turnoverKey at all, so the QUESTION was rewritten, not the answer;
//   5. the chip lists every branch with its key (text, aria-label, title) and its bar draws one row per branch that
//      EXISTS, with a screenshot at 1440x900;
//   6. a branch DELETED while the panel runs is reported gone with its tip and a verdict, and the bar counts it instead
//      of printing a sentence: the gone list is folded behind a toggle, the table behind it has four columns (branch,
//      last tip in seven characters, verdict, drop), opening it costs one row per branch, a save keeps every gone name
//      the reader did not drop, and dropping one is what removes it from the file (queue row 1383).
//
// It never touches the developer's panel: a sandbox repo and a sandbox config under the OS temp dir.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startPanel, git, configureRepo, waitFor, waitForState } from "./panel-testkit.mjs";
import { loadPlaywright, openPage } from "./browser.mjs";
import { captureDir } from "./capture-dir.mjs";

const PROJECT = "turnover-keyed-demo";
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
// A NINTH ENTRY THAT IS A REAL BRANCH AND IS THEN DELETED. It carries its own commit, so when it goes no branch holds
// its tip and the check reports it DROPPED with a tip to show - the shape of the defect this row is about (queue row
// 1383), not a name that was never cut.
const GONE = "20261101_0000_WAMGUI-9_the-deleted-one";
const STORED = [...ENTRIES, { branch: GONE }];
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
  // THE NINTH BRANCH CARRIES ITS OWN COMMIT, so deleting it leaves no branch holding its tip: the panel then reports it
  // DROPPED with a tip to show, not SHARED with the eight branches that all stand at main's commit.
  git(repo, ["checkout", "-q", "-b", GONE]);
  writeFileSync(path.join(repo, "gone.txt"), "the work nobody landed\n", "utf8");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "the work on the branch that is going to be deleted"]);
  git(repo, ["checkout", "-q", "main"]);
  // NO SOURCE TREE: the cut below is made from the container it starts, and a row nothing reads is fixture drift.
  return { repo };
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
        turnoverBranches: STORED.map((e) => ({ ...e })),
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
    // The ref check's own clock, short enough that deleting the ninth branch is seen inside this run (its floor is 10).
    turnoverCheckSeconds: 10,
  },
});

let browser = null;
try {
  await waitForState(
    panel.base,
    (s) => {
      const p = (s.projects || []).find((x) => x.name === PROJECT);
      if (!p || (p.turnoverAbsent || []).length !== 0) return null;
      const offered = p.turnoverBranches || [];
      // Every one of the nine resolves at boot AND has a sha: the tip book is what lets the check say what a branch
      // carried after it is deleted, so waiting for the shas is waiting for the read the delete test below depends on.
      const all = STORED.every((entry) => offered.find((e) => e.branch === entry.branch)?.sha);
      return all ? p : null;
    },
    "the project's nine branches, each with its tip recorded",
    { timeout: 120_000 },
  );
  // The row's fast pass lands before its branch read does. /api/worktree/child refuses a row with no branch, so the cut
  // below waits for the CONTAINER's row to say its branch and its kind (section 4) rather than for a timer. The old
  // source tree this fixture cut from is gone with the press it served: the question it was set up for is refused.

  // ---- 1: the read answers the list, and the singular is its first entry ----------------------------------------
  const read = await (await fetch(`${panel.base}/api/project-turnover?project=${PROJECT}`)).json();
  check(Array.isArray(read.turnoverBranches) && read.turnoverBranches.length === STORED.length, "the read answers every branch", `${read.turnoverBranches?.length} of ${STORED.length}`);
  check(read.turnoverBranches.every((e, i) => e.branch === STORED[i].branch && (e.key ?? null) === (STORED[i].key ?? null)), "each entry carries the key it serves, in order");
  check(read.turnoverBranch === STORED[0].branch, "the singular is the legacy mirror of the first entry", String(read.turnoverBranch));

  // ---- 2: a list save writes the list and no singular -----------------------------------------------------------
  const saved = await (
    await fetch(`${panel.base}/api/project-turnover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: PROJECT, turnoverBranches: STORED }),
    })
  ).json();
  check(saved.ok === true && saved.legacy === false, "a list save answers the list shape", `legacy=${JSON.stringify(saved.legacy)}`);
  check(Array.isArray(saved.turnoverBranches) && saved.turnoverBranches.length === STORED.length, "the save answer carries every branch");
  const onDisk = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8"));
  const row = (onDisk.projects || []).find((p) => p.name === PROJECT) || {};
  check(Array.isArray(row.turnoverBranches) && row.turnoverBranches.length === STORED.length, "config.json holds the list", `${row.turnoverBranches?.length || 0} entries`);
  check(!Object.hasOwn(row, "turnoverBranch"), "config.json carries NO singular after a list save", Object.hasOwn(row, "turnoverBranch") ? String(row.turnoverBranch) : "");

  // ---- 3: the cut's own read resolves a key, and refuses to pick for nobody -------------------------------------
  const byKey = await (await fetch(`${panel.base}/api/branch-kinds?project=${PROJECT}&key=${encodeURIComponent(CUT_KEY)}`)).json();
  check(byKey.turnoverBranch === CUT_PARENT, "branch-kinds resolves the initiative key to its branch", String(byKey.turnoverBranch));
  const noKey = await (await fetch(`${panel.base}/api/branch-kinds?project=${PROJECT}`)).json();
  check(noKey.turnoverBranch === null, "branch-kinds answers NO branch when the cut names no initiative", String(noKey.turnoverBranch));
  check(/one turnover branch per initiative/.test(String(noKey.note || "")), "and says why instead of pinning the first entry", String(noKey.note || ""));

  // ---- 4: a real cut, in the two presses the product makes -------------------------------------------------------
  // THE QUESTION IS THE PRODUCT'S, NOT THE FIXTURE'S. The single press this check used to send - `kind:
  // "implementation"` with `parent: "main"` and a turnover key - is refused before anything is cut (lib/branch-kind.js
  // `implementationAtRootRefusal`: an implementation is landing work and must be cut from the branch it merges into),
  // and /api/worktree/child does not read `.turnoverKey` at all (the SPAWN path does), so it measured a shape nobody
  // can reach. What the product does is two presses, and both are checked here: the branch the panel resolved from the
  // initiative key is STARTED as the feature container (`KIND turnover`, its own cut), and an implementation is cut
  // FROM that container.
  const containerBranch = byKey.turnoverBranch;
  const parentBefore = git(fx.repo, ["rev-parse", containerBranch]).trim();
  const started = await (
    await fetch(`${panel.base}/api/worktree/turnover-start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: PROJECT, branch: containerBranch, key: CUT_KEY }),
    })
  ).json();
  check(started.ok === true && started.branch === containerBranch, "the initiative's branch was started as the container", String(started.error || started.branch || ""));
  check(
    Boolean(started.path) && started.checkout !== true && started.pushed === false && started.landed === false && started.pr === null,
    "the container start is a local tree that pushes, lands and opens nothing",
    `${started.path || "(no path)"} pushed=${started.pushed} landed=${started.landed} pr=${JSON.stringify(started.pr)}`,
  );
  // The board's row for that tree is where the kind is read: a turnover branch's tree IS the feature container.
  const containerPath = String(started.path || "").replace(/\\/g, "/").toLowerCase();
  const containerState = await waitForState(
    panel.base,
    (s) => {
      const p = (s.projects || []).find((x) => x.name === PROJECT);
      const row = (p?.worktrees || []).find((r) => String(r.path || "").replace(/\\/g, "/").toLowerCase() === containerPath);
      return row && row.branchKind === "turnover" ? row : null;
    },
    "the container's row, stamped turnover",
    { timeout: 60_000 },
  );
  const containerRow =
    ((containerState.projects || []).find((x) => x.name === PROJECT)?.worktrees || []).find(
      (r) => String(r.path || "").replace(/\\/g, "/").toLowerCase() === containerPath,
    ) || {};
  check(containerRow.branchKind === "turnover", "the container's row is recorded as the turnover tree", String(containerRow.branchKind));

  const cut = await (
    await fetch(`${panel.base}/api/worktree/child`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: PROJECT, path: String(started.path || "").replace(/\\/g, "/"), parent: containerBranch, kind: "implementation", name: "cut-by-initiative" }),
    })
  ).json();
  check(cut.ok === true, "the real cut was made", String(cut.error || ""));
  check(cut.parent === containerBranch, "the child was cut FROM the initiative's container", String(cut.parent));
  check(cut.kind === "implementation", "the cut is the implementation tree the request named", String(cut.kind));
  if (cut.branch) {
    const base = git(fx.repo, ["merge-base", containerBranch, cut.branch]).trim();
    check(base === parentBefore, "the child's base commit is the parent's tip, untouched", `${base.slice(0, 8)} vs ${parentBefore.slice(0, 8)}`);
    const book = JSON.parse(readFileSync(bookFile, "utf8"));
    const rec = Object.values(book).find((r) => r && r.branch === cut.branch) || null;
    check(rec?.parent === containerBranch, "the cut book records the container as the parent", String(rec?.parent));
    check(rec?.kind === "implementation", "and the kind the request stated", String(rec?.kind));
  } else {
    check(false, "the cut named a branch", "no branch in the answer");
  }

  // ---- 5: the ninth branch is DELETED, and the next check reports it gone with the tip it carried -----------------
  // This is the state the bar was 29,088 characters about: a real branch that no longer resolves. Deleted after the
  // reads above, so the panel has a recorded tip for it and the verdict is DROPPED (no branch carries that tip).
  const goneSha = git(fx.repo, ["rev-parse", GONE]).trim();
  git(fx.repo, ["branch", "-D", GONE]);
  // The scheduler's pass is what runs the check (about a minute on this fixture), so the wait is generous and keyed on
  // the branch being reported gone WITH the tip it carried; the verdict is asserted below, not waited on, so a wrong
  // verdict is a red check rather than a hang.
  const stateAfter = await waitForState(
    panel.base,
    (s) => {
      const p = (s.projects || []).find((x) => x.name === PROJECT);
      const gone = (p?.turnoverAbsent || []).find((r) => r.branch === GONE);
      return gone && gone.sha === goneSha;
    },
    "the deleted ninth branch reported gone with its tip",
    { timeout: 240_000, interval: 1000 },
  );
  const goneRow = ((stateAfter.projects || []).find((p) => p.name === PROJECT)?.turnoverAbsent || []).find((r) => r.branch === GONE) || {};
  check(goneRow.verdict === "dropped", "the check says no branch carries its tip now", String(goneRow.verdict));

  // ---- 6: the chip lists every branch with its key, and its bar draws the ones that exist ------------------------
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
    check(title.includes(GONE), "and the gone one by name, with the tip it carried", title.slice(0, 160));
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
    check(rows.length === ENTRIES.length, "the bar's selector draws one row per branch that EXISTS", `${rows.length} rows`);
    check(rows.every((r, i) => r.branch === ENTRIES[i].branch && r.key === ENTRIES[i].key), "every row carries its branch AND its key, not the first branch repeated", JSON.stringify(rows.map((r) => r.key)));
    check(!rows.some((r) => r.branch === GONE), "and the gone branch has no row: its row is the table below", rows.map((r) => r.branch).join(", "));
    const line = (await page.locator(`[data-turnover-bar="${PROJECT}"] [data-turnover-status]`).textContent())?.trim() || "";
    // Queue row 1383: the line COUNTS. It used to name every branch with its key, which is the list the rows below print
    // one row at a time; a browser check that still wanted "one per initiative" here would be asking for the defect back.
    check(
      line === `${PROJECT}: ${ENTRIES.length} turnover branches, ${ENTRIES.length} keyed, 0 unkeyed; 1 no longer resolve`,
      "the bar's line counts the branches and the ones that no longer resolve",
      line.slice(0, 160),
    );
    check(!ENTRIES.some((e) => line.includes(e.branch)) && !line.includes(GONE), "and prints no branch name on that line", line.slice(0, 160));

    // ---- 7: the gone branch is FOLDED, and the table behind the toggle is one row of facts ----------------------
    // Text as a READER sees it, not as the DOM holds it: the whitespace between cells is not characters anybody reads.
    const barText = async () =>
      ((await page.locator(`[data-turnover-bar="${PROJECT}"]`).textContent()) || "").replace(/\s+/g, " ").trim();
    const folded = await barText();
    check(folded.length < 3000, "the open bar, with the gone list folded, is a few hundred characters", `${folded.length} characters`);
    check(!folded.includes(GONE), "and says nothing about the gone branch", GONE);
    const toggle = page.locator(`[data-turnover-gone-toggle="${PROJECT}"]`);
    check((await toggle.textContent())?.trim() === "1 gone ▸", "the toggle says how many are behind it", (await toggle.textContent())?.trim());
    check((await toggle.getAttribute("aria-expanded")) === "false", "and that it is folded");

    const out = captureDir("turnover-branches", "docs/assets/turnover-branches");
    mkdirSync(out, { recursive: true });
    // The chip's line is what the reader reads without opening anything, and the rows are the listing the bar opens.
    await chip.scrollIntoViewIfNeeded();
    const shotChip = path.join(out, "01-chip-and-bar-1440x900.png");
    await page.screenshot({ path: shotChip });
    console.log(`shot ${shotChip}`);
    const shotBar = path.join(out, "02-bar-every-branch-with-its-key-1440x900.png");
    await page.locator(`[data-turnover-bar="${PROJECT}"]`).screenshot({ path: shotBar });
    console.log(`shot ${shotBar}`);

    await toggle.click();
    await page.locator(`[data-turnover-gone="${PROJECT}"]`).waitFor({ state: "visible", timeout: 10_000 });
    const table = await page.evaluate((name) => {
      const t = document.querySelector(`[data-turnover-gone="${name}"]`);
      if (!t) return null;
      return {
        headers: [...t.querySelectorAll("thead th")].map((th) => th.textContent.trim()),
        rows: [...t.querySelectorAll("tbody tr")].map((tr) => ({
          branch: tr.dataset.turnoverGoneRow || "",
          index: tr.dataset.turnoverGoneIndex || "",
          tip: tr.querySelector(".turnover-gone-tip")?.textContent.trim() || "",
          tipTitle: tr.querySelector(".turnover-gone-tip")?.getAttribute("title") || "",
          verdict: tr.querySelector(".turnover-gone-verdict")?.textContent.trim() || "",
          drop: Boolean(tr.querySelector("[data-turnover-drop]")),
        })),
      };
    }, PROJECT);
    check(table?.headers.length === 4, "the table has four columns", JSON.stringify(table?.headers));
    check(table?.rows.length === 1, "one row for the one gone branch", `${table?.rows.length} rows`);
    const tr = table?.rows[0] || {};
    check(tr.branch === GONE, "the row names the branch", tr.branch);
    check(tr.tip === goneSha.slice(0, 7), "its last tip in seven characters", `${tr.tip} vs ${goneSha.slice(0, 7)}`);
    check(tr.tipTitle.includes(goneSha), "the full sha is the tip cell's title", tr.tipTitle);
    check(tr.verdict === "dropped", "the verdict says the tip is gone", tr.verdict);
    check(tr.drop === true, "and the row carries the drop control", String(tr.drop));
    check((await toggle.textContent())?.trim() === "1 gone ▾", "the toggle says the table is open", (await toggle.textContent())?.trim());
    check((await toggle.getAttribute("aria-expanded")) === "true", "and aria-expanded agrees");
    const opened = await barText();
    check(opened.length - folded.length > 0 && opened.length - folded.length < 120, "opening the table costs its one row, not a sentence", `${opened.length - folded.length} characters`);
    const shotGone = path.join(out, "03-gone-branches-table-1440x900.png");
    await page.locator(`[data-turnover-bar="${PROJECT}"]`).screenshot({ path: shotGone });
    console.log(`shot ${shotGone}`);

    // ---- 8: the save carries the gone row, and dropping it is what removes it from the file ---------------------
    // A save that reads only the branch rows would silently DELETE every gone name the reader never touched, which is
    // the one way this fold could lose data. The answer's line names the turnover branch, which is not the count line,
    // so it is the signal the save has landed.
    const saveButton = page.locator(`[data-turnover-save="${PROJECT}"]`);
    const savedLine = async () => (await page.locator(`[data-turnover-bar="${PROJECT}"] [data-turnover-status]`).textContent())?.trim() || "";
    const writeCount = (n) => {
      const stored = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8"));
      const storedRow = (stored.projects || []).find((p) => p.name === PROJECT) || {};
      return (storedRow.turnoverBranches || []).length === n;
    };
    await saveButton.click();
    await waitFor(async () => savedLine().then((text) => Boolean(text) && text !== line && !text.startsWith("saving")), { timeoutMs: 20_000, what: "the save's answer on the bar's line" });
    const lineAfterSave = await savedLine();
    const payload = await page.evaluate((name) => (typeof turnoverRowsTyped === "function" ? turnoverRowsTyped(name) : null), PROJECT);
    check(writeCount(STORED.length), "a save with the table untouched keeps every gone name in the file", `${STORED.length} entries; line: ${lineAfterSave.slice(0, 90)}; payload: ${JSON.stringify(payload)}`);
    const storedAfter = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8"));
    const storedBranches = ((storedAfter.projects || []).find((p) => p.name === PROJECT) || {}).turnoverBranches || [];
    // THE FILE IS THE PAYLOAD THE ORDER CHECK READS, and the shapes in it are the panel's own: a keyed entry is
    // `{ branch, key }` and a keyless one is a bare string (lib/project-turnover.js `projectTurnoverRow` stores
    // `entry.key ? { branch, key } : entry.branch`). The mix is COUNTED before the order check runs, so the assertion
    // is known to have read both shapes rather than objects alone - reading `entry.branch` on the string was the
    // defect that made it fail (row 1393), and a hand-built payload could not have caught it.
    const branchOf = (e) => (typeof e === "string" ? e : String((e && e.branch) || ""));
    const keyedObjects = storedBranches.filter((e) => e && typeof e === "object" && !Array.isArray(e) && Boolean(e.key));
    const bareStrings = storedBranches.filter((e) => typeof e === "string");
    check(
      keyedObjects.length === ENTRIES.length && bareStrings.length === STORED.length - ENTRIES.length && bareStrings[0] === GONE,
      "the saved file carries both shapes the panel stores: the keyed entries as {branch, key}, the keyless one as a bare string",
      `${keyedObjects.length} keyed objects, ${bareStrings.length} bare string(s) [${bareStrings.join(", ")}]`,
    );
    check(
      storedBranches.length === STORED.length && storedBranches.every((e, i) => branchOf(e) === STORED[i].branch),
      "and keeps the whole list in its own order",
      JSON.stringify(storedBranches.map((e) => `${branchOf(e)}${typeof e === "string" ? " (string)" : " (object)"}`)),
    );

    await page.locator(`[data-turnover-gone="${PROJECT}"] [data-turnover-gone-row="${GONE}"] [data-turnover-drop]`).click();
    await page.locator(`[data-turnover-save="${PROJECT}"]`).click();
    await waitFor(async () => writeCount(ENTRIES.length), { timeoutMs: 20_000, what: "the save that drops the gone name" });
    const droppedStored = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8"));
    const droppedBranches = ((droppedStored.projects || []).find((p) => p.name === PROJECT) || {}).turnoverBranches || [];
    check(
      droppedBranches.length === ENTRIES.length && !droppedBranches.some((e) => e.branch === GONE),
      "dropping the table's row and saving removes the gone name from the file",
      droppedBranches.map((e) => e.branch).join(", "),
    );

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
