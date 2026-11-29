// The panel's one event loop serves both the scheduler's scans and the page's requests. This module is the signal
// that says whether a request is on the loop right now, so background scan work can stand aside for it.
//
// Measured 2026-11-29T00:15Z on the live panel: applying scan results ran to completion on the single loop (1.8-2.8 s
// stalls while the activity breadcrumb read "idle"), and an interactive request that arrived in that window waited
// 1.2-1.9 s (5-7 s for writes). A periodic scan deferred by one tick costs nothing (the cadences are 30-600 s); a
// request deferred by one batch is the freeze the reader sees.
//
// `now` is injectable so a test can drive the clock without waiting on wall time.
export function createInteractiveTraffic({ now = () => Date.now() } = {}) {
  let inFlight = 0;
  let lastFinishedAt = 0;

  return {
    markRequestStart() {
      inFlight += 1;
    },

    // `lastFinishedAt` is stamped even when the count was already zero: a finish that arrives after a stray close is
    // still the moment the loop last answered the page, and the quiet window is measured from it.
    markRequestEnd() {
      if (inFlight > 0) inFlight -= 1;
      lastFinishedAt = now();
    },

    snapshot() {
      return {
        inFlight,
        // null means "no request has finished in this process yet", which is quiet, not Infinity-since-epoch.
        lastFinishedAgoMs: lastFinishedAt ? Math.max(0, now() - lastFinishedAt) : null,
      };
    },

    hasPending() {
      return inFlight > 0;
    },

    quietFor(ms) {
      if (inFlight > 0) return false;
      if (!lastFinishedAt) return true;
      return now() - lastFinishedAt >= Math.max(0, Number(ms) || 0);
    },
  };
}

// The one rule both the server's instrumentation and its tests read: every API request counts except the stream,
// which never finishes, and nothing outside /api/ counts (a static asset is not the reader waiting on the board).
// The page's diagnostic flush is excluded as well: a log POST must never stand a scan down, or the recorder would
// slow the panel it is reporting on.
export const countsAsInteractive = (route) =>
  typeof route === "string" && route.startsWith("/api/") && route !== "/api/stream" && route !== "/api/client-log";

// The window an apply batch gets before it must hand the loop a turn. The same 8 ms slice lib/json-chunks.js uses:
// small enough that a request arriving mid-batch waits one slice, large enough that a quiet loop pays almost nothing.
export const APPLY_SLICE_BUDGET_MS = 8;

// The apply-loop idiom (the shape of lib/json-chunks.js): apply ONE item, then give the poll phase a turn when a
// request is waiting or when the batch has held the loop for a slice. The final item never waits: there is nothing
// after it to interleave with. `yieldTo` is injectable so a test can watch the interleaving without a real timer.
export async function applyInSlices(
  items,
  apply,
  { traffic = null, budgetMs = APPLY_SLICE_BUDGET_MS, now = () => Date.now(), yieldTo = null } = {},
) {
  const list = Array.from(items || []);
  const pause = () => new Promise((resolve) => (yieldTo ? yieldTo(resolve) : setImmediate(resolve)));
  let sliceAt = now();
  for (let i = 0; i < list.length; i += 1) {
    await apply(list[i], i);
    if (i === list.length - 1) break;
    if (traffic?.hasPending?.() || now() - sliceAt >= budgetMs) {
      await pause();
      sliceAt = now();
    }
  }
}

// The process's signal. server.js marks it at the request instrumentation; the scheduler reads it through its
// injected `traffic` option (defaulting to this instance).
export const interactiveTraffic = createInteractiveTraffic();
