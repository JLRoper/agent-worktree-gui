// virtual-rows.js - how many worktree rows the board draws, and where the rest of the list's height comes from.
//
// WHY THIS FILE EXISTS (queue row 1342). Measured on the live board 2026-12-21: one project drew 61 worktree rows
// while 9 were on a 1000px screen. The turnover subtree and its children are never held back by the chart's top N
// (public/charts.js chartTopSplit), so a busy project's chart is not capped at ten; every scan rebuild, every row
// expand and every scroll then paid layout for the rows nobody could see. The same measurement named the board's
// factor: roughly ten times the DOM and layout it needed.
//
// WHAT IS HERE. The window itself, as arithmetic and remembered heights, with no DOM writes:
//
//   vtHeightOf / vtRememberHeight / vtMeans
//                          one measured height per row key, and the mean of the measured rows as the estimate for a
//                          row nobody has drawn yet. A row's height includes its detail when the detail is open.
//   vtMeasureRows          read the drawn rows' boxes after a paint and remember them. The window is only as good as
//                          this memory: the pads are the sum of the hidden rows' heights, so a list measured once and
//                          then scrolled keeps the document exactly as tall as the full list.
//   vtPinnedKeys           the rows the reader has OPEN. An open row is drawn wherever it sits: its detail carries
//                          cards, a console and the reader's typing, and taking it out of the document loses all three.
//   vtPlanFor              the plan: which keys are drawn, the pieces in order (a row or a pad), the pad heights and
//                          a signature a caller compares to know whether a repaint is needed. Every row drawn means
//                          no plan at all, which is the shape the board had before this file: short lists are
//                          untouched by the window.
//   vtPlanSig              the signature of a plan's pieces, for the scroll sweep's "changed?" question.
//
// WHAT IS NOT HERE. The painting: public/board/row-order.js owns the DOM (renderProjectRows builds the pieces,
// vtSweep repaints a window whose keys changed, reorder keeps pads in their place). This file reads the tbody's box
// and the page's scroll and returns the answer; it writes nothing.
//
// THE MEASUREMENT IT CANNOT MAKE. `tbody.getBoundingClientRect()` is the whole geometry: the table body's page
// position is its box top plus the scroll, and the rows inside it start there. A collapsed project draws nothing and
// a table nobody has placed has no box, so both answer null and the caller draws whatever it was going to draw.
const VT_OVERSCAN = 8;
// The height a row is assumed to be before one has been measured. Measured board rows were 56px at 1760x1000 and
// 37px when their chips did not wrap; 56 is the first paint's honest guess and the first paint is the only one
// that uses it for a row it has not drawn.
const VT_ROW_H = 56;
// A list this short is drawn whole: the window's own bookkeeping (two pad rows and a scroll listener) costs more
// than the rows it hides.
const VT_MIN_ROWS = 24;
// A viewport shorter than this is not a board anybody is reading (a hidden pane reports 0), so the whole list is
// drawn rather than a window onto a pane with no height.
const VT_MIN_VIEW = 240;

const vtHeights = new Map();
const vtMeans = new Map();

function vtHeightOf(project, key) {
  const h = vtHeights.get(key);
  if (Number.isFinite(h) && h > 0) return h;
  const mean = vtMeans.get(project);
  return Number.isFinite(mean) && mean > 0 ? mean : VT_ROW_H;
}

function vtRememberHeight(project, key, h) {
  if (!key || !Number.isFinite(h) || h <= 0 || h > 4000) return;
  vtHeights.set(key, h);
  const mean = vtMeans.get(project);
  vtMeans.set(project, Number.isFinite(mean) && mean > 0 ? mean * 0.7 + h * 0.3 : h);
}

// The box of ONE drawn row, remembered. An open row's height is its row plus the detail that follows it.
function vtMeasureRowNode(project, key, tr) {
  if (!tr || !key) return 0;
  const box = tr.getBoundingClientRect();
  let h = box ? box.height : 0;
  const next = tr.nextElementSibling;
  if (next && next.classList && next.classList.contains("detail")) h += next.getBoundingClientRect().height;
  if (h > 0) vtRememberHeight(project, key, h);
  return h;
}

