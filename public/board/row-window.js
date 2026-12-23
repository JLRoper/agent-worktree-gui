// row-window.js - the board draws the worktree rows the viewport can show, and brings the next ones in as the reader
// scrolls.
//
// WHY THIS FILE EXISTS. Queue row 1342: every open project's table was painted whole - hundreds of worktree rows for a
// window about thirty rows tall - so every snapshot paid DOM, style and layout for rows nobody could see. None of the
// row's own facts move: the window is a decision about WHICH keys get built, not about what a row says. The chips, the
// folds, the detail rows under an open worktree, the session cards in them, the ranking, the board's anchor and every
// aria attribute are the same code on the same nodes; the rows outside the band are two spacer rows whose heights
// stand for them.
//
// WHAT IS HERE
//
//   the arithmetic      ROW_WINDOW_OVERSCAN, ROW_WINDOW_ROW_H, ROW_WINDOW_PIN_REACH, rowWindowPort, rowWindowBand,
//                       rowWindowSlice, rowWindowRowH, rowWindowMeasure: which indices of one project's drawn order
//                       the band covers, how tall one row is (measured, then remembered), and how far past the band a
//                       row the reader is using is kept. The band belongs to the SCROLLPORT the table is in (queue
//                       row 1364): the page for a board in the page, the card's own scroller for a card that has one.
//   the plan            rowWindowPlan: the ordered keys in, the drawn keys out, with the spacer heights above and
//                       below and the set the grouping must read (rowWindowDrawnKeys).
//   the paint           rowWindowGapRow and applyRowWindow: the reconciler a scroll runs, which mounts the keys that
//                       came in, unmounts the ones that left and leaves every row in both windows the same node.
//   the spacer          rowWindowGapRow and rowWindowGapOf: one row standing for the rows the window did not draw,
//                       at the top or the bottom of the table. The pads belong to the TABLE's child order and the
//                       module owns both ends of it (rowWindowSettlePads, queue row 1446): any pass that re-appends
//                       the drawn rows must not be able to put a pad above them.
//   the scroll          scheduleRowWindowSweep: one reading of the boxes in the scroll event, then one frame per burst
//                       over every project the board has drawn, so the frame itself reads no layout (row 1385).
//   the record          rowWindowBlankRecord: a bounded ring of the inputs behind the one shape that is wrong to a
//                       reader - rows to draw and nothing drawn under a header that is on screen - written only on
//                       that shape and readable from the page (queue row 1446).
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level `function`
// here is a window property. This file DECLARES ONLY at load - `rowWindows` is a literal initialiser and the two
// listeners at the bottom are the page's own scroll and resize, which exist in the page and not in a test's vm - and
// it reads `state`, `window`, `document` and the row builders by name at CALL time, so it sits before row-order.js
// and app.js without a temporal dead zone.
//
// WHAT IT DOES NOT OWN. The row's markup is rowHtml (public/board/project-row.js); the frame that builds a project's
// table is renderProjectRows (public/board/row-order.js), which asks this file for the plan; the single-row repaint
// (placeRow) asks rowWindowHides() before it builds; and the grouping (syncChildGroups) asks rowWindowDrawnKeys() for
// the set it must read, because a row whose parent is above the band is still that parent's child.

// How many rows past each edge of the band are kept. A scroll of one row must not mount anything, and a flick that
// lands two screens down must find the rows it passes already there.
const ROW_WINDOW_OVERSCAN = 10;

// One row's height, in layout px, before this table has measured one. The first frame of a cold page has nothing to
// measure (its rows do not exist yet), and a spacer built from this number is replaced by the measured one on the
// settle pass that follows the paint.
const ROW_WINDOW_ROW_H = 29;

// The fallback band when `window.innerHeight` is not readable (a vm, a page that has not laid out yet).
const ROW_WINDOW_BAND_H = 900;

// How far outside the band a row the reader is USING (an open worktree, an inline question) is still mounted. Past
// this it is parked: its nodes leave the page and are kept, so its cards, its typed draft and its scroll books come
// back with it rather than being rebuilt.
const ROW_WINDOW_PIN_REACH = 40;

// project -> { keys, drawn, start, end, rowH }
//   keys   the ordered key list the last paint worked from (the full drawn order, spacers excluded)
//   drawn  keys minus the rows another mode hides (focus mode, a row with no tree): what start/end index into
//   start  first index of `drawn` that is mounted
//   end    one past the last
//   rowH   the row height this table last measured, or 0 before the first measurement
const rowWindows = new Map();

// How many times a plan has had to overrule an empty slice because the table's own header was on screen (queue row
// 1364). It is a counter, not a log: the guard is a safety net that should read zero in ordinary use, and a proof can
// say the number instead of the claim. `rowWindowGuardLast` keeps the last event's shape for a diagnostic read.
let rowWindowGuards = 0;
let rowWindowGuardLast = null;

function rowWindowGuardCount() {
  return rowWindowGuards;
}

// ---- THE PANE REPORTS ITSELF (queue row 1446) ------------------------------------------------------------------
// Three reports of the same picture, three round trips, and every number the page could offer said the table was
// fine: the plan's slice was a real one, the drawn count was non-zero, and the rows were in the tbody. What nobody
// could see was WHERE they were - and the answer, once the frame was reproduced, was that a spacer standing for the
// rows the window had NOT drawn was the tbody's FIRST child, so every drawn row sat below a thousand pixels of
// nothing (see rowWindowSettlePads for the mechanism). A count-based proof can never catch that, so the module now
// writes down its own inputs on the one shape that is wrong to a reader:
//
//   rows to draw, and nothing drawn.            -> "empty-slice"
//   rows drawn, and a pad standing above them.  -> "pad-first" / "above-not-first" / "below-not-last"
//
// The record is a ring of eight entries (newest last), written ONLY on those shapes and only while the table is
// visibly on screen, so an ordinary paint costs two child comparisons and no allocation. It is readable three ways
// from the page, which is what makes the NEXT occurrence name its cause instead of costing another report:
//
//   rowWindowBlankRecord()                 the entries, oldest first
//   rowWindowBlankRecordClear()            empties it
//   [data-row-window-blank] on the section the last entry as JSON, carried by any DOM dump of a screenshot
//
// WHAT AN ENTRY CARRIES: the trigger that asked for the paint (a scroll, a resize, an observer callback, the paint's
// own sweep or a direct call), the port answer and the element it resolved with its clientHeight, rect and scrollTop,
// the page's own scroll and height, the band the plan computed, the row count the plan was GIVEN and what it did
// with it. Every input the band arithmetic reads is in there, so a blank body reads as its cause rather than as a
// screenshot.
const ROW_WINDOW_RECORDS = 8;
const rowWindowBlankRecords = [];
let rowWindowBlankSeen = 0;
// What asked for the frame that is about to run: "scroll" | "resize" | "observer" | "paint" | "apply" | "plan". Set
// by the askers the module owns (its own listeners and the two entry points another module calls) and never inferred.
let rowWindowTrigger = "paint";

function rowWindowBlankRecord() {
  return rowWindowBlankRecords.map((r) => ({ ...r }));
}

function rowWindowBlankRecordClear() {
  rowWindowBlankRecords.length = 0;
  rowWindowBlankSeen = 0;
  if (typeof document !== "undefined" && document && typeof document.querySelectorAll === "function") {
    for (const el of document.querySelectorAll("[data-row-window-blank]")) el.removeAttribute("data-row-window-blank");
  }
}

// The element a port answer resolved to, in one readable line: a page, a pane, or whatever the walk found.
function rowWindowPortName(port) {
  if (!port) return "page";
  const tag = String(port.tagName || port.nodeName || "?").toLowerCase();
  const id = port.id ? `#${port.id}` : "";
  const cls = String(port.className || "").split(/\s+/).filter(Boolean).slice(0, 3).join(".");
  return `${tag}${id}${cls ? `.${cls}` : ""}`;
}

function rowWindowRectOf(el) {
  try {
    const r = el && typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
    return r ? { top: Math.round(Number(r.top) || 0), height: Math.round(Number(r.height) || 0) } : null;
  } catch {
    return null;
  }
}

