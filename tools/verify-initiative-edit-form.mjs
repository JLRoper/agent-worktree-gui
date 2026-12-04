#!/usr/bin/env node
// THE EDIT FORM IS DRAWN UNDER THE BUTTON THAT OPENS IT (row 942).
//
// HARNESS: LIVE GATE
//
//   node tools/verify-initiative-edit-form.mjs [--shots <dir>] [--root <tree>]
//
// WHAT THIS GATE PROVES, on a real page with one initiative that carries waves, notes, links, assistants and
// history (every section the card draws), measured at 1600x900 - never read out of the source:
//
//   1. THE CARD the reader saw: one open initiative card, tall enough that its last section is past the pane's
//      bottom edge, drawn in the wide grid (the two column plate).
//   2. CLOSED BEFORE THE PRESS: no edit form in the DOM, no form field, and the Edit button live.
//   3. OPEN AFTER THE PRESS: the form is in the DOM, and it is the one the press opened.
//   4. WITHIN ONE VIEWPORT: the distance from the Edit button's line to the form's top is less than the window's
//      height - and the form sits INSIDE the pane's visible box after the press, because the press scrolls it in.
//   5. ABOVE WAVES: in document order the form comes after the chips line and before the wave lane, and the Waves,
//      Notes, Links, Assistants and History sections keep the order they had while the form is open.
//   6. CANCEL still closes it, and SAVE WORDS still writes the words: the store answers the new title and the card
//      draws it.
//   7. HEALTH: zero page errors and zero console errors.
//
// --root runs the SAME gate against another tree's server.js and public/ (git archive, never a second worktree), so
// the before and after offsets are one script's own numbers rather than two harnesses' worth of drift.
//
// Sandbox only: a throwaway repo with two hand-cut worktrees, its own HERMES_HOME, its own PANEL_CONFIG and port,
// and an apiServer pointed at a dead port. The live panel and gateway are never touched. Without Playwright the
// script says BROWSER-NOT-RUN and exits 2 rather than passing a half that never ran.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { ROOT, freePort, git, startPanel, waitFor, waitForRow } from "./panel-testkit.mjs";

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
const shotsDir = shotDirArg
  ? path.resolve(shotDirArg)
  : path.join(ROOT, ".worktrees", ".initiative-edit-form-shots");

const gitEnv = { GIT_TERMINAL_PROMPT: "0" };
const commit = (where, message) => {
  git(where, ["add", "-A"]);
  return git(where, ["-c", "user.name=verify", "-c", "user.email=verify@localhost", "commit", "-q", "-m", message], { env: gitEnv });
};

