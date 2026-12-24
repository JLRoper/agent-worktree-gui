// board/visibility.js - the reporter that tells the server which projects are on screen: the half-screen margin,
// the five bindings that decide when a sample is sent, the list of projects in view, the poster, and the start that
// registers the reporter's two window listeners and its two tasks on the page's one clock. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane, and every card that touches the board serialises behind whichever
// card holds it; row 1361 is its split into modules, and this is its fourteenth cut.
// docs/reports/appjs-seams-2026-12-24.html measures the band as rank 9, "The visibility reporter", 56 lines at
// 13256-13311 when the file was 13,435 lines, with the verdict "CUTTABLE, one call stays". This file is that band
// less the one load-time call that stayed behind, re-measured on this base at public/app.js:10709-10764: 56 lines,
// 8 top-level names, one load-time statement, of which 53 lines move and 3 stay.
//
// IT IS A MOVE, NOT A CONVERSION. No import, no export, no rename, no body rewritten, no line reordered. The 53
// moved lines are byte-identical to the base span, in the base's order, one contiguous run: the banner comment at
// 10709 through startVisibilityReporting's closing brace at 10761.
//
// WHAT IS HERE
//
//   the margin     VISIBLE_MARGIN is half a screen: a project above or below the viewport by less than that counts
//                  as in view, so scrolling to it finds it already read instead of blank for a second.
//   the bindings   visibleSentAt is when the last report went out, visibleKey the last list actually sent,
//                  visibleSampleKey the last list merely sampled, and visibleTimer the settling sample's timer. A
//                  list that comes up the same twice in a row is sent, because a sample taken mid-repaint reads a
//                  half-collapsed board and is not the truth.
//   the list       visibleProjects reads the projects sections in view, by the margin above.
//   the poster     reportVisibility posts /api/visible with the list when it has changed and 15 s have passed, or
//                  when it is forced; the server believes a report for 45 s, so a closed tab stops pinning the
//                  fleet to nothing.
//   the start      startVisibilityReporting registers the scroll and resize listeners that nudge a settling sample,
//                  and the two clock tasks (a 3 s sample and a 5 s heartbeat) on public/core/panel-clock.js.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, and every name it reads from outside is
// read at call time, never at load: `state` (whose settings.scanMode says whether the page is in on-screen mode),
// apiFetch from /core/transport.js, and wtClock from /core/panel-clock.js, both of which the shell loads long
// before this file. The one call that runs at load, startVisibilityReporting();, stayed in app.js at the point in
// that file's load it always ran, so the two clock tasks keep their order among the page's own and nothing runs
// earlier or later than it did. The two window listeners are inside startVisibilityReporting() and travel with it:
// they are registered by that call, at the call's own moment.
// ---- what the page can see ---------------------------------------------------------------------------------
// In "on screen" mode the scheduler re-reads only the projects in view. Half a screen above and below counts too,
// so scrolling to the next project finds it already read instead of blank for a second. The report is a heartbeat:
// the server believes it for 45s, so a closed tab stops pinning the fleet to nothing.
const VISIBLE_MARGIN = 0.5;
let visibleSentAt = 0;
// The last list actually sent, and the last one merely sampled. A sample taken while the board is being rebuilt is
// not the truth: collapsed sections are ~60px tall, so a mid-repaint reading says half the fleet is on screen. Only
// a list that comes up the same twice in a row is sent.
let visibleKey = "";
let visibleSampleKey = "";
let visibleTimer = 0;

function visibleProjects() {
  const margin = window.innerHeight * VISIBLE_MARGIN;
  const names = [];
  for (const sec of document.querySelectorAll("#projects section.project[data-project]")) {
    const r = sec.getBoundingClientRect();
    if (r.height < 1) continue;
    if (r.bottom >= -margin && r.top <= window.innerHeight + margin) names.push(sec.dataset.project);
  }
  return names;
}

function reportVisibility({ force = false } = {}) {
  if (state.settings?.scanMode !== "visible") return;
  const names = visibleProjects();
  const key = names.join("|");
  const stable = key === visibleSampleKey;
  visibleSampleKey = key;
  if (!stable && !force) return; // still settling: the next sample decides
  const now = Date.now();
  if (!force && key === visibleKey && now - visibleSentAt < 15000) return;
  visibleKey = key;
  visibleSentAt = now;
  apiFetch("/api/visible", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projects: names }) }, { timeoutMs: 5000 }).catch(() => {
    /* a missed heartbeat only means the server falls back to reading everything for a while */
  });
}

function startVisibilityReporting() {
  const nudge = () => {
    clearTimeout(visibleTimer);
    // Two samples a beat apart: the first may catch a repaint, the second decides.
    visibleTimer = setTimeout(() => reportVisibility(), 260);
  };
  window.addEventListener("scroll", () => { visibleKey = ""; nudge(); }, { passive: true });
  window.addEventListener("resize", () => { visibleKey = ""; nudge(); });
  // Sampled often, sent rarely: a stable list is posted when it changes and as a 15s heartbeat (the server believes
  // a report for 45s, so a closed tab stops pinning the fleet after a few missed beats).
  wtClock.add("visible-sample", 3000, () => reportVisibility());
  wtClock.add("visible-heartbeat", 5000, () => reportVisibility({ force: Date.now() - visibleSentAt > 15000 }));
}
