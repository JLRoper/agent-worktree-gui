// The board's row window: a frame draws only the worktree rows the viewport can show, plus a small overscan, and a
// scroll brings the next rows in without rebuilding the ones already on screen.
//
// WHY. Queue row 1342: the board paints every worktree row of every open project, hundreds of them, while roughly
// thirty fit on the screen. The document is one page, so every row the reader cannot see is DOM, style and layout work
// paid on every snapshot.
//
// WHAT IS DRIVEN, and it is the shipped code, not a copy: public/board/row-window.js is loaded whole (it declares only;
// every page name it uses is read at call time) and public/board/row-order.js is loaded whole beside it, so the two
// functions under test are the ones the page runs - `buildProjectRows` (the frame's builder, cut out of
// renderProjectRows) and `applyRowWindow` (the scroll's reconciler). Only the page's own paints and its four stores
// are stubs, and the DOM is a fake whose rows report a fixed height so a band can be moved by arithmetic.
//
// The facts:
//
//   1. a 900 px band over 400 rows of 30 px draws the band plus the overscan and nothing else - the rows above and
//      below it are two spacer rows whose heights stand for the rows that are not there;
//   2. a frame built over 400 rows mounts fewer rows than the band can show plus the overscan, never 400;
//   3. a scroll of 25 rows mounts the rows that came in, unmounts the ones that left, and leaves every row that is in
//      both windows the SAME node - a scroll is not a rebuild;
//   4. a second apply with nothing moved writes nothing and answers false, so a scroll that changes no window is free;
//   5. an open row inside the overscan stays mounted (its console is in it), and its detail row is the same node;
//   6. a row whose parent is above the band still reports that parent, so the grouping cannot draw it as a top-level
//      row just because its parent is not on screen.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const ROOT = new URL("..", import.meta.url);
const read = (rel) => readFileSync(new URL(rel, ROOT), "utf8").replaceAll("\r\n", "\n");
const windowSource = read("public/board/row-window.js");
const orderSource = read("public/board/row-order.js");