// One entry. Written by rowWindowCheckBlank below, never by a paint that drew rows where they belong.
function rowWindowWriteBlank(project, why, plan, band, port, tbody) {
  const page = Number(window.innerHeight) || 0;
  const entry = {
    at: new Date().toISOString(),
    project,
    why,
    trigger: rowWindowTrigger || "unknown",
    given: plan ? Number(plan.total) || 0 : null,
    drawn: plan && plan.keys ? plan.keys.length : null,
    start: plan ? plan.start : null,
    end: plan ? plan.end : null,
    deferred: plan ? Boolean(plan.deferred) : false,
    rowH: plan && Number(plan.rowH) > 0 ? Math.round(Number(plan.rowH) * 100) / 100 : null,
    band: band ? { top: Math.round(band.top), bottom: Math.round(band.bottom), port: band.port ? "pane" : "page" } : null,
    port: {
      el: rowWindowPortName(port),
      clientHeight: port ? Number(port.clientHeight) || 0 : page,
      scrollTop: port ? Math.round(Number(port.scrollTop) || 0) : Math.round(Number(window.scrollY) || 0),
      scrollHeight: port ? Number(port.scrollHeight) || 0 : Number(document.documentElement && document.documentElement.scrollHeight) || 0,
      rect: rowWindowRectOf(port) || { top: 0, height: page },
    },
    page: { scrollY: Math.round(Number(window.scrollY) || 0), innerHeight: page },
    tbody: rowWindowRectOf(tbody),
    first: tbody && tbody.firstElementChild ? String(tbody.firstElementChild.className || "") : "",
    headerShown: Boolean(tbody && band && rowWindowHeaderShown(tbody, band)),
  };
  rowWindowBlankSeen += 1;
  entry.seen = rowWindowBlankSeen;
  rowWindowBlankRecords.push(entry);
  while (rowWindowBlankRecords.length > ROW_WINDOW_RECORDS) rowWindowBlankRecords.shift();
  // The section carries the LAST entry, so a screenshot's DOM dump is enough to name the cause even when the console
  // was never opened.
  try {
    const section = tbody && typeof tbody.closest === "function" ? tbody.closest("section") : null;
    if (section && typeof section.setAttribute === "function") section.setAttribute("data-row-window-blank", JSON.stringify(entry));
  } catch {
    /* a fixture's section, or a page whose attribute is gone: the ring is still the record */
  }
  return entry;
}

// Is the table on screen, judged WITHOUT the band arithmetic that may be the thing that is wrong? The header row is
// the independent judge (the same one the empty-slice guard uses); the tbody's own box is the second, for a table
// whose header is pinned outside the band by a sticky offset.
function rowWindowOnScreen(tbody, band) {
  if (!tbody || !band) return false;
  if (rowWindowHeaderShown(tbody, band)) return true;
  const r = rowWindowRectOf(tbody);
  if (!r || !(r.height > 0)) return false;
  return r.top < Number(band.bottom) && r.top + r.height > Number(band.top);
}

// Where the pads stand against the ends the module owns. Pure DOM, no geometry: null when the order is right.
function rowWindowPadsMisplaced(tbody) {
  const gaps = tbody && tbody._windowGaps;
  if (!gaps || typeof gaps.get !== "function") return null;
  const above = gaps.get("above") || null;
  const below = gaps.get("below") || null;
  const first = tbody.firstElementChild || null;
  const last = tbody.lastElementChild || null;
  // A pad standing where the FIRST ROW should be names the reader's picture, so it is answered first. The above pad is
  // legitimately first; any OTHER pad at the top is a spacer standing for rows that were drawn, which pushes every one
  // of them below the fold.
  if (first && first !== above && first.classList && first.classList.contains("row-window-gap")) return "pad-first";
  if (above && above.isConnected && first !== above) return "above-not-first";
  if (below && below.isConnected && last !== below) return "below-not-last";
  return null;
}

// The gate. Inert unless the table has rows to draw AND (nothing was drawn OR a pad stands where a row should be),
// and only while the table is visibly on screen - a table below the fold is honestly empty and must not fill the ring.
// The port and the band are resolved only once the cheap tests have passed, so the ordinary paint costs two child
// comparisons and the scroll path's no-layout contract is untouched.
function rowWindowCheckBlank(project, plan, band, tbody, why = null) {
  if (!plan || !tbody) return null;
  const drawable = plan.drawn ? plan.drawn.length : 0;
  if (!drawable) return null; // nothing to draw: a blank body is the truth about this table
  const drawn = plan.keys ? plan.keys.length : 0;
  const misplaced = rowWindowPadsMisplaced(tbody);
  if (drawn > 0 && !misplaced) return null; // the ordinary paint: no allocation, no read
  const known = band && Number.isFinite(Number(band.top)) && Number.isFinite(Number(band.bottom)) ? band : null;
  const port = (known && known.port) || rowWindowPort(tbody);
  const box = known && known.port === port ? known : rowWindowBand(port);
  if (!rowWindowOnScreen(tbody, box)) return null;
  return rowWindowWriteBlank(project, why || (drawn === 0 ? "empty-slice" : misplaced), plan, box, port, tbody);
}

function rowWindowEntry(project) {
  return rowWindows.get(project) || null;
}

// The set the grouping must read: every key the window's order carries, whether or not its node is mounted. Reading
// the mounted rows instead drew a windowed child as a top-level row the moment its parent scrolled out of the band.
function rowWindowDrawnKeys(project) {
  const e = rowWindows.get(project);
  return e && Array.isArray(e.drawn) ? e.drawn : null;
}

// A project that is folded away has no table to window: the entry goes with it, so a single-row repaint of that
// project builds nothing and the reopened section paints its own window.
function clearRowWindow(project) {
  rowWindowUnwatch(project);
  if (rowWindows.has(project)) rowWindows.delete(project);
}

// The ordered key list the last paint worked from, or null before this table has been drawn.
function rowWindowKeys(project) {
  const e = rowWindows.get(project);
  return e && Array.isArray(e.keys) ? e.keys : null;
}

function rowWindowRowH(project) {
  const e = rowWindows.get(project);
  return e && Number(e.rowH) > 0 ? Number(e.rowH) : ROW_WINDOW_ROW_H;
}

// WHERE THE ROWS ACTUALLY LIVE (queue row 1364). The band used to be a property of the window: rowWindowBand read
// `window.scrollY` and `window.innerHeight`, and the plan put the tbody's viewport rect into that same "document"
// space by adding the window's scroll to it. That is only ever right for a table whose scrollport IS the page, and
// this board has tables that are not: `#projects section.project > .wt-scroll` is a vertical scroll container the
// moment the card is narrower than the columns' floors (`overflow-x: auto` computes `overflow-y: auto`), and the
// sliver layout gives each folder's list its own scrollport (public/board-table.css). A table in one of those was
// handed a box that cannot move when its own scroller does, so its slice was cut for a viewport nobody is looking at;
// with the page scrolled far enough the slice came back EMPTY and the card painted its header over a blank body.
//
// So the band is read off the scrollport the tbody is in, in the one space every rect on this page is already in:
// viewport px. Nothing is added to a rect to make a position out of it, so the band and the table move together with
// every scroll of every scroller between them, which is what "the reading belongs to whatever moves" means.
//
// tbody -> the scrollport it lives in, or null for the page. A box counts only when it declares a scroller, actually
// overflows, and is SMALLER than the window: a container that is as tall as its content clips the reader nothing, and
// the card's `.wt-scroll` is exactly that in the ordinary case (it is as tall as its table), so treating it as the
// band's source would draw the whole table and give the W2 win back. A box at least as tall as the window shows
// nothing the window does not already show, so the page stays the answer for that one too.
//
// Cached per tbody (a rebuild makes a new one, so a repaint re-resolves once) and dropped on resize, because a rail
// drag is what turns a card into a scroller without rebuilding its table.
//
// A PANE THAT COULD NOT BE MEASURED IS NOT AN ANSWER (queue row 1438). A scrollport that is `display: none` (a
// folded folder's list, a pane inside a hidden tab) answers clientHeight 0, so it fails the test above and the walk
// carries on to an outer scroller - or to the page. That answer used to be CACHED: nothing dropped the cache when the
// pane was re-shown (only a window resize does that), so every later plan sliced a table that lives in a pane with
// the PAGE's box, and the pane the reader scrolled was never the box the slice came from. A walk that met a scroller
// it could not measure therefore keeps no answer at all, and the next plan asks again.
let rowWindowPorts = new WeakMap();
// A resize is the one thing that moves a row's height without touching its markup: every cached row measurement is
// dropped with the resolved scrollport (queue row 1372).
let rowWindowGeomGen = 0;
// How many paints have written a table's book. A snapshot of the boxes taken in a scroll event describes the layout
// the frame will slice only while no paint has rebuilt a table since: a paint changes every row's markup and height
// and can move every table below it, so the frame refuses a snapshot from an older generation (queue row 1438).
let rowWindowPaintGen = 0;

function rowWindowPort(tbody) {
  if (!tbody) return null;
  if (rowWindowPorts.has(tbody)) return rowWindowPorts.get(tbody);
  const windowH = Number(window.innerHeight) || ROW_WINDOW_BAND_H;
  let port = null;
  let hidden = false;
  let n = tbody.parentElement || null;
  while (n && n !== document.documentElement && n !== (document.body || null)) {
    const css = typeof getComputedStyle === "function" ? getComputedStyle(n) : null;
    const overflowY = css ? String(css.overflowY || "") : "";
    const h = Number(n.clientHeight) || 0;
    if (/^(auto|scroll|overlay)$/.test(overflowY)) {
      if (h > 0 && h < windowH && Number(n.scrollHeight) > h + 1) {
        port = n;
        break;
      }
      // A scroller with no box at all cannot be judged: it is hidden or not laid out yet. Remember that the walk
      // passed one, so a `null` answer here is not written down as this table's.
      if (!(h > 0)) hidden = true;
    }
    n = n.parentElement || null;
  }
  if (port || !hidden) rowWindowPorts.set(tbody, port);
  return port;
}

