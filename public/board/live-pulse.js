// board/live-pulse.js - the card's heartbeat on a live run's event stream: the pulse's five states and
// their words, the gateway status frame's first clause, the pulse's markup, the one-line preview a
// minimized card carries, the run clocks that move in place, and the sweep that keeps an open block's
// stored output current. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane of 12,235 lines, and
// docs/reports/appjs-seams-2026-12-24.html measures this block as rank 5 of the seams left in it: 173
// lines and 9 names in the map's own count. That count is one line and one name short of the block: the
// map's note lists nine names and omits livePulse, the block's own entry point, and its 173rd line is the
// blank separator after refreshOpenBlocks' closing brace, which stays in app.js. Measured here: 172 lines
// from the banner below through that closing brace, 10 top-level names.
//
// It is a MOVE, not a module conversion - not one body was rewritten and not one call site was touched.
// The shape is cut 1's (public/board/banner.js), cut 3's (public/board/question.js), cut 5's
// (public/board/rate-history.js), cut 6's (public/board/console-buffers.js) and cut 7's
// (public/board/deliver-popovers.js): a classic script loaded before app.js, whose top-level
// declarations are page-wide, and one window.WMApp door in app.js that re-exports the same names.
//
// WHAT IS HERE
//
//   the pulse     livePulse reads the run's own record (j.live, built by lib/jobs.js) and answers the five
//                 states it can prove: stream, tool, silent, no signal and polled. It never claims the
//                 agent is thinking about anything and never repeats reasoning text; the word is the only
//                 claim it makes and the age the only number it shows.
//   the words     statusPulseText shortens the gateway's own status frame to its first clause and never
//                 re-words it; livePulseHtml is the pulse's markup.
//   the preview   jobPreviewHtml draws the status word, the duration and the newest prose a minimized card
//                 carries, and refreshJobPreview rewrites that line in place.
//   the clocks    liveLabel and liveSuffix are the run clock's words; tickLiveClocks moves the run clocks
//                 and the gateway wait line's age on the nodes that are already there, so a scrolled
//                 console stays where the reader left it.
//   the sweep     refreshOpenBlocks asks the tool store for a fresh reading of every open block, on the
//                 page clock's 3 s task, so a running turn's stored output stays current.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, which calls these names by
// bare name and re-exports them on window.WMApp.livePulse. Nothing here runs at load: the 10 declarations
// only declare, so the tag position costs nothing and nothing here waits on boot. The names it reads
// elsewhere (`state`, `fmtSeconds` and `jobPreview` from app.js, `turnLive` from /board-scaffold.js,
// `isWaiting`, `waitNote`, `jobStatusWord` and `jobStatusClass` from /board/turn-words.js,
// `waitLineWords`, `burstStoreTools`, `ensureToolStore` and `groupLines` from /board/console-stream.js,
// `placedNodes` from /board/console-rows.js, and `elapsed` from /core/dom-format.js) are read at CALL
// time, after every script has loaded. The clocks own no interval of their own: they are tasks on the
// page's one clock (public/core/panel-clock.js), registered at the bottom of app.js.
//
// WHAT MOVED, BYTE FOR BYTE: the 172 lines from the section banner below through refreshOpenBlocks'
// closing brace, LF sha256 8d40aeadb2fdaaa5f232a11389d0948acf4607e64206d9fd6d9f31e273da2ee6
// (CRLF in the checkout: ca6e4a60061f949c80b2ddb98cdf4d6dcc54db972fa753e1b0e38828607e7cd5). The three long dashes in
// those bytes are the source's own, on two comment lines inside the block; every line written for this
// file has none.

// ---- the live pulse ---------------------------------------------------------------------------
// A live card used to say "running" and nothing else, so a model that was thinking with no tool call yet left
// the reader watching a blank row. This is the panel's HEARTBEAT on the run's event stream: it says what the
// last thing it heard was, and how long ago - never that the agent is thinking about anything, and never any
// reasoning text. The word is the only claim it makes; the age is the only number it shows.
//
// Five states, and they are five different facts:
//   stream     a text delta arrived after the last tool boundary - text is arriving now ("thinking 2s")
//   tool       a tool is in flight: named, because waiting on a command is not waiting on tokens
//   silent     nothing for a while, still pulsing: the run is live, its last event is old ("thinking 1m 10s")
//   no signal  the gateway has sent NO event since the run started - that is a gateway not sending, not an
//              agent thinking, and the pulse says so instead of pretending to read a mind
//   polled     this gateway does not advertise run_events_sse: there is no stream to judge, and a 15s poll
//              must never read as a stalled model
//
// `live` comes from lib/jobs.js (`summary().live`, and on every console line), so the pulse is drawn from what
// the subscriber actually received - a card cannot claim events the panel never saw.
const PULSE_SILENT_SECONDS = 20; // past this, "thinking 2s" would be a lie: it is silence with a live run