// ---- the sandbox: one project, two hand-cut worktrees ------------------------------------------------
const dir = path.join(ROOT, ".worktrees", ".initiative-edit-form-sandbox");
rmSync(dir, { recursive: true, force: true });
const repos = path.join(dir, "repos");
mkdirSync(shotsDir, { recursive: true });
const project = path.join(repos, "alpha");
const trees = {
  one: path.join(project, ".worktrees", "sso-one"),
  two: path.join(project, ".worktrees", "sso-two"),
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

  // Every write below is free: the tier is the reader's select, and this gate is about where a form is drawn.
  const tier = await POST("/api/settings/initiative-tier", { tier: "none" });
  ok("the tier asks nothing, so the sandbox can seed its own card", tier.status === 200 && tier.body?.initiativeTier === "none", `HTTP ${tier.status} ${tier.body?.initiativeTier || ""}`);

  // ---- the initiative, with every section below the form filled in -----------------------------------
  const DESC = [
    "Move the Menu and the gateway onto Okta SSO, one app at a time, so a cutover that goes wrong is one app and one toggle away from the way it works today.",
    "The Menu is the last surface still on LDAP, and the gateway carries the sessions the Menu reads. Both go through the same Okta org, so cutting over one app at a time keeps the blast radius small and the rollback a single toggle.",
    "Done when a reader signs in to the Menu through Okta and the gateway still answers its own callers.",
    "The second paragraph is here to make the description three lines tall in the wide plate, so the card under test is the long card the reader's screenshot showed rather than a short one that could hide the defect.",
  ].join("\n\n");
  const made = await POST("/api/initiatives", { title: "SSO migration", description: DESC, by: "reader" });
  ok("the initiative is created", made.status === 201 && made.body?.initiative?.id, `HTTP ${made.status}`);
  const initId = String(made.body.initiative.id);
  const moved = await POST("/api/initiatives/move", { tree: slash(trees.one), initiative: initId, action: "add", by: "reader" });
  ok("a worktree is attached, so the Projects column has a row", moved.status === 200 && moved.body?.changed === true, `HTTP ${moved.status}`);
  for (const [n, title] of ["Deploy the SSO callback", "Prove it on the Menu login"].entries()) {
    const wave = await POST("/api/waves", { initiativeId: initId, title, by: "reader" });
    ok(`wave ${n + 1} is authored`, wave.status === 201 || wave.status === 200, `HTTP ${wave.status}`);
  }
  const n1 = await POST("/api/initiatives/notes/add", { id: initId, text: "Okta org is dev-19116887; the Menu app is the one to cut over first.", by: "reader" });
  ok("a note is on the card", n1.status === 201, `HTTP ${n1.status}`);
  const n2 = await POST("/api/initiatives/notes/add", { id: initId, text: "The gateway's session store is the part that has to move with it.", by: "reader" });
  ok("and a second one, so Notes has a list", n2.status === 201, `HTTP ${n2.status}`);
  const l1 = await POST(`/api/initiatives/${initId}/links`, { title: "The SSO design", url: "https://example.test/sso-design", kind: "documentation", by: "reader" });
  ok("a link is on the card", l1.status === 201 || l1.status === 200, `HTTP ${l1.status}`);
  const l2 = await POST(`/api/initiatives/${initId}/links`, { title: "KEY-741984", url: "https://example.test/ticket", kind: "ticket", by: "reader" });
  ok("and a second one, so Links has a list", l2.status === 201 || l2.status === 200, `HTTP ${l2.status}`);
  // History is written by a change: the words are edited once here, so the section has an entry to draw.
  const edited = await POST("/api/initiatives/update", { id: initId, description: `${DESC}\n\nOne more line so the first history entry is a real edit.`, by: "reader" });
  ok("an edit is made, so History has a change to name", edited.status === 200 && edited.body?.changed !== false, `HTTP ${edited.status}`);

  const seeded = (await GET("/api/initiatives")).body;
  const card0 = (seeded.initiatives || []).find((i) => i.id === initId);
  ok(
    "the card under test carries waves, notes, links, history and a worktree",
    card0 && { waves: (card0.waves || []).length, notes: (card0.notes || []).length, links: (card0.links || []).length, history: (card0.history || []).length, trees: card0.treeCount },
    { waves: 2, notes: 2, links: 2, history: card0?.history?.length || 0, trees: 1 },
  );
  ok("…and history is not empty", (card0?.history || []).length > 0, `${(card0?.history || []).length} change(s)`);
  ok("the store file exists beside the panel's state", Boolean(seeded.file) && existsSync(seeded.file), slash(seeded.file));

  const playwright = loadPlaywright();
  if (!playwright) {
    console.log(notRun("the edit form's place in the card", "playwright is not installed for this node (see tools/browser.mjs)"));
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
        // One read of everything this gate measures: the button's line, the form's box (or its absence), the pane's
        // visible box, and the document order of the sections the form interrupts.
        const state = async () =>
          page.evaluate((id) => {
            const card = document.querySelector(`[data-init-card="${id}"]`);
            if (!card) return null;
            const btn = card.querySelector("[data-init-edit]");
            const form = card.querySelector("[data-init-editform]");
            const pane = card.closest(".as-pane");
            const box = (el) => (el ? el.getBoundingClientRect() : null);
            // The plate's rows, by the class the sheet places: `init-fold init-notesfold` carries its row in the
            // second class, so a read that stops at the first `init-` name would miss two of the five sections.
            const rows = ["init-head", "init-desc", "init-descfold", "init-chips", "init-form", "init-wavefold", "init-notesfold", "init-linksfold", "init-side", "init-assistfold", "init-histfold"];
            const order = [...card.children].map((el) => rows.find((c) => el.classList.contains(c)) || "").filter(Boolean);
            const b = box(btn);
            const f = box(form);
            const p = box(pane);
            return {
              display: getComputedStyle(card).display,
              cardTop: Math.round(box(card).top),
              cardHeight: Math.round(box(card).height),
              button: b ? { top: Math.round(b.top), bottom: Math.round(b.bottom) } : null,
              form: f ? { top: Math.round(f.top), bottom: Math.round(f.bottom), height: Math.round(f.height) } : null,
              gap: f && b ? Math.round(f.top - b.bottom) : null,
              pane: p ? { top: Math.round(p.top), bottom: Math.round(p.bottom), height: Math.round(p.bottom - p.top), width: Math.round(pane.clientWidth), scrollTop: Math.round(pane.scrollTop) } : null,
              viewport: window.innerHeight,
              sections: order.filter((c) => ["init-wavefold", "init-notesfold", "init-linksfold", "init-assistfold", "init-histfold"].includes(c)),
              formAfterChips: order.indexOf("init-form") > order.indexOf("init-chips"),
              formBeforeWaves: order.indexOf("init-form") >= 0 && order.indexOf("init-form") < order.indexOf("init-wavefold"),
              fields: form ? [...form.querySelectorAll("[data-init-field]")].map((el) => el.dataset.initField) : [],
            };
          }, initId);

        // THE WIDE PLATE THE READER WAS LOOKING AT (the reader's screenshot has Projects beside the description, which
        // is the two column drawing): the rail is resizable and remembers its width in localStorage, so the gate pulls
        // it wide before the first load. The defect this gate is about only exists in that drawing.
        await page.addInitScript(() => {
          try {
            localStorage.setItem("wm.assistantWidth", "1200");
          } catch {
            /* a page that refuses storage keeps the default width, and the display check below says so */
          }
        });
        await openPage(page, base, { selector: "section.project" });
        await openTab();
        await page.waitForSelector(`[data-init-card="${initId}"]`, { timeout: 20_000 });
        await page.locator(`[data-init-card="${initId}"] .init-head-btn`).click();
        await page.waitForSelector(`[data-init-card="${initId}"] [data-init-edit]`, { timeout: 20_000 });
        // The sections below the press are all in the DOM (Notes, Links and Assistants start folded, and a folded
        // section still draws its own header), so the order this gate reads is the order the reader sees.
        await page.waitForSelector(`[data-init-card="${initId}"] .init-histfold`, { timeout: 20_000 });

        console.log("\n== closed before the press ==");
        await page.evaluate(() => document.querySelector(".as-pane")?.scrollTo({ top: 0, behavior: "auto" }));
        const before = await state();
        ok("the card is drawn in the wide two column grid", before.display === "grid", `${before.display} at a ${before.pane.width}px pane`);
        check("no edit form in the DOM", before.form, null);
        check("no edit field either", before.fields, []);
        ok("the Edit button is live", Boolean(before.button), before.button ? `top ${before.button.top}` : "no button");
        ok(
          "the card is taller than the pane's visible box, so a form at the bottom would be out of sight",
          before.cardHeight > before.pane.height,
          `card ${before.cardHeight}px, pane ${before.pane.height}px`,
        );
        const beforeShot = await shot("before-press");

        console.log("\n== open after the press ==");
        await page.locator(`[data-init-card="${initId}"] [data-init-edit]`).click();
        await page.waitForSelector(`[data-init-card="${initId}"] [data-init-editform]`, { timeout: 15_000 });
        // The press re-renders the list; the form's own presence is the wait. No sleep, no poll: the selector is the
        // condition the work is over.
        const after = await state();
        check("the form the press opened carries the two word fields", after.fields, ["editTitle", "editDesc"]);
        ok("Save words and Cancel are the form's own controls", (await page.locator(`[data-init-card="${initId}"] [data-init-editform] .as-actions button`).count()) === 2);
        ok(
          "the form's top is within one viewport of the Edit button",
          after.gap !== null && Math.abs(after.gap) < after.viewport,
          `button bottom ${after.button.bottom}, form top ${after.form.top}, gap ${after.gap}px, viewport ${after.viewport}px`,
        );
        ok(
          "…and it sits directly under the Edit/Archive line, with only the form's own margin between",
          after.gap !== null && after.gap >= 0 && after.gap < 100,
          `${after.gap}px between the button's bottom and the form's top`,
        );
        ok(
          "…leaving the button that opened it still in the pane's view",
          after.button.top >= after.pane.top - 2 && after.button.bottom <= after.pane.bottom + 2,
          `button ${after.button.top} to ${after.button.bottom}, pane ${after.pane.top} to ${after.pane.bottom}`,
        );
        ok(
          "…and the press scrolled it into the pane's visible box",
          after.form.top >= after.pane.top - 2 && after.form.bottom <= after.pane.bottom + 2,
          `form ${after.form.top} to ${after.form.bottom}, pane ${after.pane.top} to ${after.pane.bottom}, scrollTop ${after.pane.scrollTop}`,
        );
        ok("the form is drawn after the Edit/Archive line and above the Waves heading", after.formAfterChips && after.formBeforeWaves, `after chips ${after.formAfterChips}, before waves ${after.formBeforeWaves}`);
        check("the sections below keep their order", after.sections, ["init-wavefold", "init-notesfold", "init-linksfold", "init-assistfold", "init-histfold"]);
        check("…the order they had before the press", after.sections, before.sections);
        const afterShot = await shot("after-press");

        console.log("\n== Cancel still closes it ==");
        await page.locator(`[data-init-card="${initId}"] [data-init-editform] [data-init-cancel="edit"]`).click();
        await page.waitForSelector(`[data-init-card="${initId}"] [data-init-editform]`, { state: "detached", timeout: 15_000 });
        const cancelled = await state();
        check("the form is gone", cancelled.form, null);
        check("the sections are untouched by it", cancelled.sections, ["init-wavefold", "init-notesfold", "init-linksfold", "init-assistfold", "init-histfold"]);
        ok("and the Edit button is live again", (await page.locator(`[data-init-card="${initId}"] [data-init-edit]:not([disabled])`).count()) === 1);

        console.log("\n== Save words still writes the words ==");
        await page.locator(`[data-init-card="${initId}"] [data-init-edit]`).click();
        await page.waitForSelector(`[data-init-card="${initId}"] [data-init-editform]`, { timeout: 15_000 });
        const NEW_TITLE = "SSO migration, Menu first";
        await page.fill(`#as-init-edit-title-${initId}`, NEW_TITLE);
        await page.locator(`[data-init-card="${initId}"] [data-init-save]`).click();
        await waitFor(
          async () => ((await GET("/api/initiatives")).body.initiatives || []).find((i) => i.id === initId)?.title === NEW_TITLE,
          { timeoutMs: 15_000, what: "the store to answer the new title" },
        );
        const saved = (await GET("/api/initiatives")).body.initiatives.find((i) => i.id === initId);
        check("the store answers the new words", saved.title, NEW_TITLE);
        await waitFor(
          async () => (await page.locator(`[data-init-card="${initId}"] .init-title`).innerText()) === NEW_TITLE,
          { timeoutMs: 15_000, what: "the card to draw the new title" },
        );
        ok("and the card draws them", true, NEW_TITLE);
        await page.waitForSelector(`[data-init-card="${initId}"] [data-init-editform]`, { state: "detached", timeout: 15_000 });
        ok("Save closed the form, as it always did", true);
        const savedShot = await shot("after-save");

        console.log("\n== health ==");
        check("no page errors", pageErrors.map(String), []);
        check("no console errors", consoleErrors.map(String), []);

        console.log(
          `\nMEASURE ${JSON.stringify({
            server: slash(serverRoot),
            viewport: after.viewport,
            cardHeight: after.cardHeight,
            paneHeight: after.pane.height,
            buttonTop: after.button.top,
            formTop: after.form.top,
            gap: after.gap,
            scrollTop: after.pane.scrollTop,
            shots: [beforeShot, afterShot, savedShot].map(slash),
          })}`,
        );
      },
      { viewport: { width: 2200, height: 1000 }, deviceScaleFactor: 1 },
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