// ---- a fake page: elements with children, classes, a dataset and one height ------------------------------------
// One row, in layout px: the shipped fallback (ROW_WINDOW_ROW_H), so a plan made before the first measurement and
// one made after it agree and a test can do the arithmetic by hand.
const HEIGHT = 29;
class El {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.owner = doc;
    this.classes = new Set();
    this.attrs = {};
    this.dataset = {};
    this.children = [];
    this.parentNode = null;
    this.style = {
      values: {},
      setProperty(k, v) {
        this.values[k] = String(v);
      },
      getPropertyValue(k) {
        return this.values[k] || "";
      },
    };
    this.innerHTML = "";
    this.textContent = "";
  }
  get classList() {
    const cs = this.classes;
    return {
      contains: (c) => cs.has(c),
      add: (...c) => c.forEach((x) => cs.add(x)),
      remove: (...c) => c.forEach((x) => cs.delete(x)),
      toggle: (c, on) => (on === undefined ? (cs.has(c) ? cs.delete(c) : cs.add(c)) : on ? cs.add(c) : cs.delete(c)),
    };
  }
  get className() {
    return [...this.classes].join(" ");
  }
  set className(v) {
    this.classes = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  get isConnected() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return n === this.owner.documentElement;
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  get nextElementSibling() {
    if (!this.parentNode) return null;
    const s = this.parentNode.children;
    return s[s.indexOf(this) + 1] || null;
  }
  appendChild(c) {
    if (c.parentNode) c.remove();
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  insertBefore(c, ref) {
    if (c.parentNode) c.remove();
    c.parentNode = this;
    const at = ref ? this.children.indexOf(ref) : -1;
    if (at < 0) this.children.push(c);
    else this.children.splice(at, 0, c);
    return c;
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((x) => x !== this);
    this.parentNode = null;
  }
  replaceChildren() {
    for (const c of [...this.children]) c.remove();
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
  }
  getAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
  }
  hasAttribute(k) {
    return Object.prototype.hasOwnProperty.call(this.attrs, k);
  }
  removeAttribute(k) {
    delete this.attrs[k];
  }
  // The doc position the element reports to the window: a row's top is its index in the table times HEIGHT, and a
  // table starts wherever the fixture puts it. `top` is what a viewport rect reads, so the scroll is subtracted - off
  // the BACKING field, because a real rect does not read the page's scroll position.
  getBoundingClientRect() {
    const docTop = this.docTop == null ? 0 : this.docTop;
    const scroll = Number(this.owner.window._scrollY) || 0;
    return { top: docTop - scroll, height: this.rowHeight == null ? 0 : this.rowHeight, width: 0, left: 0 };
  }
  // "tr.row", ".row", "tr.detail" and comma lists of those: the shapes the two functions ask for.
  querySelectorAll(sel) {
    const parts = String(sel)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        const ok = parts.some((p) => {
          const m = /^([a-z]*)((?:\.[\w-]+)*)$/i.exec(p);
          if (!m) return false;
          const tag = m[1].toUpperCase();
          const cls = m[2].split(".").filter(Boolean);
          return (!tag || c.tagName === tag) && cls.every((x) => c.classes.has(x));
        });
        if (ok) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
}
// `innerHTML = "<tr ...>"` is how the page builds a row, so the fake reads a tag, its class and its data-key out of the
// markup. Anything else in the string is irrelevant to the window's arithmetic.
//
// `window.scrollY` IS AN ACCESSOR, not a field, so a test can count how many times the page reads the scroll position
// (queue row 1357: a frame read it once per project table). The fake element's own getBoundingClientRect reads the
// backing field, because a real rect does not read the scroll position - counting that would be the fixture talking.
function makeDoc() {
  const win = { _scrollY: 0, innerHeight: 900, scrollReads: 0, addEventListener() {} };
  Object.defineProperty(win, "scrollY", {
    get() {
      this.scrollReads += 1;
      return this._scrollY;
    },
    set(v) {
      this._scrollY = Number(v) || 0;
    },
  });
  const doc = {
    documentElement: null,
    window: win,
    createElement(tag) {
      const el = new El(tag, doc);
      Object.defineProperty(el, "innerHTML", {
        get() {
          return el._html || "";
        },
        set(html) {
          el._html = String(html);
          for (const c of [...el.children]) c.remove();
          const re = /<tr\b([^>]*)>/g;
          let m;
          while ((m = re.exec(el._html))) {
            const tr = new El("tr", doc);
            const cls = /\bclass="([^"]*)"/.exec(m[1]);
            if (cls) tr.className = cls[1];
            const key = /\bdata-key="([^"]*)"/.exec(m[1]);
            if (key) tr.dataset.key = key[1];
            const detail = /\bdata-detail="([^"]*)"/.exec(m[1]);
            if (detail) tr.dataset.detail = detail[1];
            tr.rowHeight = HEIGHT;
            el.appendChild(tr);
          }
        },
      });
      return el;
    },
    createDocumentFragment() {
      const f = new El("#fragment", doc);
      f.isFragment = true;
      return f;
    },
  };
  doc.documentElement = new El("html", doc);
  return doc;
}

