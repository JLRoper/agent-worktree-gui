// board/columns.js - the chart's column widths, the fit and the grips, cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is the file six open queue rows claimed at 2026-11-28. This is
// cut 7 of the eight in docs/reports/module-separation-2026-11-28.html, section 5's card for
// public/app.js: "natural widths, the column plan, the grips and the fit". Moved line for line: not
// one body was rewritten and not one call site was touched.
//
// WHAT IS HERE
//
//   the widths store        COL_WIDTHS_KEY, COL_WIDTHS_INSERTIONS, loadColWidths, colWidths and
//                           saveColWidths: what this browser remembers about the chart's columns.
//   the plan                headerCells, naturalColumnWidths, columnPlan, WT_SCROLL, fitTarget,
//                           columnSigs, columnPlans, columnSignature, projectNameOf, fitColumns,
//                           pendingFits, fitScheduled, scheduleColumnFit and fitAllColumns: the natural
//                           width of each column, the plan that fits them into the room the page has,
//                           and the signatures that keep a fit from running twice for the same table.
//   the grips               colDrag and installColumnGrips: the grip on each header edge. The drag
//                           itself (beginColumnDrag, dragColumn, endColumnDrag) stays in app.js; it
//                           reads the same `colDrag` binding, which is page-wide either way.
//   the header's pin         stickPortOf, applyStickOffset and the top bar cache: the distance the
//                           table header sticks at, measured from the scrollport it scrolls in rather
//                           than written as a constant in board-table.css (see applyStickOffset).
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   state.rows, state.projects, state.jobs, state.expanded, document, localStorage
//                           the stores the plan reads to know what each column holds.
//   esc, keyOf (core/dom-format.js), and public/app.js's own $, showNote, showBanner,
//   renderProjectRows, placeRow, refreshChips and the row width classes.
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a
// top-level `function` here is a window property and a top-level `let` (colWidths, fitScheduled,
// colDrag) is a binding every other script reads by bare name. index.html loads this file before
// app.js, and the file DECLARES ONLY - nothing here reads a `state` field or an app.js binding while
// it loads - so sitting before app.js costs nothing and cannot land in a temporal dead zone.
// public/app.js re-exports these names on window.WMApp.columns, which is the door public/charts.js,
// public/render-projects.js and public/settings.js already reach for.
//
// RE-MEASURED FROM 3bb43694. The report's card names 9,846-10,056. On this base it is 4,882-5,147: the
// report's row began at naturalColumnWidths, which would have left the widths store and the header
// cells that plan is computed from in app.js; the cut takes them with it, which is the same surface
// plus the four declarations it reads first.

const COL_WIDTHS_KEY = "wtgui.colWidths";
// Where each column that was added AFTER this storage existed sits, and how many entries a saved list has when that
// column was not there yet. A stored width list is positional, so an inserted column is one entry MISSING and every
// entry after the insertion point belongs to the column before it: each entry below splices its empty slot in, in
// age order, so a hand-set name or branch width stays on the column the reader gave it to. This used to be one
// constant for `reviewedExtra`; the Kind column is a second insertion at a different point, and a single index would
// have shifted the oldest lists in the wrong place. `null` is "measure this one", so a new column needs no width.
const COL_WIDTHS_INSERTIONS = [
  { id: "reviewedExtra", writtenBefore: 13 }, // name, branch, assistant, initiative, tip, ahead, cherry, pr, dirty, life, nextread, verdict, actions
  { id: "kind", writtenBefore: 14 }, // the same list with reviewedExtra in it: name .. nextread, verdict, actions
];

function loadColWidths() {
  const out = new Array(WT_COLS).fill(null);
  try {
    const raw = JSON.parse(localStorage.getItem(COL_WIDTHS_KEY) || "[]");
    let saved = Array.isArray(raw) ? raw : [];
    for (const { id, writtenBefore } of COL_WIDTHS_INSERTIONS) {
      const at = CHART_COLUMNS.findIndex((c) => c.id === id);
      if (at > 0 && saved.length === writtenBefore) saved = [...saved.slice(0, at), null, ...saved.slice(at)];
    }
    for (let i = 0; i < WT_COLS; i += 1) if (Number.isFinite(saved[i]) && saved[i] > 0) out[i] = Math.round(saved[i]);
  } catch {
    /* a corrupt value is the same as none */
  }
  return out;
}
let colWidths = loadColWidths();

