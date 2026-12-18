// deliverables.js - the deliverables list's ENTRY POINT, cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js held 22,000 lines and a third of the board's work landed in it, so one file
// was one lane. This is step 3 of the order of work in docs/reports/module-map-2026-11-07.html ("charts.js and
// deliverables.js out of app.js. Self-contained, low risk, and they prove the re-export pattern twice"), moved
// line for line: not one body was rewritten and not one call site was touched. The report's row for this file is
// "the 27 deliver* functions and their UI", and this is that row: the header button's popover, its text filter and
// kind chips, the store read, the seen watermark, and the two openers (a row's own URL, or POST
// /api/deliverables/open for a file the browser cannot render).
//
// BOTH CUTS HAVE LANDED, and this file is the entry point they leave behind. docs/reports/module-separation-2026-11-28.html
// splits the file twice, and neither cut rewrote a body or touched a call site:
//
//   row 521  the popup's place and size and its two gestures -> public/board/deliver-frame.js. The record of that
//            surface, and the 23 names it holds, is the block below "the deliver frame is cut out".
//   row 643  the badge, the watermark, the popover's open and close, the poll, the list and its paint, the keydown
//            and the openers -> public/board/deliver-rows.js. The record of that surface, and the 28 names it
//            holds, is the block below "the deliver rows are cut out".
//
// WHAT IS STILL HERE
//
//   the state            DELIVER_DEFAULT_CAP and deliver: the page's own list state, read by both cuts by bare
//                        name. It stays here because it is the entry point's, not a panel's.
//   the popover          deliverPopEl, deliverKindChipsHtml, deliverTabStops, toggleDeliverKind, paintDeliverKinds:
//                        one panel built once and reused, with one chip per kind, its press handlers and its Tab
//                        walk built with it.
//   the records          the two blocks that name every moved declaration and say where it went. A classic script
//                        has no export statement, so a record plus the page's global scope is what a re-export is.
//
// WHAT STAYS IN public/app.js, and why: the wiring that has to run at app.js's own load, after `state` exists -
// the button's press and its `data-wired` mark, the first quiet read that paints the badge, the retry hookup for
// the stream, the interval, and the mousedown/keydown/resize listeners that close or place the popover. Those are
// callers, and they reach these functions by bare name exactly as they did before the move.
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   deliver,                  the list's store read, the seen watermark, and the agent a row's other control
//   state, conversations,     opens
//   renderConversation, renderJobs, assistantSessionFor, hotRowFor, hotOpenPath, flashHotCard,
//   scrollCardUnderBar, showBanner, toggleProject, textEntryFocused
//   $, esc, keyOf, tailPath,  the markup, the paths and the ages (core/dom-format.js)
//   fmtAgo
//   apiFetch                  GET /api/deliverables and POST /api/deliverables/open (core/transport.js)
//   wtTurnFold                the opener's turn lookup (core/turn-fold.js)
//   window.wtDeliverKinds     the kinds, their glyphs and the two pure narrowings (core/deliver-kinds.js)
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level
// `function` here is a window property and a top-level `let` a binding every other script reads by bare name.
// This file DECLARES ONLY - nothing in it reads an app.js binding while it loads, so sitting before app.js costs
// nothing and cannot land in a temporal dead zone. The two cuts are one file each over:
// public/board/deliver-frame.js loads before this file and public/board/deliver-rows.js loads after it, so the
// frame's names are page globals before this file declares the record of them and the rows' names are page globals
// before app.js calls them. public/app.js re-exports every name in all three files on window.WMApp.deliverables.

