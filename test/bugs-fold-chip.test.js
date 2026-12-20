// THE BUG CHIP IS DRAWN ON THE OPEN PROJECT CARD, and on nothing else (queue row 1309).
//
// WHY THE PLACEMENT IS THE TEST. The chip is one button, and where it is emitted is the whole feature: the reader asked
// for it beside the rules and board chips on an EXPANDED card, and for a folded card to carry none. Three questions,
// and this file answers each against the shipped code rather than against a copy of it:
//
//   1. `projectSection` (public/board/project-order.js) draws the chip through `projectChipLineHtml`, the one builder
//      that places the rules and board chips too, and it draws it ONLY while the card is open. A folded card's markup
//      carries no chip at all, so there is nothing to hide, nothing to Tab into and nothing to repaint.
//   2. In a real browser DOM, public/board/bugs.js draws exactly one chip on an open card, none on a folded one, keeps
//      the count, the has-bugs class and aria-expanded through a repaint and a count change, and never doubles the
//      node when the refresh runs again.
//   3. A fold the page does not repaint a row for (the folder's Expand all / Collapse all, focus mode, the collapse
//      tier) still moves the chip: `paintBugsChipFold` removes it from a card that closed and draws it on one that
//      opened, driven by the section's own `collapsed` class.
//
// The live page's own counts are in the report this row lands with; what is pinned here is the code path.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadPlaywright } from "../tools/browser.mjs";
import { sliceRegions } from "../tools/panel-testkit.mjs";

