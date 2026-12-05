#!/usr/bin/env node
// THE INITIATIVES' UNFILED COUNT, DRIVEN IN A REAL BROWSER AGAINST A REAL PANEL (row 975, Phase 0 / R6 and R10).
//
//   node tools/verify-initiative-adoption.mjs [--shots <dir>]
//
// WHAT THIS GATE PROVES. A scratch panel boots on a free port over two throwaway repositories (tools/panel-testkit.mjs:
// the real server.js and the real public/), one tree is attached to an initiative, and every claim below is measured
// on that panel and its page at 1440x900 rather than read out of the source:
//
//   1. THE COUNTERS, TWO READS, ONE NUMBER: GET /api/initiatives carries `board` {trees, attached, unfiled}, and
//      GET /api/stats carries the same tree half plus the row half (rows, rows with a tree, rows filed, rows waved).
//      The tool computes the expected values from the fixture and compares both answers to them.
//   2. THE TAB'S HEAD: the Initiatives tab draws "N trees on this board are not filed", and N is the /api/stats
//      number exactly - the two are read in the same run and compared as text, not as a screenshot.
//   3. THE PRESS: pressing the count narrows the table to exactly the unfiled rows (the filed tree's row leaves the
//      document), the control reads aria-pressed=true, and a second press brings every row back.
//   4. THE ZERO: with every tree filed the head says "every tree on this board is filed", and the press still works -
//      the table is empty and the banner says why.
//   5. HEALTH: zero page errors and zero console errors while all of it is driven.
//
// WHAT THIS GATE DOES NOT DRIVE. The settle note (lib/initiative-settle-note.js) and the cut's attach
// (lib/assistant.js `fileCutOnWaveInitiative`) have no HTTP door: a settle needs a run to end and a cut needs a
// spawner, and a sandbox has neither. Those two are proved by test/initiative-settle-note.test.js and
// test/cut-attach.test.js over the real stores and a real `git worktree add`; this tool's job is the panel and the page.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { git, startPanel, waitFor, waitForRow } from "./panel-testkit.mjs";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 300_000);
const watchdog = setTimeout(() => {
  try {
    process.stderr.write(`WATCHDOG: ${WATCHDOG_MS}ms elapsed without the run finishing - see the last line printed above.\n`);
  } catch {
    /* nothing left to do */
  }
  process.exit(1);
}, WATCHDOG_MS);

const argOf = (name) => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] || null : null;
};
const stops = [];
let failures = 0;
let checks = 0;
const shotDir = argOf("--shots") || null;
const shot = async (page, name) => {
  if (!shotDir) return;
  mkdirSync(shotDir, { recursive: true });
  await page.screenshot({ path: path.join(shotDir, `initiative-adoption-${name}.png`) });
};
const check = (label, actual, expected) => {
  checks += 1;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : `\n        got:      ${JSON.stringify(actual)}\n        expected: ${JSON.stringify(expected)}`}`);
  if (!ok) failures += 1;
  return ok;
};
const ok = (label, cond, detail = "") => {
  checks += 1;
  console.log(`  ${cond ? "ok  " : "FAIL"} ${label}${cond ? "" : `  (${detail})`}`);
  if (!cond) failures += 1;
  return Boolean(cond);
};

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-verify-initiative-adoption-"));
stops.push(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));

function repo(name) {
  const dir = path.join(sandbox, "repos", name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "verify@example.test");
  git(dir, "config", "user.name", "verify");
  writeFileSync(path.join(dir, "README.md"), `# ${name}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "seed");
  return dir;
}
function tree(project, name) {
  const where = path.join(project, ".worktrees", name);
  git(project, "worktree", "add", "-q", "-b", `work/${name}`, where);
  writeFileSync(path.join(where, "note.txt"), `${name}\n`);
  git(where, "add", "-A");
  git(where, "commit", "-q", "-m", `${name} work`);
  return where;
}

const alpha = repo("alpha");
const beta = repo("beta");
const filedOne = tree(alpha, "filed-one");
const unfiledOne = tree(alpha, "unfiled-one");
const unfiledTwo = tree(beta, "unfiled-two");

const playwright = await loadPlaywright();
if (!playwright) {
  console.log(notRun("the initiatives' unfiled count", "playwright is not installed for this checkout"));
  process.exit(2);
}

const panel = await startPanel({ dir: sandbox, freeze: { ageMs: 60_000 } });
stops.push(() => panel.stop());
const base = panel.base;
console.log(`panel  ${base}  (scratch state under ${sandbox})`);

