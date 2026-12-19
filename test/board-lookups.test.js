// The board's per-event DOM lookups: what they cost the page, and that they still find what they found.
//
// Read from a profile of the reader's own board (a read-only second client, 60 s, 105 projects / 170 rows / a 55k-node
// page): the largest DOM costs on it were lookups BY ATTRIBUTE VALUE - `document.querySelector('[data-x="name"]')` -
// which cannot use the id/class fast paths and walk the whole document each time:
//   paintSubagents()                 250 ms a minute: one or two lookups per job, for every job, on every roster poll
//   refreshChips / refreshAgeToggle  300 ms a minute: two or three lookups on every row placed (~340 a minute)
//   pulseRow / noteEventLife         a lookup for the row and one for its age cell on every agent event, and a forced
//                                    layout (`void tr.offsetWidth`) to restart the flash
// plus a looping pulse dot that, scrolled out of view, falls off the compositor and runs on the main thread (4.5
// points of a core per dot, measured). This file drives the shipped functions over a small DOM model that counts
// document lookups and layouts, so a change that puts a whole-document walk back on one of these paths is caught here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { readStyleSheets } from "./style-sheets.js";
import { consoleSource } from "../tools/panel-testkit.mjs";

// The classic scripts in page order (public/index.html): board/console.js, then dom.js, then charts.js, then
// turns.js, then settings.js, then render-projects.js, then app.js. A classic script's names are page-wide, so a
// rule is read from the script that now carries it - the three cached lookups and the animation restart moved to
// public/dom.js in step 2 of docs/reports/module-map-2026-11-07.html, the chart's arrow (refreshTopToggle,
// paintTopToggle) to public/charts.js in step 3, the turn head's peek (refreshTurnPeek) to public/turns.js in
// step 4, and the board's child reads and re-rank (childrenMatching, boardGroups, groupBody, reorderProjects) to
// public/render-projects.js in step 7; row 530's cut 1 moved them on to public/board/project-order.js, so that
// script is read too. The ranking ticks moved to public/board/anchor.js in cut 6 of
// docs/reports/module-separation-2026-11-28.html, so that script is read too.
const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
// public/board/console.js and its four cuts, in page order.
const src = `${consoleSource()}
${page("public/dom.js")}
${page("public/charts.js")}
${page("public/turns.js")}
${page("public/board/project-order.js")}
${page("public/board/project-row.js")}
${page("public/board/row-order.js")}
${page("public/render-projects.js")}
${page("public/render-jobs.js")}
${page("public/board-scaffold.js")}
${page("public/board/bugs.js")}
${page("public/board/bugs-page.js")}
${page("public/board/anchor.js")}
${page("public/app.js")}`;

function grab(name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `the page carries ${name}()`);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return src.slice(start, end + 3);
}

