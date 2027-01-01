// row-order.js - cut 3 of the three in public/render-projects.js: where a row and its cards sit.
//
// Cut 3 of the three in the card for public/render-projects.js, entry 6 of the order of work in
// docs/reports/module-separation-2026-11-28.html (row 530). It is a move, not a rewrite: lines
// 1,125-1,966 of the card's base (1,379-2,223 of this tree's base, 96e5b974) are below, verbatim,
// and no body was rewritten and no call site touched.
//
// WHAT IS HERE. The age column: RING_C and the clock under the row - noteScan, eventLifeAt, lifeAtFor,
// ringState, ringOffset, ringStroke, lifeState, lifeTitle, lifeCellHtml, nextReadLabel, nextReadTitle,
// nextReadCellHtml, paintLifeCell and paintNextReadCell (the age number and the chips, the ring and its
// countdown). The row lookups and the two green pulses: rowKeyForThread, pulseRow and pulseProject. The
// stabilise hold: STABILIZE_KEY, stabilizeOn, projectHasOpenRow, rowHasOpenCard, orderedAgents,
// rememberAgentOrder and rememberAgentOrders. The re-rank: reorder and the two move flashes
// (flashMovedByKey, flashMoved). The SSE batch: pendingRows, rowFrame and queueRow, with its two
// drains (flushRowsImmediate for a hidden tab, flushRowsChunked for a visible one). The detail
// signature: DETAIL_VOLATILE, stableStringify and rowDetailSig. And the drawing path: placeRow,
// removeRow and renderProjectRows.
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: every
// top-level `function` here is a window property, every `const`/`let` a binding another script reads by
// bare name. This file DECLARES ONLY - RING_C, STABILIZE_KEY, the pendingRows Map, rowFrame and
// DETAIL_VOLATILE are literal initialisers - so being loaded before render-projects.js and app.js costs
// nothing. public/render-projects.js keeps the header and the record of this surface, and app.js
// re-exports the names on window.WMApp.projects.

// ---- the age column: last life seen, plus a ring that fills toward the next read --------------
// The number is NOT "time since last poll" (that is the ring): it is the last moment any liveness
// evidence fired for this worktree. The ring fills up to the moment the row is due to be read again,
//
// The cadence the server sends is what the scheduler WOULD apply; when the panel is behind (a big
// fleet, a slow repo) the real gap is longer, so the ring is sized to the observed gap once we
// have one -- otherwise it empties 30s in and then sits empty for a minute, which reads as broken.
const RING_C = 2 * Math.PI * 6;

function noteScan(row) {
  const key = keyOf(row.project, row.path);
  const t = Date.parse(row.scannedAt || "");
  if (!Number.isFinite(t)) return;
  const configured = Math.max(1, Number(row.pollSeconds || state.settings.worktreeSeconds || 5));
  const prev = state.lastScanAt.get(key);
  if (Number.isFinite(prev) && t > prev) {
    const gap = (t - prev) / 1000;
    // A 30s resync can be the first time we see two scans of a 5s row; that gap (30s) says nothing
    // about how often the row is really read, so only gaps inside a sane multiple are believed.
    if (gap > 0 && gap <= configured * 4) {
      const smoothed = state.pollGap.has(key) ? state.pollGap.get(key) * 0.6 + gap * 0.4 : gap;
      state.pollGap.set(key, smoothed);
    }
  }
  state.lastScanAt.set(key, t);
}

// The newest moment anything told us this worktree is alive: what the last scan found, or an event we received
// that belongs to one of its agents. An event is a fresh look at the tree, so it also restarts the ring.
function eventLifeAt(row) {
  return state.eventLife.get(keyOf(row.project, row.path)) || 0;
}

function lifeAtFor(row) {
  return Math.max(eventLifeAt(row), Date.parse(row.lastAliveAt || "") || 0);
}

function ringState(row) {
  const now = Date.now();
  const scannedRaw = Date.parse(row.scannedAt || "");
  const fromEvent = eventLifeAt(row);
  // The ring counts toward the NEXT READ. An event we just received says the tree is busy now, so the count starts
  // again from it - which is the "reset the donut" the reader asked for. Where neither is known, leave it unknown.
  const scanned = Number.isFinite(scannedRaw) ? Math.max(scannedRaw, fromEvent) : fromEvent || scannedRaw;
  const configured = Math.max(1, Number(row.pollSeconds || state.settings.worktreeSeconds || 5));
  const observed = state.pollGap.get(keyOf(row.project, row.path)) || 0;
  // Never shorter than the configured cadence, never more than 10x it (a stuck row must not turn
  // into a 10-minute ring that looks frozen).
  const every = Math.max(configured, Math.min(Math.round(observed), configured * 10));
  // Rows are deliberately staggered inside their cadence, so the moment this one is really due is the
  // server's own stamp (`nextReadAt`), not scannedAt plus a cadence: sized from the cadence, a phased
  // row's ring would fill early and then sit full until its turn came round. Fall back to the cadence
  // when a row predates the field.
  const dueRaw = Date.parse(row.nextReadAt || "");
  const due = Number.isFinite(dueRaw) ? dueRaw : Number.isFinite(scanned) ? scanned + every * 1000 : NaN;
  const total = Number.isFinite(due) && Number.isFinite(scanned) ? Math.max(1000, due - scanned) : every * 1000;
  const remain = Number.isFinite(due) ? Math.max(0, due - now) : 0;
  const overdue = Number.isFinite(due) ? Math.max(0, now - due) : 0;
  const frac = Math.min(1, remain / total);
  // The ring counts UP to the next read: empty the moment a row is scanned, full and green when it is
  // due again. `frac` is what is left, `fill` is what has elapsed.
  return { now, scanned, configured, every, total, remain, overdue, frac, fill: 1 - frac };
}

function ringOffset(st) {
  // The drawn length is circumference minus offset, so leaving `frac` undrawn means the arc grows as
  // the row approaches its next read: empty just after a scan, full when the row is due.
  return (RING_C * st.frac).toFixed(2);
}

function ringStroke(st) {
  if (st.overdue > st.total * 0.5) return "var(--red)";
  if (st.overdue > 0) return "var(--amber)";
  return st.fill >= 0.9 ? "var(--green)" : "var(--dim)";
}

// The Life column's own facts: the last moment this worktree was seen alive, whether there is one at all, and why if
// it was not the scan that said so (a running panel agent IS life observed by us, and so is any event we received).
// Shared by the builder and the once-a-second painter so the cell cannot say two different things about one row.
function lifeState(row) {
  const running = panelFor(row)?.running;
  const fromEvent = eventLifeAt(row);
  const alive = running ? Date.now() : lifeAtFor(row) || NaN;
  const live = Number.isFinite(alive);
  const why = running
    ? " (a panel agent is running here now)"
    : fromEvent && fromEvent >= (Date.parse(row.lastAliveAt || "") || 0)
      ? " (an event we received for this worktree)"
      : "";
  return { alive, live, why };
}

function lifeTitle(row) {
  const { alive, live, why } = lifeState(row);
  return (
    `last life ${live ? `${fmtDur(Date.now() - alive)} ago${why}` : "never seen"} · polled ${relTime(row.scannedAt)} ago · ` +
    "chips are the evidence: ⧉ hermes session · ● board PID · :port dev server · ✎ files edited"
  );
}

function lifeCellHtml(row) {
  const { alive, live } = lifeState(row);
  const label = live ? fmtDur(Date.now() - alive) : "never live";
  return `<td class="age nowrap" data-key="${esc(keyOf(row.project, row.path))}" title="${esc(lifeTitle(row))}">
      <span class="age-line"><span class="age-num${live ? "" : " dimmer"}">${esc(label)}</span></span><span class="sigs">${sigChips(row)}</span></td>`;
}

// The next-read column: the ring that fills toward the moment this row is due to be read again, and the bare figure
// beside it. The figure is all the cell says - "4s" while the read is owed, and the lateness once it is past - because
// the countdown moves every second and a sentence there read as three different states to scan for. The words live in
// nextReadTitle, so the tooltip still spells the state out; the .late class keys on the same `overdue > 0` the label
// does, so the amber can never disagree with the number it colours.
function nextReadLabel(st) {
  return st.overdue > 0 ? fmtDur(st.overdue) : `${Math.max(0, Math.ceil(st.remain / 1000))}s`;
}