function saveColWidths() {
  try {
    localStorage.setItem(COL_WIDTHS_KEY, JSON.stringify(colWidths));
  } catch {
    /* private mode: the widths just do not persist */
  }
}

function headerCells(table) {
  return table?.tHead?.rows?.[0] ? [...table.tHead.rows[0].cells] : [];
}

// What each column would be with nothing constraining it: the header text and every cell below it, chips and
// buttons included. Measured on a COPY of the header and the worktree rows, laid out at max-content beside the real
// table for one synchronous step and taken out again before the frame paints.
//
// Never on the real table. Its detail rows hold the agent cards, and a `white-space: pre-wrap` transcript laid out at
// max-content has no line breaks at all: a paragraph that wraps over five lines is one line, so for that one layout
// every console in the table was a fraction of its height. The browser clamps a scroll offset that no longer fits; the
// styles went back, the transcript was tall again, and the offset was not. A console following its run was painted
// near its first lines until the next streamed line or the 400 ms sweep put it back - the console that "bounces up and
// quickly back down in a split second" - and a console the reader had parked stayed wherever the clamp left it, the
// place they lost "somewhere else in the scrollbar". Every row repaint ends in a measurement (scheduleColumnFit) and a
// streaming transcript changes the table's text, so it was every few seconds (tools/verify-console-column-fit.mjs: 18
// of 18 measurements in 30 s moved a console, by 604-1139 px). A spanning row is not a column's content either: its
// unwrapped transcript used to be shared out over the columns it spans, so the split moved with what agents wrote.
function naturalColumnWidths(table) {
  const ths = headerCells(table);
  if (!ths.length || !table.parentNode) return ths.map(() => 0);
  // The copy keeps the table's own classes and inline style (its min-width in sideways-scroll mode), and sits in the
  // same wrapper, so every selector that sizes a header or a cell sizes it the same way. Only the worktree rows go in:
  // the detail and confirmation rows span every column and stand for none of them.
  const probe = table.cloneNode(false);
  if (table.tHead) probe.appendChild(table.tHead.cloneNode(true));
  const body = document.createElement("tbody");
  for (const tb of table.tBodies) {
    for (const tr of tb.rows) if (tr.classList.contains("row")) body.appendChild(tr.cloneNode(true));
  }
  probe.appendChild(body);
  probe.setAttribute("aria-hidden", "true");
  probe.style.position = "absolute";
  probe.style.left = "0";
  probe.style.top = "0";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  probe.style.tableLayout = "auto";
  probe.style.width = "max-content";
  const cells = headerCells(probe);
  for (const th of cells) th.style.width = "";
  table.parentNode.insertBefore(probe, table.nextSibling);
  const natural = cells.map((th) => Math.ceil(th.getBoundingClientRect().width));
  probe.remove();
  return natural;
}

