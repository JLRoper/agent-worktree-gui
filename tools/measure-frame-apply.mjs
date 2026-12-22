// What one full frame costs the page, per project, and what it actually replaces: one applySnapshot over a frame that
// changed nothing, one over a frame that moved ONE project, and the chip that fact is drawn on.
//
//   node tools/measure-frame-apply.mjs --base http://127.0.0.1:7391 --out <file.json> [--viewport 1440x900]
//                                      [--project <name>] [--rounds 2]
//
// WHY. Queue row 1398 measures a frame the board pays for and does not see: a closed board's full frame applied in
// 226 ms and replaced zero nodes, because every project's chip strip was refreshed for a frame that moved one project.
// The ledger (tools/measure-render-ledger.mjs) cannot answer this any more: a resync is a DELTA since row 1343, so its
// applySnapshot is the delta door and the full-frame door is never driven. This instrument drives the full frame
// through the page's own applySnapshot, with the frame the panel actually serves.
//
// WHAT IT DOES, IN ORDER, EACH ARM ON THE SAME PAGE AND THE SAME FRAME:
//
//   1. opens the board, opens every project through the app's own Expand all, and waits for it to settle;
//   2. takes the frame once (GET /api/state, the full document, no `delta` key) and keeps it in the page;
//   3. rebuilds the page with one renderAll() so the arms start from a board that has just been built - that is the
//      state a real page is in right after a reconnect or a structural change, and the worst case for the apply;
//   4. arm `unchanged`: applySnapshot over the frame as served, with a MutationObserver counting every node added or
//      removed and every attribute written, and per-project counters on the seams that paint a project;
//   5. arm `unchanged-again`: the same frame again;
//   6. arm `one-moved`: the same frame with ONE project's board summary given a live claim - a chip that is drawn in
//      the project's second head line - and the same counters, plus the chip's own text and title read before and
//      after, and a second project's chip markup read before and after;
//   7. arm `moved-again`: the moved frame applied a second time, which must paint nothing;
//   8. arm `with-jobs`: the frame WITH its job list, which is what a real full frame carries (the 80 cards are a
//      separate, non per-project cost; the arms above drop `jobs` so the per-project number is not the cards').
//
// WHAT THE NUMBERS ARE. `ms` is the inclusive time of one applySnapshot call, measured outside every wrapper.
// `painted` is the list of projects whose chip strip or rows were repainted by that call, recorded on refreshChips and
// renderProjectRows themselves, so it is the page's own answer to "what moved", not this tool's opinion.
// `nodes.added` / `nodes.removed` / `nodes.attrs` are the MutationObserver's count for that arm alone. Read-only: it
// writes nothing outside `--out` and is never loaded by the panel.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { openPage, withBrowser } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const BASE = String(opt("--base", "http://127.0.0.1:7391")).replace(/\/$/, "");
const OUT = opt("--out", "");
const ROUNDS = Math.max(1, Number(opt("--rounds", 2)) || 2);
const WANTED = opt("--project", "");
const VIEWPORT = (() => {
  const raw = String(opt("--viewport", "1440x900")).toLowerCase().split("x");
  return { width: Number(raw[0]), height: Number(raw[1]) };
})();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The page-side half, kept in one string so it is installed with page.evaluate and never leaks into the panel.
const PAGE = String.raw`
window.__fa = window.__fa || {};
window.FA = window.__fa;
const FA = window.__fa;

// One recorder per named seam. The first argument, where a seam takes one, is the project's name.
FA.install = () => {
  FA.orig = new Map();
  FA.rows = new Map();
  FA.wrap = (name) => {
    const fn = window[name];
    if (typeof fn !== "function" || fn.__faWrapped) return;
    FA.orig.set(name, fn);
    const rec = { name, calls: 0, ms: 0, maxMs: 0, args: [] };
    FA.rows.set(name, rec);
    const w = function (...a) {
      const s = performance.now();
      try {
        return fn.apply(this, a);
      } finally {
        const d = performance.now() - s;
        rec.calls += 1;
        rec.ms += d;
        if (d > rec.maxMs) rec.maxMs = d;
        if (typeof a[0] === "string") rec.args.push(a[0]);
      }
    };
    w.__faWrapped = true;
    window[name] = w;
  };
  for (const n of ["applySnapshot", "applySnapshotPanes", "paintProjectFromFrame", "projectFrameSig", "refreshChips",
                   "renderProjectRows", "refreshTopToggle", "paintRowChipPops", "fitColumns", "renderJobs",
                   "applyJobSnapshot", "reorderProjects", "renderAll"]) FA.wrap(n);
  FA.observer = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "attributes") { FA.attrs += 1; continue; }
      FA.added += m.addedNodes.length;
      FA.removed += m.removedNodes.length;
    }
  });
  return [...FA.rows.keys()];
};

// One arm: reset the counters, observe the document, run the apply, and answer what it cost and what it painted.
FA.arm = async (label, mutate) => {
  window.__fa.added = 0;
  window.__fa.removed = 0;
  window.__fa.attrs = 0;
  FA.observer.disconnect();
  FA.observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  for (const rec of FA.rows.values()) { rec.calls = 0; rec.ms = 0; rec.maxMs = 0; rec.args = []; }
  const frame = mutate ? mutate(JSON.parse(JSON.stringify(FA.frame))) : FA.frame;
  const s = performance.now();
  applySnapshot(frame);
  const ms = Math.round((performance.now() - s) * 10) / 10;
  // The observer's records are delivered on a microtask; read them in this same task so the arm's writes are all it has.
  const pending = FA.observer.takeRecords();
  FA.observer.disconnect();
  for (const m of pending) {
    if (m.type === "attributes") { FA.attrs += 1; continue; }
    FA.added += m.addedNodes.length;
    FA.removed += m.removedNodes.length;
  }
  const rows = [...FA.rows.values()]
    .filter((r) => r.calls)
    .map((r) => ({
      name: r.name,
      calls: r.calls,
      ms: Math.round(r.ms * 10) / 10,
      maxMs: Math.round(r.maxMs * 10) / 10,
      projects: [...new Set(r.args)].slice(0, 12),
      projectsCount: new Set(r.args).size,
    }))
    .sort((a, b) => b.ms - a.ms);
  return { label, ms, rowCount: document.querySelectorAll("tr.row[data-key]").length, nodes: { added: FA.added, removed: FA.removed, attrs: FA.attrs }, rows };
};

// One arm, with the frame read in the SAME call: a live board pushes row frames, and a frame fetched a second before
// an apply is a frame the page may already have moved past - the apply would then be repainting a change it is
// reverting, which is real work and not the arm this row measures.
FA.armFresh = async (label) => {
  const r = await fetch("/api/state");
  if (!r.ok) throw new Error("GET /api/state answered " + r.status);
  FA.frame = await r.json();
  // The job list is a separate, non per-project cost (renderJobs over every card); it is measured once, last.
  delete FA.frame.jobs;
  delete FA.frame.droppedJobs;
  return FA.arm(label, null);
};

// The one project this run moves: the first with a board chip the frame can give a live claim to, unless --project
// named one. A chip whose fact did not change is picked in the same answer so its markup can be compared untouched.
FA.pickProject = (wanted) => {
  const withChip = [];
  for (const [name, p] of state.projects) {
    if (!document.querySelector('[data-board-chip="' + CSS.escape(name) + '"]')) continue;
    if (!p || !p.board) continue;
    withChip.push(name);
  }
  if (!withChip.length) return null;
  const moved = wanted && withChip.includes(wanted) ? wanted : withChip.find((n) => state.projects.get(n).worktrees && state.projects.get(n).worktrees.length) || withChip[0];
  const other = withChip.find((n) => n !== moved) || null;
  const chip = (n) => document.querySelector('[data-board-chip="' + CSS.escape(n) + '"]');
  return {
    moved,
    other,
    movedBefore: { text: chip(moved).textContent, title: chip(moved).getAttribute("title") },
    otherBefore: other ? { html: chip(other).outerHTML, text: chip(other).textContent } : null,
  };
};

FA.chip = (name) => {
  const el = document.querySelector('[data-board-chip="' + CSS.escape(name) + '"]');
  return el ? { text: el.textContent, title: el.getAttribute("title"), html: el.outerHTML } : null;
};
`;