function nextReadTitle(st) {
  const cadence = st.every === st.configured ? `every ${st.every}s` : `every ${st.every}s, observed (configured ${st.configured}s)`;
  const when = st.overdue > 0 ? `overdue ${fmtDur(st.overdue)}` : `due in ${Math.max(0, Math.ceil(st.remain / 1000))}s`;
  return `next read ${when} (${cadence}) · click the ring to read this worktree now`;
}

function nextReadCellHtml(row) {
  const st = ringState(row);
  const key = esc(keyOf(row.project, row.path));
  return `<td class="nextread nowrap" data-key="${key}" title="${esc(nextReadTitle(st))}">
      <button class="poll-btn" data-refresh-row="${key}" type="button" title="read this worktree now"><svg class="poll-ring" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <circle class="poll-track" cx="8" cy="8" r="6" fill="none" stroke-width="2"></circle>
        <circle class="poll-arc" cx="8" cy="8" r="6" fill="none" stroke-width="2" transform="rotate(-90 8 8)" stroke-dasharray="${RING_C.toFixed(2)}" stroke-dashoffset="${ringOffset(st)}" stroke="${ringStroke(st)}"></circle>
      </svg></button><span class="next-num${st.overdue > 0 ? " late" : ""}">${esc(nextReadLabel(st))}</span></td>`;
}

function paintLifeCell(cell, row) {
  const { alive, live } = lifeState(row);
  const num = cell.querySelector(".age-num");
  if (num) {
    const text = live ? fmtDur(Date.now() - alive) : "never live";
    if (num.textContent !== text) num.textContent = text;
    num.classList.toggle("dimmer", !live);
  }
  const title = lifeTitle(row);
  if (cell.title !== title) cell.title = title;
}

function paintNextReadCell(cell, row) {
  const st = ringState(row);
  const arc = cell.querySelector(".poll-arc");
  if (arc) {
    // Only write the attributes that actually moved: this runs for every visible row every second,
    // and an unnecessary attribute write on an SVG node still costs style invalidation.
    const off = ringOffset(st);
    const stroke = ringStroke(st);
    if (arc.getAttribute("stroke-dashoffset") !== off) arc.setAttribute("stroke-dashoffset", off);
    if (arc.getAttribute("stroke") !== stroke) arc.setAttribute("stroke", stroke);
  }
  const num = cell.querySelector(".next-num");
  if (num) {
    const text = nextReadLabel(st);
    if (num.textContent !== text) num.textContent = text;
    num.classList.toggle("late", st.overdue > 0);
  }
  const title = nextReadTitle(st);
  if (cell.title !== title) cell.title = title;
}

// The worktree row an agent's thread belongs to, if it has one: the owner path on its newest turn. An agent with no
// owner sits in the unattached panel, so there is no row on the board to light up for it.
// Cached per render generation: this is asked once per streamed line, and a turn emits hundreds of them. The cache
// dies with the rest of the panel maps, which is whenever a row or an owner changes.
function rowKeyForThread(thread) {
  if (!thread) return null;
  if (!threadRowKeyCache) threadRowKeyCache = new Map();
  if (threadRowKeyCache.has(thread)) return threadRowKeyCache.get(thread);
  const conv = conversations().find((c) => c.thread === thread);
  const owner = conv?.latest?.ownerPath || conv?.first?.ownerPath || "";
  let key = null;
  if (owner) {
    const p = normPath(owner).toLowerCase();
    for (const [k, row] of state.rows) {
      if (normPath(row.path).toLowerCase() === p) {
        key = k;
        break;
      }
    }
  }
  threadRowKeyCache.set(thread, key);
  return key;
}

// The green pulse a row gets when the scanner finds life - reused here, so an event and a scan say the same thing.
function pulseRow(key) {
  const tr = rowNode(key);
  if (!tr) return;
  tr.classList.remove("flash-idle"); // a grey flash gives way to the green one: a new animation name starts fresh
  restartClassAnimation(tr, "flash", "flashrow");
  clearTimeout(tr._flashT);
  tr._flashT = setTimeout(() => tr.classList.remove("flash"), flashRowMs() + 40);
}

function pulseProject(project) {
  if (!project) return;
  const sec = document.querySelector(`section.project[data-project="${CSS.escape(project)}"]`);
  // Only a collapsed project: an open one shows its rows, and they are the ones that flash when something happens.
  if (!sec || !sec.classList.contains("collapsed")) return;
  sec.classList.remove("flash");
  void sec.offsetWidth;
  sec.classList.add("flash");
  clearTimeout(sec._flashT);
  sec._flashT = setTimeout(() => sec.classList.remove("flash"), flashProjectMs() + 40);
}

// ---- stabilize reordering -------------------------------------------------------------------
// A list that re-sorts while the reader has something open in it moves the thing they are reading. With this on, a
// list freezes the moment one of its own elements is expanded: a project's worktree rows stop re-ranking while any of
// them is open, and the agent cards in one worktree stop re-ranking while any of those cards is open. Off, everything
// sorts on every paint as it always did. Saved in this browser.
const STABILIZE_KEY = "wtgui.stabilize";
function stabilizeOn() {
  try {
    const raw = localStorage.getItem(STABILIZE_KEY);
    // On by default: a board that shuffles under an open row is the surprise, not the absence of shuffling.
    return raw === null ? true : raw !== "0";
  } catch {
    return true;
  }
}

// Is anything open in this list? Rows of a project, and cards of a row.
function projectHasOpenRow(name) {
  for (const key of state.expanded) if (state.rows.get(key)?.project === name) return true;
  return false;
}

function rowHasOpenCard(threads) {
  return threads.some((t) => !state.collapsedJobs.has(t));
}

// The order the cards in one row show in. With Stabilize reordering on and a card open they keep the slots they
// already have on screen; otherwise they are ranked by the same sliding average as everything else - the thread's
// own liveness over the window, so a chatty agent sits at the top of its row, a card with one line stays put, and
// one that goes quiet slides down. A frozen list keeps its remembered order.
function orderedAgents(row, agents) {
  const key = keyOf(row.project, row.path);
  if (!agents.length) return agents;
  if (stabilizeOn() && rowHasOpenCard(agents.map((c) => c.thread))) {
    const last = state.agentOrder.get(key);
    if (!last || !last.length) return agents;
    const pos = new Map(last.map((t, i) => [t, i]));
    return [...agents].sort((a, b) => (pos.get(a.thread) ?? last.length) - (pos.get(b.thread) ?? last.length));
  }
  const byThread = new Map(agents.map((c) => [c.thread, c]));
  const order = orderedByRank(`agents:${key}`, [...byThread.keys()], agentRankCtx(row, Date.now()));
  return order.map((t) => byThread.get(t)).filter(Boolean);
}

// Remember what was just painted, so the next frozen paint has an order to keep.
function rememberAgentOrder(key, detail) {
  if (!detail) return;
  const order = [...detail.querySelectorAll(".job[data-thread]")].map((c) => c.dataset.thread).filter(Boolean);
  if (order.length) state.agentOrder.set(key, order);
  else state.agentOrder.delete(key);
}

function rememberAgentOrders() {
  for (const [key, detail] of state.detailEls) rememberAgentOrder(key, detail);
}