// One scrollport's visible box, in viewport px: `top` its top edge, `bottom` its bottom edge, `port` the element (null
// for the page). The page's box is 0..innerHeight whatever the page's scroll is, so it needs no scroll position and
// cannot go stale between two tables of one frame; a pane's box is its rect, read once per frame for every table in
// it. `rowWindowPlan` refuses a band whose `port` is not the table's own scroller, so a shared reading can never be
// handed to a table it does not describe.
function rowWindowBand(port = null) {
  if (port && typeof port.getBoundingClientRect === "function") {
    const r = port.getBoundingClientRect();
    const h = Number(port.clientHeight) || 0;
    const top = Number(r.top);
    if (Number.isFinite(top) && h > 0) return { top, bottom: top + h, port };
  }
  return { top: 0, bottom: Number(window.innerHeight) || ROW_WINDOW_BAND_H, port: null };
}

// Which indices of one table's drawn order the band covers, plus `overscan` rows past each edge. Pure: `total` is the
// number of rows the table would draw, `bodyTop` is where the table starts, and every row is `rowH` tall unless
// `heights` says otherwise. Both come from the same space - viewport px - because the band does (rowWindowBand), so no
// scroll offset is converted here and the answer is the same for a page, a card's own scroller, or a pane. A table
// entirely below the fold answers start === end === 0, which is the honest answer (nothing is on screen) and leaves one
// spacer standing for it; the plan's guard is what keeps that from ever being painted over a table the reader can see
// the top of.
//
// `heights` IS THE TABLE'S OWN (queue row 1485). One row height for the whole table is only right while every row IS
// that height, and a chart with child groups is not: a child row hangs one indent in, its lead cell carries a tick
// where its parent carries the fold control, and a row whose chips wrap is taller than either. With one number the
// index the band lands on is a guess, and the spacer under the drawn rows is a guess in the other direction - which is
// why the table's own height depended on WHICH rows the window happened to hold. Given the heights, the slice is the
// rows whose boxes really meet the band, and the spacers are the sum of the rows they stand for, so a window move
// changes neither. A row a fold hides has height 0 and takes no band.
function rowWindowSlice({ total = 0, rowH = ROW_WINDOW_ROW_H, bodyTop = 0, band = null, overscan = ROW_WINDOW_OVERSCAN, heights = null } = {}) {
  const n = Math.max(0, Math.round(Number(total) || 0));
  const h = Number(rowH) > 0 ? Number(rowH) : ROW_WINDOW_ROW_H;
  const b = band && Number.isFinite(band.top) ? band : rowWindowBand();
  const pad = Math.max(0, Number(overscan) || 0) * h;
  if (heights && heights.length === n) {
    // The band in the table's own content coordinates, widened by the overscan in px (the same reach the uniform
    // arithmetic gives): the reading and the rows are in one space, so nothing is divided by an assumed height.
    const top = Number(b.top) - Number(bodyTop) - pad;
    const bottom = Number(b.bottom) - Number(bodyTop) + pad;
    let y = 0;
    let first = n;
    let last = 0;
    for (let i = 0; i < n; i += 1) {
      const rowHeight = Number(heights[i]) || 0;
      // A zero-height row (a folded child) can never be the row the band's top lands on: the next row that draws
      // anything is, which is what keeps a folded group from pulling the window onto rows nobody can see.
      if (first === n && y + rowHeight > top) first = i;
      if (y < bottom) last = i + 1;
      y += rowHeight;
    }
    return { start: Math.max(0, Math.min(n, first)), end: Math.max(Math.max(0, Math.min(n, first)), Math.min(n, last)) };
  }
  const first = Math.floor((b.top - pad - bodyTop) / h);
  const last = Math.ceil((b.bottom + pad - bodyTop) / h);
  const start = Math.max(0, Math.min(n, first));
  const end = Math.max(start, Math.min(n, last));
  return { start, end };
}

// HOW TALL EACH ROW IN THE ORDER REALLY IS (queue row 1485). The book is filled by rowWindowMeasure, which already reads
// every mounted row's rect after a paint, and by nothing on the scroll path - a scroll reads these numbers, it never
// takes one. A row this table has never measured is answered with the table's MEAN, not its median: the mean is the
// unbiased answer for a SUM of rows, and a sum is what a spacer is. (The median stays the number the slice's fallback
// uses, because one wrapped row must not stretch the estimate for every row.)
//
// A ROW'S HEIGHT IS A FACT ABOUT THE WIDTH IT WAS MEASURED AT (queue row 1487). A window resize drops the whole book
// (rowWindowDropHeights), but the board also changes width without one: the assistant rail opens and the table narrows,
// the column re-fit widens it back, a card above is folded. Measured on the live board at rail width, the Menu table
// stood 1220 px, narrowed to 1004 while the rail's own boot landed, and widened back to 1220 - and the measure pass that
// ran at 1004 booked a child row at 40.3 px while it draws 37.47 px at 1220. Nothing dropped that entry when the width
// came back, and the scroll path never measures, so a mid-pass frame summed a pad from the 1004 height: the +3 px
// frame row 1486 measured (book 40, row 37), corrected only by the settle pass 140 ms later.
//
// So every entry carries the width it was read at, and an entry stamped with another width is no fact at all: the plan
// answers the table's mean for it, exactly as it does for a row this table has never measured. The entry is kept, so a
// reader who closes the rail again gets the heights that width already measured, and the next measure pass (whose
// signature carries the width) overwrites the mounted rows at the new one.
function rowWindowHeights(project, keys, width = null) {
  const e = rowWindows.get(project);
  const book = e && e.heights instanceof Map ? e.heights : null;
  const mean = e && Number(e.avgH) > 0 ? Number(e.avgH) : rowWindowRowH(project);
  const at = Number(width) > 0 ? Math.round(Number(width)) : null;
  const out = new Array(keys.length);
  for (let i = 0; i < keys.length; i += 1) {
    const rec = book ? book.get(keys[i]) : undefined;
    const height = rec && (at === null || Number(rec.w) === at) ? Number(rec.h) : NaN;
    out[i] = Number.isFinite(height) ? height : mean;
  }
  return out;
}

// THE ROWS A FOLD HIDES DRAW NOTHING (queue row 1485). `public/board-table.css` sets `display: none` on
// `tr.is-fold-hidden`, so a folded child takes no height in the table - but it still takes an INDEX in the order, and
// the spacers used to stand for it at a whole row's height. Measured on the reader's own board: folding one group of
// eleven children left a spacer of 1443 px under a table whose drawn rows measured 40 px, and the page lost 340 px in
// the same frame the fold landed. The set is built from the reader's fold book and the table's own parent edges, over
// the rows the chart draws, so a row whose parent the chart held back is not hidden by a fold it does not hang under.
function rowWindowFoldHidden(project, keys) {
  if (typeof state === "undefined" || !state || !state.foldedParents || !state.foldedParents.size) return null;
  if (typeof childTreeOf !== "function") return null;
  let tree = null;
  try {
    tree = childTreeOf(project);
  } catch {
    return null;
  }
  if (!tree || !tree.parentOf || typeof tree.parentOf.get !== "function") return null;
  const onChart = new Set(keys);
  const hidden = new Set();
  for (const k of keys) {
    let cur = tree.parentOf.get(k) || null;
    let steps = 0;
    while (cur && onChart.has(cur) && steps < 64) {
      if (state.foldedParents.has(cur)) {
        hidden.add(k);
        break;
      }
      cur = tree.parentOf.get(cur) || null;
      steps += 1;
    }
  }
  return hidden.size ? hidden : null;
}

// A row the reader is USING: an open worktree (its detail holds the consoles), an inline question about it (delete,
// the kind's lift, the re-read offer). These are the rows a window must not take out from under a pointer.
function rowWindowMustKeep(key) {
  if (typeof rowDrawsOpen === "function" && rowDrawsOpen(key)) return true;
  if (state.confirmEls && state.confirmEls.has(key)) return true;
  if (typeof kindConfirmEls !== "undefined" && kindConfirmEls && kindConfirmEls.has(key)) return true;
  if (state.refreshOffers && state.refreshOffers.has(key)) return true;
  return false;
}

