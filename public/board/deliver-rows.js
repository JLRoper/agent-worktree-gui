// deliver-rows.js - the deliverables popover's ROWS: the badge, the watermark, the popover's open and close, the
// poll, the list read and its paint, the keydown and the openers. Cut out of public/deliverables.js.
//
// WHY THIS FILE EXISTS. public/deliverables.js was 1,063 lines before row 521 and 869 after it: the popover, its
// place and size, its two gestures, the badge, the rows and the two openers still shared one scope, so a placement
// change and a row change were the same file. docs/reports/module-separation-2026-11-28.html's card for
// public/deliverables.js splits it two ways: public/board/deliver-frame.js (the popup's place and its two gestures)
// and public/board/deliver-rows.js (the badge, the rows, the keydown and the open control). The frame landed as row
// 521; this is the second and last cut. Not one body was rewritten and not one call site was touched.
//
// THE BLOCK, AND WHERE IT CAME FROM. The code below is lines 269-868 of the file as it stood at this cut
// (36556530:public/deliverables.js), moved byte for byte: 600 lines, whose sha256 is quoted in the row's report and
// in the commit. It begins at "THE BADGE" and ends at deliverOpenWorktree's closing brace, which is the end of the
// file's own body. The card's own second cut is written as 510-1,063, measured before rows 444, 521 and 530 changed
// this file, so the boundary here was read from the file as it stands: the frame stops at deliverGestureEnd's
// closing brace and everything after it is the list.
//
// WHAT IS HERE
//
//   the badge            deliverUnseenCount, paintDeliverBadge and deliverMarkSeen: rows ABOVE the persisted
//                        watermark, the pill that exists only while something is unseen, and the one write that
//                        moves the watermark forward.
//   the popover's doors  openDeliverPop, closeDeliverPop and toggleDeliverPop: the open that marks the list seen,
//                        the close that stops the age clock, and the toggle the header button shares.
//   the poll             DELIVER_POLL_MS, deliverPollTick and deliverHookStream: the quiet re-read on the timer and
//                        the one SSE frame per delivery.
//   the list             deliverList, deliverFetch, paintDeliverRows, deliverRowHtml, deliverLinkLabel,
//                        deliverDayLabel, deliverMarkActive and paintDeliverAges: the store read, the filter and
//                        kind narrowing, and the rows themselves - a glyph, the title, the target, the agent/project
//                        line with its age (the absolute time in the age's tooltip), and the purple clarify marker a
//                        row carries when a question presented its file.
//   the keydown          deliverKeydown: arrows, Home/End, PageDown/PageUp, Enter and Alt+Enter.
//   the openers          deliverOpenTarget, deliverOpenOnServer, deliverTargetName, deliverAgeText,
//                        deliverViaText, sayDeliverOpened, sayDeliverWhy, clearDeliverWhy, deliverOpenClarify,
//                        deliverOpenAgent and deliverOpenWorktree: a row's one Open control, the route for a file
//                        the browser cannot render, the clarify card a marked row came from, and the two ways a row
//                        finds the agent that delivered it.
//
// WHAT STAYS IN public/deliverables.js, and why: the header, DELIVER_DEFAULT_CAP and the deliver state object (the
// page's own list state, read here by bare name), the popover built once (deliverPopEl, its chips and its Tab
// walk), and the two records that say where the frame and the rows went. The wiring that runs at app.js's own load
// (the button's press, the first read, the interval and the close listeners) stays in public/app.js.
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   deliver                  the list's own state object, still declared in public/deliverables.js: this file
//                            reads deliver.el, deliver.entries, deliver.filter and the rest, and writes them back.
//   DELIVER_DEFAULT_CAP      the cap the store read falls back to, still declared there.
//   the frame                deliverRestore and deliverPosition (openDeliverPop), and the gesture names the popover
//                            builder hands its listeners: all in public/board/deliver-frame.js.
//   $, esc, keyOf, tailPath, the markup, the paths and the ages (core/dom-format.js)
//   fmtAgo
//   apiFetch                 GET /api/deliverables, POST /api/deliverables/seen and POST /api/deliverables/open
//                            (core/transport.js)
//   wtTurnFold               the opener's turn lookup (core/turn-fold.js)
//   window.wtDeliverKinds    the kinds, their glyphs and the pure narrowings (core/deliver-kinds.js)
//   state, conversations,    the board, the console and the banner, all page globals (public/app.js)
//   renderConversation, renderJobs, assistantSessionFor, hotRowFor, hotOpenPath, flashHotCard,
//   scrollCardUnderBar, showBanner
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level
// `function` here is a window property and a top-level `const` a binding every other script reads by bare name.
// This file DECLARES ONLY - the DELIVER_POLL_MS literal and function declarations, nothing evaluated at load that
// reads another file - so being loaded after public/deliverables.js and before public/app.js costs nothing and
// cannot land in a temporal dead zone. public/deliverables.js keeps the header and the record of this surface, and
// public/app.js still re-exports every one of these names on window.WMApp.deliverables.