const result = { at: new Date().toISOString(), base: BASE, viewport: null, census: null, project: null, arms: [], errors: [] };

await withBrowser(
  async ({ page }) => {
    await openPage(page, BASE, { pathname: "/?perf=1", selector: "section.project[data-project]" });
    await sleep(3000);
    const asked = page.viewportSize();
    const seen = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    result.viewport = { asked, seen, agrees: Boolean(asked) && asked.width === seen.width && asked.height === seen.height };
    await page.evaluate(PAGE);

    await page.evaluate(() => setEverythingOpen(true));
    await sleep(6000);
    result.census = await page.evaluate(() => ({
      nodes: document.querySelectorAll("*").length,
      rowsInDom: document.querySelectorAll("tr.row[data-key]").length,
      projects: document.querySelectorAll("section.project[data-project]").length,
      rowsInState: state.rows ? state.rows.size : null,
    }));

    // The frame the panel serves right now, kept in the page: every arm applies the same document, so a live board
    // moving under the run cannot move the number.
    await page.evaluate(async () => {
      const r = await fetch("/api/state");
      if (!r.ok) throw new Error("GET /api/state answered " + r.status);
      window.__fa.frame = await r.json();
    });
    result.frame = await page.evaluate(() => {
      const f = window.__fa.frame;
      return {
        bytes: JSON.stringify(f).length,
        projects: (f.projects || []).length,
        worktrees: (f.projects || []).reduce((n, p) => n + ((p.worktrees || []).length), 0),
        jobs: (f.jobs || []).length,
        delta: Boolean(f.delta),
        seq: f.seq ?? null,
      };
    });
    // The arms below put ONE project's frame in front of the page. The job list is a separate, non per-project cost,
    // so it is dropped here and measured once, last, with the frame as served.
    await page.evaluate(() => {
      delete window.__fa.frame.jobs;
      delete window.__fa.frame.droppedJobs;
    });

    const installed = await page.evaluate(() => FA.install());
    result.seams = installed;

    const pick = await page.evaluate((w) => FA.pickProject(w), WANTED || null);
    result.project = pick;
    if (!pick) throw new Error("no project on this board draws a board chip: the arm needs one");

    // The page is rebuilt through the app's own renderAll, and the frame that follows is fetched AFTER it: a page
    // that has just rebuilt is then handed the next frame the panel serves, which is the sequence this row measures.
    result.arms.push(
      await page.evaluate(() => {
        const s = performance.now();
        renderAll();
        return { label: "renderAll", ms: Math.round((performance.now() - s) * 10) / 10 };
      }),
    );
    await page.evaluate(async () => {
      const r = await fetch("/api/state");
      if (!r.ok) throw new Error("GET /api/state answered " + r.status);
      window.__fa.frame = await r.json();
      delete window.__fa.frame.jobs;
      delete window.__fa.frame.droppedJobs;
    });
    await sleep(1500);

    for (let round = 1; round <= ROUNDS; round++) {
      result.arms.push(await page.evaluate(() => FA.armFresh("unchanged")));
      await sleep(400);
    }
    result.arms.push(
      await page.evaluate((name) => FA.arm("one-moved", (frame) => {
        const p = (frame.projects || []).find((x) => x.name === name);
        if (!p) throw new Error("the moved project left the frame");
        p.board = { ...(p.board || { total: 0, live: [], dead: 0 }) };
        p.board.live = [...(p.board.live || []), { pid: 424242, goal: "frame-apply probe: one claim that did not exist before" }];
        p.board.total = (Number(p.board.total) || 0) + 1;
        return frame;
      }), pick.moved),
    );
    await sleep(400);
    result.arms.push(await page.evaluate(() => FA.arm("moved-again", null)));

    // The chip proof: the moved project's chip reads the claim it was given, the untouched one's markup is identical.
    result.chip = await page.evaluate((p) => ({ moved: FA.chip(p.moved), other: p.other ? FA.chip(p.other) : null }), pick);

    // The frame as served, job cards and all: the whole cost of a full frame, for the page as a reader has it.
    result.arms.push(
      await page.evaluate(async () => {
        const r = await fetch("/api/state");
        window.__fa.frame = await r.json();
        return FA.arm("with-jobs", null);
      }),
    );
    await sleep(500);
  },
  { viewport: VIEWPORT },
);

