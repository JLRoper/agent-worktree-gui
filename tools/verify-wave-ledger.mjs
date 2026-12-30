#!/usr/bin/env node
// THE INITIATIVE CARD'S LEDGER, MEASURED IN THE DOM AND IN RENDERED PIXELS (row 1386).
//
//   node tools/verify-wave-ledger.mjs [--shots <dir>] [--json <file>] [--home <dir>]
//
// WHAT THIS GATE PROVES, and why each half is a measurement rather than a look. The strip beside an initiative
// title is now ONE HORIZONTAL BAR PER WAVE (public/core/initiative-fold.js `waveLedger`, drawn by
// public/assistant.js, styled in public/initiatives.css). Its five rules each have a wrong answer that still
// looks right in a screenshot, so each one is read off the rendered page:
//
//   1. EVERY BAR IS 58PX AT EVERY WAVE SIZE (row 1509). The block's own box is measured, and every bar inside it
//      is measured too: a ten-card wave, a single-card wave and an empty one all draw the same length, and the
//      drawn run is read back out of the screenshot so it is the picture and not only the rect. The counts live
//      inside the bar, in segments that share the 58px in proportion to that wave's own cards.
//   2. HEIGHT TRACKS THE COUNT AND NEVER GROWS PAST 64PX: a three-wave card draws 8px bars in a 24px block, nine
//      waves 7.11px bars in 64px, thirteen 4.92px, thirty 2.13px - each row height measured, and the block's
//      height compared across the counts. The last assertion is the row's: thirteen and thirty waves are the SAME
//      block height, so the card cannot grow as waves are added.
//   3. THE ROWS ARE FLUSH: the gap between consecutive bars is 0, and the separator is the 1px inset line, read
//      from the computed box-shadow rather than from the text of the sheet.
//   4. A PARKED SEGMENT IS THE FULL ROW - measured at the 8px row and at the 30-wave 2.13px row - and then read
//      back OUT OF THE SCREENSHOT: the orange run down a parked row is the row's own pixels but for the 1px
//      separator at its top edge, so it is the drawn shape and not a computed style that happened to say 100%.
//      The half height row 1509 drew was DROPPED on 2026-12-30: the reader's test was that it earns its place only
//      if a full-height amber exists beside it, another half-height band exists, or amber means something other
//      than parked - and none of the three is true (the amber is `.is-parked` alone, and no other state draws a
//      band). A channel that says nothing its hue does not say is a second reading of one fact, so the band and
//      its hue are now one.
//   5. THE RUNNING SEGMENT CARRIES A 1PX LIGHTER OUTLINE, read from its computed box-shadow and from the pixels
//      at its top edge.
//
// AND THE COST. The counts come from `init.waves[].members`, the snapshot the expanded card's wave lane is folded
// from, so the header adds nothing to the read. What it adds to a PAINT is one call per card: this gate times the
// memoised path (the one a repaint walks) and the uncached path on the same payload, and prints both. The row's
// line is "above about a millisecond, cache the counts" - so the number that matters is the memoised one.
//
// THE FIXTURE is tools/initiatives-fixture.mjs (its own home, its own port, three projects with real git
// worktrees) plus three initiatives: the short one at three waves, the reader's thirteen-wave one with its own
// card counts, and a synthetic thirty-wave one whose last wave parks a card. The parked row is in all three, so
// the 8px full-height bar and the 2.13px one are the same drawing at two scales.
//
// Exit: 0 every check passed; 1 a check failed; 2 Playwright is not installed (BROWSER-NOT-RUN, never a pass).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { buildFixture, startFixturePanel, waitForFixtureRows } from "./initiatives-fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const HOME = path.resolve(opt("--home", path.join(os.tmpdir(), "wag", "wave-ledger")));
const SHOTS = path.resolve(opt("--shots", path.join(HOME, "shots")));
const JSON_OUT = opt("--json", null);

const ago = (ms) => new Date(Date.now() - ms).toISOString();
const hours = (n) => n * 3_600_000;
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
const note = (s) => console.log(`      ${s}`);

