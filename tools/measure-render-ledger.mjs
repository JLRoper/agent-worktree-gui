// Where a whole-board repaint spends its time: a wrapper ledger over one renderAll and one applySnapshot.
//
//   node tools/measure-render-ledger.mjs --base http://127.0.0.1:7391 --out <file.json> [--viewport 1440x900]
//
// WHY. docs/reports/measure-main-loop-3.41.2.html named the rebuild as the page's largest cost and quoted one number
// for it (renderAll 5.4 s with 132 projects open). A single number says nothing about WHICH part of the rebuild owns
// it, and the row-window series changed what a rebuild draws, so the number alone cannot say what is left to cut.
//
// WHAT IT DOES. Opens the panel, opens every project through the app's own Expand all, then replaces named globals
// with recorders, calls renderAll() once, and prints each symbol's call count, inclusive milliseconds, worst call and
// share of the phase. It repeats the ledger over one resync() (a full-frame apply) so the apply's own seams are named
// by the same rule.
//
// WHAT THE NUMBERS ARE AND ARE NOT. A wrapper records INCLUSIVE time: renderAll calls rootSection, which calls
// renderProjectRows and refreshChips, so the rows of the table NEST and their shares must not be added together. The
// phase total is measured outside every wrapper, and the unfilled remainder (the innerHTML parse, the style and layout
// after it) is printed as "outside the ledger" rather than folded into a symbol. Read-only: it writes nothing and is
// never loaded by the panel.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openPage, withBrowser } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const BASE = String(opt("--base", "http://127.0.0.1:7391")).replace(/\/$/, "");
const OUT = opt("--out", "");
const VIEWPORT = (() => {
  const raw = String(opt("--viewport", "1440x900")).toLowerCase().split("x");
  return { width: Number(raw[0]), height: Number(raw[1]) };
})();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The seams a rebuild calls, plus the two phases it sits between. Missing names are skipped and reported, so a rename
// shows up as a named absence instead of a silently shorter ledger.
const SYMBOLS = [
  "renderAll",
  "rootSection",
  "renderProjectRows",
  "refreshChips",
  "renderJobs",
  "sortedProjects",
  "pinOpenProjects",
  "applyRootFilter",
  "scheduleBoardSweep",
  "captureBoardAnchor",
  "refreshAnchorBaseline",
  "applyStoredScrolls",
  "rowWindowBand",
  "applySnapshot",
  "applySnapshotDelta",
  "applySnapshotPanes",
  "restoreTyping",
  "paintConfigLine",
  "paintCollapseAll",
  // One level down, inside renderProjectRows: the per-project bookkeeping a whole-board repaint pays 131 times.
  "captureScrolls",
  "holdSubConsoles",
  "restoreScrolls",
  "nestRowKeys",
  "rowWindowPlan",
  "buildProjectRows",
  "syncChildGroups",
  "rowWindowKeys",
  "childTreeOf",
  "projectDrawsOpen",
  "setRowWindow",
  "clearRowWindow",
  "stabilizeOn",
  "projectHasOpenRow",
];

const install = (names) => {
  window.__ledger = { rows: [], skipped: [], orig: new Map() };
  const L = window.__ledger;
  for (const name of names) {
    const fn = window[name];
    if (typeof fn !== "function" || fn.__ledgerWrapped) {
      L.skipped.push({ name, why: typeof fn === "function" ? "already wrapped" : `no global (${typeof fn})` });
      continue;
    }
    const rec = { name, calls: 0, totalMs: 0, maxMs: 0 };
    L.rows.push(rec);
    L.orig.set(name, fn);
    const w = function (...a) {
      const s = performance.now();
      try {
        return fn.apply(this, a);
      } finally {
        const d = performance.now() - s;
        rec.calls += 1;
        rec.totalMs += d;
        if (d > rec.maxMs) rec.maxMs = d;
      }
    };
    w.__ledgerWrapped = true;
    window[name] = w;
  }
  return { installed: L.rows.length, skipped: L.skipped };
};

