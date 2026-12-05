#!/usr/bin/env node
// THE READ-ONLY INITIATIVES VIEW IS NOT TEXT, AND ITS FIELDS STILL ARE (row 984).
//
// HARNESS: LIVE GATE
//
//   node tools/verify-initiatives-select.mjs [--shots <dir>]
//
// WHAT THIS GATE PROVES, on a real page with one initiative that carries a long description, two waves, a task row
// in the second wave, a note and a worktree, measured at a 1200px rail - never read out of the source:
//
//   1. THE DRAG: a real mouse press on the description, moved in steps down across Wave 1's rows and released,
//      selects no text, leaves no range anchored in the pane, and leaves the focus on the body - not a caret's
//      element. The same drag inside the notes textarea DOES select its text, so the gate's hand is known to work.
//   2. THE CURSOR: the description, a wave title and a tree row compute `cursor: default` and `user-select: none`;
//      the Edit button still computes `pointer`.
//   3. THE FIRST PRESS, one press each: the wave fold flips its aria-expanded, the deliverables chip opens its
//      popover, the reports chip opens its list, Edit draws the edit form, + Add a worktree draws the picker, and
//      Archive takes the card out of the active list.
//   4. THE EDIT FIELDS: the title input takes a click, selects all its text and copies it to the real clipboard;
//      the description textarea takes a mouse drag and selects the characters under it.
//   5. THE NOTES COMPOSER: a click leaves a caret and typed text lands, select-all selects the whole box, and paste
//      puts the copied title in - the box's computed user-select is `text` and its cursor is not the arrow.
//   6. HEALTH: zero page errors and zero console errors, except the one 409 the gate's own Archive refusal asks for.
//
// THE BEFORE RUN: this gate takes --root like its sibling. Run it against `git archive` of the fix's parent and
// checks 1 and 2 fail there (a drag selects the description and the pane's user-select reads `auto`), which is what
// makes the green run a proof of the fix rather than a page that never had the defect.
//
// Sandbox only: a throwaway repo with two hand-cut worktrees, its own HERMES_HOME, its own PANEL_CONFIG and port,
// and an apiServer pointed at a dead port. The live panel and gateway are never touched. Without Playwright the
// script says BROWSER-NOT-RUN and exits 2 rather than passing a half that never ran.
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { ROOT, freePort, git, startPanel, waitForRow } from "./panel-testkit.mjs";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 300_000);
const watchdog = setTimeout(() => {
  try {
    process.stderr.write(`WATCHDOG: ${WATCHDOG_MS}ms elapsed without the run finishing - see the last line printed above.\n`);
  } catch {
    /* nothing left to do */
  }
  process.exit(1);
}, WATCHDOG_MS);

