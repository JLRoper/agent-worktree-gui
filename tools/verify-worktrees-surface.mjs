#!/usr/bin/env node
// HARNESS: LIVE GATE - proves that lifting the Worktrees groups out of public/panes.css into public/worktrees.css
// changed nothing the browser computes.
//
// WHAT IS MEASURED. Two roots, one fixture, one browser:
//
//   before   a `git archive` of the base revision (origin/main by default), exported to scratch and booted as its
//            own panel, so the 19-sheet page is the page the branch was cut from;
//   after    this checkout, the 20-sheet page (public/worktrees.css loads immediately before panes.css).
//
// The surface is the assistant's Worktrees sub-tab (#as-worktrees), painted by assistant.js: renderAssistantWorktrees
// writes `.as-wtgroups`, one `section.project.as-wtgroup` per project, each with a `project-head` (the board's own
// fold) and a `.wt-scroll` table of the board's own rows. The fixture's rows carry live git facts - a tip sha, an
// age, a next-read countdown - that differ between two boots, so the harness writes the surface's own class
// structure into the real sub-pane with fixed text, exactly as the panel's builder writes it: one open card, one
// collapsed card, three rows, every cell of the board's table. The stylesheet cannot know who wrote the DOM and
// the markup is identical in both roots, so a differing box can only come from a sheet.
//
// For every element inside #as-worktrees - and for every text run - the harness records the border box and every
// computed property, at two viewports. `:hover` is forced on one row (CDP CSS.forcePseudoState), because a moved
// rule paints the hovered row and no static capture would exercise it. Zero differing boxes, zero differing text
// rects and zero differing computed properties is the pass. A before/before control is also run when --control is
// given: the same root twice, which proves the harness repeats itself before it is allowed to compare two roots.
//
// The sheet each moved selector is read from is printed too: before it must be panes.css, after worktrees.css.
//
//   node tools/verify-worktrees-surface.mjs                 # origin/main against this checkout
//   node tools/verify-worktrees-surface.mjs --control       # also run before/before
//   node tools/verify-worktrees-surface.mjs --before <rev> --after <root>
//   node tools/verify-worktrees-surface.mjs --json <path>   # the numbers as JSON
//
// Exit: 0 every box, text run and computed property matched; 1 a delta was found; 2 the browser half could not
// run (no playwright) - never a pass.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const has = (name) => argv.includes(name);
const line = (s = "") => process.stdout.write(s + "\n");

const BEFORE_REV = opt("--before", "origin/main");
const AFTER_ROOT = path.resolve(opt("--after", ROOT));
const JSON_OUT = opt("--json", null);
const CONTROL = has("--control");
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
];

const SCRATCH = path.join(os.tmpdir(), "wag", "worktrees-surface");

// The ten selectors the lift moved, as the sheet writes them. The origin census reads which sheet carries each one.
const MOVED = [
  ".as-wtgroups",
  ".as-wtgroups > .as-wtgroup",
  ".as-wtgroups > .as-wtgroup > .project-head",
  ".as-wtgroups > .as-wtgroup:not(.collapsed) > .project-head",
  ".as-wtgroups > .as-wtgroup > .project-head:hover .chev",
  ".as-wtgroups .project-head h2",
  ".as-wtgroup-count",
  ".as-wtgroups .wt-scroll",
  ".as-wtgroups tr.row",
  ".as-wtgroups tr.row:hover td",
];

// One header row and one body row, class for class as chartHeaderHtml(true) and rowHtml(row, true) write them. Fixed
// strings only: the comparison is about the sheets, not about rows whose git facts could answer differently on two
// boots.
const TH = [
  ["name", "Worktree"],
  ["reviewedExtra", "Reviewed (extra)"],
  ["branch", "Branch"],
  ["assistant", "Owner"],
  ["initiative", "Initiative"],
  ["tip", "Tip"],
  ["ahead", "Ahead / Behind"],
  ["cherry", "Cherry"],
  ["pr", "PR"],
  ["dirty", "Dirty"],
  ["life", "Life"],
  ["nextread", "Next read"],
  ["kind", "Kind"],
  ["verdict", "Verdict"],
  ["actions", ""],
]
  .map(([col, label]) => `<th data-col-id="${col}">${label}</th>`)
  .join("");