// ---- the harness ----------------------------------------------------------------------------------------------
// `projects` is how many project TABLES are on the page. One is the default, because most of these facts are about
// one table; a board with several open is the shape the frame's band read is measured on (test 7). Each table starts
// where the one above it ends - `docTop` - so the same band slices each of them differently and a plan that used
// another table's slice would be visible.
function harness({ rows = 400, docTop = 0, scrollY = 0, projects = ["alpha"] } = {}) {
  const doc = makeDoc();
  doc.window.scrollY = scrollY;
  const state = {
    rows: new Map(),
    rowEls: new Map(),
    detailEls: new Map(),
    confirmEls: new Map(),
    tbodyEls: new Map(),
    expanded: new Set(),
    refreshOffers: new Map(),
    foldedParents: new Set(),
    settings: { worktreeSeconds: 5 },
  };
  const keysByProject = new Map();
  const tbodyByProject = new Map();
  let at = docTop;
  for (const project of projects) {
    const list = [];
    for (let i = 0; i < rows; i += 1) {
      const path = `/trees/${String(i).padStart(3, "0")}`;
      const key = `${project}::${path}`;
      state.rows.set(key, { project, path, name: `tree ${i}`, branch: `wt-${i}` });
      list.push(key);
    }
    keysByProject.set(project, list);
    const tbody = doc.createElement("tbody");
    tbody.docTop = at;
    at += rows * HEIGHT;
    doc.documentElement.appendChild(tbody);
    state.tbodyEls.set(project, tbody);
    tbodyByProject.set(project, tbody);
  }
  const keys = keysByProject.get(projects[0]);
  const tbody = tbodyByProject.get(projects[0]);
  // The page's frames. `scheduleRowWindowSweep` asks for one and the browser runs it later; a frame that runs inside
  // the request is a frame no test can pattern after (and the sweep's own re-entrancy guard would keep the id it was
  // handed). So the callbacks are queued and `frame()` runs the next one, exactly once.
  const frames = [];
  const ctx = {
    state,
    document: doc,
    window: doc.window,
    requestAnimationFrame: (fn) => {
      frames.push(fn);
      return frames.length;
    },
    performance: { now: () => 0 },
    keyOf: (project, path) => `${project}::${path}`,
    rowHtml: (row) => `<tr class="row" data-key="${row.project}::${row.path.replace(/\\/g, "\\\\")}">`,
    detailHtml: (row) => `<tr class="detail" data-detail="${row.project}::${row.path.replace(/\\/g, "\\\\")}">`,
    rowDrawsOpen: (key) => state.expanded.has(key),
    markUnder: (el, key) => {
      if (el && el.dataset) el.dataset.under = key;
    },
    placeInOrder: null, // filled below, from the shipped file
    syncChildGroups: () => {},
    projectDrawsOpen: () => true,
    tableHidesRow: () => false,
    wtColspan: () => 12,
    state,
    console,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  // The one shipped helper the reconciler calls to move nodes, sliced out of the file that carries it.
  const jobLine = readSource("public/board/job-line.js");
  const placeStart = jobLine.indexOf("function placeInOrder(");
  const placeEnd = jobLine.indexOf("\n}\n", placeStart);
  const placeInOrder = jobLine.slice(placeStart, placeEnd + 3);
  vm.runInContext(`${placeInOrder}\nthis.placeInOrder = placeInOrder;`, ctx);
  vm.runInContext(windowSource, ctx);
  vm.runInContext(orderSource, ctx);
  vm.runInContext("this.rowWindows = rowWindows;", ctx);
  const frame = () => {
    const fn = frames.shift();
    if (!fn) throw new Error("no frame was asked for");
    fn();
  };
  return {
    ctx,
    doc,
    state,
    tbody,
    keys,
    window: doc.window,
    projects: [...projects],
    keysOf: (project) => keysByProject.get(project) || [],
    tbodyOf: (project) => tbodyByProject.get(project) || null,
    frames,
    frame,
  };
}

function readSource(rel) {
  return read(rel);
}

// ---- 1. the window's arithmetic --------------------------------------------------------------------------------
test("a 900 px band over 400 rows of 29 px is the band plus the overscan, not the table", () => {
  const h = harness();
  const { start, end } = h.ctx.rowWindowSlice({ total: 400, rowH: HEIGHT, bodyTop: 0, band: { top: 0, bottom: 900 }, overscan: 10 });
  assert.equal(start, 0, "the first row is at the top of the band");
  // 900 px of band is 31.03 rows, so 32 rows are on screen; the overscan adds 10 rows past the bottom edge.
  assert.equal(end, 42, "the band and its one-sided overscan");
  const mid = h.ctx.rowWindowSlice({ total: 400, rowH: HEIGHT, bodyTop: 0, band: { top: 3000, bottom: 3900 }, overscan: 10 });
  assert.equal(mid.start, 93, "(3000 - 290) px is index 93, so the overscan starts there");
  assert.equal(mid.end, 145, "(3900 + 290) px is index 145");
});

test("the plan's spacers stand for every row that is not drawn", () => {
  const h = harness();
  const plan = h.ctx.rowWindowPlan("alpha", h.keys);
  assert.equal(plan.total, 400);
  assert.equal(plan.above, plan.start * HEIGHT, "the spacer above is the rows above it");
  assert.equal(plan.below, (400 - plan.end) * HEIGHT, "and the one below is the rows below it");
  assert.equal(plan.above + plan.keys.length * HEIGHT + plan.below, 400 * HEIGHT, "the three add up to the whole table");
});

// ---- 2. a frame draws the window ------------------------------------------------------------------------------
test("a frame over 400 rows builds the window plus the overscan, never the whole table", () => {
  const h = harness();
  const plan = h.ctx.rowWindowPlan("alpha", h.keys);
  const built = h.ctx.buildProjectRows("alpha", plan, h.tbody);
  assert.ok(plan.keys.length <= 44, `the plan offers ${plan.keys.length} rows, within band plus overscan`);
  assert.equal(built.built.length, plan.keys.length, "one row built per planned key");
  assert.ok(built.built.length < 60, `400 rows, ${built.built.length} drawn`);
  const rows = built.frag.querySelectorAll("tr.row");
  assert.equal(rows.length, plan.keys.length, "the fragment carries exactly the window's rows");
  const gaps = built.frag.querySelectorAll("tr.row-window-gap");
  assert.equal(gaps.length, plan.below > 0 ? 1 : 0, "the rows below the window are one spacer");
  assert.equal(built.frag.children.length, plan.keys.length + gaps.length, "nothing else is in the fragment");
});

test("the spacer's height is written on its cell, and it is hidden from assistive technology", () => {
  const h = harness();
  const plan = h.ctx.rowWindowPlan("alpha", h.keys);
  const gap = h.ctx.rowWindowGapRow("below", plan.below);
  assert.equal(gap.getAttribute("aria-hidden"), "true", "a spacer is not a row anyone reads");
  assert.equal(gap.children[0].style.height, `${plan.below}px`, "the cell carries the height");
  assert.equal(gap.children[0].getAttribute("colspan"), "12", "and spans the table");
});

// ---- 3 and 4. a scroll is a reconciliation, not a rebuild -----------------------------------------------------
test("scrolling 25 rows brings a later row in and leaves the shared rows the same nodes", () => {
  const h = harness();
  h.ctx.applyRowWindow("alpha", { keys: h.keys });
  const before = new Map(h.tbody.querySelectorAll("tr.row").map((tr) => [tr.dataset.key, tr]));
  assert.ok(before.size > 0 && before.size <= 44, `the first window mounts ${before.size} rows`);
  const laterKey = h.keys[before.size + 5];
  assert.ok(!before.has(laterKey), "the later row is not on screen yet");

  h.window.scrollY = 25 * HEIGHT; // the reader scrolls 25 rows
  const changed = h.ctx.applyRowWindow("alpha");
  assert.equal(changed, true, "the scroll moved the window");
  const after = new Map(h.tbody.querySelectorAll("tr.row").map((tr) => [tr.dataset.key, tr]));
  assert.ok(after.has(laterKey), "the later row is drawn now");
  let shared = 0;
  for (const [k, node] of after) {
    if (!before.has(k)) continue;
    shared += 1;
    assert.equal(node, before.get(k), `row ${k} was not rebuilt by the scroll`);
  }
  assert.ok(shared >= 10, `the two windows overlap, so ${shared} rows kept their node`);
  const entry = h.ctx.rowWindows.get("alpha");
  for (const k of after.keys()) {
    const i = entry.drawn.indexOf(k);
    assert.ok(i >= entry.start && i < entry.end, `row ${k} is inside the window`);
  }
});

test("a scroll that changes no window writes nothing, and a one-pixel scroll rebuilds nothing", () => {
  const h = harness();
  h.ctx.applyRowWindow("alpha", { keys: h.keys });
  // The first apply measured the rows and stored their height; the band is settled after it.
  assert.equal(h.ctx.applyRowWindow("alpha", { keys: h.keys }), false, "the same band is not a repaint");
  const before = new Map(h.tbody.querySelectorAll("tr.row").map((tr) => [tr.dataset.key, tr]));
  h.window.scrollY = 1; // a pixel of scroll, inside the overscan's slack
  h.ctx.applyRowWindow("alpha");
  const after = new Map(h.tbody.querySelectorAll("tr.row").map((tr) => [tr.dataset.key, tr]));
  for (const [k, node] of before) {
    if (!after.has(k)) continue;
    assert.equal(after.get(k), node, `row ${k} was not rebuilt by a one-pixel scroll`);
  }
});

// ---- 5. the reader's open row is never taken out from under them ----------------------------------------------
test("an open row inside the overscan keeps its node and its detail across a scroll", () => {
  const h = harness();
  const openKey = h.keys[35];
  h.state.expanded.add(openKey);
  h.ctx.applyRowWindow("alpha", { keys: h.keys });
  const row = h.tbody.querySelectorAll("tr.row").find((tr) => tr.dataset.key === openKey);
  assert.ok(row, "the open row was drawn");
  const detail = h.doc.createElement("tbody");
  detail.innerHTML = `<tr class="detail" data-detail="${openKey}">`;
  const detailEl = detail.firstElementChild;
  h.tbody.appendChild(detailEl);
  h.state.detailEls.set(openKey, detailEl);

  h.window.scrollY = 8 * HEIGHT; // past it, but inside the overscan
  h.ctx.applyRowWindow("alpha");
  assert.equal(h.state.rowEls.get(openKey), row, "the open row is the same node");
  assert.equal(h.tbody.querySelectorAll("tr.detail")[0], detailEl, "and its detail is where the reader left it");
});

// ---- 6. the grouping still knows a row's parent when the parent is off screen ---------------------------------
test("a row whose parent is above the band still answers with that parent", () => {
  const h = harness();
  h.ctx.applyRowWindow("alpha", { keys: h.keys });
  const drawn = h.ctx.rowWindowDrawnKeys("alpha");
  assert.ok(Array.isArray(drawn), "the window answers the list the grouping must read");
  assert.equal(drawn.length, 400, "the drawn set is the whole ordered list, not the mounted rows");
  assert.equal(drawn[0], h.keys[0]);
});

test("a row outside the window is not built by a single-row paint", () => {
  const h = harness();
  h.ctx.applyRowWindow("alpha", { keys: h.keys });
  const far = h.keys[300];
  assert.equal(h.ctx.rowWindowHides("alpha", far), true, "the far row is outside the window");
  assert.equal(h.ctx.rowWindowHides("alpha", h.keys[1]), false, "and a row in the band is not");
});

// ---- 7. one frame reads the band once --------------------------------------------------------------------------
// Queue row 1357. A scroll asks for ONE frame and that frame re-plans every table the board has drawn, but each
// table's plan read `window.scrollY`/`window.innerHeight` for itself. The band is the same for all of them, and the
// read is the layout-flush one, so a board with many projects open paid it again per table per frame. The count is
// the fact: one frame, one read, whatever the number of tables.
//
// The instrument is the fixture's `window.scrollY`, an accessor: a read taken ANYWHERE in the frame is counted,
// including one the plan takes for itself, whatever name it reaches the property by.
test("one frame over three open tables reads the scroll position once", () => {
  const h = harness({ rows: 20, projects: ["alpha", "beta", "gamma"] });
  for (const project of h.projects) h.ctx.applyRowWindow(project, { keys: h.keysOf(project) });
  h.window.scrollReads = 0;
  h.ctx.scheduleRowWindowSweep();
  assert.equal(h.frames.length, 1, "the scroll asked for exactly one frame");
  h.frame();
  assert.equal(h.window.scrollReads, 1, `one frame over ${h.projects.length} tables read window.scrollY ${h.window.scrollReads} time(s)`);
});

test("a plan handed the frame's band reads no scroll position of its own", () => {
  const h = harness({ rows: 20 });
  // The band is read here, once, the way the frame reads it; what the plan does with it is the question.
  const band = h.ctx.rowWindowBand();
  h.window.scrollReads = 0;
  const plan = h.ctx.rowWindowPlan("alpha", h.keys, band);
  assert.equal(h.window.scrollReads, 0, `the plan read window.scrollY ${h.window.scrollReads} time(s) after it was handed one`);
  assert.equal(plan.start, 0, "the handed band still decides the slice");
  assert.ok(plan.keys.length > 0, "and the table still gets rows");
});

test("the frame's one reading is used by every table, and each keeps its own slice", () => {
  const h = harness({ rows: 20, projects: ["alpha", "beta", "gamma"] });
  for (const project of h.projects) h.ctx.applyRowWindow(project, { keys: h.keysOf(project) });
  h.ctx.scheduleRowWindowSweep();
  h.frame();
  const band = h.ctx.rowWindowBand();
  // The tables are stacked, so one band cuts them differently: the first is inside it, the last is barely reached.
  for (const project of h.projects) {
    const entry = h.ctx.rowWindows.get(project);
    const want = h.ctx.rowWindowPlan(project, h.keysOf(project), band);
    assert.equal(entry.start, want.start, `${project} starts where the band reaches its own table`);
    assert.equal(entry.end, want.end, `${project} ends where the band leaves its own table`);
  }
  assert.notDeepEqual(
    [h.ctx.rowWindows.get("alpha").start, h.ctx.rowWindows.get("alpha").end],
    [h.ctx.rowWindows.get("gamma").start, h.ctx.rowWindows.get("gamma").end],
    "the tables really are sliced differently, so a shared slice cannot pass this",
  );
});