// Remember the window a paint just worked from. The frame built its rows already, so this only writes the book the
// scroll, the single-row repaint and the grouping read: the order, the rows it may draw, the band's slice, and the row
// height this table last measured.
function setRowWindow(project, plan, keys) {
  const prev = rowWindows.get(project) || null;
  const deferred = Boolean(plan && plan.deferred);
  // A paint rebuilds rows and can move every table below them, so it is also the line after which a snapshot of the
  // boxes taken before it describes a layout nobody is looking at (queue row 1438).
  rowWindowPaintGen += 1;
  rowWindows.set(project, {
    sig: (prev && prev.sig) || "",
    keys: Array.isArray(keys) ? keys : plan.drawn,
    drawn: plan.drawn,
    // A deferred plan has no slice of its own: the table kept the window it had (nothing was drawn, nothing left),
    // and the order is what the next sweep needs to cut one when the box can be measured.
    start: deferred && prev ? prev.start : plan.start,
    end: deferred && prev ? prev.end : plan.end,
    rowH: (prev && prev.rowH) || 0,
    // The spacers the last plan asked for, so a later plan that only moved them is not read as "nothing happened".
    above: deferred && prev ? Number(prev.above) || 0 : Number(plan.above) || 0,
    below: deferred && prev ? Number(prev.below) || 0 : Number(plan.below) || 0,
    // The height book travels with the table's own book, for the same reason the row height does: the tbody is rebuilt
    // on every repaint, and a book stamped on the node would be thrown away with it (queue rows 1372 and 1485).
    heights: prev && prev.heights instanceof Map ? prev.heights : new Map(),
    avgH: (prev && Number(prev.avgH)) || 0,
    deferred,
  });
  rowWindowWatch(project);
  // A DEFERRED PLAN HANDS THE TABLE TO THE CALLER (queue row 1446). This module's own reconciler keeps the rows it
  // had, but the full paint path swaps the tbody for the plan's fragment, and a deferred plan's fragment is empty:
  // the same blank body by another route. Record it while the table is on screen, so the next occurrence says which
  // of the two shapes it was instead of costing a fourth report.
  if (deferred) rowWindowCheckBlank(project, plan, null, state.tbodyEls.get(project), "deferred-paint");
}

// Everything the frame needs to draw one project's table: the keys it may build, the slice of them the band covers,
// and the spacer heights that stand for the rest.
//
// `band` is a reading of a scrollport's box (rowWindowBand). A frame re-plans every table it has drawn, so it hands
// the reading down to save the layout flush - but a band is a property of ONE scroller, and a table whose rows live in
// a pane has a box the page's reading does not describe (queue row 1364). So the reading is used only when it carries
// this table's own scrollport; otherwise this table reads its own, which is what a plan called on its own always did.
// Nothing else about the decision changes: the slice, the pin, the spacers and the row height come from the same
// arithmetic whether the band arrived as an argument or was read here.
//
// `bodyTop` is the table's own top edge in the same viewport px the band is in, and it is part of the SAME snapshot as
// `band`: a sweep takes both in one reading before its frame (rowWindowReadNow) and hands them down together, so the
// plan below reads no layout at all. It is used only with the band it came with - a band that does not carry this
// table's scrollport means the snapshot was taken for a different box, and half a snapshot is worse than a read.
function rowWindowPlan(project, keys, band = null, bodyTop = null, bodyH = null, tableWidth = null) {
  const list = Array.isArray(keys) ? keys : [];
  const drawable = [];
  // ONE PASS FOR THE WHOLE TABLE (queue row 1395). The drawable filter is the page's one answer per row
  // (public/app.js tableHidesRow), and for a row that answer is the WHOLE project's chart split - so asking it once
  // per key worked the split out once per key: 69 keys, 69 sorts, 14.4 to 22.9 ms of a 14.8 to 26.3 ms reconcile.
  // The pass below lets the chart work its split out once for this table and answer every key from it (charts.js
  // chartHeldKeys). Nothing in this loop writes, so the set cannot go stale inside it, and a page whose charts module
  // is not loaded (a fixture, a test) plans exactly as before through the guards.
  if (typeof beginChartHeldPass === "function") beginChartHeldPass();
  try {
    for (const k of list) {
      const row = state.rows.get(k);
      if (!row) continue;
      if (typeof tableHidesRow === "function" && tableHidesRow(row)) continue;
      drawable.push(k);
    }
  } finally {
    if (typeof endChartHeldPass === "function") endChartHeldPass();
  }
  const rowH = rowWindowRowH(project);
  const tbody = state.tbodyEls.get(project);
  // THE WIDTH THE BOOK IS READ AT (queue row 1487). A frame hands its own reading down (the same snapshot the band
  // and the table's top come from); a plan called on its own reads the table's width, which is already the layout it
  // reads for the tbody's rect below. An entry measured at another width answers the table's mean.
  const table = tbody && tbody.parentElement ? tbody.parentElement : null;
  const width = Number(tableWidth) > 0 ? Math.round(Number(tableWidth)) : table ? Math.round(Number(table.clientWidth) || 0) : 0;
  // THE TABLE'S OWN HEIGHTS, and the rows a fold hides among them (queue row 1485). Both are read from the book the
  // measure pass keeps and from the reader's fold book - no rect is read here, so the scroll path still takes no
  // measurement of its own.
  const heights = rowWindowHeights(project, drawable, width);
  const foldedHidden = rowWindowFoldHidden(project, drawable);
  if (foldedHidden) for (let i = 0; i < drawable.length; i += 1) if (foldedHidden.has(drawable[i])) heights[i] = 0;
  const port = rowWindowPort(tbody);
  const handed = band && Number.isFinite(Number(band.top)) && Number.isFinite(Number(band.bottom)) && band.port === port ? band : null;
  const windowBand = handed || rowWindowBand(port);
  // The table's own box: handed in when the frame measured it before writing, read here only when it did not. The
  // read is a layout flush, so the one thing this function must never do is take it after a frame has written to the
  // DOM - which is why the scroll path reads it in the event, not in the sweep's callback (queue row 1385).
  const handedTop = handed && typeof bodyTop === "number" && Number.isFinite(bodyTop) ? bodyTop : null;
  const handedH = handed && typeof bodyH === "number" && Number.isFinite(bodyH) ? bodyH : null;
  let top = handedTop;
  let height = handedH;
  if (top === null || height === null) {
    const rect = tbody && typeof tbody.getBoundingClientRect === "function" ? tbody.getBoundingClientRect() : null;
    if (top === null) top = rect ? Number(rect.top) || 0 : 0;
    if (height === null) height = rect ? Number(rect.height) || 0 : 0;
  }
  // A TABLE THAT HAS ROWS BUT NO BOX HAS NO WINDOW (queue row 1438). A tbody whose own rect measures zero WHILE IT
  // STILL HOLDS ROWS is not laid out: the section is `display: none`, the folder's list is folded, the pane is hidden,
  // or the node was just built and the document has not laid it out yet. (An EMPTY tbody also measures zero and is
  // not this case - it is the state this plan is about to fill.) Its rect says nothing about where its rows are, so a
  // slice cut from it is a slice for a viewport nobody is looking at; the plan refuses to cut one and says so. The
  // book keeps the order (a later sweep re-plans from it) and the DOM is left exactly as it was, because the
  // alternative - writing the empty slice - is the reader's blank table: a header, a spacer standing for every row,
  // and nothing that ever redraws.
  const holdsRows = tbody && typeof tbody.querySelector === "function" ? Boolean(tbody.querySelector("tr.row")) : false;
  if (drawable.length && holdsRows && !(Number(height) > 0)) {
    return { total: drawable.length, drawn: drawable, start: 0, end: 0, keys: [], rowH, above: 0, below: 0, deferred: true };
  }
  const { start: bandStart, end: bandEnd } = rowWindowSlice({ total: drawable.length, rowH, bodyTop: top, band: windowBand, overscan: ROW_WINDOW_OVERSCAN, heights });
  // The rows in use are kept while they are anywhere near the band: one index of reach is a screenful, and a reader
  // who scrolled away from an open row and back finds it still open with everything typed into it.
  let start = bandStart;
  let end = bandEnd;
  for (let i = 0; i < drawable.length; i += 1) {
    if (!rowWindowMustKeep(drawable[i])) continue;
    if (i < bandStart - ROW_WINDOW_PIN_REACH || i > bandEnd + ROW_WINDOW_PIN_REACH) continue;
    start = Math.min(start, i);
    end = Math.max(end, i + 1);
  }
  // THE SPACERS STAND FOR THE ROWS THEY HIDE, at those rows' own heights (queue row 1485). A sum of the same number
  // for every row was a table whose own height moved as the window moved: measured on the reader's board, one scroll
  // through a project with child groups changed the page's height by 23.5 px and the browser's anchor answered by
  // moving the reader; a folded group put 407 px of spacer under rows that draw nothing at all.
  // THE BLANK TABLE IS NOT A FAILURE SHAPE THIS CAN PAINT (queue row 1364). The reader's card drew its header row and
  // nothing under it: the slice came back empty while the top of the table was plainly on screen, so the tbody held
  // one spacer standing for a whole table. An empty slice is the honest answer only when the table really is off the
  // band; the header's own box is the independent judge of that, and when it says the table is on screen the plan
  // draws the first window instead and COUNTS the event rather than painting a table with no rows in it.
  if (end <= start && drawable.length && rowWindowHeaderShown(tbody, windowBand)) {
    const visible = Math.max(1, Math.ceil((windowBand.bottom - windowBand.top) / rowH));
    start = 0;
    end = Math.min(drawable.length, visible + ROW_WINDOW_OVERSCAN);
    rowWindowGuards += 1;
    rowWindowGuardLast = { project, at: Date.now(), start, end, total: drawable.length };
  }
  // The sums are taken AFTER the guard, because the guard's window is a different slice than the one the band cut.
  let above = 0;
  for (let i = 0; i < start; i += 1) above += Number(heights[i]) || 0;
  let below = 0;
  for (let i = end; i < drawable.length; i += 1) below += Number(heights[i]) || 0;
  return {
    total: drawable.length,
    drawn: drawable,
    start,
    end,
    keys: drawable.slice(start, end),
    rowH,
    above: Math.round(above),
    below: Math.round(below),
  };
}