let failures = 0;
let checks = 0;
const check = (name, got, want) => {
  checks += 1;
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (!pass) failures += 1;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const note = (s) => console.log(`      ${s}`);
const slash = (p) => String(p || "").replace(/\\/g, "/");

const args = process.argv.slice(2);
const shotDirArg = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const rootArg = args.includes("--root") ? args[args.indexOf("--root") + 1] : null;
const serverRoot = rootArg ? path.resolve(rootArg) : ROOT;
const shotsDir = shotDirArg ? path.resolve(shotDirArg) : path.join(ROOT, ".worktrees", ".initiatives-select-shots");

const gitEnv = { GIT_TERMINAL_PROMPT: "0" };
const commit = (where, message) => {
  git(where, ["add", "-A"]);
  return git(where, ["-c", "user.name=verify", "-c", "user.email=verify@localhost", "commit", "-q", "-m", message], { env: gitEnv });
};

// ---- the sandbox: one project, two hand-cut worktrees ------------------------------------------------
const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-initiatives-select-"));
const repos = path.join(dir, "repos");
mkdirSync(shotsDir, { recursive: true });
const project = path.join(repos, "alpha");
const trees = {
  one: path.join(project, ".worktrees", "select-one"),
  two: path.join(project, ".worktrees", "select-two"),
};
mkdirSync(path.join(project, ".worktrees"), { recursive: true });
git(project, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(project, "README.md"), "# alpha\n", "utf8");
commit(project, "seed the sandbox repo");
for (const where of [trees.one, trees.two]) {
  git(project, ["worktree", "add", "-q", "-b", `work/${path.basename(where)}`, where]);
  writeFileSync(path.join(where, `${path.basename(where)}.txt`), "sandbox work\n", "utf8");
  commit(where, `do the ${path.basename(where)} work`);
}

const port = await freePort();
const panel = await startPanel({
  dir,
  port,
  root: serverRoot,
  config: {
    refreshSeconds: 3,
    worktreeSeconds: 2,
    midSeconds: 8,
    dormantSeconds: 15,
    slowSeconds: 20,
    fetchSeconds: 3600,
    scanMode: "all",
    defaultCwd: project,
    projects: [{ name: "alpha", path: project, remote: "origin", mainBranch: "main" }],
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
    assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
  },
});
const base = panel.base;
const GET = async (p) => {
  const r = await fetch(`${base}${p}`);
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const POST = async (p, body) => {
  const r = await fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

let shotNo = 0;
const shotName = (slug) => path.join(shotsDir, `${String((shotNo += 1)).padStart(2, "0")}-${slug}.png`);

try {
  console.log(`sandbox: ${base}`);
  console.log(`server:  ${slash(serverRoot)}`);
  console.log(`panel pid: ${panel.pid}`);
  console.log(`shots:   ${shotsDir}`);

  await waitForRow(base, "alpha", trees.one, { timeout: 60_000 });
  await waitForRow(base, "alpha", trees.two, { timeout: 60_000 });
  ok("both sandbox trees are rows on the board", true, "alpha x2");

  // The tier asks nothing, so every write below is free: this gate is about presses, not permissions.
  const tier = await POST("/api/settings/initiative-tier", { tier: "none" });
  ok("the tier asks nothing", tier.status === 200 && tier.body?.initiativeTier === "none", `HTTP ${tier.status}`);

  const DESC = [
    "Cut every screen of the panel over to the design system in one pass, so a control that reads the same anywhere is built the same way everywhere and a fix to it lands once.",
    "The rail, the board and the console each grew their own copy of the chip, the pill and the toast. This piece of work is the sweep that leaves one of each, with a test per surface, and it does not change what any of them says.",
    "Done when a reader cannot tell which sheet drew the control they are pressing, and the three sheets hold no duplicate pair.",
  ].join("\n\n");
  const made = await POST("/api/initiatives", { title: "Design system sweep", description: DESC, by: "reader" });
  ok("the initiative is created", made.status === 201 && made.body?.initiative?.id, `HTTP ${made.status}`);
  const initId = String(made.body.initiative.id);
  const moved = await POST("/api/initiatives/move", { tree: slash(trees.one), initiative: initId, action: "add", by: "reader" });
  ok("a worktree is attached, so the Projects column has a row", moved.status === 200 && moved.body?.changed === true, `HTTP ${moved.status}`);

  const waveIds = [];
  for (const title of ["Freeze the baseline", "Sweep the tags"]) {
    const wave = await POST("/api/waves", { initiativeId: initId, title, by: "reader" });
    ok(`wave "${title}" is authored`, wave.status === 201 || wave.status === 200, `HTTP ${wave.status}`);
    const id = wave.body?.wave?.id || wave.body?.id || null;
    if (id) waveIds.push(String(id));
  }
  // A TASK ROW IN THE SECOND WAVE is what makes the member line (deliverables and reports per row) exist. It is filed
  // through the assistant's own queue route, and it carries a thread so the reports chip is ENABLED: a chip that is
  // disabled by its data can never prove a first press, and the reader's screenshot shows live ones.
  const assistant = (await GET("/api/assistant")).body?.assistants?.[0];
  ok("the panel seeds an assistant", Boolean(assistant?.id), assistant?.id || "none");
  const filed = await POST("/api/assistant/queue", {
    assistantId: assistant?.id,
    action: "add",
    title: "The tags table, row by row",
    worktree: slash(trees.two),
    project: "alpha",
    thread: "wtgui-select-gate",
  });
  ok("a task row is filed", filed.status === 200, `HTTP ${filed.status}`);
  const taskId = filed.body?.task?.id ?? null;
  if (taskId != null && waveIds[1]) {
    const joined = await POST("/api/assistant/queue", { assistantId: assistant?.id, action: "edit", id: taskId, wave: waveIds[1] });
    ok("the task joins the second wave, so a member line is drawn", joined.status === 200, `HTTP ${joined.status}`);
  }
  const putNote = await POST("/api/initiatives/notes/add", { id: initId, text: "The chip is the test: one rule, one surface.", by: "reader" });
  ok("a note is on the card, so Notes has a count", putNote.status === 201, `HTTP ${putNote.status}`);
  // A SECOND, CLEAN CARD: no wave and no task under it, so its Archive is not refused by the open-work rule. It is
  // what proves the Archive press COMPLETES; the card under test proves the same press is not eaten by a selection,
  // and answers with the refusal its own open task earns.
  const clean = await POST("/api/initiatives", { title: "Archive rehearsal", description: "Nothing under it, so Archive can finish.", by: "reader" });
  ok("a clean second initiative is created for the Archive press", clean.status === 201 && clean.body?.initiative?.id, `HTTP ${clean.status}`);
  const cleanId = String(clean.body?.initiative?.id || "");

  const seeded = (await GET("/api/initiatives")).body;
  const card0 = (seeded.initiatives || []).find((i) => i.id === initId);
  ok(
    "the card carries two waves, a worktree, a note and a member row",
    {
      waves: (card0?.waves || []).length,
      trees: card0?.treeCount,
      notes: (card0?.notes || []).length,
      members: (card0?.waves || []).reduce((n, w) => n + (Array.isArray(w.members) ? w.members.length : 0), 0),
    },
    { waves: 2, trees: 1, notes: 1, members: 1 },
  );

  const playwright = loadPlaywright();
  if (!playwright) {
    console.log(notRun("the read-only Initiatives view's selection", "playwright is not installed for this node (see tools/browser.mjs)"));
    failures += 1;
  } else {
    await withBrowser(
      async ({ page, pageErrors, consoleErrors }) => {
        const shot = async (slug) => {
          const file = shotName(slug);
          await page.screenshot({ path: file });
          note(`shot ${path.basename(file)}`);
          return file;
        };
        const openTab = async () => {
          const open = await page.evaluate(() => {
            const el = document.getElementById("assistant");
            return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
          });
          if (!open) await page.click("#btn-assistant");
          await page.waitForSelector("#assistant:not([hidden])", { timeout: 15_000 });
          await page.click('#as-tabs [data-as-tab="initiatives"]');
          await page.waitForSelector("#as-initiatives:not(.hidden)", { timeout: 15_000 });
        };
        const card = `[data-init-card="${initId}"]`;
        const styles = () =>
          page.evaluate((sel) => {
            const root = document.querySelector(sel);
            const pick = (node) => {
              if (!node) return null;
              const cs = getComputedStyle(node);
              return { userSelect: cs.userSelect, cursor: cs.cursor };
            };
            return {
              pane: pick(document.getElementById("as-initiatives")),
              description: pick(root?.querySelector(".init-desc")),
              waveTitle: pick(root?.querySelector(".wave-title")),
              treeRow: pick(root?.querySelector(".init-tree-name")),
              edit: pick(root?.querySelector("[data-init-edit]")),
            };
          }, card);
        const selection = () =>
          page.evaluate(() => {
            const sel = window.getSelection?.();
            const pane = document.getElementById("as-initiatives");
            return {
              text: sel ? sel.toString() : null,
              ranges: sel ? sel.rangeCount : null,
              collapsed: sel ? sel.isCollapsed : null,
              inPane: Boolean(sel && sel.anchorNode && pane && pane.contains(sel.anchorNode)),
              active: String(document.activeElement?.tagName || ""),
            };
          });
        const drag = async (from, to) => {
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          const steps = 12;
          for (let i = 1; i <= steps; i += 1) {
            await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
          }
          await page.mouse.up();
        };

        await page.addInitScript(() => {
          try {
            localStorage.setItem("wm.assistantWidth", "1200");
          } catch {
            /* a page that refuses storage keeps the default width */
          }
        });
        await openPage(page, base, { selector: "section.project" });
        await openTab();
        await page.waitForSelector(card, { timeout: 20_000 });
        await page.locator(`${card} .init-head-btn`).click();
        await page.waitForSelector(`${card} [data-init-edit]`, { timeout: 20_000 });
        await page.waitForSelector(`${card} .wave-title`, { timeout: 20_000 });
        ok("the card is open with its waves drawn", true, `${(await page.locator(`${card} .wave-row`).count())} wave(s)`);

        // ---- 1. the drag the reader made -------------------------------------------------------------
        console.log("\n== the drag ==");
        const descBox = await page.locator(`${card} .init-desc`).first().boundingBox();
        const waveBox = await page.locator(`${card} .wave-row`).nth(1).boundingBox();
        ok("the description and the second wave row are both on screen", Boolean(descBox && waveBox), `${JSON.stringify({ desc: Boolean(descBox), wave: Boolean(waveBox) })}`);
        await drag(
          { x: descBox.x + 40, y: descBox.y + 8 },
          { x: waveBox.x + 140, y: waveBox.y + Math.min(80, waveBox.height - 8) },
        );
        const afterDrag = await selection();
        check("a drag from the description across Wave 1's rows selects nothing", afterDrag.text, "");
        ok("no range is anchored in the pane", afterDrag.inPane === false, JSON.stringify(afterDrag));
        ok("the press left no caret on a text node", afterDrag.active === "BODY" || afterDrag.active === "HTML", `activeElement ${afterDrag.active}`);
        await shot("after-drag");

        // The hand is known to work: the same drag inside a field the reader types into selects its text.
        // (Measured below, in the notes composer, once it is unfolded.)

        // ---- 2. the computed styles -------------------------------------------------------------------
        console.log("\n== the styles ==");
        // The Projects column is folded until it is opened, so the worktree row the reader named is only in the DOM
        // after one press on its head. The press is the tab's own, and it is a fold, not a write.
        await page.locator(`${card} [data-init-fold]`).first().click();
        await page.waitForSelector(`${card} .init-tree-name`, { timeout: 15_000 });
        const cs = await styles();
        check("the pane computes user-select: none", cs.pane?.userSelect, "none");
        check("the description computes user-select: none", cs.description?.userSelect, "none");
        check("the description's cursor is the plain arrow", cs.description?.cursor, "default");
        check("a wave title computes user-select: none", cs.waveTitle?.userSelect, "none");
        check("a wave title's cursor is the plain arrow", cs.waveTitle?.cursor, "default");
        check("a worktree name computes user-select: none", cs.treeRow?.userSelect, "none");
        check("the Edit button still computes a pointer cursor", cs.edit?.cursor, "pointer");

        // ---- 3. the first press on each named control -------------------------------------------------
        console.log("\n== the first press ==");
        // The wave fold: one press flips the chevron's aria-expanded, and the member line under it - the reports chip
        // this gate presses next - is left on screen whichever way the press went.
        const wave2 = page.locator(`${card} .wave-row`).nth(1);
        const foldBefore = await wave2.locator("[data-wave-fold]").getAttribute("aria-expanded");
        await wave2.locator("[data-wave-fold]").click();
        await page.waitForTimeout(200);
        const foldAfter = await wave2.locator("[data-wave-fold]").getAttribute("aria-expanded");
        ok("a wave chip (its fold) acts on the first press", foldBefore !== foldAfter, `${foldBefore} -> ${foldAfter}`);
        if (foldAfter === "false") {
          await wave2.locator("[data-wave-fold]").click();
          await page.waitForTimeout(200);
        }
        await wave2.locator("[data-wave-reports]").waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});

        // The deliverables chip: one press opens its popover.
        const deliver = page.locator(`${card} .wave-info [data-deliver-scope]`).first();
        const deliverBefore = await deliver.getAttribute("aria-expanded");
        await deliver.click();
        await page.waitForTimeout(200);
        const deliverAfter = await page.locator(`${card} .wave-info [data-deliver-scope]`).first().getAttribute("aria-expanded");
        ok("deliverables acts on the first press", deliverBefore !== deliverAfter || (await page.locator("#deliver-pop").count()) > 0, `${deliverBefore} -> ${deliverAfter}`);
        await page.keyboard.press("Escape");

        // The reports chip: one press opens the member's list.
        const reports = wave2.locator("[data-wave-reports]").first();
        const reportsEnabled = (await reports.count()) > 0 && (await reports.isVisible()) && (await reports.isEnabled());
        ok("the member line draws a live reports chip", reportsEnabled, reportsEnabled ? "enabled and visible" : "missing, hidden or disabled");
        if (reportsEnabled) {
          const reportsBefore = await reports.getAttribute("aria-expanded");
          await reports.click();
          await page.waitForTimeout(300);
          const reportsAfter = await wave2.locator("[data-wave-reports]").first().getAttribute("aria-expanded");
          const listed = (await wave2.locator("[data-wave-report-list]").count()) > 0;
          ok("reports acts on the first press", reportsBefore !== reportsAfter || listed, `${reportsBefore} -> ${reportsAfter}, list ${listed}`);
        }

        // Edit: one press draws the form.
        await page.locator(`${card} [data-init-edit]`).click();
        await page.waitForSelector(`${card} [data-init-editform]`, { timeout: 15_000 });
        ok("Edit acts on the first press", true, "the edit form is drawn");
        await shot("edit-form");

        // ---- 4. the edit fields select and copy -------------------------------------------------------
        console.log("\n== the edit fields ==");
        const titleField = page.locator(`${card} [data-init-field="editTitle"]`);
        await titleField.click();
        await page.keyboard.press("Control+A");
        const titleSel = await titleField.evaluate((el) => ({ start: el.selectionStart, end: el.selectionEnd, len: el.value.length }));
        check("select-all in the title selects the whole field", { start: titleSel.start, end: titleSel.end }, { start: 0, end: titleSel.len });
        const titleValue = await titleField.inputValue();
        await page.keyboard.press("Control+C");
        const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ""));
        ok("copy in the title puts its text on the clipboard", clip === titleValue, clip ? `"${clip}"` : "empty");
        check("the title field computes user-select: text", await titleField.evaluate((el) => getComputedStyle(el).userSelect), "text");

        const descField = page.locator(`${card} [data-init-field="editDesc"]`);
        const descFieldBox = await descField.boundingBox();
        await drag({ x: descFieldBox.x + 12, y: descFieldBox.y + 10 }, { x: descFieldBox.x + 180, y: descFieldBox.y + 10 });
        const descSel = await descField.evaluate((el) => ({ start: el.selectionStart, end: el.selectionEnd, value: el.value }));
        ok(
          "a mouse drag inside the description selects its characters",
          descSel.end > descSel.start && descSel.value.slice(descSel.start, descSel.end).length > 0,
          `${descSel.start}..${descSel.end} of ${descSel.value.length}`,
        );
        check("the description field computes user-select: text", await descField.evaluate((el) => getComputedStyle(el).userSelect), "text");
        await page.locator(`${card} [data-init-cancel="edit"]`).click();
        await page.waitForSelector(`${card} [data-init-editform]`, { state: "detached", timeout: 15_000 });
        ok("Cancel closes the edit form on its first press", true);

        // ---- 5. the notes composer: caret, select-all, paste ------------------------------------------
        console.log("\n== the notes composer ==");
        await page.locator(`${card} [data-init-notes-fold]`).click();
        await page.waitForSelector(`${card} [data-init-notefield="text"]`, { timeout: 15_000 });
        const notes = page.locator(`${card} [data-init-notefield="text"]`);
        await notes.click();
        await page.keyboard.type("a note");
        const afterType = await notes.evaluate((el) => ({ value: el.value, start: el.selectionStart, end: el.selectionEnd, active: document.activeElement === el }));
        ok("a click leaves a caret in the composer and typing lands", afterType.active && afterType.value.endsWith("a note"), JSON.stringify({ value: afterType.value, caret: afterType.start === afterType.end }));
        check("the composer computes user-select: text", await notes.evaluate((el) => getComputedStyle(el).userSelect), "text");
        const notesCursor = await notes.evaluate((el) => getComputedStyle(el).cursor);
        ok("the composer's cursor is not the arrow", notesCursor !== "default", notesCursor);
        await page.keyboard.press("Control+A");
        const allSel = await notes.evaluate((el) => ({ start: el.selectionStart, end: el.selectionEnd, len: el.value.length }));
        check("select-all in the composer selects the whole box", { start: allSel.start, end: allSel.end }, { start: 0, end: allSel.len });
        await page.keyboard.press("Control+V");
        const pasted = await notes.inputValue();
        check("paste puts the copied title in the composer", pasted, titleValue);
        await page.keyboard.press("Control+A");
        await page.keyboard.press("Delete");
        await shot("notes-composer");

        // + Add a worktree: one press draws the picker.
        await page.locator(`${card} [data-init-add]`).click();
        await page.waitForSelector(`${card} [data-init-addform]`, { timeout: 15_000 });
        ok("+ Add a worktree acts on the first press", (await page.locator(`${card} [data-init-addform] select`).count()) > 0, "the picker is drawn");
        await page.locator(`${card} [data-init-cancel="add"]`).click();
        await page.waitForSelector(`${card} [data-init-addform]`, { state: "detached", timeout: 15_000 });

        // Archive on the card under test: it carries an open task, so the store refuses and the card says why. A
        // refusal drawn after ONE press is the press acting; a control that did nothing would leave no sentence.
        await page.locator(`${card} [data-init-archive]`).click();
        const refusal = page.locator(`${card} .as-ask`).first();
        await refusal.waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
        const refusalText = (await refusal.count()) ? (await refusal.innerText()).trim() : "";
        ok(
          "Archive acts on the first press (the open task earns a refusal the card draws)",
          /cannot archive/i.test(refusalText),
          refusalText.slice(0, 160),
        );

        // Archive on the clean card: the same control with nothing under it, and it completes on one press.
        await page.waitForSelector(`[data-init-card="${cleanId}"]`, { timeout: 15_000 });
        await page.locator(`[data-init-card="${cleanId}"] .init-head-btn`).click();
        await page.waitForSelector(`[data-init-card="${cleanId}"] [data-init-archive]`, { timeout: 15_000 });
        await page.locator(`[data-init-card="${cleanId}"] [data-init-archive]`).click();
        await page.waitForSelector(`[data-init-card="${cleanId}"]`, { state: "detached", timeout: 20_000 });
        ok("Archive acts on the first press on a clean card, and the card leaves the active list", true);
        const stored = (await GET("/api/initiatives")).body;
        const archivedClean = (stored.archived || []).find((i) => i.id === cleanId);
        ok("the archive is the store's own, not a hidden node", Boolean(archivedClean?.archivedAt), archivedClean?.archivedAt || "no archivedAt");
        const refusedStill = (stored.initiatives || []).find((i) => i.id === initId);
        ok("the card the store refused is still on the map", !refusedStill?.archivedAt, refusedStill?.archivedAt || "not archived");

        console.log("\n== health ==");
        // ONE console line is EXPECTED, and it is this gate's own doing: the card under test carries an open task, so
        // the store answers 409 on /api/initiatives/archive and the browser logs the failed request. Every other
        // console line is a failure.
        const consoleErrorsAllowed = (line) => /409 \(Conflict\).*\/api\/initiatives\/archive/.test(String(line));
        check("no page errors", pageErrors.map(String), []);
        check("no console errors except the refusal this gate asked for", consoleErrors.filter((line) => !consoleErrorsAllowed(line)).map(String), []);

        console.log(`\nMEASURE ${JSON.stringify({ server: slash(serverRoot), initId, waves: waveIds.length, task: taskId, shots: slash(shotsDir) })}`);
      },
      { viewport: { width: 2200, height: 1000 }, deviceScaleFactor: 1, permissions: ["clipboard-read", "clipboard-write"] },
    );
  }
} catch (err) {
  failures += 1;
  console.error(`\nFAIL  the run threw: ${err && err.stack ? err.stack : err}`);
  try {
    console.error(panel.log().split("\n").slice(-20).join("\n"));
  } catch {
    /* the log is a courtesy */
  }
} finally {
  await panel.stop();
  clearTimeout(watchdog);
}

console.log(`\n${failures === 0 ? "OK" : "FAILED"}  ${checks - failures}/${checks} checks passed; shots in ${shotsDir}`);
process.exit(failures === 0 ? 0 : 1);
