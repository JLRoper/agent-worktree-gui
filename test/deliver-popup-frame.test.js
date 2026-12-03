// The deliverables popup's own frame and search, driven out of public/core/deliver-scopes.js.
//
// The popup serves the board, a session, a task and a wave from ONE node (scopeOf), so the frame and the search are
// one implementation and this file drives that implementation, not a copy. What it pins:
//
//   the HEAD DRAG     frameAfterDrag holds every edge of the box on the screen, and a drag never resizes it;
//   the CORNER        frameBands is console-grip's one band asked twice (frozen top edge for the height, frozen left
//                     edge for the width), frameAfterResize keeps the 280x160 floor and stops on the viewport ceiling,
//                     and a move that passed a limit draws what the release keeps;
//   the SEARCH        the Links tab's own wildcard rule (public/core/link-search.js) over a row's NAME, TITLE and
//                     TARGET, with the result count and the clear-x;
//   the REPAINT       a moved and sized frame survives setList, which is the repaint every delivery runs, for each of
//                     the four scopes - and the search box's query survives it too.
import assert from "node:assert/strict";
import test from "node:test";

await import("../public/core/link-search.js");
await import("../public/core/console-grip.js");
await import("../public/core/deliver-scopes.js");
const scopes = globalThis.wtDeliverScopes;

const VIEW = { vw: 1200, vh: 800 };
const START = { x: 100, y: 100, w: 380, h: 300 };

const at = (iso) => new Date(iso).toISOString();
const ROWS = [
  { seq: 1, kind: "file", target: "C:/tree-883/docs/reports/Recheck.HTML", title: "The recheck", at: at("2026-12-02T10:00:00Z"), task: "assistant-3#879", thread: "t-883" },
  { seq: 2, kind: "file", target: "C:/tree-883/docs/other.html", title: "", at: at("2026-12-02T11:00:00Z"), task: "assistant-3#879", thread: "t-883" },
  { seq: 3, kind: "file", target: "C:/tree-883/docs/alpha-report.html", title: "Alpha report", at: at("2026-12-02T12:00:00Z"), task: "assistant-2#879", thread: "t-other" },
  { seq: 4, kind: "image", target: "C:/tree-883/loose/nothing.PNG", title: "Screen", at: at("2026-12-02T13:00:00Z"), task: null, thread: "t-883" },
];
const MARKS = {
  "session:t-883": { seq: 999 },
  "task:assistant-3#879": { seq: 999 },
  "wave:wave_1": { seq: 999 },
  board: { seq: 999 },
};
const TASKS = "assistant-3#879,assistant-2#879";
const SEQS = (rows) => rows.map((row) => row.seq);

// ---- the head drag ------------------------------------------------------------------------------------------------
test("a head drag keeps the whole box on the screen, and never resizes it", () => {
  for (const [dx, dy] of [[-5000, 0], [5000, 0], [0, -5000], [0, 5000], [5000, 5000], [-5000, -5000]]) {
    const frame = scopes.frameAfterDrag(START, dx, dy, VIEW);
    assert.ok(frame.x >= scopes.GAP, `left edge on screen for ${dx},${dy}: ${JSON.stringify(frame)}`);
    assert.ok(frame.y >= scopes.GAP, `top edge on screen for ${dx},${dy}: ${JSON.stringify(frame)}`);
    assert.ok(frame.x + frame.w <= VIEW.vw - scopes.GAP, `right edge on screen for ${dx},${dy}: ${JSON.stringify(frame)}`);
    assert.ok(frame.y + frame.h <= VIEW.vh - scopes.GAP, `bottom edge on screen for ${dx},${dy}: ${JSON.stringify(frame)}`);
    assert.equal(frame.w, START.w, "a drag never changes the width");
    assert.equal(frame.h, START.h, "a drag never changes the height");
  }
  // The three stops the clamp has: the far right, the top, and the margin it started on.
  assert.deepEqual(scopes.frameAfterDrag(START, 5000, 0, VIEW), { x: VIEW.vw - START.w - scopes.GAP, y: 100, w: 380, h: 300 });
  assert.deepEqual(scopes.frameAfterDrag(START, 0, -5000, VIEW), { x: 100, y: scopes.GAP, w: 380, h: 300 });
  assert.deepEqual(scopes.frameAfterDrag(START, 0, 0, VIEW), { x: 100, y: 100, w: 380, h: 300 });
  // A window narrower than the box shrinks the box into it rather than leaving it hanging off an edge.
  const narrow = scopes.frameAfterDrag(START, 0, 0, { vw: 300, vh: 200 });
  assert.deepEqual(narrow, { x: scopes.GAP, y: scopes.GAP, w: 300 - scopes.GAP * 2, h: 200 - scopes.GAP * 2 });
  // AN UNSIZED LIST KEEPS THE HEIGHT THE SHEET GAVE IT. The one-row list draws 148px, under the 160px floor; a drag
  // read as the floor stopped 12px short of the bottom margin (the defect the live gate measured before this rule).
  const short = scopes.frameAfterDrag({ x: 100, y: 100, w: 380, h: 148 }, 0, 5000, VIEW);
  assert.deepEqual(short, { x: 100, y: VIEW.vh - 148 - scopes.GAP, w: 380, h: 148 });
  assert.equal(scopes.frameAfterDrag({ x: 100, y: 100, w: 380, h: 148 }, 0, -5000, VIEW).h, 148, "and the floor never grows it");
});

