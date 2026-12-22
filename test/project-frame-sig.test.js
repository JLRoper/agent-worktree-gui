// THE FRAME'S OWN REPAINT (queue row 1352, plan item 2). A full frame used to rebuild every project's chip strip and
// every open project's tbody, whatever moved: 180 to 213 ms on a closed board that replaced zero nodes, 5,400 ms with
// every project open, for a frame that changes about 1.3 percent of the board.
//
// WHAT IS DRIVEN, and it is the shipped code: public/board/row-order.js is loaded whole (it declares only; every page
// name it uses is read at call time), so `projectFrameSig` and `paintProjectFromFrame` are the functions the page runs.
// Only the page's own paints and its stores are stubs, and they are counters, so "was it repainted" is a number.
//
// The facts:
//
//   1. a project the frame did not move is NOT repainted - neither its chips nor its rows - and one that moved IS;
//   2. the caret and the console scroll live in the rows: a row whose content moved is repainted (the carry runs);
//   3. the anchor is the drawn order: the same rows in a new order are repainted;
//   4. the fold is in the signature: a project the reader opens or closes is repainted;
//   5. a field that moves on its own clock (ageMs, scannedAt, live) is NOT a repaint, which is the whole win - the page
//      already treats those as not-a-change for the row detail it keeps, and the delta path patches them as `row` frames;
//   6. a project with no section, or no project object, is painted: the failure mode of the guard is the old cost, never
//      a stale row.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const ROOT = new URL("..", import.meta.url);
const orderSource = readFileSync(new URL("public/board/row-order.js", ROOT), "utf8").replaceAll("\r\n", "\n");

// A page made of counters: the stores the signature reads, and the two paints it decides between.
function page({ projects = [], rows = [], open = [], review = false } = {}) {
  const chips = [];
  const painted = [];
  const state = {
    projects: new Map(projects.map((p) => [p.name, p])),
    rows: new Map(rows.map((r) => [`${r.project}::${r.path}`, r])),
    tbodyEls: new Map(),
  };
  const openSet = new Set(open);
  // THE DRAWN ORDER, as the page's rank would hand it: the test moves it to move a row's place without touching a row.
  // It holds KEYS, and the objects are read from `state.rows` at call time, exactly as `chartDrawOrder` does - so a row
  // the frame replaced is the row the signature sees.
  let drawn = rows.map((r) => `${r.project}::${r.path}`);
  const flags = { review };
  const context = vm.createContext({
    state,
    console,
    JSON,
    Map,
    Set,
    Math,
    Number,
    String,
    Object,
    Array,
    Date,
    performance,
    window: { scrollY: 0, innerWidth: 1440 },
    document: { hidden: false, querySelector: () => null },
    // The row's own project, the fold, the modes, and the rank's order - the four things the signature reads around the
    // rows themselves.
    keyOf: (project, path) => `${project}::${path}`,
    projectDrawsOpen: (name) => openSet.has(name),
    reviewModeOn: () => flags.review,
    focusHidesRow: () => false,
    chartDrawOrder: (name) => drawn.map((k) => state.rows.get(k)).filter((r) => r && r.project === name),
    refreshChips: (name) => chips.push(name),
    renderProjectRows: (name) => painted.push(name),
  });
  vm.runInContext(orderSource, context);
  // THE TWO PAINTS ARE THE PAGE'S OWN FUNCTIONS, and `renderProjectRows` is DECLARED in this file: a stub in the context
  // object is hoisted over by that declaration, so the counters are installed AFTER the script has run. That is what
  // makes "was this project repainted" a number instead of an assertion about the DOM.
  context.renderProjectRows = (name) => painted.push(name);
  context.refreshChips = (name) => chips.push(name);
  // Every project that has a section: the tbody is what tells the guard the section exists.
  for (const p of projects) {
    const section = { _frameSig: undefined };
    const tbody = { closest: (sel) => (sel === "section.project" ? section : null) };
    state.tbodyEls.set(p.name, tbody);
  }
  return { context, state, chips, painted, openSet, flags, setOrder: (next) => (drawn = [...next]), sectionOf: (name) => state.tbodyEls.get(name).closest("section.project") };
}