// ---- the fixture's three ledgers ------------------------------------------------------------------------------------
// THE READER'S THIRTEEN-WAVE INITIATIVE, card for card, from wave-stack-per-wave-2026-12-22.html: the counts are the
// mock's own, so the screenshot and the report cannot disagree about what the fixture holds.
const LIVE = [
  [3, 0, 0, 0], [2, 0, 1, 0], [4, 0, 0, 0], [2, 0, 1, 0], [3, 0, 1, 0],
  [3, 0, 0, 0], [2, 1, 0, 0], [4, 0, 0, 0], [3, 0, 1, 0], [1, 1, 2, 0],
  [0, 0, 3, 0], [0, 0, 1, 1], [0, 0, 2, 0],
];
const SHORT = [[4, 0, 0, 0], [2, 1, 0, 0], [0, 0, 1, 1]];
// THE TWO WAVE SIZES the reader's screenshot set against each other (row 1509): one initiative whose first wave
// holds TEN cards, and one whose only wave holds a single card. Under the old rule the ten-card wave drew 58px
// and that same initiative's one-card wave drew 35px, while this single-card card drew 58 - three lengths down
// one column. Both are now 58, and the ten-card bar's split (6 done, 3 queued, 1 parked) is where its count is
// still read.
const TEN_AND_ONE = [[6, 0, 3, 1], [1, 0, 0, 0]];
const ONE = [[1, 0, 0, 0]];
// The synthetic thirty: three cards a wave, the fourth from the end running, the last parked beside two queued.
function synth(count) {
  return Array.from({ length: count }, (_, at) => {
    if (at === count - 1) return [0, 0, 2, 1];
    if (at === count - 4) return [1, 1, 1, 0];
    return [2, 0, 1, 0];
  });
}
const INITIATIVES = [
  { id: "init_ledger3", title: "Three waves: a short initiative, drawn with taller bars", waves: SHORT },
  { id: "init_ledger13", title: "Panel responsiveness: make a click feel instant", waves: LIVE },
  { id: "init_ledger30", title: "Thirty waves: a synthetic initiative, the compression case", waves: synth(30) },
  { id: "init_ledger10", title: "Ten cards in one wave, one card in the next: the sizes the column used to stagger", waves: TEN_AND_ONE },
  { id: "init_ledger1", title: "One wave, one card: the stub the old rule drew full length", waves: ONE },
];
const COUNT = { init_ledger3: 3, init_ledger13: 13, init_ledger30: 30, init_ledger10: 2, init_ledger1: 1 };
// The two cards the different-totals proof measures: the ten-card wave and the single-card one.
const SIZES = ["init_ledger10", "init_ledger1"];

// Four states, expanded from a [done, running, queued, parked] count into the members a wave folds.
function members(counts, id) {
  const out = [];
  const push = (state, n) => {
    for (let k = 0; k < n; k += 1) out.push({ id: id, state });
  };
  push("done", counts[0]);
  push("running", counts[1]);
  push("queued", counts[2]);
  push("parked", counts[3]);
  return out;
}

function seed(home, built) {
  const state = path.join(home, "state");
  const initFile = path.join(state, "initiatives.json");
  const doc = JSON.parse(readFileSync(initFile, "utf8"));
  const queueFile = path.join(state, "assistants", "assistant-1", "queue.json");
  const queue = JSON.parse(readFileSync(queueFile, "utf8"));
  const wavesFile = path.join(state, "waves.json");
  const store = JSON.parse(readFileSync(wavesFile, "utf8"));
  // The tree each initiative is attached to, so a card draws its project chip and the read resolves a real row.
  const attached = [built.trees[0], built.trees[3], built.trees[6]];
  let taskId = 500;
  let nextId = 500;
  INITIATIVES.forEach((init, at) => {
    const tree = attached[at % attached.length];
    const key = tree.path.replace(/\\/g, "/").toLowerCase();
    doc.trees[key] = doc.trees[key] || { path: tree.path.replace(/\\/g, "/"), initiatives: [], members: {}, at: ago(hours(2)), by: "reader" };
    if (!doc.trees[key].initiatives.includes(init.id)) doc.trees[key].initiatives.push(init.id);
    doc.trees[key].members[init.id] = { at: ago(hours(2)), by: "reader" };
    doc.initiatives.push({
      id: init.id,
      title: init.title,
      description: `${init.waves.length} waves, seeded by tools/verify-wave-ledger.mjs. The counts are the mock's own.`,
      createdAt: ago(hours(6)),
      updatedAt: ago(hours(1)),
      createdBy: "reader",
      updatedBy: "reader",
      history: [{ at: ago(hours(6)), by: "reader", action: "create", detail: init.title }],
    });
    const waves = [];
    init.waves.forEach((counts, position) => {
      const waveId = `wave-${init.id}-${position + 1}`;
      waves.push({
        id: waveId,
        initiativeId: init.id,
        position: position + 1,
        title: `Wave ${position + 1}`,
        entryGate: null,
        exitGate: null,
        template: null,
        auto: false,
      });
      for (const m of members(counts, taskId)) {
        taskId += 1;
        nextId = taskId;
        queue.tasks.push({
          id: taskId,
          title: `${init.id} wave ${position + 1} card ${taskId}`,
          detail: "",
          state: m.state,
          owner: null,
          createdBy: "reader",
          createdAt: ago(hours(3)),
          startedAt: m.state === "running" ? ago(9 * 60_000) : null,
          doneAt: m.state === "done" ? ago(hours(1)) : null,
          doneBy: m.state === "done" ? "assistant-1" : null,
          thread: `wtgui-ledger-${taskId}`,
          threads: [],
          project: tree.project,
          worktree: tree.path,
          files: [],
          lane: null,
          order: null,
          attempts: 0,
          reason: m.state === "parked" ? "waiting on the DBA" : "",
          hold: null,
          movedFrom: [],
          runId: m.state === "running" ? `run_ledger_${taskId}` : null,
          waveId,
        });
      }
    });
    store.byInitiative[init.id] = waves;
  });
  queue.nextId = Math.max(Number(queue.nextId) || 0, nextId + 1);
  writeFileSync(initFile, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  writeFileSync(queueFile, `${JSON.stringify(queue, null, 1)}\n`, "utf8");
  writeFileSync(wavesFile, `${JSON.stringify(store, null, 2)}\n`, "utf8");
  return { tasks: taskId - 500, waves: Object.values(store.byInitiative).flat().length };
}

// ---- pixels, with no dependency ------------------------------------------------------------------------------------
// The same decoder tools/verify-wave-dot-opacity.mjs carries, copied rather than imported: that file is a CLI and
// importing it would run its own panel. This one reads the shots this gate writes, so a report's numbers can be
// derived again from the files it ships.
function decodePng(buffer) {
  if (buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (pos + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(pos);
    const type = buffer.toString("latin1", pos + 4, pos + 8);
    const data = buffer.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) throw new Error("interlaced PNG: unsupported");
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
  }
  if (!width || !height) throw new Error("PNG has no IHDR");
  if (bitDepth !== 8) throw new Error(`PNG bit depth ${bitDepth}: unsupported`);
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!channels) throw new Error(`PNG colour type ${colorType}: unsupported`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  let off = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[off];
    off += 1;
    const line = Buffer.from(raw.subarray(off, off + stride));
    off += stride;
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      const v = line[i];
      if (filter === 1) line[i] = (v + a) & 255;
      else if (filter === 2) line[i] = (v + b) & 255;
      else if (filter === 3) line[i] = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        line[i] = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else if (filter !== 0) throw new Error(`PNG filter ${filter}: unsupported`);
    }
    for (let x = 0; x < width; x += 1) {
      const s = x * channels;
      const d = (y * width + x) * 4;
      data[d] = line[s];
      data[d + 1] = line[s + 1];
      data[d + 2] = line[s + 2];
      data[d + 3] = channels === 4 ? line[s + 3] : 255;
    }
    prev = line;
  }
  return { width, height, data };
}

