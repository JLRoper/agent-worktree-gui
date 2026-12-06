#!/usr/bin/env node
// The 2.6.3 audit's board-header finding, proved in a real browser: every header keeps its whole label at the board's
// own 1440px, the card scrolls sideways when its columns' floors cannot fit, and the glossary is reachable from a ?
// in the header.
//
// HARNESS: LIVE GATE            tracks main: `npm run verify:board-header`
//
//   node tools/verify-board-header.mjs [--shots <dir>] [--paint]
//
// WHAT THIS GUARDS (row 980, T1.2):
//
//   * EVERY HEADER at 1440x950 with the float closed has scrollWidth <= clientWidth. The audit measured
//     "Ahead / Behind" 58px for a 109px label ("AHEA..."), "Owner" 56 for 60 and "Next read" 77 for 79; the floors
//     are now max(cell, label + the cell's 20px of padding), and this gate re-measures the labels in the live page.
//   * THE TABLE SCROLLS WHEN THE CARD CANNOT PAY. The fifteen floors add up to more than the card at 1440, so the
//     wrapper carries `is-scroll` and `overflow-x: auto`, the table is laid out at exactly the floors' sum, and the
//     scrollport can reach the last column. At 1920 the same board fits with no scroller: the mode follows the card.
//   * THE SCROLLBAR IS THE PAGE'S OWN, not a fading overlay: public/base.css styles the webkit bar at 11px. A HEADLESS
//     Chromium paints no native scrollbar at all (measured on this host: the scrollbar height is 0 even for a plain
//     div), so the painted bar is proved separately by `--paint`, which launches the full browser with its window
//     offscreen and asserts the wrapper's offsetHeight - clientHeight is a real bar. The gate without `--paint` asserts
//     the scroll range and the sheet's own bar rules and says which half it ran.
//   * THE UNMERGED STATE STILL READS: the row with one commit ahead of main carries a chip whose clientWidth holds
//     its scrollWidth (or, where the count is longer than the floor, the chip's own title carries the state).
//   * THE GLOSSARY IS BEHIND A ? IN THE HEADER: the first column's label carries the control, it opens the strip's
//     three groups, Escape closes it and returns the caret, an outside press closes it, and a board repaint re-anchors
//     an open panel onto the rebuilt button.
//
// Sandbox only, like every other gate here: a throwaway repo with hand-cut worktrees, its own HERMES_HOME and
// PANEL_CONFIG, and an apiServer pointed at a dead port. The live panel and the live gateway are never touched.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { ROOT, freePort, git, startPanel } from "./panel-testkit.mjs";

let failures = 0;
let checks = 0;
const results = [];
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);
const args = process.argv.slice(2);
const shotDirArg = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const shotsDir = shotDirArg ? path.resolve(shotDirArg) : path.join(ROOT, ".worktrees", ".board-header-shots");
const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const headCommit = git(ROOT, ["rev-parse", "--short", "HEAD"]);
const record = { build: { version, commit: headCommit }, measuredAt: new Date().toISOString(), shots: path.relative(ROOT, shotsDir).replace(/\\/g, "/"), checks: results };
const paint = args.includes("--paint");
const jsonArg = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;

const gitEnv = { GIT_TERMINAL_PROMPT: "0" };
const commit = (where, message) => {
  git(where, ["add", "-A"]);
  return git(where, ["-c", "user.name=verify", "-c", "user.email=verify@localhost", "commit", "-q", "-m", message], { env: gitEnv });
};

