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
//   the arithmetic      ROW_WINDOW_OVERSCAN, ROW_WINDOW_ROW_H, ROW_WINDOW_PIN_REACH, rowWindowBand, rowWindowSlice,
//                       rowWindowRowH, rowWindowMeasure: which indices of one project's drawn order the band covers,
//                       how tall one row is (measured, then remembered), and how far past the band a row the reader
//                       is using is kept.
//   the plan            rowWindowPlan: the ordered keys in, the drawn keys out, with the spacer heights above and
//                       below and the set the grouping must read (rowWindowDrawnKeys).
//   the paint           rowWindowGapRow and applyRowWindow: the reconciler a scroll runs, which mounts the keys that
//                       came in, unmounts the ones that left and leaves every row in both windows the same node.
//   the scroll          scheduleRowWindowSweep: one frame per scroll burst, over every project the board has drawn.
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

// The band the reader can see, in document coordinates. `window.scrollY` is layout px and every height in this file is
// a layout height, so the two are the same space.
//
// THIS IS THE READ A FRAME MAKES ONCE. Both properties are a layout read: after the frame's previous table has written
// its rows the document is dirty, and the read is what flushes it, so asking again per table paid a flush per table
// for a band that cannot have moved between two tables of one frame. Row 1342 measured a per-table layout read at
// 29.5 ms on its own fixture; what this fixes is the COUNT, and the frame time before and after is in
// docs/reports/. The frame reads the band and hands the reading to every table's plan; a plan called on its own still
// reads it for itself.
function rowWindowBand() {
  const top = Number(window.scrollY) || 0;
  const h = Number(window.innerHeight) || ROW_WINDOW_BAND_H;
  return { top, bottom: top + h };
}

// Which indices of one table's drawn order the band covers, plus `overscan` rows past each edge. Pure: `total` is the
// number of rows the table would draw, `bodyTop` is where the table starts in the document, and every row is `rowH`
// tall. A table entirely below the fold answers start === end === 0, which is the honest answer (nothing is on
// screen) and leaves one spacer standing for it.
function rowWindowSlice({ total = 0, rowH = ROW_WINDOW_ROW_H, bodyTop = 0, band = null, overscan = ROW_WINDOW_OVERSCAN } = {}) {
  const n = Math.max(0, Math.round(Number(total) || 0));
  const h = Number(rowH) > 0 ? Number(rowH) : ROW_WINDOW_ROW_H;
  const b = band && Number.isFinite(band.top) ? band : rowWindowBand();
  const pad = Math.max(0, Number(overscan) || 0) * h;
  const first = Math.floor((b.top - pad - bodyTop) / h);
  const last = Math.ceil((b.bottom + pad - bodyTop) / h);
  const start = Math.max(0, Math.min(n, first));
  const end = Math.max(start, Math.min(n, last));
  return { start, end };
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
  rowWindows.set(project, {
    keys: Array.isArray(keys) ? keys : plan.drawn,
    drawn: plan.drawn,
    start: plan.start,
    end: plan.end,
    rowH: (prev && prev.rowH) || 0,
  });
}