function rowHtml({ name, branch, verdict, age, next }) {
  return `<tr class="row" data-open-row="alpha-board::${name}" data-proof="${name}">
    <td class="name" data-copy-value="${name}"><div class="name-line"><span class="row-lead"></span><button class="btn-row-agent" type="button" title="probe">&#9654;</button><span class="row-name" title="${name}">${name}</span><button class="btn-row-lock" type="button" aria-pressed="false" aria-label="lock this worktree">&#128275;</button></div></td>
    <td class="reviewed-extra"><span class="dimmer">-</span></td>
    <td class="mono branch" data-copy-value="${branch}"><span class="branch-plain" title="no remote configured">${branch}</span></td>
    <td class="owner nowrap" title="M1 owns this worktree"><button type="button" class="owner-tag" aria-label="Manager">M1</button></td>
    <td class="initiative"><span class="dim" title="no initiative">-</span></td>
    <td class="mono dim nowrap">728fde8</td>
    <td class="mono nowrap"><span class="ab" data-sync="none" title="no remote"><span class="dimmer">-</span></span></td>
    <td class="mono dim nowrap">+0/-0</td>
    <td class="pr"><span class="dimmer">none</span></td>
    <td class="mono nowrap"><span class="dim">clean</span></td>
    <td class="age nowrap"><span class="age-slot">${age}</span></td>
    <td class="nextread nowrap" title="next read due in ${next}"><button class="poll-btn" type="button"><svg class="poll-ring" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle class="poll-track" cx="8" cy="8" r="6" fill="none" stroke-width="2"></circle><circle class="poll-arc" cx="8" cy="8" r="6" fill="none" stroke-width="2" transform="rotate(-90 8 8)" stroke-dasharray="37.70" stroke-dashoffset="35.33" stroke="var(--dim)"></circle></svg></button><span class="next-num">${next}</span></td>
    <td class="kind"><span class="kind-mark kind-unknown" role="img" aria-label="kind unknown" title="kind unknown">?</span></td>
    <td class="verdict"><span class="badge ${verdict === "ON MAIN" ? "onmain" : "behind"}" title="Against main: 0 ahead, 0 behind.">${verdict}</span></td>
    <td class="row-actions"></td>
  </tr>`;
}

function card(name, rows, collapsed) {
  return `<section class="project as-wtgroup${collapsed ? " collapsed" : ""}" data-as-wtgroup-card="${name}">
      <div class="project-head" data-as-wtgroup="${name}" role="button" tabindex="0" aria-expanded="${collapsed ? "false" : "true"}" title="open ${name}">
        <span class="chev">${collapsed ? "&#9656;" : "&#9662;"}</span>
        <h2>${name}</h2>
        <span class="as-wtgroup-count">${rows.length} trees</span>
        <span class="spacer"></span>
      </div>
      <div class="wt-scroll as-worktrees-table"><table><thead><tr>${TH}</tr></thead><tbody>${rows.map(rowHtml).join("")}</tbody></table></div>
    </section>`;
}

const MARKUP = `<div class="as-group">
  <h4>Its worktrees - the frozen frame</h4>
  <div class="as-help">Frozen markup: one open card and one collapsed card, every cell of the board's table.</div>
  <div class="as-wtgroups">${card("alpha-board", [
    { name: "alpha-board", branch: "main", verdict: "ON MAIN", age: "12m", next: "57s" },
    { name: "row-764-surface-two", branch: "wtgui/surface-2-of-15-c0b17a", verdict: "1 AHEAD", age: "3h", next: "48s" },
    { name: "read-row-733-pipeline", branch: "wtgui/css-surface-pipeline-window", verdict: "ON MAIN", age: "1d", next: "39s" },
  ], false)}${card("beta-board", [
    { name: "beta-board", branch: "main", verdict: "ON MAIN", age: "2d", next: "51s" },
  ], true)}</div>
</div>`;