function reorder(name) {
  const tbody = state.tbodyEls.get(name);
  if (!tbody) return;
  // A live corner gesture on a console in this table owns the cards it is built around. The re-rank below re-appends
  // every row and detail that moved (`placeInOrder`), and a re-append is a detach: the grip loses its pointer capture
  // and the drag ends under the reader's hand. Hold the rank until the release, which asks for one full repaint.
  if (typeof outGripLive === "function" && outGripLive() && typeof outGripHoldsCard === "function" && outGripHoldsCard(tbody)) {
    if (typeof outGripDefer === "function") outGripDefer();
    return;
  }
  // THE ORDER HOLD. While the board is drawing a cached tree list and the scan that replaces it, no row of any project
  // re-ranks: the cached rows were painted in their last-read order and the fresh rows replace them one for one, so a
  // re-rank under the reader would be the same jump the cache exists to remove. Grouping still updates (a child that
  // arrived belongs under its parent), and the hold expires on its own (see applyTreeList in public/app.js), so the
  // board ranks normally again once the scan has settled.
  if (typeof rowOrderHold === "function" && rowOrderHold()) {
    syncChildGroups(name);
    return;
  }
  // Stabilized: while one row of this project is open, none of them re-ranks around it.
  if (stabilizeOn() && projectHasOpenRow(name)) {
    // The RANK is held still while a row is open, but the grouping is not a rank: a child that just arrived still
    // belongs under its parent, and a row that has gone must not leave children indented under nothing.
    syncChildGroups(name);
    return;
  }
  // Re-appending a detail takes its cards out of the DOM on the way, which is enough to lose a selection.
  const heldSelection = captureCardSelection();
  // And enough to lose the caret: a re-rank of some OTHER worktree re-appends every row in this project, including
  // the open one the reader is typing in, and a detached box cannot keep focus. That is the cursor going missing
  // when a row flashes green - the flash touches nothing, the re-sort under it moves everything.
  const typing = $("projects") ? captureTyping($("projects")) : null;
  // The order if nothing were pinned: our running agents first, then everything by how recently it
  // showed life. This is what "latest movement at the top" means once all the accordions are closed — and the rows
  // below the chart's top N are not in it at all, so a re-rank can never pull one into a drawn row's slot.
  const ranked = chartDrawOrder(name).map((r) => keyOf(name, r.path));
  // An open row keeps its exact slot — opening it is you saying "I am reading this". Everything closed
  // sorts into the gaps around it, exactly how closed projects sort around an open one in a folder.
  const slotKeys = [...tbody.children].filter((el) => el.classList.contains("row")).map((el) => el.dataset.key);
  const fixed = new Set(slotKeys.filter((k) => state.expanded.has(k)));
  const free = ranked.filter((k) => !fixed.has(k));
  const orderedKeys = [];
  let f = 0;
  for (const k of slotKeys) orderedKeys.push(fixed.has(k) ? k : free[f++] ?? k);
  // A row that just arrived has no slot of its own yet: give it one at the end of the free queue.
  for (const k of free.slice(f)) if (!orderedKeys.includes(k)) orderedKeys.push(k);
  // A child is drawn under its parent whatever slot the rank handed it: the group is the shape of the board, and an
  // open child that the rank happened to slot above its parent still belongs below it.
  const nestedKeys = nestRowKeys(childTreeOf(name).parentOf, orderedKeys);
  const want = [];
  for (const k of nestedKeys) {
    const tr = state.rowEls.get(k);
    if (tr) want.push(tr);
    // The confirmation is a child of its row inside the table, so a re-rank that re-appends only the
    // rows leaves it behind at index 0 - the box "pops up the top" instead of staying under the tree
    // it asks about. Carry it with its row, between the row and its detail.
    const c = state.confirmEls.get(k);
    if (c) want.push(c);
    const d = state.detailEls.get(k);
    if (d) want.push(d);
  }
  // A confirmation for a row that is gone must not survive its own row.
  for (const [k, c] of [...state.confirmEls]) {
    if (!state.rows.has(k)) {
      c.remove();
      state.confirmEls.delete(k);
    }
  }
  // Only touch the DOM when the order really changed: this runs on every row event, and re-appending
  // identical nodes would fight the scroll position while someone is reading.
  const current = [...tbody.children];
  if (current.length === want.length && current.every((el, i) => el === want[i])) {
    // Nothing moved, but the grouping still has to be current: a parent's child count changes when a row is held
    // back by the chart or comes back from it, and that is a fact about state, not about the order.
    syncChildGroups(name);
    return;
  }
  // Same discipline as reorderProjects(): a detail that only slid because a NEIGHBOUR was re-ranked must not take its
  // console out of the layout tree. Only the rows that are out of place move, and what does move is put back in this
  // same task instead of waiting for the next line or the 400 ms sweep.
  const heldScrolls = holdScrolls(tbody);
  beginDomMove();
  placeInOrder(tbody, want);
  endDomMove();
  releaseScrolls(heldScrolls);
  // The rows are in their new order, so say where each one now sits in its group: the indent, the fold control and
  // the class that hides a child behind a folded parent are all read from the order that was just painted.
  syncChildGroups(name);
  if (typing) restoreTyping(tbody, typing);
  restoreAddAgent(tbody);
  // Say which rows moved: the order is the panel's judgement about what to look at first, and a
  // silent shuffle leaves you guessing whether the row under the cursor is still the same row.
  // Green only where an agent actually moved in that row; a row that merely slid a slot because its
  // neighbour came alive gets the quiet grey. This is what stopped the MAIN row pulsing every time an
  // agent one level down did something.
  flashMovedByKey(
    current.map((el) => el.dataset.key),
    want,
    tbody,
    (el) => (state.movedRows.has(el.dataset.key) ? "flash" : "flash-idle"),
  );
  state.movedRows.clear();
  // The rank moved rows this pass, so the row height the spacers are built from is measured again: a table whose
  // visible rows changed height has a spacer that is now the wrong size. The window's own list is NOT rewritten here -
  // it belongs to the paint (renderProjectRows), which is the only path that knows the order the whole table is in,
  // and a list built from the slots on screen would put the band at the top of a table the reader has scrolled past.
  if (typeof rowWindowMeasure === "function") rowWindowMeasure(name);
  restoreCardSelection(heldSelection);
}

// Green flash on the things that moved UP the order. A project pushed to the top shifts everything
// below it down by one, and flashing those too turned a single mover into a wall of green; an element
// that only slid downwards is not news.
function flashMovedByKey(beforeKeys, afterEls, reflowHost, colorFor = null) {
  const was = new Map();
  beforeKeys.forEach((k, i) => {
    if (k) was.set(k, i);
  });
  const moved = [];
  afterEls.forEach((el, i) => {
    const k = el.dataset.key || el.dataset.project || el.dataset.root;
    const from = k ? was.get(k) : undefined;
    if (from !== undefined && i < from) moved.push(el);
  });
  if (!moved.length) return;
  // Remove then re-add in one pass with a single reflow between, so an element that moves twice in
  // quick succession restarts the animation instead of silently keeping the dying one.
  const kinds = new Map(moved.map((el) => [el, colorFor ? colorFor(el) : "flash"]));
  for (const el of moved) {
    el.classList.remove("flash", "flash-idle");
  }
  if (reflowHost) void reflowHost.offsetWidth;
  for (const el of moved) {
    const kind = kinds.get(el);
    el.classList.add(kind);
    clearTimeout(el._flashT);
    el._flashT = setTimeout(() => el.classList.remove(kind), flashRowMs() + 40);
  }
}

function flashMoved(before, after, reflowHost) {
  flashMovedByKey(before.map((el) => el.dataset.key || el.dataset.project || el.dataset.root), after, reflowHost);
}

// SSE row events arrive in bursts (a scan batch finishes several rows at once). Painting each one
// as it lands forces a layout per event; coalescing them into one animation frame keeps a burst to
// a single style pass, which is what made the table stutter when the scanner was busy.
const pendingRows = new Map();
let rowFrame = 0;
// How many rows one frame may place before the rest go to the next frame. A scan hands the whole board's changed rows
// to the batch at once, and placeRow takes each row's detail out of the document and puts it back: 48 rows of a busy
// board measured 73 ms of ONE task (docs/reports/row-reorder-flush-2.30.3.html), and a key that landed inside it
// waited 41 ms for the frame that paints it. 8 ms leaves the rest of a 16.7 ms frame for that paint, and the next row
// is not STARTED when its own cost would cross the budget; one row is always placed, so a queue cannot stand still.
const ROW_FLUSH_BUDGET_MS = 8;