const order = readFileSync(new URL("../public/board/project-order.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const bugs = readFileSync(new URL("../public/board/bugs.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const dom = readFileSync(new URL("../public/dom.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const css = readFileSync(new URL("../public/board-table.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");

// A slice between two anchors of the file's own shape, asserted before it is used: a renamed banner fails loudly here
// instead of leaving a case that asserts nothing.
function slice(src, from, to) {
  const at = src.indexOf(from);
  assert.ok(at >= 0, `${from} is in the source`);
  const end = src.indexOf(to, at + from.length);
  assert.ok(end > at, `${to} follows ${from}`);
  return src.slice(at, end);
}

// ---- 1. the section's own markup --------------------------------------------------------------------------------
// The template is driven with fakes for the chips it places, so the assertion is about WHERE the bugs chip comes from
// and WHAT the fold does to it, not about the words of the chip itself (bugs-ui.test.js drives that).
const sectionSource = slice(order, "function projectChipLineHtml(", "function refreshChips(");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const marked = (attr, name) => `<button ${attr}="${name}" data-${attr}-project="${name}">${attr}</button>`;

function render(open) {
  const state = {
    projects: new Map([["alpha", { name: "alpha", path: "/repos/alpha", baseBranches: [] }]]),
    projectHues: new Map(),
  };
  const api = new Function(
    "state",
    "esc",
    "projectDrawsOpen",
    "headTitle",
    "chipsHtml",
    "hostChipHtml",
    "rulesChipHtml",
    "turnoverChipHtml",
    "gateChipHtml",
    "landingChipHtml",
    "boardChipHtml",
    "bugChipHtml",
    "cleanupDropAllButtonHtml",
    "cleanupChipHtml",
    "projectBarsHtml",
    "chartHeaderHtml",
    "legendHtml",
    "relTime",
    `${sectionSource}
return { projectSection, projectChipLineHtml };`,
  )(
    state,
    esc,
    () => open,
    (name) => `fold ${name}`,
    () => `<div class="chips" data-chips="alpha">3 worktrees</div>`,
    (name) => marked("data-host-chip", name),
    (name) => marked("data-rules-chip", name),
    (name) => marked("data-turnover-chip", name),
    (name) => marked("data-gate-chip", name),
    (name) => marked("data-landing-chip", name),
    (name) => marked("data-board-chip", name),
    (name) => `<button data-bugs-project="${name}">bugs</button>`,
    (name) => marked("data-cleanup-drop-all", name),
    (name) => marked("data-cleanup-chip", name),
    () => "",
    () => "",
    () => "",
    () => "1m",
  );
  return api.projectSection("alpha");
}

test("an open card draws the bugs chip in the chip line, beside the rules and board chips", () => {
  const html = render(true);
  assert.equal((html.match(/data-bugs-project="alpha"/g) || []).length, 1, "the open card carries exactly one bug chip");
  const at = html.indexOf("data-bugs-project");
  assert.ok(at > html.indexOf("data-rules-chip"), "it follows the rules chip");
  assert.ok(at < html.indexOf("data-turnover-chip"), "and sits before the chips that follow the rules one");
  assert.ok(html.includes("data-board-chip"), "with the board chip in the same line");
  assert.ok(at < html.indexOf("data-cleanup-drop-all"), "and it is inside the chip line, not appended after it");
  assert.match(
    html,
    /<span class="chip-slot" data-bugs-slot="alpha"><button data-bugs-project="alpha"/,
    "it is drawn into the one slot the chip line emits for it, so both paint paths write the same position",
  );
  const line = html.slice(html.indexOf(`<div class="project-head meta-line">`), html.indexOf("${projectBarsHtml"));
  assert.ok(line.includes("data-bugs-project"), "the chip line is the second head line, the one a fold hides");
});

test("a folded card draws no bug chip at all, not a hidden one", () => {
  const html = render(false);
  assert.equal((html.match(/data-bugs-project/g) || []).length, 0, "the folded markup carries no chip to find, Tab to or repaint");
  assert.ok(html.includes(`<span class="chip-slot" data-bugs-slot="alpha"></span>`), "the slot is there and empty, so an open can fill it in place");
  assert.ok(html.includes("data-rules-chip") && html.includes("data-board-chip"), "while the rules and board chips are still emitted, as they always were");
  assert.match(html, /<section class="project collapsed"/, "and the section is drawn folded");
});

test("the first head line, the fold gesture's own, carries no chip", () => {
  const html = render(true);
  const foldHead = slice(html, `<div class="project-head" data-toggle-project`, `<div class="project-head meta-line">`);
  assert.ok(!foldHead.includes("data-bugs-project"), "the chip is not on the line the fold press belongs to");
  assert.ok(!foldHead.includes("data-rules-chip"), "and neither are the chips it sits with");
});

test("a fold still hides the chip line, as the belt under the emission rule", () => {
  const rule = css.match(/section\.project\.collapsed[^{]*\{[^}]*\}/g) || [];
  assert.ok(rule.length > 0, "the collapsed project has its own hiding rule");
  assert.ok(rule.some((r) => r.includes(".project-head.meta-line")), "which hides the second head line");
});

// ---- 2. the chip's own module, in a real DOM ---------------------------------------------------------------------
// The shipped functions run in Chromium against a section built the way the template builds it, so every count below
// is a real querySelectorAll on a real document: a fake DOM cannot prove a node was NOT drawn.
const projectNodeSource = `${slice(dom, "function projectNode(", "\n}\n")}}\n`;
const chipRegion = sliceRegions(bugs, "the bugs section");

async function withPage(t, fn) {
  const playwright = loadPlaywright();
  if (!playwright) {
    t.skip("no Playwright install on this machine (PANEL_PLAYWRIGHT_ROOT), so the DOM half did not run");
    return;
  }
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e && e.message ? e.message : e)));
    await page.setContent(
      `<!doctype html><html><body><main id="projects">` +
        `<section class="project collapsed" data-project="alpha">` +
        `<div class="project-head" data-toggle-project="alpha">alpha</div>` +
        `<div class="project-head meta-line">` +
        `<button data-rules-chip="alpha" data-rules-project="alpha">rules: 0</button>` +
        `<span class="chip-slot" data-bugs-slot="alpha"></span>` +
        `<button data-board-chip="alpha" data-board-project="alpha">board: 1</button>` +
        `<button data-cleanup-chip="alpha">cleanup</button>` +
        `</div></section></main></body></html>`,
    );
    await page.addScriptTag({
      content: `window.state = { projects: new Map([["alpha", { name: "alpha" }]]), bugs: undefined };
window.__open = new Set();
window.__bars = new Map();
window.barsOf = (name) => window.__bars.get(name) || [];
window.projectDrawsOpen = (name) => window.__open.has(name);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
${projectNodeSource}
${chipRegion}`,
    });
    try {
      await fn(page, errors);
    } finally {
      await page.close();
    }
    assert.deepEqual(errors, [], "the page threw nothing while the chip moved");
  } finally {
    await browser.close();
  }
}

