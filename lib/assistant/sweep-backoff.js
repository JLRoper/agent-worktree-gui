// The queue sweep's cadence: a floor, a ceiling, and a multiplier between them.
//
// A sweep that found NOTHING TO START - every row parked, nothing queued, nothing startable - is a sweep that
// should get cheaper: the next interval is `previous * backoff`, clamped at the ceiling. A sweep that STARTED
// work (a row went running, or was linked to a run) is a sweep that earned its place, so the interval returns to
// the floor. A message from the reader is the loudest signal there is, and `Assistant#readerSpoke` puts the
// interval back on the floor and queues a sweep behind that answer.
//
// THE ONE BACKWARDS-COMPATIBILITY FACT: `backoff` of 1.00 multiplies nothing. With today's cadence as the floor -
// which is what an assistant that has never stored a floor uses - the interval is `floor * 1.00`, exactly the
// number the sentry compared against before this module existed, so `now - last < interval * 60_000` is the same
// comparison to the millisecond and a fresh install behaves exactly as it did.
//
// Validation is REFUSAL BY NAME, never a clamp and never a round: a reader typed these, and a cadence that
// quietly does something other than what the box says is worse than one that says no. This module owns the
// range, the two-decimal rule and the words of the refusal, so the route, the store and the pane cannot disagree
// about what storable means.

export const SWEEP_FIELDS = ["queueSweepMinMinutes", "queueSweepMaxMinutes", "queueSweepBackoff"];

// A floor under a minute would be a hot loop, and a ceiling past a day is a queue nobody looks at.
export const SWEEP_MIN_FLOOR = 1;
export const SWEEP_MAX_CEILING = 1440;
// The multiplier a sweep earns by finding nothing: 1.00 is no backoff at all (today's cadence), and 10.00 is the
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
 * `today` is the cadence that assistant has with none of this stored: its standing wake when it has one, else the
 * queue's own window (`queueIdleMinutes`, and the module's own floor under it). An assistant that has never
 * touched these fields therefore starts at exactly the interval the sentry used before, which is the
 * compatibility gate read as code rather than as a promise. A stored ceiling below the floor is read up to the
 * floor: the writer refuses that pair, and a hand-edited file must still answer a coherent interval rather than
 * one that can never be reached.
 */
export function sweepBounds(profile = {}, { today = 0 } = {}) {
  const asked = Number(today);
  const base = isSweepMinutes(asked) ? Math.round(asked) : SWEEP_MIN_FLOOR;
  const storedMin = storedSweepValue("queueSweepMinMinutes", profile.queueSweepMinMinutes);
  const storedMax = storedSweepValue("queueSweepMaxMinutes", profile.queueSweepMaxMinutes);
  const storedBackoff = storedSweepValue("queueSweepBackoff", profile.queueSweepBackoff);
  const min = storedMin === null ? base : storedMin;
  const max = storedMax === null ? Math.max(min, SWEEP_MAX_CEILING) : Math.max(min, storedMax);
  const backoff = storedBackoff === null ? SWEEP_BACKOFF_MIN : storedBackoff;
  return { min, max, backoff, floorFromDefault: storedMin === null, ceilingFromDefault: storedMax === null, backoffFromDefault: storedBackoff === null };
}

/**
 * The interval that follows one sweep. `started` is what the sweep did: true puts it back on the floor, false
 * multiplies the interval in force and clamps it at the ceiling. With a backoff of 1.00 the multiplication is the
 * identity, which is what keeps an untouched install on today's cadence.
 */
export function nextSweepMinutes(current, bounds = {}, { started = false } = {}) {
  const min = isSweepMinutes(bounds.min) ? bounds.min : SWEEP_MIN_FLOOR;
  const max = isSweepMinutes(bounds.max) ? Math.max(min, bounds.max) : Math.max(min, SWEEP_MAX_CEILING);
  if (started) return min;
  const backoff = isSweepBackoff(bounds.backoff) ? bounds.backoff : SWEEP_BACKOFF_MIN;
  const base = Number.isFinite(Number(current)) && Number(current) > 0 ? Number(current) : min;
  return Math.min(max, Math.max(min, base * backoff));
}

/** The three fields as the pane reads them: the stored number, or null for "follows today's cadence". */
export const sweepFieldsFor = (profile = {}) => ({
  queueSweepMinMinutes: storedSweepValue("queueSweepMinMinutes", profile.queueSweepMinMinutes),
  queueSweepMaxMinutes: storedSweepValue("queueSweepMaxMinutes", profile.queueSweepMaxMinutes),
  queueSweepBackoff: storedSweepValue("queueSweepBackoff", profile.queueSweepBackoff),
});