// The fields a row's detail draws, minus the ones that move on their own clock (liveness, the next-read ring, the
// scan stamp). Two rows with the same signature want the same detail, so the one on screen can be kept — cards and
// all — instead of being rebuilt under the agents that live in it.
const DETAIL_VOLATILE = new Set([
  "live", "liveWhy", "signals", "lastAliveAt", "ageMs", "nextReadAt", "pollSeconds", "scannedAt", "tookMs", "activityAt",
]);
function stableStringify(v) {
  if (v === null) return "null";
  const t = typeof v;
  if (t === "boolean") return v ? "true" : "false";
  if (t === "number") return Number.isFinite(v) ? String(v) : "null";
  if (t !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  return `{${Object.keys(v)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`)
    .join(",")}}`;
}
function detailValueEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== "object" || typeof b !== "object") return false;
  const aArr = Array.isArray(a);
  if (aArr !== Array.isArray(b)) return false;
  if (aArr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!detailValueEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  let aDef = 0;
  for (let i = 0; i < ak.length; i += 1) {
    const k = ak[i];
    if (a[k] === undefined) continue;
    aDef += 1;
    if (!Object.prototype.hasOwnProperty.call(b, k) || !detailValueEqual(a[k], b[k])) return false;
  }
  let bDef = 0;
  for (let i = 0; i < bk.length; i += 1) if (b[bk[i]] !== undefined) bDef += 1;
  return aDef === bDef;
}
function rowDetailEqual(a, b) {
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return a === b;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  let aDef = 0;
  for (let i = 0; i < ak.length; i += 1) {
    const k = ak[i];
    if (DETAIL_VOLATILE.has(k) || a[k] === undefined) continue;
    aDef += 1;
    if (!Object.prototype.hasOwnProperty.call(b, k) || !detailValueEqual(a[k], b[k])) return false;
  }
  let bDef = 0;
  for (let i = 0; i < bk.length; i += 1) {
    const k = bk[i];
    if (!DETAIL_VOLATILE.has(k) && b[k] !== undefined) bDef += 1;
  }
  return aDef === bDef;
}
function rowDetailSig(row) {
  const keys = Object.keys(row || {}).filter((k) => !DETAIL_VOLATILE.has(k)).sort();
  let out = "{";
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (i) out += ",";
    out += `${JSON.stringify(k)}:${stableStringify(row[k])}`;
  }
  return `${out}}`;
}

function queueRow(project, row, opts) {
  pendingRows.set(keyOf(project, row.path), { project, row, opts });
  if (rowFrame) return;
  // rAF does not run at all in a hidden tab, so batching there would freeze the board's state until
  // the tab is looked at again (and a spawn's new row would never arrive). Apply immediately when
  // hidden; batch only while the tab is actually painting.
  if (document.hidden) return flushRowsImmediate();
  rowFrame = requestAnimationFrame(flushRowsChunked);
}

// The hidden tab's path: every pending row, one task, one re-rank. rAF never runs in a hidden tab, so a deferred
// flush there would leave the board stale - this is the immediate path the comment above queueRow describes, kept
// exactly as it was.
function flushRowsImmediate() {
  const batch = [...pendingRows.values()];
  pendingRows.clear();
  for (const b of batch) placeRow(b.project, b.row, b.opts);
  if (batch.length) queueReorderProjects();
}

// A visible tab's flush: place rows until this frame's budget is spent, then hand the rest to the next frame. The rows
// leave pendingRows in the map's own (insertion) order and are placed in that order, so a chunked drain places exactly
// the sequence a single-task drain placed - the board settles to the same list, one frame further out
// (test/row-flush.test.js drives both and compares). Nothing here asks who has focus: the board stays correct while
// someone types, the work only stops running all at once.
function flushRowsChunked() {
  rowFrame = 0;
  const started = performance.now();
  let placed = 0;
  let prev = 0; // what the last row cost, so the next is not STARTED when it would cross the budget
  while (pendingRows.size) {
    // One row is always placed, so a queue can never stand still on a clock that reads over budget.
    if (placed && performance.now() - started + prev >= ROW_FLUSH_BUDGET_MS) break;
    const key = pendingRows.keys().next().value;
    const b = pendingRows.get(key);
    pendingRows.delete(key);
    const before = performance.now();
    placeRow(b.project, b.row, b.opts);
    prev = performance.now() - before;
    placed += 1;
  }
  if (pendingRows.size) {
    // A row that re-queued itself while this chunk was placed has already asked for a frame; asking again would leave
    // two callbacks for one queue.
    if (!rowFrame) rowFrame = requestAnimationFrame(flushRowsChunked);
    return;
  }
  // The re-rank is COALESCED with the batch's last row rather than queued per chunk. queueReorderProjects() is itself
  // one frame, so a call per chunk would re-sort the folders once per chunk against a list that is still arriving.
  // A row that starts or stops being alive changes where its project belongs, and liveness evidence moves far more
  // often than a job status does - so every drained batch also re-ranks the folders.
  if (placed) queueReorderProjects();
}

// ONE ROW'S REPAINT IS ONE CHART PASS (queue row 1419). Placing a row asks its project's chart split four times: the
// table's drawable filter (tableHidesRow through rowTopHidden), the arrow's label (heldRowCount through topSlotHtml),
// the row's own chips (chipsHtml) and the frame signature (chartDrawOrder through projectFrameSig). Those four are one
// answer about a board this call has just written once, so the split is worked out on the first question and the other
// three read it. The pass is per CALL and not per batch: the next row's own write changes the ranking, so a batch-wide
// cache would answer a row from a split an earlier row had already invalidated.
function placeRow(project, row, opts) {
  return typeof withChartPass === "function" ? withChartPass(() => placeRowBoard(project, row, opts)) : placeRowBoard(project, row, opts);
}

function placeRowBoard(project, row, { flash = false } = {}) {
  row.project = project;
  const key = keyOf(project, row.path);
  // A LIVE CORNER GESTURE IN THIS ROW'S DETAIL OWNS ITS CARDS. A row repaint moves each card into a fresh slot
  // (`fillAgentSlots`, below) and may slide the detail itself; a move is a remove-then-insert, and an element that
  // leaves the document loses its pointer capture even when it is put back in the same task. So a drag held on a
  // console in this row would end on the first poll that re-placed the row - measured as DRAG-DIED at 340px of a
  // 420px drag, the capture lost to `fillAgentSlots`' `slot.replaceWith(card)`. The row waits for the release, which
  // re-queues it (public/core/console-grip.js end runs the deferred flushes); renderProjectRows and reorder ask the
  // same two questions for the rebuilds they own.
  if (typeof outGripLive === "function" && outGripLive() && typeof outGripHoldsCard === "function") {
    const live = document.querySelector(`tr.detail[data-detail="${CSS.escape(key)}"]`) || state.detailEls.get(key);
    if (live && outGripHoldsCard(live)) {
      if (typeof outGripDefer === "function") outGripDefer(() => queueRow(project, row, { flash }));
      return;
    }
  }
  // A real row standing on a branch the chart was drawing as a container placeholder replaces it: the branch is no
  // longer a row of its own, it is this worktree. Done before the row is painted so the two never both exist.
  if (typeof dropTurnoverPlaceholder === "function") dropTurnoverPlaceholder(project, row.branch);
  const prevRow = state.rows.get(key) || null;
  // A row seeded from the cached tree list (lib/tree-cache.js) being replaced by its own fresh read is not NEWS: it is
  // the same row, read at last. No green flash and no rank move - the cached row was painted in the slot its own read
  // hands back, and the reader watched the list arrive instead of watching it jump.
  const cachedToRead = Boolean(prevRow?.cached) && !row.cached;
  if (cachedToRead) flash = false;
  // This path takes the row's detail out of the document and puts a new one back. Anything that measures meanwhile
  // lays the page out with that detail missing, and near the bottom of the page a shorter document clamps the
  // reader's scroll upward for good. Hold the position, and give the sweep the anchor to hold afterwards.
  const pageY = window.scrollY;
  const rowAnchor = captureBoardAnchor();
  // Decided before the new row overwrites the old one, and outside the flash branch: it also decides
  // whether a refresh that found nothing gets the quiet grey pulse.
  const onMain = isMainWorktree(project, row);
  const moved = !prevRow || movementKey(prevRow, { onMain }) !== movementKey(row, { onMain });
  // Remembered for the reorder pass that follows this paint: a row that swaps slots because a NEIGHBOUR
  // moved must not flash green for it. Cleared by reorder() once it has coloured the moved rows.
  if (moved && !cachedToRead) state.movedRows.add(key);
  else state.movedRows.delete(key);
  const isNew = !state.rows.has(key);
  noteScan(row);
  state.rows.set(key, row);
  if (isNew) seedRankWindows(row);
  // A worktree that has just appeared can adopt the agents that were waiting in the unattached panel:
  // their owner path now resolves to a row. (A `-w` spawn is owned seconds before its row exists.)
  if (isNew) {
    invalidatePanelMap();
    queueJobsRefresh();
  }
  const tbody = state.tbodyEls.get(project);
  // If the section was rebuilt (project event), the cached tbody is detached. Repaint this
  // project's rows instead of quietly appending into a node nobody can see.
  if (!tbody || !tbody.isConnected) {
    if (!state.projects.has(project)) {
      renderAll();
      return;
    }
    const fresh = document.querySelector(`[data-tbody="${CSS.escape(project)}"]`);
    if (fresh) state.tbodyEls.set(project, fresh);
    renderProjectRows(project);
    refreshChips(project);
    return;
  }
  const holder = document.createElement("tbody");
  holder.innerHTML = rowHtml(row);
  const newTr = holder.firstElementChild;
  // A row that is not drawn is not built: the chart may hold it below its top N, focus mode holds back every row whose
  // tree has no live panel (public/app.js's focusHidesRow), and the viewport window holds back every row nobody can
  // see (public/board/row-window.js). The state, the chips and the agents still know the row (they always did; only
  // the drawing is narrowed), and a newer activity can have changed either answer since the last paint - so the row
  // has to leave the DOM here rather than wait for the next full rebuild of the project.
  const windowHides = typeof rowWindowHides === "function" && rowWindowHides(project, key);
  if (tableHidesRow(row) || windowHides) {
    const gone = state.rowEls.get(key);
    if (gone) {
      state.detailEls.get(key)?.remove();
      state.detailEls.delete(key);
      gone.remove();
      state.rowEls.delete(key);
    }
    // A row the chart held back may have been somebody's parent: its children keep their own rows, and the grouping
    // has to say so now rather than leave them indented under a row that is no longer on the chart.
    syncChildGroups(project);
    refreshChips(project);
    paintFocusSection(project);
    return;
  }
  const old = state.rowEls.get(key);
  // A collapsed section is not on screen: keep the row in state (the chips and counters need it)
  // but spend nothing on its markup. Expanding the project renders it from state. Focus mode force-expands a project
  // that holds a live row, so the fold asked here is the one the section is drawn with.
  if (!projectDrawsOpen(project)) {
    // Collapsed: there is no row on screen to flash, so a GREEN row flash becomes a green flash on the project's own
    // bar - "something inside this box moved and you could not see it". The quiet grey pulse is not repeated here:
    // "re-read, nothing moved" is not worth a project-level signal.
    if (flash && moved) pulseProject(project);
    refreshChips(project);
    return;
  }
  const cachedDetail = state.detailEls.get(key);
  // Ask the DOM, not just the cache: a rebuild can leave `detailEls` pointing at a detached detail while a
  // different one for the same key is on screen. Removing the cached one then added a second detail under the
  // row - the duplicated MERGE STATE / LIVENESS EVIDENCE block.
  const oldDetail = document.querySelector(`tr.detail[data-detail="${CSS.escape(key)}"]`) || cachedDetail;
  const oldCards = new Map();
  if (oldDetail) for (const card of oldDetail.querySelectorAll(".job[data-thread]")) oldCards.set(card.dataset.thread, card);
  const typing = oldDetail ? captureTyping(oldDetail) : null;
  // The details below come down and their cards go into new ones; a selection in a card has to come back with them.
  const heldSelection = captureCardSelection();
  const outs = oldDetail
    ? [...oldDetail.querySelectorAll("pre.job-out")].map((o) => ({
        id: o.dataset.out,
        top: o.scrollTop,
        atBottom: o._selfTop == null || o.scrollHeight - o.scrollTop - o.clientHeight < 32,
      }))
    : [];
  // The cards are carried into the new detail below, and a card taken out of the document and put back comes back at
  // its first line: hold every open child console in the old detail before it leaves, and hand each one its place
  // back in this same task, once its card is in the new detail.
  // A row repaint is not news about the CARDS filed under it. Rebuilding the detail moves every card into a fresh
  // slot, and a move is a remove-then-insert: each scroll box inside the card comes back at its first line and a
  // selection is dropped. With several agents in one row every scanner pass disturbed all of them. So the detail is
  // kept — its cards left exactly where they are — unless something it draws actually changed.
  const openRow = rowDrawsOpen(key);
  const hasDetail = Boolean(oldDetail && oldDetail.isConnected && oldDetail.dataset.dsig);
  let detailSig = "";
  let keepDetail = false;
  if (openRow && hasDetail && oldDetail._detailRow && oldDetail._detailRow !== row && rowDetailEqual(oldDetail._detailRow, row)) {
    keepDetail = true;
    oldDetail._detailRow = row;
  } else if (openRow) {
    detailSig = rowDetailSig(row);
    keepDetail = Boolean(oldDetail && oldDetail.isConnected && oldDetail.dataset.dsig === detailSig);
    if (keepDetail) oldDetail._detailRow = row;
  }
  // Only when the detail is really leaving: this detaches its child consoles into a holder to be re-attached below.
  const heldSubs = oldDetail && !keepDetail ? holdSubConsoles(oldDetail) : [];
  // A detail carrying cards is not taken down before its cards are carried out of it. fillAgentSlots() reads each
  // console's place off the node it is about to move, and a node that has already left the page reports 0 - the top,
  // which is the wrong answer for a reader who parked it. The rebuilt detail is attached below, the cards move into it
  // while the old one is still on screen, and only then does the old one go.
  const cardOut = Boolean(oldDetail && oldDetail.isConnected && openRow && !keepDetail);
  beginDomMove();
  if (oldDetail && !keepDetail && !cardOut) oldDetail.remove();
  // Any other copy for this key is a stray from an earlier render: one row, one detail.
  for (const stray of document.querySelectorAll(`tr.detail[data-detail="${CSS.escape(key)}"]`)) {
    if (stray !== oldDetail) stray.remove();
  }
  state.detailEls.delete(key);
  if (old) old.replaceWith(newTr);
  else tbody.appendChild(newTr);
  state.rowEls.set(key, newTr);
  if (openRow && keepDetail) {
    // Nothing the detail draws changed: keep the element — and every console inside it — exactly where it is.
    state.detailEls.set(key, oldDetail);
    // `old.replaceWith(newTr)` already leaves the detail as the new row's next sibling. Only move it if some other
    // repaint put something in between: a move is a detach, and a detached console comes back at its first line.
    if (newTr.nextElementSibling !== oldDetail) {
      const held = holdScrolls(oldDetail);
      newTr.after(oldDetail);
      releaseScrolls(held);
    }
  } else if (openRow) {
    const h2 = document.createElement("tbody");
    h2.innerHTML = detailHtml(row);
    const dEl = h2.firstElementChild;
    if (dEl) {
      dEl.dataset.dsig = detailSig;
      dEl._detailRow = row;
    }
    // The detail hangs under this row: it is hidden with it when its group is folded, and a rebuild of the row
    // must not drop that.
    markUnder(dEl, key);
    newTr.after(dEl);
    state.detailEls.set(key, dEl);
    // The cards move across before anything is measured, so "where was this console" is answered by the node
    // that is actually going to stay on screen - the OLD detail is still on the page here and gives up its cards one at
    // a time, so each hold reads the line the reader left, not the 0 a detail already taken down reports.
    fillAgentSlots(dEl, oldCards);
    // Every card of the old detail that is still in it is a straggler (its slot went away): the detail has nothing left
    // to show, and leaving it on the page would be a duplicate.
    if (cardOut && oldDetail) oldDetail.remove();
    rememberAgentOrder(key, dEl);
    // Put the reader back: the reply they were typing, where the caret was, and how far each
    // transcript had been scrolled.
    restoreTyping(dEl, typing);
    restoreAddAgent(dEl);
    const scrollMap = new Map(outs.map((o) => [o.id, { top: o.top, atBottom: o.atBottom }]));
    restoreScrolls(dEl, scrollMap);
    applyStoredScrolls(dEl);
    releaseScrolls(heldSubs);
    settleScrolls(dEl);
  }
  // The move is over for both shapes of row (a bare row rebuilds no detail but still replaces its <tr>).
  endDomMove();
  // After restoreTyping, which focuses the reply box and would take the document selection with it.
  restoreCardSelection(heldSelection);
  if (flash && old) {
    // Green when an agent moved in this row; a quiet grey when the refresh ran and found nothing new.
    // Two outcomes, two colours — one colour for both made every 5s tick look like progress.
    const kind = moved ? "flash" : "flash-idle";
    newTr.classList.add(kind);
    setTimeout(() => newTr.classList.remove(kind), 900);
  }
  reorder(project);
  refreshChips(project);
  // The row that just arrived can be the first of its project the narrowed board keeps, so the project may have to
  // come back out of the mode's own hiding (a no-op while the mode is off).
  paintFocusSection(project);
  // This row's cells may hold more or less than they did (a longer verdict, a chip that appeared): re-measure, once
  // per frame however many rows of this project arrived in the same tick.
  scheduleColumnFit(tbody.closest("table"));
  // The rebuild is one synchronous step, so a moved scroll is the browser clamping rather than the reader leaving:
  // put the page back before the sweep re-measures the anchor.
  if (window.scrollY !== pageY) {
    const maxY = Math.max(0, document.scrollingElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: Math.min(pageY, maxY) });
  }
  scheduleBoardSweep(rowAnchor);
  // The ⟳'s offer card sat under this row and the row was just replaced: one copy, back under the new node.
  if (state.refreshOffers.has(key)) paintRefreshOffer(key);
}

function removeRow(project, p) {
  const key = keyOf(project, p);
  // A row and its detail leaving the page shortens the document. A reader parked at the bottom would be clamped
  // upward by however tall it was, and the height does not come back with their scroll - hold the position.
  const pageY = window.scrollY;
  state.rowEls.get(key)?.remove();
  state.detailEls.get(key)?.remove();
  state.confirmEls.get(key)?.remove();
  // The offer belonged to the row that is going away: nothing can start an agent in a tree the board no longer has.
  clearRefreshOffer(key);
  state.rowEls.delete(key);
  state.detailEls.delete(key);
  state.confirmEls.delete(key);
  state.rows.delete(key);
  // A child leaving takes a worktree out of its parent's group: the parent's fold control has one fewer to name, and
  // may have none left at all.
  syncChildGroups(project);
  if (window.scrollY !== pageY) {
    const maxY = Math.max(0, document.scrollingElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: Math.min(pageY, maxY) });
  }
  refreshChips(project);
  // A row leaving takes its width requirement with it, so the split is measured again - after this tick, not inside it.
  scheduleColumnFit(state.tbodyEls.get(project)?.closest("table"));
}

// ---- the frame's builder: the rows one project's table is drawn with -----------------------------------------
// THE WINDOW (queue row 1342). The order the rank and the grouping hand this path is the WHOLE table's; what is
// BUILT is the slice of it the viewport covers plus the overscan, with two spacer rows standing for the rest
// (public/board/row-window.js). The order is still the whole table's: the rank, the folds, the grouping, the chips and
// the counters all read it, and a scroll mounts the next rows in without a rebuild.
//
// `plan` is rowWindowPlan's answer. The builder reads the window module through `typeof` because a vm harness can load
// this file on its own, and a page without the module draws the whole table exactly as it did before the window
// existed - the plan fallback renderProjectRows builds for that case covers every key and carries no spacers.
function projectRowNode(key) {
  if (typeof rowWindowBuildRow === "function") return rowWindowBuildRow(key);
  const row = state.rows.get(key);
  if (!row) return null;
  const holder = document.createElement("tbody");
  holder.innerHTML = rowHtml(row);
  return holder.firstElementChild || null;
}

function buildProjectRows(name, plan, tbody) {
  const frag = document.createDocumentFragment();
  const built = [];
  if (!plan) return { frag, built };
  const gapOf = (where, height) => (typeof rowWindowGapOf === "function" ? rowWindowGapOf(tbody, where, height) : null);
  const above = gapOf("above", plan.above);
  if (above) frag.appendChild(above);
  for (const k of plan.keys) {
    const row = state.rows.get(k);
    if (!row) continue;
    const tr = projectRowNode(k);
    if (!tr) continue;
    frag.appendChild(tr);
    // An open confirmation belongs to its row, and this path rebuilds the rows: carry the live node over so the
    // question survives the repaint (and does not come back at the top of the table).
    const confirmEl = state.confirmEls.get(k);
    if (confirmEl) frag.appendChild(confirmEl);
    const kindEl = typeof kindConfirmEls !== "undefined" && kindConfirmEls.get(k);
    if (kindEl) frag.appendChild(kindEl);
    let dEl = null;
    if (rowDrawsOpen(k)) {
      const held = state.detailEls.get(k);
      if (held) {
        // A parked detail (its row scrolled out of the window and back) carries the reader's cards, drafts and scroll
        // books already: it goes back on the page rather than being built again.
        dEl = held;
      } else {
        const h2 = document.createElement("tbody");
        h2.innerHTML = detailHtml(row);
        dEl = h2.firstElementChild;
        // A detail hangs under its row, so it hides with the row's group; saying so here keeps it right even
        // before syncChildGroups() gets its pass over the rebuilt table.
        if (dEl) markUnder(dEl, k);
      }
      if (dEl) frag.appendChild(dEl);
    }
    built.push({ key: k, tr, dEl });
  }
  const below = gapOf("below", plan.below);
  if (below) frag.appendChild(below);
  return { frag, built };
}

// Paint one project's rows into its (possibly just replaced) tbody.
//
// `band` is the frame's one reading of the scroll band, for a caller that repaints SEVERAL projects in one go
// (renderAll, and the two focus-mode sweeps). It is passed straight through to rowWindowPlan; omitted, the plan reads
// the band for itself, which is what a single-project repaint wants.
// ONE REBUILD OF A TABLE IS ONE CHART PASS (queue row 1419). A single-project repaint asks the same project's split
// twice - chartDrawOrder for the rows it keeps, then rowWindowPlan's drawable filter through chartHeldKeys - and a
// caller that repaints without going through renderAll (the chart's arrow, a settings change, a section reopened)
// would pay both. The pass covers this function's whole body, and the nested pass rowWindowPlan opens for its filter
// loop joins it rather than starting a second one.
function renderProjectRows(name, opts) {
  return typeof withChartPass === "function" ? withChartPass(() => renderProjectRowsBoard(name, opts)) : renderProjectRowsBoard(name, opts);
}

function renderProjectRowsBoard(name, { typing = null, band = null } = {}) {
  const tbody = state.tbodyEls.get(name);
  if (!tbody) return;
  // A live corner gesture holds a console somewhere on the board, and this rebuild replaces the rows it lives in. It
  // waits for the release, which asks for one full repaint (public/core/console-grip.js end).
  if (typeof outGripLive === "function" && outGripLive()) {
    if (typeof outGripDefer === "function") outGripDefer();
    return;
  }
  // The rebuild below replaces every row of this project, and it must not walk the reader up the page. Emptying the
  // tbody and appending row by row laid the page out with part of the project missing - the reply box measures
  // itself (scrollHeight) while a draft is restored, which forces that layout - and at the bottom of the page ANY
  // shrink clamps the reader's scroll upward for good: the height comes back, the scroll position does not. So the
  // rows are built off the document and swapped in one operation, and the page position is held across the swap.
  const pageY = window.scrollY;
  // Open rows carry agent transcripts; a rebuild must not throw the reader to the top of one.
  const prevScrolls = captureScrolls(tbody);
  // The cards are carried into the rebuilt details below, so the child consoles inside them leave the document with
  // the old tbody and come back at their first line: read them here, before the swap, and release them after.
  const heldSubs = holdSubConsoles(tbody);
  const heldSelection = captureCardSelection();
  const anchor = captureBoardAnchor();
  const prevRowKeys = [...tbody.children].filter((el) => el.classList.contains("row")).map((el) => el.dataset.key);
  // The cards and the typing inside each open row live in its detail element, and this path replaces the whole
  // tbody. Capture them by row key first: the detail is rebuilt from detailHtml() below, whose agent slots are
  // empty placeholders, so without this the agents block came back as nothing and stayed empty until the next
  // scan's placeRow happened to fill it — which is what made the agents vanish for ~5s after sending a reply.
  const prevCards = new Map();
  const prevTyping = new Map();
  for (const [k, dEl] of state.detailEls) {
    if (state.rows.get(k)?.project !== name) continue;
    const cards = new Map();
    for (const card of dEl.querySelectorAll(".job[data-thread]")) cards.set(card.dataset.thread, card);
    prevCards.set(k, cards);
    prevTyping.set(k, captureTyping(dEl));
  }
  // A collapsed project shows nothing, so building its rows would be pure waste — with 94
  // projects that was ~110 invisible rows and most of the render cost of a snapshot. Focus mode force-expands a
  // project that holds a live row, so the fold this reads is the one the section is drawn with.
  const expanded = projectDrawsOpen(name);
  let frag = document.createDocumentFragment();
  let built = [];
  // Stabilized: while a row of this project is open, the rows keep the order they are already in on screen (a row
  // that is genuinely new goes last). Only the painting order changes - the ranking is still there for when the
  // reader closes everything.
  // Rows below the chart's top N are not built at all: the chart draws what it is showing, and the arrow in the
  // legend below it is what brings the rest back, in the same order they were chosen (see rowTopHidden). The ranking
  // above still sees them, so a row that comes back to life takes its place in the order the moment it is drawn again.
  // THE REVIEW FILTER replaces the order outright: every awaiting row of this project, oldest first, whether or not
  // the chart was holding it back or focus mode hid it. That is what "filters the table to exactly those rows" has to
  // mean - a counted row the reader cannot see would be a count that lied.
  const laneOrder = reviewModeOn()
    ? [...state.rows.values()]
        .filter((r) => r.project === name && typeof wtReviewLane !== "undefined" && wtReviewLane && wtReviewLane.awaiting(r))
        .sort((a, b) => wtReviewLane.since(a) - wtReviewLane.since(b))
    : null;
  let rowsInOrder = laneOrder || chartDrawOrder(name).filter((r) => !focusHidesRow(r));
  // The order is held by the tree list's own hold (public/app.js's rowOrderHold: a cached first paint and the scan that
  // replaces it) exactly as it is held by an open row: the keys on screen are the keys that were painted, and the same
  // rows come back in the same slots.
  const heldOrder = (typeof rowOrderHold === "function" && rowOrderHold()) || (stabilizeOn() && projectHasOpenRow(name));
  // The previous ORDER, not the previous nodes: the table holds one viewport's rows now (public/board/row-window.js),
  // so `prevRowKeys` is the band and taking the held set from it would put the band at the top of a table the reader
  // has scrolled past. The window's own list is the whole order the last paint worked from, and that is what is held.
  const prevOrderKeys = (typeof rowWindowKeys === "function" && rowWindowKeys(name)) || prevRowKeys;
  if (heldOrder && prevOrderKeys.length) {
    // THE SET, not only the sequence. The rank decides which rows are drawn at all (the chart's top N), and a cached row
    // has no verdict to rank with, so taking the set from the rank is what made a fully read board draw a different ten
    // rows than the cached paint had. While the hold is on, the painted keys ARE the drawn set, in their painted slots;
    // a row that is genuinely new goes last, and a row that has left the board is simply not in the map.
    const byKey = new Map(rowsInOrder.map((r) => [keyOf(name, r.path), r]));
    const painted = prevOrderKeys.map((k) => byKey.get(k)).filter(Boolean);
    const paintedKeys = new Set(prevOrderKeys);
    const arrivals = rowsInOrder.filter((r) => !paintedKeys.has(keyOf(name, r.path)));
    rowsInOrder = [...painted, ...arrivals];
  }
  if (expanded) {
    // The rank says which rows are drawn; the grouping says where each one hangs. They are one list here: every child
    // sits directly under its parent, and everything else keeps the rank's order.
    const tree = childTreeOf(name);
    const order = nestRowKeys(tree.parentOf, rowsInOrder.map((r) => keyOf(name, r.path)));
    // What is built is the slice of that order the viewport covers (see buildProjectRows above).
    const plan =
      typeof rowWindowPlan === "function"
        ? rowWindowPlan(name, order, band)
        : { total: order.length, drawn: order, start: 0, end: order.length, above: 0, below: 0, keys: order, rowH: 0 };
    const made = buildProjectRows(name, plan, tbody);
    frag = made.frag;
    built = made.built;
    if (typeof setRowWindow === "function") setRowWindow(name, plan, order);
  }
  // One swap: the old rows leave as the new ones arrive, so the document never lays out half-built.
  beginDomMove();
  tbody.replaceChildren(frag);
  // The grouping is painted into the rebuilt rows before anything measures them: an indent changes how wide the name
  // cell is, and the cards and the typing below are restored against that layout.
  syncChildGroups(name);
  if (!expanded) {
    for (const k of [...state.rowEls.keys()]) if (state.rows.get(k)?.project === name) state.rowEls.delete(k);
    for (const k of [...state.detailEls.keys()]) if (state.rows.get(k)?.project === name) state.detailEls.delete(k);
    endDomMove();
    // Nothing of this project's is on screen any more, so its confirmation is gone with it.
    for (const k of [...state.confirmEls.keys()]) if (state.rows.get(k)?.project === name) state.confirmEls.delete(k);
    // A folded project has no rows to window: the book goes with them, so a single-row repaint of this project spends
    // nothing on markup and the reopened section paints its own window.
    if (typeof clearRowWindow === "function") clearRowWindow(name);
    // The header is still on screen and its rows are not: measure it anyway, so opening the project later does not
    // start from the percentage fallback.
    fitColumns(tbody.closest("table"));
    // A collapsed project is hidden by focus mode exactly when none of its rows is kept, and that answer does not
    // depend on the rows being built.
    paintFocusSection(name);
    // A FOLDED PROJECT IS PAINTED TOO, and its stamp is what says so: the frame that follows this paint must find the
    // section already answering its signature, or the whole board is refreshed for a fold that moved nothing.
    stampProjectFrame(name, tbody);
    return;
  }
  const live = new Set(built.map((b) => b.key));
  for (const k of [...state.rowEls.keys()]) if (state.rows.get(k)?.project === name && !live.has(k)) state.rowEls.delete(k);
  // A confirmation whose row was not rebuilt is no longer on the page either.
  for (const k of [...state.confirmEls.keys()]) if (state.rows.get(k)?.project === name && !live.has(k)) state.confirmEls.delete(k);
  // Only now, with the rows in the document, put the cards into the slots the rebuilt detail made for them and the
  // reader's draft and caret back into the reply box: a detached box cannot measure itself against its own text.
  for (const { key, tr, dEl } of built) {
    state.rowEls.set(key, tr);
    if (!dEl) continue;
    state.detailEls.set(key, dEl);
    fillAgentSlots(dEl, prevCards.get(key) || new Map());
    rememberAgentOrder(key, dEl);
    restoreTyping(dEl, prevTyping.get(key) || null);
    restoreAddAgent(dEl);
  }
  endDomMove();
  // The cards have been carried into the rebuilt details; put each open child console back on its line in this same
  // task, so the swap is never painted with one of them at the top.
  releaseScrolls(heldSubs);
  // A row that no longer exists must not leave a dead detail element remembered.
  for (const k of [...state.detailEls.keys()]) {
    if (state.rows.get(k)?.project !== name) state.detailEls.delete(k);
    else if (!rowDrawsOpen(k)) state.detailEls.delete(k);
  }
  // The rows this table holds have just changed, so what each column has to be wide enough for changed with them.
  // Measured here, before the position below is restored: a new split can re-wrap a chip strip and make a row
  // taller, and a height change after the restore is a clamp the reader keeps.
  fitColumns(tbody.closest("table"));
  // The swap can still change the document's height - a row that really did appear or go away. This whole rebuild is
  // one synchronous step, so a scroll that moved under it is the browser clamping (near the bottom, a shorter page
  // pulls the reader up), never the reader scrolling away: put the page back where it was.
  if (window.scrollY !== pageY) {
    const maxY = Math.max(0, document.scrollingElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: Math.min(pageY, maxY) });
  }
  // A caller that replaced the project's section before calling us has already detached the box the reader was
  // typing in, so there was nothing left here to capture: it hands the caret in instead, and this puts it back into
  // the box we just rebuilt.
  if (typing) restoreTyping(tbody, typing);
  restoreScrolls(tbody, prevScrolls);
  applyStoredScrolls(tbody);
  settleScrolls(tbody);
  restoreCardSelection(heldSelection);
  scheduleBoardSweep(anchor);
  // The baseline is coalesced to the end of this task: a repaint calls this once per project, and the answer only the
  // last call would have written is the one anything reads (queue row 1372).
  if (typeof scheduleAnchorBaseline === "function") scheduleAnchorBaseline();
  else refreshAnchorBaseline();
  // This path rebuilds the table in ranked order, which is how a row most often changes place (a
  // project event or a snapshot). Without this the move was silent — the node was new, so nothing
  // remembered where it used to be.
  flashMovedByKey(prevRowKeys, [...tbody.children].filter((el) => el.classList.contains("row")), tbody);
  // …and the ⟳'s offer card was a child of this tbody too. It lives in state, so put it back under its row instead of
  // letting a repaint answer the question for the reader.
  paintRefreshOffers(name);
  // …and the same for the two chips' open cards: this path replaced every row of the project, so a card the reader
  // left open is re-anchored onto its row's new chip, and only its body is repainted when the record moved.
  if (typeof paintRowChipPops === "function") paintRowChipPops(name);
  // The section follows its rows: kept while one of them is, hidden otherwise (a no-op while the mode is off).
  paintFocusSection(name);
  // The frame drew its window from the geometry that was on the page while it built, and a pass that rebuilds several
  // projects builds later tables against heights the earlier ones had not written yet. So the row height is read off
  // the rows that just landed, and one frame re-plans every table: a band that did not move answers false and costs
  // one comparison per key, and a band that did move mounts the few rows the new geometry reached.
  if (typeof rowWindowMeasure === "function") rowWindowMeasure(name);
  if (typeof scheduleRowWindowSweep === "function") scheduleRowWindowSweep();
  // WHAT THIS PAINT DREW, STAMPED ON THE SECTION (queue row 1398). `projectFrameSig` is the skip key a frame is
  // compared against, and until this line nothing wrote it except the frame path itself: a board that had just been
  // rebuilt (renderAll, a reconnect, a structural change) carried no stamp on any section, so the VERY NEXT frame
  // repainted every project - measured 469.5 ms and 132 chip refreshes plus 132 row rebuilds for a frame that moved
  // nothing. A paint is the one place that knows what the section now shows, so it is the one place that writes it.
  stampProjectFrame(name, tbody);
}

// Stamp the section this paint just drew with the signature it drew it from. `projectFrameSig` answers null for a
// project it cannot vouch for, and a null is never written: the section keeps no stamp, so the next frame paints it
// rather than trusting a signature nothing computed.
function stampProjectFrame(name, node = null) {
  const tbody = node && typeof node.closest === "function" ? node : state.tbodyEls?.get?.(name) || null;
  const section = tbody && typeof tbody.closest === "function" ? tbody.closest("section.project") : null;
  if (!section) return null;
  if (typeof projectFrameSig !== "function") return null;
  const sig = projectFrameSig(name);
  if (sig !== null) section._frameSig = sig;
  return sig;
}

// ---- WHAT THE FRAME MOVED, AND THE PROJECT IT DOES NOT TOUCH (queue row 1352, plan item 2) ------------------------
//
// WHAT WAS HAPPENING. A full frame - a resync, a reconnect, and until row 1343's delta every poll - is applied project
// by project: `applySnapshot` calls `refreshChips` and `renderProjectRows` for ALL of them. renderProjectRows rebuilds a
// project's whole tbody from strings through a DocumentFragment, and on the audit's board that was 180 to 213 ms for a
// frame on a CLOSED board that replaced zero nodes, and 5,400 ms with every project open. A frame changes 1.3 percent of
// the board. The other 98.7 percent was being rebuilt for it.
//
// THE SIGNATURE is what a project's section is drawn from, and nothing else:
//
//   - the project's own fields (the chip strip's counts, the summary, the path, the notes): everything but `worktrees`,
//     so a count that moved redraws the strip;
//   - the fold, read through the SAME `projectDrawsOpen` the section class, the chevron and the rows are drawn from, plus
//     the review mode and the focus mode, because between them they decide which rows are drawn at all - a fold the
//     reader moved, or a filter that changed, is in the signature rather than being assumed;
//   - the drawn rows in the order they are drawn (the rank, the top-N cut, the grouping), so a row that changed PLACE
//     moves the signature - that is the anchor carry: nothing is skipped when the drawn set or its order moved;
//   - each drawn row's own print, `rowDetailSig` - the page's existing rule for "two rows that want the same row node",
//     which is every field the row's cells and detail draw except the ones that move on their own clock (`live`,
//     `signals`, `lastAliveAt`, `ageMs`, `nextReadAt`, `pollSeconds`, `scannedAt`, `tookMs`, `activityAt`). Those arrive
//     as `row` frames (`queueRow` -> placeRow), which repaint that one row in place, so the row on screen is not left
//     stale by a skipped repaint.
//
// WHY THE VOLATILE SET IS SAFE TO SKIP. The fields it leaves out are the ones the page already treats as not-a-change:
// `rowDetailSig` was added so the detail on screen could be KEPT across a row that only ticked. A skipped repaint here
// is the same decision one level up, and the delta path (row 1343) has been making it for every row since.
//
// THE FAILURE MODE IS THE OLD COST, NEVER A STALE ROW. A project with no section, no tbody, or no project object cannot
// be vouched for, so it is painted - `projectFrameSig` answers null and the caller takes the old path. A field the
// signature misses would have to be a field the row cells draw and `rowDetailSig` drops, which is why the list above is
// written down instead of implied.
//
// THE CHIPS THAT ARE NOT IN THE STRIP ARE STILL EACH THEIR OWN PAINTER. refreshChips also refreshes the rules, turnover,
// gate, landing, cleanup, board and bugs chips, and loads the bug counts. Every one of those has its own save path and
// its own poll, and every one of them repaints itself from there (board-scaffold.js, board/bugs.js) - so a project whose
// frame did not move does not need this call to keep its chips right.
function projectFrameSig(name, project = null) {
  const p = project || state.projects.get(name);
  if (!p) return null;
  const fields = {};
  for (const k of Object.keys(p)) {
    if (k === "worktrees") continue;
    fields[k] = p[k];
  }
  const parts = [stableStringify(fields)];
  parts.push(projectDrawsOpen(name) ? "open" : "shut");
  parts.push(typeof reviewModeOn === "function" && reviewModeOn() ? "review" : "board");
  const drawn = typeof chartDrawOrder === "function" ? chartDrawOrder(name).filter((r) => !focusHidesRow(r)) : null;
  if (!drawn) return null;
  parts.push(drawn.map((r) => keyOf(name, r.path)).join("|"));
  for (const r of drawn) parts.push(rowDetailSig(r));
  return parts.join("\u0000");
}

// One project's chips and rows for a frame that arrived: painted when the signature moved, skipped when it did not.
// Answers true when it painted. `project` is the frame's own object for this project (the caller has just placed it).
function paintProjectFromFrame(name, project = null) {
  const tbody = state.tbodyEls && typeof state.tbodyEls.get === "function" ? state.tbodyEls.get(name) : null;
  const section = tbody && typeof tbody.closest === "function" ? tbody.closest("section.project") : null;
  // No section or no tbody is a project this cannot vouch for: `sig` stays null and the old path runs.
  const sig = section ? projectFrameSig(name, project) : null;
  if (sig !== null && section._frameSig === sig) return false;
  refreshChips(name);
  renderProjectRows(name);
  // Stamped AFTER the paint: a paint that deferred (a live console grip holds the board) leaves the signature where it
  // was, so the next frame paints rather than trusting a repaint that has not happened.
  if (sig !== null) section._frameSig = sig;
  return true;
}