// THE BADGE. Rows ABOVE the persisted watermark — so a list that has never been opened counts every row, and a list
// opened once and then left alone counts nothing until something NEW is delivered. The highlight is a CLASS on the
// header button (never an inline style: the pressed state and the unseen state each have one definition in
// style.css), and the number is in the button's aria-label as well as the pill, because a coloured dot is not a
// notification.
function deliverUnseenCount() {
  const floor = Number(deliver.seenSeq) || 0;
  return deliver.entries.reduce((n, e) => n + (Number(e.seq) > floor ? 1 : 0), 0);
}

function paintDeliverBadge() {
  const btn = $("btn-deliver");
  if (!btn) return;
  const n = Math.max(0, Number(deliver.unseen) || 0);
  const unseen = n > 0;
  // THE PILL EXISTS ONLY WHILE SOMETHING IS UNSEEN. A badge that ships in the markup carrying "0" and is merely
  // `hidden` is still text inside the button: the control reads "DELIVERABLES0" to anything that reads the node, and
  // the span measured 0x0 at (0,0) — a dead element with no job. So the node is created here when the count is real
  // and REMOVED when it is zero; the button's own text is then the label and nothing else.
  let badge = $("deliver-badge");
  if (unseen) {
    if (!badge) {
      badge = document.createElement("span");
      badge.id = "deliver-badge";
      badge.className = "deliver-badge";
      btn.append(badge);
    }
    badge.textContent = String(n);
    badge.title = `dismiss — ${n} deliverable${n === 1 ? "" : "s"} arrived since you last looked; this marks ${n === 1 ? "it" : "them"} seen without opening the list`;
  } else if (badge) {
    badge.remove();
  }
  btn.classList.toggle("has-unseen", unseen);
  btn.setAttribute(
    "aria-label",
    unseen
      ? `DELIVERABLES — ${n} new deliverable${n === 1 ? "" : "s"} since you last looked. Click or press D to open the list.`
      : "DELIVERABLES — every deliverable produced on this panel, newest first. Click or press D to open the list.",
  );
}

// ONE watermark, two doors: opening the popover and pressing the badge's dismiss both come through here, and both
// record the same number in the same store. It clears the badge in this tick — before the POST answers — so the paint
// cannot flicker back, and it posts ONCE: a second open with nothing new has no higher seq to send. A failed POST puts
// the count back to what the store last reported, because an optimistic clear that never landed would resurrect itself
// on the next poll and on the next restart.
function deliverMarkSeen() {
  const newest = deliver.entries.reduce((n, e) => Math.max(n, Number(e.seq) || 0), 0);
  const want = Math.max(newest, Number(deliver.seenSeq) || 0);
  if (want > (Number(deliver.seenSeq) || 0)) {
    deliver.seenSeq = want;
    deliver.unseen = deliverUnseenCount();
  }
  paintDeliverBadge();
  if (!want || want <= (Number(deliver.seenPosted) || 0)) return Promise.resolve(false);
  deliver.seenPosted = want;
  return (async () => {
    try {
      const r = await apiFetch("/api/deliverables/seen", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: want }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(String(d.error || `HTTP ${r.status}`));
      const server = Number(d.seenSeq);
      if (Number.isFinite(server)) {
        deliver.serverSeen = server;
        deliver.seenSeq = Math.max(Number(deliver.seenSeq) || 0, server);
      }
      deliver.unseen = deliverUnseenCount();
      paintDeliverBadge();
      // The board's mark is the header badge's; the narrowed lists keep their own. Publishing the answer keeps every
      // other chip's glow exactly where it was.
      try {
        window.wtDeliverScopes?.setMarks(d.scopes, deliver.seenSeq, deliver.seenAt);
      } catch {
        /* the header badge is painted either way */
      }
      return true;
    } catch (e) {
      deliver.seenPosted = 0;
      deliver.seenSeq = Number(deliver.serverSeen) || 0;
      deliver.unseen = deliverUnseenCount();
      paintDeliverBadge();
      showBanner(`could not mark the deliverables seen: ${String((e && e.message) || e)}`);
      return false;
    }
  })();
}

function openDeliverPop() {
  const pop = deliverPopEl();
  pop.hidden = false; // before the measure: offsetWidth is 0 on a hidden element
  deliverRestore();
  deliver.open = true;
  $("btn-deliver")?.setAttribute("aria-expanded", "true");
  // Opening IS seeing: the same watermark the badge's dismiss writes, posted once, before the reader has scrolled a
  // single row. It clears the badge and the highlight in this tick, and nothing below can raise them again for these
  // rows — so the next poll, or a frame from this store, cannot flicker them back on.
  void deliverMarkSeen();
  deliverHookStream();
  // Paint what was last read immediately, then re-read: the list is an archive, and a stale row for a second is
  // better than an empty popover. A failed read replaces it with the sentence, never a blank list.
  paintDeliverRows();
  void deliverFetch({ quiet: deliver.entries.length > 0 });
  clearInterval(deliver.agesTimer);
  deliver.agesTimer = setInterval(paintDeliverAges, 30_000);
  requestAnimationFrame(() => $("dl-filter")?.focus({ preventScroll: true }));
}

