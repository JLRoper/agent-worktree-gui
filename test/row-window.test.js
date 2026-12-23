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
  // The other end of the same list: the row window keeps one spacer at each end of the table and re-asserts both
  // (queue row 1446), so a fixture that cannot answer the last child cannot see the defect.
  get lastElementChild() {
    return this.children[this.children.length - 1] || null;
  }
  // The parent element, which is what the plan's scrollport walk climbs (queue row 1364). A fragment is not an
  // element, and the root answers null.
  get parentElement() {
    const p = this.parentNode || null;
    return p && p.tagName !== "#FRAGMENT" ? p : null;
  }
  get nextElementSibling() {
    if (!this.parentNode) return null;
    const s = this.parentNode.children;
    return s[s.indexOf(this) + 1] || null;
  }
  appendChild(c) {
    if (c.parentNode) c.remove();
    c.parentNode = this;
    // A node in a pane is in that pane's content coordinates (queue row 1364): the fake hands the pane down so a
    // row's rect is the pane's box plus the row's own offset minus the pane's scroll.
    if (this.pane && !c.pane) c.pane = this.pane;
    this.children.push(c);
    return c;
  }
  insertBefore(c, ref) {
    if (c.parentNode) c.remove();
    c.parentNode = this;
    if (this.pane && !c.pane) c.pane = this.pane;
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
    // Counted, so a test can say how many geometry reads a frame took (queue row 1372). A real page pays a layout
    // flush for one of these after any write; the fixture makes the COUNT the fact.
    this.owner.rectReads = (this.owner.rectReads || 0) + 1;
    const docTop = this.docTop == null ? 0 : this.docTop;
    const scroll = Number(this.owner.window._scrollY) || 0;
    // A pane's box is where the pane sits in the window; a node INSIDE a pane is that box plus the node's own
    // content offset minus the pane's scroll (queue row 1364). An element outside a pane is the page's, as before.
    const pane = this.pane || null;
    const top = pane
      ? (Number(pane.docTop) || 0) - scroll - (Number(pane.scrollTop) || 0) + (Number(docTop) || 0)
      : docTop - scroll;
    const height = this.rowHeight == null ? 0 : this.rowHeight;
    return { top, bottom: top + height, height, width: 0, left: 0, right: 0 };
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
  // The table a tbody hangs in, its rows, and its width: the three things the row-height cache keys on (queue row
  // 1372). A real tbody has all three; the fake gives them the same meaning without a layout engine.
  closest(sel) {
    const want = String(sel || "").replace(/^\./, "").toUpperCase();
    let n = this.parentNode;
    while (n) {
      if (String(n.tagName || "").toUpperCase() === want) return n;
      n = n.parentNode;
    }
    return null;
  }
  get rows() {
    return this.children.filter((c) => String(c.tagName || "").toUpperCase() === "TR");
  }
  get clientWidth() {
    return Number(this.tableWidth) || 0;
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
    rectReads: 0,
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
//
// `pane` puts the tables in a scrollport of their own (queue row 1364): the app has two of them - the card's
// `.wt-scroll` is a vertical scroll container whenever the card is narrower than the columns' floors, and the sliver
// layout gives each folder's list one - and the reading must come from it, not from the window. The pane's box is
// `{top, height}` in the window and `scrollTop` is its own scroll, so a table in it is `top - pane scroll` down the
// screen and the page's scroll moves the whole pane.
//
// Every table is a real `table > thead + tbody` (the guard in the plan reads the header's box, and the page's tables
// all have one). The rows hang in the tbody; `theadAt` moves the header's own box, which is how a test can put a
// header on screen while the tbody's measured box is somewhere else - the reader's blank-table shape.
function harness({ rows = 400, docTop = 0, scrollY = 0, projects = ["alpha"], pane = null, theadAt = null, observers = false } = {}) {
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
  const theadByProject = new Map();
  let paneEl = null;
  let container = doc.documentElement;
  if (pane) {
    paneEl = doc.createElement("div");
    paneEl.className = "wt-scroll is-scroll";
    paneEl.overflowY = "auto";
    paneEl.clientHeight = Number(pane.height) || 0;
    paneEl.scrollHeight = (Number(pane.height) || 0) + (pane.overflow == null ? rows * HEIGHT : Number(pane.overflow));
    paneEl.docTop = Number(pane.top) || 0;
    paneEl.scrollTop = Number(pane.scrollTop) || 0;
    paneEl.rowHeight = Number(pane.height) || 0;
    doc.documentElement.appendChild(paneEl);
    container = paneEl;
  }
  let at = pane ? 0 : docTop;
  for (const project of projects) {
    const list = [];
    for (let i = 0; i < rows; i += 1) {
      const path = `/trees/${String(i).padStart(3, "0")}`;
      const key = `${project}::${path}`;
      state.rows.set(key, { project, path, name: `tree ${i}`, branch: `wt-${i}` });
      list.push(key);
    }
    keysByProject.set(project, list);
    const table = doc.createElement("table");
    table.tableWidth = 960;
    const thead = doc.createElement("thead");
    thead.rowHeight = 24;
    thead.docTop = theadAt == null ? at - 24 : Number(theadAt);
    table.appendChild(thead);
    const tbody = doc.createElement("tbody");
    tbody.docTop = at;
    tbody.pane = paneEl || null;
    tbody.rowHeight = rows * HEIGHT;
    table.appendChild(tbody);
    container.appendChild(table);
    theadByProject.set(project, thead);
    at += rows * HEIGHT;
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
    // The scroller walk in the plan reads a computed overflow-y (queue row 1364). The fake answers it from the
    // element's own field, which is how a test says "this div is a scrollport" without a stylesheet.
    getComputedStyle: (el) => ({ overflowY: (el && el.overflowY) || "visible" }),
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
  // The two observers a real page has and a bare vm does not (queue row 1438). A test that wants the trigger installs
  // them; a test that does not leaves them out, and the module must load and plan without either.
  let io = null;
  let ro = null;
  if (observers) {
    ctx.IntersectionObserver = class {
      constructor(cb) {
        this.cb = cb;
        this.targets = new Set();
        io = this;
      }
      observe(el) { this.targets.add(el); }
      unobserve(el) { this.targets.delete(el); }
      disconnect() { this.targets.clear(); }
    };
    ctx.ResizeObserver = class {
      constructor(cb) {
        this.cb = cb;
        this.targets = new Set();
        ro = this;
      }
      observe(el) { this.targets.add(el); }
      unobserve(el) { this.targets.delete(el); }
      disconnect() { this.targets.clear(); }
    };
  }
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
    pane: paneEl,
    theadOf: (project) => theadByProject.get(project) || null,
    window: doc.window,
    projects: [...projects],
    keysOf: (project) => keysByProject.get(project) || [],
    tbodyOf: (project) => tbodyByProject.get(project) || null,
    frames,
    frame,
    io: () => io,
    ro: () => ro,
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

// ---- 1b. the drawable filter is one pass, not one split per key (queue row 1395) --------------------------------
// The filter asks the page's one answer per key (app.js tableHidesRow), and for a row that answer is the whole
// project's chart split. The plan therefore opens ONE chart pass around its loop, so the chart sorts the project's
// rows once for the table instead of once per key. What the pass must never do is change which rows are drawable.
test("the plan opens one chart pass around its drawable filter, and closes it even when the filter throws", () => {
  const h = harness({ rows: 69 });
  const log = [];
  h.ctx.beginChartHeldPass = () => log.push("open");
  h.ctx.endChartHeldPass = () => log.push("close");
  h.ctx.tableHidesRow = (row) => {
    log.push(`ask:${row.path}`);
    return row.path.endsWith("5"); // a row the chart really holds back
  };
  const plan = h.ctx.rowWindowPlan("alpha", h.keys);
  assert.equal(log[0], "open", "the pass is opened before the first question");
  assert.equal(log[log.length - 1], "close", "and closed after the last");
  assert.equal(log.filter((e) => e === "open").length, 1, "one pass for the whole table");
  assert.equal(log.filter((e) => e === "close").length, 1);
  assert.equal(log.filter((e) => e.startsWith("ask:")).length, 69, "the filter still asks about every key");
  assert.equal(plan.drawn.length, 69 - h.keys.filter((k) => k.endsWith("5")).length, "and the pass changes no verdict");
  // A filter that throws must not leave the pass open for every later paint on the page.
  h.ctx.tableHidesRow = () => {
    throw new Error("scan-shaped failure");
  };
  assert.throws(() => h.ctx.rowWindowPlan("alpha", h.keys), /scan-shaped failure/);
  assert.equal(log[log.length - 1], "close", "the pass is closed on the way out of a throw");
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

// ---- 2b. what a repaint costs in geometry reads (queue row 1372) ------------------------------------------------
test("a repaint measures a table's row height once, not once per mounted row", () => {
  const h = harness({ rows: 40 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  const first = h.doc.rectReads;
  assert.ok(first > 10, `the first paint reads the rows it just built (${first} rects)`);
  // A queue write's refresh rebuilds every open table and re-plans it. The rows are the same strings at the same
  // width, so the height the last pass read is still the height: what is left is the plan's own table rect.
  h.doc.rectReads = 0;
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  assert.ok(h.doc.rectReads <= 2, `a repaint over the same rows took ${h.doc.rectReads} geometry reads, not ${first}`);
});

test("a row whose markup changed is measured again", () => {
  const h = harness({ rows: 40 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  const first = h.doc.rectReads;
  // One more chip in the mounted window is a wrapped strip waiting to happen: the signature moves, the median is
  // taken again rather than reused.
  const chip = h.doc.createElement("span");
  chip.className = "chip";
  h.tbody.rows[0].appendChild(chip);
  h.doc.rectReads = 0;
  h.ctx.rowWindowMeasure("alpha");
  assert.ok(h.doc.rectReads > 0, `a changed row costs a measurement again (${h.doc.rectReads} rects, the last frame took ${first})`);
});

// ---- 2c. the table's own heights, which a child group makes unequal (queue row 1485) ---------------------------
// A chart with child groups is not a table of one row height: a parent row carries the fold control, a child row hangs
// one indent in with a tick instead, and a row whose chips wrap is taller than either. The window's spacers stand for
// the rows that are not drawn, so a spacer built from ONE number is a table whose own height moves as the window moves -
// which is what the reader feels as the chart sticking and bouncing.
function giveRowsTheirOwnHeights(h, pxOfIndex, project = "alpha") {
  const byKey = new Map(h.keysOf(project).map((k, i) => [k, pxOfIndex(i)]));
  for (const tr of h.tbodyOf(project).querySelectorAll("tr.row")) {
    const px = byKey.get(tr.dataset.key);
    if (px != null) tr.rowHeight = px;
  }
  // The geometry moved the way a re-fit moves it: the signature is what says "nothing to re-read", so clearing it is the
  // test saying the boxes it read last time are not the boxes on the page now.
  const e = h.ctx.rowWindows.get(project);
  if (e) e.sig = "";
  h.ctx.rowWindowMeasure(project);
  return byKey;
}

test("a table whose rows are not one height keeps the same total as the window moves", () => {
  const h = harness({ rows: 40 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  // A child group in five: one parent row with four children under it, and the parent is the taller of the two.
  const px = giveRowsTheirOwnHeights(h, (i) => (i % 5 === 0 ? 40 : 36));
  const trueTotal = h.keys.reduce((a, k) => a + px.get(k), 0);
  const slices = new Set();
  for (const y of [0, 200, 600, 1100, 1800]) {
    h.window.scrollY = y;
    const plan = h.ctx.rowWindowPlan("alpha", h.keys);
    const drawnPx = plan.keys.reduce((a, k) => a + px.get(k), 0);
    const tbH = plan.above + drawnPx + plan.below;
    assert.ok(
      Math.abs(tbH - trueTotal) <= 1,
      `at scrollY ${y} the table stood ${tbH} px against the ${trueTotal} px of rows it holds (${plan.above} above + ${drawnPx} drawn + ${plan.below} below)`,
    );
    slices.add(`${plan.start}-${plan.end}`);
  }
  assert.ok(slices.size >= 3, `the window moved through ${slices.size} slices, so the total was measured against a moving table`);
});

test("a folded group's rows stand for no height, so the band never lands on rows nobody can see", () => {
  const h = harness({ rows: 30 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  // One parent with nine children under it, and the reader has folded it shut.
  const parent = h.keys[2];
  const kids = h.keys.slice(3, 12);
  h.ctx.childTreeOf = () => ({ parentOf: new Map(kids.map((k) => [k, parent])), childrenOf: new Map([[parent, kids]]) });
  h.state.foldedParents.add(parent);
  const px = giveRowsTheirOwnHeights(h, () => 30);
  h.window.scrollY = 900;
  const plan = h.ctx.rowWindowPlan("alpha", h.keys);
  const hidden = new Set(kids);
  const foldedBefore = h.keys.slice(0, plan.start).filter((k) => hidden.has(k)).length;
  assert.ok(plan.start > 12 && foldedBefore > 0, `the band is below the folded group (start ${plan.start}, ${foldedBefore} folded rows above it), so the case is real`);
  assert.equal(plan.above, Math.round((plan.start - foldedBefore) * (px.get(h.keys[0]) || 30)), `the ${foldedBefore} rows the fold hides stand for no height above the band`);
  assert.ok(!hidden.has(plan.keys[0]), `the window does not open on ${plan.keys[0]}, a row the fold hides`);
  assert.ok(plan.below <= (30 - plan.end) * 30, "and the rows below are a sum of rows that draw");
});

test("a resize drops every remembered row height, because a narrower board wraps the row", () => {
  const h = harness({ rows: 30 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  giveRowsTheirOwnHeights(h, () => 30);
  const e = h.ctx.rowWindows.get("alpha");
  assert.ok(e && e.heights && Number(e.heights.size) > 0, "the measure pass remembered the rows it read");
  h.ctx.onRowWindowResize();
  assert.equal(e.heights.size, 0, "and a resize drops every one of them: a row's height is a fact about this width");
});

// A WIDTH CHANGE IS NOT A RESIZE EVENT (queue row 1487). The board changes width with no window resize at all: the
// assistant rail opens and the table narrows by up to 480 px, the column re-fit widens it back, a card above is folded.
// Every entry in the height book is then a fact about a width the table no longer has, and the scroll path never
// measures, so a mid-pass frame sums its spacers from it - measured on the live board at rail width, one frame stood a
// 40 px pad on a child row that drew at 37. The entry must carry the width it was read at, and an entry stamped with
// another width must answer like a row this table has never measured: the table's mean.
test("a row height booked at another table width is not a fact about this one (queue row 1487)", () => {
  const h = harness({ rows: 60 });
  const tbody = h.tbodyOf("alpha");
  const table = tbody.parentElement;
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  // Two heights: twenty parent rows at 40 px and forty child rows at 25 px. The table's mean (30) is neither of them,
  // so a pad that falls back to the mean cannot be confused with the stale entry.
  const px = giveRowsTheirOwnHeights(h, (i) => (i < 20 ? 40 : 25));
  const e = h.ctx.rowWindows.get("alpha");
  assert.equal(e.heights.get(h.keys[0]).w, 960, "the entry carries the width it was measured at");
  assert.equal(h.ctx.rowWindowHeights("alpha", [h.keys[0]], 960)[0], 40, "and answers with that height at that width");
  h.window.scrollY = 900;
  const at960 = h.ctx.rowWindowPlan("alpha", h.keys);
  const staleAbove = h.keys.slice(0, at960.start).reduce((a, k) => a + px.get(k), 0);
  assert.ok(at960.start > 5 && at960.above === Math.round(staleAbove), `at 960 the pad above is the rows it hides (${at960.start} rows, ${at960.above} px)`);
  // The rail opens: the table is 1220 px wide with no window resize, and nothing has measured since.
  table.tableWidth = 1220;
  const mean = Number(e.avgH);
  assert.ok(mean > 25 && mean < 40, `the mean of the rows this table measured is ${mean} px`);
  assert.equal(h.ctx.rowWindowHeights("alpha", [h.keys[0]], 1220)[0], mean, "a row measured at 960 answers the mean at 1220");
  const at1220 = h.ctx.rowWindowPlan("alpha", h.keys);
  assert.equal(at1220.above, Math.round(at1220.start * mean), `the pad above stands on the mean of the rows it hides (${at1220.start} rows, ${at1220.above} px)`);
  assert.notEqual(at1220.above, Math.round(staleAbove), "the 960 px heights are not read at 1220 px");
  // The reader closes the rail again: the entries at 960 are still the facts about 960, so nothing re-measures them.
  table.tableWidth = 960;
  const back = h.ctx.rowWindowPlan("alpha", h.keys);
  assert.equal(back.above, Math.round(h.keys.slice(0, back.start).reduce((a, k) => a + px.get(k), 0)), "and closing the rail reads the 960 px heights again");
  // A measure at the new width stamps the rows it read there, and only those rows.
  table.tableWidth = 1220;
  for (const tr of tbody.querySelectorAll("tr.row")) tr.rowHeight = tr.dataset.key === h.keys[0] ? 37 : 30;
  e.sig = "";
  h.ctx.rowWindowMeasure("alpha");
  assert.equal(e.heights.get(h.keys[0]).w, 1220, "the measure stamps the width it read");
  assert.equal(Math.round(e.heights.get(h.keys[0]).h * 100) / 100, 37, "with the height it read there");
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

// ---- 7. one frame reads each scrollport's box once --------------------------------------------------------------
// Queue row 1357. A scroll asks for ONE frame and that frame re-plans every table the board has drawn, but each
// table's plan read `window.scrollY`/`window.innerHeight` for itself. The band is the same for all of them, and the
// read is the layout-flush one, so a board with many projects open paid it again per table per frame.
//
// Queue row 1364 moved the band onto the scroller the rows live in, and the page's box is now `0..innerHeight`: a
// frame over tables in the page reads NO scroll position at all, and a frame over tables in a pane reads that pane's
// box ONCE for all of them. Both numbers are asserted, because "one read per frame" is the fact this path exists to
// keep and the harder version of it is the one that shipped.
//
// The instrument is the fixture's `window.scrollY`, an accessor: a read taken ANYWHERE in the frame is counted,
// including one the plan takes for itself, whatever name it reaches the property by.
test("one frame over three open tables reads no scroll position at all", () => {
  const h = harness({ rows: 20, projects: ["alpha", "beta", "gamma"] });
  for (const project of h.projects) h.ctx.applyRowWindow(project, { keys: h.keysOf(project) });
  h.window.scrollReads = 0;
  h.ctx.scheduleRowWindowSweep();
  assert.equal(h.frames.length, 1, "the scroll asked for exactly one frame");
  h.frame();
  assert.equal(h.window.scrollReads, 0, `one frame over ${h.projects.length} tables read window.scrollY ${h.window.scrollReads} time(s)`);
});

test("a frame over two tables in one pane reads that pane's box once", () => {
  const h = harness({ rows: 20, projects: ["alpha", "beta"], pane: { top: 200, height: 300, scrollTop: 0 } });
  for (const project of h.projects) h.ctx.applyRowWindow(project, { keys: h.keysOf(project) });
  const real = h.pane.getBoundingClientRect.bind(h.pane);
  let reads = 0;
  h.pane.getBoundingClientRect = () => {
    reads += 1;
    return real();
  };
  h.ctx.scheduleRowWindowSweep();
  h.frame();
  assert.equal(reads, 1, `one frame over ${h.projects.length} tables in one pane read the pane's box ${reads} time(s)`);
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

// ---- 7b. the reading is taken before the frame, so the frame reads nothing (queue row 1385) --------------------
// The plan's own getBoundingClientRect for the table's top edge was taken from inside the sweep's callback, and a
// write that landed before that callback in the same frame - a scan repaint is one - made it a synchronous layout: a
// reconcile frame whose only work was the read measured 22.4 ms. A scroll event is dispatched before any rAF callback
// of its frame, so the boxes are read there and the frame consumes them. What has to stay true: the reading is one
// snapshot (band and table top together), it is the reading that decides the slice, and a table rebuilt between the
// event and the frame is measured again rather than sliced from the node the reading saw.
test("a scroll reads the boxes before its frame, and the frame reads none", () => {
  const h = harness({ rows: 400 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  h.window.scrollY = 1500;
  h.doc.rectReads = 0;
  h.ctx.scheduleRowWindowSweep({ read: true });
  const atAsk = h.doc.rectReads;
  assert.ok(atAsk > 0, `the scroll event read the table's box (${atAsk} rects)`);
  h.frame();
  assert.equal(h.doc.rectReads, atAsk, `the frame read ${h.doc.rectReads - atAsk} more box(es) after the event's reading`);
  // 1500 px down a table of 29 px rows, band 0..900, 10 rows of overscan either side: rows 41..93.
  const entry = h.ctx.rowWindows.get("alpha");
  assert.equal(entry.start, 41, "the slice starts where the scrolled band reaches the table");
  assert.equal(entry.end, 93, "and ends at the band plus the overscan");
});

test("a table rebuilt after the reading is measured again, never sliced from the old node", () => {
  const h = harness({ rows: 400 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  h.ctx.scheduleRowWindowSweep({ read: true });
  // A repaint replaced the table between the event and the frame: same project, new tbody, further down the page.
  const table = h.tbody.closest("table");
  const fresh = h.doc.createElement("tbody");
  fresh.docTop = 1160;
  fresh.rowHeight = 400 * HEIGHT;
  table.appendChild(fresh);
  h.state.tbodyEls.set("alpha", fresh);
  h.doc.rectReads = 0;
  h.frame();
  assert.ok(h.doc.rectReads > 0, `the frame read the node it was drawing (${h.doc.rectReads} rects), not the one the event measured`);
  const entry = h.ctx.rowWindows.get("alpha");
  assert.equal(entry.start, 0, "a table starting below the band is sliced from its own top");
  assert.equal(entry.end, 2, "and only the rows the band reaches are drawn");
});

test("one ask takes one reading, and the newest reading is the one the frame uses", () => {
  const h = harness({ rows: 400 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  h.window.scrollY = 300;
  h.ctx.scheduleRowWindowSweep({ read: true });
  h.window.scrollY = 1800;
  h.ctx.scheduleRowWindowSweep({ read: true });
  assert.equal(h.frames.length, 1, "two scroll events in one frame still ask for one frame");
  h.frame();
  const entry = h.ctx.rowWindows.get("alpha");
  const want = h.ctx.rowWindowPlan("alpha", h.keys, h.ctx.rowWindowBand(), -1800);
  assert.equal(entry.start, want.start, "the slice came from the LAST reading, not the first");
  assert.equal(entry.end, want.end, "and the frame did not keep the older one");
});

// ---- 8. the band belongs to the scroller the rows live in (queue row 1364) -------------------------------------
// THE READER'S REPORT. With two panes side by side and focus in the agents pane, the project card on the left drew
// its table header and no rows at all. The card's rows do not live in the page: `section.project > .wt-scroll` is a
// vertical scroll container the moment the card is narrower than the columns' floors (`overflow-x: auto` computes
// `overflow-y: auto`), and the sliver layout gives each folder's list its own scrollport. The plan, though, built its
// band out of the WINDOW - `window.scrollY` plus `window.innerHeight` - and put the tbody's own offset into that same
// space by adding the window's scroll to its viewport rect. For a table in a pane those two are not the same scroller:
// the band's box is not the pane's box, so the slice is cut for a viewport the reader is not looking at.
//
// The table below is the whole matrix the row asks for: the pane at its top, middle and bottom, each with the page at
// zero and with the page scrolled. The assertion is the pane's own window, computed from the pane's box by hand -
// `(paneTop - pad - bodyTop) / rowH` down to `(paneTop + paneH + pad - bodyTop) / rowH` - so a plan that reads any
// other scroller cannot pass it, and the reader's visible rows are inside the answer in every case.
function paneCase({ paneTop, paneH, paneScroll, pageY = 0 }) {
  const h = harness({ rows: 400, pane: { top: paneTop, height: paneH, scrollTop: paneScroll }, scrollY: pageY });
  const panelTop = paneTop - pageY; // the pane's box in the window, which is the space every rect is in
  const bodyTop = panelTop - paneScroll; // the tbody's viewport top: the pane, scrolled
  const first = Math.floor((panelTop - HEIGHT * 10 - bodyTop) / HEIGHT);
  const last = Math.ceil((panelTop + paneH + HEIGHT * 10 - bodyTop) / HEIGHT);
  return { h, want: { start: Math.max(0, first), end: Math.min(400, Math.max(0, last)) } };
}

test("a table inside a pane is sliced by the pane's box, not by the window's", () => {
  const cases = [
    { name: "pane at its top, page at zero", paneTop: 200, paneH: 150, paneScroll: 0, pageY: 0 },
    { name: "pane at its middle, page at zero", paneTop: 200, paneH: 150, paneScroll: 5800, pageY: 0 },
    { name: "pane at its bottom, page at zero", paneTop: 200, paneH: 150, paneScroll: 11450, pageY: 0 },
    { name: "pane at its top, page scrolled 5000", paneTop: 200, paneH: 150, paneScroll: 0, pageY: 5000 },
    { name: "pane at its middle, page scrolled 5000", paneTop: 200, paneH: 150, paneScroll: 5800, pageY: 5000 },
    { name: "pane at its bottom, page scrolled 5000", paneTop: 200, paneH: 150, paneScroll: 11450, pageY: 5000 },
  ];
  for (const c of cases) {
    const { h, want } = paneCase(c);
    const plan = h.ctx.rowWindowPlan("alpha", h.keys);
    assert.ok(plan.keys.length > 0, `${c.name}: the pane holds rows and the plan drew ${plan.keys.length} of them`);
    assert.equal(
      plan.start,
      want.start,
      `${c.name}: the pane shows rows from index ${Math.floor(c.paneScroll / HEIGHT)}; the plan starts at ${plan.start}, the pane's own window starts at ${want.start}`,
    );
    assert.equal(plan.end, want.end, `${c.name}: the plan ends at ${plan.end}, the pane's own window ends at ${want.end}`);
  }
});

test("the page's own scroll moves a pane's table with the pane: the drawn set does not change", () => {
  for (const paneScroll of [0, 5800, 11450]) {
    const atZero = paneCase({ paneTop: 200, paneH: 150, paneScroll, pageY: 0 });
    const scrolled = paneCase({ paneTop: 200, paneH: 150, paneScroll, pageY: 5000 });
    const a = atZero.h.ctx.rowWindowPlan("alpha", atZero.h.keys);
    const b = scrolled.h.ctx.rowWindowPlan("alpha", scrolled.h.keys);
    assert.equal(a.start, b.start, `pane scroll ${paneScroll}: the window's own scroll moved the drawn start from ${a.start} to ${b.start}`);
    assert.equal(a.end, b.end, `pane scroll ${paneScroll}: the window's own scroll moved the drawn end from ${a.end} to ${b.end}`);
  }
});

// ---- 9. an empty slice is never allowed to paint a blank table (queue row 1364) --------------------------------
// THE GUARD. The reader's card painted its header and nothing under it: the plan's answer was an empty slice, so the
// tbody carried one spacer standing for a whole table the reader could see the top of. Whatever puts the plan's
// measurement out of step with the header's own box - a stale tbody, a table measured before a later layout moved it -
// the failure shape must not be a blank table: when the header row is inside the band and the slice came back empty,
// the plan draws the first window instead and counts the event.
test("a header inside the band with an empty slice draws the first window and counts the guard", () => {
  // 47 rows, a 904 px band, and a tbody whose measured box is 2000 px below the band while its own header is on
  // screen at 300: the reader's screenshot, in numbers.
  const h = harness({ rows: 47, theadAt: 300 });
  h.tbody.docTop = 2000;
  const plan = h.ctx.rowWindowPlan("alpha", h.keys);
  assert.equal(plan.keys.length > 0, true, `the header is at 300 px inside a 0..904 band and the plan drew ${plan.keys.length} rows`);
  assert.equal(plan.start, 0, "the guard draws the first window");
  assert.ok(plan.keys.length >= Math.ceil(904 / HEIGHT), `the first window is at least the band's own rows (${plan.keys.length} drawn)`);
  assert.equal(h.ctx.rowWindowGuardCount(), 1, "the event is counted");
});

test("a table whose header is off screen keeps its empty slice and costs nothing", () => {
  // The guard must not undo the W2 win: a table below the fold is empty because nothing of it is on screen.
  const h = harness({ rows: 400, theadAt: 5000 });
  h.tbody.docTop = 5024;
  const plan = h.ctx.rowWindowPlan("alpha", h.keys);
  assert.equal(plan.keys.length, 0, `a table 4 screens below the fold drew ${plan.keys.length} rows`);
  assert.equal(h.ctx.rowWindowGuardCount(), 0, "and the guard did not fire for it");
});

test("a card wrapper as tall as its own table is not a scrollport, so the page still cuts the table", () => {
  // The shipped `.wt-scroll` is `overflow-y: auto` whenever the card is narrower than the columns' floors, and it is
  // exactly as tall as its table - it clips nothing. Taking it as the band's source would make every row "visible"
  // and hand the W2 win back, so it must not be one: the page is still the scroller for that card.
  const h = harness({ rows: 400, pane: { top: 0, height: 400 * HEIGHT, scrollTop: 0, overflow: 0 } });
  const plan = h.ctx.rowWindowPlan("alpha", h.keys);
  assert.equal(h.ctx.rowWindowPort(h.tbody), null, "a box that does not overflow is not the rows' scrollport");
  assert.ok(plan.keys.length > 0 && plan.keys.length <= 44, `400 rows, ${plan.keys.length} drawn - the page's window, not the whole table`);
});

// ---- 5. the box that could not be measured (queue row 1438) -----------------------------------------------------
// The reader reported the same blank table a third time with the rows in a pane: the plan wrote an empty slice and
// nothing ever re-cut it. Three facts hold the defect: a box that cannot be measured is not a viewport, a scrollport
// that answered from `display: none` is not the table's port for ever, and a snapshot of the boxes stops describing
// the page the moment a paint has rebuilt a table. Each is red on the file the two earlier rows left.
test("a table the page cannot measure is not planned into an empty slice, and the rows it had stay", () => {
  const h = harness({ rows: 40 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  const drawn = h.tbody.querySelectorAll("tr.row").length;
  assert.ok(drawn > 0, `the first paint mounts its window (${drawn} rows)`);
  // The card is folded / the pane is hidden / the section was just built and not laid out: the tbody measures zero.
  h.tbody.rowHeight = 0;
  const plan = h.ctx.rowWindowPlan("alpha", h.keys);
  assert.equal(plan.deferred, true, "a table with no box has no slice to cut");
  assert.equal(plan.keys.length, 0, "and it offers no rows to build");
  const changed = h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  assert.equal(changed, false, "the sweep writes nothing for it");
  assert.equal(h.tbody.querySelectorAll("tr.row").length, drawn, "the rows it already had are still there, not replaced by a spacer standing for all of them");
  assert.equal(h.tbody.querySelectorAll("tr.row-window-gap").length, 0, "and no spacer was written over them");
});

test("a pane that could not be measured is asked again, not answered with the page", () => {
  // `display: none` answers clientHeight 0. The answer used to be cached for the life of the tbody, so the pane that
  // came back was never the box the slice came from again.
  const h = harness({ rows: 40, pane: { top: 100, height: 0, scrollTop: 0, overflow: 40 * HEIGHT } });
  assert.equal(h.ctx.rowWindowPort(h.tbody), null, "a hidden pane is not a scrollport yet");
  h.pane.clientHeight = 200;
  h.pane.rowHeight = 200;
  assert.equal(h.ctx.rowWindowPort(h.tbody), h.pane, "once it can be measured it is the rows' port - the answer was not kept");
});

test("a paint since the snapshot makes the frame measure the table again", () => {
  // A scroll takes one reading of every box; a paint that lands before the frame rebuilds rows and moves every table
  // below them, and the page can then put a table back under the reader (the panel's own anchor does exactly that).
  // The frame must not slice the layout the reading described.
  const h = harness({ rows: 400 });
  h.tbody.docTop = 4000; // the table is four screens down the page
  h.theadOf("alpha").docTop = 3976;
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  assert.equal(h.ctx.rowWindowEntry("alpha").end, 0, "no row of it is on screen");
  h.ctx.scheduleRowWindowSweep({ read: true }); // the scroll's reading says the table is at 4000
  assert.equal(h.frames.length, 1, "the scroll asked for one frame");
  // The paint that lands in the gap writes its own book (still the empty slice), and then the page moves the table
  // back to the top - no paint, no new reading: the snapshot is all the frame has, unless it refuses it.
  h.ctx.setRowWindow("alpha", h.ctx.rowWindowPlan("alpha", h.keys), h.keys);
  h.tbody.docTop = 0;
  h.theadOf("alpha").docTop = -24;
  h.frame();
  const entry = h.ctx.rowWindowEntry("alpha");
  assert.ok(entry.end > 0, `the frame measured the table where the page has it now (it drew ${entry.end} rows from a snapshot of a page 4000 px away)`);
});

test("a drawn table entering the viewport asks for a frame with no scroll and no resize", () => {
  const h = harness({ rows: 40, observers: true });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  const io = h.io();
  assert.ok(io, "the page's observer is the module's, not the test's");
  assert.equal(io.targets.has(h.tbody), true, "the drawn table's own box is watched");
  io.cb([{ target: h.tbody, intersectionRatio: 0 }]); // seeds the node: it was off screen
  h.frames.length = 0;
  io.cb([{ target: h.tbody, intersectionRatio: 0.4 }]); // the board moved up under a fold: the table is on screen now
  assert.equal(h.frames.length, 1, "the crossing asked for one frame");
  h.frame();
  assert.ok(h.tbody.querySelectorAll("tr.row").length > 0, "and the frame drew the table");
});

test("a re-shown pane drops the port answer and asks for a measuring frame", () => {
  const h = harness({ rows: 40, observers: true, pane: { top: 100, height: 200, scrollTop: 0, overflow: 40 * HEIGHT } });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  const ro = h.ro();
  assert.ok(ro, "the scrollport is watched when it is the table's port");
  assert.equal(ro.targets.has(h.pane), true, "the pane the rows live in is the observed box");
  h.frames.length = 0;
  ro.cb([]); // the pane was re-fitted / shown again
  assert.equal(h.frames.length, 1, "the port's own size change asks for a frame");
  assert.equal(h.frames.length > 0, true, "one frame, not a storm");
});

// ---- 10. the spacer the rank moved above the rows (queue row 1446) ---------------------------------------------
// THE THIRD REPORT, REPRODUCED. The board's rank re-appends the drawn rows through `placeInOrder(tbody, want)`, and
// `want` is built from the rows on the page: the window's spacers are not in it. That helper walks backwards and its
// last wanted row has `next = null`, so it appends that row at the END of the tbody - after the bottom spacer - and
// every earlier row is then placed before it. The whole drawn set ends up BELOW the spacer that stands for the rows
// the window did not draw: the header is on screen, the body is a thousand pixels of nothing, and every count the
// page can offer (the drawn rows, the slice, the plan's total) still says the table is fine. The spacers are this
// module's, so this module keeps them at the ends of the table; `rowWindowMeasure` is the last line of the re-rank
// (board/row-order.js:399), which is what makes the repair land in the same task as the re-append.
test("a re-rank that re-appends the drawn rows leaves the spacer last, not above them", () => {
  const h = harness({ rows: 70 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  const kind = (el) => (el && el.dataset && el.dataset.windowGap ? `gap:${el.dataset.windowGap}` : "row");
  const kids = () => [...h.tbody.children].map(kind);
  assert.equal(kids().length > 3, true, "the paint drew a window");
  assert.equal(kids()[kids().length - 1], "gap:below", "the paint leaves the spacer at the bottom, standing for the hidden rows");
  // Exactly what reorder() does: the drawn rows, in order, then the module's own settle call.
  const want = [...h.tbody.children].filter((el) => el.classList.contains("row"));
  h.ctx.placeInOrder(h.tbody, want);
  h.ctx.rowWindowMeasure("alpha");
  assert.equal(kids()[0], "row", `the first child under the header is a row, not the ${kids()[0]} that stood for the rows below`);
  assert.equal(kids()[kids().length - 1], "gap:below", "and the hidden rows' spacer is still the last child");
  assert.equal(kids().filter((k) => k.startsWith("gap:")).length, 1, "one spacer, not a second one left behind");
});

// ---- 11. the pane reports itself (queue row 1446) ---------------------------------------------------------------
// When the frame does NOT come back with the reader's picture, the module has to leave the next reader the inputs
// instead of a screenshot. The record is written on the one shape that is wrong to a reader - rows to draw and
// nothing drawn under a header that is on screen - and it is inert on every ordinary paint.
test("a blank body on screen is recorded with the inputs that produced it", () => {
  // A band over the table, a stale body top handed down from a reading taken a page away: the slice comes back
  // empty and the table is visibly on screen, which is the reader's blank body by the other route (row 1438's
  // snapshot fence is what refuses that reading in the page; this is the arm that would catch it if it ever did not).
  const h = harness({ rows: 70 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  h.ctx.rowWindowBlankRecordClear();
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true, band: { top: 0, bottom: 900, port: null }, bodyTop: 5000, bodyH: 2900 });
  const rec = h.ctx.rowWindowBlankRecord();
  assert.equal(rec.length, 1, `the blank body left ${rec.length} entries`);
  const e = rec[0];
  assert.equal(e.why, "empty-slice", "the record says which shape it was");
  assert.equal(e.given, 70, "the row count the plan was given");
  assert.equal(e.drawn, 0, "and what it drew with it");
  assert.equal(e.trigger !== "", true, `the trigger is named (${e.trigger})`);
  assert.equal(e.port.el, "page", "the port answer, and which element it resolved");
  assert.equal(e.port.clientHeight > 0, true, "that element's clientHeight");
  assert.equal(e.band.bottom - e.band.top, 900, "the band the plan computed");
  assert.equal(Number.isFinite(e.tbody.top), true, "and the table's own box, which is what a screenshot cannot say");
});

test("the record stays empty while the rows are drawn where they belong", () => {
  const h = harness({ rows: 70 });
  h.ctx.rowWindowBlankRecordClear();
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  h.ctx.scheduleRowWindowSweep({ read: true, trigger: "scroll" });
  h.frame();
  h.ctx.applyRowWindow("alpha", { keys: h.keys });
  assert.equal(h.ctx.rowWindowBlankRecord().length, 0, "an ordinary paint writes nothing to the ring");
  assert.equal(h.ctx.rowWindowPadsMisplaced(h.tbody), null, "and the pads are where the module put them");
});

test("a spacer standing above the drawn rows is recorded as that shape, not as an empty table", () => {
  // The arm that names the reader's cause. A pass the module does not run itself (a foreign re-append, a build path
  // added later) can leave the bottom pad first; if the settle above ever fails to run, the record is what says so
  // instead of a fourth screenshot.
  const h = harness({ rows: 70 });
  h.ctx.applyRowWindow("alpha", { keys: h.keys, force: true });
  const plan = h.ctx.rowWindowPlan("alpha", h.keys);
  const gap = [...h.tbody.children].find((el) => el.dataset.windowGap === "below");
  assert.ok(gap, "the paint left a bottom spacer");
  h.tbody.insertBefore(gap, h.tbody.firstElementChild); // the defect, by hand
  h.ctx.rowWindowBlankRecordClear();
  assert.equal(h.ctx.rowWindowPadsMisplaced(h.tbody), "pad-first", "the order is seen as wrong");
  const rec = h.ctx.rowWindowCheckBlank("alpha", plan, null, h.tbody);
  assert.ok(rec, "and it is recorded rather than painted silently");
  assert.equal(rec.why, "pad-first", "the record names the shape");
  assert.equal(rec.port.el, "page", "with the port it resolved");
  assert.equal(rec.port.clientHeight > 0, true, "and that port's own height");
  assert.equal(rec.drawn > 0, true, `the rows were drawn (${rec.drawn}) and still nobody could see them`);
  assert.equal(rec.given, 70, "the row count the plan was given");
});