// What the columns want turned into what they get, in px, adding up to the table's own width. `cols` is the shown
// subset of CHART_COLUMNS (indexes), so `natural`, `want` and `room` are POSITIONS on screen while the floors, the
// squeeze weights and a hand-set width are looked up by the column's stable id-position in CHART_COLUMNS. Hiding a
// column therefore neither renames a remembered width nor moves the floor onto its neighbour.
function columnPlan(natural, total, cols = CHART_COLUMNS.map((_, i) => i)) {
  const fixed = cols.map((i) => colWidths[i] != null);
  const want = natural.map((n, k) => (fixed[k] ? colWidths[cols[k]] : Math.max(COL_MIN[cols[k]], n)));
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  let spare = total - sum(want);
  if (spare > 0) {
    // Spare room belongs to the columns whose text truncates: 70/30 worktree and branch, as far as they are drawn.
    // A column the reader sized by hand is a promise, so it is skipped; with both text columns hand-set the room is
    // spread over the rest.
    // Found by ID, never by position: `reviewedExtra` sits between the two text columns now, so `cols.indexOf(1)` would
    // have handed a third of the spare room to the review chip's cell instead of to the branch.
    const namePos = cols.indexOf(CHART_COLUMNS.findIndex((c) => c.id === "name"));
    const branchPos = cols.indexOf(CHART_COLUMNS.findIndex((c) => c.id === "branch"));
    let pool = [namePos, branchPos].filter((p) => p >= 0 && !fixed[p]);
    if (!pool.length) pool = want.map((_, p) => p).filter((p) => !fixed[p]);
    if (!pool.length) pool = [0];
    if (pool.length === 1) want[pool[0]] += spare;
    else if (pool.includes(namePos) && pool.includes(branchPos)) {
      const toName = Math.round(spare * 0.7);
      want[namePos] += toName;
      want[branchPos] += spare - toName;
    } else for (const p of pool) want[p] += Math.floor(spare / pool.length);
  } else if (spare < 0) {
    // Too narrow for the content: every column gives up the same fraction of what it can spare above its floor,
    // weighted by how little that costs it. Proportional rather than one column at a time - draining the first
    // column to its floor left it clipped mid-word while its neighbour sat at its full natural width.
    let over = -spare;
    for (let pass = 0; pass < 4 && over > 0.5; pass += 1) {
      // A give weight above 1 (Cherry 1.1, Kind 1.2) says "this column reads the same squeezed", not "let it go below
      // its floor": the per-column take is capped at the slack it actually has, and `applied` is what the next pass
      // sees, so one overshooting weight can never put a header under its promised label width.
      const room = want.map((w, p) => (fixed[p] ? 0 : Math.max(0, w - COL_MIN[cols[p]]) * COL_GIVE[cols[p]]));
      const avail = sum(room);
      if (!avail) break;
      const take = Math.min(over, avail);
      let applied = 0;
      for (let p = 0; p < want.length; p += 1) {
        if (!room[p]) continue;
        const part = Math.min((room[p] / avail) * take, Math.max(0, want[p] - COL_MIN[cols[p]]));
        want[p] -= part;
        applied += part;
      }
      over -= applied;
      if (applied <= 0.5) break;
    }
    // WHAT IS LEFT IS TAKEN FROM SLACK, NEVER FROM A FLOOR. The weighted passes deliberately stop short of the
    // floors (a column that reads the same at any width gives up its room first), but four passes of a weight below
    // 1 leave a fraction of the slack behind, and the old code then scaled EVERY column - including the ones already
    // at their floors - which is how a header that was promised 109px could still render "AHEA...". `total` is at
    // least the floors' sum (fitTarget), so zeroing the remaining slack always fits exactly.
    if (over > 0.5) {
      const slack = want.map((w, p) => (fixed[p] ? 0 : Math.max(0, w - COL_MIN[cols[p]])));
      const avail = sum(slack);
      if (avail > 0) {
        const take = Math.min(over, avail);
        for (let p = 0; p < want.length; p += 1) if (slack[p]) want[p] -= (slack[p] / avail) * take;
        over -= take;
      }
    }
    // Every column at its floor and still too wide (a total below the floors' sum, which fitTarget only reports for
    // a table with no wrapper at all): scale instead of letting the table grow past its card.
    if (over > 0.5) {
      const scale = Math.min(1, total / sum(want));
      for (let p = 0; p < want.length; p += 1) want[p] = Math.max(24, Math.floor(want[p] * scale));
    }
  }
  // Integers that add up to the table's width EXACTLY. A fixed-layout table is never narrower than the sum of its
  // column widths, so a plan that rounds up is a table that grows past its card and is clipped at the card's edge —
  // which is exactly how the chart used to run under the assistant rail. When even the floors do not fit (a phone, or
  // the rail open on a narrow window) the columns give up proportionally here, down to a single pixel, and the
  // remainder lands on the leftmost column: a chart that fits always beats a column at its measured floor.
  const sumWant = sum(want);
  if (sumWant > total) {
    const scale = total / sumWant;
    for (let p = 0; p < want.length; p += 1) want[p] = Math.max(1, Math.floor(want[p] * scale));
  }
  want[0] = Math.max(1, want[0] + (total - sum(want)));
  return want;
}

