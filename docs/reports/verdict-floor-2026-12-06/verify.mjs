#!/usr/bin/env node
// THE VERDICT CHIP'S MARKER AT EVERY REAL COUNT, measured in a real browser (row 1007, cut from the floor the
// board header set at 2.11.6).
//
// R1.2 measured the UNMERGED chip on landed main and found the seam this file measures: at one commit the chip read
// whole (147/147), and at twelve it read 152/158 - its words fit at 126.7px, and the trailing roll-up marker that
// says the chip is pressable was the part the cell's width cut off. A chip that no longer says it opens the merge
// chooser is the affordance lost, not a cosmetic trim.
//
// This harness measures the SAME chip at 1, 2, 5, 12 and 99 commits ahead of main in one board, because every row of
// one table shares the verdict column's width - so one column width meets every count at once, which is exactly the
// condition the defect lives in. For each count it records:
//
//   * the chip's clientWidth against its scrollWidth (whole, or cut and by how much)
//   * the words' own measured width and the room the chip gives them
//   * the roll-up marker's box and whether it sits inside the chip's padding box (the marker survives)
//   * the Verdict header's clientWidth and its cell's insets, so the floor the fix chose can be read back
//
// Run: node docs/reports/verdict-floor-2026-12-06/verify.mjs [--json <file>] [--shots <dir>] [--label before|after]
// Env: WAG_VERIFY_SCRATCH (throwaway root; defaults to wag/verdict-floor under the system temp dir)
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, freePort, git, startPanel } from "../../../tools/panel-testkit.mjs";
import { loadPlaywright, notRun, openPage, withBrowser } from "../../../tools/browser.mjs";

const args = process.argv.slice(2);
const argOf = (name, fallback = null) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const SCRATCH = process.env.WAG_VERIFY_SCRATCH || path.join(os.tmpdir(), "wag", "verdict-floor");
// A RECORD NAMES THE SANDBOX, NOT THIS MACHINE (tools/absolute-paths.mjs): a drive-letter path exists on exactly
// one machine and is gone by the next run. `%TEMP%` is the one prefix every reader has a meaning for.
const machinePath = (p) => {
  const m = /[\/]wag[\/]([^\/]+)/.exec(String(p || ""));
  return m ? `%TEMP%/wag/${m[1]}` : path.basename(String(p || ""));
};
const SANDBOX = path.join(SCRATCH, "sandbox");
const SHOTS = path.resolve(argOf("--shots", path.join(SCRATCH, "shots")));
const JSON_OUT = argOf("--json", path.join(SCRATCH, "run.json"));
const LABEL = argOf("--label", "run");
const COUNTS = [1, 2, 5, 12, 99];
// A count PAST the floor, not one a real board carries today: it is here to prove the layout decision, not the
// floor. With the marker a fixed flex item the words ellipsize and the affordance stays; that is the property that
// keeps a future three-digit count from re-creating the defect this row fixes.
const BEYOND = 100;
const SEEDED = [...COUNTS, BEYOND];