function closeDeliverPop({ focus = false } = {}) {
  if (!deliver.open && (!deliver.el || deliver.el.hidden)) return;
  deliver.open = false;
  if (deliver.el) {
    deliver.el.hidden = true;
    // Release rendered row DOM nodes while closed; cached JS data stays intact so reopening repaints immediately.
    const list = deliver.el.querySelector?.("#dl-list");
    if (list) list.innerHTML = "";
  }
  $("btn-deliver")?.setAttribute("aria-expanded", "false");
  clearInterval(deliver.agesTimer);
  deliver.agesTimer = null;
  if (focus) $("btn-deliver")?.focus({ preventScroll: true });
}

function toggleDeliverPop() {
  if (deliver.open) closeDeliverPop({ focus: true });
  else openDeliverPop();
}

const DELIVER_POLL_MS = 60_000;
function deliverPollTick() {
  deliverHookStream(); // a reconnect replaces state.es, so the hook follows it on the next tick
  if (document.hidden) return;
  void deliverFetch({ quiet: true });
}

// THE ONE RE-READ A SURFACE ASKS FOR when it is about to paint from the STORE rather than from its own memory, and
// the door the page's visibility hook uses. It exists because `deliver.entries` is the input to every list and every
// filter, and `deliverFetch` is the only function that ever reassigns it: the load, the 60 s tick - which returns
// early on a hidden page, on purpose, because a background board is not an inbox - the stream's frame, and the
// header popover's own open. So a card's files popup, which is built with the card, painted whatever the page last
// read; and a delivery that landed while the reader was reading in another tab was in no list at all until the next
// VISIBLE tick, which is up to a minute after they came back. The predicate that hid the row was therefore not a
// scope, a chip or a query - it was a stale `deliver.entries` at the input of all three.
//
// Quiet: it paints what it finds, repaints every card through deliverFetch's own change test, and never puts a
// "reading…" line over a list the reader is looking at.
function deliverRefresh() {
  return deliverFetch({ quiet: true });
}

// One SSE frame per delivery, so a list open in this tab (or another) gains its row without a reload. Attached to
// the EventSource app.js already holds; EventSource reconnects on the same object, so one listener outlives a
// dropped stream. The frame carries a summary only — the list is re-read from the store.
function deliverHookStream() {
  if (!state.es || state.es.__deliverableHook) return;
  state.es.__deliverableHook = true;
  state.es.addEventListener("deliverable", () => {
    void deliverFetch({ quiet: true }); // the open list gains its row, the closed badge its count
  });
}

// The store writes itself newest-first and this file does not re-order it; the filter narrows by what the reader
// can see — title, target, agent, project — AND by the kinds still switched on. Both narrowings are core/deliver-kinds'
// own pure answers, so the text and the chips compose by intersection and neither can win over the other.
function deliverList() {
  return window.wtDeliverKinds.visible(deliver.entries, { query: deliver.filter, off: deliver.kindsOff });
}

async function deliverFetch({ quiet = false } = {}) {
  const activeSeq = deliverList()[deliver.active]?.seq;
  if (!quiet) {
    deliver.loading = true;
    deliver.error = "";
    paintDeliverRows();
  }
  try {
    const before = deliver.entries.map((e) => `${e.seq}:${e.kind}:${e.target}:${e.title}`).join("|");
    const r = await apiFetch("/api/deliverables");
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(String(d.error || `HTTP ${r.status}`));
    deliver.entries = Array.isArray(d.entries) ? d.entries : [];
    // A card's files and links buttons are drawn from this list (public/core/card-deliverables.js), so a changed
    // list is a changed card. Repainting here is what makes a delivery reach a card whose popup is shut - the SSE
    // frame only wakes the header badge otherwise.
    const after = deliver.entries.map((e) => `${e.seq}:${e.kind}:${e.target}:${e.title}`).join("|");
    if (after !== before && typeof scheduleRenderJobs === "function") scheduleRenderJobs();
    const cap = Number(d.cap);
    deliver.cap = Number.isFinite(cap) && cap > 0 ? cap : DELIVER_DEFAULT_CAP;
    const kept = Number(d.kept);
    deliver.kept = Number.isFinite(kept) ? kept : deliver.entries.length;
    // The watermark: the STORE's, never below what this page has already cleared. Taking the max is what keeps a
    // cleared badge cleared when a GET answered just before the POST landed — the next poll cannot re-light it, and a
    // fresh entry (a seq above the watermark) still does.
    const serverSeen = Number(d.seenSeq);
    if (Number.isFinite(serverSeen)) deliver.serverSeen = serverSeen;
    deliver.seenSeq = Math.max(Number(deliver.seenSeq) || 0, Number(deliver.serverSeen) || 0);
    deliver.unseen = deliverUnseenCount();
    // EVERY narrowed list on the page is drawn from this ONE read: a card's popup, a wave's task line, the wave head.
    // Publishing the rows and the per-scope marks here is what lets a quiet button on a task line gain its glow, and
    // a wave head its aggregate, without a second fetch of its own.
    try {
      window.wtDeliverScopes?.setList({
        entries: deliver.entries,
        seenSeq: deliver.seenSeq,
        seenAt: deliver.seenAt,
        scopes: d.scopes || {},
      });
    } catch {
      /* a page whose scopes module failed to load still paints the header list */
    }
    deliver.loading = false;
    deliver.error = "";
    if (quiet) {
      const i = deliverList().findIndex((x) => x.seq === activeSeq);
      if (i >= 0) deliver.active = i;
    }
    paintDeliverRows({ keepScroll: quiet });
    paintDeliverBadge();
  } catch (e) {
    deliver.loading = false;
    deliver.error = String((e && e.message) || e);
    paintDeliverRows();
  }
}

