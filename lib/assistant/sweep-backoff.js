// The queue sweep's cadence: a floor, a ceiling, and a multiplier between them.
//
// A sweep that found NOTHING TO START - every row parked, nothing queued, nothing startable - is a sweep that
// should get cheaper: the next interval is `previous * backoff`, clamped at the ceiling. A sweep that STARTED
// work (a row went running, or was linked to a run) is a sweep that earned its place, so the interval returns to
// the floor. A message from the reader is a RESET AND NOTHING ELSE (reader correction 2026-12-15, row 1110):
// `Assistant#readerSpoke` puts the interval back on the floor, so the queue sweep goes to the minimum time
// window - and it schedules nothing. No wake, no sweep behind the answer, no second turn; the next sweep is the
// ordinary cadence look, one floor window away, exactly as it would have been had the reader stayed silent.
//
// THE DEFAULTS ARE CONSTANTS: with none of the three stored, the floor is 30 minutes and the ceiling is 180
// minutes. The read used to follow the assistant's own cadence (`wakeEveryMinutes`, else `queueIdleMinutes`,
// else 30) with a ceiling of 1440, so a fresh install backed off to a whole day; the reader's numbers replace
// that. A deliberately stored value still wins, and clearing a field still removes its key rather than freezing
// a number, so a cleared field reads its default again.
//
// Validation is REFUSAL BY NAME, never a clamp and never a round: a reader typed these, and a cadence that
// quietly does something other than what the box says is worse than one that says no. This module owns the
// range, the two-decimal rule and the words of the refusal, so the route, the store and the pane cannot disagree
// about what storable means.

export const SWEEP_FIELDS = ["queueSweepMinMinutes", "queueSweepMaxMinutes", "queueSweepBackoff"];

// A floor under a minute would be a hot loop, and a ceiling past a day is a queue nobody looks at.
export const SWEEP_MIN_FLOOR = 1;
export const SWEEP_MAX_CEILING = 1440;
// What an assistant with NONE of the three stored runs on (reader correction 2026-12-15, row 1110): a fresh
// install reads floor 30, ceiling 180. Deliberately constants rather than a walk over the assistant's own
// cadence, because that walk is what let a fresh install back off to a whole day.
export const SWEEP_DEFAULT_MIN = 30;
export const SWEEP_DEFAULT_MAX = 180;
// The multiplier a sweep earns by finding nothing: 1.00 is no backoff at all, and 10.00 is the
// steepest step a reader may choose.
export const SWEEP_BACKOFF_MIN = 1;
export const SWEEP_BACKOFF_MAX = 10;
// Two decimal places, which is the precision the reader asked for: 1.05 is storable, 1.234 is refused.
export const SWEEP_BACKOFF_CENTS = 100;

/** A whole number of minutes inside the floor and ceiling. `false` for anything that would have to be rounded. */
export function isSweepMinutes(value) {
  if (value === null || value === undefined || value === "") return false;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(n)) return false;
  if (Math.round(n) !== n) return false;
  return n >= SWEEP_MIN_FLOOR && n <= SWEEP_MAX_CEILING;
}

/** A multiplier from 1.00 to 10.00 with at most two decimal places. 0.99 and 1.234 are both `false`. */
export function isSweepBackoff(value) {
  if (value === null || value === undefined || value === "") return false;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(n)) return false;
  if (n < SWEEP_BACKOFF_MIN || n > SWEEP_BACKOFF_MAX) return false;
  const cents = n * SWEEP_BACKOFF_CENTS;
  // A third decimal is the one thing the range check cannot see: 1.234 is inside 1.00 to 10.00.
  return Math.abs(cents - Math.round(cents)) < 1e-6;
}

/** Whether one of the three fields can be stored as sent. */
export const isStorableSweepField = (field, value) => (field === "queueSweepBackoff" ? isSweepBackoff(value) : isSweepMinutes(value));

/** The stored value, exactly as typed: minutes are whole, the multiplier keeps its two decimals and never more. */
export function storedSweepValue(field, value) {
  if (!isStorableSweepField(field, value)) return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return field === "queueSweepBackoff" ? Math.round(n * SWEEP_BACKOFF_CENTS) / SWEEP_BACKOFF_CENTS : Math.round(n);
}

/**
 * The refusal for one field, BY NAME, or null when the value can be stored. The sentence names the key, the range
 * and what was sent, because the pane shows this text beside the box the reader typed into.
 */
export function sweepFieldRefusal(field, value) {
  if (isStorableSweepField(field, value)) return null;
  const got = value === "" || value === null || value === undefined ? "(nothing)" : JSON.stringify(value);
  if (field === "queueSweepBackoff") {
    return (
      `queueSweepBackoff must be a number from ${SWEEP_BACKOFF_MIN.toFixed(2)} to ${SWEEP_BACKOFF_MAX.toFixed(2)} ` +
      `with at most two decimals - got ${got}`
    );
  }
  if (field === "queueSweepMinMinutes" || field === "queueSweepMaxMinutes") {
    return `${field} must be a whole number of minutes from ${SWEEP_MIN_FLOOR} to ${SWEEP_MAX_CEILING} - got ${got}`;
  }
  return `unknown sweep cadence field ${JSON.stringify(field)}`;
}