// Is this table's HEADER row inside the band? The header is the row the reader reads while a blank body tells them
// nothing, so it is the one box that can say "this table is on screen" independently of the tbody's measurement. It
// is read only when the slice came back empty: in the ordinary case the guard costs nothing at all. A collapsed card
// has no header box (height 0) and answers no.
function rowWindowHeaderShown(tbody, band) {
  let table = tbody ? tbody.parentElement : null;
  while (table && String(table.tagName || "").toUpperCase() !== "TABLE") table = table.parentElement || null;
  const thead = table && typeof table.querySelector === "function" ? table.querySelector("thead") : null;
  if (!thead || typeof thead.getBoundingClientRect !== "function") return false;
  const r = thead.getBoundingClientRect();
  const h = Number(r.height) || 0;
  if (!(h > 0)) return false;
  return Number(r.bottom) > Number(band.top) && Number(r.top) < Number(band.bottom);
}

// The spacer: one row that is as tall as the rows it stands for. `aria-hidden` because it is not a worktree and a
// screen reader must not announce a table with a hole in it.
function rowWindowGapRow(where, heightPx) {
  const tr = document.createElement("tr");
  tr.className = "row-window-gap";
  tr.dataset.windowGap = String(where);
  tr.setAttribute("aria-hidden", "true");
  const td = document.createElement("td");
  td.setAttribute("colspan", String(typeof wtColspan === "function" ? wtColspan() : 1));
  td.style.height = `${Math.max(0, Math.round(Number(heightPx) || 0))}px`;
  td.style.padding = "0";
  td.style.border = "0";
  tr.appendChild(td);
  return tr;
}

// One row's node, built from the same builder every other path uses. The holder is how rowHtml is turned into an
// element everywhere in this page, and doing it differently here is how two paints start disagreeing about a row.
function rowWindowBuildRow(key) {
  const row = state.rows.get(key);
  if (!row) return null;
  const holder = document.createElement("tbody");
  holder.innerHTML = rowHtml(row);
  return holder.firstElementChild || null;
}

// A frame's reached rows in ONE parse (queue row 1374): the same `rowHtml` strings, joined and assigned once, so the
// scroll pays one markup parse instead of one per row. The nodes are the builder's own output, and the fallback is the
// single-row builder when the count does not line up (a row whose markup ever answers more than one element), so the
// patch can never place a node the list did not name.
function rowWindowBuildRows(keys) {
  const out = new Map();
  const wanted = [];
  for (const key of keys) {
    const row = state.rows.get(key);
    if (!row) continue;
    wanted.push({ key, html: rowHtml(row) });
  }
  if (!wanted.length) return out;
  const holder = document.createElement("tbody");
  holder.innerHTML = wanted.map((w) => w.html).join("");
  const built = [...holder.children];
  if (built.length !== wanted.length) {
    for (const w of wanted) {
      const tr = rowWindowBuildRow(w.key);
      if (tr) out.set(w.key, tr);
    }
    return out;
  }
  for (let i = 0; i < wanted.length; i += 1) out.set(wanted[i].key, built[i]);
  return out;
}

// The spacer nodes are kept per table, so a scroll rewrites one cell's height instead of replacing the row.
function rowWindowGapOf(tbody, where, heightPx) {
  if (!tbody._windowGaps) tbody._windowGaps = new Map();
  let tr = tbody._windowGaps.get(where) || null;
  if (!(Number(heightPx) > 0)) {
    if (tr) {
      tr.remove();
      tbody._windowGaps.delete(where);
    }
    return null;
  }
  if (!tr) {
    tr = rowWindowGapRow(where, heightPx);
    tbody._windowGaps.set(where, tr);
  } else {
    const td = tr.firstElementChild;
    const want = `${Math.max(0, Math.round(Number(heightPx) || 0))}px`;
    if (td && td.style.height !== want) td.style.height = want;
  }
  return tr;
}

// THE PADS BELONG TO THE ENDS OF THE TABLE, AND NOBODY ELSE MAY MOVE THEM (queue row 1446).
//
// The pads are ordinary `<tr>` children of the tbody, so they take part in every pass that orders the tbody's
// children - and one of those passes, the reader's rank (board/row-order.js `reorder`), re-appends the rows it has
// with `placeInOrder(tbody, want)` and `want` is built from `state.rowEls`: the DRAWN ROWS, never the pads. That
// helper walks backwards, and for the last wanted row its `next` is null, so it ends `insertBefore(el, null)` - the
// end of the tbody - and every earlier row is then placed before it. The whole drawn set therefore lands BELOW the
// bottom pad, and the pad (standing for the rows the window did not draw) becomes the first thing under the header:
// the reader's picture exactly, a header with a thousand pixels of nothing under it and the rows drawn, in the DOM,
// below the fold. Every count still says the table is fine, which is why it survived two earlier rows.
//
// The pads are the module's, so the module keeps them where it put them: this re-asserts both ends - the above pad
// first, the below pad last - and it is called from every entry that runs after another pass may have re-appended
// rows (rowWindowMeasure, which the reorder's own last line calls, and applyRowWindow, which every sweep runs). It is
// two child comparisons when the order is already right, and it moves nothing but the pad when it is not, so the
// rows' nodes, their details, their consoles and their scroll books are untouched.
function rowWindowSettlePads(project) {
  const tbody = state.tbodyEls.get(project) || null;
  if (!tbody || !tbody.isConnected) return false;
  const gaps = tbody._windowGaps;
  if (!gaps || typeof gaps.get !== "function") return false;
  const above = gaps.get("above") || null;
  const below = gaps.get("below") || null;
  let moved = false;
  if (above && above.isConnected && tbody.firstElementChild !== above) {
    tbody.insertBefore(above, tbody.firstElementChild || null);
    moved = true;
  }
  if (below && below.isConnected && tbody.lastElementChild !== below) {
    tbody.appendChild(below);
    moved = true;
  }
  return moved;
}

