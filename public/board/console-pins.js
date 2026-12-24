// board/console-pins.js - the 400 ms pass that puts a pinned console back on its newest line when something moved
// it: the sweep, its grow test, and the two paint paths it takes. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane, and every card that touches the board serialises behind whichever
// card holds it; row 1361 is its split into modules, and this is its sixteenth cut. The seam is rank 10 of
// docs/reports/appjs-seams-2026-12-24.html's map of the remaining seams, "The console pin sweep", measured there as
// 30 lines at 9623-9652 with the verdict "CUTTABLE, the interval stays". Re-measured on this base it is
// public/app.js:8389-8418: 30 lines, 1 top-level name, and five of those lines a load-time interval that stays
// behind, so 25 lines move and the span's own size is unchanged.
//
// IT IS A MOVE, NOT A CONVERSION. No import, no export, no rename, no body rewritten, no line reordered. The 25
// moved lines are byte-identical to the base span, in the base's order, one contiguous run: the sweep's comment at
// public/app.js:8389 through its closing brace at 8413.
//
// WHAT IS HERE
//
//   the sweep    sweepConsolePins walks the placed consoles and re-pins only a box that grew since the last pass (a
//                box that did not cannot have left its reader behind), skips one held by the reader's own corner
//                gesture, and tells a console the reader took over the truth about its chip.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js. Nothing here runs at load: the one
// declaration only declares. The sweep reads placedNodes and stickSubConsole from public/board/console-rows.js,
// outDragging from public/board/console-grip-zoom.js, stickConsole from public/board/job-line.js, and paintAtEnd and
// paintToBottom from public/board/console-tools.js, every one of them inside the function, at call time, from a file
// the shell loads before this one.
//
// WHAT STAYED, AND WHY. The interval stays in app.js: setInterval(sweepConsolePins, 400); with its own four-line
// comment, byte-identical and at the same point in app.js's load it always ran, so the one timer the page keeps off
// its clock registers when it always did and reads the moved name by bare name. No listener and no constant stays:
// the sweep registers nothing and holds no constant.
// Whatever moved a pinned console off its newest line - a rebuild, the browser clamping a replaced node, a resize -
// is corrected here within a frame or two. Only pinned consoles are touched, so reading history is never interrupted.
// And only boxes that GREW since this pass last looked: one that did not cannot have left its reader behind, so a
// still page pays a comparison per box and no layout at all. The measured 60 calls and 44.7 ms a streaming window
// spent here were this pass measuring boxes that had not moved.
function sweepConsolePins() {
  for (const pre of placedNodes("pre.job-out")) {
    const grewSince = pre._sweepGrow !== pre._grow;
    pre._sweepGrow = pre._grow;
    if (grewSince) {
      // A console under the reader's own corner gesture is not re-pinned: the box belongs to the pointer for the
      // length of the drag, and a scroll that lands mid-gesture is one of the things that made the corner feel
      // unsteady.
      if (outDragging(pre)) continue;
      stickConsole(pre);
      // Stuck to the tail by the page itself, so the chip is off: said, not measured (see paintAtEnd).
      paintAtEnd(pre);
      continue;
    }
    // The one case the paint path cannot answer: a console the reader took over. Its chip is told the truth here -
    // at most twice a second, and only while somebody is actually reading back through a streaming turn.
    if (pre._chipDirty) paintToBottom(pre);
  }
  for (const box of placedNodes(".sub-console")) stickSubConsole(box);
}