// ---- how wide the split is allowed to be, and what happens when there is less room than that ----------------
// The table's box is the CARD, and the card's box is main's: the chart is planned to the width it is given. That is
// the fix for a table that painted under the docked assistant rail - the plan used to keep a narrow window's floor
// width inside a card that had just lost 480px to the rail, and a fixed-layout table cannot be narrower than the sum
// of its column widths, so it ran out of the card and the card clipped it at the rail's edge with no scrollbar to
// reach the rest.
//
// THE FLOORS ARE PROMISES NOW (the 2.6.3 audit, row 980). Every column's floor is the wider of its cell and its
// HEADER LABEL (public/charts.js CHART_COLUMNS), so a plan that scales the columns below their floors is a plan that
// clips the words a reader needs: "AHEAD / BEHIND" became "AHEA...". Below the floors the table is therefore no
// longer squeezed; the wrapper becomes a real horizontal scroller (`is-scroll`) with the table at exactly the sum of
// its floors, and the scrollbar is how the rest of the row is reached. The card itself still fits the board - the
// scroller is inside it, not the page - and the horizontal scrollbar is drawn by the page's own scrollbar rules
// (public/base.css), not by an overlay that fades.
//
// THE COLUMN READS "REMOTE" NOW (row 1206), and its floor is still 112 because the floor is the counts': the widest
// count pair is 111 while the header's six letters measure 42.7 at 10px/.07em, so nothing about the rename clips the
// header and no other column's width shifts with it.
//
// The only horizontal scroll container OUTSIDE the cards is still `main` (style.css): nothing between main and the
// table may clip sideways except this one scroller, and it only exists while the card is narrower than the floors.
const WT_SCROLL = "wt-scroll";

// The sum of the shown columns' floors, in the order they are drawn. A hidden column takes its floor with it, so a
// reader who hides the four low-value columns can bring the chart back under the card.
function columnFloorSum(cols) {
  return cols.reduce((sum, i) => sum + COL_MIN[i], 0);
}

function fitTarget(table, cols = CHART_COLUMNS.map((_, i) => i)) {
  const wrap = table.parentElement && table.parentElement.classList.contains(WT_SCROLL) ? table.parentElement : null;
  const box = Math.floor((wrap || table).clientWidth);
  // `total` is what the table is laid out at: the card's own width while the floors fit, and the floors' sum when
  // they do not. `box` stays the CARD's width either way, because that is what a spanning row and the scroller see.
  const floors = columnFloorSum(cols);
  const total = Math.max(box, floors);
  return { wrap, box, total, floors, scroll: floors > box };
}

// Measurements are only good while the cells are: a repaint that changed no text should not pay for a layout.
//
// "The cells" are the worktree rows and nothing else - exactly the set naturalColumnWidths() copies. A row that spans
// every column (a card's detail, a delete confirmation) is not a column's content, so its text cannot move the split,
// and counting it here re-measured the chart on every line an agent wrote: read on the reader's board with a read-only
// client, 31 and 45 measurements in a minute where a signature over the worktree rows changed 3 and 14 times, and
// every check built one string of the whole tbody's text, consoles included (about 250 KB; 12.7 MB a minute).
const columnSigs = new WeakMap();
// A project's last plan, kept by PROJECT rather than by node, so a board rebuild re-applies the widths instead of
// measuring them again (queue row 1398). Cleared by fitAllColumns, which is the page's "measure every table again".
const columnPlans = new Map();

function columnSignature(tbody) {
  let rows = 0;
  let text = 0;
  let chips = 0;
  for (const tr of tbody.rows) {
    if (!tr.classList.contains("row")) continue;
    rows += 1;
    text += tr.textContent.length;
    chips += tr.querySelectorAll(".sig, .chip").length;
  }
  return `${rows}:${text}:${chips}`;
}