// Measure one row's height off the rows that are on screen, and remember it for this table. The median, not the mean:
// one row carrying a wrapped chip strip is taller than the rest and must not stretch the spacer for thirty rows.
function rowWindowMeasure(project) {
  const tbody = state.tbodyEls.get(project);
  if (!tbody || !tbody.isConnected) return;
  const e = rowWindows.get(project);
  if (!e) return;
  // THE TABLE'S OWN ENDS ARE SETTLED BEFORE ANYTHING IS MEASURED (queue row 1446). This function is the last line of
  // the reader's re-rank (board/row-order.js `reorder`), which re-appends the drawn rows through `placeInOrder` and
  // has no business knowing about the window's pads: without this the pads can end up above every drawn row, which is
  // the blank body the reader reported. The repair is two child comparisons when the order is already right, and it
  // has to run BEFORE the signature early-return below, because a re-rank that moved nothing measurable still moved
  // the table.
  rowWindowSettlePads(project);
  // WHAT A ROW IS TALL IS A FACT ABOUT ITS MARKUP AND ITS SPLIT, NOT ABOUT THE FRAME (queue row 1372). A repaint walks
  // every mounted row of every open table to take a median it took last time: the rows are rebuilt from the same
  // strings, at the same width, in the same columns, so the answer cannot have moved between two paints. That loop was
  // the bulk of the audit's 455 geometry reads per repaint (443 of them: one rect per mounted row), and every read
  // after a rebuilt table is a layout flush. So the measurement is cached on the three things that can change a row's
  // height - how many rows there are, how much text is in them, how many chips they carry - plus the width the split
  // was fitted at. A resize drops the whole cache (onRowWindowResize), and a re-fit writes a split whose rows are
  // measured again because the signature it moves carries the width.
  const table = typeof tbody.closest === "function" ? tbody.closest("table") : null;
  const width = table ? Math.round(Number(table.clientWidth) || 0) : 0;
  const sig = `${rowWindowGeomGen}:${width}:${rowWindowRowSig(tbody)}`;
  if (Number(e.rowH) > 0 && e.sig === sig) return;
  const heights = [];
  // THE BOOK THIS TABLE'S SPACERS ARE SUMMED FROM (queue row 1485). One rect per mounted row is already what this pass
  // reads, so recording each row's own height costs no extra layout: the answer is stored against the row's key and
  // used by every later plan of this table, which is what lets a spacer be the real height of the rows it hides rather
  // than one number for all of them. A row the reader's fold hides is recorded as 0 - it draws nothing - and a row
  // whose markup changes is overwritten here on the next paint.
  const book = e.heights instanceof Map ? e.heights : (e.heights = new Map());
  for (const tr of tbody.querySelectorAll("tr.row")) {
    const h = tr.getBoundingClientRect().height;
    const key = tr.dataset ? tr.dataset.key : null;
    // The width travels WITH the height (queue row 1487): a reader who opens the rail measures these rows at 1220 px,
    // closes it and measures them again at 1484, and the plan must know which of the two facts it is reading. A folded
    // row is recorded at 0 - it draws nothing - and the width is the one this pass read, so a fold at another width
    // does not smuggle a stale zero back in.
    if (key) book.set(key, { h: tr.classList.contains("is-fold-hidden") ? 0 : Math.max(0, Number(h) || 0), w: width });
    if (tr.classList.contains("is-fold-hidden")) continue;
    if (Number(h) > 0) heights.push(Number(h));
  }
  if (heights.length < 3) return;
  heights.sort((a, b) => a - b);
  const mid = heights[Math.floor(heights.length / 2)];
  // The MEAN travels with the median: the median is what one row is taken to be (the slice's fallback), and the mean is
  // what a SUM of unmeasured rows is taken to be (a spacer). They answer different questions, and a table whose rows
  // are two heights - a parent row with its fold control, a child row without - has a median that is one of them and a
  // mean that is neither, which is exactly the difference the spacers must not lose.
  const mean = heights.reduce((a, b) => a + b, 0) / heights.length;
  // The measurement is a fact about this markup and this split whether or not it moved the number, so the cache is
  // stamped before the move test below: a height that did not move is still the height this table has.
  e.sig = sig;
  if (Math.abs((Number(e.avgH) || 0) - mean) > 0.05) e.avgH = mean;
  // Only a real move is a measurement: a half-pixel difference would re-plan every sweep.
  if (!(Math.abs((Number(e.rowH) || 0) - mid) > 0.5)) return;
  e.rowH = mid;
}

// A ROW'S HEIGHT IS A FACT ABOUT THIS WIDTH (queue row 1485). Every book entry is dropped where the resolved scrollport
// and the row measurement already are - on a resize - because a narrower board wraps a row's chips and every key in the
// book would answer with the height it had at the old width.
function rowWindowDropHeights() {
  for (const e of rowWindows.values()) {
    if (e && e.heights instanceof Map) e.heights.clear();
  }
}

// THE BOOK FILLS AFTER THE BURST, NOT INSIDE A FRAME (queue row 1485). A scroll's own frame reads the book and takes no
// measurement - that is the contract queue row 1374 won, and it is what keeps a wheel step cheap. The rows that frame
// mounted are measured ONCE, when the scroll has stopped asking for frames, and only when the book has a gap: a board
// whose scan is parked can go minutes without a paint, and without this pass a table the reader has scrolled through
// would keep its estimate for every row the first paint never happened to draw. The pass is the paint's own measure,
// on rows already on the page, and it re-plans the table only when the numbers it found moved a spacer.
let rowWindowSettleTimer = 0;
const rowWindowSettlePending = new Set();

function rowWindowRunSettle() {
  rowWindowSettleTimer = 0;
  const projects = [...rowWindowSettlePending];
  rowWindowSettlePending.clear();
  for (const project of projects) {
    if (!rowWindows.has(project)) continue;
    rowWindowMeasure(project);
    // The measure moved numbers the spacers are summed from, so the table is re-planned from them. A plan whose slice
    // and spacers both came out the same answers false in one pass over the keys and writes nothing.
    applyRowWindow(project, { fromScroll: false });
  }
}

function scheduleRowWindowHeightSettle(project) {
  if (!project || typeof setTimeout !== "function") return;
  rowWindowSettlePending.add(project);
  if (rowWindowSettleTimer) return;
  // 140 ms is one long frame's worth of quiet: a scroll still asking for frames keeps the timer from being the thing
  // that runs first, and a reader who has stopped gets the answering numbers on the next idle turn.
  rowWindowSettleTimer = setTimeout(rowWindowRunSettle, 140);
}

// The row markup's own fingerprint, without a single geometry read: the same three numbers `columnSignature` watches,
// because those are what a row's height is made of (a wrapped chip strip is a chip count and a text length before it is
// a taller row). A DOM walk, not a layout flush.
//
// THE FOLD IS PART OF THE FINGERPRINT (queue row 1485). A fold changes no markup and no text - it hides rows where they
// stand - so a signature that counted only rows/text/chips answered "nothing changed" for a press that moved every row
// below it. Measured: the book kept the heights of rows the fold had just made zero, and the table stayed the height it
// had before the press.
function rowWindowRowSig(tbody) {
  let rows = 0;
  let text = 0;
  let chips = 0;
  let folded = 0;
  for (const tr of tbody.rows || []) {
    if (!tr.classList || !tr.classList.contains("row")) continue;
    rows += 1;
    text += (tr.textContent || "").length;
    chips += tr.querySelectorAll(".sig, .chip").length;
    if (tr.classList.contains("is-fold-hidden")) folded += 1;
  }
  return `${rows}:${text}:${chips}:${folded}`;
}

// Is this key outside the window the table is drawn with? `placeRow` asks before it builds: a scan tick that lands on
// a tree nobody can see updates the facts (state, chips, counters) and spends nothing on markup.
function rowWindowHides(project, key) {
  const e = rowWindows.get(project);
  if (!e || !Array.isArray(e.drawn)) return false;
  const i = e.drawn.indexOf(key);
  if (i < 0) return true;
  return i < e.start || i >= e.end;
}