test("the shipped module: none on a folded card, one on an open one, and it keeps its count, class and aria", async (t) => {
  await withPage(t, async (page) => {
    const out = await page.evaluate(async () => {
      const sec = document.querySelector('section.project[data-project="alpha"]');
      const count = () => document.querySelectorAll('section.project[data-project="alpha"] [data-bugs-project]').length;
      const chip = () => document.querySelector('section.project[data-project="alpha"] [data-bugs-project]');
      const snap = (step) => ({
        step,
        n: count(),
        text: chip() ? chip().textContent : null,
        cls: chip() ? chip().className : null,
        aria: chip() ? chip().getAttribute("aria-expanded") : null,
      });
      const frame = () => new Promise((r) => setTimeout(r, 80));
      const rows = [];
      // The store's answer, as the counts read leaves it: two open of three filed.
      bugState().counts = new Map([["alpha", { open: 2, total: 3 }]]);
      bugState().countsAt = Date.now();
      rows.push(snap("folded: the section as the template draws it"));
      rows.push({ step: "folded: refreshBugsChip returns", drew: refreshBugsChip("alpha"), n: count() });
      // OPEN: the fold the page draws, then the refresh path the row paint runs.
      window.__open.add("alpha");
      rows.push({ step: "opened: refreshBugsChip returns", drew: refreshBugsChip("alpha"), n: count() });
      rows.push(snap("opened: the chip is drawn"));
      refreshBugsChip("alpha");
      refreshBugsChip("alpha");
      rows.push(snap("opened: two more refreshes, no duplicate"));
      // A COUNT CHANGE: one node, repainted with the new count.
      bugState().counts.set("alpha", { open: 5, total: 7 });
      rows.push({ step: "count moved: refreshBugsChip returns", drew: refreshBugsChip("alpha"), n: count() });
      rows.push(snap("count moved: one chip, five open"));
      // ITS BAR OPEN: aria-expanded and the is-open class follow the press's own record.
      window.__bars.set("alpha", ["bugs"]);
      refreshBugsChip("alpha");
      rows.push(snap("bar open: aria-expanded true"));
      // A REBUILD AFTER AN UNRELATED STATE CHANGE: the chip line is rewritten under the open card and the next repaint
      // puts the chip back, once, with the count it had.
      const line = sec.querySelector(".meta-line");
      line.innerHTML = line.innerHTML.replace(/<button[^>]*data-bugs-project[^>]*>[^<]*<\/button>/, "");
      rows.push(snap("rebuild: the open card lost its chip"));
      refreshBugsChip("alpha");
      rows.push(snap("rebuild: the repaint draws it again, once"));
      // THE FOLD THE PAGE DOES NOT REPAINT A ROW FOR: the class is what those paths write.
      sec.classList.add("collapsed");
      window.__open.delete("alpha");
      await frame();
      rows.push(snap("folded by the class: the observer took it away"));
      sec.classList.remove("collapsed");
      window.__open.add("alpha");
      await frame();
      rows.push(snap("opened by the class: the observer drew it again"));
      return rows;
    });

    const at = (step) => out.find((r) => r.step.startsWith(step));
    assert.equal(at("folded: the section as the template").n, 0, "a folded card has zero bug chips");
    assert.equal(at("folded: refreshBugsChip returns").drew, false, "and the refresh path draws nothing for it");
    assert.equal(at("opened: refreshBugsChip returns").drew, true, "an open card is drawn");
    assert.equal(at("opened: the chip is drawn").n, 1, "exactly one");
    assert.equal(at("opened: the chip is drawn").text, "bugs: 2", "with the open count");
    assert.match(at("opened: the chip is drawn").cls, /\bhas-bugs\b/, "the has-bugs class");
    assert.equal(at("opened: the chip is drawn").aria, "false", "and aria-expanded false while its bar is closed");
    assert.equal(at("opened: two more ref").n, 1, "a second and third refresh do not double the node");
    assert.equal(at("count moved: one chip").n, 1, "a count change keeps one chip");
    assert.equal(at("count moved: one chip").text, "bugs: 5", "repainted with the new count");
    assert.equal(at("bar open").aria, "true", "an open bar is aria-expanded true");
    assert.match(at("bar open").cls, /\bis-open\b/, "and draws the open class");
    assert.equal(at("rebuild: the open card lost").n, 0, "the rewrite really did take the chip away");
    assert.equal(at("rebuild: the repaint draws").n, 1, "and the repaint puts one back");
    assert.equal(at("rebuild: the repaint draws").text, "bugs: 5", "carrying the count, not a reset");
    assert.equal(at("folded by the class").n, 0, "a fold with no row paint leaves no chip behind");
    assert.equal(at("opened by the class").n, 1, "and an open with no row paint draws one");
    assert.equal(at("opened by the class").aria, "true", "the reopened chip still knows its bar is open");
  });
});
