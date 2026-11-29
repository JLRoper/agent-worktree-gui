#!/usr/bin/env node
// HARNESS: LIVE GATE - proves that lifting the pipeline window's rules out of public/pipeline.css into
// public/pipeline-window.css changed nothing the browser computes.
//
// WHAT IS MEASURED. Two roots, one fixture, one browser:
//
//   before   a `git archive` of the base revision (origin/main by default), exported to scratch and booted as its
//            own panel, so the 18-sheet page is the page the branch was cut from;
//   after    this checkout, the 19-sheet page (public/pipeline-window.css loads immediately before pipeline.css).
//
// The pipeline window's frame is in public/index.html (#pipew, #pipew-card) and its body is written by
// assistant.js: pipelineWindowHtml, pipeWindowStageRow and pipeWindowAssignHtml. The fixture board carries no
// pipeline-assigned task, so the harness writes the window's own class structure into the real card with fixed
// text - every class those three builders emit, including the before/after/unplaced/current stage rows, the two
// note shapes and the assign form. The surface is CSS: the stylesheet cannot know who wrote the DOM, and the
// markup is identical in both roots, so a differing box can only come from a sheet.
//
// For every element inside #pipew - and for every text run - the harness records the border box and every
// computed property, at two viewports, and compares the two roots element by element. Zero differing boxes,
// zero differing text rects and zero differing computed properties is the pass. A before/before control is also
// run when --control is given: the same root twice, which proves the harness repeats itself before it is
// allowed to compare two different roots.
//
//   node tools/verify-pipeline-window-surface.mjs                 # origin/main against this checkout
//   node tools/verify-pipeline-window-surface.mjs --control       # also run before/before
//   node tools/verify-pipeline-window-surface.mjs --before <rev> --after <root>
//   node tools/verify-pipeline-window-surface.mjs --json <path>   # the numbers as JSON
//
// Exit: 0 every box, text run and computed property matched; 1 a delta was found; 2 the browser half could not
// run (no playwright) - never a pass.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const SCRATCH = path.join(os.tmpdir(), "wag", "surface-lift");

// The window's own markup, class for class as the three builders write it. Fixed strings only: the comparison is
// about the sheets, not about a fixture that could answer differently on two boots.
const MARKUP = `<div class="pipew-bar"><span class="pipew-kicker">pipeline window</span><b class="pipew-title" id="pipew-title">3 of 5 - cut one surface</b><span class="pipew-sub mono">stage 3 of 5 - the lift</span><span class="spacer"></span><button type="button" class="pipew-close" aria-label="close">x</button></div>
<div class="pipew-body">
  <div class="pipew-meta"><span class="pipew-pipe">Module separation <code>ms-1</code></span><span class="pipew-sub mono">stage 3 of 5 <code>s3</code></span><span class="pipew-since">began 2026-11-29 10:00</span><span class="pipew-sub">in this stage 12m 4s</span><span class="pipew-sub">on this row 1h 19m 44s</span></div>
  <div class="pipew-prev">ended the stage before - <b>the gate</b> on pr.json</div>
  <div class="pipew-note">note <b>bold</b></div>
  <div class="pipew-note is-bad"><b>no pipeline can be chosen</b> - the bundle holds none</div>
  <div class="pipew-note mono">mono note</div>
  <ol class="pipew-stages">
    <li class="pipew-stage is-before"><span class="pipew-n mono">1</span><span class="pipew-name">first stage</span><span class="pipew-pos mono">1 of 5</span><span class="pipew-phase">done</span><span class="pipew-artifact">a - b - c - d</span><span class="pipew-gate"><b>gate one</b></span></li>
    <li class="pipew-stage is-current"><span class="pipew-n mono">3</span><span class="pipew-name">the lift</span><span class="pipew-pos mono">3 of 5</span><span class="pipew-phase">current</span><span class="pipew-visit mono">visit 2 - run x</span><span class="pipew-decision">last decision - none</span><span class="pipew-live">in this stage <b>12m</b> since <span class="pipew-since">10:00</span> <span class="pipew-warn">(ahead)</span></span><span class="pipew-artifact">a - b - c - d</span><span class="pipew-gate"><b>gate</b></span></li>
    <li class="pipew-stage is-after"><span class="pipew-n mono">4</span><span class="pipew-name">after</span><span class="pipew-pos mono">4 of 5</span><span class="pipew-phase">queued</span><span class="pipew-artifact">e - f - g - h</span></li>
    <li class="pipew-stage is-unplaced"><span class="pipew-n mono">5</span><span class="pipew-name">unplaced</span><span class="pipew-pos mono">5 of 5</span><span class="pipew-phase">unplaced</span><span class="pipew-artifact">i - j - k - l</span></li>
  </ol>
  <div class="pipew-assign" data-pipew-mode="pipeline"><div class="pipew-assign-head"><b>move this task to another stage</b> - the choice is stored on the task</div>
    <div class="pipew-note">this record cannot be read by the bundle</div>
    <div class="pipew-form"><label>pipeline <select><option>one (p1)</option></select></label><label>starting stage <select><option>3. the lift</option></select></label><button type="button" class="primary">move it to this stage</button><button type="button" class="pipew-clear">clear</button><span class="pipew-assign-note">ready</span></div>
  </div>
</div>`;