mkdirSync(path.dirname(OUT || path.join(process.cwd(), "x.json")), { recursive: true });
if (OUT) writeFileSync(OUT, JSON.stringify(result, null, 1));

console.log(`frame-apply: ${result.base} viewport ${JSON.stringify(result.viewport && result.viewport.seen)} projects ${result.frame && result.frame.projects} worktrees ${result.frame && result.frame.worktrees} jobs ${result.frame && result.frame.jobs} bytes ${result.frame && result.frame.bytes} delta ${result.frame && result.frame.delta}`);
console.log(`census: ${JSON.stringify(result.census)}`);
console.log(`moved project: ${result.project && result.project.moved} | untouched: ${result.project && result.project.other}`);
for (const arm of result.arms) {
  if (!arm.rows) {
    console.log(`\n${arm.label}: ${arm.ms} ms`);
    continue;
  }
  const painted = (name) => {
    const r = arm.rows.find((x) => x.name === name);
    return r ? `${r.calls} call(s), ${r.projectsCount} project(s)` : "not called";
  };
  console.log(`\n${arm.label}: ${arm.ms} ms  nodes +${arm.nodes.added} -${arm.nodes.removed} attrs ${arm.nodes.attrs}  rows in dom ${arm.rowCount}`);
  console.log(`  refreshChips: ${painted("refreshChips")}   renderProjectRows: ${painted("renderProjectRows")}   paintProjectFromFrame: ${painted("paintProjectFromFrame")}`);
  for (const row of arm.rows.filter((x) => x.ms >= 0.4)) console.log(`  ${String(row.ms).padStart(8)} ms x${String(row.calls).padStart(4)} max ${String(row.maxMs).padStart(6)}  ${row.name}${row.projectsCount ? ` [${row.projects.slice(0, 4).join(", ")}${row.projectsCount > 4 ? ", ..." : ""}]` : ""}`);
}
if (result.chip) {
  const m = result.chip.moved;
  const o = result.chip.other;
  console.log(`\nthe moved chip now reads ${JSON.stringify(m && m.text)} (was ${JSON.stringify(result.project.movedBefore.text)})`);
  console.log(`the untouched chip ${o && result.project.otherBefore && o.html === result.project.otherBefore.html ? "is byte-identical" : "CHANGED"}`);
}
if (result.viewport && result.viewport.agrees === false) process.exitCode = 1;
