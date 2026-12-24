// board/second-hand.js - the words that move without an event: the second hand's repaint of the ages, the
// live pulses, the turn heads and the status bar, the 30 s anti-entropy tick, the reorder clock that re-sorts
// the closed part of the board, and page zoom. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane of 11,067 lines, and every card that touches the board
// serialises behind whichever card holds it; row 1361 is its split into modules, and this is its twelfth cut.
// docs/reports/appjs-seams-2026-12-24.html measures the band as rank 13, "Second hand, reorder and zoom", 407
// lines at 9815-10221 when the file was 13,435 lines, and says to split it: unit 1 first. Unit 1, the rate's
// history, left at cut 5. This file is the rest of the band, re-measured on base ed5c1ca9 at
// public/app.js:8599-8786: 188 lines, 11 top-level names, and four listener registrations that stay behind.
//
// IT IS A MOVE, NOT A CONVERSION. No import, no export, no rename, no body rewritten, no line reordered. The
// 170 moved lines are byte-identical to the base span, in the base's order: the second-hand group, 8599-8756,
// and the page-zoom group, 8762-8773. The four registrations that ran in app.js at load stayed there, and
// nothing in this file runs at load: every declaration only declares.
//
// WHAT IS HERE
//
//   the second hand   paintSecondHand repaints the words that have to move without an event: each row's age
//                     and next read, the subagent clocks, the live pulse and the run clock on a card whose turn
//                     is running, the turn head's own words, and the header's facts. It returns at once in a
//                     hidden tab, and it rewrites text in place rather than rebuilding a node, so a card keeps
//                     its layout and a scrolled console stays where the reader left it.
//   anti-entropy      tickAntiEntropy is the 30 s safety net: a heartbeat proves transport health, not data
//                     completeness, so a stream that is down, that reopened without its first snapshot or that
//                     is older than the freshness bound gets a read. It waits while a live turn is streaming,
//                     because the line stream is already carrying that state.
//   the reorder clock startReorderClock registers the reader's own period (wm.reorderSeconds, 0 turns it off)
//                     on the page's one clock, and each tick advances every liveness ranking. reorderSeconds
//                     reads that setting and clamps it to REORDER_MAX.
//   page zoom         zoomBy moves the page's own scale by 10 points, for the two buttons and for a ctrl-wheel.
//                     The scale itself is applied by public/settings.js's applyZoom, which reads ZOOM_MIN and
//                     ZOOM_MAX and stores the scale under ZOOM_KEY.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, and the tag may not move after
// it: app.js reads THREE of these names at its own load. Its boot applies the stored zoom through
// applyZoom(Number(localStorage.getItem(ZOOM_KEY) || 100), { save: false }), which reads ZOOM_KEY; its
// settings wiring calls startReorderClock() to register the reorder task; and its one-clock block hands
// wtClock.add("resync", 30000, tickAntiEntropy) the tick. A tag after app.js would leave those three reads in
// the temporal dead zone of a `const` declared later. Every other name here is read at call time: `state` and
// `fmtSeconds`, `setTopStat`, `paintConfigLine`, `paintHeaderStatsPopover` and `assistantSessionFor` from
// app.js, `applyZoom` from /settings.js, `$`, `fmtDur` and `elapsed` from /core/dom-format.js, `wtClock` from
// /core/panel-clock.js, `resync` from /core/transport.js, `frameStampOf` and `convLive` from /board-scaffold.js,
// `paintNextReadCell` and `paintLifeCell` from /board/row-order.js, `tickLivenessRanks` from /board/anchor.js,
// `matrixSettingsShowing` and `loadMatrixStatus` from /settings-window.js, `isWaiting` and `turnStateText` from
// /board/turn-words.js, `livePulse` from /board/live-pulse.js, `placedNodes` from /board/console-rows.js,
// `conversations` and `turnSeqOf` from /turns.js, and the rate's figures and sparkline helpers from
// /board/rate-history.js.
//
// WHAT STAYED IN app.js, AND WHY. The four listener registrations - the visibilitychange catch-up that
// re-reads the board when the tab comes back, the two zoom buttons and the ctrl-wheel step - run when their
// script runs, so they are the calls into this module rather than part of it. Three of them press zoomBy and
// one calls resync, every one at press time; they keep their bytes, their names and their order in app.js,
// under a banner in app.js that says what stayed and why.