// ---- where the table header pins ---------------------------------------------------------------
// The header is `position: sticky` (public/board-table.css), and its offset used to be the constant
// 57px - the top bar's height when the top bar was the only thing above the chart. It is not: the
// card's head sits between the two (the title line and its chips, the shas, the host / rules /
// turnover / gate / landing / board / cleanup line), it wraps at the reader's width, and bars open
// under it. A constant that lands inside that head does not pin the header under anything: it pushes
// it DOWN into the chart, over the first worktree row, which is the row the reader is about to press.
//
// So the offset is measured, and it is measured against the scrollport the header actually sticks
// in, which is not always the page:
//
//   the card's own sideways scroller   While the card is narrower than the columns' floors the
//                                      wrapper (`.wt-scroll.is-scroll`) is a scroll container, and
//                                      it is the one the header sticks in. Its top IS the head's
//                                      bottom, so the header's offset there is 0 - and the head
//                                      itself must not pin, or it would cover the chart's own
//                                      scroller with no column labels under it.
//   the page                           Otherwise `main` is not a scroll container at all
//                                      (public/board-table.css: a scroller there made every
//                                      `sticky` inside it inert, the header included) and the
//                                      viewport is the scrollport. The card's head pins under the
//                                      top bar, so the header pins at the top bar plus the head's
//                                      real height: 0 + head with no top bar, bar + head otherwise.
//
// That is why the head's height is written to the card as `--head1-h` / `--proj-head-h` and the top
// bar's to the page as `--board-top`: board-table.css reads those for the pinned head, and
// `--thead-stick-top` for the header. A wrapped chip strip, a collapsed card, a hidden column that
// changes the floors and an opened bar all move the height, so all three follow it with no second
// number to keep. `min()` against the table's own distance from the scrollport's top is a floor, not
// a number: it keeps a header from ever being pushed BELOW its own place in the layout.
//
// THE ELEMENT MEASURED IS THE TABLE, NOT THE HEADER CELLS. A `th` can already be shifted by its own
// stick when this runs, so measuring it would measure the offset we are here to correct; the table
// is never sticky and its rect is always the layout's own.
let stickBarCache = null;
const stickTables = new Set();

function stickPortOf(table) {
  // The nearest ancestor that is a scroll container, which is exactly the one the browser picks for
  // `sticky`: overflow on either axis makes both axes a scrollport.
  for (let n = table.parentElement; n && n !== document.documentElement; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.overflowX !== "visible" || cs.overflowY !== "visible") return n;
  }
  return null;
}

// The same walk, started ABOVE a wrapper: a card whose chart fits its own box is not a scrollport, so the one its
// header sticks in is whatever scrolls above it. Every card's wrapper sits in the same #projects column, so that
// answer is above all of them and a read pass asks it once for the board (queue row 1425).
function stickPortAbove(wrap, pass = null) {
  if (pass && pass.port !== undefined) return pass.port;
  let port = null;
  for (let n = wrap.parentElement; n && n !== document.documentElement; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.overflowX !== "visible" || cs.overflowY !== "visible") {
      port = n;
      break;
    }
  }
  if (pass) pass.port = port;
  return port;
}

