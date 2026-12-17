// The worktree row's controls, proved on the real page: WHERE they are, WHAT each state says, and that the strip they
// moved into holds them at one size.
//
//   node tools/verify-worktree-row-actions.mjs
//   PANEL_VERIFY_ARTIFACTS=<dir> node tools/verify-worktree-row-actions.mjs   # one PNG per row state
//
// WHAT THIS GUARDS. Row 1172 moved two controls and deleted a third:
//
//   (1) the ✎ (rename, `data-rename-tree`) and the WORKTREE padlock (`data-lock-scope="tree"`) left the name line and
//       joined the row's `.row-actions` strip, beside the + (cut a child), the ⟳ (reconcile) and the ✕ (remove). One
//       row's controls live in one cell now, and the name line carries only what is about the name: the ▶ probe, the
//       name, the gone word, the parent gap, the collision diamond and the amber review mark.
//   (2) the turnover mark (a blue ⇄) is GONE from the name line. The blue name already says the tree stands on the
//       project's turnover branch; a second mark for one fact spent the name's width. `isTurnoverBranchRow` stays.
//   (3) the BRANCH padlock (`.btn-branch-lock`, `data-lock-scope="branch"`) did NOT move: it stays in the branch cell,
//       where the branch is read, and the two locks must not converge into one control.
//
// Every state is driven through the panel's OWN route (POST /api/worktree/lock) and read back off the rendered page, so
// "the tooltips say which scope is locked" is a reading of the buttons a reader sees, not of the template:
//
//   ordinary      open padlock in the strip, aria-pressed=false, a "lock this worktree" title, no is-locked class
//   tree-locked   closed padlock in the strip, aria-pressed=true, "click to unlock it", the strip's class and the <tr>
//                 both locked
//   branch-locked open padlock in the strip with a title naming the BRANCH and offering to lock this worktree as well;
//                 the branch cell's own padlock closed and pressed - the two bits told apart on one row
//   turnover      the name blue and `is-turnover`, NO mark anywhere on the row, the strip ordinary
//
// The SIZES are measured, not asserted: the strip's five buttons must share one box, and the padlock's emoji ink must
// land within 2px of the ✕'s glyph ink - which is what "smaller glyphs that match the action buttons' own size" means.
// The strip's content must also fit inside the cell the chart gives it, or the last control hangs over the closing rule.
//
// The click is driven in headless Chromium over a sandbox panel, not read off the template: the page's own delegated
// listeners (click for the buttons) are what answer. `window.prompt` is replaced in an init script so the ✎'s box can be
// recorded instead of blocking the run; returning null is the reader cancelling, so nothing is renamed.
//
// Sandbox only: a throwaway repo with four hand-cut worktrees, its own PANEL_CONFIG, logs and port, and a dead
// apiServer. The live panel on 7331 and the live gateway are never touched.
//
// HARNESS: LIVE GATE
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");