// ---- the corner ---------------------------------------------------------------------------------------------------
test("the corner has a sane floor, stops at the viewport ceiling, and never bounces back", () => {
  const bands = scopes.frameBands(START, VIEW);
  assert.equal(bands.w.min, scopes.MIN_W, "the width floor is the module's");
  assert.equal(bands.h.min, scopes.MIN_H, "the height floor is the module's");
  assert.equal(bands.w.room, VIEW.vw - START.x - scopes.GAP, "the width ceiling is the window under the frozen left edge");
  assert.equal(bands.h.room, VIEW.vh - START.y - scopes.GAP, "the height ceiling is the window under the frozen top edge");

  // Past the ceiling on both axes: the frame stops where the release will keep it.
  const big = scopes.frameAfterResize(START, 99999, 99999, VIEW);
  assert.deepEqual(big, { x: 100, y: 100, w: VIEW.vw - 100 - scopes.GAP, h: VIEW.vh - 100 - scopes.GAP });
  assert.deepEqual(scopes.frameAfterResize(START, 99999, 99999, VIEW), big, "the release keeps the height the move drew");

  // Past the floor on both axes: it stops at the floor, not at zero and not off the top edge.
  assert.deepEqual(scopes.frameAfterResize(START, -99999, -99999, VIEW), { x: 100, y: 100, w: 280, h: 160 });

  // A hand that comes back inside the band takes the corner back with it (the move is never accumulated).
  assert.equal(scopes.frameAfterResize(START, -50, 0, VIEW).w, 330);
  assert.equal(scopes.frameAfterResize(START, 400, 0, VIEW).w, 780);

  // A window smaller than the floor: the ceiling wins, because a box that kept the floor would leave the screen.
  const tiny = scopes.frameAfterResize(START, 0, 0, { vw: 200, vh: 140 });
  assert.deepEqual(tiny, { x: scopes.GAP, y: scopes.GAP, w: 200 - scopes.GAP * 2, h: 140 - scopes.GAP * 2 });

  // A SHORT LIST'S CORNER GROWS FROM ITS OWN TOP EDGE, never moves it. A one-row list draws 148px at y 644, which is
  // exactly the room under it in this 800px window: the ceiling stops the height there and the top edge stays 644.
  const shortDown = scopes.frameAfterResize({ x: 100, y: 644, w: 380, h: 148 }, 0, 100, VIEW);
  assert.deepEqual(shortDown, { x: 100, y: 644, w: 380, h: 148 }, "the room under the edge is the ceiling, and it is 148");
  const shortUp = scopes.frameAfterResize({ x: 100, y: 644, w: 380, h: 148 }, 0, -500, VIEW);
  assert.equal(shortUp.y, 644, "a shrink never moves the frozen top edge");
  const grown = scopes.frameAfterResize({ x: 100, y: 100, w: 380, h: 148 }, 0, 40, VIEW);
  assert.deepEqual(grown, { x: 100, y: 100, w: 380, h: 188 }, "and a hand that pulls down takes the size past the floor");
});

