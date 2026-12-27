// WHAT COUNTS AS A LIVE RECORD, and the one bound that was missing (board stall, 2026-12-26).
//
// MEASURED. A run sat on a terminal call from 02:18:14Z to 18:02:18Z, fifteen hours forty-four minutes, and on the
// assistant thread the same shape lasts for ever: `assistantLive()` answered true for any record whose status read
// `running`, the cadence driver read that answer as "a turn is in progress" and wrote `now` into its own clock on
// every five second pass, so the standing look could never come due. One record that never settled therefore
// silenced the only clock that reads the other threads' queues. The same answer refuses a new turn at the door and
// refuses a queued wake, so nothing else could move either.
//
// THE RULE. A status is a CLAIM, not a fact. A record is live for the purpose of holding a clock only while it has
// said something inside `staleBoundMs()`. Past that bound it is a corpse that still carries the word `running`, and
// the cadence, the daily clock and the wake admission must treat it as one.
//
// WHY THE BOUND IS THE ASSISTANT'S OWN QUIET WINDOW TIMES FOUR, FLOORED AT THIRTY MINUTES: the assistant
// turn watchdog (`lib/assistant.js` `supervise()`) stops a stalled turn at four quiet windows, so the watchdog always
// gets the first chance to end the turn properly, with a stop and a wake. This bound is the belt behind that
// braces - for a record the watchdog cannot see (a thread id it no longer knows, a stop that never reached the
// gateway, a panel that died before the settle) and for the cadence, which must resume even when the stop cannot
// land.
//
// WHAT IS NEVER STALE: a turn parked on a question or an approval. That silence is a wait a person can answer, and
// calling it stale would open a second turn under a card the reader is about to press. The stranded sweep owns
// those, and it asks the gateway before it decides anything.

/** The floor, in ms: a record silent for thirty minutes is not holding anything open. */
export const STALE_RECORD_FLOOR_MS = 30 * 60_000;

/** Never below a minute, whatever a caller passes: a sub-minute bound would age a run between two tool calls. */
const STALE_RECORD_MIN_MS = 60_000;

/**
 * The bound for one assistant, in ms: four of its own quiet windows, floored at thirty minutes. `quietSeconds` is
 * the number the watchdog already uses, so a reader who widens the quiet window widens this by the same factor and
 * the watchdog keeps first refusal.
 */
export function staleBoundMs(quietSeconds = null) {
  const own = Number(quietSeconds) > 0 ? Number(quietSeconds) * 1000 * 4 : 0;
  return Math.max(STALE_RECORD_FLOOR_MS, own);
}

/**
 * How long this record has said nothing, in ms: the last event the panel heard on its stream, else the newest
 * console line, else when it started. Null when the card carries none of the three - nothing to judge, and a
 * record that cannot be judged is never called stale.
 *
 * `lastActiveAt` is deliberately NOT read: it is the session row's last-used stamp copied onto every record of a
 * thread (lib/jobs.js `summary()`), so it reads days old on a turn one minute old (measured: 15,442 minutes on
 * `panel-assistant-3` across sixteen turns). That field is why the board LOOKS stalled; it is not the run's clock.
 */
export function recordQuietMs(j, now = Date.now()) {
  if (!j) return null;
  const heard = Number(j.lastEventAt);
  if (Number.isFinite(heard) && heard > 0) return Math.max(0, now - heard);
  const lines = Array.isArray(j.lines) ? j.lines : [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const at = Number(lines[i]?.at);
    if (Number.isFinite(at) && at > 0) return Math.max(0, now - at);
  }
  const started = Date.parse(j.startedAt || "");
  return Number.isFinite(started) && started > 0 ? Math.max(0, now - started) : null;
}

/**
 * Is this record a live status that has gone quiet past the bound? True means: do not let it hold a clock.
 *
 * `boundMs` is optional; without it the thirty minute floor is used, so a caller that has no settings still gets
 * the rule rather than an exemption.
 */
export function staleLiveRecord(j, now = Date.now(), boundMs = STALE_RECORD_FLOOR_MS) {
  if (!j) return false;
  // A wait a person can answer is never stale (see the header). `question`/`approval` are the same two fields
  // `isLive()` and `awaitsPerson()` read, so the three readers agree on what a park is.
  if (j.question || j.approval) return false;
  const status = String(j.status || "").toLowerCase();
  const live = status === "running" || status === "starting" || status === "waiting" || status === "waiting_for_approval" || status === "queued";
  if (!live) return false;
  const quiet = recordQuietMs(j, now);
  if (quiet === null) return false;
  const bound = Math.max(STALE_RECORD_MIN_MS, Number(boundMs) > 0 ? Number(boundMs) : STALE_RECORD_FLOOR_MS);
  return quiet >= bound;
}