const pixel = (raster, x, y) => {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= raster.width || yi >= raster.height) return null;
  const i = (yi * raster.width + xi) * 4;
  return [raster.data[i], raster.data[i + 1], raster.data[i + 2], raster.data[i + 3]];
};
const near = (px, rgba, slack = 12) => Boolean(px) && Math.abs(px[0] - rgba[0]) <= slack && Math.abs(px[1] - rgba[1]) <= slack && Math.abs(px[2] - rgba[2]) <= slack;
const rgb = (css) => {
  const m = String(css || "").match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
  return parts.slice(0, 3);
};

// ---- the page's own measurement ------------------------------------------------------------------------------------
// One card's ledger, read as the reader sees it: the block's own box, every bar's box, and every segment's box,
// colour and shadow. Nothing here reads the stylesheet's text; every number is a layout box or a computed style.
const readLedger = (id) => {
  const r2 = (v) => Math.round(Number(v) * 100) / 100;
  const card = document.querySelector(`#as-initiatives [data-init-card="${CSS.escape(id)}"]`);
  if (!card) return { id, error: "no card" };
  const head = card.querySelector(".init-head-btn");
  const glyph = card.querySelector(".init-glyph");
  if (!glyph) return { id, error: "no ledger" };
  const cr = card.getBoundingClientRect();
  const hr = head.getBoundingClientRect();
  const gr = glyph.getBoundingClientRect();
  const tr = card.querySelector(".init-title").getBoundingClientRect();
  const bars = [...glyph.querySelectorAll(".init-bar")].map((bar, at) => {
    const br = bar.getBoundingClientRect();
    const cs = getComputedStyle(bar);
    return {
      at: at + 1,
      x: r2(br.left - gr.left),
      y: r2(br.top - gr.top),
      width: r2(br.width),
      height: r2(br.height),
      gapAbove: at === 0 ? null : r2(br.top - [...glyph.querySelectorAll(".init-bar")][at - 1].getBoundingClientRect().bottom),
      shadow: cs.boxShadow,
      segs: [...bar.querySelectorAll("i")].map((seg) => {
        const sr = seg.getBoundingClientRect();
        const ss = getComputedStyle(seg);
        return { cls: seg.className, width: r2(sr.width), height: r2(sr.height), top: r2(sr.top - br.top), bg: ss.backgroundColor, shadow: ss.boxShadow };
      }),
    };
  });
  return {
    id,
    open: !card.classList.contains("is-titlecard"),
    card: { left: r2(cr.left), top: r2(cr.top), width: r2(cr.width), height: r2(cr.height) },
    head: { width: r2(hr.width), height: r2(hr.height) },
    glyph: { left: r2(gr.left), top: r2(gr.top), width: r2(gr.width), height: r2(gr.height), gutter: r2(gr.left - cr.left), gapTop: r2(gr.top - cr.top), minH: r2(parseFloat(getComputedStyle(glyph).minHeight) || 0) },
    title: { x: r2(tr.left - cr.left), top: r2(tr.top - cr.top) },
    bars,
  };
};

