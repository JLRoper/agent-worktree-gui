// THE BOOT'S NUMBERS, FOR THE PANEL RATHER THAN THE LOG.
//
// WHY. The boot pass has reported its own weight since 2026-11-13, but only as the `boot timing:` line in
// `server.out.log` (lib/scheduler-lifecycle.js) and the raw report on /api/stats. A reader asking "why is this slow"
// had to find the log on the host and read a line; the panel they were looking at could not answer. Queue row 1246
// asks for the numbers on /api/build, which the page already polls, so this module is the one place that shapes them:
// a `bootMs`, the per-phase split, and how many times the pass handed the loop back.
//
// It reads whatever the scheduler kept (the report object itself), never a re-measurement: /api/build must answer
// with the boot that HAPPENED, not with a probe of its own.

import { BOOT_SLICE_MS, BOOT_STALL_LIMIT_MS } from "./boot-budget.js";

// The phases fullPassProject accumulates, in the order the pass walks them. `remoteMs` is the report's own
// `remoteAnswerMs` (the answers the boot started and did not wait for, summed), not a per-project field.
export const BOOT_PHASE_KEYS = ["metaMs", "reconcileMs", "boardMs", "remoteMs", "rowsMs"];

export function bootTimingOf(source) {
  const boot = source?.bootTiming || source?.stats?.lastBoot || (source && source.totalMs != null ? source : null);
  if (!boot) {
    return {
      at: null,
      bootMs: null,
      projects: 0,
      trees: 0,
      rowsScanned: 0,
      rowsDeferred: 0,
      recentRead: 0,
      remoteAnswers: 0,
      remotePending: 0,
      slices: null,
      phases: Object.fromEntries(BOOT_PHASE_KEYS.map((key) => [key, 0])),
      slowest: [],
      sliceMs: BOOT_SLICE_MS,
      stallLimitMs: BOOT_STALL_LIMIT_MS,
    };
  }
  const ms = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    at: boot.at || null,
    bootMs: Number.isFinite(Number(boot.totalMs)) ? Number(boot.totalMs) : null,
    projects: ms(boot.projects),
    trees: ms(boot.trees),
    rowsScanned: ms(boot.rowsScanned),
    rowsDeferred: ms(boot.rowsDeferred),
    recentRead: ms(boot.recentRead),
    remoteAnswers: ms(boot.remoteAnswers),
    // Projects whose rows were drawn at boot while their remote answer was still out (queue row 1283): the board is
    // complete, and this is how many branch cells are waiting rather than wrong.
    remotePending: ms(boot.remotePending),
    // How many times the pass gave the loop back (lib/boot-budget.js). A boot with a long bootMs and a handful of
    // slices held the loop; the same bootMs with hundreds of slices shared it.
    slices: Number.isFinite(Number(boot.slices)) ? Number(boot.slices) : null,
    phases: {
      metaMs: ms(boot.metaMs),
      reconcileMs: ms(boot.reconcileMs),
      boardMs: ms(boot.boardMs),
      remoteMs: ms(boot.remoteAnswerMs ?? boot.remoteMs),
      rowsMs: ms(boot.rowsMs),
    },
    // The heaviest projects the pass walked, by its own per-project split, with the wait each lane spent NAMED (queue
    // row 1283): `parkedMs` is the time between its phases (the turns of the loop it awaited), and `remote` is the
    // read it made - command, host, timeout, how it ended - or null when it made none. Capped: /api/build is polled.
    slowest: (Array.isArray(boot.perProject) ? boot.perProject : []).slice(0, 8).map((p) => ({
      name: p.name,
      ms: ms(p.ms),
      phases: { metaMs: ms(p.metaMs), reconcileMs: ms(p.reconcileMs), remoteMs: ms(p.remoteMs), rowsMs: ms(p.rowsMs) },
      parkedMs: ms(p.parkedMs),
      remote: p.remoteState
        ? {
            state: String(p.remoteState),
            command: String(p.remoteCommand || ""),
            host: String(p.remoteHost || ""),
            timeoutMs: ms(p.remoteTimeoutMs),
            ms: ms(p.remoteWaitMs),
            why: String(p.remoteWhy || ""),
          }
        : null,
      remotePending: ms(p.remotePending),
      trees: ms(p.trees),
      rows: ms(p.rows),
    })),
    sliceMs: BOOT_SLICE_MS,
    stallLimitMs: BOOT_STALL_LIMIT_MS,
  };
}