// ---- deliverables: one button, one list, everything an agent handed back -------------------------
// A worker hands something back with one line in its FINAL message — `DELIVER <kind> <target> | <title>` — and
// the panel reads it at settle (lib/deliverables.js), validates that the target is openable NOW, and keeps one row
// per target. This is the reader's way in: one header button beside HUMAN, and one popover listing every
// deliverable this panel has recorded, newest first, each row carrying its age. The plan is
// docs/plan/deliverables-handback.md and its five DECIDED choices are what this block implements: the word
// DELIVERABLES; one row updated in place (so the page paints the store, never a second row); a malformed line said
// on the card only (so nothing here invents a row); an image as a glyph plus the OS viewer, with NO new route (Q4);
// and the paragraph on every tree turn (the backend's half).
//
// ONE OPEN CONTROL PER ROW, and one decision behind it. The store's list carries the URL a tab can open (`href`,
// decided by the server: a link's own URL, or a file under the panel's served root). A row that has one opens THAT,
// synchronously in the click, in the reader's own browser — no fetch of the URL on the reader's behalf and no
// browser launched on this machine. A row with no URL is a file the browser cannot render: it goes through
// POST /api/deliverables/open {seq}, the route that has always handed a file to the OS default handler. The page
// still never sends a path back — only a seq — so a stray string cannot launch an arbitrary file.
//
// A REFUSAL IS SAID ON THE CARD. Missing, a directory, or outside the repo comes back from that route as the
// sentence the reader sees under the row; the click never opens a blank tab and never hides the reason in a banner.
// AN ANSWER IS SAID ON THE CARD TOO. The one 200 the page used to swallow is the handler's: the route answers from
// the spawn (a detached child reports nothing), so the row says what was handed over and to WHICH browser -
// `opened report.html with msedge.exe - the registered default browser (MSEdgeHTM)` - names the fallback when one
// fired, and says in the same line that the panel cannot see whether a window appeared. That is the whole of what
// the spawn proves; a sentence about the window itself would claim the one fact the route cannot report. A reader
// who saw nothing for it read the silence as "the control does not respond at all".
// The title is the row's name now, not a second opener; the row's other control points at the AGENT that delivered
// it, so a mis-click in a 200-row list opens a console (cheap, reversible) rather than a window (not).
//
// WHAT THIS REACHES OUT FOR, by name at call time (all page globals): $, esc, tailPath, keyOf, fmtAgo
// (core/dom-format.js), apiFetch (core/transport.js), wtTurnFold (core/turn-fold.js), state, conversations,
// renderConversation, renderJobs, assistantSessionFor, hotRowFor, hotOpenPath, flashHotCard, scrollCardUnderBar,
// showBanner, toggleProject and textEntryFocused (this file).

const DELIVER_DEFAULT_CAP = 200;
const deliver = {
  el: null,        // the popover, built once and reused; the board repaint never owns it
  open: false,
  loading: false,
  error: "",
  entries: [],     // the store's order — newest first — untouched by this file
  cap: DELIVER_DEFAULT_CAP,
  kept: 0,
  filter: "",
  // The kinds the reader switched OFF with the header's chips. Default empty is ALL ON, and this is page state, not
  // list state: paintDeliverRows re-reads it on every repaint (the list re-renders on each deliverable frame) and
  // never writes it, which is what keeps a switched-off kind switched off through a repaint. It narrows the VIEW
  // only — the store's rows stay where they are and come back the moment the chip is pressed again.
  kindsOff: [],
  active: 0,       // index into the FILTERED rows, which is what the combobox drives
  agesTimer: null,
  why: {},         // seq → the refusal the click was given, said under that row and nowhere else
  opened: {},      // seq → { name, opener }: what a 200 handler handed to the OS, said under its row
  seenSeq: 0,      // the store's watermark as this page knows it — it only ever moves forward here
  serverSeen: 0,   // the last watermark the STORE reported, so a failed POST can put the count back honestly
  seenPosted: 0,   // the highest seq this page has recorded; a second open with nothing new posts nothing
  unseen: 0,       // rows above seenSeq — the number on the badge, never "everything ever delivered"
};