// ---- the paint's own cost -------------------------------------------------------------------------------------------
// One pass over every initiative on the payload, the way a paint walks the list. `memoised` reuses the snapshot's
// waves arrays (the path assistant.js takes); `fresh` deep-copies the payload first, so every card recomputes its
// counts - the number this row would cost without the cache.
const readCost = () => {
  // One pass of the paint is far under performance.now()'s 0.1ms grain at seven cards, so a sample is INNER passes
  // and the number reported is the median of SAMPLES samples of the per-pass time.
  const time = (fn, inner = 200, samples = 7) => {
    const out = [];
    for (let s = 0; s < samples; s += 1) {
      const t0 = performance.now();
      for (let i = 0; i < inner; i += 1) fn();
      out.push((performance.now() - t0) / inner);
    }
    out.sort((a, b) => a - b);
    return Math.round(out[Math.floor(out.length / 2)] * 10000) / 10000;
  };
  const fold = window.wtInitiativeFold;
  return fetch("/api/initiatives", { cache: "no-store" })
    .then((r) => r.json())
    .then((doc) => {
      const list = Array.isArray(doc.initiatives) ? doc.initiatives : [];
      const status = doc.waveStatus || null;
      const pass = (initiatives) => () => {
        for (const init of initiatives) fold.waveLedger(init, status);
      };
      pass(list)(); // warm: the first paint of this payload
      const memoised = time(pass(list));
      // A COLD PASS MUST MISS THE CACHE, and the cache is keyed on the waves array: shallow-copying each wave is
      // enough to make every card recount, and the rebuild's own cost is measured and subtracted so the number is
      // the counting, not the copying.
      const rebuild = () => list.map((init) => ({ ...init, waves: (Array.isArray(init.waves) ? init.waves : []).map((w) => ({ ...w })) }));
      const rebuildMs = time(rebuild);
      const coldMs = Math.max(0, time(() => pass(rebuild())()) - rebuildMs);
      const fresh = coldMs;
      return {
        cards: list.length,
        memoisedMs: memoised,
        freshMs: fresh,
        perCardFreshMs: Math.round((fresh / Math.max(1, list.length)) * 10000) / 10000,
        rebuildMs: Math.round(rebuildMs * 10000) / 10000,
      };
    });
};

