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
//
// AND A TURN THAT HAS NOT SPOKEN YET IS NOT A SILENT RUN (row KEY-741984, 2026-12-27). The bound above judges how long
// a run has been SILENT, and silence is measured from the last thing a run said: the newest stream event, else the
// newest console line. `startedAt` is not that measurement - it is when the turn began - and reading it as one turned
// a turn that had not written its first line into a corpse: the cadence driver stopped restarting its clock behind a
// live turn and called the assistant due twenty minutes in, which is the second turn behind a running one the bound
// exists to prevent (test/assistant-director.test.js, "a live turn is the clock"). So the two facts are kept apart:
// `staleLiveRecord` is the bound, unchanged, and `silentLiveTurn` is the bound narrowed to a record that has actually
// spoken. `silentLiveTurn` is what the assistant's readers ask; the raw bound stays for a caller that has only a
// clock and no console. Every real card writes its first line the moment its run starts (lib/jobs.js:5869, the
// `init` line), so a card with no line at all is a run that has not started writing, not a run that stopped.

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

/**
 * Has this record said anything at all: a stream event with a time on it, or a console line with a time on it? Those
 * are the two clocks the record keeps about its own speech, and the only two that can date a SILENCE. `startedAt` is
 * when the turn began, not when it last spoke, and `lastActiveAt` is the session row's stamp (see `recordQuietMs`).
 *
 * A record with neither has not written its first line: the run it names has not started saying anything, so there is
 * no silence here to measure and nothing for a bound to judge.
 */
export function recordHasSpoken(j) {
  if (!j) return false;
  const heard = Number(j.lastEventAt);
  if (Number.isFinite(heard) && heard > 0) return true;
  const lines = Array.isArray(j.lines) ? j.lines : [];
  return lines.some((l) => Number.isFinite(Number(l?.at)) && Number(l.at) > 0);
}

/**
 * THE BOUND, NARROWED TO A TURN THAT HAS SPOKEN (row KEY-741984). A live record past the bound is a corpse only when
 * the record carries the silence - the last event or the last line is itself older than the bound. A record that has
 * never carried one is a turn that has not written its first line yet, and the answer for it is "no": the cadence
 * must keep restarting behind it and the watchdog must not stop it, because a turn in flight is not a stall until it
 * has been quiet, and quiet is a thing it has to have been.
 *
 * This is the reader the assistant's own questions use (`assistantLive`, `staleTurnsOf`). The turn watchdog
 * (`lib/assistant.js` `supervise()`) deliberately does NOT ask it: it is the only reader that STOPS a turn, and a card
 * whose run was never accepted has spoken nothing for this predicate to judge, so narrowing the watchdog too would
 * leave that card holding its thread and the door with nothing able to end it. The test named after the belt
 * ("the watchdog's start clock stops a card whose run never spoke", test/assistant-stale-record.test.js) is what
 * fails when a later sweep narrows it. The raw `staleLiveRecord` above is left exactly as it was, so the fifteen hour
 * stall shape - a run that spoke at 02:18:14Z and said nothing for fifteen hours - is still a corpse by the same
 * bound and the same number.
 */
export function silentLiveTurn(j, now = Date.now(), boundMs = STALE_RECORD_FLOOR_MS) {
  if (!recordHasSpoken(j)) return false;
  return staleLiveRecord(j, now, boundMs);
}