// Everything the frame needs to draw one project's table: the keys it may build, the slice of them the band covers,
// and the spacer heights that stand for the rest.
//
// `band` is the frame's ONE reading of the scroll band (rowWindowBand). A frame re-plans every table it has drawn, and
// the band is the same for all of them, so the caller reads it once and passes it in. Omitted - a plan called on its
// own, by a test or by a single-table path - the plan reads it for itself, which is what this function always did.
// Nothing else about the decision changes: the slice, the pin, the spacers and the row height come from the same
// arithmetic whether the band arrived as an argument or was read here.
function rowWindowPlan(project, keys, band = null) {
  const list = Array.isArray(keys) ? keys : [];
  const drawable = [];
  for (const k of list) {
    const row = state.rows.get(k);
    if (!row) continue;
    if (typeof tableHidesRow === "function" && tableHidesRow(row)) continue;
    drawable.push(k);
  }
  const rowH = rowWindowRowH(project);
  // The frame's reading when it handed one down; otherwise this table reads for itself.
  const windowBand = band && Number.isFinite(Number(band.top)) && Number.isFinite(Number(band.bottom)) ? band : rowWindowBand();
  const tbody = state.tbodyEls.get(project);
  let bodyTop = 0;
  if (tbody && typeof tbody.getBoundingClientRect === "function") {
    // A viewport rect plus the scroll position, and the scroll position is the band's own `top`: one reading serves
    // both, so this line no longer takes a second one per table. The arithmetic is the same - rowWindowBand's top IS
    // `Number(window.scrollY) || 0` - and the two reads were consecutive statements in one synchronous call.
    bodyTop = tbody.getBoundingClientRect().top + (Number(windowBand.top) || 0);
  }
  const { start: bandStart, end: bandEnd } = rowWindowSlice({ total: drawable.length, rowH, bodyTop, band: windowBand, overscan: ROW_WINDOW_OVERSCAN });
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
  return {
    total: drawable.length,
    drawn: drawable,
    start,
    end,
    keys: drawable.slice(start, end),
    rowH,
    above: start * rowH,
    below: (drawable.length - end) * rowH,
  };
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

// Measure one row's height off the rows that are on screen, and remember it for this table. The median, not the mean:
// one row carrying a wrapped chip strip is taller than the rest and must not stretch the spacer for thirty rows.
function rowWindowMeasure(project) {
  const tbody = state.tbodyEls.get(project);
  if (!tbody || !tbody.isConnected) return;
  const heights = [];
  for (const tr of tbody.querySelectorAll("tr.row")) {
    if (tr.classList.contains("is-fold-hidden")) continue;
    const h = tr.getBoundingClientRect().height;
    if (Number(h) > 0) heights.push(Number(h));
  }
  if (heights.length < 3) return;
  heights.sort((a, b) => a - b);
  const mid = heights[Math.floor(heights.length / 2)];
  const e = rowWindows.get(project);
  if (!e) return;
  // Only a real move is a measurement: a half-pixel difference would re-plan every sweep.
  if (!(Math.abs((Number(e.rowH) || 0) - mid) > 0.5)) return;
  e.rowH = mid;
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
// list the last paint used. `band` is the frame's one reading of the scroll band, handed on to the plan - a frame
// re-plans every table it has drawn and the band is the same for all of them (see rowWindowBand). It mounts the rows
// the new window needs and unmounts the ones it does not, and it never moves a row that is already on the page: the
// reader's rank (reorder) owns the visible order, so a scroll only puts the newly reached rows where the list says
// they belong. Every row that is in both windows keeps its node, and the answer says whether anything on the table
// moved at all - a scroll inside the overscan's slack costs one comparison per key and no write.
function applyRowWindow(project, { keys = null, force = false, band = null } = {}) {
  const tbody = state.tbodyEls.get(project);
  if (!tbody || !tbody.isConnected) {
    rowWindows.delete(project);
    return false;
  }
  if (typeof projectDrawsOpen === "function" && !projectDrawsOpen(project)) return false;
  const prev = rowWindows.get(project) || null;
  const list = Array.isArray(keys) ? keys : prev && Array.isArray(prev.keys) ? prev.keys : null;
  if (!list) return false;
  const plan = rowWindowPlan(project, list, band);
  const unchanged = Boolean(
    prev && prev.keys === list && prev.start === plan.start && prev.end === plan.end && prev.drawn && prev.drawn.length === plan.drawn.length,
  );
  // The book is written before the DOM is touched: a paint that threw half way cannot leave a table whose entry
  // describes a different slice than its rows do.
  rowWindows.set(project, { keys: list, drawn: plan.drawn, start: plan.start, end: plan.end, rowH: prev ? prev.rowH || 0 : 0 });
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
    const tr = rowWindowBuildRow(k);
    if (!tr) continue;
    nodeOf.set(k, tr);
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
  rowWindowMeasure(project);
  return true;
}

// A scroll or a resize asks for one frame, and the frame re-plans every table the board has drawn. A table whose band
// did not move answers false from applyRowWindow and costs one pass over its keys.
//
// THE BAND IS READ HERE, ONCE, because it is the frame's: every table shares one scroll position and one viewport, and
// each read is a layout flush, so reading it inside the loop cost a flush per table (row 1342 measured one at 29.5 ms
// on its own fixture). The reading is passed down; nothing about what a table decides changes.
let rowWindowFrame = 0;
function scheduleRowWindowSweep() {
  if (rowWindowFrame) return;
  if (typeof requestAnimationFrame !== "function") return;
  rowWindowFrame = requestAnimationFrame(() => {
    rowWindowFrame = 0;
    const band = rowWindowBand();
    for (const project of [...rowWindows.keys()]) applyRowWindow(project, { band });
  });
}

if (typeof window !== "undefined" && window && typeof window.addEventListener === "function") {
  window.addEventListener("scroll", scheduleRowWindowSweep, { passive: true });
  window.addEventListener("resize", scheduleRowWindowSweep, { passive: true });
}