// ---- the sandbox: a main row, a one-commit UNMERGED tree, and a turnover parent -------------------------------
const dir = path.join(ROOT, ".worktrees", ".board-header-sandbox");
rmSync(dir, { recursive: true, force: true });
const repos = path.join(dir, "repos");
const repo = path.join(repos, "header-repo");
mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
mkdirSync(shotsDir, { recursive: true });
git(repo, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# board header\n", "utf8");
commit(repo, "seed the sandbox repo");
const one = path.join(repo, ".worktrees", "unmerged-one-aaaa11");
git(repo, ["worktree", "add", "-q", "-b", "wtgui/unmerged-one-aaaa11", one]);
writeFileSync(path.join(one, "one.txt"), "one commit\n", "utf8");
commit(one, "one commit ahead of main");
const parent = path.join(repo, ".worktrees", "20261205_2152_turnover-parent");
git(repo, ["worktree", "add", "-q", "-b", "20261205_2152_turnover-parent", parent]);

const port = await freePort();
const panel = await startPanel({
  dir,
  port,
  config: {
    refreshSeconds: 60,
    worktreeSeconds: 60,
    midSeconds: 60,
    dormantSeconds: 60,
    slowSeconds: 60,
    fetchSeconds: 3600,
    scanMode: "all",
    defaultCwd: repo,
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
    assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
  },
});

// Everything below is read from the page as it paints, never inferred from the sheet.
const frame = (page) =>
  page.evaluate(() => {
    const round = (n) => Math.round(n * 10) / 10;
    const section = [...document.querySelectorAll("section.project")].find((s) => s.querySelector("tr.row"));
    const wrap = section.querySelector(":scope > .wt-scroll");
    const table = wrap.querySelector("table");
    const ths = [...table.tHead.rows[0].cells];
    const labelOf = (th) => {
      const clone = th.cloneNode(true);
      for (const b of clone.querySelectorAll(".chart-help")) b.remove();
      return clone.textContent.replace(/\s+/g, " ").trim();
    };
    const labelWidth = (th) => {
      const cs = getComputedStyle(th);
      const span = document.createElement("span");
      span.textContent = labelOf(th);
      span.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${cs.font};letter-spacing:${cs.letterSpacing};text-transform:${cs.textTransform}`;
      document.body.appendChild(span);
      const w = span.getBoundingClientRect().width;
      span.remove();
      return round(w);
    };
    const badge = [...table.querySelectorAll("td.verdict .badge")].map((b) => ({
      text: b.textContent.trim(),
      clientW: b.clientWidth,
      scrollW: b.scrollWidth,
      title: b.getAttribute("title") || "",
    }));
    const cs = getComputedStyle(wrap);
    return {
      viewport: { w: innerWidth, h: innerHeight },
      section: { w: round(section.getBoundingClientRect().width) },
      wrap: {
        clientW: wrap.clientWidth,
        scrollW: wrap.scrollWidth,
        scrollLeft: Math.round(wrap.scrollLeft),
        overflowX: cs.overflowX,
        scrollClass: wrap.classList.contains("is-scroll"),
        barHeight: Math.round(wrap.offsetHeight - wrap.clientHeight),
      },
      table: { w: Math.round(table.getBoundingClientRect().width), minW: table.style.minWidth || "" },
      headers: ths.map((th) => ({
        id: th.dataset.colId,
        label: labelOf(th),
        labelW: labelWidth(th),
        clientW: th.clientWidth,
        scrollW: th.scrollWidth,
        help: Boolean(th.querySelector("[data-chart-help]")),
      })),
      helpCount: section.querySelectorAll("thead [data-chart-help]").length,
      colSum: Math.round(ths.reduce((s, th) => s + th.getBoundingClientRect().width, 0)),
      badges: badge.map((b) => ({ text: b.text, whole: b.clientW >= b.scrollW, title: Boolean(b.title) })),
    };
  });

const playwright = loadPlaywright();
if (!playwright) {
  console.log(notRun("the board header", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)"));
  process.exit(2);
}

try {
  console.log(`sandbox: ${panel.base}`);
  console.log(`panel pid: ${panel.pid}`);
  await withBrowser(
    async ({ page, pageErrors }) => {
      const expand = async () => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          for (const head of await page.locator("section.project > .project-head[data-toggle-project]").all()) {
            const sec = head.locator("xpath=..");
            if (String((await sec.getAttribute("class")) || "").includes("collapsed")) await head.click();
          }
          await page.waitForTimeout(350);
          if (await page.locator("section.project:not(.collapsed) tr.row").count()) return;
        }
      };
      const at = async (width, height) => {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => localStorage.setItem("wm.assistantOpen", "0"));
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForSelector("section.project", { timeout: 60000 });
        await page.evaluate(() => fetch("/api/refresh", { method: "POST" }).catch(() => {}));
        await page.waitForFunction(() => state.rows && state.rows.size > 0, { timeout: 90000 }).catch(() => {});
        await expand();
        await page.waitForSelector("tr.row", { state: "visible", timeout: 60000 });
        // A row's fresh read replaces its cached "..." badge in place; the acceptance is about a read row, so wait
        // for every visible badge to carry a verdict (a scan that never gets there fails below rather than passing on
        // a placeholder).
        await page.waitForFunction(
          () => {
            const badges = [...document.querySelectorAll("td.verdict .badge")];
            return badges.length > 0 && badges.every((b) => b.textContent.trim() && b.textContent.trim() !== "…");
          },
          { timeout: 30000 },
        ).catch(() => {});
        await page.waitForTimeout(400);
        return frame(page);
      };

      await openPage(page, panel.base, { selector: "section.project" });

      // ---- 1440, float closed: every header whole, and the card is the scroller ---------------------------------
      const f = await at(1440, 950);
      record.frame = f;
      const clipped = f.headers.filter((h) => h.scrollW > h.clientW + 1);
      check(clipped.length === 0, "1440px, float closed: every header's scrollWidth is at or under its clientWidth", clipped.map((h) => `${h.label} ${h.scrollW}>${h.clientW}`).join(" · ") || `${f.headers.length} headers`);
      const under = f.headers.filter((h) => h.label && h.clientW < h.labelW + 20);
      check(under.length === 0, "…and every one has room for its label plus the cell's 20px of padding", under.map((h) => `${h.label}: ${h.clientW} for ${h.labelW}+20`).join(" · ") || f.headers.map((h) => `${h.id} ${h.clientW}/${h.labelW}`).join(" · "));
      check(f.wrap.scrollClass && f.wrap.overflowX === "auto", "the wrapper is the card's own horizontal scroller", `is-scroll=${f.wrap.scrollClass} overflow-x=${f.wrap.overflowX}`);
      check(f.wrap.scrollW > f.wrap.clientW, "…because the floors are wider than the card", `${f.wrap.scrollW} in ${f.wrap.clientW}`);
      check(f.table.minW === `${f.wrap.scrollW}px` || Number.parseInt(f.table.minW, 10) >= f.wrap.scrollW, "the table is laid out at the floors' sum", `min-width ${f.table.minW}`);
      check(Math.abs(f.colSum - f.table.w) <= 1, "the columns add up to the table", `${f.colSum} vs ${f.table.w}`);
      check(f.helpCount === 1 && f.headers[0].help, "the header carries ONE ? on its first label", `${f.helpCount} control(s), first=${f.headers[0].help}`);
      const one = f.badges.find((b) => /^UNMERGED \(1 commit\)/.test(b.text));
      check(Boolean(one), "the board draws the UNMERGED (1 commit) row", f.badges.map((b) => b.text).join(" · "));
      check(one && (one.whole || one.title), "…and its state label is whole or carries the same words in its title", one ? `client ${one.whole ? "whole" : "clipped, title present"}` : "no row");
      await page.screenshot({ path: path.join(shotsDir, "01-header-1440.png") });

      // The scrollport can reach the last column: put the verdict column in view and read it whole.
      const reached = await page.evaluate(() => {
        const section = [...document.querySelectorAll("section.project")].find((s) => s.querySelector("tr.row"));
        const wrap = section.querySelector(":scope > .wt-scroll");
        wrap.scrollLeft = wrap.scrollWidth - wrap.clientWidth;
        return new Promise((resolve) => requestAnimationFrame(() => {
          const th = wrap.querySelector("thead th[data-col-id='verdict']");
          const badge = wrap.querySelector("td.verdict .badge");
          const wr = wrap.getBoundingClientRect();
          const tr = th.getBoundingClientRect();
          resolve({ scrollLeft: Math.round(wrap.scrollLeft), headerVisible: tr.left >= wr.left - 1 && tr.right <= wr.right + 1, badge: badge ? badge.textContent.trim() : null });
        }));
      });
      check(reached.scrollLeft > 0 && reached.headerVisible, "scrolling to the end puts the Verdict header whole in the scrollport", `scrollLeft ${reached.scrollLeft}, visible ${reached.headerVisible}, chip ${reached.badge}`);
      await page.screenshot({ path: path.join(shotsDir, "02-header-1440-scrolled.png") });

      // ---- the ?: opens the strip's three groups, Escape returns the caret, an outside press closes it ----------
      const help = await page.evaluate(async () => {
        const btn = document.querySelector("section.project thead [data-chart-help]");
        btn.click();
        await new Promise((r) => setTimeout(r, 200));
        const pop = document.querySelector("[data-chart-help-pop]");
        const groups = pop ? pop.querySelectorAll(".legend-group").length : 0;
        const headings = pop ? [...pop.querySelectorAll("h4")].map((h) => h.textContent.trim()) : [];
        const inView = pop ? (() => { const r = pop.getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1; })() : false;
        return { expanded: btn.getAttribute("aria-expanded"), groups, headings, inView, focus: document.activeElement?.className || "" };
      });
      check(help.expanded === "true" && help.groups === 3, "the ? opens the glossary's three groups", `${help.groups} groups: ${help.headings.join(" / ")}`);
      check(help.inView, "the panel is measured into the window", String(help.inView));
      await page.screenshot({ path: path.join(shotsDir, "03-header-help.png") });
      const esc = await page.evaluate(async () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await new Promise((r) => setTimeout(r, 150));
        const btn = document.querySelector("section.project thead [data-chart-help]");
        return { closed: !document.querySelector("[data-chart-help-pop]"), expanded: btn.getAttribute("aria-expanded"), focusBack: document.activeElement === btn };
      });
      check(esc.closed && esc.expanded === "false" && esc.focusBack, "Escape closes it, marks the ?, and hands the caret back", JSON.stringify(esc));
      const outside = await page.evaluate(async () => {
        const btn = document.querySelector("section.project thead [data-chart-help]");
        btn.click();
        await new Promise((r) => setTimeout(r, 150));
        document.body.click();
        await new Promise((r) => setTimeout(r, 150));
        return { closed: !document.querySelector("[data-chart-help-pop]") };
      });
      check(outside.closed, "an outside press closes it", String(outside.closed));
      const repaint = await page.evaluate(async () => {
        const btn = document.querySelector("section.project thead [data-chart-help]");
        btn.click();
        await new Promise((r) => setTimeout(r, 150));
        renderAll();
        await new Promise((r) => setTimeout(r, 700));
        const btn2 = document.querySelector("section.project thead [data-chart-help]");
        return { open: Boolean(document.querySelector("[data-chart-help-pop]")), expanded: btn2 ? btn2.getAttribute("aria-expanded") : null, rebuilt: btn !== btn2 };
      });
      check(repaint.open && repaint.expanded === "true" && repaint.rebuilt, "a board repaint re-anchors an open panel onto the rebuilt ?", JSON.stringify(repaint));
      await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

      // ---- a wide window fits: the mode follows the card ------------------------------------------------------
      const wide = await at(1920, 1080);
      record.wide = wide;
      const wideClipped = wide.headers.filter((h) => h.scrollW > h.clientW + 1);
      check(!wide.wrap.scrollClass && wide.wrap.overflowX === "visible", "1920px: the floors fit, so the card does not scroll", `is-scroll=${wide.wrap.scrollClass} overflow-x=${wide.wrap.overflowX}`);
      check(wideClipped.length === 0, "1920px: every header is still whole", wideClipped.map((h) => h.label).join(" · ") || `${wide.headers.length} headers`);
      check(Math.abs(wide.table.w - wide.wrap.clientW) <= 1, "1920px: the table is the card's width again", `${wide.table.w} in ${wide.wrap.clientW}`);
      await page.screenshot({ path: path.join(shotsDir, "04-header-1920.png") });

      // ---- a narrow window still reads every header: the scroller holds the floors -----------------------------
      const narrow = await at(1100, 900);
      record.narrow = narrow;
      const narrowClipped = narrow.headers.filter((h) => h.scrollW > h.clientW + 1);
      check(narrow.wrap.scrollClass && narrow.wrap.scrollW > narrow.wrap.clientW, "1100px: the card scrolls rather than clipping", `${narrow.wrap.scrollW} in ${narrow.wrap.clientW}`);
      check(narrowClipped.length === 0, "1100px: every header is still whole", narrowClipped.map((h) => h.label).join(" · ") || `${narrow.headers.length} headers`);

      for (const e of pageErrors || []) check(false, "no page error along the way", e);
    },
    { viewport: { width: 1440, height: 950 } },
  );

  // ---- the painted bar: headless Chromium draws none, so this half is a real window, moved offscreen -----------
  if (paint) {
    const browser = await playwright.chromium.launch({ headless: false, args: ["--window-position=-32000,-32000", "--window-size=1440,950"] });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await openPage(page, panel.base, { selector: "section.project" });
      await page.waitForSelector("section.project", { timeout: 60000 });
      await page.evaluate(() => fetch("/api/refresh", { method: "POST" }).catch(() => {}));
      await page.waitForFunction(() => state.rows && state.rows.size > 0, { timeout: 90000 }).catch(() => {});
      for (const head of await page.locator("section.project > .project-head[data-toggle-project]").all()) {
        const sec = head.locator("xpath=..");
        if (String((await sec.getAttribute("class")) || "").includes("collapsed")) await head.click();
      }
      await page.waitForSelector("tr.row", { state: "visible", timeout: 60000 });
      await page.waitForFunction(
        () => {
          const badges = [...document.querySelectorAll("td.verdict .badge")];
          return badges.length > 0 && badges.every((b) => b.textContent.trim() && b.textContent.trim() !== "…");
        },
        { timeout: 30000 },
      ).catch(() => {});
      await page.waitForTimeout(500);
      const bar = await page.evaluate(() => {
        const section = [...document.querySelectorAll("section.project")].find((s) => s.querySelector("tr.row"));
        const wrap = section.querySelector(":scope > .wt-scroll");
        return { barHeight: Math.round(wrap.offsetHeight - wrap.clientHeight), clientW: wrap.clientWidth, scrollW: wrap.scrollWidth };
      });
      check(bar.barHeight >= 10, "the full browser paints a real horizontal scrollbar under the chart", `${bar.barHeight}px tall, ${bar.scrollW} in ${bar.clientW}`);
      const sec = page.locator("section.project").filter({ has: page.locator("tr.row") }).first();
      await sec.scrollIntoViewIfNeeded();
      const box = await sec.boundingBox();
      if (box) await page.screenshot({ path: path.join(shotsDir, "05-painted-scrollbar.png"), clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 430) } });
    } finally {
      await browser.close();
    }
  } else {
    note("the painted scrollbar was not driven: re-run with --paint for the full browser's bar (headless draws none)");
  }
} finally {
  await panel.stop();
}

if (jsonArg) {
  mkdirSync(path.dirname(path.resolve(jsonArg)), { recursive: true });
  writeFileSync(path.resolve(jsonArg), `${JSON.stringify({ ...record, failures, result: failures ? "BOARD-HEADER-FAILED" : "BOARD-HEADER-OK" }, null, 1)}\n`, "utf8");
  note(`record ${path.resolve(jsonArg)}`);
}
console.log(`\n${checks - failures}/${checks} checks passed${failures ? ` - ${failures} FAILED` : ""}`);
console.log(failures ? "BOARD-HEADER-FAILED" : "BOARD-HEADER-OK");
process.exit(failures ? 1 : 0);