// Read the boxes of every row the tbody holds now and remember each one. A full rebuild measures what it drew, once;
// the scroll sweep is careful to touch only the rows whose height can have changed (vtMeasurePending), because a
// rect read after a repaint is a layout, and a wheel step must not pay for the whole window.
function vtMeasureRows(project) {
  const tbody = state.tbodyEls?.get?.(project);
  if (!tbody || !tbody.isConnected) return 0;
  let n = 0;
  const live = new Set();
  for (const tr of tbody.querySelectorAll("tr.row[data-key]")) {
    const key = tr.dataset.key;
    if (!key) continue;
    const h = vtMeasureRowNode(project, key, tr);
    if (!(h > 0)) continue;
    vtDirty.delete(key);
    vtOpen.set(key, typeof rowDrawsOpen === "function" ? Boolean(rowDrawsOpen(key)) : false);
    live.add(key);
    n += 1;
  }
  // A renamed or removed tree must not leave its old height behind: the mean it fed is remeasured from the rows
  // this project really has.
  if (live.size) {
    for (const key of [...vtHeights.keys()]) {
      if (!key.startsWith(`${project}::`)) continue;
      if (!live.has(key) && !state.rows?.has?.(key)) vtHeights.delete(key);
    }
  }
  return n;
}

// The keys the reader has open. `rowDrawsOpen` is the board's own answer (focus mode keeps every row minimized, so an
// expanded key in that mode draws no detail); it is asked by name so this file loads before the page's painter.
function vtPinnedKeys(project) {
  const out = new Set();
  const expanded = state.expanded;
  if (!expanded || !expanded.size) return out;
  const open = typeof rowDrawsOpen === "function" ? rowDrawsOpen : null;
  for (const key of expanded) {
    if (!key.startsWith(`${project}::`)) continue;
    if (!open || open(key)) out.add(key);
  }
  return out;
}

// ---- what the sweep must remeasure: a row whose box can have changed since the last read ---------------------
// A wheel step must not pay a layout for every drawn row. Two things change a row's height: the reader opens or
// closes it (its detail leaves or arrives), and a repaint replaces it with a node carrying new cells. The first is
// detected by comparing the open state the plan pinned against the one the board answers now; the second is marked
// by the painter (placeRow calls vtMarkDirty). Everything else keeps the height it was measured at.
const vtOpen = new Map();
const vtDirty = new Set();

function vtMarkDirty(key) {
  if (!key) return;
  vtDirty.add(key);
  vtHeights.delete(key);
}

function vtMeasurePending(project, order) {
  let n = 0;
  if (Array.isArray(order)) {
    for (const key of order) {
      const open = typeof rowDrawsOpen === "function" ? Boolean(rowDrawsOpen(key)) : false;
      if (vtOpen.get(key) === open) continue;
      vtOpen.set(key, open);
      const tr = state.rowEls?.get?.(key);
      if (tr && tr.isConnected && vtMeasureRowNode(project, key, tr) > 0) n += 1;
    }
  }
  for (const key of [...vtDirty]) {
    if (!key.startsWith(`${project}::`)) continue;
    const tr = state.rowEls?.get?.(key);
    if (!tr || !tr.isConnected) continue;
    if (vtMeasureRowNode(project, key, tr) > 0) n += 1;
    vtDirty.delete(key);
  }
  return n;
}

// ---- the book the painter keeps: the painted order and the plan that was drawn -------------------------------
// Kept here rather than on the page's `state` so public/app.js (the one file this card must not claim) stays untouched,
// and so the two facts travel with the arithmetic that produced them. `vtOrderOf` is the FULL painted order of a
// project, window or no window; `vtPlanOf` is the plan the last paint or sweep applied (null when every row is drawn).
const vtOrders = new Map();
const vtPlans = new Map();

function vtOrderOf(project) {
  return vtOrders.get(project) || null;
}

function vtSetOrder(project, keys) {
  if (Array.isArray(keys)) vtOrders.set(project, keys);
  return keys;
}

function vtPlanOf(project) {
  return vtPlans.get(project) || null;
}