function paintDeliverRows({ keepScroll = false } = {}) {
  const pop = deliver.el;
  if (!pop) return;
  const body = pop.querySelector("#dl-list");
  const foot = pop.querySelector("#dl-foot");
  const head = pop.querySelector("#dl-count");
  const scrollTop = body.scrollTop;

  if (deliver.loading && !deliver.entries.length) {
    head.textContent = "reading…";
    body.innerHTML = `<div class="dl-empty">reading the list…</div>`;
    foot.hidden = true;
    return;
  }
  if (deliver.error) {
    head.textContent = "deliverables";
    body.innerHTML = `<div class="dl-empty dl-err">could not read the list: ${esc(deliver.error)}</div>
      <button type="button" class="dl-retry" data-dl-retry="1">retry</button>`;
    foot.hidden = true;
    return;
  }

  const rows = deliverList();
  const kept = deliver.kept || deliver.entries.length;
  // The chips first: which ones exist, and which way each is pressed, is part of what the head SAYS — a count that
  // named a kind the header had just hidden would be the page arguing with itself.
  paintDeliverKinds(window.wtDeliverKinds.presentKinds(deliver.entries));
  head.textContent = window.wtDeliverKinds.countText({
    shown: rows.length,
    total: kept,
    query: deliver.filter,
    off: deliver.kindsOff,
    entries: deliver.entries,
  });

  if (!deliver.entries.length) {
    body.innerHTML = `<div class="dl-empty">Nothing has been delivered yet.</div>
      <div class="dl-empty dl-hint">A deliverable is a file or URL the reader can open, not a description of one — an agent hands one back with one line in its final message:
        <code>DELIVER file C:/path/to/report.html | The report</code></div>`;
    foot.hidden = true;
    return;
  }
  if (!rows.length) {
    body.innerHTML = `<div class="dl-empty">${esc(window.wtDeliverKinds.emptyText({ query: deliver.filter, off: deliver.kindsOff }))}</div>`;
    foot.hidden = true;
    return;
  }

  let markup = "";
  let day = "";
  for (const entry of rows) {
    const label = deliverDayLabel(entry.at);
    if (label !== day) {
      day = label;
      markup += `<div class="dl-day" role="presentation">${esc(label)}</div>`;
    }
    markup += deliverRowHtml(entry);
  }
  body.innerHTML = markup;
  if (deliver.active >= rows.length) deliver.active = rows.length - 1;
  if (deliver.active < 0) deliver.active = 0;
  deliverMarkActive({ scroll: !keepScroll });
  if (keepScroll) body.scrollTop = scrollTop;

  // The cap line appears only AT the cap: below it there is nothing to explain.
  if (deliver.kept >= deliver.cap && deliver.cap > 0) {
    foot.hidden = false;
    foot.textContent = `${deliver.cap} kept — older rows are forgotten; the files stay on disk.`;
  } else {
    foot.hidden = true;
  }
}

