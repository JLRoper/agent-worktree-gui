// tools/verify-gone-marks.mjs - the two surfaces the reader reported on 2026-12-04, driven in a real browser against a
// real panel: a queue row bound to a folder that is gone, and a board row whose tree was deleted by hand.
//
//   node tools/verify-gone-marks.mjs
//   node tools/verify-gone-marks.mjs --shots <dir>
//
// WHAT THIS IS. "Manually deleted worktrees and branches must stop showing as live in the panel." The pruning half is
// node tests (test/queue-prune.test.js, test/turnover-prune.test.js); this gate is the half a browser has to answer:
//
//   1. THE QUEUE READ: GET /api/assistant/queue marks a task bound to a missing folder `worktreeGone`, leaves a task on
//      a live folder without the flag, and the digest line says `tree <path> (gone)`;
//   2. THE QUEUE CARD: the folded meta of the gone row draws the path AND the word, its title names the old path and
//      why, and the live row draws no chip at all;
//   3. THE BOARD ROW: a tree the panel read last boot (the tree cache) whose folder is deleted before this boot is kept
//      as a STALE row and draws `gone` BESIDE its name - not only in the badge's tooltip - with the server's last-seen
//      sentence in the title;
//   4. no page errors, and the live 7331 board is untouched (a throwaway panel, its own free port and state dir).
//
// HARNESS: the fixture is tools/panel-testkit.mjs's throwaway panel. The assistant is disabled so no sweep runs over the
// queue fixture (which is exactly the window between a manual delete and the next sweep), and the board's gone row is
// built the way the reader builds one: the tree cache remembers a tree, the folder is removed, the next boot reconciles.
//
// Screenshots land in WAG_GONE_MARKS_OUT (default: a directory under the OS temp).
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, openPage, withBrowser } from "./browser.mjs";
import { startPanel, waitFor } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const SHOT_DIR = opt("--shots", process.env.WAG_GONE_MARKS_OUT || path.join(os.tmpdir(), "wag-gone-marks"));

let checks = 0;
let failures = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const eq = (name, got, want) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) === JSON.stringify(want) ? String(got) : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const section = (name) => console.log(`\n-- ${name}`);

const playwright = loadPlaywright({ root: path.join(HERE, "..") });
if (!playwright) {
  console.log("BROWSER-HALF-NOT-RUN  no Playwright install found - set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright");
  process.exit(2);
}

// Paths are assembled, never typed: tools/absolute-paths.mjs refuses a drive letter written into a tracked file.
const DRIVE = ["C", ":"].join("");
const pad = (n) => String(n).padStart(2, "0");

// The fixture's own directories are made after the panel's dir exists, so the config declares them by NAME.
const PROJECT = "gone-proof";
const QUEUE_MISSING = `${DRIVE}/fixture/wag/.worktrees/deleted-by-hand`;
const QUEUE_LIVE = `${DRIVE}/fixture/wag/.worktrees/still-there`;