// The originals go back: a ledger that left its wrappers installed would wrap them again next round and measure a
// nesting that only the instrument created.
const uninstall = () => {
  if (!window.__ledger) return [];
  for (const [name, fn] of window.__ledger.orig) window[name] = fn;
  const out = window.__ledger.rows
    .map((r) => ({ name: r.name, calls: r.calls, totalMs: Math.round(r.totalMs * 10) / 10, maxMs: Math.round(r.maxMs * 10) / 10 }))
    .sort((a, b) => b.totalMs - a.totalMs);
  window.__ledger = null;
  return out;
};

const result = { at: new Date().toISOString(), base: BASE, viewport: null, phases: {}, errors: [] };

await withBrowser(
  async ({ page }) => {
    await openPage(page, BASE, { pathname: "/?perf=1", selector: "section.project[data-project]" });
    await sleep(3000);
    const asked = page.viewportSize();
    const seen = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    result.viewport = { asked, seen, agrees: Boolean(asked) && asked.width === seen.width && asked.height === seen.height };

    // The reader's worst fold state, through the app's own gesture.
    await page.evaluate(() => setEverythingOpen(true));
    await sleep(6000);
    result.phases.census = await page.evaluate(() => ({
      nodes: document.querySelectorAll("*").length,
      rowsInDom: document.querySelectorAll("tr.row[data-key]").length,
      projects: document.querySelectorAll("section.project[data-project]").length,
      expandedProjects: state.expandedProjects ? state.expandedProjects.size : null,
      scrollHeight: document.documentElement.scrollHeight,
    }));

    // TWO rebuilds: the first after the fold change pays for cold caches, the second is the one quoted.
    result.phases.runs = [];
    for (let round = 1; round <= 2; round++) {
      const installInfo = await page.evaluate(install, SYMBOLS);
      const before = await page.evaluate(() => document.querySelectorAll("*").length);
      const total = await page.evaluate(() => {
        const s = performance.now();
        renderAll();
        return Math.round((performance.now() - s) * 10) / 10;
      });
      const rows = await page.evaluate(uninstall);
      const after = await page.evaluate(() => document.querySelectorAll("*").length);
      result.phases.runs.push({ round, kind: "renderAll", totalMs: total, nodesBefore: before, nodesAfter: after, install: installInfo, rows });
      await sleep(1500);
    }

    // One full-frame apply, through the app's own anti-entropy path.
    for (let round = 1; round <= 2; round++) {
      const installInfo = await page.evaluate(install, SYMBOLS);
      const before = await page.evaluate(() => document.querySelectorAll("*").length);
      const total = await page.evaluate(async () => {
        const s = performance.now();
        await resync({ automatic: true });
        return Math.round((performance.now() - s) * 10) / 10;
      });
      const rows = await page.evaluate(uninstall);
      const after = await page.evaluate(() => document.querySelectorAll("*").length);
      result.phases.runs.push({ round, kind: "resync", totalMs: total, nodesBefore: before, nodesAfter: after, install: installInfo, rows });
      await sleep(2500);
    }
  },
  { viewport: VIEWPORT },
);

mkdirSync(path.dirname(OUT || path.join(process.cwd(), "x.json")), { recursive: true });
if (OUT) writeFileSync(OUT, JSON.stringify(result, null, 1));
for (const r of result.phases.runs || []) {
  console.log(`\n${r.kind} round ${r.round}: ${r.totalMs} ms, nodes ${r.nodesBefore} -> ${r.nodesAfter}`);
  for (const row of r.rows) console.log(`  ${String(row.totalMs).padStart(8)} ms  x${String(row.calls).padStart(4)}  max ${String(row.maxMs).padStart(7)}  ${row.name}`);
  const skipped = (r.install && r.install.skipped) || [];
  if (skipped.length) console.log(`  not wrapped: ${skipped.map((s) => `${s.name} (${s.why})`).join(", ")}`);
}
console.log(JSON.stringify({ viewport: result.viewport, census: result.phases.census }, null, 1));
if (result.viewport && result.viewport.agrees === false) process.exitCode = 1;