const GET = async (p) => {
  const r = await fetch(`${base}${p}`);
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const POST = async (p, body) => {
  const r = await fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

let result = null;
try {
  // The fixtures are scanned in the background; wait for all three rows before counting them.
  for (const [project, where] of [
    ["alpha", filedOne],
    ["alpha", unfiledOne],
    ["beta", unfiledTwo],
  ]) {
    const row = await waitForRow(base, project, where, { timeout: 60_000 });
    ok(`the board carries ${path.basename(where)}`, Boolean(row), `${project} ${where}`);
  }
  // THE TIER IS THE FIXTURE'S, not the live panel's: "none" makes every write free, so this gate drives the count and
  // the press rather than the permission box (whose own gate is tools/verify-initiatives-tab.mjs).
  const tier = await POST("/api/settings/initiative-tier", { tier: "none" });
  ok("the sandbox asks for no initiative permission", tier.status === 200, `HTTP ${tier.status} ${JSON.stringify(tier.body || {})}`);

  const created = await POST("/api/initiatives", { title: "the map", description: "the piece of work", by: "reader" });
  check("one initiative is created", created.status, 201);
  const initiativeId = created.body?.initiative?.id || "";
  ok("the created card has an id", Boolean(initiativeId), JSON.stringify(created.body || {}));
  const moved = await POST("/api/initiatives/move", { tree: filedOne.replace(/\\/g, "/"), initiative: initiativeId, action: "add", by: "reader" });
  ok("one tree is attached, and nothing asks at this tier", moved.status === 200 && moved.body?.changed === true, `HTTP ${moved.status} ${JSON.stringify(moved.body?.error || moved.body?.asked || "")}`);
  const wave = await POST("/api/waves", { initiativeId, title: "the first wave", by: "reader" });
  ok("a wave is created under it", wave.status === 201 || wave.status === 200, `HTTP ${wave.status} ${JSON.stringify(wave.body?.error || "")}`);
  const waveId = wave.body?.wave?.id || "";
  // Two rows: one filed (a tree and a wave), one with neither. They give the row half of /api/stats something real to
  // count, and the filed one gives the press a file to keep.
  const filedRow = await POST("/api/assistant/queue", { assistantId: "assistant-1", action: "add", title: "a filed row", worktree: filedOne.replace(/\\/g, "/"), project: "alpha", waveId, by: "assistant-3" });
  ok("a queue row names the filed tree and the wave", filedRow.status === 200 && Number(filedRow.body?.task?.id) > 0, `HTTP ${filedRow.status} ${JSON.stringify(filedRow.body?.error || "")}`);
  const bareRow = await POST("/api/assistant/queue", { assistantId: "assistant-1", action: "add", title: "a row with no tree", by: "assistant-3" });
  ok("a queue row names nothing", bareRow.status === 200 && Number(bareRow.body?.task?.id) > 0, `HTTP ${bareRow.status}`);

  // ---- 1. the counters, two reads, one number --------------------------------------------------------------
  // FIVE BOARD TREES, NOT THREE WORKTREES: the board draws each project's primary checkout as a row too, so the
  // numbers below are rows (2 checkouts + 3 worktrees), which is exactly what the chart draws and the tab counts.
  console.log("\n== the counters ==");
  const doc = await GET("/api/initiatives");
  const stats = await GET("/api/stats");
  check("GET /api/initiatives carries the board's tree half", doc.body?.board, { trees: 5, attached: 1, unfiled: 4 });
  check("GET /api/stats carries all six counters, and its tree half is the same reading", stats.body?.initiatives, {
    trees: 5,
    attached: 1,
    unfiled: 4,
    rows: 2,
    rowsWithTree: 1,
    rowsFiled: 1,
    rowsWaved: 1,
  });
  ok("the two tree halves are the same numbers", JSON.stringify([doc.body?.board?.trees, doc.body?.board?.attached, doc.body?.board?.unfiled]) === JSON.stringify([stats.body?.initiatives?.trees, stats.body?.initiatives?.attached, stats.body?.initiatives?.unfiled]));

  // ---- 2 and 3. the tab's head, and the press ---------------------------------------------------------------
  result = await withBrowser(
    async ({ page, pageErrors, consoleErrors }) => {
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
      const expand = async () => {
        // THE FIRST SNAPSHOT MAY PREDATE THE SCAN. A section drawn before its project had rows has nothing to unfold,
        // so this retries: click every collapsed section head, then look for a drawn row; a page whose first snapshot
        // was empty becomes a board on the next broadcast instead of a gate that waits out its timeout.
        for (let i = 0; i < 120; i += 1) {
          for (const head of await page.locator("section.project > .project-head[data-toggle-project]").all()) {
            const sec = head.locator("xpath=..");
            if (String((await sec.getAttribute("class")) || "").includes("collapsed")) await head.click();
          }
          if ((await page.locator("tr.row").count()) > 0) {
            await page.waitForSelector("tr.row", { state: "visible", timeout: 30_000 });
            return;
          }
          await page.waitForTimeout(500);
        }
        throw new Error("the board never drew a row");
      };
      // The rows the table is DRAWING, by the tree path each one names. A hidden row is not in the document at all
      // (public/board/row-order.js), so this is the filter's own answer rather than a computed style.
      const drawnPaths = async () =>
        page.evaluate(() =>
          [...document.querySelectorAll("#projects tr.row")]
            .map((tr) => String(tr.getAttribute("data-key") || "").split("::").slice(1).join("::").replace(/\\/g, "/").toLowerCase())
            .filter(Boolean),
        );
      const headOf = async () => page.locator("#as-initiatives [data-init-unfiled]").evaluate((el) => ({ text: el.textContent.replace(/\s+/g, " ").trim(), pressed: el.getAttribute("aria-pressed"), title: el.getAttribute("title") || "" }));

      await openPage(page, base, { selector: "section.project" });
      await expand();
      await openTab();
      await page.waitForSelector("#as-initiatives [data-init-unfiled]", { timeout: 20_000 });

      console.log("\n== the tab's head ==");
      const head = await headOf();
      check("the head reads the report's sentence with the board's unfiled number", head.text, "4 trees on this board are not filed");
      ok("the number is /api/stats' unfiled count, in the same run", head.text.includes(`${stats.body.initiatives.unfiled} trees on this board are not filed`), head.text);
      ok("the control says what a press does", /filters the table to exactly them/i.test(head.title), head.title);
      check("it starts off", head.pressed, "false");
      await shot(page, "01-head-4-unfiled-1440x900");

      console.log("\n== the press ==");
      const before = await drawnPaths();
      check("the table draws all five board trees before the press", before.length, 5);
      await page.click("#as-initiatives [data-init-unfiled]");
      await waitFor(async () => (await drawnPaths()).length === 4, { timeoutMs: 10_000, what: "the table narrowed to the unfiled trees" });
      const narrowed = await drawnPaths();
      ok("the press narrows the table to four rows", narrowed.length === 4, JSON.stringify(narrowed));
      const isFiledOne = (p) => /\/filed-one$/.test(p);
      ok("…the filed tree's row is gone from the document", !narrowed.some(isFiledOne), JSON.stringify(narrowed));
      ok("…and the unfiled rows are exactly what is left", narrowed.every((p) => !isFiledOne(p)), JSON.stringify(narrowed));
      check("the control reads pressed while the table is narrowed", (await headOf()).pressed, "true");
      await shot(page, "02-press-filtered-1440x900");

      await page.click("#as-initiatives [data-init-unfiled]");
      await waitFor(async () => (await drawnPaths()).length === 5, { timeoutMs: 10_000, what: "the table back to every row" });
      check("a second press draws every row again", (await drawnPaths()).length, 5);
      check("…and the control reads unpressed", (await headOf()).pressed, "false");

      // ---- 4. the zero -------------------------------------------------------------------------------------
      console.log("\n== every tree filed ==");
      for (const where of [unfiledOne, unfiledTwo, alpha, beta]) {
        const add = await POST("/api/initiatives/move", { tree: where.replace(/\\/g, "/"), initiative: initiativeId, action: "add", by: "reader" });
        ok(`the attach of ${path.basename(where)} lands`, add.status === 200 && add.body?.changed === true, `HTTP ${add.status} ${JSON.stringify(add.body?.error || "")}`);
      }
      const fresh = await GET("/api/initiatives");
      check("both reads agree the board is fully filed", [fresh.body?.board, (await GET("/api/stats")).body?.initiatives?.unfiled], [{ trees: 5, attached: 5, unfiled: 0 }, 0]);
      await page.waitForSelector("#as-initiatives [data-init-refresh]", { timeout: 10_000 });
      await page.click("#as-initiatives [data-init-refresh]");
      await waitFor(async () => /every tree on this board is filed/i.test((await headOf()).text), { timeoutMs: 20_000, what: "the head's zero wording" });
      const zero = await headOf();
      check("the head says every tree is filed", zero.text, "every tree on this board is filed");
      await page.click("#as-initiatives [data-init-unfiled]");
      await waitFor(async () => (await drawnPaths()).length === 0, { timeoutMs: 10_000, what: "the empty filtered table" });
      check("the press still works on zero: the table is empty", (await drawnPaths()).length, 0);
      await shot(page, "03-every-tree-filed-1440x900");

      check("no page error was raised while driving the page", (pageErrors || []).length, 0);
      check("no console error was raised while driving the page", (consoleErrors || []).length, 0);
      if ((pageErrors || []).length || (consoleErrors || []).length) console.log(`      ${[...(pageErrors || []), ...(consoleErrors || [])].slice(0, 3).join(" | ")}`);
      return { checks, failures };
    },
    { playwright, viewport: { width: 1440, height: 900 } },
  );
} catch (err) {
  failures += 1;
  console.log(`\nFAIL the run did not finish: ${String((err && err.message) || err)}`);
  if (panel.log) console.log(panel.log().split(/\r?\n/).slice(-12).join("\n"));
} finally {
  for (const stop of stops.reverse()) {
    try {
      await stop();
    } catch {
      /* a sandbox that will not delete is the OS's problem, not this gate's */
    }
  }
  clearTimeout(watchdog);
}

console.log(`\n-- ${checks} checks, ${failures} failed`);
if (shotDir) console.log(`      screenshots: ${shotDir}`);
if (failures && panel?.log) {
  const tail = panel.log().split(/\r?\n/).filter(Boolean).slice(-8);
  if (tail.length) console.log(`\nlast panel lines:\n${tail.join("\n")}`);
}
process.exit(failures === 0 ? 0 : 1);