function paintSecondHand() {
  // A hidden tab has nothing to repaint: timers keep firing there, and the work (plus the layout
  // each repaint forces) is what made coming back to the tab feel like a freeze.
  if (document.hidden) return;
  for (const el of placedNodes(".queue-ago")) {
    const at = Number(el.dataset.queuedAt) || 0;
    if (!at) continue;
    const next = fmtDur(Date.now() - at);
    if (el.textContent !== next) el.textContent = next;
  }
  for (const cell of document.querySelectorAll("td.age, td.nextread")) {
    const row = state.rows.get(cell.dataset.key);
    if (!row) continue;
    if (cell.classList.contains("nextread")) paintNextReadCell(cell, row);
    else paintLifeCell(cell, row);
  }
  // Subagent rows carry their own clock, like the turn head above them.
  for (const el of document.querySelectorAll("[data-sub-elapsed]")) {
    const started = Number(el.dataset.subElapsed) || 0;
    const next = started ? fmtSeconds((Date.now() - started) / 1000) : "";
    if (next && el.textContent !== next) el.textContent = next;
  }
  for (const j of state.jobs.values()) {
    // A held turn ticks on the same clock: its head counts the wait and the countdown to the next try, and
    // nothing else repaints it while it waits (the gateway sends no events for a POST it refused).
    if (j.status !== "running" && j.status !== "starting" && !isWaiting(j)) continue;
    const card = document.querySelector(`.job[data-thread="${CSS.escape(j.thread || j.id)}"]`);
    // The pulse's age is the one thing on this card that has to move without an event: the whole point of it
    // is to say how long the silence is, and nothing arrives while it is silent. Rewritten in place - a rebuilt
    // node would take the card's layout with it every second.
    const pulse = card ? livePulse(j) : null;
    // The console's marching tail wears the same pill (console.js marchRowHtml) and keeps its OWN clock: this loop is
    // the card's heartbeat, and rewriting the tail from it took the march's classes and dots away every second.
    for (const el of card?.querySelectorAll(".live-pulse:not([data-march])") || []) {
      if (!pulse) {
        el.remove();
        continue;
      }
      const txt = el.querySelector(".pulse-text");
      if (txt && txt.textContent !== pulse.text) txt.textContent = pulse.text;
      if (el.title !== pulse.title) el.title = pulse.title;
      const cls = `live-pulse ${pulse.cls}`;
      if (el.className !== cls) el.className = cls;
    }
    // The clock is its own span. Replacing the whole foot here deleted the stats strip one second
    // after the card rendered it: a running card showed "running 42s" and nothing else, while every
    // settled sibling had its numbers.
    const clock = card?.querySelector(".job-foot [data-run-clock]");
    if (clock) {
      const next = `running ${elapsed(j)}`;
      if (clock.textContent !== next) clock.textContent = next;
    }
    // Only the status text is repainted. Writing head.textContent here deleted the pin star and the
    // chevron every second and put them back on the next render — the star visibly popped in and out
    // while a turn ran, and the row reflowed with it.
    // Both copies (page and pinned block) carry the same id, so update every head, not just the first.
    const heads = card?.querySelectorAll(`[data-turn-head="${CSS.escape(j.id)}"]`) || [];
    for (const head of heads) {
      const txt = head.querySelector(".turn-text");
      if (!txt) continue;
      const next = `turn ${turnSeqOf(j)} · ${turnStateText(j)}`;
      if (txt.textContent !== next) txt.textContent = next;
    }
  }
  // THE BAR'S FACTS, EACH IN ITS OWN WORDS (queue row 1286, one slot per fact since row 1391). The context line
  // (#stream-rate) keeps the flexible box and ellipsizes when the header is narrow, but it now HOLDS three slots
  // instead of one joined string, so a reader can keep the conversation count and drop the pool. Neither number is
  // computed here: the row-write rate is the panel's served series and the turn figures are the pool it served with
  // the jobs. Every one of them is written whether or not the reader has it on the bar, so switching one on shows a
  // number rather than a blank waiting for the next tick.
  setTopStat("pool", state.pool ? `pool ${state.pool.inFlight}/${state.settings.threads || "?"}` : "", "the panel's scan pool: turns holding a worker slot, out of the threads this panel is configured with - a turn waiting for a free slot is not counted here");
  let here = [];
  let live = 0;
  if (state.jobs.size) {
    // The assistant is a conversation but not a board agent: the float says "thinking" for it, and counting it
    // here read as a phantom agent while the Agents panel said there were none.
    here = conversations().filter((c) => !assistantSessionFor(c.thread));
    live = here.filter(convLive).length;
  }
  setTopStat("conversations", here.length ? `${here.length} conversation${here.length === 1 ? "" : "s"}` : "", "the board's conversations - one per thread with a card, not counting the assistant's own pane");
  setTopStat("running", live ? `${live} running` : "", "the conversations whose turn is running right now; a turn parked on a permission or a clarify question is not running");
  const writeBits = [];
  const eps = streamRateBits(writeBits);
  setTopStat("rowWrites", writeBits.join(" · "), eps ? epsRateTitle(eps) : writeBits.join(" · "));
  setTopStat("turns", turnPoolText(state.turnLatencyPool), turnPoolTitle(state.turnLatencyPool));
  // THE POPOVER IS REPAINTED ON THIS SAME TICK (queue row 1391): every row of it is a projection of the slots just
  // written above, so a number cannot be fresh on the bar and stale behind the chevron.
  paintHeaderStatsPopover();
  // THE FRAME'S AGE IS THE ONE FIGURE ON THIS BAR THAT HAS TO MOVE WITHOUT AN EVENT (queue row 1326): nothing arrives
  // to say another second passed, and a cached frame's age that froze at what the boot measured would be the same
  // lie in a slower shape. Only while a frame stamp is drawn, and only when its words moved, so a board with no frame
  // marker pays one function call and a board whose assembly has landed repaints nothing.
  if (state.frame) {
    const frameEl = $("config-line");
    if (frameEl && frameStampOf(state.frame).text !== (frameEl.dataset.frameStamp || "")) paintConfigLine();
  }
  paintStreamSpark(eps);
}

