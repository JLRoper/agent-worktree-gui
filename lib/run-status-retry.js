// THE BOUNDED RE-READ OF ONE RUN'S STATUS.
//
// A card is a promise about a run that lives in another process. When the run's event stream ends without a
// terminal event, the panel holds a live card and no evidence: the socket closed (a clean close, a gateway
// restart, a proxy dropping an idle connection), or the fetch was rejected, or the events route answered 404
// because the transport is gone. The measured defect (queue row KEY-741984) is the panel reading any of those as
// "nothing to do" and drawing a card that still said running, for as long as it sat on the board:
//
//   * `follow()` ended the loop on a 404 and left the card to a poller;
//   * `poll()` answered a 404 with a bare `return` - the status endpoint said the gateway had no such run, and
//     the panel drew nothing.
//
// The status endpoint is the truth, and ONE ask of it is not enough: a gateway that is being replaced refuses
// connections or answers 404 for a moment and then comes back with the run still in hand. So a single miss must
// be RIDDEN OUT, and the answer that finally arrives must be the one the card settles on. This module is that
// wait and nothing else - it does not know a job, a store or the vocabulary of a card, and it never writes
// anything.
//
// The budget is six reads over about thirty seconds: the waits between them total 15.5 s and each read is capped
// at 2 s, so the worst case is 27.5 s and a card can never sit on a single miss longer than that.
//
// What counts as an answer, in the order the caller's `probe` reports it:
//
//   * it HAS the run (200)                     -> `answered`; the caller reads the run's own status.
//   * it has no record of the run (404)        -> two in a row is `gone` (one 404 is a gateway mid-restart).
//   * the profile prefix refused (404 served)  -> `held` at once: nothing was learned about the run.
//   * no answer at all (rejected / 5xx / ???)  -> keep trying; when the budget is spent it is `unreachable`.
//
// A `gone` verdict carries the boot the LAST 404 named, because that is the evidence the card will quote.
export const RUN_STATUS_ATTEMPTS = 6;
// The waits BETWEEN the reads. Six reads, five waits; `RUN_STATUS_TIMEOUT_MS` is the per-read cap. 5 * (their
// sum) + attempts * the cap is the worst case a caller can promise, and it stays under thirty seconds.
export const RUN_STATUS_DELAYS_MS = Object.freeze([500, 1000, 2000, 4000, 8000]);
export const RUN_STATUS_TIMEOUT_MS = 2000;

export const RUN_STATUS_RETRY = Object.freeze({
  attempts: RUN_STATUS_ATTEMPTS,
  delaysMs: RUN_STATUS_DELAYS_MS,
  timeoutMs: RUN_STATUS_TIMEOUT_MS,
});

const sleep = (ms) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });

// The budget a caller is actually going to spend, as numbers: the count, the waiting, and the worst case. Printed
// by the journal line and read by tests, so a "six attempts over thirty seconds" claim is a measurement here and
// not a comment.
export function runStatusRetryBudget(retry = RUN_STATUS_RETRY) {
  const attempts = Math.max(1, Number(retry?.attempts) || RUN_STATUS_ATTEMPTS);
  const delaysMs = Array.isArray(retry?.delaysMs) ? retry.delaysMs.map((n) => Math.max(0, Number(n) || 0)) : [...RUN_STATUS_DELAYS_MS];
  const timeoutMs = Math.max(0, Number(retry?.timeoutMs ?? RUN_STATUS_TIMEOUT_MS));
  const waitMs = delaysMs.slice(0, Math.max(0, attempts - 1)).reduce((a, b) => a + b, 0);
  return { attempts, delaysMs, timeoutMs, waitMs, worstMs: waitMs + attempts * timeoutMs };
}

// A retry merged over the defaults, with the shapes this module can actually spend. A test passes five one-
// millisecond waits; nothing else needs to.
export function normaliseRunStatusRetry(over = {}) {
  const base = RUN_STATUS_RETRY;
  if (!over || typeof over !== "object") return { ...base, delaysMs: [...base.delaysMs] };
  const attempts = Math.max(1, Math.min(20, Number(over.attempts) || base.attempts));
  const delaysMs = Array.isArray(over.delaysMs) && over.delaysMs.length
    ? over.delaysMs.map((n) => Math.max(0, Number(n) || 0))
    : [...base.delaysMs];
  const timeoutMs = Number(over.timeoutMs) >= 0 ? Number(over.timeoutMs) : base.timeoutMs;
  return { attempts, delaysMs, timeoutMs };
}