const row = (project, path, extra = {}) => ({ project, path, name: path.split("/").pop(), branch: "main", verdict: "MERGED", ...extra });
const projectOf = (name) => ({ name, path: `p/${name}`, summary: { rows: 1, live: 0 } });

test("a project the frame did not move is not repainted, and the frame's own project object is what is compared", () => {
  const alpha = projectOf("alpha");
  const beta = projectOf("beta");
  const page1 = page({ projects: [alpha, beta], rows: [row("alpha", "w/a1"), row("beta", "w/b1")] });
  assert.equal(page1.context.paintProjectFromFrame("alpha", alpha), true, "the first frame paints");
  assert.equal(page1.context.paintProjectFromFrame("beta", beta), true);
  assert.deepEqual(page1.painted, ["alpha", "beta"]);
  assert.deepEqual(page1.chips, ["alpha", "beta"]);

  // A second frame, the same board.
  assert.equal(page1.context.paintProjectFromFrame("alpha", { ...alpha }), false, "an unchanged project is skipped");
  assert.equal(page1.context.paintProjectFromFrame("beta", { ...beta }), false);
  assert.deepEqual(page1.painted, ["alpha", "beta"], "nothing was repainted");
  assert.deepEqual(page1.chips, ["alpha", "beta"], "and no chip strip was rewritten");
});

test("the project's own fields are in the signature: a count that moved repaints the strip", () => {
  const alpha = projectOf("alpha");
  const page1 = page({ projects: [alpha], rows: [row("alpha", "w/a1")] });
  page1.context.paintProjectFromFrame("alpha", alpha);
  page1.painted.length = 0;
  page1.context.paintProjectFromFrame("alpha", { ...alpha, summary: { rows: 2, live: 1 } });
  assert.deepEqual(page1.painted, ["alpha"]);
});

test("a row whose content moved is repainted, so the caret and console carries run", () => {
  const alpha = projectOf("alpha");
  const page1 = page({ projects: [alpha], rows: [row("alpha", "w/a1")] });
  page1.context.paintProjectFromFrame("alpha", alpha);
  page1.painted.length = 0;
  // The row the frame carries now says something else (a verdict moved).
  page1.state.rows.set("alpha::w/a1", row("alpha", "w/a1", { verdict: "UNMERGED", ahead: 2 }));
  assert.equal(page1.context.paintProjectFromFrame("alpha", { ...alpha }), true);
  assert.deepEqual(page1.painted, ["alpha"]);
});

test("the same rows in a new order are repainted, so the anchor is re-measured", () => {
  const alpha = projectOf("alpha");
  const a1 = row("alpha", "w/a1");
  const a2 = row("alpha", "w/a2");
  const page1 = page({ projects: [alpha], rows: [a1, a2] });
  page1.context.paintProjectFromFrame("alpha", alpha);
  page1.painted.length = 0;
  // Same rows, same content: the rank moved a2 above a1.
  page1.setOrder(["alpha::w/a2", "alpha::w/a1"]);
  assert.equal(page1.context.paintProjectFromFrame("alpha", { ...alpha }), true);
  assert.deepEqual(page1.painted, ["alpha"]);
});

test("the fold is in the signature: a project the reader opens is repainted, and one they close too", () => {
  const alpha = projectOf("alpha");
  const page1 = page({ projects: [alpha], rows: [row("alpha", "w/a1")], open: [] });
  page1.context.paintProjectFromFrame("alpha", alpha);
  page1.painted.length = 0;
  page1.openSet.add("alpha"); // the reader opened it: the same frame now has rows to draw
  assert.equal(page1.context.paintProjectFromFrame("alpha", { ...alpha }), true);
  assert.deepEqual(page1.painted, ["alpha"], "an open project is drawn, so it is repainted");
  page1.painted.length = 0;
  assert.equal(page1.context.paintProjectFromFrame("alpha", { ...alpha }), false, "and then it is quiet again");
});