// ---- the search ---------------------------------------------------------------------------------------------------
test("the search matches name, title and target, with * anywhere and nothing else taken as a pattern", () => {
  const task = scopes.rowsFor(ROWS, scopes.scopeOf("task:assistant-3#879"));
  assert.deepEqual(SEQS(scopes.searchRows(task, "")), [2, 1], "no query leaves every row, in the list's own order");
  assert.deepEqual(SEQS(scopes.searchRows(task, "recheck")), [1], "the title and the target both answer");
  assert.deepEqual(SEQS(scopes.searchRows(task, "RECHECK")), [1], "the rule is case-insensitive");
  assert.deepEqual(SEQS(scopes.searchRows(task, "*check")), [1], "a leading * is any run");
  assert.deepEqual(SEQS(scopes.searchRows(task, "docs/*.html")), [2, 1], "an inner * spans the folder and the stem");
  assert.deepEqual(SEQS(scopes.searchRows(task, "*.HTML")), [2, 1], "the extension is found whatever the case");
  assert.deepEqual(SEQS(scopes.searchRows(task, "recheck.html")), [1], "a dot is a dot, not any character");
  assert.deepEqual(SEQS(scopes.searchRows(task, "(recheck")), [], "a bracket is a literal and does not throw");
  assert.deepEqual(SEQS(scopes.searchRows(task, "*")), [2, 1], "a query of * alone is no query");

  // The name the row draws is the delivered title; a row with no title is found by the tail of its path.
  assert.deepEqual(SEQS(scopes.searchRows(task, "other.html")), [2]);
  assert.deepEqual(SEQS(scopes.searchRows([ROWS[2]], "alpha")), [3]);

  // The agent, the project and the thread are NOT searchable fields: this is a narrowing of the list, not a filter of
  // every row the run ever produced.
  assert.deepEqual(SEQS(scopes.searchRows(ROWS, "assistant-3")), []);
  assert.deepEqual(SEQS(scopes.searchRows(ROWS, "t-883")), []);
});

test("the count is a result count and the clear-x says whether there is anything to clear", () => {
  assert.equal(scopes.countLine(2, 4, true), "2 of 4 rows");
  assert.equal(scopes.countLine(4, 4, false), "4 rows");
  assert.equal(scopes.countLine(1, 1, false), "1 row");
  assert.equal(scopes.countLine(0, 4, true), "0 of 4 rows");
  assert.equal(scopes.countLine(0, 0, false), "0 rows");

  const task = scopes.scopeOf("task:assistant-3#879");
  const withQuery = scopes.panelHtml(task, undefined, { entries: ROWS }, "recheck");
  assert.match(withQuery, /data-scope-search/, "the box is in the panel");
  assert.match(withQuery, /value="recheck"/, "and it carries the query it was drawn with");
  assert.match(withQuery, /data-scope-count[^>]*>1 of 2 rows</, "the count is the result count");
  assert.match(withQuery, /data-scope-search-clear[^>]*title="clear the search"/, "the clear-x is there");
  assert.doesNotMatch(withQuery, /data-scope-search-clear[^>]*disabled/, "and it is pressable while there is a query");
  assert.match(withQuery, /data-scope-grip/, "the corner grip is in the panel");
  assert.match(withQuery, /data-scope-drag="1"/, "the head carries the handle's mark");

  const atRest = scopes.panelHtml(task, undefined, { entries: ROWS }, "");
  assert.match(atRest, /data-scope-count[^>]*>2 rows</, "at rest the count is the whole list");
  assert.match(atRest, /data-scope-search-clear[^>]*disabled/, "and the clear-x is disabled, not hidden");

  // The body says WHICH zero it is: a query that hid the rows never claims the deliverables are gone.
  const hidden = scopes.panelBodyHtml(task, undefined, { entries: ROWS }, "zzz-no-such-row");
  assert.match(hidden, /no row matches "zzz-no-such-row"/);
  assert.doesNotMatch(hidden, /nothing delivered here yet/);
  const empty = scopes.panelBodyHtml(scopes.scopeOf("wave:wave_9", ""), undefined, { entries: ROWS }, "");
  assert.match(empty, /nothing delivered here yet/);
});

