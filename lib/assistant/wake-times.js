// The daily clock: per assistant, local wall-clock times that put the sweep's interval back on its floor and
// read the queue, once a day.
//
// THE READER'S ASK (queue row 1112): "can the watch for each agent-worktree-gui assistant wake it up at specific
// times? like have the watches wake up each of the assistants at 6:30am every day such that it resets their queue
// backoff down to their floor minutes? maybe even trigger a queue resweep immediately". The sentry was
// elapsed-minutes only - `wakeEveryMinutes` plus the sweep floor/ceiling/backoff pair - and a backoff that had
// grown to the ceiling during a quiet night stayed there through the morning. This module owns the stored list
// and the two local-time reads the fire is built from; the sentry pass that fires it is
// `Assistant#checkWakeTimes` (lib/assistant/queue-ops.js).
//
// WHAT ONE TIME DOES. At (or after) its "HH:MM" in LOCAL time, once per local calendar day: the assistant's
// sweep interval is written back to its FLOOR - the same interval a sweep that STARTED work leaves in force -
// and the assistant is handed a look at its queue with a reason of its own. The check is "today's occurrence is
// past and unrecorded", never "the minute matches", so a panel that was down at 06:30, or an assistant that was
// mid-turn, delivers the look at the next tick - exactly once, never in a burst.
//
// THE WAKE IS AN EVENT, NOT A RULE LEVEL. `WAKE_CLOCK_RULE` is deliberately NOT in `SWEEP_WAKE_RULES`
// (lib/assistant/config.js), the way `queuesweep` is kept out of it: a rule outside that list is an event, and
// the hourly budget may not refuse an event. The sentry calls the wake path directly rather than through the
// rules table, so no rule level gates it either - the reader asked for this look once a day and it is theirs.
//
// Validation is REFUSAL BY NAME, never a clamp and never a round, the same discipline the sweep's three fields
// keep (lib/assistant/sweep-backoff.js): the reader typed these, and the sentence names the key and the value
// that failed. The read drops a hand-edited bad entry instead of storing it, so only a hand edit ever reaches
// that path.
export const WAKE_TIMES_MAX = 6;

// The rule the scheduled wake travels under. An EVENT rule (see the header): not in SWEEP_WAKE_RULES, so the
// hour's budget cannot refuse it, and `WAKE_HINTS` (lib/assistant/config.js) carries its one instruction.
export const WAKE_CLOCK_RULE = "wakeclock";

// A 24-hour local time: two digits, a colon, two digits. NOT "6:5", NOT "0630", NOT "25:00" - a time the reader
// meant is not a time the clock can read, and quietly repairing it is how a 6:5 becomes a 06:05 nobody typed.
const WAKE_TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** Whether one entry is a storable 24-hour "HH:MM" time. Non-strings (numbers, objects) are never storable. */
export const isWakeTime = (value) => typeof value === "string" && WAKE_TIME_RE.test(value.trim());

/**
 * The normal form of a stored or posted list: every entry a valid 24-hour time, duplicates collapsed, in
 * chronological order, at most `WAKE_TIMES_MAX` entries. Anything that is not an array (or an array of bad
 * entries) reads as the entries that ARE storable, so a hand-edited file still answers a coherent clock rather
 * than throwing; the writer refuses the bad spelling by name, which is where the reader hears about it.
 */
export function pickWakeTimes(value) {
  const raw = Array.isArray(value) ? value : [];
  const seen = new Set();
  for (const part of raw) {
    const time = typeof part === "string" ? part.trim() : "";
    if (!isWakeTime(time) || seen.has(time)) continue;
    seen.add(time);
    if (seen.size >= WAKE_TIMES_MAX) break;
  }
  return [...seen].sort();
}

/**
 * The refusal for a posted list, BY NAME, or null when the list can be stored. The sentence names the key and
 * the value that failed, because the pane draws it beside the box the reader typed into. An empty spelling
 * (null, "", an empty list) is not a refusal: it is how a list is CLEARED, and a clear writes no key.
 */
export function wakeTimesRefusal(value) {
  if (value === null || value === undefined || value === "") return null;
  if (!Array.isArray(value)) {
    return `wakeTimes must be a list of local times as "HH:MM" strings - got ${JSON.stringify(value)}`;
  }
  for (const part of value) {
    if (typeof part === "string" && isWakeTime(part)) continue;
    return (
      `wakeTimes: ${JSON.stringify(part)} is not a 24-hour HH:MM time - every wake time must be two digits, ` +
      `a colon, two digits, from "00:00" to "23:59"`
    );
  }
  const unique = new Set(value.map((part) => part.trim()));
  if (unique.size > WAKE_TIMES_MAX) {
    return `wakeTimes may hold at most ${WAKE_TIMES_MAX} times - got ${unique.size}`;
  }
  return null;
}

/**
 * The local calendar day of an instant, "YYYY-MM-DD". This is the record one occurrence is kept under, so a
 * second tick in the same day cannot fire it twice; a local day rather than UTC because the times are the
 * reader's wall clock.
 */
export function localDayOf(now) {
  const at = new Date(Number(now));
  const pad = (n) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** The instant today's "HH:MM" happens on the local clock. Past times on the same day are catch-up, not misses. */
export function occurrenceOf(now, time) {
  const [hh, mm] = String(time).split(":").map(Number);
  const at = new Date(Number(now));
  at.setHours(hh, mm, 0, 0);
  return at.getTime();
}