// WHAT THE HEADER'S PIN IS MADE OF, read in one go: the card's head, the top bar, the scrollport and the table's own
// place in it. Reads only - applyStickNumbers is the write half - so a repaint can read every table's numbers in ONE
// loop and write them after (queue row 1425).
//
// `fit` is the table's own fitTarget answer where the caller has one, and it is what decides which element the header
// sticks in without a walk and without the write that used to come first: applyFitMode puts the wrapper into
// `is-scroll` exactly while the fit scrolls the chart inside it, and that class is the only rule that makes the
// wrapper a scroll container (#projects section.project > .wt-scroll.is-scroll { overflow-x: auto }).
function stickReadings(table, fit = null, pass = null) {
  const sec = table.closest("section.project");
  const heads = sec ? [...sec.querySelectorAll(":scope > .project-head")] : [];
  // One rect per head, and the title line's height taken from the same read: the two numbers are what the card is
  // told, and the second read of the first head only ever repeated the first.
  let head1 = 0;
  let headH = 0;
  for (let i = 0; i < heads.length; i += 1) {
    const h = heads[i].getBoundingClientRect().height;
    if (i === 0) head1 = h;
    headH += h;
  }
  if (!stickBarCache || !stickBarCache.isConnected) stickBarCache = document.querySelector(".topbar");
  // The top bar is one element for the whole board, so a pass reads it once rather than once a table.
  let barH;
  if (pass && pass.barH != null) barH = pass.barH;
  else {
    barH = stickBarCache ? stickBarCache.getBoundingClientRect().height : 0;
    if (pass) pass.barH = barH;
  }
  let inWrap;
  let port = null;
  if (fit && fit.wrap) {
    inWrap = fit.scroll === true;
    if (!inWrap) port = stickPortAbove(fit.wrap, pass);
  } else {
    port = stickPortOf(table);
    inWrap = port === table.parentElement;
  }
  let top = 0;
  if (!inWrap) {
    // Page coordinates on both sides: the page's own scroll moves the two rects together in the
    // viewport, and a difference taken there would follow the reader instead of the layout.
    const portTop = port ? port.getBoundingClientRect().top + window.scrollY + (parseFloat(getComputedStyle(port).borderTopWidth) || 0) : 0;
    const natural = table.getBoundingClientRect().top + window.scrollY - portTop;
    top = Math.max(0, Math.round(Math.min(barH + headH, natural)));
  }
  return { sec, heads, head1, headH, barH, top };
}

// The write half: nothing here reads the layout, so a pass that took every table's numbers in one loop writes them
// all without flushing once.
function applyStickNumbers(table, r) {
  if (!table || !table.isConnected) return;
  const want = `${r.top}px`;
  if (table.style.getPropertyValue("--thead-stick-top") !== want) table.style.setProperty("--thead-stick-top", want);
  const boardTop = `${Math.round(r.barH)}px`;
  const root = document.documentElement;
  if (root.style.getPropertyValue("--board-top") !== boardTop) root.style.setProperty("--board-top", boardTop);
  if (r.sec) {
    const h1 = `${r.heads.length ? r.head1.toFixed(1) : 0}px`;
    const hAll = `${r.headH.toFixed(1)}px`;
    if (r.sec.style.getPropertyValue("--head1-h") !== h1) r.sec.style.setProperty("--head1-h", h1);
    if (r.sec.style.getPropertyValue("--proj-head-h") !== hAll) r.sec.style.setProperty("--proj-head-h", hAll);
    // The head, and the bars under it, decide every number above. They change when a chip strip wraps or a bar
    // opens, which is not a row repaint, so they are watched rather than waited for.
    const obs = stickObserver();
    if (obs) {
      for (const el of r.heads) obs.observe(el);
      const bars = r.sec.querySelector(":scope > .proj-bars");
      if (bars) obs.observe(bars);
    }
  }
  stickTables.add(table);
}

// One table's own answer: the reads, then the writes. The ResizeObserver, and any caller outside a fit pass, takes
// this door; a pass hands the readings it already took in instead (the second argument).
function applyStickOffset(table, read = null) {
  if (!table || !table.isConnected) return;
  applyStickNumbers(table, read || stickReadings(table));
}

// One observer for the page, not one per card: a head that changes size is a head whose height the
// header's offset has to follow, and this is the only path that hears about it. Built on first use,
// not at load: the page's module harnesses load this file in a vm with no ResizeObserver in it.
let stickObs = null;

function stickObserver() {
  if (!stickObs && typeof ResizeObserver !== "undefined") {
    stickObs = new ResizeObserver(() => {
      for (const t of stickTables) if (t.isConnected) applyStickOffset(t);
      for (const t of [...stickTables]) if (!t.isConnected) stickTables.delete(t);
    });
  }
  return stickObs;
}