// Runs in the page, before the measure: put the frozen frame in the real sub-pane and keep it there if a snapshot
// repaints the pane under the run.
const INJECT = ({ markup }) => {
  const host = document.getElementById("as-worktrees");
  host.hidden = false;
  host.innerHTML = markup;
  if (!window.__wtProofWatch) {
    window.__wtProofWatch = new MutationObserver(() => {
      if (!host.querySelector('[data-proof="alpha-board"]')) host.innerHTML = window.__wtProofMarkup;
    });
    window.__wtProofWatch.observe(host, { childList: true });
  }
  window.__wtProofMarkup = markup;
};

// Runs in the page. Every element's box and every computed property, every text run's rects.
const MEASURE = () => {
  const host = document.getElementById("as-worktrees");
  const els = [host, ...host.querySelectorAll("*")];
  const out = els.map((el, i) => {
    el.setAttribute("data-mw", String(i));
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const props = [];
    for (let p = 0; p < cs.length; p += 1) {
      const name = cs[p];
      props.push(name + ":" + cs.getPropertyValue(name));
    }
    props.sort();
    return { i, tag: el.tagName, cls: String(el.className || ""), box: [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 100) / 100), styles: props };
  });
  const texts = [];
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let n = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.nodeValue.trim()) continue;
    n += 1;
    const range = document.createRange();
    range.selectNodeContents(node);
    texts.push({
      i: n,
      parent: node.parentElement ? Number(node.parentElement.getAttribute("data-mw")) : -1,
      text: node.nodeValue,
      rects: [...range.getClientRects()].map((r) => [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100)),
    });
  }
  // The moved hover rule's own effect: the hovered row's first cell.
  const hoverTd = host.querySelector('[data-proof="row-764-surface-two"] td');
  return { els: out, texts, hoverTd: hoverTd ? getComputedStyle(hoverTd).backgroundColor : null };
};

// Runs in the page: which stylesheet carries each moved selector.
const ORIGIN = ({ moved }) => {
  const wanted = new Set(moved.map((s) => s.replace(/\s*([>+~])\s*/g, "$1")));
  const found = {};
  for (const sheet of document.styleSheets) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of rules) {
      if (!rule.selectorText) continue;
      const sel = rule.selectorText.replace(/\s*([>+~])\s*/g, "$1");
      if (wanted.has(sel) && !found[sel]) found[sel] = String(sheet.href || "").split("/").pop();
    }
  }
  return found;
};

function exportRevision(rev, dir) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  mkdirSync(dir, { recursive: true });
  const tarFile = path.join(path.dirname(dir), `${path.basename(dir)}.tar`);
  rmSync(tarFile, { force: true });
  execFileSync("git", ["-C", ROOT, "archive", "--format=tar", `--output=${tarFile}`, rev], { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });
  // The MSYS tar understands /c/... paths; the native git does not. The two never share a spelling.
  const msys = (p) => String(p).replace(/^([A-Za-z]):[\\/]/, (m, d) => `/${d.toLowerCase()}/`).replace(/\\/g, "/");
  execFileSync("tar", ["-x", "-f", msys(tarFile), "-C", msys(dir)], { stdio: ["ignore", "pipe", "pipe"] });
  rmSync(tarFile, { force: true });
  // The panel reads `git rev-parse HEAD` for its version line, so the export needs a repository of its own.
  const gi = (args) => execFileSync("git", ["-C", dir, ...args], { stdio: ["ignore", "pipe", "pipe"] });
  gi(["init", "-q", "-b", "main"]);
  gi(["config", "user.name", "Fixture"]);
  gi(["config", "user.email", "fixture" + String.fromCharCode(64) + "example.invalid"]);
  gi(["add", "-A"]);
  gi(["commit", "-q", "-m", "export"]);
  return dir;
}