function livePulse(j) {
  // A held turn (the gateway's 429 cap) has no run yet; its own head already says what it is waiting for.
  if (!j || !j.live || !turnLive(j) || isWaiting(j)) return null;
  // A card the restart restored but the panel has NOT re-attached yet: it is live on the board, and this panel is
  // holding no stream to judge. "no events yet" would blame the gateway for a silence nobody was listening to.
  if (j.restoredPending) return null;
  const now = Date.now();
  const started = Number(j.live.startedAt) || Date.parse(j.startedAt || "") || now;
  const last = Number(j.live.lastEventAt) || null;
  const age = last ? Math.max(0, (now - last) / 1000) : null;
  const ago = fmtSeconds(age ?? (now - started) / 1000);
  if (j.live.stream === "off") {
    return {
      cls: "is-poll",
      text: "polled · every 2s",
      title: "this gateway does not advertise run_events_sse, so the card is polled every 2s instead of streamed - a quiet moment here is the poll, not a stuck model",
    };
  }
  if (!j.live.events) {
    return {
      cls: "is-nosignal",
      text: `no events yet · ${ago}`,
      title: `this run is live but the gateway has sent no event at all in ${ago} - that is the gateway not sending, not an agent thinking`,
    };
  }
  const tool = j.live.tool?.name;
  if (tool) {
    return {
      cls: "is-tool",
      text: `${tool} · ${ago}`,
      title: `${tool} is running - the last event from this run's stream was ${ago} ago. The pulse is the panel's heartbeat on that stream, not the agent's thoughts`,
    };
  }
  // The gateway's own status frame, when it is the newest thing this run said: `hermes.status` is how a turn
  // explains a silence it is about to have (compaction runs before the first model call). The text is the
  // gateway's; the pulse shortens it to its first clause and keeps the whole sentence in the title.
  const status = j.live.status;
  if (status && (!last || status.at >= last)) {
    return {
      cls: "is-status",
      text: `${statusPulseText(status.text)} · ${ago}`,
      title: `${status.text} - the gateway's own status frame for this run, ${ago} ago. A compacting turn is silent until its first model call`,
    };
  }
  if (j.live.streaming && age !== null && age < PULSE_SILENT_SECONDS) {
    return {
      cls: "is-stream",
      text: `thinking ${ago}`,
      title: `text is streaming: the last delta arrived ${ago} ago. The pulse is the panel's heartbeat on the run's stream, not the agent's thoughts`,
    };
  }
  return {
    cls: "is-silent",
    text: `thinking ${ago}`,
    title: `nothing from this run's stream for ${ago} - the run is still live in the gateway and this panel still holds its stream. The pulse is a heartbeat, not the agent's thoughts`,
  };
}

// The status frame's first clause is what names the work ("📦 Preflight compression: ~203,774 tokens >= 200,000
// threshold." -> "📦 Preflight compression"); the whole sentence stays in the title. Never re-worded.
function statusPulseText(text) {
  const whole = String(text || "").replace(/\s+/g, " ").trim();
  const first = whole.split(/[:.]\s/)[0].trim() || whole;
  return first.length > 44 ? `${first.slice(0, 43)}…` : first;
}

function livePulseHtml(j) {
  const p = livePulse(j);
  if (!p) return "";
  return `<span class="live-pulse ${p.cls}" data-live-pulse="${esc(j.thread || j.id)}" title="${esc(p.title)}"><span class="pulse-dot" aria-hidden="true"></span><span class="pulse-text">${esc(p.text)}</span></span>`;
}