test("the review mode is in the signature: a filter that changes which rows are drawn repaints", () => {
  const alpha = projectOf("alpha");
  const page1 = page({ projects: [alpha], rows: [row("alpha", "w/a1")], review: false });
  page1.context.paintProjectFromFrame("alpha", alpha);
  page1.painted.length = 0;
  page1.flags.review = true; // the same board, the reviewing lane switched on
  assert.equal(page1.context.paintProjectFromFrame("alpha", { ...alpha }), true);
  assert.deepEqual(page1.painted, ["alpha"]);
});

test("a field that moves on its own clock is not a repaint", () => {
  const alpha = projectOf("alpha");
  const page1 = page({ projects: [alpha], rows: [row("alpha", "w/a1")] });
  page1.context.paintProjectFromFrame("alpha", alpha);
  page1.painted.length = 0;
  // The clock's own fields: liveness, the next-read ring, the scan stamp, a todo item's age.
  page1.state.rows.set(
    "alpha::w/a1",
    row("alpha", "w/a1", { live: { on: true }, signals: { busy: 1 }, lastAliveAt: "2026-12-21T10:00:00.000Z", ageMs: 9000, nextReadAt: "2026-12-21T10:01:00.000Z", pollSeconds: 5, scannedAt: "2026-12-21T10:00:30.000Z" }),
  );
  assert.equal(page1.context.paintProjectFromFrame("alpha", { ...alpha }), false, "the row on screen is not stale, it only ticked");
  assert.deepEqual(page1.painted, []);
});

test("a project with no section is painted, not skipped", () => {
  const ghost = projectOf("ghost");
  const page1 = page({ projects: [ghost], rows: [row("ghost", "w/g1")] });
  page1.state.tbodyEls.delete("ghost");
  assert.equal(page1.context.paintProjectFromFrame("ghost", ghost), true);
  assert.deepEqual(page1.painted, ["ghost"], "no tbody means no signature, so the old path runs");

  page1.painted.length = 0;
  assert.equal(page1.context.paintProjectFromFrame("unknown", null), null === null ? true : true);
  assert.deepEqual(page1.painted, ["unknown"], "a project the page does not hold is painted, not skipped");
});

// A REBUILT BOARD IS NOT A MOVED ONE (queue row 1398). The signature was only ever written by the frame path, so a
// board that had just been rebuilt carried none: the very next frame found 132 sections with nothing to compare and
// repainted every project - the whole cost this skip key exists to avoid. The paint writes it now, and this drives the
// two facts that makes true: the stamp IS the signature the paint drew from, and a frame that finds it paints nothing.
test("a paint stamps its section, and the frame after a rebuild finds nothing to paint", () => {
  const alpha = projectOf("alpha");
  const page1 = page({ projects: [alpha], rows: [row("alpha", "w/a1")] });
  // The page's own signature, computed before the paint so the stamp can be compared with it.
  const sig = page1.context.projectFrameSig("alpha");
  assert.equal(page1.context.stampProjectFrame("alpha"), sig, "the stamp is the page's own signature");
  assert.equal(page1.sectionOf("alpha")._frameSig, sig, "and it is written on the section the paint drew");
  assert.deepEqual(page1.painted, [], "stamping a section is not a paint");

  // A rebuild leaves a fresh section with no stamp; the frame that follows it must paint. The paint then stamps, and
  // the NEXT frame - the one that used to repaint all 132 projects - paints nothing.
  page1.sectionOf("alpha")._frameSig = undefined;
  assert.equal(page1.context.paintProjectFromFrame("alpha", alpha), true, "an unstamped section is painted");
  assert.deepEqual(page1.painted, ["alpha"]);
  assert.equal(page1.context.paintProjectFromFrame("alpha", { ...alpha }), false, "and the stamp it left skips the next");
  assert.deepEqual(page1.painted, ["alpha"]);

  // The skip is the FACTS, not the stamp: a project whose count moved still repaints through that same stamp.
  assert.equal(page1.context.paintProjectFromFrame("alpha", { ...alpha, summary: { rows: 2, live: 0 } }), true);
  assert.deepEqual(page1.painted, ["alpha", "alpha"]);
});