// A row: a glyph by kind, the name — which is the row's ONE Open control, and says so with the Open tag at its
// right — the last few path segments or the URL's host+path so two reports called "report" are distinguishable,
// then the agent, the project and the age. One control opens the target and its title says which of the two things
// it will do (a new tab, or the browser this machine is registered to use, with the fallbacks in
// lib/open-url.js behind it); nothing else on the row opens it.
function deliverRowHtml(entry) {
  const kind = entry.kind === "image" ? "image" : entry.kind === "link" ? "link" : "file";
  const glyph = kind === "image" ? "🖼" : kind === "link" ? "🔗" : "📄";
  const target = String(entry.target || "");
  const shown = kind === "link" ? deliverLinkLabel(target) : tailPath(target, 3);
  // The agent, the project, the task, the thread and the size - ONE line, written by public/core/deliver-scopes.js so
  // the header's row and a narrowed list's row cannot say different things about one delivery. The fallback is the
  // line this row drew before that module existed, for a page whose scripts load in another order.
  const meta =
    (window.wtDeliverScopes && typeof window.wtDeliverScopes.metaText === "function" ? window.wtDeliverScopes.metaText(entry) : "") ||
    [entry.agent, entry.project].filter(Boolean).join(" \u00b7 ");
  const metaTitle = entry.thread ? `thread ${entry.thread}${entry.task ? ` \u00b7 task ${entry.task}` : ""}` : "";
  // THE CARD THAT PRESENTED IT, when one did (lib/deliverables.js `adoptClarify`). The marker's tooltip names the card
  // by its own question and its ask time, and says the press opens the card - so a reader who came looking for a report
  // an agent showed them lands on the question, not on the file. Nothing here decides WHICH rows: the reference is in
  // the record, matched by exact path when it was written.
  const card = entry.clarify && typeof entry.clarify === "object" ? entry.clarify : null;
  const cardAsked = card ? new Date(card.askedAt) : null;
  const cardTime = cardAsked && Number.isFinite(cardAsked.getTime()) ? cardAsked.toLocaleString() : "";
  const cardWhy = card
    ? `presented on a clarify card${card.question ? `: ${card.question}` : ""} - asked ${cardTime || card.askedAt}${cardTime ? ` (${card.askedAt})` : ""} - click to open that card, not the file`
    : "";
  const cardChip = card
    ? `<button type="button" class="dl-clarify" data-dl-clarify="${esc(entry.seq)}" title="${esc(cardWhy)}" aria-label="${esc(`open the clarify card that presented this${card.question ? `: ${card.question}` : ""}`)}">?</button>`
    : "";
  const age = fmtAgo(entry.at);
  // The absolute moment rides on the age itself: `3h ago` answers "when", and a reader who needs the clock time hovers
  // the same word. A row a card created was PRESENTED at its `at`; every other row was delivered then.
  const atDate = new Date(entry.at);
  const atWord = card && card.askedAt === entry.at ? "presented" : "delivered";
  const atStamp = Number.isFinite(atDate.getTime()) ? `${atWord} ${atDate.toLocaleString()} (${entry.at})` : "";
  const lastSeen = entry.missingAt
    ? `last seen ${new Date(entry.missingAt).toLocaleString()} — delivered by ${entry.agent || "an agent"}`
    : "";
  const gone = entry.missingAt ? `<span class="dl-gone" title="${esc(lastSeen)}">gone</span>` : "";
  const why = deliver.why[entry.seq];
  const whyLine = why ? `<span class="dl-why" role="alert">${esc(why)}</span>` : "";
  const opened = deliver.opened[entry.seq];
  // The 200 handler's answer, in the row: the file, the launcher the ROUTE says started, and - when one fired -
  // which fallback it was. The route hands a local file to the browser this machine is registered to use, so the
  // opener's name is a browser's (`msedge.exe`), not `explorer.exe` for everything. It still stops where the spawn
  // stops: no detached child reports whether a window appeared, so the line says "cannot see", never that it did.
  // A reuse is the other answer and says so: the first open is what put the file on screen, this click started
  // nothing, and the row must not claim a window for it.
  // THE ANSWER LINE SAYS WHICH OF THE THREE HAPPENED, in the reader's words: "brought the open tab to the front" for a
  // focus (nothing was launched), "opened again in a new tab" for a reopen (no window to raise, so the URL went to the
  // browser again), and the old first-open sentence otherwise. A stored row with no `mode` (opened before this loaded)
  // is read from `reused`, which is what the old answer carried. The age is the first open's, so the line still says
  // how long the file has been up.
  const openedMode = opened ? opened.mode || (opened.reused ? "reopen" : "launch") : "";
  const openedLine =
    opened && !why
      ? openedMode === "focus"
        ? `<span class="dl-opened" role="status" title="${esc(`brought the open tab to the front - already open in ${opened.opener}${deliverViaText(opened)} - ${target}`)}">brought the open tab to the front - already open in ${esc(opened.opener)}${esc(deliverViaText(opened))} (${esc(deliverAgeText(opened.ageMs))} ago)</span>`
        : openedMode === "reopen"
          ? `<span class="dl-opened" role="status" title="${esc(`opened again in a new tab - already open in ${opened.opener}${deliverViaText(opened)}${opened.focusWhy ? ` - ${opened.focusWhy}` : ""} - ${target}`)}">opened again in a new tab - already open in ${esc(opened.opener)}${esc(deliverViaText(opened))} (${esc(deliverAgeText(opened.ageMs))} ago)${opened.focusWhy ? ` - ${esc(opened.focusWhy)}` : ""}</span>`
          : `<span class="dl-opened" role="status" title="${esc(`opened ${opened.name} with ${opened.opener}${deliverViaText(opened)} - ${target}`)}">opened ${esc(opened.name)} with ${esc(opened.opener)}${esc(deliverViaText(opened))}; the panel started it and cannot see whether a window appeared</span>`
      : "";
  const how = entry.href
    ? "Open — a new browser tab, in this browser"
    : "Open — in the browser this machine uses for this file";
  return `<div class="dl-row${entry.missingAt ? " is-gone" : ""}" role="option" id="dl-row-${esc(entry.seq)}" data-seq="${esc(entry.seq)}" aria-selected="false" title="${esc(target)}">
      <span class="dl-glyph" aria-hidden="true">${glyph}</span>
      <span class="dl-main">
        <span class="dl-titleline">${cardChip}<button type="button" class="dl-name${entry.missingAt ? " is-gone" : ""}" data-dl-open="${esc(entry.seq)}" title="${esc(`${how}\n${target}`)}"><span class="dl-title">${esc(entry.title || "(untitled)")}</span></button></span>
        <span class="dl-target mono" title="${esc(target)}">${esc(shown)}</span>
        <span class="dl-meta"${metaTitle ? ` title="${esc(metaTitle)}"` : ""}><span class="dl-meta-line">${esc(meta)}${meta ? " \u00b7 " : ""}</span><span class="dl-age" data-at="${esc(entry.at || "")}"${atStamp ? ` title="${esc(atStamp)}"` : ""}>${esc(age)}</span></span>
        ${whyLine}
        ${openedLine}
      </span>
      ${gone}
      <button type="button" class="dl-agent" data-dl-agent="${esc(entry.seq)}" title="open the agent that delivered this">open agent</button>
    </div>`;
}