/**
 * The refusal for a patch of the three, read together: a floor above its ceiling is a fact about the PAIR, so the
 * caller hands over the values the file would hold after the write and this answers the first thing wrong with
 * them. `null` means every value named can be stored.
 */
export function sweepPatchRefusal(values = {}) {
  for (const field of SWEEP_FIELDS) {
    if (values[field] === undefined) continue;
    const why = sweepFieldRefusal(field, values[field]);
    if (why) return why;
  }
  const min = storedSweepValue("queueSweepMinMinutes", values.queueSweepMinMinutes);
  const max = storedSweepValue("queueSweepMaxMinutes", values.queueSweepMaxMinutes);
  if (min !== null && max !== null && min > max) {
    return `queueSweepMinMinutes may not be above queueSweepMaxMinutes - got ${min} above ${max}`;
  }
  return null;
}

/**
 * The bounds one assistant's sweep runs between.
 *
 * With none of the three stored, the floor is `SWEEP_DEFAULT_MIN` (30 minutes) and the ceiling is
 * `SWEEP_DEFAULT_MAX` (180 minutes): a fresh install backs off to three hours, never a whole day. A stored value
 * wins over its default. A stored ceiling below the floor is read up to the floor: the writer refuses that pair,
 * and a hand-edited file must still answer a coherent interval rather than one that can never be reached.
 */
export function sweepBounds(profile = {}) {
  const storedMin = storedSweepValue("queueSweepMinMinutes", profile.queueSweepMinMinutes);
  const storedMax = storedSweepValue("queueSweepMaxMinutes", profile.queueSweepMaxMinutes);
  const storedBackoff = storedSweepValue("queueSweepBackoff", profile.queueSweepBackoff);
  const min = storedMin === null ? SWEEP_DEFAULT_MIN : storedMin;
  const max = storedMax === null ? Math.max(min, SWEEP_DEFAULT_MAX) : Math.max(min, storedMax);
  const backoff = storedBackoff === null ? SWEEP_BACKOFF_MIN : storedBackoff;
  return { min, max, backoff, floorFromDefault: storedMin === null, ceilingFromDefault: storedMax === null, backoffFromDefault: storedBackoff === null };
}

/**
 * The three things one look can be, which is the whole input to the interval that follows it. ONE CLOCK ON
 * SCREEN (reader row 1111): the sweep fields below are THE clock, and the multiplication happens only on a look
 * that found nothing to do.
 *
 *   started  a row went running (or was linked to a run): the look earned its place, so the interval returns to
 *            the floor;
 *   handled  no row started, but one changed state (settled, parked, unparked, requeued), or a worker's
 *            question was answered: there was something to handle, so the interval is UNCHANGED - no
 *            multiplication;
 *   idle     the queue read clean and nothing moved: the backoff applies, clamped at the ceiling.
 */
export const SWEEP_OUTCOMES = ["started", "handled", "idle"];

/**
 * The interval that follows one look, decided by that look's three-valued outcome. `started` returns the floor;
 * `handled` leaves the interval in force exactly as it was (clamped into the bounds); `idle` multiplies it by the
 * backoff and clamps at the ceiling. The older `{ started }` spelling is accepted for callers that only ever had
 * the two-valued question: `started: true` means "started", anything else means "idle" (today's multiplication),
 * so a backoff of 1.00 stays the identity either way and an untouched install runs every look at its floor.
 */
export function nextSweepMinutes(current, bounds = {}, { outcome = null, started = false } = {}) {
  const mode = SWEEP_OUTCOMES.includes(outcome) ? outcome : started === true ? "started" : "idle";
  const min = isSweepMinutes(bounds.min) ? bounds.min : SWEEP_MIN_FLOOR;
  const max = isSweepMinutes(bounds.max) ? Math.max(min, bounds.max) : Math.max(min, SWEEP_MAX_CEILING);
  const base = Number.isFinite(Number(current)) && Number(current) > 0 ? Number(current) : min;
  if (mode === "started") return min;
  if (mode === "handled") return Math.min(max, Math.max(min, base));
  const backoff = isSweepBackoff(bounds.backoff) ? bounds.backoff : SWEEP_BACKOFF_MIN;
  return Math.min(max, Math.max(min, base * backoff));
}

/** The three fields as the store reads them: the stored number, or null for "not stored" (its default is in force). */
export const sweepFieldsFor = (profile = {}) => ({
  queueSweepMinMinutes: storedSweepValue("queueSweepMinMinutes", profile.queueSweepMinMinutes),
  queueSweepMaxMinutes: storedSweepValue("queueSweepMaxMinutes", profile.queueSweepMaxMinutes),
  queueSweepBackoff: storedSweepValue("queueSweepBackoff", profile.queueSweepBackoff),
});