// The popover, built once. A fixed panel under the button, in the shape `.artifacts-pop` already uses — the
// panel's own idiom for a list that hangs off a control.
function deliverPopEl() {
  if (deliver.el && deliver.el.isConnected) return deliver.el;
  const pop = document.createElement("div");
  pop.id = "deliver-pop";
  pop.className = "deliver-pop";
  pop.hidden = true;
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "every deliverable produced on this panel, newest first");
  pop.innerHTML = `
    <div class="dl-head">
      <span class="dl-count" id="dl-count">deliverables — newest first</span>
      <input id="dl-filter" class="dl-filter" type="search" autocomplete="off" spellcheck="false" placeholder="filter… - a space means AND, * is any run" title="a case-insensitive filter over each row's title, target, agent and project: a space means every word has to be there, in any order, and * spans any run of characters" role="combobox" aria-label="filter deliverables" aria-autocomplete="list" aria-controls="dl-list" aria-expanded="true" />
      <div class="dl-kinds" id="dl-kinds" role="group" aria-label="which kinds to show" hidden>${deliverKindChipsHtml()}</div>
      <button id="dl-close" type="button" class="dl-close" title="close (Esc)">✕</button>
    </div>
    <div class="dl-body" id="dl-list" role="listbox" aria-label="deliverables"></div>
    <div class="dl-foot" id="dl-foot" hidden></div>
    <div class="dl-resize" id="dl-resize" title="resize the list" aria-hidden="true"></div>
  `;
  document.body.append(pop);
  deliver.el = pop;

  // The HEAD is the drag handle and the CORNER resizes. Both gestures are captured on the popup and moved/ended on
  // the window, so a fast drag that leaves the panel still tracks, and neither changes what a click means: the
  // popup's own click handler below is untouched, and a press that moves is prevented from starting a selection.
  pop.addEventListener("pointerdown", (e) => {
    if (e.target.closest?.("#dl-resize")) return deliverGestureStart(e, "resize");
    const head = e.target.closest?.(".dl-head");
    if (!head || e.target.closest?.("input, button, select, textarea, label, a")) return;
    deliverGestureStart(e, "drag");
  });
  window.addEventListener("pointermove", deliverGestureMove);
  window.addEventListener("pointerup", deliverGestureEnd);
  window.addEventListener("pointercancel", deliverGestureEnd);

  pop.addEventListener("click", (e) => {
    const t = e.target;
    if (t.closest?.("[data-dl-retry]")) return void deliverFetch();
    if (t.closest?.("#dl-close")) return closeDeliverPop({ focus: true });
    // A kind chip narrows the view and nothing else: no route, no store write, no row touched. Pressing it again
    // puts the kind back. It is a real button, so Space and Enter do exactly what the mouse does.
    const chip = t.closest?.("[data-dl-kind]");
    if (chip) return void toggleDeliverKind(chip.dataset.dlKind);
    // The row's ONE opener, and it never falls through to the row's agent: a press on Open opens the deliverable,
    // whatever the row click means.
    const openControl = t.closest?.("[data-dl-open]");
    if (openControl) {
      e.stopPropagation();
      return void deliverOpenTarget(Number(openControl.dataset.dlOpen));
    }
    const openAgent = t.closest?.("[data-dl-agent]");
    if (openAgent) return void deliverOpenAgent(Number(openAgent.dataset.dlAgent));
    // The purple clarify marker: the row was presented on a question, so this press opens the CARD, not the file - and
    // it never falls through to the row's agent either.
    const openClarify = t.closest?.("[data-dl-clarify]");
    if (openClarify) {
      e.stopPropagation();
      return void deliverOpenClarify(Number(openClarify.dataset.dlClarify));
    }
    const row = t.closest?.(".dl-row");
    if (row) return void deliverOpenAgent(Number(row.dataset.seq));
  });

  const filter = pop.querySelector("#dl-filter");
  filter.addEventListener("input", (e) => {
    deliver.filter = e.target.value;
    deliver.active = 0;
    paintDeliverRows();
  });
  filter.addEventListener("keydown", deliverKeydown);
  // Tab is the way OUT of the popover, but it is also the way ACROSS its header: the chips are real buttons and a
  // control a keyboard cannot reach is not a control. So Tab walks the header's own stops (filter → chips → close)
  // and closes the popover only when it would leave from either edge; from a row's own control the browser keeps
  // Tab, and nothing here traps focus.
  pop.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const stops = deliverTabStops();
    const at = stops.indexOf(document.activeElement);
    if (at < 0) return;
    const edge = e.shiftKey ? at === 0 : at === stops.length - 1;
    if (edge) closeDeliverPop({ focus: true });
  });
  return pop;
}

// One chip per kind, in DELIVER_KINDS order, each a real button with aria-pressed. The chips are built ONCE with the
// popover and only ever have their attributes and `hidden` repainted, so a press survives every list repaint — and
// focus never leaves the chip the reader just pressed.
function deliverKindChipsHtml() {
  const K = window.wtDeliverKinds;
  return K.KINDS.map(
    (kind) => `<button type="button" class="dl-kind" data-dl-kind="${esc(kind)}" aria-pressed="true" aria-label="${esc(kind)}" hidden title="${esc(K.chipTitle(kind, []))}"><span class="dl-kind-glyph" aria-hidden="true">${K.GLYPH[kind]}</span></button>`,
  ).join("");
}

// The header's tab order: the search box, the chips that are actually on screen, then close. A hidden chip is not a
// stop (a display:none button cannot take focus), which is why the dead ones are filtered out here rather than
// relied on to be skipped.
function deliverTabStops() {
  const pop = deliver.el;
  if (!pop) return [];
  return [pop.querySelector("#dl-filter"), ...pop.querySelectorAll("[data-dl-kind]"), pop.querySelector("#dl-close")].filter(
    (el) => el && !el.hidden,
  );
}

// A chip press: flip that kind in the page's own off-list, then repaint. `kindsOff` is assigned ONCE here and read by
// the paint, so the state is the input to every repaint instead of a thing the repaint rebuilds.
function toggleDeliverKind(kind) {
  if (!kind) return;
  const off = new Set(deliver.kindsOff);
  if (off.has(kind)) off.delete(kind);
  else off.add(kind);
  // Canonical order, so a repaint and a reopened popover read the same list.
  deliver.kindsOff = window.wtDeliverKinds.KINDS.filter((k) => off.has(k));
  deliver.active = 0;
  paintDeliverRows();
  // The chip the reader pressed keeps the focus through the repaint (nothing re-creates it).
  deliver.el?.querySelector(`[data-dl-kind="${CSS.escape(kind)}"]`)?.focus({ preventScroll: true });
}