// Runs in the page.
const MEASURE = ({ markup }) => {
  const host = document.getElementById("pipew");
  const card = document.getElementById("pipew-card");
  card.innerHTML = markup;
  host.hidden = false;
  document.body.classList.add("pipew-open");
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
  return { els: out, texts };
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
  await page.waitForTimeout(1500);
  const views = {};
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(250);
    views[`${viewport.width}x${viewport.height}`] = await page.evaluate(MEASURE, { markup: MARKUP });
  }
  line(`  ${label}: ${Object.values(views)[0].els.length} elements, ${Object.values(views)[0].texts.length} text runs, ${VIEWPORTS.length} viewports`);
  return views;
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
    line("BROWSER-HALF-NOT-RUN  playwright is not installed; the window was not measured");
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

    const main_ = compare(snaps.before, snaps.after);
    line("\n  pane              elements  boxes differ  style differ  text runs  text differ  max delta");
    for (const r of main_.rows) {
      line(
        `  pipeline window   ${String(r.elements).padStart(8)}  ${String(r.boxDiffer.length + r.missing.length + r.extra.length).padStart(12)}  ${String(r.styleDiffer.length).padStart(12)}  ${String(r.elements ? snaps.after[r.view].texts.length : 0).padStart(9)}  ${String(r.textDiffer.length).padStart(11)}  ${String(main_.worst).padStart(9)}`,
      );
    }
    let control = null;
    if (CONTROL) {
      control = compare(snaps.before, snaps.control);
      line(`\n  control (before/before): ${control.rows.map((r) => `${r.elements} elements, ${r.boxDiffer.length} box, ${r.styleDiffer.length} style, ${r.textDiffer.length} text`).join("; ")}`);
    }
    const clean = main_.rows.every((r) => r.clean) && main_.worst === 0 && (!control || control.rows.every((r) => r.clean));
    line(`\n${clean ? "PASS" : "FAIL"}  pipeline window: ${clean ? "every box, text run and computed property is identical across both roots" : "a delta was measured - see the rows above"}`);
    if (JSON_OUT) {
      mkdirSync(path.dirname(JSON_OUT), { recursive: true });
      const afterRel = path.relative(ROOT, AFTER_ROOT).replace(/\\/g, "/") || ".";
      writeFileSync(JSON_OUT, JSON.stringify({ before: BEFORE_REV, after: afterRel, rows: main_.rows, worst: main_.worst, control: control ? control.rows : null }, null, 1), "utf8");
      line(`  json            ${JSON_OUT}`);
    }
    return clean ? 0 : 1;
  } finally {
    for (const panel of panels) await panel.stop();
  }
}

process.exitCode = await main();