const dir = path.join(os.tmpdir(), `wag-gone-marks-${process.pid}-${pad(Date.now() % 100)}`);
const repos = path.join(dir, "repos");
const projectPath = path.join(repos, PROJECT);
mkdirSync(repos, { recursive: true });
const git = (...args) => execFileSync("git", args, { cwd: projectPath, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
mkdirSync(projectPath, { recursive: true });
git("init", "-q", "-b", "main");
git("config", "user.email", "test@example.invalid");
git("config", "user.name", "test");
writeFileSync(path.join(projectPath, "readme.md"), "one\n");
git("add", "readme.md");
git("commit", "-q", "-m", "one");

// THE TREE THE PANEL READ LAST BOOT, and the folder that is now gone. Its path is inside the project, so the row is
// this project's own tree and not a stranger's.
const boardTree = path.join(projectPath, ".worktrees", "deleted-by-hand").replace(/\\/g, "/");
const treeCacheFile = path.join(dir, "logs", "tree-cache.json");
mkdirSync(path.dirname(treeCacheFile), { recursive: true });
const bootedAt = new Date(Date.now() - 60_000).toISOString();
writeFileSync(
  treeCacheFile,
  `${JSON.stringify(
    {
      version: 1,
      at: bootedAt,
      projects: [{ name: PROJECT, path: projectPath.replace(/\\/g, "/"), mainBranch: "main" }],
      trees: [
        {
          project: PROJECT,
          path: boardTree,
          name: "deleted-by-hand",
          branch: "feat/deleted-by-hand",
          readAt: bootedAt,
          lastCommit: bootedAt,
        },
      ],
    },
    null,
    2,
  )}\n`,
  "utf8",
);

const panel = await startPanel({
  dir,
  keep: false,
  config: {
    scanRoots: [repos.replace(/\\/g, "/")],
    projects: [{ name: PROJECT, path: projectPath.replace(/\\/g, "/"), mainBranch: "main" }],
    treeCacheFile,
    assistant: { enabled: false },
  },
});

try {
  const state = async () => await (await fetch(`${panel.base}/api/state`)).json();
  const queue = async () => (await (await fetch(`${panel.base}/api/assistant/queue?assistantId=assistant-1`)).json()).queue || null;

  // ---- the queue fixture -------------------------------------------------------------------------------------
  const liveDir = path.join(dir, "live-tree");
  mkdirSync(liveDir, { recursive: true });
  const seeded = await queue();
  ok("Assistant #1's queue is found at boot", seeded?.found === true, JSON.stringify({ found: seeded?.found, error: seeded?.error }));
  const queueFile = String(seeded?.file || "");
  ok("…and names a queue.json on disk", queueFile.endsWith("queue.json"), queueFile);
  const at = new Date().toISOString();
  writeFileSync(
    queueFile,
    `${JSON.stringify(
      {
        version: 1,
        nextId: 3,
        tasks: [
          { id: 1, title: "Work in a tree that was deleted by hand", state: "parked", worktree: QUEUE_MISSING, reason: "WAITING ON THE READER", files: [], threads: [] },
          { id: 2, title: "Work in a tree that is still there", state: "queued", worktree: liveDir.replace(/\\/g, "/"), files: [], threads: [] },
        ],
        savedAt: at,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  section("the queue read");
  const read = await queue();
  const goneRow = read?.tasks?.find((t) => t.id === 1) || null;
  const liveRow = read?.tasks?.find((t) => t.id === 2) || null;
  eq("a task bound to a missing folder carries worktreeGone", goneRow?.worktreeGone, true);
  eq("…and keeps the path it was bound to", goneRow?.worktree, QUEUE_MISSING);
  eq("a task on a live folder carries no flag", liveRow?.worktreeGone, undefined);
  const goneLine = (read?.digest || []).find((l) => l.includes("deleted by hand")) || "";
  ok("the digest names the tree GONE", /tree .*\(gone\)/.test(goneLine), goneLine || "(no line)");
  const liveLine = (read?.digest || []).find((l) => l.includes("still there")) || "";
  ok("…and the live row's line does not", liveLine && !/\(gone\)/.test(liveLine), liveLine || "(no line)");

  // THE PAYLOAD THE CARD IS DRAWN FROM. The sweep clears a dead binding within seconds (that is the other half of this
  // card), so the DOM half draws the SERVER-SHAPED answer this read captured - the exact payload that carried
  // `worktreeGone: true` - rather than racing the sweep. The live row's answer rides beside it, so one route proves both
  // cards. This is the panel skill's own rule: route the endpoint, never mutate the page's state.
  const queuePayload = { assistant: { id: "assistant-1" }, queue: { ...read, found: true, tasks: read.tasks } };

  // ---- the board row -----------------------------------------------------------------------------------------
  section("the board row: a tree the disk no longer has");
  const stale = await waitFor(
    async () => {
      const s = await state();
      const p = (s.projects || []).find((x) => x.name === PROJECT) || null;
      const row = (p?.worktrees || []).find((r) => String(r.path || "").replace(/\\/g, "/") === boardTree) || null;
      return row && (row.stale || String(row.verdict || "") === "RELEASED") ? row : null;
    },
    { timeoutMs: 40_000, stepMs: 500, what: "the boot to reconcile the cached row into a gone row (STALE, or RELEASED once a scan has read the empty path)" },
  );
  ok("the deleted tree is kept as a gone row (STALE or RELEASED), not drawn as live", Boolean(stale), stale ? `${stale.verdict} ${String(stale.stale?.line || stale.released?.why || "")}` : "(no row)");
  ok(
    "…with the server's own reason",
    /gone from disk|no longer a worktree/.test(String(stale?.stale?.reason || "")) || /gone|not its own tree/i.test(String(stale?.released?.why || "")),
    String(stale?.stale?.reason || stale?.released?.why || ""),
  );

  // ---- the browser -------------------------------------------------------------------------------------------
  section("the page: the card and the row");
  mkdirSync(SHOT_DIR, { recursive: true });
  const result = await withBrowser(async ({ page, pageErrors }) => {
    await openPage(page, panel.base, { selector: "#job-prompt" });
    await page.setViewportSize({ width: 1400, height: 950 });

    // THE QUEUE CARD. The assistant pane, its Queue sub-tab, and the gone row's fold opened.
    if (await page.locator("#assistant").isHidden()) await page.locator("#btn-assistant").click();
    await page.waitForSelector('#as-tabs [data-as-tab="assistant-1"]');
    await page.click('#as-tabs [data-as-tab="assistant-1"]');
    await page.click('#as-subtabs [data-as-subtab="queue"]');
    await page.route("**/api/assistant/queue*", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(queuePayload) }),
    );
    await page.waitForSelector("#as-queue:not(.hidden)");
    const card = page.locator('#as-queue [data-as-qrow="1"]');
    await card.waitFor({ state: "visible", timeoutMs: 20_000 });
    const fold = card.locator("details.as-task-more");
    const hasFold = (await fold.count()) > 0;
    ok("the gone row's card has its folded meta", hasFold, hasFold ? "details.as-task-more" : "(no fold)");
    if (hasFold) await fold.locator("summary").click();
    const goneCard = await page.evaluate(() => {
      const row = document.querySelector('#as-queue [data-as-qrow="1"]');
      const span = row?.querySelector(".as-task-tree-gone");
      const chip = span?.querySelector(".as-gone-chip");
      const r = span?.getBoundingClientRect() || null;
      return chip
        ? {
            text: (chip.textContent || "").trim(),
            spanText: (span.textContent || "").trim(),
            title: span.getAttribute("title") || "",
            colour: getComputedStyle(chip).color,
            border: getComputedStyle(chip).borderTopColor,
            visible: Boolean(r && r.width > 0 && r.height > 0),
          }
        : null;
    });
    ok("the card draws the gone chip beside the path", Boolean(goneCard) && goneCard.visible, goneCard ? goneCard.spanText : "(no chip)");
    eq("…with the word", goneCard?.text, "gone");
    ok("…on the path the row was bound to", String(goneCard?.spanText || "").includes(QUEUE_MISSING), goneCard?.spanText || "");
    ok("…and a title that says the folder is gone", /that folder is gone from disk/.test(goneCard?.title || ""), goneCard?.title || "");
    ok("…in the amber the gone family uses", String(goneCard?.border || "").includes("90, 74, 28") || String(goneCard?.colour || "").includes("255, 202, 122"), `${goneCard?.colour} / ${goneCard?.border}`);
    const liveCard = await page.evaluate(() => {
      const row = document.querySelector('#as-queue [data-as-qrow="2"]');
      const fold = row?.querySelector("details.as-task-more");
      if (fold && !fold.open) fold.open = true;
      return Boolean(row?.querySelector(".as-gone-chip"));
    });
    ok("a card on a live tree draws no chip", liveCard === false);
    await page.screenshot({ path: path.join(SHOT_DIR, "01-queue-card-gone.png") });

    // THE BOARD ROW. A fresh context starts with every project collapsed; the head opens it.
    await page.locator(`#projects .project-head[data-toggle-project="${PROJECT}"]`).click();
    await page.waitForSelector(`#projects tr.row[data-key="${PROJECT}::${boardTree}"]`);
    // The row is drawn from the tree cache before the reconcile marks it stale; the mark appears on the repaint the
    // STALE verdict causes, so this waits for the mark itself instead of reading the seeded row.
    await page
      .waitForSelector(`#projects tr.row[data-key="${PROJECT}::${boardTree}"] td.name .row-gone`, { timeout: 30_000 })
      .catch(() => null);
    const boardMark = await page.evaluate((key) => {
      const tr = document.querySelector(`#projects tr.row[data-key="${key}"]`);
      const mark = tr?.querySelector("td.name .row-gone");
      const name = tr?.querySelector("td.name .row-name");
      const r = mark?.getBoundingClientRect() || null;
      const n = name?.getBoundingClientRect() || null;
      return mark
        ? {
            text: (mark.textContent || "").trim(),
            title: mark.getAttribute("title") || "",
            visible: Boolean(r && r.width > 0 && r.height > 0),
            afterName: Boolean(r && n && r.left >= n.left),
            badge: (tr.querySelector("td.verdict")?.textContent || "").trim(),
          }
        : null;
    }, `${PROJECT}::${boardTree}`);
    ok("the board row draws the gone mark beside its name", Boolean(boardMark) && boardMark.visible, boardMark ? boardMark.text : "(no mark)");
    eq("…with the word", boardMark?.text, "gone");
    ok("…drawn after the name", boardMark?.afterName === true);
    ok(
      "…carrying the server's own sentence",
      /last seen .* at .* - .*(gone from disk|no longer a worktree)/.test(boardMark?.title || "") || /gone|not its own tree|git answers for/i.test(boardMark?.title || ""),
      boardMark?.title || "",
    );
    ok("…and the badge says one of the two gone states", ["STALE", "RELEASED"].includes(String(boardMark?.badge || "")), String(boardMark?.badge || ""));
    await page.screenshot({ path: path.join(SHOT_DIR, "02-board-row-gone.png") });

    eq("no page errors while the panes ran", pageErrors.length, 0);
    return { errors: pageErrors.slice(0, 5) };
  });
  if (result?.errors?.length) console.log(`      page errors: ${result.errors.join(" | ")}`);
  console.log(`\n      shots: ${SHOT_DIR}`);
} finally {
  await panel.stop();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* the sandbox is throwaway; a locked file is not a failed check */
  }
}

console.log(`\n${failures ? "FAILED" : "OK"}  ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