// Which chips are on screen, and which way each is pressed. A kind with no row in this popup has no chip — hidden,
// never greyed — and the group itself is hidden when not one kind has a row (an empty store), so the header does not
// carry an empty control.
function paintDeliverKinds(present) {
  const pop = deliver.el;
  if (!pop) return;
  const K = window.wtDeliverKinds;
  const group = pop.querySelector("#dl-kinds");
  const shown = K.KINDS.filter((kind) => present.includes(kind));
  if (group) group.hidden = shown.length === 0;
  for (const chip of pop.querySelectorAll("[data-dl-kind]")) {
    const kind = chip.dataset.dlKind;
    const on = shown.includes(kind);
    const off = K.isOff(kind, deliver.kindsOff);
    chip.hidden = !on;
    chip.setAttribute("aria-pressed", off ? "false" : "true");
    chip.classList.toggle("is-off", off);
    chip.title = K.chipTitle(kind, deliver.kindsOff);
  }
}

// ---- the deliver frame is cut out: the record of this surface --------------------------------
// Row 521 moved the popup's place on the page and its two gestures out of this file into
// public/board/deliver-frame.js, which public/index.html loads before this file and before app.js. The block was
// moved line for line (lines 246-460 of f22b1c78:public/deliverables.js, byte for byte): not one body was
// rewritten and not one call site was touched. The badge, the rows, the keydown and the openers stayed here
// until row 643 took them to public/board/deliver-rows.js, which is the second cut the report proposes for this file.
//
// These names are declared in public/board/deliver-frame.js now, and this file declares none of them twice:
//
//   DL_MARGIN, DL_GAP, DL_MIN_W, DL_MIN_H, DL_MAX_W, DL_MAX_H, DL_SLOP, DL_RECT_KEY, deliverGeo,
//   deliverZoom, deliverSpace, clampDeliverRect, paintDeliverRect, clearDeliverRect, deliverStoredRect,
//   deliverRemember, deliverForget, deliverStoredFits, deliverRestore, deliverPosition,
//   deliverGestureStart, deliverGestureMove, deliverGestureEnd
//
// THIS RECORD IS THE RE-EXPORT. A classic script has no export statement: a top-level function over there is the
// same window property it was here, and a top-level const the same binding every later script reads by bare name.
// The page's global scope is where these names live, and this file is the one that says where they went.
// public/app.js:59-72 lists these twenty-three among the 48 on window.WMApp.deliverables, by the same names,
// exactly as before.

// ---- the deliver rows are cut out: the record of this surface --------------------------------
// Row 643 moved the rest of the list out of this file into public/board/deliver-rows.js, which public/index.html
// loads after this file and before app.js. The block was moved line for line (lines 269-868 of
// 36556530:public/deliverables.js, 600 lines, byte for byte): not one body was rewritten and not one call site was
// touched. This is the second and last cut the report proposes for this file, after the frame in row 521; what
// remains here is the payload the two cuts were cut around - the state, the popover built once and the chips.
//
// These names are declared in public/board/deliver-rows.js now, and this file declares none of them twice:
//
//   the badge        deliverUnseenCount, paintDeliverBadge, deliverMarkSeen
//   the doors        openDeliverPop, closeDeliverPop, toggleDeliverPop
//   the poll         DELIVER_POLL_MS, deliverPollTick, deliverHookStream
//   the list         deliverList, deliverFetch, paintDeliverRows, deliverRowHtml, deliverLinkLabel,
//                    deliverDayLabel, deliverMarkActive, paintDeliverAges
//   the keydown      deliverKeydown
//   the openers      deliverOpenTarget, deliverOpenOnServer, deliverTargetName, deliverAgeText, deliverViaText,
//                    sayDeliverOpened, sayDeliverWhy, clearDeliverWhy, deliverOpenAgent, deliverOpenWorktree
//
// THIS RECORD IS THE RE-EXPORT. A classic script has no export statement: a top-level function over there is the
// same window property it was here, and a top-level const the same binding every later script reads by bare name.
// The page's global scope is where these names live, and this file is the one that says where they went.
// public/app.js:59-72 lists all 48 on window.WMApp.deliverables, by the same names, exactly as before. This file
// keeps seven of them (DELIVER_DEFAULT_CAP, deliver and the five popover and chip names above), the frame record
// keeps its twenty-three, and the twenty-eight listed here are the rows'.
// ---- end deliverables