function tickAntiEntropy() {
  if (state.paused) return;
  // The Gateway tab's bridge row is re-read on THIS clock, never a timer of its own: the pid behind the dot can
  // die while the tab is open, and a reader watching a bridge start should see it go green without a reload. Only
  // while that tab is the one on screen — a closed Settings window asks nothing.
  if (matrixSettingsShowing()) void loadMatrixStatus();
  // A heartbeat proves transport health, not data completeness. Even a busy stream needs periodic anti-entropy;
  // an unhealthy stream retries on this 30s clock, and overlapping automatic reads share one request.
  const shouldResync = globalThis.wtLive?.shouldResync ? globalThis.wtLive.shouldResync({
    lastTransportAt: state.lastTransportAt,
    lastSnapshotAt: state.lastSnapshotAt,
    streamOpen: state.es?.readyState === 1,
    awaitingStreamSnapshot: state.awaitingStreamSnapshot,
    paused: state.paused,
  }) : state.awaitingStreamSnapshot || state.es?.readyState !== 1 ||
    !state.lastTransportAt || Date.now() - state.lastTransportAt > 20000 ||
    !state.lastSnapshotAt || Date.now() - state.lastSnapshotAt >= 120000;
  // A live turn is exactly when the reader is waiting for the first reasoning line: a whole
  // /api/state read here rebuilds every card and replaces the node the thinking pane is
  // painting into. While a turn is running and the stream is OPEN, the line stream and the
  // faster thinking poll are already carrying the fresh state, so anti-entropy can wait
  // until the turn settles.
  const liveTurn = [...state.jobs.values()].some((j) => turnLive(j));
  if (shouldResync && !(liveTurn && state.es?.readyState === 1)) void resync({ automatic: true });
}

// A folder whose projects are all closed shows nothing but their titles, so a reorder there is easy to
// miss and no row event is arriving to trigger one — check it on a clock instead. Folders holding an open
// project are skipped inside reorderProjects(), so this never moves a card being read. The cadence is a
// setting (0 turns it off): some readers want the board to settle and stay put.
const REORDER_KEY = "wm.reorderSeconds";
const REORDER_DEFAULT = 5;
const REORDER_MAX = 600;

function reorderSeconds() {
  const stored = localStorage.getItem(REORDER_KEY);
  // Number(null) is 0, which would read as "off" for a reader who never touched the setting.
  if (stored === null || stored === "") return REORDER_DEFAULT;
  const n = Number(stored);
  if (!Number.isFinite(n) || n < 0) return REORDER_DEFAULT;
  return Math.min(REORDER_MAX, Math.round(n));
}

function startReorderClock() {
  // A task on the page's one clock, at the reader's own period (public/core/panel-clock.js). It used to be an
  // interval of its own, restarted by a clearInterval; a re-register is the same move and the clock keeps one entry
  // in the task queue a second. The period is a whole number of seconds in the setting, so it is expressible here.
  wtClock.remove("reorder");
  const every = reorderSeconds();
  if (every > 0) {
    wtClock.add("reorder", every * 1000, () => {
      if (document.hidden) return;
      // Every liveness ranking - rows, their projects, their folders and the agent cards - advances on this
      // same clock, never on an event: each order is recomputed a tick at a time, and this is the only place
      // any of them moves.
      tickLivenessRanks();
    });
  }
}

// ---- page zoom -------------------------------------------------------------------------------
// Nothing in this page blocks the browser's own zoom, but when it is opened inside a shell that
// swallows Ctrl +/- (an embedded pane, a kiosk window) there is no way to make the table bigger.
// So the page owns a scale factor as well: Ctrl+wheel, Ctrl +/- and the − 100% + control above.
const ZOOM_KEY = "wtgui.zoom";
const ZOOM_MIN = 50;
const ZOOM_MAX = 250;

function zoomBy(delta) {
  applyZoom((state.zoom || 100) + delta);
}