// ---- one read pass per repaint (queue row 1425) ---------------------------------------------------------------
//
// WHAT WAS HAPPENING. fitTarget reads the room a table has (one clientWidth) and applyStickOffset reads where its
// header pins (its card's head, the top bar, the scrollport, and the table's own place in it). Both ran per table,
// with the table before it already written: after a repaint replaces the board the first read flushes the whole
// layout, and every table after it flushes again, because the table before wrote its widths. Measured on one 691 row
// board with 132 projects open: 337.9 ms in fitTarget and 346.5 ms in applyStickOffset, 2.6 ms a table each, which is
// a layout flush and not a measurement.
//
// WHAT THIS IS. Those answers belong to the repaint, not to the table: a repaint collects every table it fits, READS
// all their boxes in one loop with nothing written in between (one flush for the board), and writes after. The two
// loops are also what a single fit runs - a pass over one table - so this file keeps one shape of the code.
let fitPass = null;

function beginFitPass() {
  if (fitPass) return null; // a nested caller joins the pass that is already open
  fitPass = { order: [], seen: new Set(), barH: null, port: undefined };
  return fitPass;
}

function collectFit(table) {
  if (!fitPass || !table || !table.isConnected || fitPass.seen.has(table)) return;
  fitPass.seen.add(table);
  fitPass.order.push(table);
}

function endFitPass(pass) {
  if (!pass || pass !== fitPass) return;
  fitPass = null;
  if (!pass.order.length) return;
  const cols = shownColumns();
  // ---- READ: every box this pass fits, in one loop, before a single write ----
  const reads = [];
  for (const table of pass.order) {
    if (!table.isConnected) continue;
    const ths = headerCells(table);
    // The header and the rows are built from the same shown set, so a table whose header does not match it is a stale
    // node (a settings change between the header paint and this fit): skip rather than measure a split for a table
    // that is about to be replaced.
    if (ths.length !== cols.length) continue;
    const tbody = table.tBodies[0];
    const fit = fitTarget(table, cols);
    if (!fit.total || !tbody) continue;
    // The signature is text, not geometry, so it costs nothing beside the box reads.
    reads.push({ table, ths, cols, tbody, fit, sig: columnSignature(tbody), stick: stickReadings(table, fit, pass) });
  }
  // ---- WRITE: everything read above, in the same order, with nothing read in between ----
  for (const r of reads) applyFit(r);
}

// One table's fit, written from the numbers the pass already read.
function applyFit({ table, ths, cols, tbody, fit, sig, stick }) {
  installColumnGrips(table);
  // Applied BEFORE the "nothing changed" return below: whether the chart scrolls is not a fact about the rows, and
  // a phone rotating changes the answer with every cell staying exactly as it was.
  applyFitMode(table, fit);
  // After the mode, because `is-scroll` is what decides which element the header sticks in, and before the
  // "nothing changed" return, because a width-only change (a rail drag, a window resize) moves the head's height
  // with every cell exactly as it was.
  applyStickOffset(table, stick);
  if (columnSigs.get(table) === sig && ths[0].style.width) return;
  columnSigs.set(table, sig);
  // A REBUILT TABLE IS NOT A CHANGED CHART (queue row 1398). Every board rebuild replaces each project's table node,
  // and a WeakMap keyed on that node cannot carry a measurement across: the new table has no signature and no width,
  // so it paid a fresh natural-width measure - a clone of the table inserted into the page and read cell by cell -
  // once per project: 132 of them in one repaint, 473 ms of the 2,559 ms it took. What the plan depends on is the
  // project's ROWS, the room they have and the column set, never the node; keyed that way, a rebuilt table whose rows,
  // width and columns are unchanged gets the widths that were applied before it and measures nothing. Anything that
  // really changes the split (a row's text, a resize, a hidden column, a hand-set width, the zoom) misses the key and
  // is measured exactly as before, and fitAllColumns clears this cache because that call means "measure again".
  const project = projectNameOf(table);
  const hand = cols.map((i) => (colWidths[i] == null ? "" : colWidths[i])).join(",");
  const planKey = `${sig}\u0000${fit.total}\u0000${fit.scroll ? "scroll" : "fit"}\u0000${cols.join(",")}\u0000${hand}`;
  const known = project ? columnPlans.get(project) : null;
  if (known && known.key === planKey) {
    applyColumnWidths(table, known.widths);
    return;
  }
  const widths = fit.scroll ? cols.map((i) => COL_MIN[i]) : columnPlan(naturalColumnWidths(table), fit.total, cols);
  applyColumnWidths(table, widths);
  // Stamped AFTER the widths: a plan is only reusable if the widths that go with it reached this table.
  if (project) columnPlans.set(project, { key: planKey, widths });
}