function vtSetPlan(project, plan) {
  if (plan) vtPlans.set(project, plan);
  else vtPlans.delete(project);
  return plan;
}

function vtPlanSig(plan) {
  if (!plan) return "";
  return plan.pieces.map((p) => (p.pad != null ? `-${Math.round(p.pad)}` : p.key)).join("|");
}

// The window, or null when every row is drawn.
//
// `keys` is the project's full drawn order (the order renderProjectRows would paint without a window). The tbody's box
// says where the list starts on the page; the scroll and the viewport say which part of it is being read. A run of
// hidden rows becomes one pad piece at the sum of their heights, so the document keeps the height it would have had.
function vtPlanFor(project, keys) {
  const count = Array.isArray(keys) ? keys.length : 0;
  if (count < VT_MIN_ROWS) return null;
  const tbody = state.tbodyEls?.get?.(project);
  if (!tbody || !tbody.isConnected || typeof tbody.getBoundingClientRect !== "function") return null;
  const win = typeof window !== "undefined" ? window : null;
  const scrollY = Number(win?.scrollY) || 0;
  const viewH = Number(win?.innerHeight) || 0;
  if (viewH < VT_MIN_VIEW) return null;
  const box = tbody.getBoundingClientRect();
  if (!box || !Number.isFinite(box.top)) return null;
  const contentTop = box.top + scrollY;
  const viewTop = scrollY - contentTop;
  const viewBot = viewTop + viewH;

  const hs = keys.map((key) => vtHeightOf(project, key));
  let total = 0;
  for (const h of hs) total += h;

  // The first row whose box ends below the viewport's top, and the first one that starts below its bottom.
  let start = count;
  let end = count;
  let acc = 0;
  for (let i = 0; i < count; i += 1) {
    if (acc + hs[i] > viewTop) {
      start = i;
      break;
    }
    acc += hs[i];
  }
  acc = 0;
  for (let i = 0; i < count; i += 1) {
    acc += hs[i];
    if (acc >= viewBot) {
      end = i + 1;
      break;
    }
  }
  // A list entirely above or below the viewport still draws a chunk at the end nearest the reader, so scrolling
  // back onto it does not meet an empty card.
  if (start >= count) start = count;
  end = Math.max(end, Math.min(count, start + 1));
  start = Math.max(0, start - VT_OVERSCAN);
  end = Math.min(count, end + VT_OVERSCAN);
  if (end - start < VT_OVERSCAN * 2) {
    end = Math.min(count, start + VT_OVERSCAN * 2);
    start = Math.max(0, end - VT_OVERSCAN * 2);
  }

  // The reader's open rows are drawn too, outside the window when they have to be. They are separate segments, never
  // a stretch from the open row to the window: one open row at the top and a scroll to the bottom of a hundred rows
  // must not draw the hundred between them.
  const pinned = [];
  const open = vtPinnedKeys(project);
  if (open.size) {
    for (let i = 0; i < count; i += 1) if (open.has(keys[i])) pinned.push(i);
  }
  const ranges = [[start, end]];
  for (const i of pinned) {
    if (i >= start && i < end) continue;
    ranges.push([i, i + 1]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  // Everything is drawn: there is no window, and no pads.
  if (merged.length === 1 && merged[0][0] === 0 && merged[0][1] === count) return null;

  const pieces = [];
  const drawn = [];
  let cursor = 0;
  for (const [a, b] of merged) {
    if (a > cursor) pieces.push({ pad: hs.slice(cursor, a).reduce((sum, h) => sum + h, 0), from: cursor, to: a });
    for (let i = a; i < b; i += 1) {
      pieces.push({ key: keys[i], index: i });
      drawn.push(keys[i]);
    }
    cursor = b;
  }
  if (cursor < count) pieces.push({ pad: hs.slice(cursor, count).reduce((sum, h) => sum + h, 0), from: cursor, to: count });
  const plan = {
    project,
    pieces,
    keys: new Set(drawn),
    rows: drawn,
    start,
    end,
    count,
    total,
    height: total,
  };
  plan.sig = vtPlanSig(plan);
  return plan;
}