/**
 * Read one run's status until the answer is one the card can act on, or the budget is spent.
 *
 * `probe()` is the caller's own one-shot read: it resolves (never rejects) to
 * `{ known: true|false|null, reachable, status, run, boot, profileUnserved, error }`, and `timeoutMs` is the cap
 * it is asked to respect. `wait(ms)` and `now()` are injectable so a test can drive the schedule on a virtual
 * clock and assert what the production one promises.
 */
export async function readRunStatusBounded({
  probe,
  retry = RUN_STATUS_RETRY,
  now = Date.now,
  wait = sleep,
  onAttempt = null,
} = {}) {
  if (typeof probe !== "function") throw new TypeError("readRunStatusBounded needs a probe");
  const budget = runStatusRetryBudget(retry);
  const startedAt = now();
  const answers = [];
  let streak = 0;
  let last = null;
  const record = (a, n, at) => {
    const entry = {
      n,
      at,
      kind: a?.profileUnserved ? "held" : a?.known === true ? "found" : a?.known === false ? "notFound" : "noAnswer",
      status: a?.status ?? null,
      error: a?.error ? String(a.error).slice(0, 200) : null,
    };
    answers.push(entry);
    if (typeof onAttempt === "function") {
      try {
        onAttempt(entry, a);
      } catch {
        /* a listener that throws is not a reason to stop asking */
      }
    }
    return entry;
  };
  for (let n = 1; n <= budget.attempts; n += 1) {
    if (n > 1) {
      const delay = budget.delaysMs[n - 2] ?? budget.delaysMs[budget.delaysMs.length - 1] ?? 0;
      await wait(delay);
    }
    let a = null;
    try {
      a = await probe({ attempt: n, timeoutMs: budget.timeoutMs });
    } catch (e) {
      a = { known: null, reachable: false, error: String((e && e.message) || e) };
    }
    last = a;
    const at = now();
    // The prefix refused: the gateway never looked at the run, so there is nothing more to learn by asking again.
    if (a?.profileUnserved) {
      record(a, n, at);
      return { verdict: "held", profileUnserved: a.profileUnserved, answers, elapsedMs: at - startedAt, attempts: n, boot: null };
    }
    if (a?.known === true) {
      record(a, n, at);
      return { verdict: "answered", run: a.run || null, boot: a.boot || null, answers, elapsedMs: at - startedAt, attempts: n };
    }
    if (a?.known === false) {
      record(a, n, at);
      streak += 1;
      // Two 404s in a row is the gateway saying it has no record of this run twice, a wait apart: a run nobody
      // there is executing. One 404 is a gateway mid-restart, and the next read is what tells them apart.
      if (streak >= 2) {
        return { verdict: "gone", boot: a.boot || null, answers, elapsedMs: at - startedAt, attempts: n };
      }
      continue;
    }
    streak = 0;
    record(a, n, at);
  }
  const at = now();
  // The budget is spent and nothing answered 200. A last read that said "no such run" is still the gateway's own
  // word about the run; anything else is the panel failing to be answered, which is not a verdict on the run.
  if (last?.known === false) return { verdict: "gone", boot: last.boot || null, answers, elapsedMs: at - startedAt, attempts: budget.attempts };
  return {
    verdict: "unreachable",
    error: last?.error ? String(last.error) : last?.status ? `HTTP ${last.status}` : "no answer",
    answers,
    elapsedMs: at - startedAt,
    attempts: budget.attempts,
  };
}

// The answers, as one clause for a journal line: `404 at 09:03:06Z · no answer at 09:03:09Z`.
export function answersText(answers = []) {
  return (answers || [])
    .map((a) => {
      const when = Number.isFinite(Number(a.at)) ? new Date(Number(a.at)).toISOString() : "?";
      const what = a.kind === "notFound" ? "404" : a.kind === "held" ? `HTTP ${a.status || 404}` : a.kind === "found" ? "200" : a.error || `HTTP ${a.status || "?"}`;
      return `${what} at ${when}`;
    })
    .join(" · ");
}
