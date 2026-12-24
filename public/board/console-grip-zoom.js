// board/console-grip-zoom.js - the console's corner grip wired to the page, and the card's own wheel zoom: the
// four predicates the page's writers ask by bare name, the install() that hands the gesture its recorders, and the
// ctrl+wheel step that resizes one card's console. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane of 10,932 lines, and every card that touches the board serialises
// behind whichever card holds it; row 1361 is its split into modules, and this is its thirteenth cut.
// docs/reports/appjs-seams-2026-12-24.html measures the band as rank 11, "The console grip and card zoom", 88 lines
// at 6628-6715 when the file was 13,435 lines. This file is that band less the two listener registrations that stay
// behind, re-measured on base 28926595 at public/app.js:5419-5506: 88 lines, 10 top-level names, 14 lines staying.
//
// IT IS A MOVE, NOT A CONVERSION. No import, no export, no rename, no body rewritten, no line reordered. The 74 moved
// lines are byte-identical to the base span, in the base's order: the card's zoom, 5419-5460, and the grip's install
// with the four predicates, 5475-5506. The two listener registrations that ran in app.js at load stayed there, and
// nothing in this file registers a listener: the one call that runs at load is that install(), which stores
// the hooks it is handed and calls none of them.
//
// WHAT IS HERE
//
//   the card's zoom   zoomConsole moves one card's console by half-pixel steps inside CONSOLE_ZOOM_MIN and
//                     CONSOLE_ZOOM_MAX, writing the same --term-size variable Settings' Console size sets on the
//                     root, so a card zoom is an override of that one baseline and no second knob can drift out of
//                     step with it. cardConsoleSize reads the size in force off the card, and onConsoleWheel is the
//                     ctrl+wheel handler the registration in app.js hands the window.
//   the grip's wiring const consoleGrip holds the one install() call, which hands that module the page's own
//                     writers and recorders: setOutHeight and clearOutHeight, outFloor, rememberOutHeight,
//                     noteCardBodyScroll, setScroll, and renderAll as the release's flush.
//   the predicates    outDragging, outGripHoldsCard, outGripLive and outGripDefer are the four questions the rest of
//                     the page asks by bare name: public/board/console-rows.js, row-order.js, job-line.js, turns.js,
//                     assistant.js, render-jobs.js and board/conversation.js all hold a paint off a console under
//                     the hand through them.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, and it may not move after it: the
// registration at app.js:5461 reads onConsoleWheel by bare name at that file's own load, so a tag after app.js would
// leave the const in its temporal dead zone. Every other name here is read at call time: `state` (whose consoleZoom
// map holds the one size per thread) and renderAll and rememberOutHeight from app.js, the hooks' own writers from
// /board/job-line.js and /board/console-rows.js, which the shell loads long before this file, and wtConsoleGrip from
// /core/console-grip.js at index.html:1883.
//
// WHAT STAYED IN app.js, AND WHY. The two listener registrations - the window's ctrl+wheel handler and the Safari
// gesture loop that stops a trackpad pinch zooming the page - run when their script runs, so they are the calls into
// this module rather than part of it. They keep their bytes, their names and their order in app.js, under a banner
// that says what stayed and why.

// Ctrl+wheel over a card's console text resizes it, the way a terminal does, instead of zooming the page. ONE size
// drives all of it — the agent's own words, a tool's output and its reasoning — so this writes the console's single
// variable (`--term-size`) on the card, which is the same variable Settings' Console size sets on the root: a zoom is
// a per-card override of that one baseline, and no second knob can drift out of step with it. Scoped to the card, so
// one long transcript can be shrunk without touching the rest of the board. Steps of half a pixel, clamped to what a
// monospace face still reads at; the page zoom is only suppressed while the pointer is over console text.
const CONSOLE_ZOOM_MIN = 7;
const CONSOLE_ZOOM_MAX = 24;

// The size in force on this card, read from the one variable rather than from whichever element the wheel was over.
function cardConsoleSize(card) {
  const css = parseFloat(getComputedStyle(card).getPropertyValue("--term-size"));
  return Number.isFinite(css) ? css : 11.5;
}

function zoomConsole(zone, step) {
  const card = zone.closest(".job");
  const thread = card && card.dataset.thread;
  if (!thread) return;
  const base = Number(state.consoleZoom.get(thread)) || cardConsoleSize(card);
  // Half-pixel steps: the console's default size is 11.5px, and rounding to whole pixels made the first tick
  // jump 1.5px while every tick after it moved 1.
  const next = Math.min(CONSOLE_ZOOM_MAX, Math.max(CONSOLE_ZOOM_MIN, Math.round((base + step) * 2) / 2));
  state.consoleZoom.set(thread, next);
  card.style.setProperty("--term-size", `${next}px`);
}

// Ctrl+wheel over a console must not ALSO zoom the window. Cancel it at the earliest point in the event's path
// (capture on window) and stop it there, so neither the page's own listeners nor anything above them sees a
// cancellable wheel: a passive listener anywhere in the path - the panel has one on document for pendingFocus -
// can otherwise leave the browser free to run its zoom gesture.
// The zones are one selector's worth: `.job-out` holds the agent's words, a tool's output and its reasoning.
// Any of them sizes the whole card, the same single step.
const onConsoleWheel = (e) => {
  if (!e.ctrlKey) return;
  const target = e.target && e.target.closest ? e.target : null;
  const zone = target ? target.closest(".job-out") : null;
  if (!zone) return;
  if (e.cancelable) e.preventDefault();
  e.stopPropagation();
  zoomConsole(zone, e.deltaY < 0 ? 1 : -1);
};

// The console's corner grip now lives in public/core/console-grip.js: the press, the move, the release, the step and
// the ONE limit, and the one band that answers the floor and the room in layout px from the pane's own bottom and the
// viewport's. This file keeps the wiring - the page's writers and recorders the gesture calls, and the four predicates
// the rest of the page asks by name - so a console rewrite still cannot invent a second geometry.
const consoleGrip = wtConsoleGrip.install({
  setHeight: (out, px) => setOutHeight(out, px),
  clearHeight: (out) => clearOutHeight(out),
  floor: (cs) => outFloor(cs),
  remember: (id, h) => rememberOutHeight(id, h),
  noteScroll: (body, tailPx) => noteCardBodyScroll(body, tailPx),
  setScroll: (el, top) => setScroll(el, top),
  flush: () => renderAll(),
});

// The names the page's writers and rebuild paths ask by bare name (public/board/console.js consoleHeld,
// public/render-jobs.js, public/assistant.js, public/render-projects.js). One question, answered by the gesture itself.
function outDragging(out) {
  return consoleGrip.holds(out);
}

function outGripHoldsCard(el) {
  return consoleGrip.holdsCard(el);
}

function outGripLive() {
  return consoleGrip.live();
}

function outGripDefer(flush) {
  consoleGrip.defer(flush);
}