function fitColumns(table) {
  // A scan landing mid-drag must not fight the pointer for the pair being sized.
  if (colDrag) return;
  // A repaint fits every table it rebuilds at once: inside its pass a fit only says which table it is (queue row 1425).
  if (fitPass) {
    collectFit(table);
    return;
  }
  const pass = beginFitPass();
  collectFit(table);
  endFitPass(pass);
}

// The project a table belongs to, or null for a table that is not one project's chart (a test stub, a detached node).
function projectNameOf(table) {
  const sec = table && typeof table.closest === "function" ? table.closest("section.project") : null;
  return (sec && sec.dataset && sec.dataset.project) || null;
}

// One measurement per table per frame, however many rows arrived this tick.
const pendingFits = new Set();
let fitScheduled = false;

function scheduleColumnFit(table) {
  if (!table || !table.isConnected) return;
  pendingFits.add(table);
  if (fitScheduled) return;
  fitScheduled = true;
  requestAnimationFrame(() => {
    fitScheduled = false;
    const tables = [...pendingFits];
    pendingFits.clear();
    // A new split can re-wrap a chip strip and make a row taller. Near the bottom of the page that shortens (or
    // lengthens) the document under the reader, so the position is held across the measurement like any rebuild.
    const pageY = window.scrollY;
    // Every table that arrived in this tick is fitted in ONE read pass, not one flush each (queue row 1425).
    const pass = beginFitPass();
    for (const t of tables) if (t.isConnected) fitColumns(t);
    if (pass) endFitPass(pass);
    if (window.scrollY !== pageY) {
      const maxY = Math.max(0, document.scrollingElement.scrollHeight - window.innerHeight);
      window.scrollTo({ top: Math.min(pageY, maxY) });
    }
  });
}

function fitAllColumns() {
  const slot = $("projects");
  if (!slot) return;
  // Every table is measured again, so the per-project plan that lets a rebuilt table skip the measure is dropped with
  // the per-node signature: a resize, a zoom, a visible column set or a drag all arrive through this door.
  columnPlans.clear();
  // A resize fits the whole board in one frame, so it is one read pass over every table (queue row 1425): reading each
  // table after the previous one's widths were written was one flush a table here too.
  const pass = beginFitPass();
  for (const table of slot.querySelectorAll("section.project > .wt-scroll > table")) {
    columnSigs.delete(table);
    fitColumns(table);
  }
  if (pass) endFitPass(pass);
}

// ---- dragging a column edge ------------------------------------------------------------------
// Only the two columns on either side of the grip move, and they trade width rather than push the rest of the row
// around: the sum of the pair is what stays put. Released, the pair is remembered for every project's table.
let colDrag = null;

function installColumnGrips(table) {
  const ths = headerCells(table);
  ths.forEach((th, i) => {
    // Nothing sits to the right of the ✕ column, and one grip per header is enough however often this repaints.
    if (i === ths.length - 1 || th.querySelector(".col-grip")) return;
    const grip = document.createElement("span");
    grip.className = "col-grip";
    grip.dataset.col = String(i);
    grip.title = "drag to set this column's width · double-click to fit every column to its content again";
    grip.addEventListener("pointerdown", beginColumnDrag);
    grip.addEventListener("dblclick", (e) => {
      e.preventDefault();
      colWidths = new Array(WT_COLS).fill(null);
      saveColWidths();
      fitAllColumns();
    });
    th.appendChild(grip);
  });
}