let failures = 0;
let checks = 0;
function check(name, got, want) {
  checks += 1;
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
}
function ok(name, cond, extra = "") {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
}
const note = (text) => console.log(`      ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeoutMs = 30_000, stepMs = 250, what = "condition" } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    let got = false;
    try {
      got = await fn();
    } catch {
      got = false;
    }
    if (got) return true;
    if (Date.now() > until) {
      console.log(`      (timed out after ${timeoutMs}ms waiting for ${what})`);
      return false;
    }
    await sleep(stepMs);
  }
}

const git = (dir, args) => {
  try {
    return { ok: true, out: execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", windowsHide: true }).trim() };
  } catch (e) {
    return { ok: false, out: String((e && e.stdout) || "").trim(), err: String((e && e.message) || e) };
  }
};
const commit = (where, message) => {
  git(where, ["add", "-A"]);
  return git(where, ["-c", "user.name=verify", "-c", "user.email=verify@localhost", "commit", "-q", "-m", message]);
};
const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN  the worktree row's controls were not exercised in a browser.");
  console.log("  re-run with a Playwright install, e.g. PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/verify-worktree-row-actions.mjs");
  process.exit(2);
}

// ---- the sandbox: four trees, one per state the row can be in ------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-row-actions-"));
const rootDir = path.join(dir, "scan-root");
const repo = path.join(rootDir, "sandbox-repo");
const home = path.join(dir, "hermes-home");
const configDir = path.join(dir, "panel");
const treeAt = (name) => path.join(repo, ".worktrees", name);
const ONE = treeAt("one-tree-1a2b3c");
const TWO = treeAt("two-tree-2b3c4d");
const THREE = treeAt("three-tree-3c4d5e");
const TURN = treeAt("turn-tree-4d5e6f");
const ONE_BRANCH = "wtgui/one-tree-1a2b3c";
const TWO_BRANCH = "wtgui/two-tree-2b3c4d";
const THREE_BRANCH = "wtgui/three-tree-3c4d5e";
// The project's turnover branch. A worktree stands on it, so the row is an ORDINARY row drawn blue - which is the state
// the deleted ⇄ used to mark, and the reason the mark said nothing the colour does not.
const TURNOVER_BRANCH = "20261217_1200_TASK-1_row-actions";
for (const d of [repo, path.join(repo, ".worktrees"), home, configDir]) mkdirSync(d, { recursive: true });
git(repo, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# sandbox repo\n", "utf8");
writeFileSync(path.join(repo, ".gitignore"), ".worktrees/\n", "utf8");
commit(repo, "seed the sandbox repo");
for (const [dirName, branch] of [
  ["one-tree-1a2b3c", ONE_BRANCH],
  ["two-tree-2b3c4d", TWO_BRANCH],
  ["three-tree-3c4d5e", THREE_BRANCH],
  ["turn-tree-4d5e6f", TURNOVER_BRANCH],
]) {
  git(repo, ["worktree", "add", "-q", "-b", branch, treeAt(dirName)]);
  writeFileSync(path.join(treeAt(dirName), "one.txt"), `sandbox work in ${dirName}\n`, "utf8");
  commit(treeAt(dirName), `do the ${dirName} work`);
}

const port = await (async () => {
  const { createServer } = await import("node:http");
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port: p } = s.address();
      s.close(() => resolve(p));
    });
  });
})();
const configPath = path.join(configDir, "config.json");
writeFileSync(
  configPath,
  `${JSON.stringify(
    {
      port,
      host: "127.0.0.1",
      scanRoots: [rootDir],
      refreshSeconds: 3600,
      worktreeSeconds: 3600,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      fetchSeconds: -1,
      threads: 1,
      scanMode: "all",
      // Every row on the chart: the top-count arrow holds rows back by default, and a held row cannot be read.
      chartTopCount: 0,
      defaultCwd: repo,
      projectsCacheFile: path.join(configDir, "logs", "projects.json"),
      apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
      assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
      // The turnover branch is the project's own record (lib/project-turnover.js), merged onto the scanned repo by name:
      // naming it here is what makes the fourth row draw its blue name and `is-turnover`.
      projects: [{ name: "sandbox-repo", path: repo, turnoverBranches: [TURNOVER_BRANCH] }],
    },
    null,
    2,
  )}\n`,
  "utf8",
);

const base = `http://127.0.0.1:${port}`;
const panelLog = [];
let panel = null;
const startPanel = async () => {
  panel = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PANEL_CONFIG: configPath, HERMES_HOME: home, PANEL_TOKEN: "", API_SERVER_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  panel.stdout.on("data", (d) => panelLog.push(...String(d).split(/\r?\n/).filter(Boolean)));
  panel.stderr.on("data", (d) => panelLog.push(...String(d).split(/\r?\n/).filter(Boolean)));
  const up = await waitFor(async () => (await fetch(`${base}/api/state`)).ok, { timeoutMs: 40_000, what: "the sandbox panel to answer /api/state" });
  if (!up) throw new Error(`the sandbox panel never came up on ${base}\n${panelLog.slice(-15).join("\n")}`);
};
const stopPanel = async () => {
  if (!panel) return;
  const p = panel;
  panel = null;
  await new Promise((resolve) => {
    p.on("exit", resolve);
    p.kill();
    setTimeout(resolve, 6000);
  });
};
const state = async () => (await fetch(`${base}/api/state`)).json();
const rowFor = async (treePath) => {
  const s = await state();
  return s.projects?.find((p) => p.name === "sandbox-repo")?.worktrees?.find((w) => norm(w.path) === norm(treePath)) || null;
};
// The reader's own write, driven through the route the row's padlock posts to (public/board/worktrees.js
// `toggleWorktreeLock`), so the states under test are records this panel wrote.
const postLock = async (treePath, branch, scope) => {
  const row = await rowFor(treePath);
  const r = await fetch(`${base}/api/worktree/lock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: "sandbox-repo", path: row?.path || treePath, branch, scope }),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
};

let browser = null;
const run = async () => {
  await startPanel();
  // A row boards as soon as the scanner sees the directory and its BRANCH arrives on a later read, so "four rows are
  // here" is not yet "four rows can be read": the lock record, the turnover blue and the row key all stand on a field
  // that is undefined until the git read lands. The wait is the fixture's, not the page's, and it names what it wants.
  const linkedRows = async () => {
    const s = await state();
    const list = s.projects?.find((p) => p.name === "sandbox-repo")?.worktrees || [];
    // The project's own checkout is a row too, so the count is over the linked trees this fixture cut.
    return list.filter((r) => norm(r.path).includes("/.worktrees/"));
  };
  const ready = await waitFor(async () => {
    const list = await linkedRows();
    return list.length === 4 && list.every((r) => r.branch);
  }, { timeoutMs: 90_000, what: "four linked rows with their branches read" });
  ok("the sandbox's four linked worktrees are on the board, with their branches read", ready, JSON.stringify((await linkedRows()).map((r) => `${r.name}:${r.branch || "no branch"}`)));
  if (!ready) throw new Error("the rows never boarded");
  const rows = await linkedRows();
  const byPath = (v) => rows.find((r) => norm(r.path) === norm(v)) || null;
  ok("the fourth tree stands on the project's turnover branch", String(byPath(TURN)?.branch || "") === TURNOVER_BRANCH, String(byPath(TURN)?.branch || ""));
  const project = (await state()).projects?.find((q) => q.name === "sandbox-repo");
  note(`turnoverBranches ${JSON.stringify(project?.turnoverBranches || null)}`);

  // TWO STATES SEEDED THROUGH THE PANEL'S OWN ROUTE before the page opens: one tree locked, and one tree whose BRANCH
  // (and not the tree) is locked. The ordinary and turnover rows are left alone.
  const lockTwo = await postLock(TWO, TWO_BRANCH, "tree");
  ok("POST /api/worktree/lock locked the second worktree", lockTwo.status === 200 && Boolean(lockTwo.body?.locked), `${lockTwo.status} ${JSON.stringify(lockTwo.body)?.slice(0, 120)}`);
  const lockThree = await postLock(THREE, THREE_BRANCH, "branch");
  ok("POST /api/worktree/lock locked the third tree's BRANCH", lockThree.status === 200 && Boolean(lockThree.body?.locked), `${lockThree.status} ${JSON.stringify(lockThree.body)?.slice(0, 120)}`);
  const plainRow = await rowFor(ONE);
  ok("the ordinary tree carries no lock record at all", Boolean(plainRow) && !plainRow.lock, JSON.stringify(plainRow?.lock || null));
  const branchRow = await rowFor(THREE);
  ok(
    "the branch-locked tree's record says branch, not tree",
    Boolean(branchRow?.lock?.branchLocked) && branchRow?.lock?.tree === false,
    JSON.stringify(branchRow?.lock || null),
  );

  browser = await pw.chromium.launch({ headless: true, args: ["--disable-features=OverlayScrollbar,FluentOverlayScrollbar"] });
  // deviceScaleFactor 2: the captures are the report's evidence, and a 21px button read at 1x is a smudge.
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => {
    localStorage.setItem("wm.expandedProjects", JSON.stringify(["sandbox-repo"]));
    window.__rowPrompts = [];
    window.prompt = (message, value) => {
      window.__rowPrompts.push({ message: String(message || ""), value: String(value ?? "") });
      return null;
    };
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String((e && e.message) || e)));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  // The chart's key is built from the path the SCANNER reported, so the selector is built from that same string: a
  // lowercased fixture path is a selector that matches nothing, which reads as "the row never painted".
  const livePath = (v) => byPath(v)?.path || v;
  const rowSel = (v) => `tr.row[data-key="sandbox-repo::${livePath(v)}"]`;
  const oneRow = rowSel(ONE);
  await page.waitForSelector(oneRow, { timeout: 30_000 });
  await waitFor(async () => (await page.evaluate(() => document.querySelectorAll("tr.row[data-key]").length)) >= 4, { what: "all four rows" });

  // ---- 1. where the controls are ------------------------------------------------------------------
  console.log("\n-- 1. one row's controls live in one cell");
  const shape = await page.evaluate((sel) => {
    const tr = document.querySelector(sel);
    if (!tr) return { error: "no row" };
    const nameCell = tr.querySelector("td.name");
    const actions = tr.querySelector("td.row-actions");
    const branch = tr.querySelector("td.branch");
    const buttonsIn = (cell) =>
      cell
        ? [...cell.querySelectorAll("button")].map((b) => ({
            text: b.textContent.trim(),
            cls: b.className,
            scope: b.getAttribute("data-lock-scope") || "",
            rename: b.hasAttribute("data-rename-tree"),
            child: b.hasAttribute("data-child-tree"),
            refresh: b.hasAttribute("data-refresh-tree"),
            del: b.hasAttribute("data-del-tree"),
            agent: b.hasAttribute("data-agent-path"),
            title: b.title,
            pressed: b.getAttribute("aria-pressed"),
          }))
        : [];
    return {
      name: buttonsIn(nameCell),
      actions: buttonsIn(actions),
      branch: buttonsIn(branch),
      turnoverMarks: tr.querySelectorAll(".turnover-mark").length,
      arrow: (tr.textContent || "").includes("\u21c4"),
      strayNameWork: document.querySelectorAll("[data-name-tree], .btn-row-name-work").length,
      actionsContent: actions ? { sw: actions.scrollWidth, cw: actions.clientWidth } : null,
    };
  }, oneRow);
  ok("the row is on the page", !shape.error, shape.error || "");
  check("the name line draws exactly ONE button, the ▶ probe", shape.name.map((b) => (b.agent ? "play" : "other")), ["play"]);
  check("no ✎ and no padlock are left in the name cell", shape.name.filter((b) => b.rename || b.scope === "tree").length, 0);
  check("no turnover mark is drawn on the row", shape.turnoverMarks, 0);
  ok("no ⇄ glyph is left anywhere on the row", !shape.arrow);
  check("no ✦ button is left anywhere on the page", shape.strayNameWork, 0);
  check(
    "the actions strip draws rename, tree lock, child, reconcile, remove - in that order",
    shape.actions.map((b) => (b.rename ? "rename" : b.scope === "tree" ? "lock" : b.child ? "child" : b.refresh ? "refresh" : b.del ? "delete" : `other:${b.cls}`)),
    ["rename", "lock", "child", "refresh", "delete"],
  );
  check("the name (✎) button is still the pencil", shape.actions[0]?.text, "\u270e");
  check("the strip's lock is the WORKTREE scope, and the only one", [shape.actions[1]?.scope, shape.actions.filter((b) => b.scope === "tree").length], ["tree", 1]);
  check("the branch cell keeps its own padlock, and it did not move into the strip", [shape.branch.filter((b) => b.scope === "branch").length, shape.actions.filter((b) => b.scope === "branch").length], [1, 0]);
  ok("the strip's content fits the cell the chart gave it", Boolean(shape.actionsContent) && shape.actionsContent.sw <= shape.actionsContent.cw + 1, JSON.stringify(shape.actionsContent));
  // ON SCREEN, NOT ONLY IN THE DOM: a control inside a clipped or zero-height box keeps its rect, its tabindex and its
  // role, and a sighted reader has no target. The strip is the chart's LAST column, and the chart scrolls sideways when
  // the card is narrower than its columns, so the cell is scrolled into view FIRST - measuring a control at x=1615 in a
  // 1600px window tests the scroll position, not the control. Then each button's CENTRE must hit that button and its
  // box must sit inside both the row and the window.
  const onScreen = await page.evaluate((sel) => {
    const tr = document.querySelector(sel);
    const strip = tr?.querySelector("td.row-actions");
    if (!tr || !strip) return null;
    strip.scrollIntoView({ block: "center", inline: "end" });
    const row = tr.getBoundingClientRect();
    return [...strip.querySelectorAll("button")].map((b) => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
      return {
        kind: b.hasAttribute("data-rename-tree") ? "rename" : b.getAttribute("data-lock-scope") === "tree" ? "lock" : b.hasAttribute("data-child-tree") ? "child" : b.hasAttribute("data-refresh-tree") ? "refresh" : "delete",
        w: Math.round(r.width * 10) / 10,
        h: Math.round(r.height * 10) / 10,
        inside: r.left >= row.left - 0.5 && r.right <= row.right + 0.5 && r.top >= row.top - 0.5 && r.bottom <= row.bottom + 0.5,
        inWindow: r.left >= 0 && r.right <= window.innerWidth + 0.5,
        hitSelf: Boolean(hit) && (hit === b || b.contains(hit)),
        hitWhat: hit ? `${hit.tagName}.${String(hit.className || "").split(" ").join(".")}@${Math.round(r.left)},${Math.round(r.top)}` : "none",
      };
    });
  }, oneRow);
  ok("every strip control has a real box on screen", Boolean(onScreen) && onScreen.every((b) => b.w > 10 && b.h > 10), JSON.stringify(onScreen?.map((b) => `${b.kind} ${b.w}x${b.h}`)));
  ok("…its centre hits the button itself, so nothing is painted over it", Boolean(onScreen) && onScreen.every((b) => b.hitSelf), JSON.stringify(onScreen?.filter((b) => !b.hitSelf).map((b) => `${b.kind} -> ${b.hitWhat}`)));
  ok("…and it sits inside the row's own box, so nothing clipped it", Boolean(onScreen) && onScreen.every((b) => b.inside), JSON.stringify(onScreen?.filter((b) => !b.inside).map((b) => b.kind)));
  ok("…and inside the window once the strip is scrolled to", Boolean(onScreen) && onScreen.every((b) => b.inWindow), JSON.stringify(onScreen?.filter((b) => !b.inWindow).map((b) => b.kind)));

  // ---- 2. the four states --------------------------------------------------------------------------
  console.log("\n-- 2. the four states, read off the rendered buttons");
  const readRow = (p) =>
    page.evaluate((sel) => {
      const tr = document.querySelector(sel);
      if (!tr) return null;
      const lock = tr.querySelector('td.row-actions [data-lock-scope="tree"]');
      const branchLock = tr.querySelector('td.branch [data-lock-scope="branch"]');
      const name = tr.querySelector("td.name .row-name");
      return {
        lockText: lock ? lock.textContent.trim() : null,
        lockPressed: lock ? lock.getAttribute("aria-pressed") : null,
        lockClass: lock ? lock.className : "",
        lockTitle: lock ? lock.title : "",
        lockAria: lock ? lock.getAttribute("aria-label") : "",
        branchLockText: branchLock ? branchLock.textContent.trim() : null,
        branchLockPressed: branchLock ? branchLock.getAttribute("aria-pressed") : null,
        branchLockTitle: branchLock ? branchLock.title : "",
        rowClass: tr.className,
        rowLocked: tr.classList.contains("is-locked"),
        nameClass: name ? name.className : "",
        nameColour: name ? getComputedStyle(name).color : "",
        nameInline: name ? name.getAttribute("style") || "" : "",
      };
    }, rowSel(p));

  const plain = await readRow(ONE);
  const treeLocked = await readRow(TWO);
  const branchLocked = await readRow(THREE);
  const turnover = await readRow(TURN);

  // ordinary
  check("an ordinary row: the strip's lock is open, unpressed and unclassed", [plain.lockText, plain.lockPressed, plain.lockClass.includes("is-locked")], ["\u{1F513}", "false", false]);
  ok("…and its title offers the LOCK and says what a locked worktree refuses", /^lock this worktree/.test(plain.lockTitle) && /can never be deleted/.test(plain.lockTitle), plain.lockTitle);
  check("…and its own aria-label names the worktree scope", plain.lockAria, "lock this worktree");
  check("…and the row carries no is-locked", plain.rowLocked, false);

  // tree locked
  check("a tree-locked row: the strip's lock is closed, pressed and classed", [treeLocked.lockText, treeLocked.lockPressed, treeLocked.lockClass.includes("is-locked")], ["\u{1F512}", "true", true]);
  ok("…its title offers the UNLOCK", /click to unlock it/.test(treeLocked.lockTitle), treeLocked.lockTitle);
  check("…and the <tr> says the row is locked", treeLocked.rowLocked, true);

  // branch locked
  check("a branch-locked row: the STRIP's lock still reads open and unpressed", [branchLocked.lockText, branchLocked.lockPressed, branchLocked.lockClass.includes("is-locked")], ["\u{1F513}", "false", false]);
  ok(
    "…and its title says the branch is what is locked, and offers to lock this worktree too",
    /not locked itself, but branch wtgui\/three-tree-3c4d5e is/.test(branchLocked.lockTitle) && /click to lock this worktree as well/.test(branchLocked.lockTitle),
    branchLocked.lockTitle,
  );
  check("…while the BRANCH cell's padlock reads closed and pressed", [branchLocked.branchLockText, branchLocked.branchLockPressed], ["\u{1F512}", "true"]);
  ok(
    "…and ITS title is the BRANCH's own sentence: the unlock offer, every worktree on that branch, and not the worktree's",
    /click to unlock it/.test(branchLocked.branchLockTitle) && /Every worktree on wtgui\/three-tree-3c4d5e/.test(branchLocked.branchLockTitle) && !/^lock this worktree/.test(branchLocked.branchLockTitle),
    branchLocked.branchLockTitle,
  );
  check("…and the row itself is banded locked, like any protected tree", branchLocked.rowLocked, true);

  // turnover
  check("a turnover row: the name is classed is-turnover and its ink is the panel blue", [turnover.nameClass.includes("is-turnover"), turnover.nameInline.includes("color:var(--blue)")], [true, true]);
  check("…and the strip's lock is ordinary: the mark was never the lock's business", [turnover.lockText, turnover.lockPressed], ["\u{1F513}", "false"]);
  note(`the turnover row's name ink is ${turnover.nameColour}`);

  // ---- 3. the sizes: one strip, one box, and a smaller padlock --------------------------------------
  console.log("\n-- 3. the strip's five controls share one box, and the padlock's ink is a glyph's size");
  const sizes = await page.evaluate((sel) => {
    const tr = document.querySelector(sel);
    const strip = tr?.querySelector("td.row-actions");
    if (!strip) return null;
    const boxes = [...strip.querySelectorAll("button")].map((b) => {
      const r = b.getBoundingClientRect();
      const cs = getComputedStyle(b);
      // The GLYPH's ink: a range over the button's own text node, which is the glyph and nothing else.
      const range = document.createRange();
      range.selectNodeContents(b);
      const ink = range.getBoundingClientRect();
      return {
        kind: b.hasAttribute("data-rename-tree") ? "rename" : b.getAttribute("data-lock-scope") === "tree" ? "lock" : b.hasAttribute("data-child-tree") ? "child" : b.hasAttribute("data-refresh-tree") ? "refresh" : "delete",
        w: Math.round(r.width * 10) / 10,
        h: Math.round(r.height * 10) / 10,
        inkW: Math.round(ink.width * 10) / 10,
        inkH: Math.round(ink.height * 10) / 10,
        font: cs.font,
        border: cs.borderTopWidth,
      };
    });
    return { boxes, stripH: Math.round(strip.getBoundingClientRect().height * 10) / 10, rowH: Math.round(tr.getBoundingClientRect().height * 10) / 10 };
  }, oneRow);
  note(`boxes: ${sizes.boxes.map((b) => `${b.kind} ${b.w}x${b.h} ink ${b.inkW}x${b.inkH}`).join(" | ")}`);
  const glyphBoxes = sizes.boxes.filter((b) => b.kind !== "lock");
  // ONE BOX, DIFFERENT GLYPHS. The glyphs advance differently (the pencil is wider than the cross, the + narrower than
  // either), so the widths are NOT the claim: the claim is that every button carries the same chrome - the same height,
  // the same font and border, and the same `width minus ink` ring of padding and rounding - and only the glyph inside
  // it differs. That is what "the action strip's own size" means; a box that sized itself to its glyph would be a
  // second icon language.
  const chrome = (b) => Math.round((b.w - b.inkW) * 10) / 10;
  ok(
    "every glyph control in the strip is the same box, and only its glyph differs",
    glyphBoxes.every((b) => Math.abs(b.h - glyphBoxes[0].h) <= 1 && Math.abs(chrome(b) - chrome(glyphBoxes[0])) <= 1.5 && b.font === glyphBoxes[0].font && b.border === glyphBoxes[0].border),
    JSON.stringify(glyphBoxes.map((b) => `${b.kind} ${b.w}x${b.h} chrome ${chrome(b)}`)),
  );
  const lockBox = sizes.boxes.find((b) => b.kind === "lock");
  ok("the padlock's box is the same height as the glyph buttons'", Boolean(lockBox) && Math.abs(lockBox.h - glyphBoxes[0].h) <= 1, `${lockBox?.h} vs ${glyphBoxes[0]?.h}`);
  const delInk = sizes.boxes.find((b) => b.kind === "delete")?.inkH || 0;
  ok("…and its emoji INK is within 2px of the ✕'s glyph ink, so it reads at that size", Boolean(lockBox) && Math.abs(lockBox.inkH - delInk) <= 2, `padlock ink ${lockBox?.inkH} vs ✕ ink ${delInk}`);
  ok("no control in the strip is taller than the cell it sits in", sizes.stripH <= sizes.rowH + 0.5, `strip ${sizes.stripH} in a ${sizes.rowH} row`);

  // ---- 4. the ✎ still opens the rename, from its new cell -------------------------------------------
  console.log("\n-- 4. the ✎ still opens the rename prompt, from the strip");
  await page.locator(`${oneRow} td.row-actions [data-rename-tree]`).click();
  const prompts = await page.evaluate(() => window.__rowPrompts || []);
  check("clicking the ✎ opens the rename prompt once", prompts.length, 1);
  ok("the prompt names the tree and its directory", /name this worktree/.test(prompts[0]?.message || "") && /directory:/.test(prompts[0]?.message || ""), prompts[0]?.message?.split("\n")[0] || "");
  ok("the prompt offers the row's current name", String(prompts[0]?.value || "").length > 0, prompts[0]?.value || "");
  check("cancelling the prompt renames nothing", norm((await rowFor(ONE))?.path || ""), norm(plainRow?.path || ONE));

  // ---- 5. the padlock still toggles, from the strip ------------------------------------------------
  console.log("\n-- 5. the padlock toggles the worktree lock, and leaves the branch lock alone");
  const lockSel = `${oneRow} td.row-actions [data-lock-scope="tree"]`;
  await page.locator(lockSel).click();
  const locked = await waitFor(async () => page.evaluate((s) => document.querySelector(s)?.getAttribute("aria-pressed") === "true", lockSel), { timeoutMs: 15_000, what: "the worktree lock to read pressed" });
  ok("clicking the padlock locks the worktree", locked);
  const lockedRow = await rowFor(ONE);
  check("the panel's own record says the tree is locked", Boolean(lockedRow?.lock?.tree), true);
  check("the row paints the closed padlock", await page.locator(lockSel).textContent(), "\u{1F512}");
  ok("the row marks itself locked", String(await page.locator(oneRow).getAttribute("class")).includes("is-locked"), await page.locator(oneRow).getAttribute("class"));
  ok("the lock's title now offers the unlock", /click to unlock it/.test((await page.locator(lockSel).getAttribute("title")) || ""), await page.locator(lockSel).getAttribute("title"));
  check("the BRANCH lock of that tree is untouched by the tree press", await page.locator(`${oneRow} td.branch [data-lock-scope="branch"]`).getAttribute("aria-pressed"), "false");

  await page.locator(lockSel).click();
  const released = await waitFor(async () => page.evaluate((s) => document.querySelector(s)?.getAttribute("aria-pressed") === "false", lockSel), { timeoutMs: 15_000, what: "the worktree lock to read released" });
  ok("clicking it again unlocks the worktree", released);
  check("the panel's own record says it is unlocked", Boolean((await rowFor(ONE))?.lock?.tree), false);
  check("the row paints the open padlock again", await page.locator(lockSel).textContent(), "\u{1F513}");

  // ---- 6. captures, one per state ----------------------------------------------------------------
  console.log("\n-- 6. one capture per state");
  const shotDir = process.env.PANEL_VERIFY_ARTIFACTS;
  if (shotDir) {
    try {
      mkdirSync(shotDir, { recursive: true });
      // The states are as sections 2 and 5 left them: the second row locked on its tree (it was locked through the
      // panel's route before the page opened and nothing released it), the third on its branch only, the first and the
      // turnover row ordinary. Nothing is re-posted here: POST /api/worktree/lock TOGGLES, so a "put it back" write
      // would UNLOCK the row this figure is about.
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector(oneRow, { timeout: 30_000 });
      await waitFor(async () => (await page.evaluate(() => document.querySelectorAll("tr.row[data-key]").length)) >= 4, { what: "all four rows after the reload" });
      // A row is wider than the card at this width, so the chart scrolls and the LAST cell is the part off screen. Each
      // capture brings its own cell into view first: a figure of the actions strip has to show the actions strip. The
      // board repaints under a live snapshot, which detaches a row between two shots, so every figure re-waits for its
      // element and a lost one is NAMED rather than ending the run - the checks above are the gate, these are evidence.
      const shoot = async (sel, file, part) => {
        try {
          await page.waitForSelector(sel, { timeout: 15_000 });
          if (part) await page.evaluate(({ s, q }) => document.querySelector(`${s} ${q}`)?.scrollIntoView({ block: "center", inline: "end" }), { s: sel, q: part });
          await page.locator(part ? `${sel} ${part}` : sel).screenshot({ path: file });
          note(`screenshot ${file}`);
        } catch (e) {
          note(`screenshot skipped for ${path.basename(file)}: ${String((e && e.message) || e).split("\n")[0]}`);
        }
      };
      for (const [name, p] of [
        ["row-actions-ordinary", ONE],
        ["row-actions-tree-locked", TWO],
        ["row-actions-branch-locked", THREE],
        ["row-actions-turnover", TURN],
      ]) {
        const sel = rowSel(p);
        await shoot(sel, path.join(shotDir, `${name}-actions.png`), "td.row-actions");
        await shoot(sel, path.join(shotDir, `${name}-name.png`), "td.name");
        await shoot(sel, path.join(shotDir, `${name}.png`), null);
      }
      const board = path.join(shotDir, "row-actions-board-1600x1000.png");
      await page.screenshot({ path: board });
      note(`screenshot ${board}`);
    } catch (e) {
      note(`screenshot skipped: ${String((e && e.message) || e)}`);
    }
  }

  check("no page errors along the way", pageErrors, []);
  note("driven: the strip's membership and order, the four lock/turnover states, the sizes, the ✎'s prompt and the padlock's toggle.");
};

try {
  await run();
} catch (e) {
  failures += 1;
  console.log(`FAIL  the run threw: ${String((e && e.stack) || e)}`);
} finally {
  try {
    await browser?.close();
  } catch {
    /* already gone */
  }
  await stopPanel().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${checks} checks, ${failures} failed.`);
console.log(failures ? `RESULT: ${failures} FAILED` : "RESULT: ALL PASS");
process.exit(failures ? 1 : 0);
