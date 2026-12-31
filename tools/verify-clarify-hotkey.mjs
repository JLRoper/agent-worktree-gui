#!/usr/bin/env node
// HARNESS: LIVE GATE. Ctrl+Y opens the Clarify popup and lands in its search box, from a field and from the board.
//
//   node tools/verify-clarify-hotkey.mjs [--shots <dir>]
//
// WHAT THIS GATE PROVES (row 1060), on a real page at 1440x900, in a throwaway panel of its own:
//
//   1. IT OPENS FROM A TEXT INPUT. With the caret inside the assistant's own search box and words typed there,
//      Ctrl+Y raises the Clarify popup, document.activeElement is the popup's search box, and selectionStart equals
//      the box's text length. The popup is raised through the header Clarify button's own call: a spy on
//      clarifyHistoryToggle counts exactly one press of it, so the chord is never a second opener.
//   2. THE FILTER IS KEPT AND THE CARET LANDS AT ITS END. The filter the box already held before the popup was
//      closed ("land") is still there, the caret is at its end, and the input the reader was typing in still holds
//      what he typed.
//   3. AN OPEN POPUP IS ONLY MOVED INTO. The popup node is marked and the caret is moved to position 0; a second
//      Ctrl+Y leaves the SAME node in place (not reopened), the toggle is not pressed again (not toggled shut), the
//      filter is unchanged and the caret is back at its end.
//   4. A CONTENTEDITABLE ANSWERS IT TOO. The reader's point is that the chord works while he is typing: the spawn
//      card's contenteditable composer takes Ctrl+Y, its own words stay, and the popup's box comes back focused.
//   5. SHIFT, ALT AND META ARE REFUSED. A real Ctrl+Shift+Y, Ctrl+Alt+Y and Meta+Y leave the popup shut, and the
//      same variants dispatched as events are not preventDefaulted.
//   6. ESCAPE STILL CLOSES. With an empty box, Escape closes the popup and hands the caret back to the header
//      button, exactly as it did before this chord existed.
//
// Sandbox only: one throwaway repo with one worktree, its own HERMES_HOME and PANEL_CONFIG, a spare port and a dead
// apiServer. The live panel on 7331 is never started, read or written. Without Playwright the script says
// BROWSER-NOT-RUN and exits 2 rather than passing on a half that never ran.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { ROOT, freePort, git, startPanel, waitForRow } from "./panel-testkit.mjs";
import { captureDir } from "./capture-dir.mjs";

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

const args = process.argv.slice(2);
const argOf = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const shotsDir = path.resolve(argOf("--shots", captureDir("clarify-hotkey", "docs/assets/clarify-hotkey")));
const dir = path.resolve(argOf("--dir", path.join(os.tmpdir(), "wag-clarify-hotkey-sandbox")));

const gitEnv = { GIT_TERMINAL_PROMPT: "0" };
const commit = (where, message) => {
  git(where, ["add", "-A"]);
  return git(where, ["-c", "user.name=verify", "-c", "user.email=verify@localhost", "commit", "-q", "-m", message], { env: gitEnv });
};