// The reconciler a scroll runs. `keys` is the ordered list the caller just worked from; with no keys it re-plans the
// list the last paint used. `band` is the frame's one reading of the scroll band and `bodyTop` the table's own top
// edge from that same reading (rowWindowReadNow), handed on to the plan - a frame re-plans every table it has drawn
// and the band is the same for all of them (see rowWindowBand). It mounts the rows
// the new window needs and unmounts the ones it does not, and it never moves a row that is already on the page: the
// reader's rank (reorder) owns the visible order, so a scroll only puts the newly reached rows where the list says
// they belong. Every row that is in both windows keeps its node, and the answer says whether anything on the table
// moved at all - a scroll inside the overscan's slack costs one comparison per key and no write.
function applyRowWindow(project, { keys = null, force = false, band = null, bodyTop = null, bodyH = null, tableW = null, fromScroll = false } = {}) {
  const tbody = state.tbodyEls.get(project);
  if (!tbody || !tbody.isConnected) {
    rowWindowUnwatch(project);
    rowWindows.delete(project);
    return false;
  }
  if (typeof projectDrawsOpen === "function" && !projectDrawsOpen(project)) return false;
  const prev = rowWindows.get(project) || null;
  const list = Array.isArray(keys) ? keys : prev && Array.isArray(prev.keys) ? prev.keys : null;
  if (!list) return false;
  // ANOTHER PASS MAY HAVE RE-APPENDED THIS TABLE'S ROWS SINCE THE LAST ONE (queue row 1446): the reader's re-rank
  // re-appends every drawn row and knows nothing about the pads, so the pads are put back on their ends here, before
  // the slice is cut - a plan over a table whose body starts with a pad is a plan for rows nobody can see. This runs
  // before the `unchanged` return below, because a sweep that decides the window did not move still has to leave the
  // table's ends where the module put them.
  rowWindowSettlePads(project);
  const plan = rowWindowPlan(project, list, band, bodyTop, bodyH, tableW);
  // No box, no slice (queue row 1438): the table keeps the window it had and the book keeps the order, so the sweep a
  // re-shown pane asks for can cut one. Writing the empty plan here is the blank table the reader reported.
  if (plan.deferred) {
    rowWindows.set(project, {
      keys: list,
      drawn: plan.drawn,
      start: prev ? prev.start : 0,
      end: prev ? prev.end : 0,
      rowH: prev ? prev.rowH || 0 : 0,
      sig: prev ? prev.sig || "" : "",
      above: prev ? Number(prev.above) || 0 : 0,
      below: prev ? Number(prev.below) || 0 : 0,
      heights: prev && prev.heights instanceof Map ? prev.heights : new Map(),
      avgH: prev ? Number(prev.avgH) || 0 : 0,
      deferred: true,
    });
    rowWindowWatch(project);
    return false;
  }
  const unchanged = Boolean(
    prev &&
      prev.keys === list &&
      prev.start === plan.start &&
      prev.end === plan.end &&
      prev.drawn &&
      prev.drawn.length === plan.drawn.length &&
      // THE SPACERS ARE PART OF "NOTHING MOVED" (queue row 1485). A plan whose slice is the same can still ask for
      // different spacers - the height book improves as rows are measured - and a scroll that kept the slice while the
      // book moved left the table at the height it had before the measurement. The pads are the table's other half.
      Number(prev.above) === Number(plan.above) &&
      Number(prev.below) === Number(plan.below),
  );
  // The book is written before the DOM is touched: a paint that threw half way cannot leave a table whose entry
  // describes a different slice than its rows do.
  // The row-height cache travels with the table's own book: the tbody is rebuilt on every repaint, so a signature
  // stamped on the NODE would be thrown away with it (queue row 1372).
  rowWindows.set(project, {
    keys: list,
    drawn: plan.drawn,
    start: plan.start,
    end: plan.end,
    above: Number(plan.above) || 0,
    below: Number(plan.below) || 0,
    rowH: prev ? prev.rowH || 0 : 0,
    sig: prev ? prev.sig || "" : "",
    heights: prev && prev.heights instanceof Map ? prev.heights : new Map(),
    avgH: prev ? Number(prev.avgH) || 0 : 0,
  });
  // The table is on the page with a slice of its own, so its own box is watched from here on (queue row 1438): the
  // frame that follows a crossing is the one that re-plans it when it moves without a scroll.
  rowWindowWatch(project);
  if (unchanged && !force) return false;

  // Out with the rows the window no longer draws. A row the reader is using is always inside `plan.keys`
  // (rowWindowPlan keeps it), so this never takes their console off the page. A detail leaves the page with its row
  // but stays in state.detailEls: the cards, the drafts and the scroll books in it come back with the row.
  const keep = new Set(plan.keys);
  for (const [k, tr] of [...state.rowEls]) {
    if (state.rows.get(k)?.project !== project) continue;
    if (keep.has(k)) continue;
    tr.remove();
    state.rowEls.delete(k);
    const d = state.detailEls.get(k);
    if (d && d.isConnected) d.remove();
    const c = state.confirmEls.get(k);
    if (c && c.isConnected) c.remove();
    const kc = typeof kindConfirmEls !== "undefined" && kindConfirmEls.get(k);
    if (kc && kc.isConnected) kc.remove();
    if (state.refreshOffers && state.refreshOffers.has(k) && typeof clearRefreshOffer === "function") clearRefreshOffer(k);
  }

  const nodeOf = new Map();
  for (const tr of tbody.querySelectorAll("tr.row")) {
    if (state.rows.get(tr.dataset.key)?.project !== project) continue;
    nodeOf.set(tr.dataset.key, tr);
  }
  // ONE PARSE FOR THE ROWS THIS FRAME REACHES (queue row 1374). Every row the scroll brings in used to be its own
  // `tbody.innerHTML = rowHtml(row)`: 24 rows was 24 parses of a wide `<tr>`, and building them was the whole 73 ms
  // frame once the height read was gone. The same markup in one assignment is one parse and the same nodes, so the
  // frame patches the reached rows in instead of rebuilding a table one row at a time.
  const missing = [];
  for (const k of plan.keys) if (!nodeOf.has(k)) missing.push(k);
  if (missing.length) {
    for (const [k, tr] of rowWindowBuildRows(missing)) nodeOf.set(k, tr);
  }
  // The two spacers are the table's first and last children; their heights stand for the rows that are not there.
  const above = rowWindowGapOf(tbody, "above", plan.above);
  const below = rowWindowGapOf(tbody, "below", plan.below);
  if (above && tbody.firstElementChild !== above) tbody.insertBefore(above, tbody.firstElementChild || null);
  if (below && tbody.lastElementChild !== below) tbody.appendChild(below);
  // The node a key goes in front of: the next key of the list that is on the page, else the bottom spacer, else the
  // end of the table.
  const after = (i) => {
    for (let j = i + 1; j < plan.keys.length; j += 1) {
      const n = nodeOf.get(plan.keys[j]);
      if (n && n.isConnected) return n;
    }
    return below && below.isConnected ? below : null;
  };
  for (let i = 0; i < plan.keys.length; i += 1) {
    const k = plan.keys[i];
    const here = nodeOf.get(k);
    if (here && here.isConnected) {
      state.rowEls.set(k, here);
      continue;
    }
    let tr = here;
    if (!tr) {
      tr = rowWindowBuildRow(k);
      if (!tr) continue;
      nodeOf.set(k, tr);
    }
    state.rowEls.set(k, tr);
    tbody.insertBefore(tr, after(i));
    // What hangs under a row travels with it: its inline questions and the detail holding the reader's consoles.
    const under = [];
    const c = state.confirmEls.get(k);
    if (c) under.push(c);
    const kc = typeof kindConfirmEls !== "undefined" && kindConfirmEls.get(k);
    if (kc) under.push(kc);
    const d = rowDrawsOpen(k) ? state.detailEls.get(k) : null;
    if (d) under.push(d);
    let anchor = tr;
    for (const el of under) {
      tbody.insertBefore(el, anchor.nextElementSibling);
      anchor = el;
    }
  }
  // One pass over the mounted rows: the indent, the fold control and the lane a row hangs under are read from the
  // ORDER, which is the window's list rather than the nodes present.
  syncChildGroups(project);
  // A SCROLL DOES NOT MEASURE A ROW (queue row 1374). `rowWindowMeasure` reads every mounted row's rect, so every read
  // after the rows above it were mounted is a layout flush, and its answer feeds the spacer heights the NEXT plan
  // slices from: the median measured over one window moved the band, the moved band reconciled a second time in the
  // same 350 ms, and that second reconcile built the rows again. A row is as tall as its markup and its split, never as
  // tall as the slice it was drawn in, and a scroll changes neither the width nor the builder - the resize path drops
  // the cache (onRowWindowResize) and the repaint measures after a rebuild. So the scroll path patches the rows in and
  // leaves the height alone.
  if (!fromScroll) rowWindowMeasure(project);
  // THE ONE SHAPE THAT IS WRONG TO A READER IS WRITTEN DOWN (queue row 1446). Everything above believes it drew a
  // table: this is the line that asks whether the reader would agree. It costs two child comparisons when the rows
  // are where they belong, and it records the inputs behind anything else.
  rowWindowCheckBlank(project, plan, band, tbody);
  return true;
}

// A scroll or a resize asks for one frame, and the frame re-plans every table the board has drawn. A table whose band
// did not move answers false from applyRowWindow and costs one pass over its keys.
//
// THE BOXES ARE READ IN THE EVENT, BEFORE THE FRAME (queue rows 1357, 1364 and 1385). Each read is a layout flush,
// so a board that read the band per table paid a flush per table; the page's box is now 0..innerHeight and needs no
// read at all, and a pane's box is read once for every table inside it. What was left was the plan's own
// getBoundingClientRect for the table's top edge, taken from INSIDE the frame: any write that landed before that
// callback in the same frame (a scan repaint is one) made it a synchronous layout, and the census caught a reconcile
// frame whose only work was that one read at 22.4 ms. Nothing about the reading needs the frame: the scroll has
// already fired when this is asked for, both boxes have already moved, and a scroll event is dispatched before any
// rAF callback of its frame - so the reading is taken HERE, before the frame has written anything, and the frame
// consumes it instead of reading. A reading is keyed by the tbody it was taken from, so a table rebuilt between the
// event and the frame has no reading and the plan reads its own (a reading is never applied to a table it did not
// measure). The reading is also what keeps the two numbers one snapshot: the band and the table's top moved together,
// and the plan refuses either one when the band does not carry this table's scrollport.
let rowWindowReading = null;

// One reading of every drawn table's box, plus one band per scrollport. The band is read once per port (two tables in
// one pane share it); the table's own top is read per table because that is what differs. The reading carries the
// paint generation it was taken under: a paint that lands before the frame has rebuilt rows and may have moved every
// table below them, so the frame refuses a reading from an older generation and measures the boxes itself (queue row
// 1438 - the plan that painted the reader's blank table was cut from a snapshot of a layout the page had left).
function rowWindowReadNow() {
  const read = new Map();
  const bands = new Map();
  for (const project of [...rowWindows.keys()]) {
    const tbody = state.tbodyEls.get(project);
    if (!tbody || !tbody.isConnected) continue;
    const port = rowWindowPort(tbody);
    let band = bands.get(port);
    if (!band) {
      band = rowWindowBand(port);
      bands.set(port, band);
    }
    const rect = typeof tbody.getBoundingClientRect === "function" ? tbody.getBoundingClientRect() : null;
    // The table's width is part of the same snapshot (queue row 1487): the plan reads the height book at the width the
    // frame will draw at, so a width change between the event and the frame is visible to the plan without a second
    // layout read inside it.
    const table = tbody.parentElement || null;
    read.set(tbody, { band, bodyTop: rect ? Number(rect.top) || 0 : 0, bodyH: rect ? Number(rect.height) || 0 : 0, tableW: table ? Math.round(Number(table.clientWidth) || 0) : 0 });
  }
  return { gen: rowWindowPaintGen, read };
}