// ---- main -----------------------------------------------------------------------------------------------------------
async function main() {
  const playwright = loadPlaywright({ root: ROOT });
  if (!playwright) {
    notRun("verify-wave-ledger", "Playwright is not installed in this checkout");
    process.exit(2);
  }
  mkdirSync(SHOTS, { recursive: true });
  const built = await buildFixture({ home: HOME, reset: true });
  const seeded = seed(HOME, built);
  note(`seeded ${seeded.tasks} cards over ${INITIATIVES.length} initiatives`);
  const panel = await startFixturePanel({ home: HOME, root: ROOT });
  const base = panel.base;
  const run = { at: new Date().toISOString(), version: JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version, base, root: ROOT.replace(/\\/g, "/"), shots: [], cards: {}, cost: null, checks: 0, failures: 0 };
  let browserErrors = [];
  try {
    await waitForFixtureRows(base);
    await withBrowser(
      async ({ page, pageErrors, consoleErrors }) => {
        await openPage(page, base, { selector: "#btn-assistant" });
        await page.waitForSelector("section.project, .topbar", { timeout: 60_000 });
        const open = await page.evaluate(() => {
          const el = document.getElementById("assistant");
          return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
        });
        if (!open) await page.click("#btn-assistant");
        await page.waitForSelector("#assistant:not([hidden])", { timeout: 15_000 });
        const selected = await page.evaluate(() => document.querySelector('#as-tabs [data-as-tab="initiatives"]')?.getAttribute("aria-selected") === "true");
        if (!selected) await page.click('#as-tabs [data-as-tab="initiatives"]');
        await page.waitForSelector("#as-initiatives:not(.hidden)", { timeout: 15_000 });
        await page.waitForFunction(
          (ids) => ids.every((id) => document.querySelector(`#as-initiatives [data-init-card="${id}"] .init-glyph .init-bar`)),
          INITIATIVES.map((i) => i.id),
          { timeout: 60_000 },
        );
        // The mark is a row's left gutter; put the first card's top under the pane's own top so its whole ledger is
        // in the picture rather than clipped by a scroll that a previous card left behind.
        await page.evaluate(() => {
          const pane = document.getElementById("as-initiatives");
          if (pane) pane.scrollTop = 0;
        });
        await page.waitForTimeout(250);

        // The exact selector, named in the run and in the report: the block is the head button's own child.
        run.selector = "#as-initiatives .init-card .init-head .init-head-btn > .init-glyph";
        // The module's own width constant, read from the page rather than typed here, so "equal to
        // LEDGER_WIDTH" is a comparison with the number the fold actually carries.
        run.ledgerWidth = await page.evaluate(() => window.wtInitiativeFold.LEDGER_WIDTH);
        run.scopedSelector = await page.evaluate(() => {
          const card = document.querySelector("#as-initiatives [data-init-card]");
          const glyph = document.querySelector("#as-initiatives .init-card .init-head .init-head-btn > .init-glyph");
          return { inCard: Boolean(card && glyph && card.contains(glyph)), tag: glyph ? glyph.tagName.toLowerCase() : null };
        });
        ok("the ledger is the head button's own child, in the card's head", run.scopedSelector.inCard === true, run.selector);

        for (const init of INITIATIVES) {
          const id = init.id;
          const m = await page.evaluate(readLedger, id);
          run.cards[id] = m;
          if (m.error) {
            ok(`${id}: the card draws a ledger`, false, m.error);
            continue;
          }
          const n = COUNT[id];
          const expectRow = Math.min(8, Math.max(1.5, 64 / n));
          const rows = m.bars;
          const rowH = rows[0]?.height ?? 0;
          ok(`${id}: one bar per wave`, rows.length === n, `${rows.length} bars for ${n} waves`);
          ok(`${id}: the block is 58px wide`, Math.abs(m.glyph.width - 58) <= 0.5, `${m.glyph.width}px`);
          ok(`${id}: the row height tracks the count`, Math.abs(rowH - expectRow) <= 0.05, `${rowH}px against min(8, max(1.5, 64/${n})) = ${Math.round(expectRow * 100) / 100}px`);
          ok(`${id}: every row is the same height`, new Set(rows.map((r) => r.height)).size === 1, rows.map((r) => r.height).join(", "));
          const total = rows.reduce((s, r) => s + r.height, 0);
          // A one-wave card's rows are shorter than one title line box, and the glyph's min-height is that box
          // (public/initiatives.css: a card with no waves keeps the height it always had). So the block is its
          // rows OR that minimum, whichever is taller - never a gap term, which is what this check exists for.
          const wantBlock = Math.max(total, m.glyph.minH);
          ok(`${id}: the block is its rows and nothing else`, Math.abs(m.glyph.height - wantBlock) <= 0.6, `${m.glyph.height}px block, ${Math.round(total * 100) / 100}px of rows, ${m.glyph.minH}px one-line minimum`);
          ok(`${id}: the block never grows past 64px`, m.glyph.height <= 64.5, `${m.glyph.height}px`);
          ok(`${id}: the rows sit flush`, rows.slice(1).every((r) => Math.abs(r.gapAbove) <= 0.2), rows.slice(1).map((r) => r.gapAbove).join(", "));
          ok(`${id}: the separator is a 1px inset line on each row's top edge`, rows.every((r) => /inset/.test(r.shadow) && /(^|\s)1px/.test(r.shadow)), rows[0].shadow);
          // THE LENGTH RULE (row 1509): the bar is the wave's whole slot, at every card count. This assertion
          // replaces the one that read "every bar keeps the 60 percent floor" and "the busiest wave fills all
          // 58px" - those asserted the proportional length the reader asked to change, and with every bar at
          // 58 both of them would pass without measuring anything a reader can see.
          const widths = rows.map((r) => r.width);
          ok(`${id}: every bar is the full 58px, whatever its wave's size`, rows.every((r) => Math.abs(r.width - 58) <= 0.5), widths.join(", "));
          const spread = Math.max(...widths) - Math.min(...widths);
          ok(`${id}: no bar is longer or shorter than its neighbours`, spread <= 0.5, `${Math.round(spread * 100) / 100}px between the widest and the narrowest`);
          const parked = rows.flatMap((r) => r.segs.filter((s) => /is-parked/.test(s.cls)).map((s) => ({ ...s, row: r.height })));
          const wantsParked = init.waves.some((c) => c[3] > 0);
          ok(`${id}: a parked segment is drawn wherever the fixture has a parked card`, parked.length > 0 || !wantsParked, `${parked.length} parked segment(s), ${wantsParked ? "a parked card in the fixture" : "none in this fixture"}`);
          for (const p of parked) {
            ok(`${id}: the parked segment is the FULL row (${p.row}px row)`, Math.abs(p.height - p.row) <= 0.35, `${p.height}px of ${p.row}px`);
            ok(`${id}: and it starts at the row's own top edge`, Math.abs(p.top) <= 0.35, `top ${p.top}px of ${p.row}px`);
          }
          const running = rows.flatMap((r) => r.segs.filter((s) => /is-running/.test(s.cls)));
          const wantsRunning = init.waves.some((c) => c[1] > 0);
          ok(`${id}: a running segment carries a 1px inset outline`, (running.length > 0 || !wantsRunning) && running.every((s) => /inset/.test(s.shadow) && /(^|\s)1px/.test(s.shadow)), running[0]?.shadow || `${running.length} running segment(s)`);
          // A short read of the bar lengths, so the report can quote a real number.
          note(`${id}: ${n} waves, row ${rowH}px, block ${m.glyph.width}x${m.glyph.height}px, bars ${widths.join("/")}px, parked ${parked.map((p) => `${p.height}/${p.row}`).join(" ") || "none"}`);
        }

        // THE ONE ASSERTION THIS ROW EXISTS FOR: the block's height does not grow with the number of waves.
        const h13 = run.cards.init_ledger13?.glyph.height;
        const h30 = run.cards.init_ledger30?.glyph.height;
        ok("thirteen waves and thirty waves draw the SAME block height", h13 != null && h30 != null && Math.abs(h13 - h30) <= 0.6, `${h13}px vs ${h30}px`);
        const h3 = run.cards.init_ledger3?.glyph.height;
        ok("a short initiative draws a SHORTER block, because its rows are taller", h3 != null && h3 < h13, `${h3}px at three waves, ${h13}px at thirteen`);

        // THE GUTTER: the title's reading edge is one x whatever the mark draws, and the mark's own left edge is one
        // gutter from the card's own edge. Both are read across the three cards.
        const gutters = [...new Set(Object.values(run.cards).filter((c) => !c.error).map((c) => c.glyph.gutter))];
        const titleXs = [...new Set(Object.values(run.cards).filter((c) => !c.error && !c.open).map((c) => c.title.x))];
        ok("every folded card hangs its ledger in one gutter from its own edge", gutters.length === 1, `${gutters.join(", ")}px`);
        ok("every folded title starts on one reading edge", titleXs.length === 1, `${titleXs.join(", ")}px`);

        // THE PAINT'S COST, on the page's own payload.
        run.cost = await page.evaluate(readCost);
        note(`paint cost: ${run.cost.memoisedMs}ms for ${run.cost.cards} cards memoised, ${run.cost.freshMs}ms uncached (${run.cost.perCardFreshMs}ms a card)`);
        ok("the memoised pass a repaint walks is under a millisecond", run.cost.memoisedMs < 1, `${run.cost.memoisedMs}ms`);

        // ---- the pictures -----------------------------------------------------------------------------------------
        for (const init of INITIATIVES) {
          const file = path.join(SHOTS, `ledger-${COUNT[init.id]}-waves.png`);
          await page.locator(`#as-initiatives [data-init-card="${init.id}"] .init-glyph`).screenshot({ path: file });
          run.shots.push({ what: `${COUNT[init.id]} waves, the ledger alone`, file: file.replace(/\\/g, "/") });
          const cardFile = path.join(SHOTS, `ledger-${COUNT[init.id]}-waves-card.png`);
          await page.locator(`#as-initiatives [data-init-card="${init.id}"]`).screenshot({ path: cardFile });
          run.shots.push({ what: `${COUNT[init.id]} waves, the card it sits in`, file: cardFile.replace(/\\/g, "/") });
          note(`shot ${path.basename(file)} and ${path.basename(cardFile)}`);
        }
        await page.evaluate(() => {
          const pane = document.getElementById("as-initiatives");
          if (pane) pane.scrollTop = 0;
        });
        const paneFile = path.join(SHOTS, "initiatives-tab.png");
        await page.locator("#as-initiatives").screenshot({ path: paneFile });
        run.shots.push({ what: "the initiatives tab, all three ledgers", file: paneFile.replace(/\\/g, "/") });

        // ---- the parked row, read back out of the picture ---------------------------------------------------------
        // The 13-wave ledger is the 4.92px row and the 30-wave one is the 2.13px row. A DOM rect says 100%; the
        // PICTURE is what the reader sees, so the orange run down the parked segment's own column is measured
        // against the row's own device pixels: the run is the row's WHOLE height, because the separator is the
        // bar's inset shadow and an inset shadow paints below the bar's children - a full-height segment covers it,
        // exactly as a done or a running segment already does. There is no track above the amber and no band below
        // it, at any of the three scales.
        for (const id of ["init_ledger3", "init_ledger13", "init_ledger30"]) {
          const m = run.cards[id];
          const bar = m.bars.find((r) => r.segs.some((s) => /is-parked/.test(s.cls)));
          const pi = bar.segs.findIndex((s) => /is-parked/.test(s.cls));
          const seg = bar.segs[pi];
          const file = path.join(SHOTS, `ledger-${COUNT[id]}-waves.png`);
          const raster = decodePng(readFileSync(file));
          const scale = raster.width / m.glyph.width;
          const before = bar.segs.slice(0, pi).reduce((s, p) => s + p.width, 0);
          const x = Math.round((before + seg.width / 2) * scale);
          const warn = rgb(seg.bg);
          const column = [];
          for (let y = 0; y < raster.height; y += 1) column.push(pixel(raster, x, y));
          const isOrange = (px) => near(px, warn, 20);
          // Every contiguous run of orange down the column; the parked row's own is the longest.
          const runs = [];
          let at = null;
          column.forEach((px, y) => {
            if (isOrange(px)) {
              if (!at) at = { from: y, to: y };
              else at.to = y;
            } else if (at) {
              runs.push(at);
              at = null;
            }
          });
          if (at) runs.push(at);
          const band = runs.sort((a, b) => b.to - b.from - (a.to - a.from))[0] || null;
          const rowPx = bar.height * scale;
          const orangePx = band ? band.to - band.from + 1 : 0;
          run.cards[id].parkedPixels = { rowPx: Math.round(rowPx * 100) / 100, orangePx, scale };
          // The thickness is the whole reading: it needs no edge located inside the image, so the one-CSS-pixel
          // origin offset an element screenshot can carry cannot move it. It is decisive at all three sizes - 24
          // of 24 device px at the 8px row, where the half band drew 12; 15 of 14.76 at the 13-wave 4.92px row,
          // where it drew 9; 6 of 6.39 at the 30-wave 2.13px row, where it drew 3. Two device px of slack absorbs
          // the browser snapping a fractional row; the DOM rect measured above carries the exact number.
          ok(`${id}: the drawn parked run is the FULL row, with no track above it (${Math.round(rowPx * 100) / 100} device px in the row)`,
            orangePx > 0 && orangePx >= rowPx - 2 && orangePx <= rowPx + 2,
            `${orangePx}px of ${Math.round(rowPx * 100) / 100}px orange, ${Math.round((orangePx / rowPx) * 100)}%`);
          // And the running row's outline: the running segment's column carries a run of LIGHTER pixels at the
          // bar's top edge, 1px thick in CSS. The window is +/-1.5 CSS px around that edge, because an element
          // screenshot is clipped to whole device pixels and the image's y origin can sit up to one CSS pixel off
          // the element's own top; the run itself is what the outline is.
          const rbar = m.bars.find((r) => r.segs.some((s) => /is-running/.test(s.cls)));
          if (rbar && rbar.height >= 4) {
            const ri = rbar.segs.findIndex((s) => /is-running/.test(s.cls));
            const rseg = rbar.segs[ri];
            const rbefore = rbar.segs.slice(0, ri).reduce((s, p) => s + p.width, 0);
            const rx = Math.round((rbefore + rseg.width / 2) * scale);
            const sum = (px) => (px ? px[0] + px[1] + px[2] : 0);
            const fill = pixel(raster, rx, Math.round((rbar.y + rbar.height / 2) * scale));
            const from = Math.round((rbar.y - 1.5) * scale);
            const to = Math.round((rbar.y + 2.5) * scale);
            let band = null;
            for (let y = from; y <= to; y += 1) {
              if (sum(pixel(raster, rx, y)) > sum(fill) + 30) {
                if (band && y === band.to + 1) band.to = y;
                else band = { from: y, to: y };
              }
            }
            const thickness = band ? band.to - band.from + 1 : 0;
            const lighter = Boolean(band) && thickness <= 6;
            run.cards[id].runningEdge = { thickness, fill, band };
            ok(`${id}: the running segment's top edge is painted lighter than its fill`, lighter, `a ${thickness} device px lighter run at the bar's top, fill ${fill}`);
          }
        }

        // ---- THE COLUMN IS ONE LENGTH, READ OUT OF THE PIXELS (row 1509) -------------------------------------
        // Two initiatives of different wave sizes: init_ledger10 holds a TEN-card wave and a ONE-card wave,
        // init_ledger1 a single card in its only wave. The old rule drew 58, 35 and 58 on this fixture; every
        // bar now reads the module's LEDGER_WIDTH, and the ten-card bar's segments still split that length in
        // its own proportions. The drawn run is counted in the card's own screenshot, at the scale that card
        // was shot at, so this is the picture the reader gets and not only a layout rect.
        const cardScale = (id) => {
          const file = path.join(SHOTS, `ledger-${COUNT[id]}-waves-card.png`);
          const raster = decodePng(readFileSync(file));
          return { raster, scale: raster.width / run.cards[id].card.width };
        };
        const totalOf = (counts) => counts.reduce((s, n) => s + n, 0);
        run.sizes = { ledgerWidth: run.ledgerWidth, bars: [], proportions: [] };
        for (const id of SIZES) {
          const m = run.cards[id];
          const { raster, scale } = cardScale(id);
          const right = Math.round((m.glyph.gutter + m.glyph.width) * scale);
          m.bars.forEach((bar) => {
            // Three quarters down the row: clear of the 1px separator at the top of the row, and inside any
            // segment the row ends with (a parked one is full height now, so the parked segment's column is
            // sampled at the same y as every other channel's).
            const y = Math.round((m.glyph.gapTop + bar.y + bar.height * 0.75) * scale);
            const left = Math.round((m.glyph.gutter + bar.x) * scale);
            const bg = pixel(raster, Math.max(0, left - Math.round(3 * scale)), y) || [0, 0, 0];
            let runPx = 0;
            for (let x = left; x < right; x += 1) {
              const px = pixel(raster, x, y);
              if (!px) break;
              if (Math.abs(px[0] - bg[0]) + Math.abs(px[1] - bg[1]) + Math.abs(px[2] - bg[2]) <= 24) break;
              runPx += 1;
            }
            const drawn = Math.round((runPx / scale) * 100) / 100;
            const total = totalOf(INITIATIVES.find((i) => i.id === id).waves[bar.at - 1]);
            run.sizes.bars.push({ id, wave: bar.at, total, drawn, rect: bar.width, runPx, scale });
            ok(`${id} wave ${bar.at} (${total} cards): the drawn bar is LEDGER_WIDTH`, Math.abs(drawn - run.ledgerWidth) <= 1, `${drawn}px drawn, ${bar.width}px rect, ${run.ledgerWidth}px is LEDGER_WIDTH, ${runPx} device px at dpr ${scale}`);
          });
        }
        const drawnAll = run.sizes.bars.map((b) => b.drawn);
        ok("a ten-card wave, a one-card wave in the same ledger and a single-card card all draw ONE length",
          drawnAll.length === 3 && Math.max(...drawnAll) - Math.min(...drawnAll) <= 1,
          drawnAll.map((d, at) => `${run.sizes.bars[at].id} w${run.sizes.bars[at].wave} ${run.sizes.bars[at].total} cards ${d}px`).join(", "));
        ok("every bar's rect and its drawn run agree",
          run.sizes.bars.every((b) => Math.abs(b.drawn - b.rect) <= 1),
          run.sizes.bars.map((b) => `${b.rect}/${b.drawn}`).join(", "));

        // THE PROPORTIONS INSIDE THE BAR: the ten-card wave's 58px is split 6 / 3 / 1 of its own cards, and the
        // one-card wave's 58px is its one card's whole segment. Same bar, different totals, different splits.
        const tenBar = run.cards.init_ledger10.bars[0];
        const oneBar = run.cards.init_ledger1.bars[0];
        const tenTotal = totalOf(TEN_AND_ONE[0]);
        run.sizes.proportions = [tenBar, oneBar].map((bar, at) => ({ id: at === 0 ? "init_ledger10" : "init_ledger1", bar: bar.width, segs: bar.segs.map((s) => ({ cls: s.cls, width: s.width })) }));
        // The ten-card bar's segments, in the order the fold draws them (done, running, queued, parked), against
        // the fixture's own counts. A queued pixel is translucent, so this half is the layout box, not the pixel.
        TEN_AND_ONE[0].forEach((count, channel) => {
          if (!count) return;
          const cls = ["is-done", "is-running", "is-queued", "is-parked"][channel];
          const seg = tenBar.segs.find((s) => s.cls.includes(cls));
          const want = Math.round((tenBar.width * (count / tenTotal)) * 100) / 100;
          ok(`the ten-card wave's ${cls.slice(3)} segment is its own share of the bar`, Boolean(seg) && Math.abs(seg.width - want) <= 0.75, `${seg ? seg.width : "none"}px against ${want}px, ${count} of ${tenTotal} cards in ${tenBar.width}px`);
        });
        ok("the ten-card bar's segments fill it exactly", Math.abs(tenBar.segs.reduce((s, x) => s + x.width, 0) - tenBar.width) <= 0.6, `${Math.round(tenBar.segs.reduce((s, x) => s + x.width, 0) * 100) / 100}px of ${tenBar.width}px in ${tenBar.segs.length} segments`);
        ok("the single-card wave draws one segment across the whole bar", oneBar.segs.length === 1 && Math.abs(oneBar.segs[0].width - oneBar.width) <= 0.6, `${oneBar.segs.length} segment(s), ${oneBar.segs[0] ? oneBar.segs[0].width : "none"}px of ${oneBar.width}px`);
        ok("the two bars are the same length with different segment widths", Math.abs(tenBar.width - oneBar.width) <= 0.5 && Math.abs(tenBar.segs[0].width - oneBar.segs[0].width) > 1, `${tenBar.width}px vs ${oneBar.width}px, first segment ${tenBar.segs[0].width}px vs ${oneBar.segs[0].width}px`);
        note(`row 1509: LEDGER_WIDTH ${run.ledgerWidth}px; drawn ${run.sizes.bars.map((b) => `${b.id} w${b.wave}(${b.total} cards)=${b.drawn}px`).join(", ")} at dpr ${cardScale("init_ledger10").scale}`);
        note(`row 1509: ten-card bar ${tenBar.width}px split ${tenBar.segs.map((s) => `${s.cls.slice(3)} ${s.width}px`).join(", ")}; one-card bar ${oneBar.width}px split ${oneBar.segs.map((s) => `${s.cls.slice(3)} ${s.width}px`).join(", ")}`);

        const errors = [...pageErrors, ...consoleErrors];
        browserErrors = errors;
        ok("no page errors and no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
      },
      { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 3 },
    );
  } finally {
    await panel.stop();
  }
  run.checks = checks;
  run.failures = failures;
  run.browserErrors = browserErrors;
  if (JSON_OUT) writeFileSync(path.resolve(JSON_OUT), `${JSON.stringify(run, null, 2)}\n`, "utf8");
  console.log(`\n${failures === 0 ? "OK" : "FAILED"}: ${checks - failures}/${checks} checks passed`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(`verify-wave-ledger threw: ${String((err && err.stack) || err)}`);
  process.exit(1);
});
