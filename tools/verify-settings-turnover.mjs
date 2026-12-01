#!/usr/bin/env node
// Settings > Turnover: the workflow, rendered where a reader reads it.
//
//   node tools/verify-settings-turnover.mjs
//   node tools/verify-settings-turnover.mjs --shot docs/assets/turnover-workflow-tab/turnover.png
//
// WHAT THIS GATE IS FOR. The turnover flow is easy to state in a brief and easy to leave out of the panel, and a
// reader who has only the Settings window must be able to restate it: one worker per worktree, the child commits on
// its own branch only and never writes the parent, the parent turnover worktree (the only kind T) merges, runs the
// gate there and pushes the turnover branch, the pull request waits until every child is merged and pushed, and the
// project's landing chip then decides self-merge or reviewer. This gate opens the tab in a real Chromium at the two
// widths the window is read at and checks:
//
//   1. the tab exists, selects, draws its own panel and no other, and the panel carries the five rules verbatim;
//   2. the panel is read-only: not one input, select, textarea or button inside it;
//   3. the two blocks do not overflow their window horizontally, and their prose is at least 12 px;
//   4. the page throws no uncaught error.
//
// It prints BROWSER-HALF-NOT-RUN and exits 2 when Playwright is absent rather than passing a half that never ran.
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openSettingsGroup, withBrowser } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
const SHOT = opt("--shot") ? path.resolve(process.cwd(), opt("--shot")) : null;

let failures = 0;
let checks = 0;
const check = (cond, label, detail = "") => {
  checks += 1;
  if (!cond) failures += 1;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};

const WIDTHS = [
  { w: 1440, h: 900, label: "1440 (window 640)", rect: { x: 12, y: 12, w: 640, h: 876 } },
  { w: 768, h: 900, label: "768 (window 340)", rect: null },
];
// The five rules, in the words the page and the brief use. A regex, not a sentence match, so wrapping does not lie.
const FLOW = [
  [/Each concurrent worker owns its own worktree for its own paths/, "one worker, one worktree"],
  [/It never writes the parent/, "the child never writes the parent"],
  [/That tree is the only kind T in the flow/, "the parent is the only kind T"],
  [/runs the project's gate there/, "the gate runs in the parent"],
  [/pushes the turnover branch/, "the parent pushes the turnover branch"],
  [/Only when every child is merged and pushed does a pull request open against the landing branch/, "the pull request waits for every child"],
  [/landing chip then decides self-merge or reviewer/, "the landing chip decides"],
];

const pw = loadPlaywright();
if (!pw) {
  console.log(notRun("Settings > Turnover was not checked.", "no Playwright install found"));
  console.log("  re-run with PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/verify-settings-turnover.mjs");
  process.exit(2);
}
if (SHOT) mkdirSync(path.dirname(SHOT), { recursive: true });

const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-turnover-tab-gate-"));
const panel = await startPanel({ dir, config: { assistant: { enabled: false }, fetchSeconds: -1, scanMode: "all" } });
try {
  console.log(`sandbox: ${panel.base}`);
  for (const { w, h, label, rect } of WIDTHS) {
    await withBrowser(
      async ({ page, pageErrors }) => {
        await page.addInitScript(
          ({ rectKey, tabKey, rect }) => {
            try {
              if (rect) localStorage.setItem(rectKey, JSON.stringify(rect));
              else localStorage.removeItem(rectKey);
              localStorage.setItem(tabKey, "turnover");
            } catch {
              /* storage refused: the tab is still reachable by its press */
            }
          },
          { rectKey: "wtgui.settingsRect", tabKey: "wtgui.settingsTab", rect },
        );
        await page.goto(panel.base, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("#btn-settings", { timeout: 30_000 });
        await openSettingsGroup(page, "turnover");
        await page.waitForTimeout(120);

        const state = await page.evaluate(() => {
          const tabs = [...document.querySelectorAll("#settings [role='tab']")];
          const drawn = [...document.querySelectorAll("#settings .settings-group")].filter((p) => !p.hidden);
          const el = document.getElementById("settings-panel-turnover");
          const flow = document.getElementById("settings-glossary-turnover-flow");
          const writes = document.getElementById("settings-glossary-turnover-writes");
          const box = (node) => {
            if (!node) return null;
            const cs = getComputedStyle(node);
            const r = node.getBoundingClientRect();
            return {
              client: node.clientWidth,
              scroll: node.scrollWidth,
              width: Math.round(r.width),
              height: Math.round(r.height),
              font: parseFloat(cs.fontSize),
            };
          };
          return {
            tabCount: tabs.length,
            selected: tabs.filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.dataset.settingsTab),
            drawn: drawn.map((p) => p.dataset.settingsGroup),
            text: el ? (el.textContent || "").replace(/\s+/g, " ").trim() : null,
            controls: el ? el.querySelectorAll("input, select, textarea, button").length : -1,
            flow: box(flow),
            writes: box(writes),
          };
        });

        const tab = `[data-settings-tab="turnover"]`;
        check(state.tabCount === 14, `the strip has fourteen tabs at ${label}`, `${state.tabCount} found`);
        check(JSON.stringify(state.selected) === JSON.stringify(["turnover"]), `the Turnover tab is the one selected at ${label}`, state.selected.join(","));
        check(JSON.stringify(state.drawn) === JSON.stringify(["turnover"]), `only the Turnover panel is drawn at ${label}`, state.drawn.join(","));
        check(Boolean(state.text), `the Turnover panel renders at ${label}`, state.text ? `${state.text.length} chars` : "absent");
        for (const [wanted, says] of FLOW) check(wanted.test(state.text || ""), `  it says: ${says}`);
        check(state.controls === 0, `the panel is read-only: no control at ${label}`, `${state.controls} controls`);

        for (const [name, box] of [["the five steps", state.flow], ["who writes what", state.writes]]) {
          check(Boolean(box) && box.height > 0, `${name} block is drawn at ${label}`, box ? `${box.width}x${box.height}` : "absent");
          check(Boolean(box) && box.scroll <= box.client + 1, `${name} block does not overflow at ${label}`, box ? `scroll ${box.scroll} / client ${box.client}` : "absent");
          check(Boolean(box) && box.font >= 12, `${name} block reads at 12 px or more at ${label}`, box ? `${box.font} px` : "absent");
        }
        check(pageErrors.length === 0, `no uncaught page errors at ${label}`, pageErrors.join(" | "));

        if (SHOT) {
          const file = WIDTHS.length > 1 ? SHOT.replace(/\.png$/i, `-${w}.png`) : SHOT;
          await page.locator("#settings").screenshot({ path: file });
          console.log(`SHOT  ${file}`);
        }
        // The tab is reachable by the reader's own press, not only by the stored key: leave it on Repo and press back.
        await page.click('[data-settings-tab="repo"]');
        await page.waitForSelector('[data-settings-group="repo"]:not([hidden])', { timeout: 10_000 });
        await page.click(tab);
        const back = await page.evaluate(() => ({
          selected: document.querySelector('[data-settings-tab="turnover"]')?.getAttribute("aria-selected") === "true",
          drawn: !document.getElementById("settings-panel-turnover")?.hidden,
          stored: localStorage.getItem("wtgui.settingsTab"),
        }));
        check(back.selected && back.drawn && back.stored === "turnover", `a press selects and remembers Turnover at ${label}`, `${back.selected}/${back.drawn}/${back.stored}`);
      },
      { viewport: { width: w, height: h }, deviceScaleFactor: 1 },
    );
  }
} finally {
  await panel.stop().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