// ---- the sandbox: one project with one worktree, and two seeded clarify rows ------------------------------------
rmSync(dir, { recursive: true, force: true });
const repo = path.join(dir, "repos", "alpha");
const worktree = path.join(repo, ".worktrees", "wt-clarify-hotkey");
mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
mkdirSync(shotsDir, { recursive: true });
git(repo, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# alpha\n", "utf8");
commit(repo, "seed the sandbox repo");
git(repo, ["worktree", "add", "-q", "-b", "work/wt-clarify-hotkey", worktree]);
writeFileSync(path.join(worktree, "wt.txt"), "sandbox work\n", "utf8");
commit(worktree, "do the worktree's work");

// The history the popup reads: the same shape lib/clarify-history.js writes, newest first. One open question and
// one answered one, so "land" narrows two rows to one and the screenshot says what the filter did.
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const entry = (n, over) => ({
  seq: 10 - n,
  key: `clarify:seed:${n}`,
  requestId: `seed-${n}`,
  jobId: "turn-1",
  thread: "thread-1",
  agent: "the clarify gate's agent",
  tree: "w/wt-clarify-hotkey",
  treePath: worktree.replace(/\\/g, "/"),
  project: "alpha",
  assistantId: "assistant-1",
  assistantName: "Assistant #1",
  question: `seeded question ${n}?`,
  choices: ["yes", "no"],
  multiSelect: false,
  links: [],
  base: "",
  askedAt: iso(now - 30 * 60_000 - n * 60_000),
  deadline: null,
  timeoutSeconds: null,
  reasks: 0,
  status: "answered",
  answer: "yes",
  answeredBy: "reader",
  answeredAt: iso(now - 30 * 60_000 - n * 60_000 + 60_000),
  closedWhy: "",
  closedAt: iso(now - 30 * 60_000 - n * 60_000 + 60_000),
  ...over,
});
const history = {
  version: 1,
  seq: 2,
  entries: [
    entry(1, {
      seq: 2,
      key: "clarify:turn-1:p1",
      requestId: "p1",
      question: "Land it on the turn that asked, or only on the agent?",
      choices: ["the turn that asked", "only the agent"],
      askedAt: iso(now - 20 * 60_000),
      deadline: now + 40 * 60_000,
      timeoutSeconds: 3600,
      status: "open",
      answer: "",
      answeredBy: "",
      answeredAt: null,
      closedWhy: "",
      closedAt: null,
    }),
    entry(2, {
      seq: 1,
      key: "clarify:turn-1:p2",
      requestId: "p2",
      question: "Which side of the merge goes first?",
      choices: ["the tree", "main"],
      askedAt: iso(now - 40 * 60_000),
      status: "answered",
      answer: "the tree, then main",
      answeredAt: iso(now - 39 * 60_000),
      closedAt: iso(now - 39 * 60_000),
    }),
  ],
};
mkdirSync(path.join(dir, "logs"), { recursive: true });
writeFileSync(path.join(dir, "logs", "clarify-history.json"), JSON.stringify(history, null, 1), "utf8");
note(`fixture: 1 worktree, ${history.entries.length} clarify rows (open, answered), no jobs store`);

const port = await freePort();
const panel = await startPanel({
  dir,
  keep: true,
  port,
  config: {
    refreshSeconds: 5,
    worktreeSeconds: 3,
    midSeconds: 10,
    dormantSeconds: 20,
    slowSeconds: 30,
    fetchSeconds: 3600,
    scanMode: "all",
    defaultCwd: repo,
    projects: [{ name: "alpha", path: repo, remote: "", mainBranch: "main" }],
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
    assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
  },
});
const base = panel.base;

let shotNo = 0;
const shotName = (slug) => path.join(shotsDir, `${String((shotNo += 1)).padStart(2, "0")}-${slug}.png`);

try {
  console.log(`sandbox: ${base}`);
  console.log(`panel pid: ${panel.pid}`);
  console.log(`shots:   ${shotsDir}`);
  await waitForRow(base, "alpha", worktree, { timeout: 60_000 });
  ok("the board has the sandbox worktree", true);

  const playwright = loadPlaywright();
  if (!playwright) {
    console.log(notRun("the Ctrl+Y Clarify search", "playwright is not installed for this node (see tools/browser.mjs)"));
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
        const popOpen = () => page.evaluate(() => {
          const pop = document.getElementById("clarify-pop");
          return Boolean(pop) && !pop.hidden && getComputedStyle(pop).display !== "none";
        });
        const activeState = () => page.evaluate(() => ({
          id: document.activeElement?.id || document.activeElement?.tagName || "",
          value: document.activeElement?.value ?? null,
          selStart: document.activeElement?.selectionStart ?? null,
          selEnd: document.activeElement?.selectionEnd ?? null,
        }));
        const searchState = () => page.evaluate(() => {
          const box = document.getElementById("ch-search");
          return { value: box?.value ?? null, selStart: box?.selectionStart ?? null, selEnd: box?.selectionEnd ?? null };
        });
        const toggles = () => page.evaluate(() => window.__clarifyToggles ?? 0);
        const countText = () => page.evaluate(() => document.querySelector("[data-ch-searchcount]")?.textContent?.trim() || "");

        await openPage(page, base, { selector: "section.project" });
        // A fresh profile draws every project folded; the reader's own head press opens it, and only then is the
        // worktree row on screen. The popup is not inside the project, but the screenshot should show the board.
        const head = page.locator('section.project > .project-head[data-toggle-project="alpha"]');
        await head.waitFor({ state: "visible", timeout: 90_000 });
        if (String((await head.locator("xpath=..").getAttribute("class")) || "").includes("collapsed")) await head.click();
        await page.waitForSelector("tr.row", { state: "visible", timeout: 60_000 });
        ok("the board is drawn before the chord is pressed", true);

        // ---- 0. the shell is wired, and the spy sits on the button's own call -----------------------------------
        console.log("\n== 0. the shell ==");
        check("the header button is wired", await page.evaluate(() => document.getElementById("btn-clarify")?.dataset.wired), "1");
        check("the landing function is on the page", await page.evaluate(() => typeof window.clarifyHistoryOpenSearch), "function");
        check("the popup starts shut", await popOpen(), false);
        await page.evaluate(() => {
          const orig = window.clarifyHistoryToggle;
          window.__clarifyToggles = 0;
          window.clarifyHistoryToggle = function (...a) {
            window.__clarifyToggles += 1;
            return orig.apply(this, a);
          };
        });

        // ---- 1. a filter the popup already holds, then close it --------------------------------------------------
        console.log("\n== 1. the popup holds a filter before the chord ==");
        await page.click("#btn-clarify");
        await page.waitForSelector("#clarify-pop:not([hidden])", { timeout: 10_000 });
        await page.waitForSelector(".ch-row", { timeout: 15_000 });
        check("the header button opened the popup", await popOpen(), true);
        check("the spy saw the button's own call once", await toggles(), 1);
        await page.click("#ch-search");
        await page.keyboard.type("land");
        await page.waitForFunction(() => document.querySelector("[data-ch-searchcount]")?.textContent?.includes("1 of 2"), null, { timeout: 10_000 });
        check("the filter narrows the two rows to one", await countText(), "1 of 2 questions");
        check("the model kept the filter", await page.evaluate(() => clarifyHist.search), "land");
        await page.click("#ch-close");
        check("the popup closed with its filter kept", await popOpen(), false);
        check("the filter survives the close", await page.evaluate(() => clarifyHist.search), "land");
        await shot("filter-before-the-chord");

        // ---- 2. Ctrl+Y from a text input: the popup opens, the caret at the end ----------------------------------
        console.log("\n== 2. from a text input ==");
        await page.click("#btn-assistant");
        await page.waitForSelector("#as-search-q", { state: "visible", timeout: 10_000 });
        await page.click("#as-search-q");
        await page.keyboard.type("needle");
        check("the caret is in an INPUT first", await page.evaluate(() => document.activeElement?.id), "as-search-q");
        const before = await toggles();
        await page.keyboard.press("Control+y");
        await page.waitForSelector("#clarify-pop:not([hidden])", { timeout: 10_000 });
        await page.waitForFunction(() => document.activeElement?.id === "ch-search", null, { timeout: 10_000 });
        ok("Ctrl+Y opened the popup from inside an input", true);
        check("the caret is the popup's search box", (await activeState()).id, "ch-search");
        check("the caret is at the END of the filter", await searchState(), { value: "land", selStart: 4, selEnd: 4 });
        check("the popup was raised through the button's own call, once", (await toggles()) - before, 1);
        check("the input the reader was typing in still holds its words", await page.evaluate(() => document.getElementById("as-search-q")?.value), "needle");
        await shot("ctrl-y-from-a-text-input");

        // ---- 3. an open popup is only moved into ----------------------------------------------------------------
        console.log("\n== 3. an open popup is not reopened, not toggled shut and not cleared ==");
        await page.evaluate(() => {
          const pop = document.getElementById("clarify-pop");
          pop.dataset.probe = "same-node";
          // The reader has moved the caret to the front of his filter; the chord must take it back to the end.
          document.getElementById("ch-search").focus();
          document.getElementById("ch-search").setSelectionRange(0, 0);
        });
        check("the caret starts at the front of the box", (await searchState()).selStart, 0);
        const opened = await toggles();
        await page.keyboard.press("Control+y");
        await page.waitForFunction(() => document.getElementById("ch-search")?.selectionStart === 4, null, { timeout: 10_000 });
        check("the same popup node is still there", await page.evaluate(() => document.getElementById("clarify-pop")?.dataset.probe), "same-node");
        check("the toggle was not pressed a second time", await toggles(), opened);
        check("the popup is still open", await popOpen(), true);
        check("the filter is unchanged and the caret is back at its end", await searchState(), { value: "land", selStart: 4, selEnd: 4 });
        await shot("open-popup-only-moved");

        // ---- 4. a contenteditable answers it too ----------------------------------------------------------------
        console.log("\n== 4. from a contenteditable ==");
        await page.click("#ch-close");
        check("the popup is shut before the composer's press", await popOpen(), false);
        await page.evaluate(() => {
          if (state.collapsedFixed.has("newagent")) document.querySelector('[data-toggle-fixed="newagent"]')?.click();
        });
        await page.waitForSelector("#job-prompt", { state: "visible", timeout: 10_000 });
        await page.click("#job-prompt");
        await page.keyboard.type("ship it");
        check("the caret is in a contenteditable first", await page.evaluate(() => document.activeElement?.id), "job-prompt");
        const beforeComposer = await toggles();
        await page.keyboard.press("Control+y");
        await page.waitForFunction(() => document.activeElement?.id === "ch-search", null, { timeout: 10_000 });
        check("a contenteditable opens the popup", await popOpen(), true);
        check("the popup's search box took the caret", (await activeState()).id, "ch-search");
        check("the popup was raised through the button's own call, once", (await toggles()) - beforeComposer, 1);
        check("the filter is still kept", await searchState(), { value: "land", selStart: 4, selEnd: 4 });
        check("the composer still holds the reader's words", await page.evaluate(() => document.getElementById("job-prompt")?.textContent), "ship it");
        await shot("ctrl-y-from-a-contenteditable");

        // ---- 5. Shift, Alt and Meta are refused ------------------------------------------------------------------
        console.log("\n== 5. Shift, Alt and Meta are refused ==");
        await page.click("#ch-close");
        check("the popup is shut for the variants", await popOpen(), false);
        await page.click("#as-search-q");
        for (const chord of ["Control+Shift+y", "Control+Alt+y", "Meta+y"]) {
          const seen = await toggles();
          await page.keyboard.press(chord);
          await page.waitForTimeout(150);
          check(`${chord} leaves the popup shut`, await popOpen(), false);
          check(`${chord} does not press the opener`, await toggles(), seen);
        }
        const prevented = await page.evaluate(() => {
          const out = {};
          const box = document.getElementById("as-search-q");
          box.focus();
          for (const [name, init] of Object.entries({
            shift: { ctrlKey: true, shiftKey: true },
            alt: { ctrlKey: true, altKey: true },
            meta: { ctrlKey: true, metaKey: true },
            bare: { shiftKey: true },
          })) {
            const ev = new KeyboardEvent("keydown", { key: "y", code: "KeyY", bubbles: true, cancelable: true, ...init });
            box.dispatchEvent(ev);
            out[name] = ev.defaultPrevented;
          }
          return out;
        });
        check("no listener claims the shifted, alt or meta variants", prevented, { shift: false, alt: false, meta: false, bare: false });
        await shot("variants-refused");

        // ---- 6. Escape still closes ------------------------------------------------------------------------------
        console.log("\n== 6. Escape still closes ==");
        await page.keyboard.press("Control+y");
        await page.waitForSelector("#clarify-pop:not([hidden])", { timeout: 10_000 });
        await page.click("#ch-search");
        await page.fill("#ch-search", "");
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => document.getElementById("clarify-pop")?.hidden === true, null, { timeout: 10_000 });
        check("Escape closed the popup", await popOpen(), false);
        check("the caret went back to the header button", await page.evaluate(() => document.activeElement?.id), "btn-clarify");
        await shot("escape-still-closes");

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