function jobPreviewHtml(j) {
  const word = jobStatusWord(j);
  const cls = jobStatusClass(j);
  const why = String(j.error || "").replace(/\s+/g, " ").trim();
  const dur = turnLive(j) || j.revived ? "" : elapsed(j);
  // A held turn has said nothing yet — there is no prose to preview — so the line carries what it is waiting
  // for instead of falling through to "starting…", which reads as a stall.
  const text = why || (isWaiting(j) ? waitNote(j) : jobPreview(j));
  return (
    `<span class="pv-status is-${esc(cls)}" title="${esc(`${word}${dur ? ` · ${dur}` : ""}${why ? ` · ${why}` : ""}`)}">${esc(word)}</span>` +
    (dur ? `<span class="pv-meta">${esc(dur)}</span>` : "") +
    `<span class="pv-text" title="${esc(text)}">${esc(text)}</span>`
  );
}

function refreshJobPreview(id) {
  const j = state.jobs.get(id);
  if (!j) return;
  const el = document.querySelector(`[data-preview="${CSS.escape(j.thread || j.id)}"]`);
  if (el) el.innerHTML = jobPreviewHtml(j);
}

function liveLabel(secs) {
  const n = Math.max(0, Math.floor(secs));
  return ` · running ${n < 60 ? `${n}s` : `${Math.floor(n / 60)}m${String(n % 60).padStart(2, "0")}s`}`;
}

function liveSuffix(from) {
  return liveLabel((Date.now() - (Number(from) || Date.now())) / 1000);
}

// Redraws the clocks in place — never a repaint, so a scrolled console stays put while it ticks. One clock slot per
// tool row (public/board/console.js toolGroupHtml/flatRowHtml), written as TEXT on the node that is already there:
// the swap from "running" to a duration is the same slot with a different string, so the row's geometry never moves
// when the digit count changes.
function tickLiveClocks() {
  for (const el of document.querySelectorAll("[data-live-from]")) {
    const from = Number(el.dataset.liveFrom) || Date.now();
    const secs = (Date.now() - from) / 1000;
    // A row's slot is the span the row was built with; the placeholder and the card head carry the attribute on
    // themselves, and are written the way they always were.
    const slot = el.matches("[data-tgrp-clock]") ? el : el.querySelector("[data-tgrp-clock]");
    const target = slot || el;
    target.textContent = liveLabel(secs);
    // Past a minute it is the only moving part on the card, so it stops being quiet.
    target.classList.toggle("is-long", secs >= 60);
  }
  // The gateway wait line (public/board/console.js waitLineHtml): a live run whose stream has sent nothing yet says
  // so in the console BODY with an age, and the age is the only part that moves. Two slots, not one string: the words
  // change ONCE at PULSE_SILENT_SECONDS and the age is rewritten every second, so the sentence never reflows for a
  // digit. The row is not repainted: the same nodes are written, which is what keeps a scrolled console still.
  for (const el of document.querySelectorAll("[data-gwait]")) {
    const at = Number(el.dataset.gwait) || 0;
    if (!at) continue;
    const secs = Math.max(0, (Date.now() - at) / 1000);
    el.classList.toggle("is-silent", secs >= PULSE_SILENT_SECONDS);
    const label = el.querySelector("[data-gwait-label]");
    if (label) label.textContent = waitLineWords(secs);
    const age = el.querySelector("[data-gwait-age]");
    if (age) age.textContent = fmtSeconds(secs);
  }
}

// The clocks do not own an interval: they are three of the page's one clock's tasks (public/core/panel-clock.js,
// registered at the bottom of this file), so the live clocks, the second hand and the question countdowns run inside
// ONE callback a second instead of three.

// A block the reader has open keeps its stored output current while its turn runs, and settles once when the turn
// ends. Only open blocks are asked for, and ensureToolStore's own throttle bounds the requests. This is a 3 s task on
// the page's one clock (public/core/panel-clock.js), not an interval of its own.
function refreshOpenBlocks() {
  for (const grp of placedNodes(".tgrp")) {
    const bodyEl = grp.querySelector(".tgrp-body");
    if (!bodyEl || bodyEl.hidden) continue;
    const turnId = String(grp.dataset.tgrp || "").split("#")[0];
    if (!state.jobs.has(turnId)) continue;
    const lines = groupLines(grp);
    const tools = grp.dataset.filter ? [grp.dataset.filter] : burstStoreTools(lines);
    for (const tool of tools) void ensureToolStore(turnId, tool, grp);
  }
}