let rowWindowFrame = 0;
let rowWindowFrameMeasured = false;
// `measure` is what separates the two asks this one frame answers (queue row 1374). A scroll moves the band and nothing
// else, so its frame patches the reached rows in without measuring a row; a resize re-fits the columns, so its frame
// measures. An earlier ask in the same frame wins with the stronger one: a resize swallowed by a pending scroll frame
// would otherwise leave every row's height at the width it was measured at.
//
// `read` is the ask that moves the boxes (a scroll): the reading is taken in the event, before the frame's callbacks.
// An ask from the page's own repaint paths passes nothing - those run inside the task that just wrote the rows, and a
// read there would be the flush this path exists to avoid, so their frame reads whatever the reading did not cover.
function scheduleRowWindowSweep({ measure = false, read = false, trigger = "paint" } = {}) {
  if (read && typeof requestAnimationFrame === "function") rowWindowReading = rowWindowReadNow();
  if (rowWindowFrame) {
    if (measure) rowWindowFrameMeasured = true;
    return;
  }
  if (typeof requestAnimationFrame !== "function") return;
  // The ask that CREATES the frame is the one the record names (queue row 1446): a later ask that joins a pending
  // frame does not change what the reader's blank body was caused by, and a burst of a hundred scroll events is one
  // "scroll".
  rowWindowTrigger = trigger || "paint";
  rowWindowFrameMeasured = measure;
  rowWindowFrame = requestAnimationFrame(() => {
    rowWindowFrame = 0;
    const measured = rowWindowFrameMeasured;
    rowWindowFrameMeasured = false;
    // A snapshot from before the last paint describes a layout the page has left (queue row 1438): drop it and let the
    // plan read its own boxes, which is the one thing this frame must do rather than slice the wrong viewport.
    const reading = rowWindowReading && rowWindowReading.gen === rowWindowPaintGen ? rowWindowReading.read : null;
    rowWindowReading = null;
    const bands = new Map();
    for (const project of [...rowWindows.keys()]) {
      const tbody = state.tbodyEls.get(project);
      const known = reading && tbody ? reading.get(tbody) || null : null;
      const port = rowWindowPort(tbody);
      let band = known ? known.band : bands.get(port);
      if (!band) {
        band = rowWindowBand(port);
        bands.set(port, band);
      }
      applyRowWindow(project, { band, bodyTop: known ? known.bodyTop : null, bodyH: known ? known.bodyH : null, tableW: known ? known.tableW : null, fromScroll: !measured });
      // The rows this frame mounted are measured once, after the burst, so the book converges without a repaint.
      if (!measured) scheduleRowWindowHeightSettle(project);
    }
  });
}

// A resize is what turns a card into a scroller (a rail drag takes a table into `is-scroll`) without rebuilding it, so
// the resolved scrollport of every table is dropped before the sweep that follows.
function onRowWindowResize() {
  rowWindowPorts = new WeakMap();
  rowWindowGeomGen += 1;
  rowWindowDropHeights();
  scheduleRowWindowSweep({ measure: true, trigger: "resize" });
}

// ---- THE BOXES THEMSELVES ARE A TRIGGER (queue row 1438) ------------------------------------------------------
// The sweep used to be asked for by a scroll and by a window resize, and by nothing else. Every other way a drawn
// table's box moves was invisible to it: the assistant rail opening or closing (it is a flex item beside main, so the
// board narrows by up to 480 px and every card re-flows), the 140 ms column re-fit that follows, a folder's list being
// unfolded, a section appearing, a card folded above a table. Each moves rows against the reader's viewport with no
// scroll event and no window resize, and the slice stayed the one the old position drew - the reader's header-over-
// nothing table, which a reload fixed because a reload plans again.
//
// Two observers answer the question the events could not: did any drawn table's own box move against the viewport?
// An intersection change is exactly "a table entered or left what the reader can see" (and "a pane that was hidden is
// showing again"), and a scrollport's own size change is "the pane the rows live in was re-fitted or re-shown". Both
// schedule the same frame a scroll does, with no reading: the event is not a scroll, so no snapshot describes this
// frame and the plan measures the boxes itself.
let rowWindowTableIo = null;
let rowWindowPortRo = null;
// project -> { tbody, port }: what this project's table is watched through, so a repaint unobserves the node it
// replaced instead of leaving an observer holding every tbody the board has ever built.
const rowWindowWatched = new Map();
const rowWindowPortUse = new Map();

function rowWindowWatch(project) {
  if (typeof state === "undefined" || !state || !state.tbodyEls) return;
  const tbody = state.tbodyEls.get(project) || null;
  const port = tbody ? rowWindowPort(tbody) : null;
  const prev = rowWindowWatched.get(project) || null;
  if (prev && prev.tbody === tbody && prev.port === port) return;
  rowWindowUnwatch(project);
  rowWindowWatched.set(project, { tbody, port });
  if (tbody && port !== undefined) {
    if (typeof IntersectionObserver === "function") {
      if (!rowWindowTableIo) {
        rowWindowTableIo = new IntersectionObserver((entries) => {
          let crossed = false;
          for (const e of entries) {
            const is = Number(e.intersectionRatio) > 0;
            // The first report seeds the node's state; only a CHANGE is a table entering or leaving.
            if (e.target._rowWindowIn === undefined) {
              e.target._rowWindowIn = is;
              continue;
            }
            if (is === e.target._rowWindowIn) continue;
            e.target._rowWindowIn = is;
            crossed = true;
          }
          if (crossed) scheduleRowWindowSweep({ trigger: "observer" });
        }, { threshold: [0] });
      }
      rowWindowTableIo.observe(tbody);
    }
    if (port && typeof ResizeObserver === "function") {
      if (!rowWindowPortRo) {
        rowWindowPortRo = new ResizeObserver(() => {
          // The pane was shown, folded or re-fitted: the port a table resolved may not be the box it lives in now, and
          // at a new width its rows are a different height, so the cache and the measurement both go.
          rowWindowPorts = new WeakMap();
          rowWindowGeomGen += 1;
          rowWindowDropHeights();
          scheduleRowWindowSweep({ measure: true });
        });
      }
      const use = (rowWindowPortUse.get(port) || 0) + 1;
      if (use === 1) rowWindowPortRo.observe(port);
      rowWindowPortUse.set(port, use);
    }
  }
}

function rowWindowUnwatch(project) {
  const prev = rowWindowWatched.get(project) || null;
  if (!prev) return;
  rowWindowWatched.delete(project);
  if (prev.tbody && rowWindowTableIo) rowWindowTableIo.unobserve(prev.tbody);
  if (!prev.port) return;
  const use = (rowWindowPortUse.get(prev.port) || 0) - 1;
  if (use > 0) rowWindowPortUse.set(prev.port, use);
  else {
    rowWindowPortUse.delete(prev.port);
    if (rowWindowPortRo) rowWindowPortRo.unobserve(prev.port);
  }
}

if (typeof window !== "undefined" && window && typeof window.addEventListener === "function") {
  // A scroll asks for the reading too (queue row 1385): the event is dispatched before that frame's callbacks run, so
  // the boxes it reads are the ones the frame will slice, and the sweep's own callback reads no layout.
  const onScroll = () => scheduleRowWindowSweep({ read: true, trigger: "scroll" });
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onRowWindowResize, { passive: true });
  // A SCROLL OF A NESTED SCROLLPORT IS A TRIGGER TOO (queue row 1371). A `scroll` event does not bubble, so the
  // window's listener above never hears one from the board's own pane (`#projects > .root-group > .root-body`, and
  // the card's `.wt-scroll` in the layout where that one scrolls): the pane moved, no frame was asked for, and the
  // pane painted the slice the previous position had drawn - the reader's blank table. The listener is delegated in
  // the CAPTURE phase on `document`, which every descendant scrollport's event passes through, rather than bound to
  // each pane: `rowWindowPort` is resolved per table and dropped on resize (a rail drag turns a card into a scroller
  // without rebuilding it), so a per-element binding would have to be re-made on the same edges the cache is. The
  // window listener stays for the page's own scroll, which is dispatched at the root and never captured here. The
  // sweep is one frame per burst whatever asks for it, and a table whose band did not move answers false, so a
  // scrollport that holds no drawn table costs one pass and no paint.
  if (typeof document !== "undefined" && document && typeof document.addEventListener === "function") {
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
  }
}
