#!/usr/bin/env node
// HARNESS: LIVE GATE. Ctrl+I from the board opens the Initiatives search, and only outside a contenteditable.
//
//   node tools/verify-initiatives-find-hotkey.mjs [--shots <dir>]
//
// WHAT THIS GATE PROVES (row 973), on a real page at 1440x900, in a throwaway panel of its own:
//
//   1. THE FIRST PRESS, FROM THE BOARD, BEFORE THE TAB HAS EVER READ THE STORE. The float is shut and the
//      Initiatives tab has drawn nothing; Ctrl+I opens the float, selects the ACTIVE list, and once the read lands
//      the caret is in [data-init-find]. The wait is the claim: the ask is parked and the render that draws the box
//      lands it, rather than the press being lost on "reading the initiatives…".
//   2. TYPING FILTERS. The word typed after the chord narrows the cards, the count says "1 of 3", and the box keeps
//      the caret (the pane repaints under it and puts it back).
//   3. FROM A TEXT INPUT, AND WITH THE TEXT SELECTED. Ctrl+I pressed in the assistant's own search input still
//      answers - an INPUT is not a contenteditable - and the search box's text comes back SELECTED, so typing
//      replaces the last query instead of appending to it.
//   4. AN OPEN FLOAT DOES NOT MOVE THE PAGE. With the float already visible and the window scrolled, the press
//      leaves window.scrollY exactly where it was and still lands the caret.
//   5. THE TURN INPUT IS LEFT ALONE. The card's reply box is a contenteditable, where Ctrl+I is italic: the chord
//      refuses it, the caret and the typed words stay, and the float does not switch tabs.
//   6. CTRL+SHIFT+I IS NOT BOUND. A real press and a dispatched KeyboardEvent both leave the float shut and no
//      listener calls preventDefault on the chord.
//
// Sandbox only: one throwaway repo with hand-cut worktrees, its own HERMES_HOME and PANEL_CONFIG, a spare port and
// a dead apiServer. The live panel on 7331 is never started, read or written. Without Playwright the script says
// BROWSER-NOT-RUN and exits 2 rather than passing on a half that never ran.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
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
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const check = (name, got, want) => {
  checks += 1;
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (!pass) failures += 1;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const note = (s) => console.log(`      ${s}`);
const slash = (p) => String(p || "").replace(/\\/g, "/");

const args = process.argv.slice(2);
const shotDirArg = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const shotsDir = shotDirArg ? path.resolve(shotDirArg) : path.join(ROOT, ".worktrees", ".initiatives-find-hotkey-shots");

const gitEnv = { GIT_TERMINAL_PROMPT: "0" };
const commit = (where, message) => {
  git(where, ["add", "-A"]);
  return git(where, ["-c", "user.name=verify", "-c", "user.email=verify@localhost", "commit", "-q", "-m", message], { env: gitEnv });
};

// ---- the sandbox: one project, six trees, a board taller than the window -----------------------------------------
const dir = path.join(ROOT, ".worktrees", ".initiatives-find-hotkey-sandbox");
rmSync(dir, { recursive: true, force: true });
const repo = path.join(dir, "repos", "alpha");
mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
mkdirSync(shotsDir, { recursive: true });
git(repo, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# alpha\n", "utf8");
commit(repo, "seed the sandbox repo");
const trees = [];
for (let i = 1; i <= 6; i += 1) {
  const wt = `tree-${i}`;
  const where = path.join(repo, ".worktrees", wt);
  git(repo, ["worktree", "add", "-q", "-b", `work/${wt}`, where]);
  writeFileSync(path.join(where, `${wt}.txt`), "sandbox work\n", "utf8");
  commit(where, `do the ${wt} work`);
  trees.push(where);
}

const port = await freePort();
const panel = await startPanel({
  dir,
  port,
  config: {
    refreshSeconds: 3,
    worktreeSeconds: 2,
    midSeconds: 8,
    dormantSeconds: 15,
    slowSeconds: 20,
    fetchSeconds: 3600,
    scanMode: "all",
    defaultCwd: repo,
    projects: [{ name: "alpha", path: repo, remote: "origin", mainBranch: "main" }],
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
  console.log(`panel pid: ${panel.pid}`);
  console.log(`shots:   ${shotsDir}`);

  for (const tree of trees.slice(0, 3)) await waitForRow(base, "alpha", tree, { timeout: 60_000 });
  ok("the board has the sandbox trees", true, "alpha x3 waited for, 6 cut");

  // ---- the store: three initiatives, so a search has something to narrow ------------------------------------
  const tier = await POST("/api/settings/initiative-tier", { tier: "remove" });
  ok("the tier is removals only, so creating is free", tier.status === 200, `HTTP ${tier.status}`);
  for (const [title, description] of [
    ["SSO migration", "the Okta login work"],
    ["Kafka cleanup", "the retention pass"],
    ["Gateway cutover", "one app at a time"],
  ]) {
    const made = await POST("/api/initiatives", { title, description, by: "reader" });
    ok(`the store carries ${title}`, made.status === 200 || made.status === 201, `HTTP ${made.status}`);
  }

  const playwright = loadPlaywright();
  if (!playwright) {
    console.log(notRun("the Ctrl+I Initiatives search", "playwright is not installed for this node (see tools/browser.mjs)"));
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
        const expand = async () => {
          await page.waitForSelector("section.project > .project-head[data-toggle-project]", { state: "visible", timeout: 90_000 });
          for (const head of await page.locator("section.project > .project-head[data-toggle-project]").all()) {
            const sec = head.locator("xpath=..");
            if (String((await sec.getAttribute("class")) || "").includes("collapsed")) await head.click();
          }
          await page.waitForSelector("tr.row", { state: "visible", timeout: 60_000 });
        };
        const floatOpen = () => page.evaluate(() => {
          const el = document.getElementById("assistant");
          return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
        });
        const activeState = () => page.evaluate(() => ({
          id: document.activeElement?.getAttribute?.("data-init-find") !== null && document.activeElement?.matches?.("[data-init-find]")
            ? "init-find"
            : document.activeElement?.id || document.activeElement?.tagName || "",
          value: document.activeElement?.value ?? null,
          selStart: document.activeElement?.selectionStart ?? null,
          selEnd: document.activeElement?.selectionEnd ?? null,
        }));
        const cards = () => page.evaluate(() =>
          [...document.querySelectorAll("#as-initiatives [data-init-card]")].map((n) => n.querySelector(".init-title")?.textContent?.trim() || n.textContent.trim().slice(0, 40)),
        );
        const countText = () => page.evaluate(() => document.querySelector("#as-initiatives [data-init-findcount]")?.textContent?.trim() || "");

        await openPage(page, base, { selector: "section.project" });
        await expand();
        ok("the board is drawn before the chord is pressed", true);

        // ---- 1. the first press: shut float, tab never read, caret lands when the box draws ---------------------
        console.log("\n== 1. the first press, from the board ==");
        check("the float starts shut", await floatOpen(), false);
        await page.evaluate(() => {
          document.activeElement?.blur?.();
          window.scrollTo(0, 0);
        });
        await page.keyboard.press("Control+i");
        await page.waitForSelector("#assistant:not([hidden])", { timeout: 10_000 });
        ok("Ctrl+I opened the float", true);
        await page.waitForFunction(() => document.activeElement?.matches?.("[data-init-find]"), null, { timeout: 15_000 });
        ok("the caret is in the initiatives search box once the read draws it", true);
        check("the ACTIVE list is the one on screen", await page.evaluate(() => document.querySelector('#as-initiatives [data-init-filter="active"]')?.getAttribute("aria-pressed")), "true");
        check("the Archived list is not", await page.evaluate(() => document.querySelector('#as-initiatives [data-init-filter="archived"]')?.getAttribute("aria-pressed")), "false");
        check("the Initiatives tab is the selected tab", await page.evaluate(() => document.querySelector('#as-tabs [data-as-tab="initiatives"]')?.classList.contains("is-on")), true);
        await shot("first-press");

        // ---- 2. typing filters, and the caret survives the repaint ----------------------------------------------
        console.log("\n== 2. typing filters the list ==");
        check("nothing is narrowed yet", await countText(), "3 initiatives");
        await page.keyboard.type("kafka");
        await page.waitForFunction(() => document.querySelector("#as-initiatives [data-init-findcount]")?.textContent?.includes("1 of 3"), null, { timeout: 10_000 });
        check("the count names one of three", await countText(), "1 of 3 initiatives");
        check("the Kafka card is the one drawn", await cards(), ["Kafka cleanup"]);
        check("the box still has the caret and the word", await activeState(), { id: "init-find", value: "kafka", selStart: 5, selEnd: 5 });
        await shot("filtered");

        // ---- 3. from a text input, with the old text selected ---------------------------------------------------
        console.log("\n== 3. from the assistant's search input, with its text selected ==");
        await page.click("#as-search-q");
        check("the search input has the caret first", await page.evaluate(() => document.activeElement?.id), "as-search-q");
        await page.keyboard.press("Control+i");
        await page.waitForFunction(() => document.activeElement?.matches?.("[data-init-find]"), null, { timeout: 10_000 });
        check("an INPUT answers the chord, and the search box comes back focused", await activeState(), { id: "init-find", value: "kafka", selStart: 0, selEnd: 5 });
        await page.keyboard.type("sso");
        await page.waitForFunction(() => document.querySelector("#as-initiatives [data-init-findcount]")?.textContent?.includes("1 of 3"), null, { timeout: 10_000 });
        check("the typed word REPLACED the selected one", await page.evaluate(() => document.querySelector("#as-initiatives [data-init-find]")?.value), "sso");
        check("and the SSO card is the one drawn", await cards(), ["SSO migration"]);
        await shot("replaced");

        // ---- 4. an open float does not move the page ------------------------------------------------------------
        console.log("\n== 4. the page does not move under an open float ==");
        await page.evaluate(() => document.activeElement?.blur?.());
        const scrolled = await page.evaluate(() => {
          window.scrollTo(0, Math.min(180, document.documentElement.scrollHeight - innerHeight));
          return window.scrollY;
        });
        ok("the board can scroll, so the measurement is not a no-op", scrolled > 0, `scrollY ${scrolled}`);
        await page.keyboard.press("Control+i");
        await page.waitForFunction(() => document.activeElement?.matches?.("[data-init-find]"), null, { timeout: 10_000 });
        check("window.scrollY is unchanged", await page.evaluate(() => window.scrollY), scrolled);
        check("the old query is still selected", (await activeState()).selStart === 0 && (await activeState()).selEnd === 3, true);
        await shot("open-float");

        // ---- 5. the turn input is a contenteditable and is left alone --------------------------------------------
        console.log("\n== 5. the turn input is left alone ==");
        await page.click('#as-tabs [data-as-tab="assistant-1"]');
        await page.waitForSelector("#as-first-text", { state: "visible", timeout: 10_000 });
        await page.click("#as-first-text");
        await page.keyboard.type("draft");
        check("the turn input holds the reader's words", await page.evaluate(() => document.getElementById("as-first-text")?.textContent), "draft");
        await page.keyboard.press("Control+i");
        await page.waitForTimeout(150);
        check("the float is still open", await floatOpen(), true);
        check("the Initiatives tab was not selected", await page.evaluate(() => document.querySelector('#as-tabs [data-as-tab="initiatives"]')?.classList.contains("is-on")), false);
        check("the caret never left the turn input", await page.evaluate(() => document.activeElement?.id), "as-first-text");
        check("the words are intact", await page.evaluate(() => document.getElementById("as-first-text")?.textContent), "draft");
        check(
          "no listener claims Ctrl+I in a contenteditable",
          await page.evaluate(() => {
            const el = document.getElementById("as-first-text");
            el.focus();
            const ev = new KeyboardEvent("keydown", { key: "i", code: "KeyI", ctrlKey: true, bubbles: true, cancelable: true });
            el.dispatchEvent(ev);
            return ev.defaultPrevented;
          }),
          false,
        );
        await shot("turn-input");

        // ---- 6. Ctrl+Shift+I is not bound ----------------------------------------------------------------------
        console.log("\n== 6. Ctrl+Shift+I is not bound ==");
        await page.click("#btn-as-close");
        await page.waitForFunction(() => document.getElementById("assistant")?.hidden === true, null, { timeout: 10_000 });
        await page.evaluate(() => {
          document.activeElement?.blur?.();
          window.__ctrlShiftIClaimed = null;
        });
        const claimed = await page.evaluate(() => {
          const ev = new KeyboardEvent("keydown", { key: "I", code: "KeyI", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
          document.body.dispatchEvent(ev);
          return ev.defaultPrevented;
        });
        check("the page does not preventDefault Ctrl+Shift+I", claimed, false);
        await page.keyboard.press("Control+Shift+I");
        await page.waitForTimeout(200);
        check("a real Ctrl+Shift+I left the float shut", await floatOpen(), false);
        await shot("ctrl-shift-i");

        check("no page errors", pageErrors, []);
        check("no console errors", consoleErrors, []);
      },
      { viewport: { width: 1440, height: 900 } },
    );
  }
} finally {
  clearTimeout(watchdog);
  try {
    panel?.stop?.();
  } catch {
    /* the runner is already gone */
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