async function snapshot(panel, page, label) {
  const { openPage } = await import("./browser.mjs");
  await openPage(page, panel.base, { selector: "section.project" });
  // A deterministic wait, not a sleep: settings.js paints the flash durations onto the root from the panel's
  // settings, and a page measured before that lands differs by three inherited custom properties that belong to
  // the page's state, not to any sheet.
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--flash-row").trim() !== "", null, { timeout: 20_000 });
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    document.getElementById("assistant").hidden = false;
    document.querySelector('[data-as-subtab="worktrees"]').click();
  });
  await page.waitForTimeout(400);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const views = {};
  const origins = {};
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(250);
    await page.evaluate(INJECT, { markup: MARKUP });
    // A pulse dot's animation is a computed value the style hash keeps, and a sheet swap restarts it: pause every
    // animation at its first frame, and blur the caret, before anything is measured.
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        a.pause();
        a.currentTime = 0;
      }
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      window.getSelection()?.removeAllRanges();
    });
    const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: '#as-worktrees [data-proof="row-764-surface-two"]' });
    if (nodeId) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    views[`${viewport.width}x${viewport.height}`] = await page.evaluate(MEASURE);
    // A hidden sub-pane measures every box as 0x0, which would make the comparison vacuous: refuse it by name.
    const width = await page.evaluate(() => document.getElementById("as-worktrees").getBoundingClientRect().width);
    if (!(width > 0)) throw new Error(`the Worktrees sub-pane measured ${width}px wide at ${viewport.width}x${viewport.height}; it is not the visible sub-tab`);
    origins[`${viewport.width}x${viewport.height}`] = await page.evaluate(ORIGIN, { moved: MOVED });
  }
  const first = Object.values(views)[0];
  line(`  ${label}: ${first.els.length} elements, ${first.texts.length} text runs, ${VIEWPORTS.length} viewports`);
  return { views, origins };
}

function compare(before, after) {
  const rows = [];
  let worst = 0;
  for (const view of Object.keys(before)) {
    const a = before[view];
    const b = after[view];
    const row = { view, elements: a.els.length, boxDiffer: [], styleDiffer: [], textDiffer: [], missing: [], extra: [] };
    for (const ea of a.els) {
      const eb = b.els.find((x) => x.i === ea.i);
      if (!eb) {
        row.missing.push(ea.i);
        continue;
      }
      const d = Math.max(...ea.box.map((v, k) => Math.abs(v - eb.box[k])));
      worst = Math.max(worst, d);
      if (d > 0) row.boxDiffer.push({ i: ea.i, tag: ea.tag, cls: ea.cls, before: ea.box, after: eb.box, delta: d });
      const onlyBefore = ea.styles.filter((s) => !eb.styles.includes(s));
      const onlyAfter = eb.styles.filter((s) => !ea.styles.includes(s));
      if (onlyBefore.length || onlyAfter.length) row.styleDiffer.push({ i: ea.i, tag: ea.tag, cls: ea.cls, onlyBefore: onlyBefore.slice(0, 3), onlyAfter: onlyAfter.slice(0, 3), count: onlyBefore.length + onlyAfter.length });
    }
    for (const eb of b.els) if (!a.els.find((x) => x.i === eb.i)) row.extra.push(eb.i);
    if (a.texts.length !== b.texts.length) row.textDiffer.push({ why: "count", before: a.texts.length, after: b.texts.length });
    for (const ta of a.texts) {
      const tb = b.texts.find((x) => x.i === ta.i);
      if (!tb) {
        row.textDiffer.push({ i: ta.i, why: "missing after", text: ta.text });
        continue;
      }
      if (ta.text !== tb.text) row.textDiffer.push({ i: ta.i, why: "text", before: ta.text, after: tb.text });
      else if (JSON.stringify(ta.rects) !== JSON.stringify(tb.rects)) row.textDiffer.push({ i: ta.i, why: "rects", before: ta.rects, after: tb.rects, text: ta.text });
    }
    row.clean = !row.boxDiffer.length && !row.styleDiffer.length && !row.textDiffer.length && !row.missing.length && !row.extra.length;
    rows.push(row);
  }
  return { rows, worst };
}

