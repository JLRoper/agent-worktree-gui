#!/usr/bin/env node
// HARNESS: LIVE GATE. Ctrl+U opens the Initiatives search from every single-line host, and only a textarea or a
// contenteditable refuses it (queue row 1743, moved off Ctrl+I at the reader's ask).
//
//   node tools/verify-initiatives-find-hotkey.mjs [--shots <dir>]
//
// WHAT THIS GATE PROVES, on a real page at 1440x900, in a throwaway panel of its own:
//
//   1. THE FIRST PRESS, FROM THE BOARD, BEFORE THE TAB HAS EVER READ THE STORE. The float is shut and the
//      Initiatives tab has drawn nothing; Ctrl+U opens the float, selects the ACTIVE list, and once the read lands
//      the caret is in [data-init-find]. The wait is the claim: the ask is parked and the render that draws the box
//      lands it, rather than the press being lost on "reading the initiatives...".
//   2. TYPING FILTERS. The word typed after the chord narrows the cards, the count says "1 of 3", and the box keeps
//      the caret (the pane repaints under it and puts it back).
//   3. FROM THE FLOAT'S OWN SEARCH INPUT, WITH THE TEXT SELECTED. Ctrl+U pressed in the assistant's search input
//      answers, and the Initiatives box's text comes back SELECTED, so typing replaces the last query.
//   4. AN OPEN FLOAT DOES NOT MOVE THE PAGE. With the float already visible and the window scrolled, the press
//      leaves window.scrollY exactly where it was and still lands the caret.
//   5. EVERY SINGLE-LINE HOST ANSWERS IT. A real input of each of the seven types (text, search, number, password,
//      url, email) and a select are put on the page, each is focused, and the chord is pressed in it: the box opens,
//      the caret lands, the browser's default was taken, and the field's own value is untouched. Each host's
//      document.activeElement and defaultPrevented are printed.
//   6. A TEXTAREA IS REFUSED, with the draft byte-identical and the caret still in it, and the float left on the tab
//      it was on.
//   7. A CONTENTEDITABLE IS REFUSED the same way, and Ctrl+I inside it is left to the browser (the italic the reader
//      asked to keep), quoted from the composer itself.
//   8. CTRL+I NO LONGER OPENS IT. With the float shut, a real Ctrl+I at page level leaves it shut and no page
//      listener claims the press, so the browser's own behaviour (nothing at page level on Windows) stands.
//   9. CTRL+SHIFT+U IS NOT BOUND. A real press leaves the float shut and no listener calls preventDefault.
//  10. THE KEYS TAB READS THE CHORD. Settings > Keys is opened and the row drawn for Ctrl+U is quoted: its chord, what
//      it does and where it applies. No Ctrl+I row is drawn for the Initiatives search.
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
    console.log(notRun("the Ctrl+U Initiatives search", "playwright is not installed for this node (see tools/browser.mjs)"));
    failures += 1;
  } else {
    await withBrowser(
      async ({ page, context, pageErrors, consoleErrors }) => {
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
        const pickedTab = () => page.evaluate(() => {
          const on = document.querySelector("#as-tabs [data-as-tab].is-on");
          return on?.getAttribute("data-as-tab") || "";
        });
        // EVERY PRESS IS LOGGED FROM A WINDOW LISTENER ADDED LAST, so the panel's own handlers have already run and
        // `defaultPrevented` is the answer the page gave, not the one the harness hoped for.
        const installKeyLog = () => page.evaluate(() => {
          window.__adbKeyLog = [];
          if (window.__adbKeyLogger) window.removeEventListener("keydown", window.__adbKeyLogger, false);
          window.__adbKeyLogger = (e) => {
            window.__adbKeyLog.push({
              key: e.key,
              code: e.code,
              ctrl: Boolean(e.ctrlKey),
              shift: Boolean(e.shiftKey),
              prevented: e.defaultPrevented,
              target: e.target?.id || e.target?.tagName || "",
            });
          };
          window.addEventListener("keydown", window.__adbKeyLogger, false);
        });
        const lastKey = () => page.evaluate(() => (window.__adbKeyLog || []).at(-1) || null);
        const putProbeHosts = () => page.evaluate(() => {
          document.getElementById("adb-probe-hosts")?.remove();
          const host = document.createElement("div");
          host.id = "adb-probe-hosts";
          host.style.cssText = "position:fixed;left:6px;top:6px;z-index:2147483647;display:flex;gap:4px;flex-wrap:wrap;background:#fff;padding:4px;border:1px solid #888";
          for (const type of ["text", "search", "number", "password", "url", "email"]) {
            const el = document.createElement("input");
            el.type = type;
            el.id = `adb-probe-${type}`;
            el.value = type === "number" ? "12" : "a value";
            el.style.width = "70px";
            host.appendChild(el);
          }
          const sel = document.createElement("select");
          sel.id = "adb-probe-select";
          const opt = document.createElement("option");
          opt.textContent = "any project";
          sel.appendChild(opt);
          host.appendChild(sel);
          const ta = document.createElement("textarea");
          ta.id = "adb-probe-textarea";
          ta.value = "";
          ta.style.width = "120px";
          host.appendChild(ta);
          document.body.appendChild(host);
        });

        await openPage(page, base, { selector: "section.project" });
        await expand();
        await installKeyLog();
        await putProbeHosts();
        ok("the board is drawn before the chord is pressed", true);

        // ---- 1. the first press: shut float, tab never read, caret lands when the box draws ---------------------
        console.log("\n== 1. the first press, from the board ==");
        check("the float starts shut", await floatOpen(), false);
        // The browser's own Ctrl+U is View Source on Windows: one page before, one page after, or the chord opened a
        // tab nobody asked for.
        const pagesBefore = context.pages().length;
        const urlBefore = page.url();
        await page.evaluate(() => {
          document.activeElement?.blur?.();
          window.scrollTo(0, 0);
        });
        await page.keyboard.press("Control+u");
        await page.waitForSelector("#assistant:not([hidden])", { timeout: 10_000 });
        ok("Ctrl+U opened the float", true);
        await page.waitForFunction(() => document.activeElement?.matches?.("[data-init-find]"), null, { timeout: 15_000 });
        ok("the caret is in the initiatives search box once the read draws it", true);
        note(`activeElement: ${JSON.stringify(await activeState())}, defaultPrevented: ${(await lastKey())?.prevented}`);
        check("the ACTIVE list is the one on screen", await page.evaluate(() => document.querySelector('#as-initiatives [data-init-filter="active"]')?.getAttribute("aria-pressed")), "true");
        check("the Archived list is not", await page.evaluate(() => document.querySelector('#as-initiatives [data-init-filter="archived"]')?.getAttribute("aria-pressed")), "false");
        check("the Initiatives tab is the selected tab", await page.evaluate(() => document.querySelector('#as-tabs [data-as-tab="initiatives"]')?.classList.contains("is-on")), true);
        check("the press was reported handled, so View Source cannot also open", (await lastKey())?.prevented, true);
        check("View Source did not open: the browser still holds one page", context.pages().length, pagesBefore);
        check("and the page is still the panel", page.url(), urlBefore);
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

        // ---- 3. from the float's own search input, with the old text selected -----------------------------------
        console.log("\n== 3. from the float's search input, with its text selected ==");
        await page.click("#as-search-q");
        check("the search input has the caret first", await page.evaluate(() => document.activeElement?.id), "as-search-q");
        await page.keyboard.press("Control+u");
        await page.waitForFunction(() => document.activeElement?.matches?.("[data-init-find]"), null, { timeout: 10_000 });
        check("the rail's own search box answers the chord, and the Initiatives box comes back focused", await activeState(), { id: "init-find", value: "kafka", selStart: 0, selEnd: 5 });
        check("and the press was reported handled", (await lastKey())?.prevented, true);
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
        await page.keyboard.press("Control+u");
        await page.waitForFunction(() => document.activeElement?.matches?.("[data-init-find]"), null, { timeout: 10_000 });
        check("window.scrollY is unchanged", await page.evaluate(() => window.scrollY), scrolled);
        check("the old query is still selected", (await activeState()).selStart === 0 && (await activeState()).selEnd === 3, true);
        await shot("open-float");

        // ---- 5. every single-line host answers it ---------------------------------------------------------------
        console.log("\n== 5. the seven single-line types, and a select ==");
        for (const host of ["text", "search", "number", "password", "url", "email", "select"]) {
          const id = `adb-probe-${host}`;
          // A select is focused rather than clicked: a click opens Chromium's own popup, which would take the press.
          if (host === "select") await page.focus(`#${id}`);
          else await page.click(`#${id}`);
          check(`${host}: the caret is in the host before the chord`, await page.evaluate(() => document.activeElement?.id || ""), id);
          const before = await page.evaluate((sel) => document.getElementById(sel)?.value, id);
          await page.keyboard.press("Control+u");
          await page.waitForFunction(() => document.activeElement?.matches?.("[data-init-find]"), null, { timeout: 10_000 });
          const active = await page.evaluate(() => document.activeElement?.matches?.("[data-init-find]") ? "init-find" : document.activeElement?.id || "");
          const pressed = await lastKey();
          ok(`${host} answers the chord`, active === "init-find" && pressed?.prevented === true, `activeElement ${active}, defaultPrevented ${pressed?.prevented}`);
          check(`${host}: what the field held is untouched`, await page.evaluate((sel) => document.getElementById(sel)?.value, id), before);
        }
        await shot("hosts");

        // ---- 6. a textarea refuses it, with the draft intact ----------------------------------------------------
        console.log("\n== 6. a textarea is refused ==");
        await page.click('#as-tabs [data-as-tab="assistant-1"]');
        await page.waitForSelector("#as-first-text", { state: "visible", timeout: 10_000 });
        await page.click("#adb-probe-textarea");
        await page.keyboard.type("draft words");
        const taBefore = await page.evaluate(() => document.getElementById("adb-probe-textarea")?.value);
        await page.keyboard.press("Control+u");
        await page.waitForTimeout(200);
        const taAfter = await page.evaluate(() => ({
          value: document.getElementById("adb-probe-textarea")?.value,
          active: document.activeElement?.id || "",
          tab: document.querySelector("#as-tabs [data-as-tab].is-on")?.getAttribute("data-as-tab") || "",
        }));
        check("the textarea keeps its words, byte for byte", taAfter.value, taBefore);
        check("and keeps the caret", taAfter.active, "adb-probe-textarea");
        check("the float did not switch to Initiatives", taAfter.tab, "assistant-1");
        const taPressed = await lastKey();
        ok("the default was still taken, so neither View Source nor underline can fire", taPressed?.prevented === true, `defaultPrevented ${taPressed?.prevented}`);
        await shot("textarea");

        // ---- 7. a contenteditable refuses it, and Ctrl+I still italicises ---------------------------------------
        console.log("\n== 7. the composer refuses Ctrl+U, and Ctrl+I is left to the browser ==");
        await page.click("#as-first-text");
        await page.keyboard.type("draft");
        const dBefore = await page.evaluate(() => document.getElementById("as-first-text")?.textContent);
        await page.keyboard.press("Control+u");
        await page.waitForTimeout(200);
        const dAfter = await page.evaluate(() => ({
          text: document.getElementById("as-first-text")?.textContent,
          active: document.activeElement?.id || "",
          tab: document.querySelector("#as-tabs [data-as-tab].is-on")?.getAttribute("data-as-tab") || "",
        }));
        check("the composer's words are byte-identical", dAfter.text, dBefore);
        check("the caret never left the composer", dAfter.active, "as-first-text");
        check("the float did not switch to Initiatives", dAfter.tab, "assistant-1");
        const dPressed = await lastKey();
        ok("the default was still taken in the composer", dPressed?.prevented === true, `defaultPrevented ${dPressed?.prevented}`);
        // ...and Ctrl+I is the browser's own here: no page listener claims it, the caret stays, and the browser's
        // italic is what runs (the reader's ask was to KEEP that).
        await page.keyboard.press("Control+a");
        await page.keyboard.press("Control+i");
        await page.waitForTimeout(200);
        const italic = await page.evaluate(() => ({
          prevented: (window.__adbKeyLog || []).at(-1)?.prevented,
          html: document.getElementById("as-first-text")?.innerHTML || "",
          state: typeof document.queryCommandState === "function" ? document.queryCommandState("italic") : null,
          active: document.activeElement?.id || "",
          tab: document.querySelector("#as-tabs [data-as-tab].is-on")?.getAttribute("data-as-tab") || "",
        }));
        check("Ctrl+I is not claimed by any page listener in the composer", italic.prevented, false);
        check("Ctrl+I did not move the caret out of the composer", italic.active, "as-first-text");
        check("Ctrl+I did not open the Initiatives search", italic.tab, "assistant-1");
        ok("the browser's own italic is what Ctrl+I does now", italic.state === true || /<i>|font-style:\s*italic/.test(italic.html), `queryCommandState(italic) ${italic.state}, html ${JSON.stringify(italic.html)}`);
        await shot("composer");

        // ---- 8. Ctrl+I no longer opens it ----------------------------------------------------------------------
        console.log("\n== 8. Ctrl+I no longer opens the Initiatives search ==");
        await page.click("#btn-as-close");
        await page.waitForFunction(() => document.getElementById("assistant")?.hidden === true, null, { timeout: 10_000 });
        await page.evaluate(() => document.activeElement?.blur?.());
        await page.keyboard.press("Control+i");
        await page.waitForTimeout(300);
        check("a real Ctrl+I from the board left the float shut", await floatOpen(), false);
        check("and opened no tab of its own", context.pages().length, pagesBefore);
        const iPressed = await lastKey();
        ok("no page listener claims Ctrl+I, so the browser's own behaviour stands", iPressed?.prevented === false, `defaultPrevented ${iPressed?.prevented}`);
        await shot("ctrl-i");

        // ---- 9. Ctrl+Shift+U is not bound ----------------------------------------------------------------------
        console.log("\n== 9. Ctrl+Shift+U is not bound ==");
        await page.evaluate(() => {
          window.__ctrlShiftUClaimed = null;
        });
        const claimed = await page.evaluate(() => {
          const ev = new KeyboardEvent("keydown", { key: "U", code: "KeyU", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
          document.body.dispatchEvent(ev);
          return ev.defaultPrevented;
        });
        check("the page does not preventDefault Ctrl+Shift+U", claimed, false);
        await page.keyboard.press("Control+Shift+U");
        await page.waitForTimeout(200);
        check("a real Ctrl+Shift+U left the float shut", await floatOpen(), false);
        await shot("ctrl-shift-u");

        // ---- 10. the Keys tab reads the chord ------------------------------------------------------------------
        console.log("\n== 10. Settings > Keys reads the chord ==");
        await page.evaluate(() => document.getElementById("adb-probe-hosts")?.remove());
        await page.click("#btn-settings");
        await page.waitForSelector("#settings:not(.hidden)", { timeout: 10_000 });
        await page.click("#settings-tab-keys");
        await page.waitForSelector('#settings [data-settings-group="keys"] #settings-keys-host [data-chord="Ctrl+U"]', { timeout: 10_000 });
        const keysRow = await page.evaluate(() => {
          const row = document.querySelector('#settings [data-settings-group="keys"] #settings-keys-host [data-chord="Ctrl+U"]');
          return {
            chord: row?.querySelector(".keys-chord")?.textContent?.trim() || "",
            does: row?.querySelector(".keys-does")?.textContent?.trim() || "",
            where: row?.querySelector(".keys-where")?.textContent?.trim() || "",
            group: row?.closest("[data-keys-group]")?.getAttribute("data-keys-group") || "",
            staleInitiativesRow: Boolean(document.querySelector('#settings [data-settings-group="keys"] #settings-keys-host [data-chord="Ctrl+I"]')),
          };
        });
        check("the Keys tab draws one row for Ctrl+U", keysRow.chord, "Ctrl+U");
        check("it is filed under the board's chords", keysRow.group, "board");
        check("it draws no Ctrl+I row for the Initiatives search", keysRow.staleInitiativesRow, false);
        ok("the row says what the chord does", /Initiatives search box/.test(keysRow.does), keysRow.does);
        ok("and where it applies, the refusing hosts included", /textarea/.test(keysRow.where) && /contenteditable/.test(keysRow.where), keysRow.where);
        await shot("keys-tab");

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