const results = [];
let checks = 0;
let failures = 0;
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  results.push({ ok, label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);
const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const headCommit = git(ROOT, ["rev-parse", "--short", "HEAD"]);
const record = {
  label: LABEL,
  build: { version, commit: headCommit },
  measuredAt: new Date().toISOString(),
  scratch: SCRATCH.replace(/\\/g, "/"),
  counts: COUNTS,
  checks: results,
};

// ---- the sandbox: ONE repo, one worktree per count, so one verdict column meets them all -------------------------
const gitEnv = { GIT_TERMINAL_PROMPT: "0" };
const commit = (where, message) => {
  git(where, ["add", "-A"]);
  return git(where, ["-c", "user.name=verify", "-c", "user.email=verify@localhost", "commit", "-q", "-m", message], { env: gitEnv });
};
rmSync(SANDBOX, { recursive: true, force: true });
rmSync(SHOTS, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });
const repos = path.join(SANDBOX, "repos");
const repo = path.join(repos, "verdict-repo");
mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
git(repo, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# verdict floor\n", "utf8");
commit(repo, "seed the sandbox repo");
const trees = [];
for (const n of SEEDED) {
  const slug = `unmerged-${String(n).padStart(2, "0")}-aaaa${String(n).padStart(2, "0")}`;
  const tree = path.join(repo, ".worktrees", slug);
  git(repo, ["worktree", "add", "-q", "-b", `wtgui/${slug}`, tree]);
  for (let i = 1; i <= n; i += 1) {
    writeFileSync(path.join(tree, `change-${i}.txt`), `commit ${i}\n`, "utf8");
    commit(tree, `commit ${i} ahead of main`);
  }
  trees.push({ count: n, tree });
}

const port = await freePort();
const panel = await startPanel({
  dir: SANDBOX,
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
record.panel = { port, base: panel.base, pid: panel.pid, sandbox: SANDBOX.replace(/\\/g, "/") };
note(`sandbox: ${panel.base} (pid ${panel.pid})`);

// ---- the page as it paints ---------------------------------------------------------------------------------------
const frame = (page) =>
  page.evaluate(() => {
    const round = (n) => Math.round(n * 10) / 10;
    const section = [...document.querySelectorAll("section.project")].find((s) => s.querySelector("tr.row"));
    if (!section) return { missing: true };
    const wrap = section.querySelector(":scope > .wt-scroll");
    const table = wrap.querySelector("table");
    const wcs = getComputedStyle(wrap);
    const th = [...table.tHead.rows[0].cells].find((c) => c.dataset.colId === "verdict");
    const tcs = getComputedStyle(th);
    const thLabel = th.cloneNode(true);
    for (const b of thLabel.querySelectorAll(".chart-help")) b.remove();
    const labelSpan = document.createElement("span");
    labelSpan.textContent = thLabel.textContent.replace(/\s+/g, " ").trim();
    labelSpan.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${tcs.font};letter-spacing:${tcs.letterSpacing};text-transform:${tcs.textTransform}`;
    document.body.appendChild(labelSpan);
    const thLabelW = round(labelSpan.getBoundingClientRect().width);
    labelSpan.remove();
    const rows = [...table.querySelectorAll("tr.row")].map((tr) => {
      const cell = tr.querySelector("td.verdict");
      const b = cell ? cell.querySelector(".badge") : null;
      if (!b) return null;
      const bcs = getComputedStyle(b);
      const br = b.getBoundingClientRect();
      const cr = cell.getBoundingClientRect();
      const padL = parseFloat(bcs.paddingLeft) || 0;
      const padR = parseFloat(bcs.paddingRight) || 0;
      const borR = parseFloat(bcs.borderRightWidth) || 0;
      const borL = parseFloat(bcs.borderLeftWidth) || 0;
      // text-overflow replaces everything past the CONTENT edge with the ellipsis, so a marker whose layout box
      // lands in the padding is already unpainted. The marker is "inside" only when it sits in the content box.
      const contentRight = br.right - borR - padR;
      const contentLeft = br.left + borL + padL;
      const text = b.textContent.replace(/\s+/g, " ").trim();
      const words = text.replace(/\s*[\u21e5\u2192\u203a\u00bb>]+\s*$/, "");
      const span = document.createElement("span");
      span.textContent = words;
      span.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${bcs.font};letter-spacing:${bcs.letterSpacing}`;
      document.body.appendChild(span);
      const wordsW = round(span.getBoundingClientRect().width);
      span.remove();
      const g = b.querySelector(".merge-glyph");
      let marker = null;
      if (g) {
        const gr = g.getBoundingClientRect();
        const gcs = getComputedStyle(g);
        marker = {
          box: { x: round(gr.x), w: round(gr.width), h: round(gr.height) },
          right: round(gr.right),
          marginLeft: parseFloat(gcs.marginLeft) || 0,
          inside: gr.width > 0 && gr.right <= contentRight + 0.5 && gr.left >= contentLeft - 0.5,
          overBy: round(Math.max(0, gr.right - contentRight)),
        };
      }
      const wordsEl = b.querySelector(".badge-words");
      let inkW = null;
      if (wordsEl) {
        const range = document.createRange();
        range.selectNodeContents(wordsEl);
        inkW = round(range.getBoundingClientRect().width);
      }
      return {
        name: tr.querySelector("td.name") ? tr.querySelector("td.name").textContent.replace(/\s+/g, " ").trim().slice(0, 40) : "",
        text,
        words,
        wordsW,
        wordsSlot: wordsEl ? wordsEl.clientWidth : round(b.clientWidth - padL - padR - (marker ? marker.box.w + marker.marginLeft : 0)),
        wordsSlotW: wordsEl ? round(wordsEl.getBoundingClientRect().width) : null,
        inkW,
        wordsCut: wordsEl ? inkW > wordsEl.getBoundingClientRect().width + 0.05 : null,
        display: bcs.display,
        clientW: b.clientWidth,
        scrollW: b.scrollWidth,
        boxW: round(br.width),
        whole: b.clientWidth >= b.scrollWidth,
        overBy: b.scrollWidth - b.clientWidth,
        padL,
        padR,
        hasTitle: Boolean(b.getAttribute("title")),
        marker,
        cell: { clientW: cell.clientWidth, boxW: round(cr.width), padL: parseFloat(getComputedStyle(cell).paddingLeft) || 0, padR: parseFloat(getComputedStyle(cell).paddingRight) || 0 },
        offered: (() => {
          const ccs = getComputedStyle(cell);
          const contentW = round(cell.clientWidth - (parseFloat(ccs.paddingLeft) || 0) - (parseFloat(ccs.paddingRight) || 0));
          return { contentW, chipBoxW: round(br.width), slack: round(contentW - br.width) };
        })(),
      };
    });
    return {
      viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
      doc: { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth },
      assistant: (() => {
        const a = document.getElementById("assistant");
        if (!a) return { missing: true };
        const ar = a.getBoundingClientRect();
        return { hidden: a.hidden, display: getComputedStyle(a).display, width: round(ar.width), height: round(ar.height) };
      })(),
      wrap: {
        clientW: wrap.clientWidth,
        scrollW: wrap.scrollWidth,
        scrollLeft: Math.round(wrap.scrollLeft),
        overflowX: wcs.overflowX,
        isScroll: wrap.classList.contains("is-scroll"),
      },
      table: { width: round(table.getBoundingClientRect().width), minWidth: table.style.minWidth || "" },
      verdictHeader: {
        clientW: th.clientWidth,
        scrollW: th.scrollWidth,
        label: thLabel.textContent.replace(/\s+/g, " ").trim(),
        labelW: thLabelW,
        padL: parseFloat(tcs.paddingLeft) || 0,
        padR: parseFloat(tcs.paddingRight) || 0,
      },
      rows,
    };
  });

const playwright = loadPlaywright();
if (!playwright) {
  console.log(notRun("the verdict chip at 1, 2, 5, 12 and 99 commits", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)"));
  process.exit(2);
}

try {
  const config = await (await fetch(`${panel.base}/api/config`)).json();
  record.panel.servedVersion = config.version || null;
  check(config.version === version, "the scratch panel serves the checkout's version", `${config.version} (checkout ${version})`);

  await withBrowser(
    async ({ page, pageErrors }) => {
      await page.addInitScript(() => {
        try {
          localStorage.setItem("wm.assistantOpen", "0");
        } catch {
          /* the first about:blank frame has no storage */
        }
      });
      const ready = async () => {
        await page.evaluate(() => fetch("/api/refresh", { method: "POST" }).catch(() => {}));
        await page.waitForFunction(() => state.rows && state.rows.size > 0, { timeout: 120000 }).catch(() => {});
        for (let attempt = 0; attempt < 3; attempt += 1) {
          for (const head of await page.locator("section.project > .project-head[data-toggle-project]").all()) {
            const sec = head.locator("xpath=..");
            if (String((await sec.getAttribute("class")) || "").includes("collapsed")) await head.click();
          }
          await page.waitForTimeout(350);
          if (await page.locator("section.project:not(.collapsed) tr.row").count()) break;
        }
        await page.waitForSelector("tr.row", { state: "visible", timeout: 90000 });
        await page.waitForFunction(
          () => {
            const badges = [...document.querySelectorAll("td.verdict .badge")];
            return badges.length > 0 && badges.every((b) => b.textContent.trim() && b.textContent.trim() !== "\u2026");
          },
          { timeout: 60000 },
        ).catch(() => {});
        // The counts are git's, not the chip's: wait until every fixture count is on a row's chip.
        await page.waitForFunction(
          (counts) => {
            const texts = [...document.querySelectorAll("td.verdict .badge")].map((b) => b.textContent.replace(/\s+/g, " ").trim());
            return counts.every((n) => texts.some((t) => t.startsWith(`UNMERGED (${n} commit`)));
          },
          SEEDED,
          { timeout: 120000 },
        ).catch(() => {});
        await page.waitForTimeout(500);
      };

      await page.setViewportSize({ width: 1440, height: 950 });
      await openPage(page, panel.base, { selector: "section.project" });
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("section.project", { timeout: 90000 });
      await ready();
      const f = await frame(page);
      record.at1440 = f;
      record.pageErrors = pageErrors || [];

      check(f.viewport?.w === 1440, "the measurement window is 1440 wide", `${f.viewport?.w}x${f.viewport?.h}`);
      check(f.assistant?.hidden === true && f.assistant?.width === 0, "the assistant float is closed", JSON.stringify(f.assistant));
      check(f.doc.scrollWidth <= f.doc.clientWidth, "the page itself does not scroll sideways", `${f.doc.scrollWidth} in ${f.doc.clientWidth}`);
      check((f.rows?.filter(Boolean).length || 0) >= SEEDED.length, "the board paints at least one row per seeded count", `${f.rows?.filter(Boolean).length} rows for ${SEEDED.length} counts`);
      check(f.verdictHeader.scrollW <= f.verdictHeader.clientW + 1, "the Verdict header reads whole", `${f.verdictHeader.label} ${f.verdictHeader.clientW}/${f.verdictHeader.scrollW}`);
      check(f.verdictHeader.clientW - f.verdictHeader.padL - f.verdictHeader.padR >= f.verdictHeader.labelW - 0.5, "the Verdict label fits inside its cell padding", `${f.verdictHeader.clientW - f.verdictHeader.padL - f.verdictHeader.padR} for ${f.verdictHeader.labelW}`);

      // The verdict column's own numbers, said out loud: the floor is the header's clientWidth when the card cannot
      // pay for the floors (the scroller lays the table out at exactly them).
      note(`verdict column ${f.verdictHeader.clientW}px, cell insets ${f.verdictHeader.padL}+${f.verdictHeader.padR}, table ${f.table.minWidth || f.table.width} in a ${f.wrap.clientW}px card (is-scroll=${f.wrap.isScroll})`);
      record.verdictFloorPx = f.verdictHeader.clientW;

      const measured = [];
      for (const n of COUNTS) {
        const row = (f.rows || []).filter(Boolean).find((r) => r.text.startsWith(`UNMERGED (${n} commit`));
        const tag = `UNMERGED (${n} commit${n === 1 ? "" : "s"})`;
        if (!row) {
          check(false, `1440: the board draws ${tag}`, (f.rows || []).filter(Boolean).map((r) => r.text).join(" / "));
          continue;
        }
        measured.push({
          count: n,
          text: row.text,
          whole: row.whole,
          clientW: row.clientW,
          scrollW: row.scrollW,
          overBy: row.overBy,
          wordsW: row.wordsW,
          wordsSlot: row.wordsSlot,
          wordsSlotW: row.wordsSlotW,
          inkW: row.inkW,
          wordsCut: row.wordsCut,
          display: row.display,
          marker: row.marker,
          cell: row.cell,
          offered: row.offered,
        });
        check(row.whole, `1440: ${tag} reads whole`, `${row.clientW}/${row.scrollW}${row.overBy ? ` (cut by ${row.overBy}px)` : ""}`);
        check(
          Boolean(row.marker && row.marker.inside),
          `1440: ${tag} keeps its roll-up marker inside the chip`,
          row.marker ? `marker ${row.marker.box.w}x${row.marker.box.h} at ${row.marker.right}, ${row.marker.overBy ? `over by ${row.marker.overBy}px` : "inside the content box"}` : "no marker",
        );
        check(
          row.wordsCut === false || (row.wordsCut === null && row.wordsW <= row.wordsSlot + 1),
          `1440: ${tag}'s words read whole, no ellipsis in them`,
          row.inkW === null ? `${row.wordsW} in ${row.wordsSlot}` : `ink ${row.inkW} in a ${row.wordsSlotW}px slot`,
        );
      }
      record.measured = measured;
      const worst = measured.reduce((a, b) => (!a || b.overBy > a.overBy ? b : a), null);
      check(
        measured.length === COUNTS.length && measured.every((m) => m.whole && m.marker?.inside && m.wordsCut === false),
        "every measured count reads whole with its marker, largest included",
        measured.map((m) => `${m.count}: ${m.clientW}/${m.scrollW}${m.marker?.inside ? "" : " marker CUT"}${m.wordsCut ? " words CUT" : ""}`).join(" · ") + (worst && worst.overBy > 0 ? ` · worst ${worst.text} cut by ${worst.overBy}px` : ""),
      );

      // The count PAST the floor: the words give way, the marker does not. In the old inline-block chip this state cut
      // the marker first; the flex row is what makes the degrade land on the words instead.
      const beyond = (f.rows || []).filter(Boolean).find((r) => r.text.startsWith(`UNMERGED (${BEYOND} commit`));
      if (beyond) {
        record.beyond = {
          count: BEYOND,
          text: beyond.text,
          clientW: beyond.clientW,
          scrollW: beyond.scrollW,
          wordsCut: beyond.wordsCut,
          inkW: beyond.inkW,
          wordsSlotW: beyond.wordsSlotW,
          marker: beyond.marker,
        };
        check(beyond.wordsCut === true, `a ${BEYOND}-commit count past the floor ellipsizes its words`, beyond.inkW === null ? `words ${beyond.wordsW}pt against the chip's old inline flow` : `ink ${beyond.inkW} in a ${beyond.wordsSlotW}px slot`);
        check(
          Boolean(beyond.marker && beyond.marker.inside),
          `a ${BEYOND}-commit count past the floor keeps its roll-up marker`,
          beyond.marker ? `marker ${beyond.marker.box.w}x${beyond.marker.box.h} at ${beyond.marker.right}, ${beyond.marker.inside ? "inside the content box" : `over by ${beyond.marker.overBy}px and cut`}` : "no marker",
        );
      } else {
        check(false, `a ${BEYOND}-commit count past the floor is on the board`, (f.rows || []).filter(Boolean).map((r) => r.text).join(" / "));
      }

      // Shots: the whole board, then the verdict column at the end of the scrollport, then the column alone.
      await page.screenshot({ path: path.join(SHOTS, "01-1440-board.png") });
      const shot = await page.evaluate(() => {
        const section = [...document.querySelectorAll("section.project")].find((s) => s.querySelector("tr.row"));
        const wrap = section.querySelector(":scope > .wt-scroll");
        wrap.scrollLeft = wrap.scrollWidth - wrap.clientWidth;
        return { scrollLeft: Math.round(wrap.scrollLeft), maxScroll: Math.round(wrap.scrollWidth - wrap.clientWidth) };
      });
      record.scrolled = shot;
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS, "02-1440-verdict-column.png") });
      const column = page.locator("td.verdict").first();
      const cellBox = await column.boundingBox();
      if (cellBox) {
        await page.screenshot({
          path: path.join(SHOTS, "03-verdict-column-clip.png"),
          clip: { x: Math.max(0, cellBox.x - 6), y: Math.max(0, cellBox.y - 6), width: cellBox.width + 12, height: cellBox.height * COUNTS.length + 40 },
        });
      }
      note(`shots in ${SHOTS.replace(/\\/g, "/")}`);
    },
    { viewport: { width: 1440, height: 950 } },
  );
} finally {
  record.failures = failures;
  record.result = failures === 0 ? "VERDICT-CHIP-OK" : "VERDICT-CHIP-RED";
  record.checks = results;
  writeFileSync(JSON_OUT, `${JSON.stringify(record, null, 1)}\n`, "utf8");
  console.log(`\n${checks - failures}/${checks} checks passed -> ${record.result}`);
  console.log(`run.json: ${JSON_OUT.replace(/\\/g, "/")}`);
  try {
    await panel.stop?.();
  } catch {
    /* the panel is a child process; it exits with the sandbox */
  }
}
process.exit(failures === 0 ? 0 : 1);