// ---- a DOM model: elements by attribute, a document that counts what it is asked -------------------------------
class Node {
  constructor(attrs = {}, { cls = [] } = {}) {
    this.attrs = { ...attrs };
    this.classes = new Set(cls);
    this.children = [];
    this.hidden = false;
    this.connected = true;
    this.dataset = {};
    this.writes = 0;
    this._html = "";
    for (const [k, v] of Object.entries(attrs)) if (k.startsWith("data-")) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  getAttribute(k) {
    return k in this.attrs ? this.attrs[k] : null;
  }
  get isConnected() {
    return this.connected;
  }
  get classList() {
    const c = this.classes;
    return {
      contains: (x) => c.has(x),
      add: (...xs) => xs.forEach((x) => c.add(x)),
      remove: (...xs) => xs.forEach((x) => c.delete(x)),
      toggle: (x, on) => ((on ?? !c.has(x)) ? c.add(x) : c.delete(x)),
    };
  }
  get innerHTML() {
    return this._html;
  }
  set innerHTML(v) {
    this.writes += 1;
    this._html = String(v);
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  querySelector() {
    return null;
  }
  remove() {
    this.connected = false;
    doc.nodes = doc.nodes.filter((n) => n !== this);
  }
}

const doc = {
  nodes: [],
  queries: 0,
  scans: 0,
  // `[attr="value"]` (optionally behind a tag/class prefix) and `[attr]`, which is all these paths ask.
  querySelector(sel) {
    this.queries += 1;
    const m = /\[([\w-]+)="([^"]*)"\]/.exec(sel);
    if (!m) return null;
    return this.nodes.find((n) => n.connected && n.getAttribute(m[1]) === m[2].replace(/\\(.)/g, "$1")) || null;
  },
  querySelectorAll(sel) {
    this.scans += 1;
    const m = /^\[([\w-]+)\]$/.exec(sel);
    return m ? this.nodes.filter((n) => n.connected && n.getAttribute(m[1]) != null) : [];
  },
  add(node) {
    this.nodes.push(node);
    return node;
  },
  reset() {
    // A fresh board: whatever the last one held is out of the page, as it would be after a rebuild.
    for (const n of this.nodes) n.connected = false;
    this.nodes = [];
    this.queries = 0;
    this.scans = 0;
  },
};
const CSS = { escape: (s) => String(s).replace(/["\\]/g, "\\$&") };

// ---- paintSubagents: two passes over the page per roster poll, whatever the number of jobs -------------------------
const subs = { document: doc, CSS, Map, Set, Boolean, String };
vm.createContext(subs);
let subsLoaded = false;
function roster({ jobs = 100, withRows = [] } = {}) {
  if (!subsLoaded) {
    vm.runInContext(grab("paintSubagents"), subs);
    subsLoaded = true;
  }
  doc.reset();
  subs.state = { jobs: new Map() };
  for (let i = 0; i < jobs; i++) subs.state.jobs.set(`job-${i}`, { id: `job-${i}` });
  subs.rowsAsked = [];
  subs.subagentsForTurn = (job) => {
    subs.rowsAsked.push(job.id);
    return withRows.includes(job.id) ? [{ id: `${job.id}-child`, running: true }] : [];
  };
  subs.subagentsStripSig = (rows, key) => `sig:${key}:${rows.length}`;
  subs.subagentsHtml = (rows, key) => `<div data-subs-turn="${key}">${rows.length}</div>`;
  subs.placedAgain = [];
  subs.applySubConsoleScrolls = (el) => subs.placedAgain.push(el);
}

test("a roster poll walks the page twice, not once or twice for every job", () => {
  roster({ jobs: 100, withRows: ["job-42"] });
  const box = doc.add(new Node({ "data-subs-turn": "job-42" }));
  box.dataset.sig = "sig:job-42:1"; // already showing what the roster says
  subs.paintSubagents();
  assert.equal(doc.queries, 0, "no per-job document lookup (was one or two for each of the 100 jobs)");
  assert.equal(doc.scans, 2, "one pass for the folded tallies, one for the strips");
  assert.deepEqual(subs.rowsAsked, ["job-42"], "and only a job with a strip on the page has its rows worked out");
});

test("a folded tally still moves, and a stale strip is repainted with its child consoles put back (control)", () => {
  roster({ jobs: 10, withRows: ["job-3", "job-5"] });
  const compact = doc.add(new Node({ "data-subs-compact": "job-3" }));
  const box = doc.add(new Node({ "data-subs-turn": "job-5" }));
  box.dataset.sig = "an older roster";
  Object.defineProperty(box, "outerHTML", {
    set(html) {
      box.remove();
      const key = /data-subs-turn="([^"]+)"/.exec(html)[1];
      doc.add(new Node({ "data-subs-turn": key }));
    },
  });
  subs.paintSubagents();
  assert.match(compact.innerHTML, /1 subagent \u00b7 1 running/, "the folded tally counts the child");
  const fresh = doc.nodes.find((n) => n.getAttribute("data-subs-turn") === "job-5");
  assert.notEqual(fresh, box, "the stale strip was replaced");
  assert.equal(fresh.dataset.sig, "sig:job-5:1", "and stamped with the roster it now shows");
  assert.deepEqual(subs.placedAgain, [fresh], "its open child consoles are put back in the same task");
});

test("a turn drawn twice is painted where the per-key lookup painted it: the first node (control)", () => {
  roster({ jobs: 10, withRows: ["job-7"] });
  const first = doc.add(new Node({ "data-subs-compact": "job-7" }));
  const second = doc.add(new Node({ "data-subs-compact": "job-7" }));
  subs.paintSubagents();
  assert.equal(first.writes, 1, "the first copy got the tally");
  assert.equal(second.writes, 0, "the second was not touched, as before");
});

// ---- refreshChips: a project's nodes are kept, and an unchanged strip is not rewritten ---------------------------
// The helpers are taken only where the file has them, so the same tests can be run against a build without them.
const has = (name) => src.includes(`function ${name}(`);
const chips = { document: doc, CSS, Map, String };
vm.createContext(chips);
let chipsLoaded = false;
// `refreshChips` also repaints the rules, board, turnover, gate, landing and cleanup chips that sit in the project's
// head lines (board-scaffold.js). Every one of them is stubbed here, because these three tests measure the counts
// strip's own lookups and each chip's caching is measured on its own: the rules chip and the board chip below, and the
// landing chip in test/landing-policy.test.js. The stubs are a hand-kept list, and that is what these two checks are
// for. PR #1021 added `refreshLandingChip(name)` to refreshChips without adding it here, so all three tests died on
// `ReferenceError: refreshLandingChip is not defined` - which reads as a function nobody wrote. It is written:
// board-scaffold.js defines it and public/index.html loads that file as a classic script, so the page's refresh path
// was never broken. The checks below keep a harness gap and a source defect from looking alike.
const chipSlice = ["refreshChips", "refreshTopToggle", "paintTopToggle", ...(has("projectNode") ? ["projectNode"] : [])];
const chipStubs = {
  refreshRulesChip: () => {},
  refreshBoardChip: () => {},
  refreshTurnoverChip: () => {},
  refreshGateChip: () => {},
  refreshLandingChip: () => {},
  refreshBugsChip: () => {},
  refreshCleanupUi: () => {},
};
const chipCalls = [
  ...new Set([...grab("refreshChips").replace(/\/\/[^\n]*/g, "").matchAll(/\b(refresh[A-Z]\w*|paintRowChipPops)\s*\(/g)].map((m) => m[1])),
];

test("every chip refreshChips repaints is defined by the page, and decided by this harness", () => {
  // A name the page never defines is a source defect, and no stub may stand in for it.
  for (const name of chipCalls) {
    assert.ok(src.includes(`function ${name}(`), `refreshChips calls ${name}(), and the page's classic scripts define it: a function nobody wrote is not a harness gap`);
  }
  // A name the page defines but this slice does not carry is a decision: stub it (its own test measures it) or grab it
  // and measure it here. `paintRowChipPops` is called behind a typeof guard, so it needs neither.
  for (const name of chipCalls) {
    if (chipSlice.includes(name) || name === "paintRowChipPops") continue;
    assert.ok(typeof chipStubs[name] === "function", `refreshChips calls ${name}(): stub it in chipStubs or grab it in chipSlice`);
  }
  assert.ok(chipCalls.includes("refreshLandingChip"), "the landing chip is repainted from this path, as its neighbours are");
});

function project() {
  if (!chipsLoaded) {
    vm.runInContext(chipSlice.map(grab).join("\n"), chips);
    Object.assign(chips, chipStubs);
    chipsLoaded = true;
  }
  doc.reset();
  chips.html = "<span class=chip>3 worktrees</span>";
  chips.chipsHtml = () => chips.html;
  chips.topSlotHtml = () => ""; // nothing held back: no arrow
  const strip = doc.add(new Node({ "data-chips": "alpha" }));
  const slot = doc.add(new Node({ "data-age-slot": "alpha" }));
  return { strip, slot };
}

test("the second refresh of a project asks the document nothing", () => {
  project();
  chips.refreshChips("alpha");
  const first = doc.queries;
  assert.ok(first >= 2, "the first refresh found the strip and the age slot");
  chips.refreshChips("alpha");
  assert.equal(doc.queries, first, "the next one used the nodes it had (was two or three lookups on every row placed)");
});

test("a strip that would read the same is not rewritten; one that changed is", () => {
  const { strip } = project();
  chips.refreshChips("alpha");
  chips.refreshChips("alpha");
  assert.equal(strip.writes, 1, "written once, then left alone while chipsHtml() returns the same");
  chips.html = "<span class=chip>4 worktrees</span>";
  chips.refreshChips("alpha");
  assert.equal(strip.writes, 2, "a different strip is written");
  assert.equal(strip.innerHTML, chips.html);
});

test("a section rebuilt from scratch is found again, never painted into a detached node (control)", () => {
  const { strip } = project();
  chips.refreshChips("alpha");
  strip.remove(); // renderAll() built the section again
  const rebuilt = doc.add(new Node({ "data-chips": "alpha" }));
  chips.refreshChips("alpha");
  assert.equal(rebuilt.innerHTML, chips.html, "the new strip carries the chips");
  const other = doc.add(new Node({ "data-chips": "beta" }));
  chips.refreshChips("beta");
  assert.equal(other.innerHTML, chips.html, "and each name keeps its own node");
});

// ---- the rules chip: found once, then asked for by the node the last refresh kept -------------------------------
// The chip sits in the project's second head line and is refreshed from the same per-snapshot path as the counts
// strip, so it carries the same cost: a by-attribute lookup on every refresh would put ~2 more whole-document walks a
// minute on a 105-project board. It goes through `projectNode`'s cache and rewrites only when its signature moved.
const rulesCtx = { document: doc, CSS, Map, String, esc: (s) => String(s ?? ""), state: { projects: new Map(), bars: new Map() } };
vm.createContext(rulesCtx);
let rulesLoaded = false;
function rulesChipDom() {
  if (!rulesLoaded) {
    const names = ["projectNode", "rulesFor", "rulesBarOpen", "barsOf", "rulesChipSig", "rulesChipHtml", "refreshRulesChip"];
    vm.runInContext(names.map(grab).join("\n"), rulesCtx);
    rulesLoaded = true;
  }
  doc.reset();
  rulesCtx.state.projects.set("alpha", { name: "alpha", rules: ["one", "two"] });
  rulesCtx.state.bars = new Map();
  return doc.add(new Node({ "data-rules-chip": "alpha", "data-rules-sig": "2|0" }));
}

test("the second refresh of the rules chip asks the document nothing, and a moved count swaps it once", () => {
  const chip = rulesChipDom();
  rulesCtx.refreshRulesChip("alpha");
  assert.equal(chip.writes, 0, "a chip whose count did not move is not rewritten");
  const first = doc.queries;
  assert.equal(first, 1, "the first refresh found the chip (and cached it)");
  rulesCtx.refreshRulesChip("alpha");
  assert.equal(doc.queries, first, "the next one asked the document nothing");

  // A count that moved: one swap, and the new node carries the new signature.
  rulesCtx.state.projects.set("alpha", { name: "alpha", rules: ["one", "two", "three"] });
  Object.defineProperty(chip, "outerHTML", {
    configurable: true,
    set(html) {
      chip.remove();
      doc.add(new Node({ "data-rules-chip": "alpha", "data-rules-sig": /data-rules-sig="([^"]+)"/.exec(html)[1] }));
    },
  });
  rulesCtx.refreshRulesChip("alpha");
  const chips = doc.nodes.filter((n) => n.getAttribute("data-rules-chip") === "alpha");
  assert.equal(chips.length, 1, "the old chip is gone, not duplicated");
  assert.equal(chips[0].dataset.rulesSig, "3|0", "the new chip counts three rules");
});

// ---- the board chip: the same cache, and the count it shows is the server's own split ---------------------------
// The third chip of the project's second head line replaces a sentence that could not be pressed. It reads
// `state.projects.get(name).board`, which lib/activity.js's projectBoardSummary fills in (live entries by PID, and
// the stale count), so the chip never re-reads `.agentboard` itself. It is refreshed from the per-snapshot path, so
// it carries the rules chip's cost exactly - and must not add a second whole-document walk per refresh.
const boardCtx = {
  document: doc,
  CSS,
  Map,
  String,
  Number,
  Boolean,
  esc: (s) => String(s ?? ""),
  state: { projects: new Map(), bars: new Map() },
};
vm.createContext(boardCtx);
let boardLoaded = false;
function boardChipDom({ live = 1, dead = 2 } = {}) {
  if (!boardLoaded) {
    const names = ["projectNode", "boardOf", "boardBarOpen", "barsOf", "boardChipSig", "boardChipHtml", "refreshBoardChip"];
    vm.runInContext(names.map(grab).join("\n"), boardCtx);
    boardLoaded = true;
  }
  doc.reset();
  const entries = Array.from({ length: live }, (_, i) => ({ pid: 4100 + i, goal: `claim ${i}` }));
  boardCtx.state.projects.set("alpha", { name: "alpha", path: "/work/trees/alpha", board: { total: live + dead, live: entries, dead } });
  boardCtx.state.bars = new Map();
  return doc.add(new Node({ "data-board-chip": "alpha", "data-board-sig": `${live}|${dead}|0` }));
}

test("the board chip states the server's split, and its second refresh asks the document nothing", () => {
  const chip = boardChipDom({ live: 1, dead: 2 });
  boardCtx.refreshBoardChip("alpha");
  assert.equal(chip.writes, 0, "a chip whose count did not move is not rewritten");
  const first = doc.queries;
  assert.equal(first, 1, "the first refresh found the chip (and cached it)");
  boardCtx.refreshBoardChip("alpha");
  assert.equal(doc.queries, first, "the next one asked the document nothing");

  const html = boardCtx.boardChipHtml("alpha");
  assert.match(html, />board: 1<\/button>$/, "the live count, in the same shape as host: and rules:");
  assert.match(html, /class="btn-board is-live"/, "a live claim gets the live colour");
  assert.match(html, /data-board-project="alpha"/, "the press resolves the project, as the other two chips do");
  assert.match(html, /\(2 stale\)/, "the stale count is in the tooltip rather than a second number on the chip");

  // A count that moved: one swap, and the new node carries the new signature and the new number.
  boardCtx.state.projects.set("alpha", { name: "alpha", path: "/work/trees/alpha", board: { total: 5, live: [{ pid: 1 }, { pid: 2 }, { pid: 3 }], dead: 2 } });
  Object.defineProperty(chip, "outerHTML", {
    configurable: true,
    set(text) {
      chip.remove();
      doc.add(new Node({ "data-board-chip": "alpha", "data-board-sig": /data-board-sig="([^"]+)"/.exec(text)[1] }));
    },
  });
  boardCtx.refreshBoardChip("alpha");
  const chips = doc.nodes.filter((n) => n.getAttribute("data-board-chip") === "alpha");
  assert.equal(chips.length, 1, "the old chip is gone, not duplicated");
  assert.equal(chips[0].dataset.boardSig, "3|2|0", "the new chip counts three live claims");
});

test("a project with no board summary draws no chip, and one with no live claims reads board: 0 (control)", () => {
  boardChipDom({ live: 0, dead: 0 });
  boardCtx.state.projects.set("empty", { name: "empty", path: "/work/trees/empty" });
  assert.equal(boardCtx.boardChipHtml("empty"), "", "a record the server has not read yet draws nothing");
  const none = boardCtx.boardChipHtml("alpha");
  assert.match(none, />board: 0<\/button>$/, "no live claim is a zero, not a missing chip");
  assert.doesNotMatch(none, /is-live/, "and not the live colour");
  assert.match(none, /no live entries \(0 stale\)/, "the sentence it replaced survives in the tooltip");
});

// ---- the cleanup chip: on the same line, and asked for by the node the last refresh kept --------------------------
// The fifth chip sits in that head line and is refreshed from the same per-snapshot path as the counts strip, so it
// carries the same cost: a by-attribute lookup per refresh would put another whole-document walk on every row placed.
// It goes through `projectNode` and rewrites only when its own signature moved.
// `cleanupStateCache` is the module-level `let` the card keeps its runs in; the slice below carries the functions only,
// so the context carries the variable. Everything else the chip touches is stubbed or real by name.
const cleanupCtx = { document: doc, CSS, Map, Number, String, esc: (s) => String(s ?? ""), cleanupStateCache: null };
vm.createContext(cleanupCtx);
let cleanupLoaded = false;
// A chip node that behaves like the element it stands for: assigning `outerHTML` replaces it in the page and stamps
// the new node with the signature in the markup, which is what `refreshCleanupChip` then compares against.
class CleanupChipNode extends Node {
  set outerHTML(html) {
    this.writes += 1;
    this.remove();
    doc.add(new CleanupChipNode({ "data-cleanup-chip": "alpha", "data-cleanup-sig": /data-cleanup-sig="([^"]+)"/.exec(html)[1] }));
  }
}
function cleanupChipDom(run = null) {
  if (!cleanupLoaded) {
    const names = ["projectNode", "cleanupRuns", "cleanupOf", "cleanupChipSig", "cleanupChipHtml", "refreshCleanupChip"];
    vm.runInContext(names.map(grab).join("\n"), cleanupCtx);
    cleanupLoaded = true;
  }
  doc.reset();
  cleanupCtx.cleanupRuns().clear();
  if (run) cleanupCtx.cleanupRuns().set("alpha", run);
  // Drawn by the section render, signature and all: that is the state a refresh meets on a snapshot.
  return doc.add(new CleanupChipNode({ "data-cleanup-chip": "alpha", "data-cleanup-sig": run ? cleanupCtx.cleanupChipSig("alpha") : "idle" }));
}

test("the cleanup chip is found once, and a repaint of an unmoved run asks the document nothing", () => {
  const chip = cleanupChipDom({ phase: "armed", plan: { counts: { remove: 2, merge: 1, keep: 0, skip: 1 } } });
  cleanupCtx.refreshCleanupChip("alpha");
  assert.equal(chip.writes, 0, "a chip whose run did not move is not rewritten");
  const first = doc.queries;
  assert.equal(first, 1, "the first refresh found the chip, and kept it on the function");
  cleanupCtx.refreshCleanupChip("alpha");
  assert.equal(doc.queries, first, "the next one asked the document nothing");
  assert.equal(chip.writes, 0, "and still rewrote nothing");

  // A run that moved: one swap, and the new node carries the new state.
  cleanupCtx.cleanupRuns().set("alpha", { phase: "done", plan: { counts: { remove: 2, merge: 1, keep: 0, skip: 1 } }, run: { counts: { remove: 2, merge: 1 } } });
  cleanupCtx.refreshCleanupChip("alpha");
  const chips = doc.nodes.filter((n) => n.getAttribute("data-cleanup-chip") === "alpha");
  assert.equal(chips.length, 1, "the old chip is gone, not duplicated");
  assert.equal(chips[0].dataset.cleanupSig, "done:2:1:2::ok::", "the new chip carries the run's state (plan counts, run counts, report path, ok, step, page hint)");
  assert.equal(chip.writes, 1, "the swap was one write");
  assert.match(cleanupCtx.cleanupChipHtml("alpha"), /cleanup: 2 dropped · 1 merged/, "and it reads what it did");
});

test("a cleanup run's failing step repaints the chip, because the step and page hint travel in its signature", () => {
  // Same phase and counts as a run that ended well, but the apply failed at one row. The signature is the only thing
  // that tells the two apart, so a signature without the step would freeze the chip on "cleanup: 0 dropped".
  const chip = cleanupChipDom({ phase: "armed", plan: { counts: { remove: 2, merge: 1, keep: 0, skip: 1 } } });
  cleanupCtx.refreshCleanupChip("alpha");
  assert.equal(chip.writes, 0, "an armed plan that did not move is not rewritten");
  cleanupCtx.cleanupRuns().set("alpha", {
    phase: "error",
    plan: { counts: { remove: 2, merge: 1, keep: 0, skip: 1 } },
    step: "dropping alpha-2",
    failing: "alpha",
    error: "git worktree remove refused",
  });
  cleanupCtx.refreshCleanupChip("alpha");
  const after = doc.nodes.find((n) => n.getAttribute("data-cleanup-chip") === "alpha");
  assert.equal(after.dataset.cleanupSig, "error:2:1:::err:dropping alpha-2:", "the step is in the signature, so the chip repainted");
  assert.equal(chip.writes, 1, "one swap");
  assert.match(cleanupCtx.cleanupChipHtml("alpha"), /cleanup failed: alpha/, "and the label names the row that failed");
});

test("a rebuilt section finds the cleanup chip again, and paints the node the page holds (control)", () => {
  cleanupChipDom({ phase: "armed", plan: { counts: { remove: 2, merge: 1, keep: 0, skip: 1 } } });
  cleanupCtx.refreshCleanupChip("alpha");
  // renderAll() built the section again: the kept node is out of the page.
  doc.reset();
  const rebuilt = doc.add(new CleanupChipNode({ "data-cleanup-chip": "alpha" }));
  const before = doc.queries;
  cleanupCtx.refreshCleanupChip("alpha");
  assert.equal(doc.queries, before + 1, "the detached node was not painted into: one fresh lookup");
  assert.equal(rebuilt.writes, 1, "and the chip the page now holds is the one painted");
});

// ---- pulseRow: the row from the map, the flash restarted without a forced layout ---------------------------------
let layoutReads = 0;
class Row extends Node {
  constructor(key, cls = []) {
    super({ "data-key": key }, { cls: ["row", ...cls] });
    this.animations = [];
  }
  get offsetWidth() {
    layoutReads += 1;
    return 1200;
  }
  getAnimations() {
    return this.animations.filter((a) => this.classes.has(a.cls));
  }
}
const pulse = { document: doc, CSS, Map, setTimeout: () => 1, clearTimeout: () => {} };
vm.createContext(pulse);
let pulseLoaded = false;
function boardRow(cls = [], running = null) {
  if (!pulseLoaded) {
    const names = ["pulseRow", ...["rowNode", "restartClassAnimation"].filter(has)];
    vm.runInContext(names.map(grab).join("\n"), pulse);
    pulseLoaded = true;
  }
  doc.reset();
  layoutReads = 0;
  const tr = new Row("alpha::C:/trees/one", cls);
  if (running) tr.animations.push({ cls: "flash", animationName: "flashrow", currentTime: running });
  doc.add(tr); // the row is on the page, and in the map placeRow keeps
  pulse.state = { rowEls: new Map([["alpha::C:/trees/one", tr]]) };
  pulse.flashRowMs = () => 900;
  return tr;
}

test("a pulse finds its row in the map and forces no layout", () => {
  const tr = boardRow();
  pulse.pulseRow("alpha::C:/trees/one");
  assert.ok(tr.classes.has("flash"), "the row flashes");
  assert.equal(layoutReads, 0, "with no forced layout (was `void tr.offsetWidth` on every pulse)");
  assert.equal(doc.queries, 0, "and no walk of the document for the row");
});

test("a pulse on a row already flashing puts that flash back to its first frame", () => {
  const tr = boardRow(["flash"], 640);
  pulse.pulseRow("alpha::C:/trees/one");
  assert.equal(tr.animations[0].currentTime, 0, "the running animation restarted");
  assert.ok(tr.classes.has("flash"));
  assert.equal(layoutReads, 0, "without taking the class off and laying the page out to see it gone");
});

test("a grey flash gives way to the green one, and only a just-ended flash pays the reflow (control)", () => {
  const grey = boardRow(["flash-idle"]);
  pulse.pulseRow("alpha::C:/trees/one");
  assert.ok(!grey.classes.has("flash-idle") && grey.classes.has("flash"), "the green flash replaced the grey one");
  const ended = boardRow(["flash"]); // the class is still on, its animation has finished
  pulse.pulseRow("alpha::C:/trees/one");
  assert.ok(ended.classes.has("flash"));
  assert.equal(layoutReads, 1, "the one case that still needs the class off, a layout, and the class back");
});

test("a row the map no longer holds is found in the document, as before (control)", () => {
  const tr = boardRow();
  tr.remove(); // replaced since the map was written
  const placed = doc.add(new Row("alpha::C:/trees/one"));
  pulse.pulseRow("alpha::C:/trees/one");
  assert.ok(placed.classes.has("flash"), "the live row flashed, not the detached one");
  assert.equal(doc.queries, 1);
});

// ---- the pulse dot: paused while it is off screen ------------------------------------------------------------------
function motionSlice() {
  const start = src.indexOf("const motionDots = new Set();");
  assert.ok(start >= 0, "public/app.js carries the off-screen motion watcher");
  const fn = src.indexOf("function watchMotion(", start);
  const end = src.indexOf("\n}\n", fn);
  return src.slice(start, end + 3);
}
function motionContext(withObserver = true) {
  const io = { observed: new Set(), callback: null };
  const ctx = { Set, Array };
  if (withObserver) {
    ctx.IntersectionObserver = class {
      constructor(cb) {
        io.callback = cb;
      }
      observe(el) {
        io.observed.add(el);
      }
      unobserve(el) {
        io.observed.delete(el);
      }
    };
  }
  vm.createContext(ctx);
  vm.runInContext(`${motionSlice()}\nthis.watchMotion = watchMotion;`, ctx);
  return { ctx, io };
}
class Dot extends Node {
  constructor() {
    super({}, { cls: ["pulse-dot"] });
    this.nodeType = 1;
  }
  matches(sel) {
    return sel === ".pulse-dot";
  }
}
function card(...dots) {
  return { nodeType: 1, matches: () => false, querySelectorAll: (sel) => (sel === ".pulse-dot" ? dots : []) };
}

test("a pulse dot is watched once, paused while off screen, and let go once it has left the page", () => {
  const { ctx, io } = motionContext();
  const a = new Dot();
  const b = new Dot();
  ctx.watchMotion(card(a, b));
  ctx.watchMotion(card(a));
  assert.equal(io.observed.size, 2, "each dot observed once, however often its card is seen");
  io.callback([{ target: a, isIntersecting: false }, { target: b, isIntersecting: true }]);
  assert.ok(a.classes.has("is-offscreen"), "the dot out of view is marked, which pauses it (style.css)");
  assert.ok(!b.classes.has("is-offscreen"), "the one in view keeps animating");
  io.callback([{ target: a, isIntersecting: true }]);
  assert.ok(!a.classes.has("is-offscreen"), "and it plays again as it scrolls back in");
  a.connected = false; // its card was rebuilt
  const c = new Dot();
  ctx.watchMotion(card(c));
  assert.deepEqual([...io.observed].sort((x, y) => (x === b ? -1 : 1)), [b, c], "the detached dot was let go when the next one arrived");
});

test("with no IntersectionObserver nothing is watched and nothing breaks (control)", () => {
  const { ctx } = motionContext(false);
  const a = new Dot();
  assert.doesNotThrow(() => ctx.watchMotion(card(a)));
  assert.ok(!a.classes.has("is-offscreen"));
});

test("the stylesheet pauses an off-screen dot, and only that", () => {
  const css = readStyleSheets();
  assert.match(css, /\.live-pulse \.pulse-dot\.is-offscreen \{ animation-play-state: paused; \}/);
});

// ---- the ranking passes: the board's children, not its subtree ---------------------------------------------------
// reorderProjects ran 393 times a minute on the reader's board (it is queued after every batch of placed rows), and its
// four searches below #projects - every node under it, consoles included - were 160 ms a minute of native search.
function boardModel() {
  const el = (tag, cls, kids = []) => ({
    tag,
    cls,
    children: kids,
    matches(sel) {
      const [t, c] = sel.startsWith(".") ? ["", sel.slice(1)] : sel.split(".");
      return (!t || t === this.tag) && (!c || this.cls.split(" ").includes(c));
    },
    querySelectorAll() {
      throw new Error("a ranking pass searched a subtree");
    },
  });
  const p1 = el("section", "project");
  const p2 = el("section", "project collapsed");
  const nested = el("section", "project"); // inside a card: never one of the folder's own sections
  const body = el("div", "root-body", [el("p", "root-empty"), p1, el("div", "card", [nested]), p2]);
  const group = el("section", "root-group", [el("div", "root-head"), el("div", "root-clone"), body]);
  const host = el("main", "", [group, el("div", "board-foot")]);
  return { host, group, body, p1, p2 };
}

test("the ranking passes read the board's children: its folders, a folder's body, the body's projects", () => {
  const m = boardModel();
  const ctx = { $: (id) => (id === "projects" ? m.host : null) };
  vm.createContext(ctx);
  vm.runInContext([grab("childrenMatching"), grab("boardGroups"), grab("groupBody")].join("\n"), ctx);
  const groups = ctx.boardGroups();
  assert.equal(groups.length, 1);
  assert.equal(groups[0], m.group, "the folder, from #projects' own children");
  assert.equal(ctx.groupBody(m.group), m.body, "its body");
  const sections = ctx.childrenMatching(m.body, "section.project");
  assert.equal(sections.length, 2);
  assert.ok(sections[0] === m.p1 && sections[1] === m.p2, "and the body's own sections, in order, without a search");
  assert.equal(ctx.groupBody(null), null, "a missing folder has no body (control)");
  assert.equal(ctx.childrenMatching(null, "section.project").length, 0);
});

test("reorderProjects, tickProjectScopes and boardRoots no longer search below the host", () => {
  for (const name of ["reorderProjects", "tickProjectScopes", "boardRoots"]) {
    const body = grab(name);
    assert.doesNotMatch(body, /querySelectorAll\(/, `${name}() reads children instead of searching`);
  }
  assert.match(grab("reorderProjects"), /boardGroups\(host\)/);
});