// A URL as a row can afford to show it: host and path, no scheme — the title's tooltip carries the whole thing.
function deliverLinkLabel(target) {
  try {
    const u = new URL(target);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}${u.search}${u.hash}`;
  } catch {
    return target;
  }
}

// TODAY / YESTERDAY / 2026-11-01, so a long scroll has landmarks. Local time, because that is the clock the
// reader reads "3m ago" against.
function deliverDayLabel(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const now = new Date();
  if (sameDay(d, now)) return "TODAY";
  if (sameDay(d, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return "YESTERDAY";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// The active row is the combobox's `aria-activedescendant`: one active row, scrolled into view inside the body
// (never the page — the popover is fixed).
function deliverMarkActive({ scroll = true } = {}) {
  const pop = deliver.el;
  if (!pop) return;
  const rows = [...pop.querySelectorAll(".dl-row")];
  const input = pop.querySelector("#dl-filter");
  if (!rows.length) {
    input?.removeAttribute("aria-activedescendant");
    return;
  }
  const i = Math.min(Math.max(0, deliver.active), rows.length - 1);
  deliver.active = i;
  rows.forEach((row, n) => row.setAttribute("aria-selected", n === i ? "true" : "false"));
  input?.setAttribute("aria-activedescendant", rows[i].id);
  if (!scroll) return;
  const body = pop.querySelector("#dl-list");
  const view = body.getBoundingClientRect();
  const rowRect = rows[i].getBoundingClientRect();
  if (rowRect.top < view.top) body.scrollTop -= view.top - rowRect.top;
  else if (rowRect.bottom > view.bottom) body.scrollTop += rowRect.bottom - view.bottom;
}

function paintDeliverAges() {
  for (const el of document.querySelectorAll("#deliver-pop .dl-age[data-at]")) {
    el.textContent = fmtAgo(el.dataset.at);
  }
}

// ↓/↑ move one row, Home/End jump, PageDown/PageUp move ten, Enter opens the target and Alt+Enter the agent. It
// stops at the ends on purpose: a 200-row list that wraps is a list the reader cannot tell the end of.
function deliverKeydown(e) {
  const rows = deliverList();
  if (!rows.length) return;
  const move = (n) => {
    deliver.active = Math.min(rows.length - 1, Math.max(0, deliver.active + n));
    deliverMarkActive();
  };
  if (e.key === "ArrowDown") {
    e.preventDefault();
    move(1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    move(-1);
  } else if (e.key === "Home") {
    e.preventDefault();
    move(-rows.length);
  } else if (e.key === "End") {
    e.preventDefault();
    move(rows.length);
  } else if (e.key === "PageDown") {
    e.preventDefault();
    move(10);
  } else if (e.key === "PageUp") {
    e.preventDefault();
    move(-10);
  } else if (e.key === "Enter") {
    e.preventDefault();
    const entry = rows[deliver.active];
    if (!entry) return;
    if (e.altKey) void deliverOpenAgent(entry.seq);
    else void deliverOpenTarget(entry.seq);
  }
}

// THE one Open control's decision, in one place. A row the store gave a URL opens in a tab — synchronously, in the
// click: an await before window.open is a popup the browser blocks, which is why this is not a fetch. Everything
// else is a file the browser cannot render, and it goes through the panel's one route to the OS default handler.
async function deliverOpenTarget(seq) {
  const entry = deliver.entries.find((x) => Number(x.seq) === Number(seq));
  if (!entry) return false;
  if (entry.href) {
    clearDeliverWhy(entry.seq);
    const tab = window.open(entry.href, "_blank");
    if (tab) {
      // No `noopener` in the feature string: that makes window.open return null even when the tab DID open, and the
      // handle is how a blocked tab is told from an opened one. Severing `opener` here is the same guarantee.
      try {
        tab.opener = null;
      } catch {
        /* a cross-origin tab is already its own */
      }
      return true;
    }
    // Blocked (a host that refuses a new tab). A LINK has one more place to go — the panel launches it, which is the
    // opener it has always had. A served path has nowhere else: the browser is the only thing that can fetch it, so
    // the card says what happened instead of opening a blank tab.
    if (entry.kind === "link") return deliverOpenOnServer(entry, { mode: "launch" });
    return sayDeliverWhy(entry.seq, "your browser blocked the tab — allow pop-ups for this panel, then press Open again");
  }
  return deliverOpenOnServer(entry, {});
}

// The route, for the one case that needs it: a file with no URL on the panel. Its answer is either "the OS handler
// has it" — which this row now says, with the opener's name and no claim about a window — or the refusal the row
// must state, unchanged: the body's own `error`, never a sentence this page composes for it.
async function deliverOpenOnServer(entry, extra) {
  try {
    const r = await apiFetch("/api/deliverables/open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seq: Number(entry.seq), ...extra }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      sayDeliverWhy(entry.seq, String(d.error || `could not open that deliverable (HTTP ${r.status})`));
      if (r.status === 404) void deliverFetch({ quiet: true });
      return false;
    }
    // The 200 handler is the answer the page used to swallow. `d.opener` is the basename the route spawned, `d.via`
    // names the mechanism and `d.fallback` how far down the ladder it was; none of them is a claim that a window
    // appeared, so the row says exactly those. A REUSE (`d.open === "reused"`) is the one answer where the route
    // spawned NOTHING: the file is already on screen from an open inside the last five minutes, and the row says that
    // instead of a second "opened" for a click that started no process.
    // THE THREE ANSWERS. `launch` is a first open (the window it started is in front); `focus` is a click on a file
    // already on screen whose window the panel brought forward; `reopen` is that click when no window could be raised,
    // so the URL went to the browser again and appears on a new tab. `handler` and `reused` are a server from before
    // this, read the way they were, so an older panel and this page still agree on what the row says.
    const mode = d.open === "focus" ? "focus" : d.open === "reopen" || d.open === "reused" ? "reopen" : "launch";
    if (["launch", "handler", "focus", "reopen", "reused"].includes(String(d.open || ""))) {
      return sayDeliverOpened(entry.seq, {
        name: deliverTargetName(d.target || entry.target),
        opener: String(d.opener || ""),
        via: String(d.via || ""),
        progId: d.progId ? String(d.progId) : "",
        fallback: Number(d.fallback) || 0,
        reused: mode !== "launch",
        mode,
        ageMs: Number(d.ageMs) || 0,
        focusWhy: d.focusWhy ? String(d.focusWhy) : "",
      });
    }
    clearDeliverWhy(entry.seq);
    return true;
  } catch (e) {
    sayDeliverWhy(entry.seq, `could not open that deliverable: ${String((e && e.message) || e)}`);
    return false;
  }
}

// THE PURPLE MARKER'S ONE JOB: open the clarify card that presented this file, never the file. The row already carries
// which card (`entry.clarify`, written by the store from the exact path), so this looks nothing up by title and sends
// no path anywhere. The history module owns the landing - the agent, the turn, the question box - and says its own
// sentence when the card is older than the store keeps.
function deliverOpenClarify(seq) {
  const entry = deliver.entries.find((e) => Number(e.seq) === Number(seq));
  const card = entry && entry.clarify && typeof entry.clarify === "object" ? entry.clarify : null;
  if (!card) return false;
  if (typeof clarifyHistoryOpenCard !== "function") {
    showBanner("this page cannot open a clarify card: its history module did not load");
    return false;
  }
  // Closed first, so the popover cannot cover the card the landing brings forward.
  closeDeliverPop();
  void clarifyHistoryOpenCard(card);
  return true;
}

// The last segment of a path or URL, for the row's answer line: what was opened, in the reader's terms.
function deliverTargetName(target) {
  const parts = String(target || "").split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(target || "");
}

// How long ago the open that put the file on screen happened, in the row's own words. A reuse is inside five minutes
// by construction, so seconds are the useful unit, and rounding to 0 would read as if the page had just opened.
function deliverAgeText(ms) {
  const s = Math.max(1, Math.round((Number(ms) || 0) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

// WHICH launcher took the file, in the reader's words. The route sends the mechanism (`via`), the registered
// ProgID when it resolved one, and how many launchers were tried before this one (`fallback`), so a fallback is
// never silent: the row says `fallback 1 of 2: rundll32 FileProtocolHandler` rather than implying a browser took it.
function deliverViaText(opened) {
  const via = String((opened && opened.via) || "");
  if (!via) return "";
  if (via === "default browser") {
    return ` - the registered default browser${opened.progId ? ` (${opened.progId})` : ""}`;
  }
  const n = Number(opened && opened.fallback);
  if (Number.isFinite(n) && n > 0) return ` - fallback ${n} of 2: ${via}`;
  return ` - ${via}, with no browser resolved`;
}

// A 200 that spawned a handler. One paint covers both halves — the refusal this row may be carrying goes, the
// answer takes its place — because two repaints would flash the row twice for one click.
function sayDeliverOpened(seq, opened) {
  delete deliver.why[seq];
  deliver.opened[seq] = opened;
  paintDeliverRows({ keepScroll: true });
  return true;
}

// A refusal belongs to its ROW. The banner is for the board (a failed write, a lost gateway); "no such file" is a
// fact about one card, and a reader scrolling a 200-row list must see which card it was.
function sayDeliverWhy(seq, why) {
  // A later refusal replaces an earlier answer: the row says the last thing the route said, and only that.
  delete deliver.opened[seq];
  deliver.why[seq] = String(why || "").trim() || "could not open that deliverable";
  paintDeliverRows({ keepScroll: true });
  return false;
}

function clearDeliverWhy(seq) {
  if (!deliver.why[seq]) return;
  delete deliver.why[seq];
  paintDeliverRows({ keepScroll: true });
}

// Which console a row opens. This is humanShow's own path (public/app.js, "HUMAN" above), copied rather than
// extracted: the plan's §8 says this feature edits no other module's renderer, and an extraction here would be a
// second idea of "this turn is the one". The steps are the same five — find the conversation, page the turn in by
// JOB ID, open the float for an assistant or the row for a board card, re-query the card the render replaced,
// scroll it under the bar and flash it.
function deliverOpenAgent(seq) {
  const entry = deliver.entries.find((x) => Number(x.seq) === Number(seq));
  if (!entry) return false;
  const thread = entry.thread;
  if (!thread) {
    showBanner("that deliverable's agent and worktree are both gone");
    return false;
  }
  const conv = conversations().find((c) => c.thread === thread);
  const assistant = assistantSessionFor(thread);
  const noRun = "the run that delivered this is no longer on the board — opened its worktree";
  if (!conv && !assistant) return deliverOpenWorktree(entry, noRun);

  // The turn is found by JOB ID, never by the `turn` counter: `turn` is siblings.length + 1 and moves BACKWARDS
  // when old jobs are trimmed, so an entry keyed by it would open the wrong turn or none (the review's M7).
  let jobId = entry.jobId;
  let trimmed = false;
  if (conv && jobId && !conv.turns.some((t) => t.id === jobId)) {
    const newest = conv.turns[conv.turns.length - 1];
    if (newest) {
      jobId = newest.id;
      trimmed = true;
    }
  }
  if (conv && jobId) {
    // The recorded turn, unfolded and paged in — the same claim `humanShow` makes, written once in the module. The
    // trimmed case above already re-pointed `jobId` at the newest turn, so `reveal` always finds it.
    wtTurnFold.reveal(state, thread, conv.turns, jobId);
  }

  let card;
  if (assistant) {
    // An assistant's card is not on the board at all: it lives in the float, one Chat pane per assistant.
    if (typeof window.__assistantShowThread !== "function" || !window.__assistantShowThread(thread)) {
      return deliverOpenWorktree(entry, noRun);
    }
    renderConversation(thread);
    card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
  } else {
    const row = hotRowFor(thread);
    if (row) hotOpenPath(row);
    if (state.collapsedJobs.has(thread)) state.collapsedJobs.delete(thread);
    renderConversation(thread);
    card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
    if (!card) {
      renderJobs();
      card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
    }
  }
  if (!card) return deliverOpenWorktree(entry, noRun);

  // Closed before the scroll, so the popover cannot cover the card it just opened.
  closeDeliverPop();
  scrollCardUnderBar(card);
  flashHotCard(thread);
  if (trimmed) showBanner("that turn is no longer on the board — opened the newest one");
  return true;
}

// The last fallback: the thread is gone from the store, so open the worktree whose row the entry names — by
// project+path first, then by the branch the delivery recorded.
function deliverOpenWorktree(entry, why) {
  const gone = "that deliverable's agent and worktree are both gone";
  if (!entry.project) {
    showBanner(gone);
    return false;
  }
  const want = keyOf(entry.project, entry.treePath || "");
  const rows = [...state.rows.values()];
  const row =
    rows.find((r) => keyOf(entry.project, r.path) === want) ||
    (entry.branch ? rows.find((r) => r.project === entry.project && r.branch === entry.branch) : null);
  if (!row) {
    showBanner(gone);
    return false;
  }
  hotOpenPath(row);
  closeDeliverPop();
  document
    .querySelector(`tr.row[data-key="${CSS.escape(keyOf(entry.project, row.path))}"]`)
    ?.scrollIntoView({ block: "center" });
  showBanner(why || "the run that delivered this is no longer on the board — opened its worktree");
  return true;
}