test("a press on the head drags, and a control or the body starts nothing", () => {
  const head = { closest: (q) => (q === "[data-scope-drag]" ? head : null) };
  assert.equal(scopes.gestureStart(head), "drag");
  const grip = { closest: (q) => (q === "[data-scope-grip]" ? grip : null) };
  assert.equal(scopes.gestureStart(grip), "resize");
  const control = { closest: (q) => (q === "[data-scope-drag]" || q === "button, input, a, select, textarea, [data-scope-close]" ? control : null) };
  assert.equal(scopes.gestureStart(control), null, "the close button is a control, not a handle");
  const input = { closest: (q) => (q === "[data-scope-drag]" || q === "button, input, a, select, textarea, [data-scope-close]" ? input : null) };
  assert.equal(scopes.gestureStart(input), null, "the search box is not a handle");
  assert.equal(scopes.gestureStart({ closest: () => null }), null, "the body is not a handle");
  assert.equal(scopes.gestureStart(null), null);
});

// ---- the repaint, through the page's own node ----------------------------------------------------------------------
// A document small enough to hold the one node the popup draws, and honest about the calls the module makes: getElement
// by id, create an element, listen for the press and the input, and read a box's rect.
function fakeElement() {
  const el = {
    id: "",
    className: "",
    hidden: true,
    innerHTML: "",
    style: {},
    dataset: {},
    attrs: {},
    offsetWidth: 380,
    offsetHeight: 300,
    parts: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute(key, value) {
      el.attrs[key] = String(value);
    },
    getAttribute(key) {
      return el.attrs[key] == null ? null : el.attrs[key];
    },
    removeAttribute(key) {
      delete el.attrs[key];
    },
    append() {},
    contains() {
      return true;
    },
    focus() {},
    querySelectorAll() {
      return [];
    },
    querySelector(sel) {
      return el.parts[sel] || null;
    },
    getBoundingClientRect() {
      return { left: 100, top: 100, right: 480, bottom: 400, width: 380, height: 300 };
    },
  };
  const clear = {
    disabled: true,
    setAttribute(key) {
      if (key === "disabled") clear.disabled = true;
    },
    removeAttribute(key) {
      if (key === "disabled") clear.disabled = false;
    },
  };
  el.parts["[data-deliver-scope-body]"] = { innerHTML: "" };
  el.parts["[data-scope-count]"] = { textContent: "" };
  el.parts["[data-scope-search]"] = { value: "", focus() {} };
  el.parts["[data-scope-search-clear]"] = clear;
  return el;
}

function fakeDocument(el) {
  const listeners = {};
  const doc = {
    documentElement: {},
    head: { appendChild() {} },
    body: { append() {} },
    listeners,
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    getElementById(id) {
      return id === "ds-pop" ? el : null;
    },
    createElement() {
      return fakeElement();
    },
    querySelectorAll() {
      return [];
    },
  };
  return doc;
}