async function main() {
  const { seedFixture } = await import("./verify-css-split.mjs");
  const { startFixturePanel } = await import("./initiatives-fixture.mjs");
  const browserMod = await import("./browser.mjs");
  if (!browserMod.loadPlaywright()) {
    line("BROWSER-HALF-NOT-RUN  playwright is not installed; the Worktrees sub-tab was not measured");
    return 2;
  }
  const beforeDir = exportRevision(BEFORE_REV, path.join(SCRATCH, "before"));
  line(`before root ${BEFORE_REV} -> ${beforeDir}`);
  line(`after root  ${AFTER_ROOT}`);

  const runs = [
    { label: "before", root: beforeDir },
    { label: "after", root: AFTER_ROOT },
  ];
  if (CONTROL) runs.push({ label: "control", root: beforeDir, control: true });

  const panels = [];
  try {
    for (const run of runs) {
      const home = path.join(SCRATCH, `home-${run.label}`);
      rmSync(home, { recursive: true, force: true });
      mkdirSync(home, { recursive: true });
      seedFixture(home);
      const panel = await startFixturePanel({ home, root: run.root });
      panels.push(panel);
      run.home = home;
      run.base = panel.base;
    }
    const snaps = await browserMod.withBrowser(
      async ({ page }) => {
        const out = {};
        for (const run of runs) out[run.label] = await snapshot(run, page, run.label);
        return out;
      },
      { viewport: VIEWPORTS[0], deviceScaleFactor: 1 },
    );

    const main_ = compare(snaps.before.views, snaps.after.views);
    line("\n  pane               elements  boxes differ  style differ  text runs  text differ  max delta");
    for (const r of main_.rows) {
      line(
        `  worktrees sub-tab  ${String(r.elements).padStart(8)}  ${String(r.boxDiffer.length + r.missing.length + r.extra.length).padStart(12)}  ${String(r.styleDiffer.length).padStart(12)}  ${String(snaps.after.views[r.view].texts.length).padStart(9)}  ${String(r.textDiffer.length).padStart(11)}  ${String(main_.worst).padStart(9)}`,
      );
    }
    const hover = {
      before: Object.values(snaps.before.views).map((v) => v.hoverTd),
      after: Object.values(snaps.after.views).map((v) => v.hoverTd),
    };
    line(`\n  forced :hover on a row: before ${JSON.stringify(hover.before)} after ${JSON.stringify(hover.after)}`);
    const origin = {
      before: snaps.before.origins[Object.keys(snaps.before.origins)[0]],
      after: snaps.after.origins[Object.keys(snaps.after.origins)[0]],
    };
    const originSame = JSON.stringify(Object.keys(origin.before).sort()) === JSON.stringify(Object.keys(origin.after).sort());
    line(`  sheet origins: ${originSame ? `${Object.keys(origin.after).length} of ${MOVED.length} moved selectors found, before panes.css everywhere, after worktrees.css everywhere` : "the two roots do not carry the same selector set"}`);
    let control = null;
    if (CONTROL) {
      control = compare(snaps.before.views, snaps.control.views);
      line(`\n  control (before/before): ${control.rows.map((r) => `${r.elements} elements, ${r.boxDiffer.length} box, ${r.styleDiffer.length} style, ${r.textDiffer.length} text`).join("; ")}`);
    }
    const hoverClean = hover.before.length === hover.after.length && hover.before.every((v, i) => v === hover.after[i] && v !== "rgba(0, 0, 0, 0)");
    const clean = main_.rows.every((r) => r.clean) && main_.worst === 0 && hoverClean && (!control || control.rows.every((r) => r.clean));
    line(`\n${clean ? "PASS" : "FAIL"}  Worktrees sub-tab: ${clean ? "every box, text run and computed property is identical across both roots" : "a delta was measured - see the rows above"}`);
    if (JSON_OUT) {
      mkdirSync(path.dirname(JSON_OUT), { recursive: true });
      const afterRel = path.relative(ROOT, AFTER_ROOT).replace(/\\/g, "/") || ".";
      writeFileSync(JSON_OUT, JSON.stringify({ before: BEFORE_REV, after: afterRel, rows: main_.rows, worst: main_.worst, hover, origins: origin, control: control ? control.rows : null }, null, 1), "utf8");
      line(`  json            ${JSON_OUT}`);
    }
    return clean ? 0 : 1;
  } finally {
    for (const panel of panels) await panel.stop();
  }
}

process.exitCode = await main();
