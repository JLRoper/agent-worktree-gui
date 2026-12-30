// A RUN THAT STOPPED AT ITS TOOL-CALL CAP: the one reading of the count, and the words a row and a brief say it
// with (queue row 1625).
//
// The cap itself is not a defect and is not moved here: a turn may make 200 tool calls, and at 200 the gateway ends it
// cleanly - exit 0, status done, no error - because nothing went wrong, the budget simply ran out. What was missing is
// what the panel said afterwards. The run's work stays in its tree (dirty files, or a commit if a late steer got one
// in), its TODO list keeps the items it never reached, and the card read STALE: the same word it uses for a run whose
// thread died, with the same Requeue repair, which starts NOTHING and tells nobody the work was half done.
//
// So the cap gets its own fact, recorded at the settle and read by the queue:
//
//   capHit(job)     the record the settle writes: {hit, calls, cap} when the count reached the cap, else null. It is
//                   taken from `toolCallCount`, the counter lib/jobs.js raises on every call the run made - never from
//                   the length of `toolTimings`, which is capped at the same 200 and so cannot tell 200 calls from 400.
//   capOf(job)      the same fact read off a JOB SUMMARY (`/api/jobs`, lib/jobs.js `summary`), either from the stored
//                   `cap` record or from the outcome word, so a row can read a card recorded before the field existed.
//
// Everything here is pure: a job or a summary in, one answer out. Nothing starts anything and nothing writes.
import { TOOL_CALL_CAP } from "./tool-call-cap.js";

/** The settle's record of the cap: `{hit, calls, cap}` when this run spent the whole budget, null when it did not. */
export function capHit(job = {}) {
  const calls = Number(job?.toolCallCount);
  if (!Number.isFinite(calls) || calls < TOOL_CALL_CAP) return null;
  return { hit: true, calls, cap: TOOL_CALL_CAP };
}

/**
 * The cap as a QUEUE ROW reads it, from a job summary: `{calls, cap, hit:true}` or null. The stored record wins; a
 * card written before it existed still answers from the outcome word plus the counter, because a capped run's summary
 * always carries both (`outcome.word` is "capped" from the settle, `toolCallCount` is the counter).
 */
export function capOf(job = {}) {
  const stored = job?.cap;
  if (stored && typeof stored === "object" && stored.hit === true) {
    const calls = Number(stored.calls);
    const cap = Number(stored.cap);
    return { hit: true, calls: Number.isFinite(calls) ? calls : null, cap: Number.isFinite(cap) && cap > 0 ? cap : TOOL_CALL_CAP };
  }
  if (String(job?.outcome?.word || "").toLowerCase() !== "capped") return null;
  const calls = Number(job?.toolCallCount);
  const cap = Number(job?.toolCallCap);
  return { hit: true, calls: Number.isFinite(calls) ? calls : null, cap: Number.isFinite(cap) && cap > 0 ? cap : TOOL_CALL_CAP };
}

/** How the cap is said in one line: "200 of 200 tool calls", or the count alone when nobody measured the cap. */
export function capSpent(cap = null) {
  const calls = Number(cap?.calls);
  const at = Number(cap?.cap);
  if (!Number.isFinite(calls)) return "its tool-call cap";
  return Number.isFinite(at) && at > 0 ? `${calls} of ${at} tool calls` : `${calls} tool calls`;
}