test("a moved and sized frame survives the repaint every delivery runs, for all four scopes", (t) => {
  const el = fakeElement();
  const doc = fakeDocument(el);
  const had = Object.getOwnPropertyDescriptor(globalThis, "document");
  globalThis.document = doc;
  t.after(() => {
    if (had) Object.defineProperty(globalThis, "document", had);
    else delete globalThis.document;
  });
  assert.equal(scopes.install({ document: doc }), true);

  scopes.setList({ entries: ROWS, scopes: MARKS, seenSeq: 999 });
  const chip = (scopeText, tasks = "") => ({
    getAttribute: (key) => (key === "data-deliver-scope" ? scopeText : key === "data-deliver-tasks" ? tasks : null),
    getBoundingClientRect: () => ({ left: 60, top: 40, right: 120, bottom: 60, width: 60, height: 20 }),
  });

  // The first open places the list under its chip and leaves the size to the sheet.
  assert.deepEqual(scopes.openScope(chip("task:assistant-3#879"), doc), { kind: "task", key: "task:assistant-3#879", id: "assistant-3#879" });
  assert.equal(el.hidden, false);
  assert.equal(el.style.width, "", "an untouched list is not pinned to a height");
  assert.equal(el.style.left, "60px", "the open hugs the chip's left edge");
  assert.equal(el.style.top, "66px", "and opens under it");

  // The reader moves and sizes it, then a delivery lands (setList IS that repaint).
  scopes.frameSet({ left: 240, top: 170, w: 460, h: 300 }, { sized: true, moved: true });
  assert.deepEqual([el.style.left, el.style.top, el.style.width, el.style.height], ["240px", "170px", "460px", "300px"]);

  // The search is live, and the repaint after it keeps both the query and the frame.
  doc.listeners.input({ target: { closest: (q) => (q === "[data-scope-search]" ? { value: "recheck" } : null) } });
  const body = el.parts["[data-deliver-scope-body]"];
  assert.equal((body.innerHTML.match(/class="ap-row ds-row/g) || []).length, 1, "one row answers the query");
  assert.equal(el.parts["[data-scope-count]"].textContent, "1 of 2 rows");
  assert.equal(el.parts["[data-scope-search-clear]"].disabled, false, "the clear-x woke up");
  scopes.setList({ entries: ROWS, scopes: MARKS, seenSeq: 999 });
  assert.deepEqual([el.style.left, el.style.top, el.style.width, el.style.height], ["240px", "170px", "460px", "300px"], "a repaint does not move the frame");
  assert.equal((body.innerHTML.match(/class="ap-row ds-row/g) || []).length, 1, "a repaint does not clear the query");
  assert.equal(el.parts["[data-scope-count]"].textContent, "1 of 2 rows");

  // The clear-x puts every row back and sleeps again.
  doc.listeners.click({ preventDefault() {}, target: { closest: (q) => (q === "[data-scope-search-clear]" ? el.parts["[data-scope-search-clear]"] : null) } });
  assert.equal((body.innerHTML.match(/class="ap-row ds-row/g) || []).length, 2, "the clear draws the whole list");
  assert.equal(el.parts["[data-scope-count]"].textContent, "2 rows");
  assert.equal(el.parts["[data-scope-search-clear]"].disabled, true, "and the clear-x is disabled again");

  // The same window serves the other three scopes: opened, moved, repainted, still where the reader left it.
  const others = [
    ["session:t-883", ""],
    ["wave:wave_1", TASKS],
    ["board", ""],
  ];
  for (const [scopeText, tasks] of others) {
    scopes.openScope(chip(scopeText, tasks), doc);
    scopes.frameSet({ left: 240, top: 170, w: 460, h: 300 }, { sized: true, moved: true });
    scopes.setList({ entries: ROWS, scopes: MARKS, seenSeq: 999 });
    assert.deepEqual(
      [el.style.left, el.style.top, el.style.width, el.style.height],
      ["240px", "170px", "460px", "300px"],
      `${scopeText} keeps the frame through a repaint`,
    );
    assert.match(el.innerHTML, /data-scope-search/, `${scopeText} gets the search row`);
    assert.match(el.innerHTML, /data-scope-grip/, `${scopeText} gets the corner grip`);
    assert.match(el.innerHTML, /data-scope-drag/, `${scopeText} gets a draggable head`);
  }
  assert.deepEqual(scopes.frameOf(), { left: 240, top: 170, w: 460, h: 300, sized: true, moved: true });
});

test("a frame set beyond the window is clamped on the way in", (t) => {
  const el = fakeElement();
  const doc = fakeDocument(el);
  const had = Object.getOwnPropertyDescriptor(globalThis, "document");
  globalThis.document = doc;
  t.after(() => {
    if (had) Object.defineProperty(globalThis, "document", had);
    else delete globalThis.document;
  });
  scopes.setList({ entries: ROWS, scopes: MARKS, seenSeq: 999 });
  scopes.openScope({
    getAttribute: (key) => (key === "data-deliver-scope" ? "board" : null),
    getBoundingClientRect: () => ({ left: 60, top: 40, right: 120, bottom: 60, width: 60, height: 20 }),
  }, doc);
  const frame = scopes.frameSet({ left: 99999, top: 99999, w: 5000, h: 5000 }, { sized: true, moved: true });
  assert.ok(frame.left + frame.w <= 1200 - scopes.GAP, "a stored place cannot open off the right edge");
  assert.ok(frame.top + frame.h <= 800 - scopes.GAP, "nor off the bottom");
  assert.equal(el.style.left, `${frame.left}px`, "and the node is drawn where the module says");
});
